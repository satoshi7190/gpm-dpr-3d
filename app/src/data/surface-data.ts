import type { VolumeSettings } from './volume-types'

/**
 * 柱ごとに、有効な値のある最も低い層の降水量・雪の割合・対流性の割合を、4要素ずつ並べる。4つ目は使わない。
 * 無降水の0を飛ばして上空の雨を拾ってしまわないよう、有効な値のある最も低い層を使う。
 * 割合が無い格子や無降水の格子は0として扱う。雪の割合なら雨、対流性の割合なら層状性の色になる。
 */
export function lowestValidSample(
    values: Float32Array,
    solid: Float32Array | undefined,
    convective: Float32Array | undefined,
    dimensions: [number, number, number],
) {
    const [nx, ny, nz] = dimensions,
        size = nx * ny
    if (values.length !== size * nz) throw new Error('底面の抽出に使う降水配列のサイズが不正です')
    const surface = new Float32Array(size * 4)
    for (let i = 0; i < size; i++) {
        surface[i * 4] = -1
        for (let z = 0; z < nz; z++) {
            const value = values[i + z * size]!
            if (Number.isFinite(value) && value >= 0) {
                const snow = solid?.[i + z * size]
                const convection = convective?.[i + z * size]
                surface[i * 4] = value
                surface[i * 4 + 1] = snow !== undefined && snow >= 0 ? snow : 0
                surface[i * 4 + 2] = convection !== undefined && convection >= 0 ? convection : 0
                break
            }
        }
    }
    return surface
}

export function showSurface(settings: VolumeSettings) {
    return settings.keepSurface ?? true
}
