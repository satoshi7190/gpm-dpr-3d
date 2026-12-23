import type { GridBounds } from '../clipping/volume-clipping'

export type SwathRow = [number, number, number, number]
type Point = [number, number]
type Quad = [Point, Point, Point, Point]
const near = (longitude: number, reference: number) =>
    longitude + 360 * Math.round((reference - longitude) / 360)
const mix = (a: Point, b: Point, t: number): Point => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
]

/** タイル端で面を切る。輪郭は格子ではなく観測列の端に従う。 */
function clip(points: Point[], axis: 0 | 1, edge: number, direction: number) {
    const result: Point[] = []
    for (let i = 0; i < points.length; i++) {
        const a = points[i]!,
            b = points[(i + 1) % points.length]!
        const insideA = (a[axis] - edge) * direction >= 0,
            insideB = (b[axis] - edge) * direction >= 0
        if (insideA) result.push(a)
        if (insideA !== insideB) result.push(mix(a, b, (edge - a[axis]) / (b[axis] - a[axis])))
    }
    return result
}

/** 経度を短い側へ展開しておき、日付変更線でも細い観測帯のまま扱う。 */
export function createSwathGeometry(swaths: SwathRow[][]) {
    const quads: Quad[] = []
    for (const rows of swaths)
        for (let i = 1; i < rows.length; i++) {
            const a = rows[i - 1]!,
                b = rows[i]!
            const left: Point = [a[0], a[1]],
                right: Point = [near(a[2], a[0]), a[3]]
            quads.push([left, right, [near(b[2], right[0]), b[3]], [near(b[0], left[0]), b[1]]])
        }
    return (bounds: GridBounds) => {
        const vertices: Point[] = []
        const center = (bounds.west + bounds.east) / 2
        for (const source of quads) {
            const shift = near(source[0][0], center) - source[0][0]
            const q = source.map(([x, y]): Point => [x + shift, y]) as Quad
            const xs = q.map((p) => p[0]),
                ys = q.map((p) => p[1])
            if (
                Math.max(...xs) <= bounds.west ||
                Math.min(...xs) >= bounds.east ||
                Math.max(...ys) <= bounds.south ||
                Math.min(...ys) >= bounds.north
            )
                continue
            // 両方向とも0.25度以下の面にし、球面投影による弦の浮き沈みを抑える。
            const steps = (a: Point, b: Point, c: Point, d: Point) =>
                Math.max(
                    1,
                    Math.ceil(
                        Math.max(
                            Math.abs(a[0] - b[0]),
                            Math.abs(a[1] - b[1]),
                            Math.abs(c[0] - d[0]),
                            Math.abs(c[1] - d[1]),
                        ) / 0.25,
                    ),
                )
            const across = steps(q[0], q[1], q[3], q[2]),
                along = steps(q[0], q[3], q[1], q[2])
            const at = (u: number, v: number) => mix(mix(q[0], q[1], u), mix(q[3], q[2], u), v)
            for (let y = 0; y < along; y++)
                for (let x = 0; x < across; x++) {
                    let polygon = [
                        at(x / across, y / along),
                        at((x + 1) / across, y / along),
                        at((x + 1) / across, (y + 1) / along),
                        at(x / across, (y + 1) / along),
                    ]
                    polygon = clip(polygon, 0, bounds.west, 1)
                    polygon = clip(polygon, 0, bounds.east, -1)
                    polygon = clip(polygon, 1, bounds.south, 1)
                    polygon = clip(polygon, 1, bounds.north, -1)
                    for (let j = 1; j + 1 < polygon.length; j++)
                        vertices.push(polygon[0]!, polygon[j]!, polygon[j + 1]!)
                }
        }
        return vertices
    }
}
