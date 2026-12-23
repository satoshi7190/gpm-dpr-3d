import { BufferGeometry, Float32BufferAttribute } from 'three'
import { mercatorX, mercatorY, metersToMercator } from '../geo/map-coordinates'
import { createSwathGeometry } from '../geo/swath-geometry'
import type { SwathRow } from '../geo/swath-geometry'

/** 観測帯の上面を高度1mで作り、高度変更時はZ倍率だけを更新する。 */
export function createHeightFace(swaths: SwathRow[][], origin: [number, number]) {
    const footprint = createSwathGeometry(swaths)
    const positions: number[] = []
    // 東西に分けて切り出し、日付変更線の両側を欠かさず残す。
    for (const [west, east] of [
        [-180, 0],
        [0, 180],
    ] as const) {
        const vertices = footprint({
            west,
            east,
            south: -85,
            north: 85,
            minHeight: 0,
            maxHeight: 1,
        })
        for (const [lon, lat] of vertices)
            positions.push(
                mercatorX(lon) - origin[0],
                mercatorY(lat) - origin[1],
                metersToMercator(lat),
            )
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
    geometry.addGroup(0, positions.length / 3, 0)
    return geometry
}
