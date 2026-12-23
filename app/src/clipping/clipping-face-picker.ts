import type { BufferGeometry } from 'three'
import type { OutlinePoint, OutlineScreenPoint } from './clipping-outline'
import { latitudeFromMercator } from './track-clipping'
import { metersToMercator } from '../geo/map-coordinates'
import { chunkNear, createPickChunks, resetChunks } from './pick-chunks'
import type { PickChunk, ProjectBox } from './pick-chunks'

type Vertex = { x: number; y: number; z: number; screen: OutlineScreenPoint }
type Triangle = [Vertex, Vertex, Vertex]

/** 描画する断面の三角形のうち、触れた位置の近くだけを投影し、重なった面では手前を選ぶ。 */
export function createClippingFacePicker(
    origin: [number, number],
    project: (p: OutlinePoint) => OutlineScreenPoint | undefined,
    projectBox: ProjectBox,
) {
    let shapeKey = '',
        key = ''
    let chunks: (PickChunk<Triangle> & { boundary: 'min' | 'max' })[] = []
    const geographic = (x: number, y: number, z: number, exaggeration: number): OutlinePoint => {
        const latitude = latitudeFromMercator(y)
        return {
            longitude: x * 360 - 180,
            latitude,
            heightKm: z / metersToMercator(latitude) / exaggeration / 1000,
        }
    }
    return (
        x: number,
        y: number,
        geometry: BufferGeometry,
        viewKey: string,
        exaggeration: number,
        heightScale = 1,
    ) => {
        const positions = geometry.getAttribute('position')
        if (!positions) return undefined
        const version = 'version' in positions ? positions.version : positions.data.version
        const nextShape = `${geometry.id}/${version}/${geometry.drawRange.count}/${heightScale}`
        const nextKey = `${viewKey}/${nextShape}`
        if (shapeKey !== nextShape) {
            shapeKey = nextShape
            chunks = geometry.groups.flatMap((group) =>
                createPickChunks<Triangle>(
                    positions,
                    group.start,
                    group.start + group.count,
                    origin,
                    heightScale,
                ).map((chunk) => ({
                    ...chunk,
                    boundary: group.materialIndex === 0 ? ('min' as const) : ('max' as const),
                })),
            )
        } else if (key !== nextKey) resetChunks(chunks)
        key = nextKey
        const vertex = (i: number): Vertex | undefined => {
            const x = positions.getX(i) + origin[0],
                y = positions.getY(i) + origin[1],
                z = positions.getZ(i) * heightScale
            const screen = project(geographic(x, y, z, exaggeration))
            return screen ? { x, y, z, screen } : undefined
        }
        function trianglesIn(start: number, end: number) {
            const triangles: Triangle[] = []
            for (let i = start; i + 2 < end; i += 3) {
                const a = vertex(i),
                    b = vertex(i + 1),
                    c = vertex(i + 2)
                if (a && b && c) triangles.push([a, b, c])
            }
            return triangles
        }
        let hit: (OutlinePoint & { boundary: 'min' | 'max'; depth: number }) | undefined
        let depth = Infinity
        for (const chunk of chunks) {
            if (!chunkNear(chunk, x, y, 0, projectBox)) continue
            const { boundary } = chunk
            chunk.items ??= trianglesIn(chunk.start, chunk.end)
            for (const vertices of chunk.items) {
                const a = vertices[0].screen,
                    b = vertices[1].screen,
                    c = vertices[2].screen
                if (
                    x < Math.min(a.x, b.x, c.x) ||
                    x > Math.max(a.x, b.x, c.x) ||
                    y < Math.min(a.y, b.y, c.y) ||
                    y > Math.max(a.y, b.y, c.y)
                )
                    continue
                const determinant = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y)
                if (Math.abs(determinant) < 0.001) continue
                const u = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / determinant
                const v = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / determinant
                const w = 1 - u - v
                if (Math.min(u, v, w) < -1e-6) continue
                const d = u * a.depth + v * b.depth + w * c.depth
                if (d >= depth) continue
                depth = d
                const weights = [u / a.w, v / b.w, w / c.w]
                const total = weights.reduce((sum, n) => sum + n, 0)
                const coordinates = [0, 0, 0]
                vertices.forEach((p, i) => {
                    const f = weights[i]! / total
                    coordinates[0]! += p.x * f
                    coordinates[1]! += p.y * f
                    coordinates[2]! += p.z * f
                })
                hit = {
                    ...geographic(coordinates[0]!, coordinates[1]!, coordinates[2]!, exaggeration),
                    boundary,
                    depth,
                }
            }
        }
        return hit
    }
}
