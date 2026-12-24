import 'maplibre-gl/dist/maplibre-gl.css'
import './layers/maplibre-worker'
import './controls/about-dialog'
import './controls/capture-mode'
import './controls/layer-panel'
import './controls/mobile-layout'
import { bindFillSliders } from './controls/fill-slider'
import './controls/segmented-control'
import type { SegmentedControl } from './controls/segmented-control'
import './controls/scene-bands'
import type { SceneBands } from './controls/scene-bands'
import { Map } from 'maplibre-gl'
import type { GeoJSONSourceSpecification, LineLayerSpecification } from 'maplibre-gl'
import { loadOrbitData } from './data/orbit-data'
import { openCloudRelief } from './data/cloud-relief'
import type { OrbitData } from './data/orbit-data'
import { createMapLibreLayer } from './render/maplibre-layer'
import { bindViewerControls } from './controls/viewer-controls'
import { bindClippingControls } from './clipping/clipping-controls'
import { createPlaceLabels } from './layers/place-labels'
import { mapConfig, skyConfig } from './config/map-config'
import { RENDER_QUALITY, TOUCH_DEVICE } from './config/render-quality'
import { configureInertialScrollZoom } from './controls/map-interactions/inertial-scroll-zoom'
import { configureMouseDragRotation } from './controls/map-interactions/mouse-drag-rotation'
import { bindNavigationControls } from './controls/navigation-controls'
import { finishStartupProgress, setStartupProgress } from './controls/startup-progress'
import { setRollingText } from './controls/rolling-text'
import { bindProjectionControls } from './controls/projection-controls'
import { bindBaseMapToggles } from './controls/base-map-toggles'
import { createGsmapLayer, loadGsmapManifest } from './layers/gsmap-layer'
import { createWindLayer } from './layers/wind-layer'
import { registerMapProtocols } from './layers/map-protocols'
import { createCloudLayer, loadCloudManifest, removeOutgoingClouds } from './layers/cloud-layer'
import { prepareCameraIntro } from './controls/camera-intro'
import {
    isCategoryVariable,
    manifestVariable,
    parseDprVariable,
    variableStore,
} from './config/dpr-variable'
import {
    observationScenes,
    parseObservationScene,
    prepareSceneData,
    sceneCamera,
} from './config/observation-scenes'
import type { ObservationScene } from './config/observation-scenes'

bindFillSliders()

async function loadSceneGsmap(scene: ObservationScene, signal: AbortSignal) {
    const path = observationScenes[scene].gsmapPath
    if (!path) return { data: undefined, error: '' }
    try {
        return {
            data: await loadGsmapManifest(signal, path),
            error: '',
        }
    } catch (error) {
        signal.throwIfAborted()
        return {
            data: undefined,
            error: error instanceof Error ? error.message : '全球降水を読み込めませんでした。',
        }
    }
}

async function loadSceneCloud(scene: ObservationScene, signal: AbortSignal) {
    const path = observationScenes[scene].cloudPath
    if (!path) return { data: undefined, error: '' }
    try {
        return {
            data: await loadCloudManifest(signal, path),
            error: '',
        }
    } catch (error) {
        signal.throwIfAborted()
        return {
            data: undefined,
            error: error instanceof Error ? error.message : '赤外雲画像を読み込めませんでした。',
        }
    }
}

const status = document.querySelector<HTMLParagraphElement>('#status')!
const controller = new AbortController()
// URLに持たせるのは観測事例だけ。以前のURLに残っている視点と表示の種類の指定は消す
const pageUrl = new URL(location.href)
if (pageUrl.hash || pageUrl.searchParams.has('variable')) {
    pageUrl.hash = ''
    pageUrl.searchParams.delete('variable')
    history.replaceState(history.state, '', pageUrl)
}
let variable = parseDprVariable(null)
let scene = parseObservationScene(pageUrl.searchParams.get('scene'))
const sceneControl = document.querySelector<SceneBands>('#observation-scene')!
for (const [id, item] of Object.entries(observationScenes)) {
    const option = new Option(item.label, id)
    option.dataset.date = item.date
    option.dataset.icon = item.icon
    option.dataset.note = item.note
    // サムネイルは事例ごとに作った画像を置く
    option.dataset.thumbnail = `data/${id}/thumbnail.png`
    sceneControl.add(option)
}
sceneControl.value = scene
const variableControl = document.querySelector<SegmentedControl>('#dpr-variable')!
variableControl.value = variable
variableControl.disabled = true
function updateVariableNotes() {
    document.querySelector<HTMLElement>('#gsmap-legend')!.hidden =
        variable === 'precipRate' || !observationScenes[scene].gsmapPath
}
updateVariableNotes()
let disposed = false
let map: Map | undefined
let layer: ReturnType<typeof createMapLibreLayer> | undefined
let gsmap: ReturnType<typeof createGsmapLayer> | undefined
let wind: ReturnType<typeof createWindLayer> | undefined

// アプリのプログラムを読み終えた時点を、読み込み画面の10%とする
setStartupProgress(0.1)
// 最初の視点の3Dのタイルを読んでいる間だけ、読み込み画面の60%〜95%に当てる
let startupTiles = true

/** 読み込み画面を100%まで進め、100%に届いたところを少し見せてから地図の画面へ切り替える。 */
async function revealPage() {
    startupTiles = false
    await finishStartupProgress()
    if (!disposed) delete document.documentElement.dataset.startup
}

