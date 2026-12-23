import type { BufferGeometry } from 'three'
import { metersToMercator } from '../geo/map-coordinates'
import { latitudeFromMercator } from './track-clipping'
import { chunkNear, createPickChunks, resetChunks } from './pick-chunks'
import type { PickChunk, ProjectBox } from './pick-chunks'

export type OutlinePoint = { longitude: number; latitude: number; heightKm: number }
export type OutlineHit = OutlinePoint & {
    direction: 'vertical' | 'horizontal'
    boundary?: 'min' | 'max'
    alongKm: number
    acrossKm: number
}
export type OutlineScreenPoint = { x: number; y: number; w: number; depth: number }
type Guide = { geometry: BufferGeometry; heightScale: number; direction: OutlineHit['direction'] }
type Vertex = { x: number; y: number; z: number; screen: OutlineScreenPoint }
type Segment = { a: Vertex; b: Vertex }

/** 描画と同じ線分を画面へ投影し、細い線の周囲も掴めるようにする。 */
export function createOutlinePicker(
    origin: [number, number],
    project: (point: OutlinePoint) => OutlineScreenPoint | undefined,
    projectBox: ProjectBox,
) {
    let shapeKey = '',
        key = ''
    let chunks: (PickChunk<Segment> & { guide: Guide })[] = []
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
        tolerance: number,
        guides: Guide[],
        viewKey: string,
        exaggeration: number,
    ) => {
        const nextShape = guides
            .map((g) => {
                const position = g.geometry.getAttribute('position')
                const version = 'version' in position ? position.version : position.data.version
                return `${g.geometry.id}/${version}/${g.heightScale}/${g.geometry.drawRange.count}`
            })
            .join(':')
        const nextKey = viewKey + nextShape
        if (shapeKey !== nextShape) {
            shapeKey = nextShape
            chunks = guides.flatMap((guide) => {
                const positions = guide.geometry.getAttribute('position')
                const count = Math.min(positions.count, guide.geometry.drawRange.count)
                return createPickChunks<Segment>(
                    positions,
                    0,
                    count,
                    origin,
                    guide.heightScale,
                ).map((chunk) => ({ ...chunk, guide }))
            })
        } else if (key !== nextKey) resetChunks(chunks)
        key = nextKey
        function segmentsIn({ geometry, heightScale }: Guide, start: number, end: number) {
            const positions = geometry.getAttribute('position')
            const vertex = (i: number): Vertex | undefined => {
                const x = positions.getX(i) + origin[0],
                    y = positions.getY(i) + origin[1],
                    z = positions.getZ(i) * heightScale
                const screen = project(geographic(x, y, z, exaggeration))
                return screen ? { x, y, z, screen } : undefined
            }
            const segments: Segment[] = []
            for (let i = start; i + 1 < end; i += 2) {
                const a = vertex(i),
                    b = vertex(i + 1)
                if (a && b) segments.push({ a, b })
            }
            return segments
        }
        let closest: (OutlinePoint & { direction: OutlineHit['direction'] }) | undefined
        let distance = tolerance * tolerance
        for (const chunk of chunks) {
            if (!chunkNear(chunk, x, y, tolerance, projectBox)) continue
            const { direction } = chunk.guide
            chunk.items ??= segmentsIn(chunk.guide, chunk.start, chunk.end)
            for (const { a, b } of chunk.items) {
                const p = a.screen,
                    q = b.screen
                if (
                    x < Math.min(p.x, q.x) - tolerance ||
                    x > Math.max(p.x, q.x) + tolerance ||
                    y < Math.min(p.y, q.y) - tolerance ||
                    y > Math.max(p.y, q.y) + tolerance
                )
                    continue
                const dx = q.x - p.x,
                    dy = q.y - p.y,
                    length = dx * dx + dy * dy
                const t = length
                    ? Math.max(0, Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / length))
                    : 0
                const d = (x - p.x - t * dx) ** 2 + (y - p.y - t * dy) ** 2
                if (d >= distance) continue
                distance = d
                // 画面上の補間係数を透視投影前の係数へ戻す。
                const f = t / q.w / ((1 - t) / p.w + t / q.w)
                closest = {
                    ...geographic(
                        a.x + (b.x - a.x) * f,
                        a.y + (b.y - a.y) * f,
                        a.z + (b.z - a.z) * f,
                        exaggeration,
                    ),
                    direction,
                }
            }
        }
        return closest
    }
}
