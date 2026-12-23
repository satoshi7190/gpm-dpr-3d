import fragmentColor from '../shaders/cloud-relief.frag-color.glsl?raw'
import {
    BufferGeometry,
    DoubleSide,
    Float32BufferAttribute,
    Mesh,
    MeshBasicMaterial,
    Scene,
    Uint32BufferAttribute,
} from 'three'
import type { Camera, WebGLProgramParametersWithUniforms, WebGLRenderer } from 'three'
import { releaseMaterial } from './shared-programs'
import type { CloudReliefStore } from '../data/cloud-relief'
import { mercatorX, mercatorY, metersToMercator } from '../geo/map-coordinates'

/** 一度に描くタイルの上限。超えるときは1段粗い段階にする */
const MAX_VISIBLE_TILES = 28
/** 作った面を残しておく数の上限。超えたら、長く使っていないものから捨てる */
const MAX_CACHED_TILES = 64
/** 同時に読み込むタイルの数 */
const CONCURRENT_LOADS = 4
/** 南北60度の端を、この幅（度）で徐々に透明にする。2Dの雲画像と同じ */
const EDGE_FADE_DEGREES = 10

type Bounds = { west: number; south: number; east: number; north: number }
type Entry = {
    state: 'loading' | 'ready' | 'failed'
    mesh?: Mesh<BufferGeometry, MeshBasicMaterial>
    origin: [number, number]
    controller: AbortController
    lastUsed: number
}

/** ズームに合わせて、使いたい段階の番号を返す。0が最も粗い */
function preferredLevel(zoom: number, count: number) {
    const level = zoom >= 4.5 ? 2 : zoom >= 3 ? 1 : 0
    return Math.min(level, count - 1)
}

/**
 * 全球の雲頂の高さで持ち上げた白い面を描く。見えている範囲のタイルだけを、ズームに合った段階で読む。
 * 高さの強調は、3D降水と同じ倍率をモデル行列で掛ける。
 * 3D降水のあとに描き、雲の下の降水は半透明の雲越しに見せる。
 */