// Natural Earthの海岸線。引いたときは1:110mを使う。
// 寄ったときは、観測事例の周りが1:10m、それ以外の世界全体が1:50mのデータを使う
const coastlineSources = {
    'coastline-110m': {
        type: 'geojson',
        data: new URL('data/coastline/coastline-110m.geojson', document.baseURI).href,
    },
    'coastline-10m': {
        type: 'geojson',
        data: new URL('data/coastline/coastline-10m.geojson', document.baseURI).href,
    },
} satisfies Record<string, GeoJSONSourceSpecification>
// 事例の切り替えで、地球を黒く沈めるときと戻すときにかける時間
const EARTH_DARK_TRANSITION = { duration: 700 }
const lineTransitions = {
    'line-color-transition': EARTH_DARK_TRANSITION,
    'line-opacity-transition': EARTH_DARK_TRANSITION,
    'line-width-transition': EARTH_DARK_TRANSITION,
    'line-blur-transition': EARTH_DARK_TRANSITION,
}
const coastlinePaint = {
    'line-color': '#ffffff',
    'line-opacity': 0.45,
    'line-width': 0.8,
}
// 明るい雲の上でも海岸線が見えるよう、白い線の下に太くぼかした暗い線を敷く
const coastlineCasingPaint = {
    'line-color': '#020617',
    'line-opacity': 0.5,
    'line-width': 2.6,
    'line-blur': 1.2,
}
// 地球を黒く沈めている間は、海岸線と国境を白く控えめに光らせる。
// 水色は観測帯の輪郭に使うので、線には使わない。線の下の暗い線を、太くぼかした白に変えて光のにじみにする
const coastlineLitPaint = {
    'line-color': '#ffffff',
    'line-opacity': 0.7,
    'line-width': 0.9,
}
const coastlineGlowPaint = {
    'line-color': '#e2e8f0',
    'line-opacity': 0.25,
    'line-width': 6,
    'line-blur': 5,
}
const coastlineLayers = [
    {
        id: 'coastline-110m-casing',
        type: 'line',
        source: 'coastline-110m',
        maxzoom: 4,
        paint: { ...coastlineCasingPaint, ...lineTransitions },
    },
    {
        id: 'coastline-10m-casing',
        type: 'line',
        source: 'coastline-10m',
        minzoom: 4,
        paint: { ...coastlineCasingPaint, ...lineTransitions },
    },
    {
        id: 'coastline-110m',
        type: 'line',
        source: 'coastline-110m',
        maxzoom: 4,
        paint: { ...coastlinePaint, ...lineTransitions },
    },
    {
        id: 'coastline-10m',
        type: 'line',
        source: 'coastline-10m',
        minzoom: 4,
        paint: { ...coastlinePaint, ...lineTransitions },
    },
] satisfies LineLayerSpecification[]

// 国境を光らせる線。ふだんは透明で、地球を黒く沈めている間だけ出す。
// 元の境界線は色と太さが式で決まっていて書き換えにくいので、別の線を重ねる。
// IDの先頭を境界線とそろえ、レイヤーメニューの「境界線・海岸線」で一緒に消えるようにする
const boundaryGlowLayers = [
    { id: 'boundary-glow', color: '#e2e8f0', width: 5, blur: 4 },
    { id: 'boundary-glow-core', color: '#ffffff', width: 0.8, blur: 0 },
].map(
    ({ id, color, width, blur }) =>
        ({
            id,
            type: 'line',
            source: 'openmaptiles',
            'source-layer': 'boundary',
            filter: [
                'all',
                ['==', ['geometry-type'], 'LineString'],
                ['==', ['get', 'admin_level'], 2],
                ['!=', ['get', 'maritime'], 1],
            ],
            layout: { 'line-join': 'round' },
            paint: {
                'line-color': color,
                'line-opacity': 0,
                'line-width': width,
                'line-blur': blur,
                ...lineTransitions,
            },
        }) satisfies LineLayerSpecification,
)

/** タブの板が動き出してから重い切り替え処理を始めるため、1コマ待つ。 */
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

/** カメラの移動が終わるまで待つ。動きを減らす設定では動かさずにすぐ終える */
function moveCamera(move: (target: Map) => void) {
    const target = map
    if (!target) return Promise.resolve()
    return new Promise<void>((resolve) => {
        target.once('moveend', () => resolve())
        move(target)
        // 移動が起きなかったときも待ち続けないようにする
        if (!target.isMoving()) resolve()
    })
}

/**
 * 表示の中心を観測した時刻を「2022.09.03  22:45 UTC」の形にする。数字が回るよう桁数をそろえる。
 * 降水のデータを読む前でも出せるよう、事例の設定から求める
 */
function flightTimeText(target: ObservationScene) {
    const iso = observationScenes[target].gsmapTime
    return `${iso.slice(0, 10).replaceAll('-', '.')}  ${iso.slice(11, 16)} UTC`
}
// 背景地図の海の色と、事例の切り替えで引いている間に地球を沈める色
const EARTH_COLOR = '#0a1725'
const EARTH_DARK_COLOR = '#01030a'
// 地名のふだんの不透明度。place-labels.json の text-opacity に合わせる
const LABEL_OPACITY = 0.8

// 今、地球を黒く沈めているか
let earthDark = false

