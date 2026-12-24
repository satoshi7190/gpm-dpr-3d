import { Vector2, WebGLRenderer } from 'three'
import type {
    Camera,
    LineBasicMaterial,
    Material,
    Scene,
    WebGLProgramParametersWithUniforms,
} from 'three'
import type { Map } from 'maplibre-gl'
import { RENDER_QUALITY } from '../config/render-quality'
import { releaseMaterial } from './shared-programs'
import vertexHeader from '../shaders/outline.vert-header.glsl?raw'
import vertexMain from '../shaders/outline.vert-main.glsl?raw'
import fragmentHeader from '../shaders/outline.frag-header.glsl?raw'
import fragmentColor from '../shaders/outline.frag-color.glsl?raw'

type OutlineCanvas = { renderer: WebGLRenderer; owner?: object }
const outlineCanvases = new WeakMap<Map, OutlineCanvas>()

/**
 * 輪郭を描くCanvas。地図ごとに1つだけ作り、事例を切り替えても使い回す。
 * 作り直すと、WebGLの準備とシェーダーの作成で、次の事例が出る直前に画面が止まる
 */
function outlineCanvas(map: Map) {
    const existing = outlineCanvases.get(map)
    if (existing) return existing
    const renderer = new WebGLRenderer({ alpha: true, antialias: true })
    renderer.setClearColor(0, 0)
    const canvas = renderer.domElement
    canvas.className = 'pointer-events-none absolute inset-0'
    canvas.setAttribute('aria-hidden', 'true')
    canvas.dataset.outlineCanvas = ''
    // WebGLの線は1pxでしか描けないので、暗い縁取りと水色のにじみで太く見せ、地図の上で目立たせる。
    if (RENDER_QUALITY.outlineGlow)
        canvas.style.filter = 'drop-shadow(0 0 1px #020617) drop-shadow(0 0 3px #67e8f9b3)'
    map.getCanvasContainer().append(canvas)
    const created: OutlineCanvas = { renderer }
    outlineCanvases.set(map, created)
    map.once('remove', () => {
        outlineCanvases.delete(map)
        renderer.dispose()
        renderer.forceContextLoss()
        canvas.remove()
    })
    return created
}

/** 地図・降水の描画とは独立して、透明なCanvas上の輪郭だけを動かす。 */
export function createAnimatedOutlines(
    map: Map,
    scene: Scene,
    camera: Camera,
    material: LineBasicMaterial,
    compileProjection: (shader: WebGLProgramParametersWithUniforms) => void,
    beforeDraw: (now: number, reducedMotion: boolean) => void,
) {
    const uniforms = {
        outlineOffset: { value: 0 },
        outlinePeriod: { value: 1 / 512 },
        outlineBehind: { value: new Vector2() },
    }
    // ズーム0での破線1周期の長さ。メルカトル座標で、地図の幅を1とする。
    const basePeriod = 36 / 512
    let lastNow = 0
    material.onBeforeCompile = (shader) => {
        compileProjection(shader)
        Object.assign(shader.uniforms, uniforms)
        shader.vertexShader = (vertexHeader + shader.vertexShader).replace(
            'void main() {',
            vertexMain,
        )
        shader.fragmentShader = (fragmentHeader + shader.fragmentShader).replace(
            '#include <color_fragment>',
            fragmentColor,
        )
    }
    material.customProgramCacheKey = () => 'animated-outline-v4'
    const shared = outlineCanvas(map)
    const { renderer } = shared
    const canvas = renderer.domElement
    // 層の入れ替えでは、新しい層を作ってから古い層を片付ける。
    // 古い層が新しい層の輪郭を消さないよう、今どちらが使っているかを持っておく
    const owner = {}
    shared.owner = owner
    canvas.style.display = 'none'
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0,
        ready = false,
        visible = false,
        disposed = false
    function draw() {
        if (!ready || disposed || document.hidden || shared.owner !== owner) return
        const now = performance.now()
        beforeDraw(now, reducedMotion.matches)
        // 模様を地図上の距離で進める。速さはズームから決め、画面上では一定にする。
        // 1フレームが長く空いたときは進めすぎないよう、経過時間を0.1秒で打ち切る。
        const seconds = lastNow ? Math.min((now - lastNow) / 1000, 0.1) : 0
        lastNow = now
        if (reducedMotion.matches) uniforms.outlineOffset.value = 0
        else {
            const speed = (1.2 * basePeriod) / 2 ** map.getZoom()
            // どのズームの周期もbasePeriodを割り切るので、ここで折り返しても模様は変わらない。
            // 値を小さく保ち、長時間開いてもGPUの浮動小数点精度を落とさない。
            uniforms.outlineOffset.value =
                (uniforms.outlineOffset.value + speed * seconds) % basePeriod
        }
        renderer.render(scene, camera)
    }
    function animate() {
        frame = 0
        if (disposed || !ready || !visible || document.hidden || reducedMotion.matches) return
        if (performance.now() - lastNow >= RENDER_QUALITY.outlineFrameMs) draw()
        frame = requestAnimationFrame(animate)
    }
    function resume() {
        if (disposed) return
        if (frame) cancelAnimationFrame(frame)
        frame = 0
        if (visible) {
            draw()
            if (ready && !document.hidden && !reducedMotion.matches)
                frame = requestAnimationFrame(animate)
        }
    }
    document.addEventListener('visibilitychange', resume)
    reducedMotion.addEventListener('change', resume)
    return {
        redraw: draw,
        /** 左右の面が降水の向こうにあるかを渡す。向こうにある面の地面と縦の線を薄くする。 */
        setBehind(min: boolean, max: boolean) {
            uniforms.outlineBehind.value.set(Number(min), Number(max))
        },
        update(show: boolean) {
            if (disposed || shared.owner !== owner) return
            visible = show
            canvas.style.display = show ? 'block' : 'none'
            if (!show) {
                if (frame) cancelAnimationFrame(frame)
                frame = 0
                return
            }
            const source = map.getCanvas()
            if (canvas.width !== source.width || canvas.height !== source.height)
                renderer.setSize(source.width, source.height, false)
            canvas.style.width = `${source.clientWidth}px`
            canvas.style.height = `${source.clientHeight}px`
            // 破線の長さはズームの整数段ごとに半分にする。2倍の関係なら切り替わっても
            // 元の模様の頭が残るので、ズーム中に模様が線の上を流れるようには見えない。
            // 近づいたときは破線を粗くする。ズーム6と7では半分にせず、画面上の長さを6以上で2倍、7以上で4倍にする。
            const step = Math.max(0, Math.floor(map.getZoom()))
            uniforms.outlinePeriod.value =
                basePeriod / 2 ** (step - Math.max(0, Math.min(2, step - 5)))
            ready = true
            draw()
            if (!frame && !document.hidden && !reducedMotion.matches)
                frame = requestAnimationFrame(animate)
        },
        /** 輪郭のCanvasで使った材質を片付ける。次の事例のためにシェーダーは残す */
        releaseMaterials(faces: Material[]) {
            releaseMaterial(renderer, 'outline', material)
            for (const face of faces) releaseMaterial(renderer, 'outline-face', face)
        },
        dispose() {
            disposed = true
            if (frame) cancelAnimationFrame(frame)
            document.removeEventListener('visibilitychange', resume)
            reducedMotion.removeEventListener('change', resume)
            if (shared.owner !== owner) return
            shared.owner = undefined
            canvas.style.display = 'none'
        },
    }
}
