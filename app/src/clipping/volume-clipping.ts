export interface GridBounds {
    west: number
    south: number
    east: number
    north: number
    minHeight: number
    maxHeight: number
}

export type ClippingAxis = 'none' | 'height' | 'latitude' | 'longitude'
export type ClippingSelection =
    | {
          direction: 'vertical'
          enabled: boolean
          /** 衛星から見た左端・右端。カメラの向きによらない固定距離（km）。 */
          minKm: number
          maxKm: number
      }
    | {
          direction: 'horizontal'
          enabled: boolean
          /** 切り取りの上端となる実高度（km）。 */
          heightKm: number
      }
export interface VolumeClipping {
    axis: ClippingAxis
    /** 実高度はm、緯度経度は度。範囲外を切り落とす。 */
    min: number
    max: number
}

/** 元の格子を動かさず、表示する範囲だけを切り出す。 */
export function clippingBounds(
    bounds: GridBounds,
    maxHeight: number,
    clipping?: VolumeClipping,
): GridBounds | null {
    const clip = { ...bounds, maxHeight: Math.min(bounds.maxHeight, maxHeight) }
    if (clipping && clipping.axis !== 'none') {
        const { min, max } = clipping
        if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) return null
        if (clipping.axis === 'height') {
            clip.minHeight = Math.max(clip.minHeight, min)
            clip.maxHeight = Math.min(clip.maxHeight, max)
        } else if (clipping.axis === 'latitude') {
            clip.south = Math.max(clip.south, min)
            clip.north = Math.min(clip.north, max)
        } else {
            clip.west = Math.max(clip.west, min)
            clip.east = Math.min(clip.east, max)
        }
    }
    return clip.west < clip.east && clip.south < clip.north && clip.minHeight < clip.maxHeight
        ? clip
        : null
}
