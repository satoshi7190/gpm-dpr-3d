import type { DragPanOptions, MapOptions, SkySpecification } from 'maplibre-gl'
import { TOUCH_DEVICE } from './render-quality'

export const DRAG_ROTATE_DEGREES_PER_PIXEL = 0.2
export const DRAG_PITCH_DEGREES_PER_PIXEL = 0.2

/** 初期カメラに映る走査範囲の開始位置。0=最初、1=最後。大きいほど途中から始まる。 */
export const ORBIT_REVEAL_CONFIG = {
    startRatio: 0.55,
    // 降水の演出を始める時点を、カメラの経過時間に対する割合で決める。0でカメラと同時、0.5で中盤、1でカメラが終わってから始める。
    startAtCameraProgress: 0.6,
}

export const ROTATION_INERTIA_CONFIG = {
    sampleWindow: 100,
    duration: 650,
    timeConstant: 140,
    // 角速度の上限（度/秒）。
    maxBearingSpeed: 180,
    maxPitchSpeed: 90,
}

/** パンの慣性。指を離した後も少し流れるが、速いフリックでも流れすぎないようにする。 */
export const PAN_INERTIA_CONFIG = {
    linearity: 0.3,
    deceleration: 1200,
    maxSpeed: 480,
    easing: (progress: number) => 1 - (1 - progress) ** 3,
} satisfies DragPanOptions

export const skyConfig = {
    'sky-color': '#040c16',
    'horizon-color': '#293f53',
    'fog-color': '#172636',
    'sky-horizon-blend': 0.8,
    'horizon-fog-blend': 0.5,
    'fog-ground-blend': 0.05,
    'atmosphere-blend': 0.2,
} satisfies SkySpecification

export const mapConfig = {
    center: [145.309, 25.212],
    zoom: 5.6,
    bearing: 8.8,
    pitch: 69,
    maxZoom: 10,
    minZoom: 1,
    maxPitch: 85,
    // タッチ端末では、指を離した後の流れ方もMapLibreの標準にする
    dragPan: TOUCH_DEVICE ? true : PAN_INERTIA_CONFIG,
    dragRotate: false,
    pitchWithRotate: false,
    boxZoom: false,
    // ダブルクリックやダブルタップでは拡大しない
    doubleClickZoom: false,
    attributionControl: false,
    // 視点はURLに残さず、開くたびに事例のデフォルトの視点から始める
    hash: false,
    renderWorldCopies: false,
    localIdeographFontFamily: false,
    canvasContextAttributes: { antialias: true },
} satisfies Omit<MapOptions, 'container' | 'style'>
