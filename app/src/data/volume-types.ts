import type { VolumeClipping } from '../clipping/volume-clipping'

export interface GridManifest {
    version: number
    source: string
    variable: string
    units: string
    data: string
    dtype: string
    order: string
    noData: number
    dimensions: [number, number, number]
    bounds: {
        west: number
        south: number
        east: number
        north: number
        minHeight: number
        maxHeight: number
    }
    resolution: { longitude: number; latitude: number; height: number }
    center: [number, number]
    time: { start: string; end: string }
    observedCells: number
    max: number
}

export interface VolumeSettings {
    reflectivity?: boolean
    /** 区分の割合で3色に塗り分ける。雨と雪の表示と、降水タイプの表示で使う */
    phase?: boolean
    /** 区分の色を降水タイプの色にする */
    precipType?: boolean
    /** 雨と雪の表示で、雨・混相・雪のそれぞれを描くか */
    phaseVisible?: [boolean, boolean, boolean]
    /**
     * 表示の種類を切り替えている途中の、切り替え前の表示。0 = 降水強度、1 = 雨と雪、2 = 降水タイプ。
     * mosaicProgress が1より小さい間、区画ごとにこの表示と今の表示のどちらかで塗る
     */
    displayFrom?: number
    /** 表示の種類の切り替えの進み。0で全区画が切り替え前、1で全区画が切り替え後。指定がなければ1 */
    mosaicProgress?: number
    threshold: number
    maxRain: number
    opacity: number
    exaggeration: number
    maxHeight: number
    clipping?: VolumeClipping
    keepSurface?: boolean
}

export interface OrbitProgress {
    clippingActive: boolean
    overview: number
    detail: number
    loading: number
    volumeRegions: number
    errors: number
    moving: boolean
}
