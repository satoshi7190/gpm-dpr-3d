import type { GridBounds } from '../clipping/volume-clipping'

export const EARTH_RADIUS = 6371008.8
/** MapLibreの単位球：経度0が+Z、東経90が+X、北極が+Y。 */
export function globePosition(
    longitude: number,
    latitude: number,
    altitude = 0,
): [number, number, number] {
    const lon = (longitude * Math.PI) / 180,
        lat = (latitude * Math.PI) / 180
    const r = 1 + altitude / EARTH_RADIUS,
        c = Math.cos(lat)
    return [r * Math.sin(lon) * c, r * Math.sin(lat), r * Math.cos(lon) * c]
}

/** 角だけでなく座標の極値も含め、球面タイル全体を囲む。 */
export function globeBounds(bounds: GridBounds, exaggeration: number) {
    const longitudes = [bounds.west, bounds.east],
        latitudes = [bounds.south, bounds.north]
    for (let lon = -180; lon <= 180; lon += 90)
        if (lon > bounds.west && lon < bounds.east) longitudes.push(lon)
    for (const lat of [-90, 0, 90])
        if (lat > bounds.south && lat < bounds.north) latitudes.push(lat)
    const min = [Infinity, Infinity, Infinity],
        max = [-Infinity, -Infinity, -Infinity]
    for (const lon of longitudes)
        for (const lat of latitudes)
            for (const height of [bounds.minHeight, bounds.maxHeight]) {
                const p = globePosition(lon, lat, height * exaggeration)
                for (let i = 0; i < 3; i++) {
                    min[i] = Math.min(min[i]!, p[i]!)
                    max[i] = Math.max(max[i]!, p[i]!)
                }
            }
    return { min, max }
}

/** 線分が地表を通り抜けるかを判定する。地平線より高い降水は残す。 */
export function earthOccludes(camera: number[], point: number[]) {
    const d = point.map((v, i) => v - camera[i]!)
    const a = d.reduce((s, v) => s + v * v, 0)
    const b = d.reduce((s, v, i) => s + v * camera[i]!, 0)
    const c = camera.reduce((s, v) => s + v * v, -1)
    const discriminant = b * b - a * c
    if (a === 0 || discriminant <= 0) return false
    const t = (-b - Math.sqrt(discriminant)) / a
    return t >= 0 && t < 1 - 1e-5
}
