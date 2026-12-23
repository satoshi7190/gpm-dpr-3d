import vertexShader from '../shaders/volume.vert.glsl?raw'
import fragmentShader from '../shaders/volume.frag.glsl?raw'
import revealShader from '../shaders/orbit-reveal.glsl?raw'
import { createTrackTexture } from './orbit-reveal'
import type { OrbitReveal } from './orbit-reveal'
import {
    BufferGeometry,
    Camera,
    Color,
    Data3DTexture,
    DataTexture,
    Float32BufferAttribute,
    HalfFloatType,
    GLSL3,
    LinearFilter,
    Matrix4,
    Mesh,
    RawShaderMaterial,
    RGBAFormat,
    Scene,
    Vector2,
    Vector3,
    Vector4,
} from 'three'
import type { WebGLRenderer } from 'three'
import type { VolumeSettings } from '../data/volume-types'
import { mercatorX, mercatorY, metersToMercator } from '../geo/map-coordinates'
import { EARTH_RADIUS } from '../geo/globe-coordinates'
import { projectedBounds, projectedPosition } from '../geo/map-projection'
import type { MapProjection } from '../geo/map-projection'
import { packVolume, repackBorder, volumeClipBounds } from '../data/volume-data'
import type { VolumeGrid } from '../data/volume-data'
import type { TrackClipping, TrackField } from '../clipping/track-clipping'
import { CATEGORIES, displayIndex, phaseVisibleValues } from '../config/dpr-variable'
import { releaseMaterial } from './shared-programs'
import { RENDER_QUALITY } from '../config/render-quality'

type Entry = {
    grid: VolumeGrid
    texture: Data3DTexture
    trackTexture: DataTexture
    material: RawShaderMaterial
    track?: TrackField
    /** 地域の中で最も手前の、軌道に沿う距離(km)。演出でまだ見えない地域を見分ける */
    firstAlongKm: number
    /** テクスチャを一度でも詰めたか。詰める前の地域は描かない */
    packed: boolean
}

// 地図が最後に設定した深度の範囲。描画のたびに getParameter で問い合わせると、
// GPUの処理が終わるまで待たされて画面が止まるため、depthRange の呼び出しを見て控えておく
const depthRanges = new WeakMap<WebGLRenderingContext | WebGL2RenderingContext, [number, number]>()
function depthRange(gl: WebGLRenderingContext | WebGL2RenderingContext) {
    let range = depthRanges.get(gl)
    if (!range) {
        // 控え始める前に設定された値だけは、一度だけ問い合わせる
        const current = gl.getParameter(gl.DEPTH_RANGE) as Float32Array
        const stored: [number, number] = [current[0]!, current[1]!]
        range = stored
        depthRanges.set(gl, stored)
        const original = gl.depthRange.bind(gl)
        gl.depthRange = (near: number, far: number) => {
            stored[0] = near
            stored[1] = far
            original(near, far)
        }
    }
    return range
}

/** 1フレームでテクスチャの詰め直しに使う時間の目安。超えたら残りは次のフレームに回す */
const PACK_BUDGET_MS = 12
/** 1フレームでGPUへ送り直すテクスチャの量の目安。細かい地域は1つで約4MBある */
const UPLOAD_BUDGET_BYTES = 4_000_000

