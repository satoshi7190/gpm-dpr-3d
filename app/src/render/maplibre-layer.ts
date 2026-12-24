import {
    BufferGeometry,
    Camera,
    LineBasicMaterial,
    LineSegments,
    Mesh,
    MeshBasicMaterial,
    DoubleSide,
    Matrix4,
    Scene,
    Vector3,
    Vector4,
} from 'three'
import type { WebGLRenderer } from 'three'
import type { CustomLayerInterface, Map as MapLibreMap } from 'maplibre-gl'
import { chooseLevels, textureValueScale } from '../data/orbit-data'
import { prepareOrbitReplacement } from '../data/orbit-replacement'
import {
    displayIndex,
    dprRange,
    isCategoryVariable,
    manifestVariable,
} from '../config/dpr-variable'
import type {
    DetailLevel,
    OrbitData,
    OrbitLevelCandidate,
    OrbitTile,
    TileValues,
} from '../data/orbit-data'
import type { OrbitProgress, VolumeSettings } from '../data/volume-types'
import { volumeClipBounds } from '../data/volume-data'
import { mercatorX, mercatorY } from '../geo/map-coordinates'
import { createMapLibreVolume } from './maplibre-volume'
import { createTrackProjection, observationTrackLimits } from '../clipping/track-clipping'
import type { TrackClipping, TrackField } from '../clipping/track-clipping'
import type { ClippingSelection, GridBounds } from '../clipping/volume-clipping'
import type { ScreenBox } from '../clipping/pick-chunks'
import { createGlobeMaterialProjection } from './globe-material'
import { earthOccludes, globePosition } from '../geo/globe-coordinates'
import { projectedBounds, projectedPosition } from '../geo/map-projection'
import type { MapProjection } from '../geo/map-projection'
import { createMapLibreSurface } from './maplibre-surface'
import { createCloudRelief } from './cloud-relief'
import type { CloudReliefStore } from '../data/cloud-relief'
import { mapRenderer } from './shared-programs'
import { RENDER_QUALITY } from '../config/render-quality'
import { cloudReliefEnabled, onCloudReliefChange } from '../config/cloud-relief'
import { createOrbitReveal } from './orbit-reveal'
import { showSurface } from '../data/surface-data'
import { createTrackGuides } from '../clipping/track-guides'
import { createHeightGuide } from '../clipping/height-guide'
import { createHeightFace } from '../clipping/height-face'
import { createClippingRoof } from '../clipping/clipping-roof'
import { createClippingFacePicker } from '../clipping/clipping-face-picker'
import { createAnimatedOutlines } from './animated-outlines'
import { createFaceHoverFade } from '../clipping/face-hover-fade'
import { createClippingHeightScale } from '../clipping/clipping-height-scale'
import { createOutlinePicker } from '../clipping/clipping-outline'
import { guidesVisible, onGuidesVisibleChange } from '../config/guide-visibility'

import type { OutlineHit, OutlinePoint } from '../clipping/clipping-outline'

/**
 * 同時に読み込む地域の数。1地域は数KBと軽く、通信の往復を待つ時間のほうが長いので、
 * 止まっているときは多めに読む。動いている間は、差し替えの処理で動きが止まらないよう少なくする
 */
const CONCURRENT_LOADS = { still: 8, moving: 3 }

// 表示の種類の切り替えで、前の表示が消えてから次の表示が出そろうまでの時間。前半で消え、後半で出る
const MOSAIC_DURATION = 1100

// 上面の色。ふだんは指したときだけ黄色に光らせ、事例の切り替えで次の観測帯を出すときは水色で塗る
const ROOF_HOVER_COLOR = '#ffe94d'
const ROOF_FILL_COLOR = '#22d3ee'
const ROOF_FILL_OPACITY = 0.38
const ROOF_FILL_FADE_MS = 700

/** 雲の立体表示を、事例の切り替えで消すときと戻すときにかける時間。重い端末では早く消す */
const CLOUD_RELIEF_FADE_MS = RENDER_QUALITY.cloudReliefInFlight ? 700 : 300