/**
 * 事例を探している間の演出。背景の衛星画像・地名・全球降水・雲の立体を消して地球を黒く沈め、
 * 海岸線と国境を白く控えめに光らせる
 */
function setEarthDark(dark: boolean) {
    if (dark === earthDark) return
    earthDark = dark
    // 観測帯の面は、次の事例の層を作ったときにだけ出し、寄り始めたら消す
    if (!dark) layer?.setRoofFill(false)
    gsmap?.setShown(!dark)
    wind?.setShown(!dark)
    layer?.setCloudReliefHidden(dark)
    const target = map
    if (!target) return
    target.setPaintProperty('earth', 'raster-opacity', dark ? 0 : 1)
    target.setPaintProperty('background', 'background-color', dark ? EARTH_DARK_COLOR : EARTH_COLOR)
    const setLine = (id: string, paint: Record<string, string | number>) => {
        for (const [name, value] of Object.entries(paint))
            target.setPaintProperty(id, name as keyof typeof coastlineGlowPaint, value)
    }
    for (const id of ['coastline-110m', 'coastline-10m']) {
        setLine(id, dark ? coastlineLitPaint : coastlinePaint)
        setLine(`${id}-casing`, dark ? coastlineGlowPaint : coastlineCasingPaint)
    }
    setLine('boundary-glow', { 'line-opacity': dark ? 0.18 : 0 })
    setLine('boundary-glow-core', { 'line-opacity': dark ? 0.45 : 0 })
    // 画面の中央に出す観測日時と重ならないよう、地名も一緒に消す
    for (const id of target.getLayersOrder()) {
        if (!id.startsWith('label-')) continue
        target.setPaintProperty(id, 'text-opacity-transition', EARTH_DARK_TRANSITION)
        target.setPaintProperty(id, 'text-opacity', dark ? 0 : LABEL_OPACITY)
    }
}

/** 事例を切り替えて引いている間に、画面の中央へ観測日時と事例名を出す。日時が変わると数字を回す */
function showFlightTime(target: ObservationScene) {
    if (reducedMotion.matches) return
    const overlay = document.querySelector<HTMLElement>('#flight-time')!
    setRollingText(
        document.querySelector<HTMLElement>('#flight-time-date')!,
        flightTimeText(target),
    )
    document.querySelector('#flight-time-label')!.textContent = observationScenes[target].label
    overlay.dataset.visible = 'true'
    setEarthDark(true)
}
/** 次の事例の用意を待っている間、日時の下に3つの点を出す */
function setFlightWaiting(waiting: boolean) {
    document.querySelector<HTMLElement>('#flight-time')!.dataset.waiting = String(waiting)
}
function hideFlightTime() {
    setFlightWaiting(false)
    document.querySelector<HTMLElement>('#flight-time')!.dataset.visible = 'false'
    setEarthDark(false)
}

/**
 * 事例の切り替えで、新しい層の軌道の輪郭を、軌道の始めから終わりまで順に描く。
 * 層を入れ替えた直後は準備で描画が止まるので、落ち着くまで隠しておき、描き始めるときに onStart を呼ぶ
 */
function drawGuidesAlongTrack(
    target: ReturnType<typeof createMapLibreLayer>,
    signal: AbortSignal,
    onStart: () => void,
) {
    if (reducedMotion.matches) {
        onStart()
        return
    }
    const waitFrom = performance.now()
    let last = waitFrom,
        smoothFrames = 0,
        drawing = false,
        t = 0
    const step = (now: number) => {
        if (signal.aborted) return
        const elapsed = Math.max(0, now - last)
        last = now
        if (drawing) {
            // 途中で描画が止まっても、その分を飛ばさず続きから描く
            t = Math.min(1, t + Math.min(elapsed, GUIDE_MAX_STEP_MS) / GUIDE_DRAW_DURATION)
            target.revealGuides(1 - (1 - t) ** 3)
        } else {
            smoothFrames = elapsed < GUIDE_MAX_STEP_MS ? smoothFrames + 1 : 0
            if (smoothFrames >= GUIDE_SMOOTH_FRAMES || now - waitFrom > GUIDE_WAIT_MS) {
                drawing = true
                onStart()
            }
        }
        if (t < 1) requestAnimationFrame(step)
    }
    target.revealGuides(0)
    requestAnimationFrame(step)
}
// 軌道の輪郭を描き切るまでの時間
const GUIDE_DRAW_DURATION = 1100
// 1フレームで進める時間の上限。待っている間は、これより短いフレームを滑らかに描けたものとして数える
const GUIDE_MAX_STEP_MS = 50
// 滑らかなフレームがこの回数続いたら描き始める。続かなくても GUIDE_WAIT_MS で始める
const GUIDE_SMOOTH_FRAMES = 4
const GUIDE_WAIT_MS = 800

// 事例の切り替えで飛ぶ時間と、出現の演出を始める時点。飛行の時間に対する割合で決める
const FLIGHT_DURATION = 3200
const INTRO_AT_FLIGHT = 0.65
// 引き始めてから、中央の日時を次の事例のものへ回し始める時点
const CLOCK_AT_FLIGHT = 0.25
// 次の事例の用意ができていなければ、一番引いたこの時点の手前で待つ。その手前の FLIGHT_BRAKE の間で減速する
const FLIGHT_HOLD = 0.5
const FLIGHT_BRAKE = 0.15
// 待ち終わってから、もとの速さに戻るまでの時間
const FLIGHT_RESUME_MS = 400
// 飛んでいる間、地図に渡さない操作。pointermove は観測帯の面のホバー表示を止めるために含める
const FLIGHT_BLOCKED_EVENTS = [
    'pointerdown',
    'pointermove',
    'mousedown',
    'click',
    'dblclick',
    'touchstart',
    'touchmove',
    'wheel',
] as const