export function createCloudRelief(
    project: (shader: WebGLProgramParametersWithUniforms) => void,
    repaint: () => void,
) {
    const scene = new Scene()
    // 全タイルで1つの材質を使い、シェーダーの作成を1回で済ませる
    const material = new MeshBasicMaterial({
        side: DoubleSide,
        transparent: true,
        depthTest: true,
        // 雲は奥の面も透かして見せるので、深度を書き込まない
        depthWrite: false,
        toneMapped: false,
    })
    material.customProgramCacheKey = () => 'cloud-relief-v8'
    material.onBeforeCompile = (shader) => {
        shader.vertexShader =
            'attribute float cloudTopHeight;\nattribute float cloudEdgeFade;\n' +
            'varying float cloudHeight;\nvarying float cloudFade;\n' +
            shader.vertexShader.replace(
                '#include <begin_vertex>',
                '#include <begin_vertex>\ncloudHeight = cloudTopHeight;\ncloudFade = cloudEdgeFade;',
            )
        shader.fragmentShader =
            'varying float cloudHeight;\nvarying float cloudFade;\n' +
            shader.fragmentShader.replace(
                '#include <color_fragment>',
                `#include <color_fragment>\n${fragmentColor}`,
            )
        project(shader)
    }
    let usedRenderer: WebGLRenderer | undefined
    let store: CloudReliefStore | undefined
    const entries = new Map<string, Entry>()
    const queue: string[] = []
    let loading = 0
    let desired = new Set<string>()
    let shown: string[] = []
    let frame = 0

    function parse(key: string) {
        const [level, row, column] = key.split('/').map(Number) as [number, number, number]
        return { level, row, column }
    }

    function tileBounds(level: number, row: number, column: number): Bounds {
        const { origin, step } = store!.manifest.levels[level]!
        const size = store!.manifest.tileSize
        return {
            west: origin[0] + column * size * step[0],
            east: origin[0] + (column + 1) * size * step[0],
            south: origin[1] + row * size * step[1],
            north: origin[1] + (row + 1) * size * step[1],
        }
    }

    /** 範囲にかかる、雲のあるタイルのキー。範囲が無いときは全タイル */
    function tilesIn(level: number, view: Bounds | undefined) {
        const { columns, occupied } = store!.manifest.levels[level]!
        const keys: string[] = []
        for (const index of occupied) {
            const row = Math.floor(index / columns),
                column = index % columns
            if (view) {
                const b = tileBounds(level, row, column)
                if (b.north < view.south || b.south > view.north) continue
                // 表示範囲は日付変更線をまたぐと±180度の外まで伸びるので、360度ずらしても調べる
                if (![-360, 0, 360].some((k) => b.west + k <= view.east && b.east + k >= view.west))
                    continue
            }
            keys.push(`${level}/${row}/${column}`)
        }
        return keys
    }

    function build(key: string, heights: Uint8Array) {
        const { level, row, column } = parse(key)
        const { origin, step } = store!.manifest.levels[level]!
        const size = store!.manifest.tileSize,
            n = size + 1
        const heightStep = store!.manifest.heightStep
        const b = tileBounds(level, row, column)
        const center: [number, number] = [
            mercatorX((b.west + b.east) / 2),
            mercatorY((b.south + b.north) / 2),
        ]
        const positions = new Float32Array(n * n * 3)
        const tops = new Float32Array(n * n)
        const fades = new Float32Array(n * n)
        for (let y = 0; y < n; y++) {
            const latitude = Math.max(-85, Math.min(85, origin[1] + (row * size + y) * step[1]))
            const my = mercatorY(latitude) - center[1]
            const scale = metersToMercator(latitude)
            const edge = Math.min(1, Math.max(0, (60 - Math.abs(latitude)) / EDGE_FADE_DEGREES))
            const fade = edge * edge * (3 - 2 * edge)
            for (let x = 0; x < n; x++) {
                const i = x + y * n
                const meters = heights[i]! * heightStep
                positions[i * 3] = mercatorX(origin[0] + (column * size + x) * step[0]) - center[0]
                positions[i * 3 + 1] = my
                positions[i * 3 + 2] = meters * scale
                tops[i] = meters
                fades[i] = fade
            }
        }
        // 4隅とも雲のない升目は三角形を作らない
        const indices: number[] = []
        for (let y = 0; y < size; y++)
            for (let x = 0; x < size; x++) {
                const i = x + y * n
                if (!heights[i] && !heights[i + 1] && !heights[i + n] && !heights[i + n + 1])
                    continue
                indices.push(i, i + 1, i + n, i + 1, i + n + 1, i + n)
            }
        if (!indices.length) return { origin: center }
        const geometry = new BufferGeometry()
        geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
        geometry.setAttribute('cloudTopHeight', new Float32BufferAttribute(tops, 1))
        geometry.setAttribute('cloudEdgeFade', new Float32BufferAttribute(fades, 1))
        geometry.setIndex(new Uint32BufferAttribute(indices, 1))
        const mesh = new Mesh(geometry, material)
        mesh.frustumCulled = false
        mesh.visible = false
        scene.add(mesh)
        return { mesh, origin: center }
    }

    function pump() {
        while (loading < CONCURRENT_LOADS && queue.length) {
            const key = queue.shift()!
            const entry = entries.get(key)
            // 読み込みを待つあいだに見えなくなったタイルは読まない
            if (!entry || entry.state !== 'loading' || !desired.has(key)) {
                if (entry?.state === 'loading') entries.delete(key)
                continue
            }
            const current = store!
            const { level, row, column } = parse(key)
            loading++
            current
                .readTile(level, row, column, entry.controller.signal)
                .then(
                    (heights) => {
                        if (store !== current || entries.get(key) !== entry) return
                        Object.assign(entry, build(key, heights), { state: 'ready' })
                    },
                    () => {
                        if (entries.get(key) === entry) entry.state = 'failed'
                    },
                )
                .finally(() => {
                    loading--
                    if (store === current) {
                        pump()
                        repaint()
                    }
                })
        }
    }

    function discard(key: string) {
        const entry = entries.get(key)
        if (!entry) return
        entry.controller.abort()
        if (entry.mesh) {
            scene.remove(entry.mesh)
            entry.mesh.geometry.dispose()
        }
        entries.delete(key)
    }

    function evict() {
        if (entries.size <= MAX_CACHED_TILES) return
        const keep = new Set([...desired, ...shown])
        const old = [...entries]
            .filter(([key, entry]) => !keep.has(key) && entry.state !== 'loading')
            .sort((a, b) => a[1].lastUsed - b[1].lastUsed)
        for (const [key] of old.slice(0, entries.size - MAX_CACHED_TILES)) discard(key)
    }

    function clear() {
        for (const key of [...entries.keys()]) discard(key)
        queue.length = 0
        desired = new Set()
        shown = []
    }

    return {
        /** 雲頂の高さのデータを差し替える。undefined で消す */
        set(next: CloudReliefStore | undefined) {
            clear()
            store = next
        },
        has() {
            return Boolean(store)
        },
        /** 地図のズームと表示範囲から、描くタイルを決めて読み込む */
        update(zoom: number, view: Bounds) {
            if (!store) return
            frame++
            const count = store.manifest.levels.length
            // 地球全体が見えるほど引いたときは、範囲で絞らず最も粗い段階を全部使う
            const whole = zoom < 2.5 || view.east - view.west >= 360
            let level = whole ? 0 : preferredLevel(zoom, count)
            let keys = tilesIn(level, whole ? undefined : view)
            while (level > 0 && keys.length > MAX_VISIBLE_TILES) keys = tilesIn(--level, view)
            desired = new Set(keys)
            for (const key of keys) {
                if (entries.has(key)) continue
                entries.set(key, {
                    state: 'loading',
                    origin: [0, 0],
                    controller: new AbortController(),
                    lastUsed: frame,
                })
                queue.push(key)
            }
            pump()
            // 段階が変わったときは、新しい段階のタイルがそろうまで前のタイルを描き続ける。
            // 同じ段階のまま動かしたときは、読み込めたタイルから描く
            const ready = keys.every((key) => entries.get(key)?.state !== 'loading')
            const sameLevel = shown.every((key) => parse(key).level === level)
            if (ready || sameLevel || !shown.some((key) => entries.get(key)?.state === 'ready'))
                shown = keys.filter((key) => entries.get(key)?.state === 'ready')
            for (const key of shown) entries.get(key)!.lastUsed = frame
            evict()
        },
        render(
            renderer: WebGLRenderer,
            camera: Camera,
            x: number,
            y: number,
            exaggeration: number,
            opacity: number,
        ) {
            usedRenderer = renderer
            material.opacity = opacity
            const visible = new Set(shown)
            let any = false
            for (const [key, entry] of entries) {
                if (!entry.mesh) continue
                entry.mesh.visible = visible.has(key)
                if (!entry.mesh.visible) continue
                any = true
                entry.mesh.position.set(entry.origin[0] - x, entry.origin[1] - y, 0)
                entry.mesh.scale.z = exaggeration
            }
            if (any) renderer.render(scene, camera)
        },
        dispose() {
            clear()
            store = undefined
            releaseMaterial(usedRenderer, 'cloud-relief', material)
        },
    }
}
