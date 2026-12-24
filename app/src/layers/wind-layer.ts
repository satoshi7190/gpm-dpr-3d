import type { CustomLayerInterface, CustomRenderMethodInput, Map } from 'maplibre-gl'
import { mercatorX, mercatorY } from '../geo/map-coordinates'
import { RENDER_QUALITY, TOUCH_DEVICE } from '../config/render-quality'
import vertexMain from '../shaders/wind.vert.glsl?raw'
import fragmentShader from '../shaders/wind.frag.glsl?raw'

interface WindManifest {
    version: number
    encoding: string
    scale: number
    origin: [number, number]
    step: number
    width: number
    height: number
    time: string
    level: number
}
type WindGrid = WindManifest & { values: Int16Array }

const LAYER_ID = 'wind-projection'
// 風を1か所で止めたとみなし、その中を空気が流れる道筋をたどる時間と刻み。単位は時間
const PATH_HOURS = 5
const PATH_STEPS = 36
// 流れて見える線の長さ。1時間に進む距離にするので、風が強いほど長くなる
const TAIL_HOURS = 1
// 画面の1秒で進める時間
const HOURS_PER_SECOND = 0.9
// 事例の中心の周りは、近くで見るので線を多めに置く
const CENTER_RADIUS = 10
const LINE_COUNT = TOUCH_DEVICE ? { center: 800, wide: 900 } : { center: 1500, wide: 2000 }
// 切り出した範囲の端で急に切れて見えないよう、線を薄くしていく幅。単位は度
const EDGE_FADE = 5
const FADE_MS = 700
const FLOATS = 9

async function loadWind(path: string, signal: AbortSignal): Promise<WindGrid> {
    const base = new URL(path, document.baseURI)
    const [info, data] = await Promise.all(
        ['wind.json', 'wind.bin'].map((name) => fetch(new URL(name, base), { signal })),
    )
    if (!info!.ok || !data!.ok) throw new Error('風のデータを取得できませんでした')
    const manifest = (await info!.json()) as WindManifest
    const values = new Int16Array(await data!.arrayBuffer())
    if (
        manifest.version !== 1 ||
        manifest.encoding !== 'int16-uv' ||
        values.length !== manifest.width * manifest.height * 2
    )
        throw new Error('対応していない風のデータです')
    return { ...manifest, values }
}

/** 風に沿って空気が流れる道筋を求め、1区間を1つの線分として並べる */
function createPaths(grid: WindGrid, center: [number, number]) {
    const { origin, step, width, height, values, scale } = grid
    const east = origin[0] + (width - 1) * step
    const north = origin[1] + (height - 1) * step
    const wind = [0, 0]
    const sample = (lon: number, lat: number) => {
        const x = (lon - origin[0]) / step
        const y = (lat - origin[1]) / step
        if (!(x >= 0 && y >= 0 && x < width - 1 && y < height - 1)) return false
        const column = Math.floor(x)
        const row = Math.floor(y)
        const fx = x - column
        const fy = y - row
        const at = (row * width + column) * 2
        for (let i = 0; i < 2; i++) {
            const south = values[at + i]! * (1 - fx) + values[at + 2 + i]! * fx
            const up = at + width * 2
            const northward = values[up + i]! * (1 - fx) + values[up + 2 + i]! * fx
            wind[i] = (south * (1 - fy) + northward * fy) * scale
        }
        return true
    }
    // 1時間に1 m/sで進む緯度の幅
    const degrees = 3600 / 111195
    const hours = PATH_HOURS / PATH_STEPS
    const segments: number[] = []
    const trace = (startLon: number, startLat: number, offset: number) => {
        let lon = startLon
        let lat = startLat
        let previous: number[] | undefined
        for (let i = 0; i <= PATH_STEPS; i++) {
            if (!sample(lon, lat)) return
            const speed = Math.hypot(wind[0]!, wind[1]!)
            const edge = Math.min(lon - origin[0], east - lon, lat - origin[1], north - lat)
            const weight = Math.min(1, edge / EDGE_FADE) * Math.min(1, 0.25 + speed / 20)
            const point = [mercatorX(lon), mercatorY(lat), i * hours, weight]
            if (previous) segments.push(...previous, ...point, offset)
            previous = point
            // 渦の中でも外へずれていかないよう、半歩先の風で進める
            const cos = Math.cos((lat * Math.PI) / 180)
            const half = (degrees * hours) / 2
            if (!sample(lon + (wind[0]! * half) / cos, lat + wind[1]! * half)) return
            lon += (wind[0]! * half * 2) / cos
            lat += wind[1]! * half * 2
        }
    }
    // 乱数だと線の濃い所と薄い所ができるので、まんべんなく散らばる数列で始点を決める
    const spread = (index: number, ratio: number) => (0.5 + index * ratio) % 1
    const place = (count: number, west: number, south: number, w: number, h: number) => {
        for (let i = 1; i <= count; i++)
            trace(
                west + spread(i, 0.7548776662) * w,
                south + spread(i, 0.569840291) * h,
                spread(i, 0.6180339887) * (PATH_HOURS + TAIL_HOURS),
            )
    }
    place(LINE_COUNT.wide, origin[0], origin[1], east - origin[0], north - origin[1])
    const size = CENTER_RADIUS * 2
    place(LINE_COUNT.center, center[0] - CENTER_RADIUS, center[1] - CENTER_RADIUS, size, size)
    return new Float32Array(segments)
}

