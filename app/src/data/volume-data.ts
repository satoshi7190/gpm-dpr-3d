import { DataUtils } from 'three'
import type { GridBounds } from '../clipping/volume-clipping'
import { clippingBounds } from '../clipping/volume-clipping.ts'
import type { VolumeSettings } from './volume-types'
import type { TrackClipping, TrackField } from '../clipping/track-clipping'
import { latitudeFromMercator, trackClipExtent } from '../clipping/track-clipping.ts'
import { mercatorY } from '../geo/map-coordinates.ts'

export interface VolumeGrid {
    bounds: GridBounds
    dimensions: [number, number, number]
    values: Float32Array
    /** 降水のある観測点のうち雪の割合。values と同じ並び。0〜1、未定義は-1 */
    solid?: Float32Array
    /** 降水のある観測点のうち対流性の割合。values と同じ並び。0〜1、未定義は-1 */
    convective?: Float32Array
    /**
     * テクスチャに入れるときに値を割る数。テクスチャは半精度で、6万5504より大きい値を入れられない。
     * 線形の反射強度は最大で100万近くになるため、1000で割って入れ、シェーダーで掛けて戻す
     */
    valueScale?: number
    /** Workerで先に詰めたテクスチャの中身。隣の地域の値はまだ入っていない */
    packed?: Uint16Array
}

/** GPUに渡す地域の範囲。表示対象の集計も同じ条件を使う。 */
export function volumeClipBounds(
    bounds: GridBounds,
    settings: VolumeSettings,
    clip: TrackClipping,
    field?: TrackField,
) {
    const result = clippingBounds(bounds, settings.maxHeight, settings.clipping)
    if (!result || !clip.enabled || !field) return result
    if (field.max < clip.minKm - 0.001 || field.min > clip.maxKm + 0.001) return null
    const extent = trackClipExtent(field, clip.minKm, clip.maxKm)
    if (!extent) return null
    const width = bounds.east - bounds.west,
        north = mercatorY(bounds.north),
        south = mercatorY(bounds.south)
    // 距離場はMercator座標。元の緯度経度格子やテクスチャの位置は変えない。
    const margin = 1e-7
    result.west = Math.max(result.west, bounds.west + width * extent.west - margin)
    result.east = Math.min(result.east, bounds.west + width * extent.east + margin)
    result.north = Math.min(
        result.north,
        latitudeFromMercator(north + (south - north) * extent.north) + margin,
    )
    result.south = Math.max(
        result.south,
        latitudeFromMercator(north + (south - north) * extent.south) - margin,
    )
    return result.west < result.east && result.south < result.north ? result : null
}

/** セル中心の値を三線形補間する。欠損は負の降水量として混ぜない。 */
export function interpolateVolume(grid: VolumeGrid, u: number, v: number, w: number): number {
    const [nx, ny, nz] = grid.dimensions
    const values = grid.values
    // 詰め直しで境界のセルごとに呼ぶため、配列を作らずに数値だけで計算する
    const px = u * nx - 0.5,
        py = v * ny - 0.5,
        pz = w * nz - 0.5
    const bx = Math.floor(px),
        by = Math.floor(py),
        bz = Math.floor(pz)
    const fx = px - bx,
        fy = py - by,
        fz = pz - bz
    const clampX = (x: number) => (x < 0 ? 0 : x > nx - 1 ? nx - 1 : x)
    const clampY = (y: number) => (y < 0 ? 0 : y > ny - 1 ? ny - 1 : y)
    const clampZ = (z: number) => (z < 0 ? 0 : z > nz - 1 ? nz - 1 : z)
    // 未観測セルそのものを補間で埋めない。
    const own =
        values[
            clampX(Math.floor(u * nx)) +
                nx * (clampY(Math.floor(v * ny)) + ny * clampZ(Math.floor(w * nz)))
        ]!
    if (!(own >= 0)) return -1
    let sum = 0,
        weight = 0
    for (let z = 0; z < 2; z++) {
        const iz = clampZ(bz + z),
            az = z ? fz : 1 - fz
        for (let y = 0; y < 2; y++) {
            const row = nx * (clampY(by + y) + ny * iz),
                ay = y ? fy : 1 - fy
            for (let x = 0; x < 2; x++) {
                const value = values[clampX(bx + x) + row]!
                // 元の実装と丸めを揃えるため、x・y・z の順に掛ける
                const a = (x ? fx : 1 - fx) * ay * az
                if (Number.isFinite(value) && value >= 0) {
                    sum += value * a
                    weight += a
                }
            }
        }
    }
    return weight > 0 ? sum / weight : -1
}

