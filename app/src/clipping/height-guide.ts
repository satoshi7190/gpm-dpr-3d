import { BufferGeometry, Color, Float32BufferAttribute } from 'three'
import { mercatorX, mercatorY, metersToMercator } from '../geo/map-coordinates'
import type { SwathRow } from '../geo/swath-geometry'
import { updateOutlineDistances } from '../geo/outline-distances'
import { emitMercatorLine } from '../geo/mercator-line'

/** 観測範囲の外周を高度1mで保持し、表示時のZ倍率で切断高度に合わせる。 */
export function createHeightGuide(swaths: SwathRow[][], origin: [number, number]) {
    const positions: number[] = []
    const colors: number[] = []
    const color = new Color('#ffe94d')
    function emit([x, y, z]: [number, number, number]) {
        positions.push(x - origin[0], y - origin[1], z)
        colors.push(color.r, color.g, color.b)
    }
    function edge(ax: number, ay: number, bx: number, by: number) {
        // 日付変更線は短い側につなぎ、球面に沿うよう0.25度以下で分割する。
        bx += 360 * Math.round((ax - bx) / 360)
        const steps = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) / 0.25))
        const at = (i: number): [number, number, number] => {
            const latitude = ay + ((by - ay) * i) / steps
            return [
                mercatorX(ax + ((bx - ax) * i) / steps),
                mercatorY(latitude),
                metersToMercator(latitude),
            ]
        }
        for (let i = 0; i < steps; i++) {
            emitMercatorLine(at(i), at(i + 1), emit)
        }
    }
    for (const rows of swaths) {
        if (rows.length < 2) continue
        for (const side of [0, 2] as const)
            for (let i = 1; i < rows.length; i++) {
                const a = rows[i - 1]!,
                    b = rows[i]!
                edge(a[side]!, a[side + 1]!, b[side]!, b[side + 1]!)
            }
        for (const row of [rows[0]!, rows.at(-1)!]) edge(row[0], row[1], row[2], row[3])
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
    // 上面の辺は側面の上端と重なるので、模様を半周期ずらして側面の破線と交互に並べる。
    geometry.setAttribute(
        'outlineShift',
        new Float32BufferAttribute(new Float32Array(positions.length / 3).fill(0.5), 1),
    )
    // 上面の線は降水に隠れないので、隠す対象にしない。
    geometry.setAttribute(
        'outlineSide',
        new Float32BufferAttribute(new Float32Array(positions.length / 3), 1),
    )
    updateOutlineDistances(geometry)
    return geometry
}