/**
 * 風を、流れる線として地図に重ねる。
 * 常に動き続けるので、3Dの降水まで毎フレーム描き直さないよう、地図とは別のCanvasに描く。
 * 地図には何も描かない層を1つ足し、視点が変わるたびに投影の情報だけを受け取る
 */
export function createWindLayer(
    map: Map,
    path: string,
    center: [number, number],
    signal: AbortSignal,
    /** false なら消したまま作り、setShown(true) で出す */
    shown = true,
) {
    const toggle = document.querySelector<HTMLInputElement>('#wind-visible')!
    const time = document.querySelector<HTMLElement>('#wind-time')!
    const error = document.querySelector<HTMLElement>('#wind-error')!
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
    const canvas = document.createElement('canvas')
    canvas.className =
        'pointer-events-none absolute inset-0 transition-opacity ease-in-out motion-reduce:transition-none'
    canvas.style.transitionDuration = `${FADE_MS}ms`
    canvas.style.opacity = '0'
    canvas.setAttribute('aria-hidden', 'true')
    let gl: WebGL2RenderingContext | null = null
    let projection: CustomRenderMethodInput | undefined
    let program: WebGLProgram | undefined
    let variant = ''
    let instances = 0
    let frame = 0
    let hideTimer = 0
    let lastDraw = 0
    let hours = 0
    let running = false

    function compile(input: CustomRenderMethodInput) {
        const context = gl!
        const { vertexShaderPrelude, define, variantName } = input.shaderData
        const next = context.createProgram()
        for (const [type, source] of [
            [
                context.VERTEX_SHADER,
                `#version 300 es\n${vertexShaderPrelude}\n${define}\n${vertexMain}`,
            ],
            [context.FRAGMENT_SHADER, `#version 300 es\n${fragmentShader}`],
        ] as const) {
            const shader = context.createShader(type)!
            context.shaderSource(shader, source)
            context.compileShader(shader)
            context.attachShader(next, shader)
            context.deleteShader(shader)
        }
        for (const [index, name] of ['windStart', 'windEnd', 'windOffset'].entries())
            context.bindAttribLocation(next, index, name)
        context.linkProgram(next)
        if (!context.getProgramParameter(next, context.LINK_STATUS))
            throw new Error(context.getProgramInfoLog(next) ?? '風のシェーダーを作れませんでした')
        if (program) context.deleteProgram(program)
        program = next
        variant = variantName
    }

    function draw() {
        if (!gl || !projection || !running) return
        const source = map.getCanvas()
        if (canvas.width !== source.width || canvas.height !== source.height) {
            canvas.width = source.width
            canvas.height = source.height
        }
        canvas.style.width = `${source.clientWidth}px`
        canvas.style.height = `${source.clientHeight}px`
        if (!program || variant !== projection.shaderData.variantName) compile(projection)
        const now = performance.now()
        // 描画が長く空いたあとも、線を大きく飛ばさない
        const seconds = lastDraw ? Math.min(0.1, (now - lastDraw) / 1000) : 0
        lastDraw = now
        const loop = PATH_HOURS + TAIL_HOURS
        if (!reducedMotion.matches) hours = (hours + seconds * HOURS_PER_SECOND) % loop
        const uniform = (name: string) => gl!.getUniformLocation(program!, name)
        const data = projection.defaultProjectionData
        gl.viewport(0, 0, canvas.width, canvas.height)
        gl.clearColor(0, 0, 0, 0)
        gl.clear(gl.COLOR_BUFFER_BIT)
        gl.useProgram(program!)
        gl.uniformMatrix4fv(
            uniform('u_projection_matrix'),
            false,
            new Float32Array(data.mainMatrix),
        )
        gl.uniformMatrix4fv(
            uniform('u_projection_fallback_matrix'),
            false,
            new Float32Array(data.fallbackMatrix),
        )
        gl.uniform4f(uniform('u_projection_tile_mercator_coords'), ...data.tileMercatorCoords)
        gl.uniform4f(uniform('u_projection_clipping_plane'), ...data.clippingPlane)
        gl.uniform1f(uniform('u_projection_transition'), data.projectionTransition)
        gl.uniform2f(uniform('windViewport'), source.clientWidth, source.clientHeight)
        gl.uniform3f(uniform('windTime'), hours, loop, TAIL_HOURS)
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, instances)
    }

    function animate() {
        frame = 0
        if (!running || document.hidden || reducedMotion.matches) return
        if (performance.now() - lastDraw >= RENDER_QUALITY.outlineFrameMs) draw()
        frame = requestAnimationFrame(animate)
    }
    function resume() {
        if (!frame && running && !document.hidden) frame = requestAnimationFrame(animate)
    }
    const probe: CustomLayerInterface = {
        id: LAYER_ID,
        type: 'custom',
        render(_gl, input) {
            projection = input
        },
    }
    /** チェックと事例の切り替えの状態に合わせて、動かし始めるか、消えてから止める */
    function apply() {
        if (!gl || signal.aborted) return
        clearTimeout(hideTimer)
        const visible = toggle.checked && shown
        canvas.style.opacity = visible ? '1' : '0'
        if (visible) {
            if (running) return
            running = true
            if (!map.getLayer(LAYER_ID)) map.addLayer(probe)
            map.triggerRepaint()
            resume()
        } else
            hideTimer = window.setTimeout(() => {
                running = false
                cancelAnimationFrame(frame)
                frame = 0
                if (map.getLayer(LAYER_ID)) map.removeLayer(LAYER_ID)
            }, FADE_MS)
    }

    function start(grid: WindGrid) {
        gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false })
        if (!gl) throw new Error('風を描画できませんでした')
        const paths = createPaths(grid, center)
        instances = paths.length / FLOATS
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
        gl.bufferData(gl.ARRAY_BUFFER, paths, gl.STATIC_DRAW)
        for (const [index, size, offset] of [
            [0, 4, 0],
            [1, 4, 4],
            [2, 1, 8],
        ] as const) {
            gl.enableVertexAttribArray(index)
            gl.vertexAttribPointer(index, size, gl.FLOAT, false, FLOATS * 4, offset * 4)
            gl.vertexAttribDivisor(index, 1)
        }
        // 観測範囲の線や案内より下、地図のすぐ上に置く
        map.getCanvas().after(canvas)
        time.textContent = `${grid.time.slice(0, 10)} ${grid.time.slice(11, 16)} UTC`
        apply()
    }

    toggle.addEventListener('change', apply, { signal })
    document.addEventListener('visibilitychange', resume, { signal })
    reducedMotion.addEventListener('change', resume, { signal })
    map.on('render', draw)
    signal.addEventListener(
        'abort',
        () => {
            running = false
            cancelAnimationFrame(frame)
            clearTimeout(hideTimer)
            map.off('render', draw)
            if (map.getLayer(LAYER_ID)) map.removeLayer(LAYER_ID)
            gl?.getExtension('WEBGL_lose_context')?.loseContext()
            canvas.remove()
        },
        { once: true },
    )
    // データは、最初にオンにしたときに読み込む。失敗したときは、もう一度オンにすると読み直す
    let loading = false
    function load() {
        if (loading || gl || !toggle.checked) return
        loading = true
        error.textContent = ''
        loadWind(path, signal)
            .then((grid) => {
                if (!signal.aborted) start(grid)
            })
            .catch((reason: unknown) => {
                if (signal.aborted) return
                console.error('風を表示できませんでした', reason)
                error.textContent = '風を表示できませんでした。'
            })
            .finally(() => (loading = false))
    }
    toggle.addEventListener('change', load, { signal })
    toggle.disabled = false
    load()
    return {
        /** 事例の切り替えで地球を黒く沈めている間だけ、フェードで消しておく */
        setShown(next: boolean) {
            shown = next
            apply()
        },
    }
}