/**
 * 事例の切り替えで、地球全体が見えるところまで引きながら次の事例へ寄る。
 * 引く動きと寄る動きを分けると引き終わりで一度止まって見え、flyTo では近い事例どうしだと
 * 引き切らないため、カメラの道筋を自分で計算して、止めずに1本の曲線で飛ぶ。
 * 次の事例の用意が遅れているときは、一番引いたところで isReady が true になるまで待ってから寄る。
 * 毎フレームの移動には sceneFlight の印を付け、3Dの層が毎回タイルを選び直さないようにする
 */
function flyAcrossGlobe(
    camera: (typeof observationScenes)[keyof typeof observationScenes]['camera'],
    signal: AbortSignal,
    isReady: () => boolean,
    onClock: () => void,
    onApproach: () => void,
) {
    const target = map
    if (!target || reducedMotion.matches) return Promise.resolve()
    const canvas = target.getCanvas()
    // 地球の直径が画面の短い辺の8割に収まる拡大率。赤道一周が 512 × 2^zoom ピクセルになる
    const fit = Math.log2((0.8 * Math.min(canvas.clientWidth, canvas.clientHeight) * Math.PI) / 512)
    const from = {
        center: target.getCenter(),
        zoom: target.getZoom(),
        bearing: target.getBearing(),
        pitch: target.getPitch(),
    }
    const peak = Math.max(target.getMinZoom(), Math.min(fit, from.zoom, camera.zoom))
    // 経度と方位は、近い向きへ回る
    let toLongitude = camera.center[0]
    while (toLongitude - from.center.lng > 180) toLongitude -= 360
    while (toLongitude - from.center.lng < -180) toLongitude += 360
    let bearingDelta = camera.bearing - from.bearing
    bearingDelta -= 360 * Math.round(bearingDelta / 360)
    const smooth = (t: number) => {
        const x = Math.max(0, Math.min(1, t))
        return x * x * x * (x * (x * 6 - 15) + 10)
    }
    // 拡大率は始点から終点へ移りながら、真ん中で一番引く。sin² の山なので、始めと終わりも止まらずなめらか
    const bump = (from.zoom + camera.zoom) / 2 - peak
    return new Promise<void>((resolve) => {
        let frame = 0
        let t = 0,
            speed = 1,
            last = performance.now(),
            clockTurned = false,
            approached = false
        // 地図と観測帯のクリック・ドラッグ・ホイールは、飛び終わるまで受け付けない。
        // キャンバスや MapLibre に届く前に止める
        const surface = target.getCanvasContainer()
        const block = (event: Event) => {
            event.stopImmediatePropagation()
            // トラックパッドのピンチで、地図の代わりにページが拡大されるのを防ぐ
            if (event.type === 'wheel') event.preventDefault()
        }
        const release = () => {
            cancelAnimationFrame(frame)
            for (const type of FLIGHT_BLOCKED_EVENTS) surface.removeEventListener(type, block, true)
            signal.removeEventListener('abort', interrupt)
        }
        // 別の事例が選ばれたら、止まったとは伝えずに、次の飛行へそのまま引き継ぐ
        const interrupt = () => {
            release()
            resolve()
        }
        signal.addEventListener('abort', interrupt, { once: true })
        const stop = () => {
            release()
            // 印を付けない移動で終え、3Dの層に止まったことを伝える
            target.jumpTo({})
            resolve()
        }
        for (const type of FLIGHT_BLOCKED_EVENTS)
            surface.addEventListener(type, block, { capture: true, passive: type !== 'wheel' })
        const step = (now: number) => {
            // 重い処理で描画が止まったあとも、その分を飛ばさず続きから動かす
            const elapsed = Math.max(0, Math.min(100, now - last))
            last = now
            speed = isReady()
                ? Math.min(1, speed + elapsed / FLIGHT_RESUME_MS)
                : Math.max(0, Math.min(1, (FLIGHT_HOLD - t) / FLIGHT_BRAKE))
            t = Math.min(1, t + (elapsed / FLIGHT_DURATION) * speed)
            if (!clockTurned && t >= CLOCK_AT_FLIGHT) {
                clockTurned = true
                onClock()
            }
            if (!approached && t >= INTRO_AT_FLIGHT) {
                approached = true
                onApproach()
            }
            const eased = smooth(t)
            // 位置は引いている間に大きく動かし、寄るときにはほぼ着いているようにする
            const along = smooth((t - 0.15) / 0.7)
            const pitch =
                t < 0.5
                    ? from.pitch * (1 - smooth(t / 0.5))
                    : camera.pitch * smooth((t - 0.5) / 0.5)
            target.jumpTo(
                {
                    center: [
                        from.center.lng + (toLongitude - from.center.lng) * along,
                        from.center.lat + (camera.center[1] - from.center.lat) * along,
                    ],
                    zoom:
                        from.zoom +
                        (camera.zoom - from.zoom) * eased -
                        bump * Math.sin(Math.PI * t) ** 2,
                    bearing: from.bearing + bearingDelta * eased,
                    pitch,
                    roll: 0,
                },
                { sceneFlight: true },
            )
            if (t < 1) frame = requestAnimationFrame(step)
            else stop()
        }
        frame = requestAnimationFrame(step)
    })
}