export function createMapLibreLayer(
    map: MapLibreMap,
    data: OrbitData,
    report: (progress: OrbitProgress) => void,
    layerId = 'precipitation-volume',
) {
    let { manifest } = data
    const camera = new Camera(),
        anchor = new Matrix4()
    const globe = createGlobeMaterialProjection()
    const globeMatrix = new Matrix4(),
        cameraPoint = new Vector4()
    let projectionReady = false
    let projection: MapProjection = 'vertical-perspective'
    const track = manifest.track.length >= 2 ? createTrackProjection(manifest.track) : undefined
    const reveal = createOrbitReveal(track)
    const compileGuide: typeof globe.compile = (shader) => {
        globe.compile(shader)
        reveal.compileGuide(shader)
    }
    const surface = createMapLibreSurface(globe.compile, reveal, manifest.swaths)
    // 雲の立体表示。雲頂の高さは観測事例ごとに呼び出し側から渡す
    const cloudRelief = createCloudRelief(globe.compile, () => {
        if (!disposed) map.triggerRepaint()
    })
    const clippingLimits = track
        ? observationTrackLimits(track, manifest.swaths)
        : { minKm: -200, maxKm: 200 }
    const trackFields = new Map<string, TrackField>()
    let trackClip: TrackClipping = { enabled: false, ...clippingLimits, showPlanes: true }
    let outlineMinKm = clippingLimits.minKm,
        outlineMaxKm = clippingLimits.maxKm
    let outlineHeight = Math.floor(manifest.maxHeight / 100) / 10
    const planeOrigin: [number, number] = [
        mercatorX(manifest.center[0]),
        mercatorY(manifest.center[1]),
    ]
    const guides = track ? createTrackGuides(track, planeOrigin, clippingLimits) : undefined
    const planeScene = new Scene(),
        planeGeometry = guides?.geometry ?? new BufferGeometry()
    const planeMaterial = new LineBasicMaterial({
        vertexColors: true,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 1,
    })
    const planes = new LineSegments(planeGeometry, planeMaterial)
    planes.frustumCulled = false
    planeScene.add(planes)
    const roof = track ? createClippingRoof(track, planeOrigin, clippingLimits) : undefined
    const heightGeometry = roof?.outline ?? createHeightGuide(manifest.swaths ?? [], planeOrigin)
    const heightOutline = new LineSegments(heightGeometry, planeMaterial)
    heightOutline.frustumCulled = false
    heightOutline.visible = false
    planeScene.add(heightOutline)
    const faceGeometry = guides?.faceGeometry ?? new BufferGeometry()
    const faceMaterials = [0, 1].map(() => {
        const material = new MeshBasicMaterial({
            color: '#67e8f9',
            transparent: true,
            opacity: 0,
            side: DoubleSide,
            depthTest: false,
            depthWrite: false,
        })
        material.onBeforeCompile = compileGuide
        material.customProgramCacheKey = () => 'clipping-face-v2-scan'
        return material
    })
    const faces = new Mesh(faceGeometry, faceMaterials)
    faces.frustumCulled = false
    faces.renderOrder = -1
    planeScene.add(faces)
    const heightFaceMaterial = new MeshBasicMaterial({
        color: ROOF_HOVER_COLOR,
        transparent: true,
        opacity: 0,
        side: DoubleSide,
        depthTest: false,
        depthWrite: false,
    })
    heightFaceMaterial.onBeforeCompile = compileGuide
    heightFaceMaterial.customProgramCacheKey = () => 'clipping-face-v2-scan'
    const heightFaceGeometry = roof?.face ?? createHeightFace(manifest.swaths ?? [], planeOrigin)
    const heightFace = new Mesh(heightFaceGeometry, heightFaceMaterial)
    heightFace.frustumCulled = false
    heightFace.renderOrder = -1
    planeScene.add(heightFace)
    // 事例の切り替えの演出で、上面を水色に塗っているか
    let roofFilled = false
    const faceFade = createFaceHoverFade([...faceMaterials, heightFaceMaterial])
    const animatedOutlines = createAnimatedOutlines(
        map,
        planeScene,
        camera,
        planeMaterial,
        compileGuide,
        faceFade.update,
    )

    function projectOutlinePoint(p: OutlinePoint) {
        if (!projectionReady) return undefined
        const world = projectedPosition(
            projection,
            p.longitude,
            p.latitude,
            p.heightKm * 1000 * settings.exaggeration,
        )
        const point = new Vector4(...world, 1).applyMatrix4(globeMatrix)
        if (point.w <= 0 || !Number.isFinite(point.w)) return undefined
        if (
            projection !== 'mercator' &&
            earthOccludes(globe.uniforms.globeCamera.value.toArray(), world)
        )
            return undefined
        return {
            x: ((point.x / point.w + 1) * map.getCanvas().clientWidth) / 2,
            y: ((1 - point.y / point.w) * map.getCanvas().clientHeight) / 2,
            w: point.w,
            depth: point.z / point.w,
        }
    }
    const heightScale = createClippingHeightScale(map, projectOutlinePoint)
    let hoveredFace: OutlineHit | undefined
    function updateHeightScale() {
        const hit = visible && guidesVisible() ? hoveredFace : undefined
        let anchor: OutlinePoint | undefined = hit
        if (hit?.direction === 'vertical' && track) {
            const p = track.offset(
                hit.alongKm,
                hit.boundary === 'min' ? outlineMinKm : outlineMaxKm,
            )
            anchor = { ...p, heightKm: hit.heightKm }
        }
        heightScale.update(
            anchor,
            hit?.direction === 'vertical',
            settings.maxHeight / 1000,
            outlineHeight,
        )
    }
    /** 緯度・経度・高さの箱を囲む、画面上の範囲を返す。当たり判定で遠い頂点を飛ばすために使う */
    function projectPickBox(bounds: GridBounds): ScreenBox | undefined {
        // 高さには強調の倍率が掛かっているので、ここでは掛けない
        const { min, max } = projectedBounds(projection, bounds, 1)
        const { clientWidth, clientHeight } = map.getCanvas()
        const box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity }
        const point = new Vector4()
        for (let i = 0; i < 8; i++) {
            point
                .set((i & 1 ? max : min)[0]!, (i & 2 ? max : min)[1]!, (i & 4 ? max : min)[2]!, 1)
                .applyMatrix4(globeMatrix)
            if (!(point.w > 0)) return undefined
            const x = ((point.x / point.w + 1) * clientWidth) / 2,
                y = ((1 - point.y / point.w) * clientHeight) / 2
            box.minX = Math.min(box.minX, x)
            box.maxX = Math.max(box.maxX, x)
            box.minY = Math.min(box.minY, y)
            box.maxY = Math.max(box.maxY, y)
        }
        return box
    }
    const pickOutline = createOutlinePicker(planeOrigin, projectOutlinePoint, projectPickBox)
    const pickFace = createClippingFacePicker(planeOrigin, projectOutlinePoint, projectPickBox)
    const pickHeightFace = createClippingFacePicker(
        planeOrigin,
        projectOutlinePoint,
        projectPickBox,
    )
    function trackField(tile: OrbitTile) {
        if (!track) return undefined
        let field = trackFields.get(tile.id)
        if (!field) {
            field = track.field(tile.bounds)
            trackFields.set(tile.id, field)
        }
        return field
    }
    type Entry = { tile: OrbitTile; level: DetailLevel; values: Float32Array; track?: TrackField }
    const active = new Map<string, Entry>()
    const pending = new Map<string, { level: DetailLevel; controller: AbortController }>()
    const failed = new Set<string>()
    const cache = new Map<string, Float32Array>()
    const tiles = new Map(manifest.tiles.map((tile) => [tile.id, tile]))
    let cacheBytes = 0,
        disposed = false,
        moving = false,
        // 動いている間もタイルを選んで読むか。事例の切り替えで飛んでいる間だけ true にする
        loadWhileMoving = false,
        interacting = false,
        visible = true,
        // revealGuides で最後に指定した、輪郭の出ている割合
        guidesShown = 1,
        // 事例の切り替えで、カメラが地球全体まで引いて次の事例へ飛んでいる間か
        flying = false
    // 動いている間はタイルの選び直しと読み込みを止める。ただし切り替えで飛んでいる間は止めない
    const fetchPaused = () => moving && !loadWhileMoving
    // 出現の演出の間は、データを選び直したり差し替えたりしない。
    // ただし事例の切り替えで飛んでいる間は、引いたときに選んだ粗いデータのまま着かないよう、
    // 寄るにつれて細かいデータに差し替える
    const selectionFrozen = () => heightAnimating && !(loadWhileMoving && moving)
    let renderer: WebGLRenderer | undefined
    let volume: ReturnType<typeof createMapLibreVolume> | undefined
    let desired = new Map<string, DetailLevel>()
    let heightTarget: number | undefined
    let heightAnimating = false
    let heightPrepared: ((ready: boolean) => void) | undefined
    let settings: VolumeSettings = {
        threshold: 0,
        maxRain: Math.ceil(manifest.max),
        opacity: 0.55,
        exaggeration: 5,
        maxHeight: manifest.maxHeight,
    }
    let refreshFrame = 0
    // 表示の種類の切り替えの、切り替え前の表示と始めた時刻
    let mosaic: { from: number; start: number } | undefined

    function progress() {
        if (disposed) return
        const entries = [...active.values()]
        report({
            clippingActive:
                trackClip.enabled ||
                Boolean(settings.clipping && settings.clipping.axis !== 'none'),
            moving,
            overview: entries.filter((e) => e.level === 'overview').length,
            detail: entries.filter((e) => e.level === 'detail').length,
            volumeRegions: visible
                ? entries.filter(
                      (e) =>
                          e.tile.levels[e.level].rainCells > 0 &&
                          volumeClipBounds(e.tile.bounds, settings, trackClip, e.track),
                  ).length
                : 0,
            loading: [...desired].filter(
                ([id, level]) => active.get(id)?.level !== level && !failed.has(`${id}/${level}`),
            ).length,
            errors: [...desired].filter(([id, level]) => failed.has(`${id}/${level}`)).length,
        })
    }

    function remove(entry: Entry) {
        volume?.remove(entry.tile.id)
        surface.remove(entry.tile.id)
    }
    function remember(key: string, values: Float32Array) {
        cache.set(key, values)
        cacheBytes += values.byteLength
        while (cacheBytes > 24 * 1024 * 1024) {
            const oldest = cache.keys().next().value!
            cacheBytes -= cache.get(oldest)!.byteLength
            cache.delete(oldest)
        }
    }

    function install(tile: OrbitTile, level: DetailLevel, values: Float32Array) {
        const entry = { tile, level, values, track: trackField(tile) }
        const previous = active.get(tile.id)
        if (previous) remove(previous)
        active.set(tile.id, entry)
        // テクスチャが同じ配列を持つので、キャッシュ側には残さない
        const packed = (values as TileValues).packed
        ;(values as TileValues).packed = undefined
        if (tile.levels[level].rainCells > 0)
            volume?.add(
                tile.id,
                {
                    values,
                    solid: (values as TileValues).solid,
                    convective: (values as TileValues).convective,
                    bounds: tile.bounds,
                    dimensions: manifest.levels[level].dimensions,
                    valueScale: textureValueScale(manifest),
                    packed,
                },
                entry.track,
            )
    }

    async function load(tile: OrbitTile, level: DetailLevel, controller: AbortController) {
        const key = `${tile.id}/${level}`
        try {
            let values = cache.get(key)
            if (values) {
                cache.delete(key)
                cache.set(key, values)
            } else {
                values = await data.readTile(tile, level, controller.signal)
                if (disposed || controller.signal.aborted) return
                remember(key, values)
            }
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
            if (
                disposed ||
                fetchPaused() ||
                interacting ||
                selectionFrozen() ||
                controller.signal.aborted ||
                desired.get(tile.id) !== level
            )
                return
            install(tile, level, values)
            map.triggerRepaint()
        } catch (error) {
            if (!disposed && !controller.signal.aborted) {
                failed.add(key)
                console.error(`降水タイル ${key}`, error)
            }
        } finally {
            if (pending.get(tile.id)?.controller === controller) pending.delete(tile.id)
            if (!disposed) {
                progress()
                pump()
                // 読み込みがそろったら、後回しにした境界の書き直しを描画で済ませる
                if (heightPrepared || pending.size === 0) map.triggerRepaint()
            }
        }
    }

    function pump() {
        if (disposed || fetchPaused() || interacting || selectionFrozen()) return
        // 事例の切り替えで作った直後の層は、まだ movestart を受けていないので、flying でも見分ける
        const limit = moving || flying ? CONCURRENT_LOADS.moving : CONCURRENT_LOADS.still
        for (const [id, level] of desired) {
            if (pending.size >= limit) break
            if (active.get(id)?.level === level || pending.has(id) || failed.has(`${id}/${level}`))
                continue
            const controller = new AbortController()
            pending.set(id, { level, controller })
            void load(tiles.get(id)!, level, controller)
        }
    }

    function refresh() {
        refreshFrame = 0
        if (disposed || fetchPaused() || interacting || selectionFrozen()) return
        const candidates: OrbitLevelCandidate[] = []
        // 描画は1倍のまま、終了時の高さで必要になる詳細データを先にそろえる。
        const selectionSettings =
            heightTarget === undefined ? settings : { ...settings, exaggeration: heightTarget }
        const keepSurface = showSurface(selectionSettings)
        if (visible)
            for (const tile of manifest.tiles) {
                const b = tile.bounds
                if (!keepSurface && tile.levels.detail.rainCells === 0) continue
                if (
                    !keepSurface &&
                    !volumeClipBounds(
                        b,
                        selectionSettings,
                        trackClip,
                        trackClip.enabled ? trackField(tile) : undefined,
                    )
                )
                    continue
                // 経度の範囲で選ぶと、日付変更線や地球の裏側で判定を誤る。そのため高度を含めて球面上で判定する。
                if (projectionReady && projection !== 'mercator') {
                    const camera = globe.uniforms.globeCamera.value.toArray()
                    const points = [b.west, (b.west + b.east) / 2, b.east].flatMap((lon) =>
                        [b.south, (b.south + b.north) / 2, b.north].map((lat) =>
                            globePosition(
                                lon,
                                lat,
                                selectionSettings.maxHeight * selectionSettings.exaggeration,
                            ),
                        ),
                    )
                    if (points.every((p) => earthOccludes(camera, p))) continue
                }
                const bounds = projectedBounds(
                    projection,
                    { ...b, maxHeight: selectionSettings.maxHeight },
                    selectionSettings.exaggeration,
                )
                const points: Vector4[] = []
                for (let z = 0; z < 2; z++)
                    for (let y = 0; y < 2; y++)
                        for (let x = 0; x < 2; x++) {
                            points.push(
                                new Vector4(
                                    (x ? bounds.max : bounds.min)[0],
                                    (y ? bounds.max : bounds.min)[1],
                                    (z ? bounds.max : bounds.min)[2],
                                    1,
                                ).applyMatrix4(globeMatrix),
                            )
                        }
                // w <= 0 の点はカメラの後ろにある。透視除算すると前へ反転して見えるので、先に除く。
                // ニア面をまたぐ地域は残し、全頂点が視錐台の同じ面の外にある地域だけを除く。
                if (
                    projectionReady &&
                    (points.every((p) => p.w <= 0) ||
                        points.every((p) => p.x < -p.w) ||
                        points.every((p) => p.x > p.w) ||
                        points.every((p) => p.y < -p.w) ||
                        points.every((p) => p.y > p.w) ||
                        points.every((p) => p.z < -p.w) ||
                        points.every((p) => p.z > p.w))
                )
                    continue
                const inFront = points.every((p) => p.w > 0)
                const minX = Math.min(...points.map((p) => p.x / p.w)),
                    maxX = Math.max(...points.map((p) => p.x / p.w))
                const minY = Math.min(...points.map((p) => p.y / p.w)),
                    maxY = Math.max(...points.map((p) => p.y / p.w))
                if (
                    projectionReady &&
                    inFront &&
                    (maxX < -1.1 || minX > 1.1 || maxY < -1.1 || minY > 1.1)
                )
                    continue
                const canvas = map.getCanvas()
                // 画面の外まで広がる投影範囲で詳細の枠を使い切らないよう、見えている部分の幅で比べる。
                const screenWidth =
                    (Math.max(0, Math.min(1, maxX) - Math.max(-1, minX)) * canvas.clientWidth) / 2
                const screenHeight =
                    (Math.max(0, Math.min(1, maxY) - Math.max(-1, minY)) * canvas.clientHeight) / 2
                const span = inFront
                    ? screenWidth > 0 && screenHeight > 0
                        ? Math.max(screenWidth, screenHeight)
                        : 0
                    : Math.max(canvas.clientWidth, canvas.clientHeight)
                const center = new Vector3(
                    ...projectedPosition(
                        projection,
                        (b.west + b.east) / 2,
                        (b.south + b.north) / 2,
                    ),
                )
                candidates.push({
                    id: tile.id,
                    pixels: span,
                    hasRain: tile.levels.detail.rainCells > 0,
                    distance: globe.uniforms.globeCamera.value.distanceToSquared(center),
                })
            }
        desired = chooseLevels(candidates)
        for (const [id, job] of pending) if (desired.get(id) !== job.level) job.controller.abort()
        for (const [id, entry] of active)
            if (!desired.has(id)) {
                remove(entry)
                active.delete(id)
            }
        pump()
        progress()
        map.triggerRepaint()
    }
    function beginMotion() {
        moving = true
        if (!loadWhileMoving) for (const job of pending.values()) job.controller.abort()
        progress()
    }
    // 事例の切り替えで飛んでいる間は、着く前から降水を出せるよう、動いていてもタイルを選んで読む。
    // 選び直しは毎フレームだと重いので、間を空ける
    let lastMoveRefresh = 0
    function refreshWhileMoving() {
        if (!loadWhileMoving || !moving) return
        const now = performance.now()
        if (now - lastMoveRefresh < 250) return
        lastMoveRefresh = now
        schedule()
    }
    function endMotion(event?: object) {
        // 事例の切り替えで飛んでいる間は、移動の終わりがフレームごとに届くが、まだ動いているとみなす
        if (event && 'sceneFlight' in event && event.sceneFlight) return
        moving = false
        refresh()
    }
    function schedule() {
        if (!refreshFrame && !disposed) refreshFrame = requestAnimationFrame(refresh)
    }

    // 雲の立体表示は半透明の面が何枚も重なって重いので、タッチ端末では飛んでいる間だけ消す
    // それ以外の端末でも、地球を黒く沈めている間は消す
    let cloudReliefHidden = false
    const cloudReliefPaused = () =>
        cloudReliefHidden || (flying && !RENDER_QUALITY.cloudReliefInFlight)
    let cloudReliefOpacity = 1,
        cloudReliefFadedAt = 0
    /** 雲の立体表示の濃さを、描画のたびに目標へ近づけて返す */
    function fadeCloudRelief() {
        const now = performance.now()
        const target = cloudReliefPaused() ? 0 : 1
        if (cloudReliefOpacity !== target) {
            const step = Math.min(50, now - cloudReliefFadedAt) / CLOUD_RELIEF_FADE_MS
            cloudReliefOpacity =
                target > cloudReliefOpacity
                    ? Math.min(target, cloudReliefOpacity + step)
                    : Math.max(target, cloudReliefOpacity - step)
            map.triggerRepaint()
        }
        cloudReliefFadedAt = now
        return cloudReliefOpacity
    }

    function finishHeightAnimation() {
        const hadAnimation = heightTarget !== undefined
        heightTarget = undefined
        heightAnimating = false
        reveal.setProgress(1)
        const resolve = heightPrepared
        heightPrepared = undefined
        resolve?.(false)
        if (hadAnimation && !disposed) {
            schedule()
            map.triggerRepaint()
        }
    }

    const custom: CustomLayerInterface = {
        id: layerId,
        type: 'custom',
        renderingMode: '3d',
        onAdd(_map, gl) {
            renderer = mapRenderer(map, gl as WebGL2RenderingContext)
            volume = createMapLibreVolume(renderer, manifest.levels.detail.dimensions, reveal)
        },
        render(gl, args) {
            if (!renderer || !volume || disposed) return
            // 表示の種類を切り替えている間は、区画ごとに入れ替わる進みを描画のたびに進める
            if (mosaic) {
                const progress = Math.min(1, (performance.now() - mosaic.start) / MOSAIC_DURATION)
                settings = { ...settings, displayFrom: mosaic.from, mosaicProgress: progress }
                if (progress < 1) map.triggerRepaint()
                else mosaic = undefined
            }
            const nextProjection =
                map.getProjection().type === 'mercator' ? 'mercator' : 'vertical-perspective'
            if (nextProjection !== projection) {
                projection = nextProjection
                schedule()
            }
            globe.uniforms.mercatorProjection.value = projection === 'mercator'
            const center = map.getCenter(),
                x = mercatorX(center.lng),
                y = mercatorY(center.lat)
            globeMatrix.fromArray(args.defaultProjectionData.mainMatrix)
            projectionReady = true
            globe.uniforms.globeMercatorAnchor.value.set(x, y)
            const sphereAnchor = globe.uniforms.globeAnchor.value.set(
                ...projectedPosition(projection, center.lng, center.lat),
            )
            anchor.makeTranslation(sphereAnchor.x, sphereAnchor.y, sphereAnchor.z)
            camera.projectionMatrix.copy(globeMatrix).multiply(anchor)
            camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
            cameraPoint.set(0, 0, 1, 0).applyMatrix4(camera.projectionMatrixInverse)
            globe.uniforms.globeCamera.value
                .set(
                    cameraPoint.x / cameraPoint.w,
                    cameraPoint.y / cameraPoint.w,
                    cameraPoint.z / cameraPoint.w,
                )
                .add(sphereAnchor)
            const framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null
            const bindOutput = () => gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
            renderer.resetState()
            const { width, height } = map.getCanvas()
            renderer.setViewport(0, 0, width, height)
            try {
                if (visible && active.size) {
                    if (showSurface(settings)) {
                        for (const entry of active.values())
                            surface.add(
                                entry.tile.id,
                                {
                                    values: entry.values,
                                    solid: (entry.values as TileValues).solid,
                                    convective: (entry.values as TileValues).convective,
                                    bounds: entry.tile.bounds,
                                    dimensions: manifest.levels[entry.level].dimensions,
                                },
                                entry.track,
                            )
                        bindOutput()
                        surface.render(renderer, camera, x, y, settings)
                    }
                    bindOutput()
                    // テクスチャの詰め直しが残っていれば、次のフレームで続きを詰めて描く
                    const morePacking = volume.render(
                        camera.projectionMatrix,
                        sphereAnchor,
                        settings,
                        width,
                        height,
                        flying
                            ? 'flying'
                            : moving || interacting || heightAnimating
                              ? 'moving'
                              : 'still',
                        trackClip,
                        projection,
                        pending.size > 0,
                    )
                    if (morePacking) map.triggerRepaint()
                }
                // 雲は3D降水のあとに描き、雲の下の降水を半透明の雲越しに見せる
                const cloudOpacity = fadeCloudRelief()
                if (visible && cloudReliefEnabled() && cloudRelief.has() && cloudOpacity > 0) {
                    // 消していく間は、通り過ぎるだけのタイルを読まない
                    if (!cloudReliefPaused()) {
                        const bounds = map.getBounds()
                        cloudRelief.update(map.getZoom(), {
                            west: bounds.getWest(),
                            south: bounds.getSouth(),
                            east: bounds.getEast(),
                            north: bounds.getNorth(),
                        })
                    }
                    bindOutput()
                    cloudRelief.render(renderer, camera, x, y, settings.exaggeration, cloudOpacity)
                }
                const high = Math.min(settings.maxHeight, outlineHeight * 1000)
                // 観測範囲の線を隠したときは、線と一緒に断面の操作面も隠す。
                const showGuides = visible && guidesVisible()
                planes.visible = Boolean(showGuides && track)
                faces.visible = planes.visible
                heightOutline.visible = showGuides
                heightFace.visible = showGuides
                if (showGuides) {
                    const guideClip: TrackClipping = {
                        enabled: true,
                        minKm: outlineMinKm,
                        maxKm: outlineMaxKm,
                        showPlanes: true,
                    }
                    // 側面は実高度で作った形状を使い回し、高さの強調はモデル行列だけで反映する。
                    guides?.update(guideClip, 0, settings.maxHeight, 1)
                    // 側面の面はふだん透明なので、見えているときだけ軌道に沿う距離を計算する。
                    // 上面の面の距離は、形状を作るときに入れてある
                    for (const [geometry, shown] of [
                        [planeGeometry, true],
                        [faceGeometry, faceMaterials.some((m) => m.opacity > 0)],
                        [heightGeometry, true],
                    ] as const)
                        if (shown) reveal.updateGuide(geometry, planeOrigin)
                    planes.position.set(planeOrigin[0] - x, planeOrigin[1] - y, 0)
                    planes.scale.z = settings.exaggeration
                    faces.position.copy(planes.position)
                    faces.scale.copy(planes.scale)
                    heightOutline.position.copy(planes.position)
                    heightOutline.scale.z = high * settings.exaggeration
                    heightFace.position.copy(heightOutline.position)
                    heightFace.scale.copy(heightOutline.scale)
                    if (track) {
                        // カメラが軌道のどちら側にいるかで、降水の向こうになる面を決める。
                        const c = globe.uniforms.globeCamera.value
                        const across =
                            projection === 'mercator'
                                ? track.project(c.x, c.y).acrossKm
                                : track.project(
                                      mercatorX((Math.atan2(c.x, c.z) * 180) / Math.PI),
                                      mercatorY((Math.asin(c.y / c.length()) * 180) / Math.PI),
                                  ).acrossKm
                        animatedOutlines.setBehind(across > outlineMinKm, across < outlineMaxKm)
                    }
                }
            } finally {
                renderer.resetState()
                bindOutput()
            }
            animatedOutlines.update(visible && guidesVisible())
            updateHeightScale()
            // 最後のデータのテクスチャ作成・描画まで済んでから、アニメーションへ渡す。
            // 事例の切り替えで飛んでいる間は、動いている途中でも読み終えたら渡し、着く前に出現させる
            if (
                heightPrepared &&
                (!moving || loadWhileMoving) &&
                !interacting &&
                !refreshFrame &&
                pending.size === 0 &&
                (!volume || volume.settled()) &&
                [...desired].every(
                    ([id, level]) =>
                        active.get(id)?.level === level || failed.has(`${id}/${level}`),
                )
            ) {
                const canvas = map.getCanvas()
                reveal.prepare(
                    (longitude, latitude) =>
                        [
                            0,
                            ((manifest.maxHeight / 1000) *
                                (heightTarget ?? settings.exaggeration)) /
                                settings.exaggeration,
                        ].some((heightKm) => {
                            const p = projectOutlinePoint({ longitude, latitude, heightKm })
                            return Boolean(
                                p &&
                                p.x >= 0 &&
                                p.x <= canvas.clientWidth &&
                                p.y >= 0 &&
                                p.y <= canvas.clientHeight,
                            )
                        }),
                    [clippingLimits.minKm, 0, clippingLimits.maxKm],
                )
                heightAnimating = true
                const resolve = heightPrepared
                heightPrepared = undefined
                resolve(true)
            }
            // 線のアニメーションは別Canvasで更新し、地図全体の再描画を要求しない。
        },
        onRemove() {
            dispose()
        },
    }
    // 地名と行政界は降水より上に描く。
    const overlay = map
        .getStyle()
        .layers.find(
            (layer) =>
                layer.type === 'symbol' ||
                ('source-layer' in layer && layer['source-layer'] === 'boundary'),
        )
    map.addLayer(custom, overlay?.id)
    map.on('movestart', beginMotion)
    map.on('move', refreshWhileMoving)
    map.on('moveend', endMotion)
    map.on('resize', schedule)
    const stopGuidesVisibleChange = onGuidesVisibleChange(() => {
        updateHeightScale()
        map.triggerRepaint()
    })
    const stopCloudReliefChange = onCloudReliefChange(() => map.triggerRepaint())
    function dispose() {
        if (disposed) return
        disposed = true
        finishHeightAnimation()
        cancelAnimationFrame(refreshFrame)
        map.off('movestart', beginMotion)
        map.off('move', refreshWhileMoving)
        map.off('moveend', endMotion)
        map.off('resize', schedule)
        stopGuidesVisibleChange()
        stopCloudReliefChange()
        for (const job of pending.values()) job.controller.abort()
        for (const entry of active.values()) remove(entry)
        active.clear()
        cache.clear()
        trackFields.clear()
        animatedOutlines.dispose()
        heightScale.dispose()
        planeGeometry.dispose()
        faceGeometry.dispose()
        heightGeometry.dispose()
        heightFaceGeometry.dispose()
        animatedOutlines.releaseMaterials([...faceMaterials, heightFaceMaterial])
        volume?.dispose()
        surface.dispose()
        cloudRelief.dispose()
    }
    return {
        clippingLimits,
        /** 雲の立体表示に使う雲頂の高さを渡す。undefined で消す */
        setCloudRelief(relief: CloudReliefStore | undefined) {
            if (disposed) return
            cloudRelief.set(relief)
            map.triggerRepaint()
        },
        async replaceData(next: OrbitData, signal: AbortSignal) {
            const ready = await prepareOrbitReplacement(data, next, [...active.values()], signal)
            signal.throwIfAborted()
            if (disposed) throw new DOMException('表示を終了しました', 'AbortError')
            finishHeightAnimation()
            for (const job of pending.values()) job.controller.abort()
            pending.clear()
            for (const entry of active.values()) remove(entry)
            active.clear()
            cache.clear()
            cacheBytes = 0
            failed.clear()
            data = next
            manifest = next.manifest
            tiles.clear()
            for (const tile of manifest.tiles) tiles.set(tile.id, tile)
            const variable = manifestVariable(manifest)
            const range = dprRange(manifest.max, variable)
            settings = {
                ...settings,
                reflectivity: variable === 'zFactorFinal',
                phase: isCategoryVariable(variable),
                precipType: variable === 'precipType',
                threshold: range.min,
                maxRain: range.max,
            }
            for (const { tile, level, values } of ready) {
                remember(`${tile.id}/${level}`, values)
                if (desired.has(tile.id)) install(tile, level, values)
            }
            schedule()
            progress()
            map.triggerRepaint()
        },
        prepareHeightAnimation(target: number) {
            finishHeightAnimation()
            if (disposed) return Promise.resolve(false)
            heightTarget = target
            reveal.setProgress(0)
            const ready = new Promise<boolean>((resolve) => {
                heightPrepared = resolve
            })
            schedule()
            map.triggerRepaint()
            return ready
        },
        setExaggeration(height: number) {
            if (disposed || height === settings.exaggeration) return
            settings = { ...settings, exaggeration: height }
            // データを選んで取得するのは、開始前と終了後だけにする。ここでは描画に渡す倍率だけを変える。
            if (heightTarget === undefined) schedule()
            map.triggerRepaint()
        },
        setScanProgress(progress: number) {
            if (disposed) return
            reveal.setProgress(progress)
            map.triggerRepaint()
        },
        finishHeightAnimation,
        setPhaseVisible(visible: [boolean, boolean, boolean]) {
            settings = { ...settings, phaseVisible: visible }
            // 強度の範囲と同じく、uniformだけを更新する
            map.triggerRepaint()
        },
        setRainRange(min: number, max: number) {
            settings = { ...settings, threshold: min, maxRain: max }
            // 強度の範囲は uniform だけを更新する。タイルの選び直しや取り直しはしない。
            map.triggerRepaint()
        },
        pickClippingOutline(x: number, y: number, tolerance = 8): OutlineHit | undefined {
            if (!visible || !guidesVisible() || !projectionReady) return undefined
            const guides = [
                ...(planes.visible
                    ? [
                          {
                              geometry: planeGeometry,
                              heightScale: planes.scale.z,
                              direction: 'vertical' as const,
                          },
                      ]
                    : []),
                {
                    geometry: heightGeometry,
                    heightScale: heightOutline.scale.z,
                    direction: 'horizontal' as const,
                },
            ]
            const canvas = map.getCanvas()
            const viewKey = `${projection}/${globeMatrix.elements.join(',')}/${canvas.clientWidth}/${canvas.clientHeight}/${settings.exaggeration}/`
            const outlineHit = pickOutline(x, y, tolerance, guides, viewKey, settings.exaggeration)
            const widthHit =
                !outlineHit && faces.visible
                    ? pickFace(x, y, faceGeometry, viewKey, settings.exaggeration, faces.scale.z)
                    : undefined
            const topHit =
                !outlineHit && heightFace.visible
                    ? pickHeightFace(
                          x,
                          y,
                          heightFaceGeometry,
                          viewKey,
                          settings.exaggeration,
                          heightFace.scale.z,
                      )
                    : undefined
            const faceHit =
                topHit && (!widthHit || topHit.depth < widthHit.depth)
                    ? { ...topHit, direction: 'horizontal' as const }
                    : widthHit
                      ? { ...widthHit, direction: 'vertical' as const }
                      : undefined
            const hit = outlineHit ?? faceHit
            if (!hit) return undefined
            const position = track?.project(mercatorX(hit.longitude), mercatorY(hit.latitude))
            const acrossKm = position?.acrossKm ?? 0
            const boundary =
                hit.direction === 'vertical'
                    ? outlineHit
                        ? Math.abs(acrossKm - outlineMinKm) <= Math.abs(acrossKm - outlineMaxKm)
                            ? 'min'
                            : 'max'
                        : faceHit!.boundary
                    : undefined
            return { ...hit, boundary, alongKm: position?.alongKm ?? 0, acrossKm }
        },
        setClippingFaceHover(hit?: OutlineHit, dragging = false) {
            hoveredFace = hit
            updateHeightScale()
            const selected =
                hit?.direction === 'horizontal'
                    ? 2
                    : hit?.direction === 'vertical'
                      ? hit.boundary === 'min'
                          ? 0
                          : 1
                      : -1
            // 切り替えの演出で塗っている間は、触れても色を変えない
            if (roofFilled) return
            if (selected === 2) heightFaceMaterial.color.set(ROOF_HOVER_COLOR)
            // ドラッグ中は面の色を消し、断面の降水を色に邪魔されずに見られるようにする。
            if (faceFade.select(selected, dragging ? 0 : 0.12)) animatedOutlines.redraw()
        },
        projectClippingDrag(hit: OutlineHit, deltaKm: number) {
            if (hit.direction === 'horizontal')
                return projectOutlinePoint({ ...hit, heightKm: hit.heightKm + deltaKm })
            const p = track?.offset(hit.alongKm, hit.acrossKm + deltaKm)
            return p ? projectOutlinePoint({ ...p, heightKm: hit.heightKm }) : undefined
        },
        setClipping(next: ClippingSelection) {
            if (next.direction === 'vertical') {
                outlineMinKm = next.minKm
                outlineMaxKm = next.maxKm
            } else {
                outlineHeight = next.heightKm
            }
            trackClip = {
                enabled:
                    next.enabled &&
                    (next.direction === 'vertical' || trackClip.enabled) &&
                    Boolean(track),
                minKm: outlineMinKm,
                maxKm: outlineMaxKm,
                showPlanes: true,
            }
            settings = {
                ...settings,
                clipping:
                    next.enabled && next.direction === 'horizontal'
                        ? {
                              axis: 'height',
                              min: 0,
                              max: Math.min(manifest.maxHeight, next.heightKm * 1000),
                          }
                        : next.enabled
                          ? settings.clipping
                          : undefined,
            }
            // 底面を表示している間は必要な地域が変わらないので、全地域の選び直しを省く。
            if (!showSurface(settings)) schedule()
            progress()
            map.triggerRepaint()
        },
        setClippingInteracting(active: boolean) {
            if (disposed || interacting === active) return
            interacting = active
            if (active) for (const job of pending.values()) job.controller.abort()
            else schedule()
            map.triggerRepaint()
        },
        update(next: Omit<VolumeSettings, 'clipping'>, show: boolean) {
            // 雨と雪の種類の選択は、表示の操作部品とは別に setPhaseVisible で受け取る。
            // 表示の種類の切り替えの途中なら、その進みも引き継ぐ
            settings = {
                ...next,
                clipping: settings.clipping,
                phaseVisible: settings.phaseVisible,
                displayFrom: settings.displayFrom,
                mosaicProgress: settings.mosaicProgress,
            }
            visible = show
            schedule()
            map.triggerRepaint()
        },
        /**
         * 降水強度・雨と雪・降水タイプの切り替えを、地図上の区画ごとにばらばらに入れ替えて見せる。
         * 切り替え前に呼び、このあと update で渡す新しい表示の種類へ、区画ごとに移していく。
         * 3つとも同じデータなので、読み直しは要らない
         */
        beginDisplayMosaic() {
            if (disposed) return
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
            const current =
                mosaic && settings.mosaicProgress !== undefined && settings.mosaicProgress < 0.5
                    ? mosaic.from
                    : displayIndex(settings)
            mosaic = { from: current, start: performance.now() }
            settings = { ...settings, displayFrom: current, mosaicProgress: 0 }
            map.triggerRepaint()
        },
        /** 観測帯の輪郭だけを、降水より先に軌道に沿って出す。0で全部隠し、1で全部出す */
        revealGuides(progress: number) {
            if (disposed) return
            guidesShown = progress
            reveal.revealGuides(progress)
            map.triggerRepaint()
        },
        /** 観測帯の輪郭が、今どこまで出ているか。0で全部隠れ、1で全部出ている */
        guidesShown: () => guidesShown,
        /** 事例の切り替えで飛んでいる間かを伝える。飛んでいる途中で作った層は、雲の立体表示を消した状態から始める */
        setFlying(next: boolean, midway = false) {
            flying = next
            if (midway && cloudReliefPaused()) cloudReliefOpacity = 0
            map.triggerRepaint()
        },
        /** 地球を黒く沈めている間、雲の立体表示を消しておく。immediately を付けるとフェードせずに消す */
        setCloudReliefHidden(hidden: boolean, immediately = false) {
            cloudReliefHidden = hidden
            if (hidden && immediately) cloudReliefOpacity = 0
            map.triggerRepaint()
        },
        /** 上面を水色で塗るか。事例の切り替えで、次の観測帯を出すときだけ使う */
        setRoofFill(shown: boolean) {
            if (disposed || shown === roofFilled) return
            roofFilled = shown
            if (shown) heightFaceMaterial.color.set(ROOF_FILL_COLOR)
            faceFade.select(shown ? 2 : -1, ROOF_FILL_OPACITY, ROOF_FILL_FADE_MS)
            map.triggerRepaint()
        },
        /** 動いている間もタイルを選んで読むかを切り替える */
        setLoadWhileMoving(enabled: boolean) {
            loadWhileMoving = enabled
            if (enabled) schedule()
        },
        retry() {
            failed.clear()
            refresh()
        },
        destroy() {
            if (map.getLayer(custom.id)) map.removeLayer(custom.id)
            else dispose()
        },
    }
}