export function createMapLibreVolume(
    renderer: WebGLRenderer,
    detailDimensions: [number, number, number],
    reveal: OrbitReveal,
) {
    const entries = new Map<string, Entry>()
    const geometry = new BufferGeometry()
    geometry.setAttribute(
        'position',
        new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    )
    const scene = new Scene(),
        camera = new Camera()
    const quad = new Mesh(geometry, new RawShaderMaterial())
    quad.material.dispose() // 各地域のシェーダーに差し替えるため、既定のマテリアルは不要。
    quad.frustumCulled = false
    scene.add(quad)
    const transform = new Matrix4(),
        clipMatrix = new Matrix4(),
        inverse = new Matrix4()
    const point = new Vector4()
    // 詰め直しが要る地域。新しく入った地域と、その周りで境界の値が変わる地域だけを詰め直す
    const dirty = new Set<string>()

    function overlaps(a: VolumeGrid, b: VolumeGrid) {
        return (
            a.bounds.east >= b.bounds.west &&
            a.bounds.west <= b.bounds.east &&
            a.bounds.north >= b.bounds.south &&
            a.bounds.south <= b.bounds.north
        )
    }
    function markNeighbours(grid: VolumeGrid, except: string) {
        for (const [id, entry] of entries)
            if (id !== except && overlaps(entry.grid, grid)) dirty.add(id)
    }

    /**
     * 続けて詰められる残りがあれば true を返す。まだ詰めていない地域から先に詰める。
     * 読み込みの途中では、詰め終えた地域の境界は書き直さない。隣が届くたびに何度も送り直すことになるため、
     * 読み込みがそろってから1回で済ませる
     */
    function refreshTextures(loading: boolean) {
        if (dirty.size === 0) return false
        const started = performance.now()
        const all = [...entries.values()].map((e) => e.grid)
        const order = [...dirty]
            .filter((id) => !loading || !entries.get(id)?.packed)
            .sort((a, b) => Number(entries.get(a)?.packed) - Number(entries.get(b)?.packed))
        let done = 0,
            uploaded = 0
        for (const id of order) {
            done++
            dirty.delete(id)
            const entry = entries.get(id)
            if (!entry) continue
            const neighbours = all.filter(
                (other) => other !== entry.grid && overlaps(other, entry.grid),
            )
            const data = (entry.texture.image.data as Uint16Array | null) ?? entry.grid.packed
            if (data) repackBorder(data, entry.grid, neighbours)
            entry.texture.image.data = data ?? packVolume(entry.grid, neighbours).data
            entry.grid.packed = undefined
            uploaded += entry.texture.image.data!.byteLength
            entry.texture.needsUpdate = true
            entry.packed = true
            if (uploaded > UPLOAD_BUDGET_BYTES || performance.now() - started > PACK_BUDGET_MS)
                break
        }
        return done < order.length
    }

    return {
        add(id: string, grid: VolumeGrid, track?: TrackField) {
            const previous = entries.get(id)
            previous?.texture.dispose()
            previous?.trackTexture.dispose()
            if (previous) releaseMaterial(renderer, 'volume', previous.material)
            const [nx, ny, nz] = grid.dimensions
            const texture = new Data3DTexture(null, nx + 2, ny + 2, nz + 2)
            texture.format = RGBAFormat
            texture.type = HalfFloatType
            // 半精度のテクスチャは WebGL2 なら必ず線形補間できる。32bitのときのような拡張の確認は要らない
            texture.minFilter = texture.magFilter = LinearFilter
            const trackTexture = createTrackTexture(track)
            const material = new RawShaderMaterial({
                glslVersion: GLSL3,
                transparent: true,
                depthTest: true,
                depthWrite: false,
                vertexShader,
                fragmentShader: fragmentShader.replace('// ORBIT_REVEAL', revealShader),
                uniforms: {
                    ...reveal.forTile(trackTexture, grid.bounds),
                    mercatorProjection: { value: false },
                    volume: { value: texture },
                    clipToLocal: { value: new Matrix4() },
                    localToClip: { value: new Matrix4() },
                    trackField: { value: trackTexture },
                    trackEnabled: { value: false },
                    trackLimits: { value: new Vector2() },
                    viewport: { value: new Vector2() },
                    depthRange: { value: new Vector2(0, 1) },
                    dimensions: { value: new Vector3(nx, ny, nz) },
                    densityDimensions: { value: new Vector3(...detailDimensions) },
                    clipMin: { value: new Vector3() },
                    clipMax: { value: new Vector3() },
                    region: { value: new Vector4() },
                    projectionBounds: { value: new Vector4() },
                    heightRange: { value: new Vector2() },
                    sphereAnchor: { value: new Vector3() },
                    longitudeRange: { value: new Vector2() },
                    cellSize: { value: 0.001 },
                    heightClipping: { value: false },
                    threshold: { value: 0.5 },
                    reflectivity: { value: false },
                    valueScale: { value: grid.valueScale ?? 1 },
                    displayFrom: { value: 0 },
                    displayTo: { value: 0 },
                    mosaicProgress: { value: 1 },
                    phaseVisible: { value: new Vector3(1, 1, 1) },
                    maxRain: { value: 1e20 },
                    opacity: { value: 0.55 },
                    exaggeration: { value: 5 },
                    stepScale: { value: 0.45 },
                    maxSteps: { value: 768 },
                    time: { value: 0 },
                    palette: {
                        value: [
                            '#3b82f6',
                            '#22d3ee',
                            '#4ade80',
                            '#facc45',
                            '#fa7317',
                            '#f04545',
                        ].map((c) => new Color(c)),
                    },
                    // 雨と雪の表示の色。雨・混相・雪の順で、凡例と同じ
                    phaseColors: { value: CATEGORIES.phase.colors.map((c) => new Color(c)) },
                    // 降水タイプの色。層状性・その他・対流性の順
                    typeColors: {
                        value: CATEGORIES.precipType.colors.map((c) => new Color(c)),
                    },
                },
            })
            let firstAlongKm = track ? Infinity : -Infinity
            for (const along of track?.alongValues ?? [])
                firstAlongKm = Math.min(firstAlongKm, along)
            entries.set(id, {
                grid,
                texture,
                trackTexture,
                material,
                track,
                firstAlongKm,
                packed: false,
            })
            dirty.add(id)
            markNeighbours(grid, id)
        },
        /** 読み込んだ地域をすべてテクスチャに詰め、境界も隣に合わせ終えたか */
        settled() {
            return dirty.size === 0
        },
        remove(id: string) {
            const entry = entries.get(id)
            entry?.texture.dispose()
            entry?.trackTexture.dispose()
            if (entry) releaseMaterial(renderer, 'volume', entry.material)
            entries.delete(id)
            dirty.delete(id)
            if (entry) markNeighbours(entry.grid, id)
        },
        render(
            projection: Matrix4,
            anchor: Vector3,
            settings: VolumeSettings,
            width: number,
            height: number,
            motion: 'still' | 'moving' | 'flying',
            trackClip: TrackClipping,
            mapProjection: MapProjection,
            loading: boolean,
        ) {
            const morePacking = refreshTextures(loading)
            const range = depthRange(renderer.getContext())
            inverse.copy(projection).invert()
            point.set(0, 0, 1, 0).applyMatrix4(inverse)
            const cameraPosition = new Vector3(
                point.x / point.w,
                point.y / point.w,
                point.z / point.w,
            ).add(anchor)
            const mercator = mapProjection === 'mercator'
            // 現在の投影座標で、カメラから遠い地域から順に合成する。
            const distance = (e: Entry) => {
                const b = e.grid.bounds
                return cameraPosition.distanceToSquared(
                    new Vector3(
                        ...projectedPosition(
                            mapProjection,
                            (b.west + b.east) / 2,
                            (b.south + b.north) / 2,
                        ),
                    ),
                )
            }
            const ordered = [...entries.values()].sort((a, b) => distance(b) - distance(a))
            renderer.setScissorTest(true)
            try {
                for (const { grid, material, track, packed, firstAlongKm } of ordered) {
                    if (!packed) continue
                    const b = grid.bounds,
                        clip = volumeClipBounds(b, settings, trackClip, track)
                    if (!clip) continue
                    const north = mercatorY(b.north),
                        south = mercatorY(b.south)
                    const tileAnchor = new Vector3(
                        ...projectedPosition(
                            mapProjection,
                            (b.west + b.east) / 2,
                            (b.south + b.north) / 2,
                        ),
                    )
                    const bounds = projectedBounds(mapProjection, clip, settings.exaggeration)
                    transform.makeTranslation(
                        tileAnchor.x - anchor.x,
                        tileAnchor.y - anchor.y,
                        tileAnchor.z - anchor.z,
                    )
                    clipMatrix.multiplyMatrices(projection, transform)
                    const u = material.uniforms
                    u.mercatorProjection!.value = mercator
                    // 長時間開いても精度が落ちないよう、1時間で巻き戻す
                    u.time!.value = (performance.now() / 1000) % 3600
                    u.trackEnabled!.value = trackClip.enabled && Boolean(track)
                    u.trackLimits!.value.set(trackClip.minKm, trackClip.maxKm)
                    u.localToClip!.value.copy(clipMatrix)
                    u.clipToLocal!.value.copy(clipMatrix).invert()
                    u.viewport!.value.set(width, height)
                    u.depthRange!.value.set(range[0], range[1])
                    u.region!.value.set(b.south, b.north, b.minHeight, b.maxHeight)
                    u.projectionBounds!.value.set(north, south, 0, 0)
                    u.sphereAnchor!.value.copy(tileAnchor)
                    u.longitudeRange!.value.set(b.west, b.east)
                    const [nx, ny, nz] = grid.dimensions
                    u.cellSize!.value = mercator
                        ? Math.min(
                              (mercatorX(b.east) - mercatorX(b.west)) / nx,
                              (south - north) / ny,
                              ((b.maxHeight - b.minHeight) *
                                  settings.exaggeration *
                                  metersToMercator(Math.max(b.south, Math.min(0, b.north)))) /
                                  nz,
                          )
                        : Math.min(
                              ((((b.east - b.west) * Math.PI) / 180) *
                                  Math.cos(
                                      (Math.max(Math.abs(b.south), Math.abs(b.north)) * Math.PI) /
                                          180,
                                  )) /
                                  nx,
                              ((b.north - b.south) * Math.PI) / 180 / ny,
                              ((b.maxHeight - b.minHeight) * settings.exaggeration) /
                                  EARTH_RADIUS /
                                  nz,
                          )
                    u.heightRange!.value.set(clip.minHeight, clip.maxHeight)
                    u.heightClipping!.value = settings.clipping?.axis === 'height'
                    const lo = u.clipMin!.value as Vector3,
                        hi = u.clipMax!.value as Vector3
                    lo.fromArray(bounds.min).sub(tileAnchor)
                    hi.fromArray(bounds.max).sub(tileAnchor)
                    // 描く範囲を画面上の投影範囲に絞り、地域ごとに全画面をレイマーチしないようにする。
                    let minX = 1,
                        minY = 1,
                        maxX = -1,
                        maxY = -1,
                        crossesNear = false
                    for (let z = 0; z < 2; z++)
                        for (let y = 0; y < 2; y++)
                            for (let x = 0; x < 2; x++) {
                                point
                                    .set(x ? hi.x : lo.x, y ? hi.y : lo.y, z ? hi.z : lo.z, 1)
                                    .applyMatrix4(clipMatrix)
                                if (point.w <= 0) {
                                    crossesNear = true
                                    continue
                                }
                                minX = Math.min(minX, point.x / point.w)
                                maxX = Math.max(maxX, point.x / point.w)
                                minY = Math.min(minY, point.y / point.w)
                                maxY = Math.max(maxY, point.y / point.w)
                            }
                    if (crossesNear) {
                        minX = minY = -1
                        maxX = maxY = 1
                    }
                    const x0 = Math.max(0, Math.floor((minX + 1) * 0.5 * width)),
                        y0 = Math.max(0, Math.floor((minY + 1) * 0.5 * height))
                    const x1 = Math.min(width, Math.ceil((maxX + 1) * 0.5 * width)),
                        y1 = Math.min(height, Math.ceil((maxY + 1) * 0.5 * height))
                    if (x0 >= x1 || y0 >= y1) continue
                    // 演出でまだ1つも見えない地域は、隠れた降水を全歩数たどるだけになるので1画素に絞る。
                    // 描画自体は省かず、シェーダーの作成とテクスチャの転送を見え始める前に済ませる
                    if (reveal.hidesFrom(firstAlongKm)) renderer.setScissor(x0, y0, 1, 1)
                    else renderer.setScissor(x0, y0, x1 - x0, y1 - y0)
                    u.threshold!.value = settings.threshold
                    u.reflectivity!.value = settings.reflectivity ?? false
                    u.displayTo!.value = displayIndex(settings)
                    u.displayFrom!.value = settings.displayFrom ?? displayIndex(settings)
                    u.mosaicProgress!.value = settings.mosaicProgress ?? 1
                    ;(u.phaseVisible!.value as Vector3).set(...phaseVisibleValues(settings))
                    u.maxRain!.value = settings.maxRain
                    u.opacity!.value = settings.opacity
                    u.exaggeration!.value = settings.exaggeration
                    u.stepScale!.value = RENDER_QUALITY.stepScale[motion]
                    u.maxSteps!.value = RENDER_QUALITY.maxSteps[motion]
                    material.transparent = settings.opacity < 1
                    material.depthWrite = settings.opacity >= 1
                    quad.material = material
                    renderer.render(scene, camera)
                }
            } finally {
                renderer.setScissorTest(false)
            }
            // 詰め直しが残っていれば true。呼び出し側が次のフレームを描かせる
            return morePacking
        },
        dispose() {
            for (const e of entries.values()) {
                e.texture.dispose()
                e.trackTexture.dispose()
                releaseMaterial(renderer, 'volume', e.material)
            }
            entries.clear()
            geometry.dispose()
        },
    }
}