/** 地球全体から事例の場所へ飛び込む。動きを減らす設定ではすぐに移る */
function flyToScene(camera: (typeof observationScenes)[keyof typeof observationScenes]['camera']) {
    if (reducedMotion.matches) {
        map?.jumpTo({ ...camera, roll: 0 })
        return Promise.resolve()
    }
    return moveCamera((target) =>
        target.flyTo({ ...camera, roll: 0, duration: 2600, curve: 1.2, essential: true }),
    )
}

function afterNextFrame() {
    return new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)))
}

async function initializeMap() {
    const disposeProtocols = registerMapProtocols()
    const labels = createPlaceLabels()
    map = new Map({
        ...mapConfig,
        ...sceneCamera(scene),
        ...(RENDER_QUALITY.pixelRatio && { pixelRatio: RENDER_QUALITY.pixelRatio }),
        container: 'maplibre-container',
        style: {
            // globe はズーム11〜12で平面へ移り変わるので、それを避けて、どの倍率でも球面のままにする。
            version: 8,
            projection: { type: 'vertical-perspective' },
            sky: skyConfig,
            'font-faces': labels.fontFaces,
            sources: {
                ...labels.sources,
                ...coastlineSources,
                USGSImageryOnly: {
                    type: 'raster',
                    tiles: [
                        'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
                    ],
                    tileSize: 256,
                    maxzoom: 10,
                    attribution: 'USGS',
                },
            },
            layers: [
                {
                    id: 'background',
                    type: 'background',
                    paint: {
                        'background-color': EARTH_COLOR,
                        'background-color-transition': EARTH_DARK_TRANSITION,
                    },
                },
                {
                    id: 'earth',
                    type: 'raster',
                    source: 'USGSImageryOnly',
                    paint: {
                        'raster-saturation': -0.35,
                        'raster-brightness-max': 0.65,
                        // 読み込んだタイルは、親のタイルから0.3秒かけて切り替える
                        'raster-fade-duration': 300,
                        'raster-opacity-transition': EARTH_DARK_TRANSITION,
                    },
                },
                // 海岸線は雲・全球降水より上、3D降水より下に描く
                ...coastlineLayers,
                ...boundaryGlowLayers,
                ...labels.layers,
            ],
        },
    })
    const cameraIntro = prepareCameraIntro(map, controller.signal)
    // 回転側を先に登録し、回転中のwheel/clickをズームやクリッピングへ渡さない。
    // どちらもマウスとトラックパッド用。タッチ端末では付けず、MapLibreの標準の操作だけにする
    const disposeRotation = TOUCH_DEVICE ? undefined : configureMouseDragRotation(map)
    const disposeScrollZoom = TOUCH_DEVICE ? undefined : configureInertialScrollZoom(map)
    controller.signal.addEventListener(
        'abort',
        () => {
            disposeScrollZoom?.()
            disposeRotation?.()
        },
        { once: true },
    )
    map.once('remove', disposeProtocols)
    bindNavigationControls(map, controller.signal)
    bindProjectionControls(map, controller.signal)
    bindBaseMapToggles(map, controller.signal)
    map.on('error', (event) => console.error('MapLibreの描画エラー', event.error))
    // 読み込み画面の10%〜60%は、地図のタイルの読み込みに7割、DPR・GSMaP・雲画像の目録に3割を当てる。
    // 地図の load イベントはスタイルと最初に見えるタイルをすべて読み終えるまで起きず、4つの中で一番遅いため、
    // 読み終えたタイルの数でも進める
    const startupTileKeys = new Set<string>()
    const startupTilesDone = new Set<string>()
    let startupDataDone = 0
    let startupMapDone = false
    const reportStartup = () => {
        const mapShare = startupMapDone
            ? 1
            : startupTileKeys.size > 0
              ? (startupTilesDone.size / startupTileKeys.size) * 0.95
              : 0
        setStartupProgress(0.1 + 0.5 * (0.3 * (startupDataDone / 3) + 0.7 * mapShare))
    }
    const tileKey = (event: { sourceId?: string; tile?: { tileID?: { key?: string } } }) =>
        event.tile?.tileID?.key === undefined
            ? undefined
            : `${event.sourceId}/${event.tile.tileID.key}`
    const onTileLoading = (event: object) => {
        const key = tileKey(event)
        if (key) startupTileKeys.add(key)
    }
    const onTileLoaded = (event: object) => {
        const key = tileKey(event)
        if (!key || !startupTileKeys.has(key)) return
        startupTilesDone.add(key)
        reportStartup()
    }
    map.on('dataloading', onTileLoading)
    map.on('data', onTileLoaded)
    const loaded = new Promise<void>((resolve) =>
        map!.once('load', () => {
            map!.off('dataloading', onTileLoading)
            map!.off('data', onTileLoaded)
            startupMapDone = true
            reportStartup()
            resolve()
        }),
    )
    const countData = <T>(promise: Promise<T>) =>
        promise.then((value) => {
            startupDataDone++
            reportStartup()
            return value
        })
    const [data, initialGsmap, initialCloud] = await Promise.all([
        countData(loadOrbitData(controller.signal, variable, scene)),
        countData(loadSceneGsmap(scene, controller.signal)),
        countData(loadSceneCloud(scene, controller.signal)),
        loaded,
    ])
    if (disposed) return
    document.querySelector('#startup-status')!.textContent = 'データを準備中'
    let weatherController = new AbortController()
    let clippingController = new AbortController()
    controller.signal.addEventListener(
        'abort',
        () => {
            clippingController.abort()
            weatherController.abort()
        },
        { once: true },
    )
    // 雲の立体表示。3D降水の表示を待たせないよう、雲頂の高さは裏で読み込んで渡す
    let reliefController = new AbortController()
    controller.signal.addEventListener('abort', () => reliefController.abort(), { once: true })
    function showCloudRelief(target: typeof scene) {
        reliefController.abort()
        reliefController = new AbortController()
        const signal = reliefController.signal
        // 雲の立体のスイッチは、雲頂の高さを読み込めた事例でだけ押せる
        const toggles = [document.querySelector<HTMLInputElement>('#cloud-relief-visible')!]
        const path = observationScenes[target].cloudReliefPath
        for (const toggle of toggles) toggle.disabled = true
        if (!path || !layer) return
        const current = layer
        openCloudRelief(path, signal).then(
            (relief) => {
                if (signal.aborted || layer !== current) return
                current.setCloudRelief(relief)
                for (const toggle of toggles) toggle.disabled = false
            },
            (error) => {
                if (!signal.aborted) console.error('雲頂の高さを読み込めませんでした', error)
            },
        )
    }
    let gsmapData = initialGsmap.data
    function setWeatherLayers(
        orbit: OrbitData,
        cloud: Awaited<ReturnType<typeof loadSceneCloud>>,
        rain: Awaited<ReturnType<typeof loadSceneGsmap>>,
        beforeId = coastlineLayers[0].id,
    ) {
        gsmapData = rain.data
        weatherController.abort()
        weatherController = new AbortController()
        gsmap = wind = undefined
        document.querySelector('#wind-error')!.textContent = ''
        for (const id of ['gsmap', 'cloud', 'wind']) {
            // 表示中の時刻はレイヤーを作るときに書き込む
            document.querySelector(`#${id}-time`)!.textContent = ''
            document.querySelector<HTMLInputElement>(`#${id}-visible`)!.disabled = true
        }
        const gsmapVisible = document.querySelector<HTMLInputElement>('#gsmap-visible')!
        document.querySelector<HTMLElement>('#gsmap-options')!.hidden =
            !gsmapData || !gsmapVisible.checked
        document.querySelector('#cloud-error')!.textContent = cloud.error
        document.querySelector('#gsmap-error')!.textContent = rain.error
        if (cloud.data)
            createCloudLayer(
                map!,
                cloud.data,
                orbit.manifest.time,
                beforeId,
                weatherController.signal,
                observationScenes[scene].cloudTime,
            )
        else removeOutgoingClouds()
        if (gsmapData)
            gsmap = createGsmapLayer(
                map!,
                gsmapData,
                beforeId,
                weatherController.signal,
                observationScenes[scene].gsmapTime,
                // 地球を黒く沈めている間は隠して作り、寄り始めたら出す
                !earthDark,
            )
        const { windPath, camera } = observationScenes[scene]
        if (windPath)
            wind = createWindLayer(
                map!,
                windPath,
                camera.center,
                weatherController.signal,
                !earthDark,
            )
    }
    setWeatherLayers(data, initialCloud, initialGsmap)
    let switching = false
    // 表示中の事例の観測情報
    let shownManifest = data.manifest
    const controlManifest = (orbit: Pick<OrbitData, 'manifest'>) => ({
        ...orbit.manifest,
        max: Math.max(
            orbit.manifest.max,
            ...(manifestVariable(orbit.manifest) === 'precipRate'
                ? (gsmapData?.frames.map((frame) => frame.max) ?? [])
                : []),
        ),
    })
    const controls = bindViewerControls(
        controlManifest(data),
        () => ({
            update(settings, visible) {
                layer!.update(settings, visible)
                if (variable === 'precipRate' && !switching)
                    gsmap?.setRainRange(settings.threshold, settings.maxRain)
                gsmap?.setOpacity(settings.opacity)
            },
            setPhaseVisible: (visible) => layer!.setPhaseVisible(visible),
            setRainRange(min, max) {
                layer!.setRainRange(min, max)
                if (variable === 'precipRate' && !switching) gsmap?.setRainRange(min, max)
            },
            prepareHeightAnimation: (target) => layer!.prepareHeightAnimation(target),
            setExaggeration: (height) => layer!.setExaggeration(height),
            setScanProgress: (progress) => layer!.setScanProgress(progress),
            revealGuides: (progress) => layer!.revealGuides(progress),
            guidesShown: () => layer!.guidesShown(),
            finishHeightAnimation: () => layer!.finishHeightAnimation(),
            retry() {
                layer!.retry()
            },
        }),
        controller.signal,
    )
    layer = createMapLibreLayer(map, data, (progress) => {
        controls.report(progress)
        // 読み込み画面の間は、読み終えたタイルの割合で60%から95%まで進める
        if (!startupTiles) return
        const ready = progress.overview + progress.detail
        const total = ready + progress.loading
        if (total > 0) setStartupProgress(0.6 + 0.35 * (ready / total))
    })
    showCloudRelief(scene)
    bindClippingControls(map, layer, data.manifest.maxHeight / 1000, clippingController.signal)
    // 向かっている事例と、その切り替えを中断するためのもの。途中で別の事例を選んだら、前の切り替えは中断する
    let targetScene = scene
    let sceneRun: AbortController | undefined
    // 終わった切り替えも、残っている描画の動きを次の切り替えで止められるように持っておく
    let lastRun: AbortController | undefined
    let layerCount = 0
    sceneControl.addEventListener(
        'change',
        async () => {
            const nextScene = parseObservationScene(sceneControl.value)
            // 表示する変数を読み直している間だけは、事例を変えられない
            if ((switching && !sceneRun) || nextScene === targetScene) return
            lastRun?.abort()
            const run = new AbortController()
            sceneRun = lastRun = run
            targetScene = nextScene
            switching = true
            variableControl.disabled = true
            sceneControl.toggleAttribute('data-busy', true)
            // 地球全体が見えるところまで引いて次の事例へ寄る動きを、止めずに1本の曲線で飛ぶ。
            // 飛んでいる間に次の事例のデータを読み、層を入れ替える
            layer!.setLoadWhileMoving(false)
            layer!.setFlying(true)
            // 飛んでいる間だけ、背景ぼかしと線のにじみを style.css で止める
            document.documentElement.toggleAttribute('data-flying', true)
            // 出現の途中で選び直したときに、引っ込める観測帯に面を残さない
            layer!.setRoofFill(false)
            // 次の事例に入れ替え終わるまでは、一番引いたところで待つ
            let nextReady = false
            const finishWaiting = () => {
                nextReady = true
                setFlightWaiting(false)
            }
            setFlightWaiting(false)
            let startApproach = () => {}
            const approach = new Promise<void>((resolve) => (startApproach = resolve))
            const flight = flyAcrossGlobe(
                sceneCamera(nextScene),
                run.signal,
                () => nextReady,
                () => {
                    showFlightTime(nextScene)
                    setFlightWaiting(!nextReady)
                },
                () => startApproach(),
            )
            // 途中で層が入れ替わるので、着いたときに表示している層へ伝える
            let flying = true
            void flight.then(() => {
                if (run.signal.aborted) return
                flying = false
                document.documentElement.toggleAttribute('data-flying', false)
                if (!disposed) layer?.setFlying(false)
            })
            // 引いている間、画面の中央に今の事例の日時を出し、データを待たずに次の事例の日時へ回す
            // 途中で選び直したときは、出ている日時をそのまま残す
            if (document.querySelector<HTMLElement>('#flight-time')!.dataset.visible !== 'true')
                showFlightTime(scene)
            // 引くのと同時に、出現の演出を逆に再生して3Dの降水を引っ込める
            const retracted = controls.retract()
            // 飛び終わるまで事例と表示の選択を戻さない。失敗したときは、元の場所へ戻り終わるまで待つ
            let settled: Promise<unknown> = flight
            await afterNextFrame()
            const message = document.querySelector<HTMLElement>('#dpr-switch-status')!
            // 読み込み中の文言は出さず、前回の失敗メッセージだけ消す
            message.textContent = ''
            const request = new AbortController()
            const signal = AbortSignal.any([controller.signal, request.signal, run.signal])
            try {
                const [next, nextCloud, nextGsmap] = await Promise.all([
                    loadOrbitData(signal, variable, nextScene).then((data) =>
                        prepareSceneData(data, nextScene, signal),
                    ),
                    loadSceneCloud(nextScene, signal),
                    loadSceneGsmap(nextScene, signal),
                ])
                signal.throwIfAborted()
                // 降水を引っ込め終わってから、飛んでいる途中で層を入れ替える
                await retracted
                signal.throwIfAborted()
                // 引き返して同じ事例を作り直すこともあるので、番号を付けて重ならないようにする
                const nextLayerId = `precipitation-${nextScene}-${++layerCount}`
                const nextLayer = createMapLibreLayer(map!, next, controls.report, nextLayerId)
                clippingController.abort()
                layer!.destroy()
                layer = nextLayer
                // 動きを減らす設定などで飛行が先に終わっていれば、飛んでいないものとして扱う
                if (flying) layer.setFlying(true, true)
                // 次の事例の観測帯は、軌道に沿って出しながら面を水色で塗る
                layer.setRoofFill(earthDark)
                // 地球を黒く沈めている途中で作るので、雲の立体は消した状態から始める
                layer.setCloudReliefHidden(earthDark, true)
                scene = nextScene
                shownManifest = next.manifest
                // 海岸線より下に雲・全球降水を挿入する。海岸線は3D降水より下にある。
                setWeatherLayers(next, nextCloud, nextGsmap)
                showCloudRelief(scene)
                clippingController = new AbortController()
                bindClippingControls(
                    map!,
                    layer,
                    next.manifest.maxHeight / 1000,
                    clippingController.signal,
                )
                controls.setManifest(controlManifest(next))
                // 新しい層の降水は隠しておき、飛び込み終わる前に出現の演出で出す
                controls.rearmIntro()
                // 地球全体を見せている間に、降水より先に軌道の輪郭を軌道に沿って出す。
                // 重い入れ替えが済んで描画が落ち着いてから、輪郭を描き始めるのと同時に寄り始める
                drawGuidesAlongTrack(layer, run.signal, finishWaiting)
                // 動きを減らす設定では飛ばないので、ここで次の事例の場所へ移る
                if (reducedMotion.matches) map!.jumpTo({ ...sceneCamera(scene), roll: 0 })
                // 着く前、飛行の後半に入ったところで出現の演出を始める。
                // それまでの間も、新しい層には動いている途中からタイルを選んで読ませておく
                const arrivingLayer = layer
                arrivingLayer.setLoadWhileMoving(true)
                void Promise.race([flight, approach]).then(() => {
                    if (run.signal.aborted) return
                    // 寄り始めたら日時を消し、降水を出す
                    hideFlightTime()
                    if (!disposed) void controls.startIntro()
                })
                void flight.then(() => {
                    if (!run.signal.aborted) arrivingLayer.setLoadWhileMoving(false)
                })
                updateVariableNotes()
                const url = new URL(location.href)
                url.searchParams.set('scene', scene)
                history.replaceState(history.state, '', url)
                message.textContent = ''
            } catch (error) {
                // 失敗したときも、待たせたままにしない
                nextReady = true
                // 別の事例が選ばれて中断したときは、後の切り替えに任せる
                if (run.signal.aborted) return
                hideFlightTime()
                if (!disposed) {
                    sceneControl.value = targetScene = scene
                    // 表示を続ける事例の場所へ戻り、引っ込めた降水も戻り着いたら出し直す
                    settled = Promise.all([flight, retracted]).then(async () => {
                        if (disposed || run.signal.aborted) return
                        controls.rearmIntro()
                        await flyToScene(sceneCamera(scene))
                        if (!disposed && !run.signal.aborted) void controls.startIntro()
                    })
                    message.textContent = `切り替えられませんでした。${error instanceof Error ? error.message : 'もう一度選んでください。'}`
                }
            } finally {
                request.abort()
                await settled.catch(() => {})
                if (!run.signal.aborted) {
                    sceneRun = undefined
                    switching = false
                    if (!disposed) {
                        sceneControl.toggleAttribute('data-busy', false)
                        variableControl.disabled = false
                        controls.update()
                    }
                }
            }
        },
        { signal: controller.signal },
    )
    variableControl.addEventListener(
        'change',
        async () => {
            const nextVariable = parseDprVariable(variableControl.value)
            if (switching || nextVariable === variable) return
            controls.cancelIntro()
            // 降水強度・雨と雪・降水タイプは同じデータを使い、色の付け方だけが違う。
            // 読み直さずに、地図上の区画ごとにばらばらに入れ替えて切り替える
            if (variableStore(nextVariable) === variableStore(variable)) {
                layer!.beginDisplayMosaic()
                variable = nextVariable
                shownManifest = {
                    ...shownManifest,
                    display: isCategoryVariable(nextVariable) ? nextVariable : undefined,
                }
                controls.setManifest(controlManifest({ manifest: shownManifest }))
                updateVariableNotes()
                document.querySelector('#dpr-switch-status')!.textContent = ''
                return
            }
            switching = true
            sceneControl.disabled = variableControl.disabled = true
            await afterNextFrame()
            // 選んだ帯が縦に広がるアニメーションを、読み込みの重い処理で止めないよう、
            // 広がり終わるまで待ってから読み込みを始める
            await new Promise((resolve) => setTimeout(resolve, 320))
            const message = document.querySelector<HTMLElement>('#dpr-switch-status')!
            // 読み込み中の文言は出さず、前回の失敗メッセージだけ消す
            message.textContent = ''
            const request = new AbortController()
            const signal = AbortSignal.any([controller.signal, request.signal])
            try {
                const next = await loadOrbitData(signal, nextVariable, scene)
                await layer!.replaceData(next, signal)
                variable = nextVariable
                shownManifest = next.manifest
                controls.setManifest(controlManifest(next))
                updateVariableNotes()
                message.textContent = ''
            } catch (error) {
                if (!disposed) {
                    variableControl.value = variable
                    message.textContent = `切り替えられませんでした。${error instanceof Error ? error.message : 'もう一度選んでください。'}`
                }
            } finally {
                request.abort()
                switching = false
                if (!disposed) {
                    sceneControl.disabled = variableControl.disabled = false
                    controls.update()
                }
            }
        },
        { signal: controller.signal },
    )
    sceneControl.disabled = variableControl.disabled = false
    status.hidden = true
    controls.update()
    // 終点の視点で先読みしてからカメラを動かし始め、指定した進み具合に来たら断面・高さ・降水強度の演出を始める。
    map.once('render', () => {
        void controls.startIntro(async (startData) => {
            // 読み込み画面が100%に届いて切り替わってから、カメラの演出を始める
            await revealPage()
            if (disposed) return
            cameraIntro.start((arrived) => {
                if (!arrived) controls.cancelIntro()
            }, startData)
        })
    })
    map.triggerRepaint()
}

void initializeMap().catch((error: unknown) => {
    if (disposed) return
    console.error('地図の初期化に失敗しました', error)
    status.hidden = false
    status.textContent = `表示できませんでした。${error instanceof Error ? error.message : 'ページを再読み込みしてください。'}`
    void revealPage()
})

if (import.meta.hot)
    import.meta.hot.dispose(() => {
        disposed = true
        controller.abort()
        layer?.destroy()
        map?.remove()
    })