/**
 * RGBA = 降水量・有効フラグ・雪の割合・対流性の割合。周囲の1セル分には、読み込み済みの隣の地域の値を入れる。
 * 割合は、補間したときに有効フラグで割って戻せるよう、有効なセルにだけ入れる。
 * 未定義は0として扱う。雪の割合なら雨、対流性の割合なら層状性になる。
 * 両方の割合を入れておくので、雨と雪・降水タイプ・降水強度の切り替えは読み直さずに済む。
 * GPUへ送る量を減らすため、値は半精度の浮動小数点数で返す。降水量は valueScale で割って入れる
 */
export function packVolume(grid: VolumeGrid, neighbours: VolumeGrid[] = []) {
    const [nx, ny, nz] = grid.dimensions
    const data = new Uint16Array((nx + 2) * (ny + 2) * (nz + 2) * 4)
    writeColumns(data, grid, neighbours, false)
    return { data, dimensions: [nx + 2, ny + 2, nz + 2] as [number, number, number] }
}

/** 詰め終えたデータの、周囲の1セル分だけを今の隣の地域に合わせて書き直す。内側は隣が変わっても同じ */
export function repackBorder(data: Uint16Array, grid: VolumeGrid, neighbours: VolumeGrid[]) {
    writeColumns(data, grid, neighbours, true)
}

function writeColumns(
    data: Uint16Array,
    grid: VolumeGrid,
    neighbours: VolumeGrid[],
    borderOnly: boolean,
) {
    const [nx, ny, nz] = grid.dimensions,
        b = grid.bounds
    const values = grid.values,
        solidValues = grid.solid,
        convectiveValues = grid.convective
    const sx = nx + 2,
        sy = ny + 2
    const scale = grid.valueScale ?? 1
    // 半精度の1.0。無降水や欠損のセルは0のままにして、変換を省く
    const one = DataUtils.toHalfFloat(1)
    const write = (i: number, value: number, solid: number, convective: number) => {
        if (Number.isFinite(value) && value >= 0) {
            if (value > 0) data[i] = DataUtils.toHalfFloat(value / scale)
            data[i + 1] = one
            if (solid > 0) data[i + 2] = DataUtils.toHalfFloat(Math.min(1, solid))
            if (convective > 0) data[i + 3] = DataUtils.toHalfFloat(Math.min(1, convective))
        }
    }
    const share = (
        neighbour: VolumeGrid,
        array: Float32Array | undefined,
        u: number,
        v: number,
        w: number,
    ) => (array ? interpolateVolume({ ...neighbour, values: array }, u, v, w) : 0)
    // 柱ごとに、縦の全セルをまとめて詰める。隣の地域を探すのは、境界の柱ごとに1回だけにする
    for (let y = -1; y <= ny; y++)
        for (let x = -1; x <= nx; x++) {
            const border = x < 0 || x >= nx || y < 0 || y >= ny
            if (borderOnly && !border) continue
            const ix = x < 0 ? 0 : x >= nx ? nx - 1 : x,
                iy = y < 0 ? 0 : y >= ny ? ny - 1 : y
            const column = ix + nx * iy
            const out = 4 * (x + 1 + sx * (y + 1))
            const layer = 4 * sx * sy
            let neighbour: VolumeGrid | undefined
            let u = 0,
                v = 0
            if (border) {
                const lon = b.west + ((x + 0.5) / nx) * (b.east - b.west)
                const lat = b.south + ((y + 0.5) / ny) * (b.north - b.south)
                neighbour = neighbours.find(
                    ({ bounds: n }) =>
                        lon >= n.west && lon < n.east && lat >= n.south && lat < n.north,
                )
                if (neighbour) {
                    const n = neighbour.bounds
                    u = (lon - n.west) / (n.east - n.west)
                    v = (lat - n.south) / (n.north - n.south)
                }
            }
            for (let z = -1; z <= nz; z++) {
                const iz = z < 0 ? 0 : z >= nz ? nz - 1 : z
                const i = out + layer * (z + 1)
                if (borderOnly) data.fill(0, i, i + 4)
                if (neighbour) {
                    const n = neighbour.bounds,
                        h = b.minHeight + ((iz + 0.5) / nz) * (b.maxHeight - b.minHeight)
                    const w = (h - n.minHeight) / (n.maxHeight - n.minHeight)
                    write(
                        i,
                        interpolateVolume(neighbour, u, v, w),
                        share(neighbour, neighbour.solid, u, v, w),
                        share(neighbour, neighbour.convective, u, v, w),
                    )
                } else {
                    const index = column + nx * ny * iz
                    write(
                        i,
                        values[index]!,
                        solidValues?.[index] ?? 0,
                        convectiveValues?.[index] ?? 0,
                    )
                }
            }
        }
}
