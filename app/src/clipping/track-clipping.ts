import { mercatorX, mercatorY, metersToMercator } from '../geo/map-coordinates.ts'
import type { GridBounds } from './volume-clipping'
import type { SwathRow } from '../geo/swath-geometry'

export type TrackLimits = { minKm: number; maxKm: number }

/** すべての観測端を含む距離範囲。降水の有無ではなく観測帯そのものに合わせる。 */
export function observationTrackLimits(
    track: ReturnType<typeof createTrackProjection>,
    swaths: SwathRow[][] = [],
): TrackLimits {
    let minKm = Infinity,
        maxKm = -Infinity
    for (const rows of swaths)
        for (const row of rows)
            for (const [lon, lat] of [
                [row[0], row[1]],
                [row[2], row[3]],
            ]) {
                const { acrossKm } = track.project(mercatorX(lon!), mercatorY(lat!))
                if (!Number.isFinite(acrossKm)) continue
                minKm = Math.min(minKm, acrossKm)
                maxKm = Math.max(maxKm, acrossKm)
            }
    // 観測帯のない旧データだけは従来の操作範囲を使う。
    return minKm < maxKm
        ? { minKm: Math.floor(minKm * 10) / 10, maxKm: Math.ceil(maxKm * 10) / 10 }
        : { minKm: -200, maxKm: 200 }
}

/** 衛星の進行方向から見て左が負、右が正。中心軌道からの距離はkm。 */
export interface TrackClipping {
    enabled: boolean
    minKm: number
    maxKm: number
    showPlanes: boolean
    /** 片側から切る場合に表示する切断境界。未指定なら両端。 */
    boundary?: 'min' | 'max'
}
export interface TrackField {
    values: Float32Array
    alongValues: Float32Array
    size: number
    min: number
    max: number
}
type Segment = {
    x: number
    y: number
    dx: number
    dy: number
    length2: number
    start: number
    end: number
}
export const latitudeFromMercator = (y: number) =>
    (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI
const longitudeFromMercator = (x: number) => ((((x * 360) % 360) + 360) % 360) - 180

/** 軌道の区間を、近いかどうかをまとめて調べる単位 */
const SEGMENT_GROUP = 16

/** 観測時刻は使わず、軌道の位置と進行方向から横方向の距離を求める。 */
export function createTrackProjection(track: [number, number][]) {
    if (
        track.length < 2 ||
        track.some(
            ([lon, lat]) =>
                !Number.isFinite(lon) ||
                !Number.isFinite(lat) ||
                Math.abs(lon) > 180 ||
                Math.abs(lat) >= 90,
        )
    )
        throw new Error('中心軌道の位置が不正です')
    const segments: Segment[] = []
    let lengthKm = 0
    for (let i = 1; i < track.length; i++) {
        const a = track[i - 1]!,
            b = track[i]!
        const x = mercatorX(a[0]),
            y = mercatorY(a[1])
        let dx = mercatorX(b[0]) - x
        dx -= Math.round(dx) // 日付変更線は短い側へつなぐ。
        const dy = mercatorY(b[1]) - y,
            length2 = dx * dx + dy * dy
        if (length2 === 0) continue
        const start = lengthKm
        lengthKm += Math.sqrt(length2) / metersToMercator((a[1] + b[1]) / 2) / 1000
        segments.push({ x, y, dx, dy, length2, start, end: lengthKm })
    }
    if (!segments.length) throw new Error('中心軌道に進行方向がありません')

    function projectTo(segment: Segment, x: number, y: number) {
        const offsetX = x - segment.x - Math.round(x - (segment.x + segment.dx / 2)),
            offsetY = y - segment.y
        const t = Math.max(
            0,
            Math.min(1, (offsetX * segment.dx + offsetY * segment.dy) / segment.length2),
        )
        const distance2 = (offsetX - t * segment.dx) ** 2 + (offsetY - t * segment.dy) ** 2
        return {
            t,
            distance2,
            across: (segment.dx * offsetY - segment.dy * offsetX) / Math.sqrt(segment.length2),
        }
    }
    // 続けて調べる点はたいてい近いので、直前に最も近かった区間までの距離を上限にして、
    // それより遠いことが確かなまとまりを丸ごと飛ばす。結果は全区間を調べたときと変わらない
    const groups: { x: number; y: number; radius: number; segments: Segment[] }[] = []
    for (let i = 0; i < segments.length; i += SEGMENT_GROUP) {
        const members = segments.slice(i, i + SEGMENT_GROUP)
        const middle = members[members.length >> 1]!
        const radius = Math.max(
            ...members.flatMap((s) => {
                const dx = s.x - middle.x - Math.round(s.x + s.dx / 2 - middle.x),
                    dy = s.y - middle.y
                return [Math.hypot(dx, dy), Math.hypot(dx + s.dx, dy + s.dy)]
            }),
        )
        groups.push({ x: middle.x, y: middle.y, radius, segments: members })
    }
    let nearest = segments[0]!
    function project(x: number, y: number, candidates?: Segment[]) {
        let best = nearest,
            bestDistance = Infinity
        const search = (members: Segment[]) => {
            for (const segment of members) {
                const offsetX = x - segment.x - Math.round(x - (segment.x + segment.dx / 2)),
                    offsetY = y - segment.y
                const t = Math.max(
                    0,
                    Math.min(1, (offsetX * segment.dx + offsetY * segment.dy) / segment.length2),
                )
                const distance2 = (offsetX - t * segment.dx) ** 2 + (offsetY - t * segment.dy) ** 2
                if (distance2 < bestDistance) {
                    bestDistance = distance2
                    best = segment
                }
            }
        }
        if (candidates) search(candidates)
        else {
            const limit = Math.sqrt(projectTo(nearest, x, y).distance2) + 1e-9
            for (const group of groups) {
                const dx = x - group.x - Math.round(x - group.x),
                    dy = y - group.y,
                    reach = limit + group.radius
                if (dx * dx + dy * dy <= reach * reach) search(group.segments)
            }
        }
        nearest = best
        const { t, across } = projectTo(best, x, y)
        return {
            alongKm: best.start + t * (best.end - best.start),
            acrossKm: across / metersToMercator(latitudeFromMercator(y)) / 1000,
        }
    }
    function at(alongKm: number) {
        const segment = segments.find((s) => alongKm <= s.end) ?? segments.at(-1)!
        const t = Math.max(
            0,
            Math.min(1, (alongKm - segment.start) / (segment.end - segment.start)),
        )
        const x = segment.x + t * segment.dx,
            y = segment.y + t * segment.dy,
            length = Math.sqrt(segment.length2)
        return {
            x,
            y,
            longitude: longitudeFromMercator(x),
            latitude: latitudeFromMercator(y),
            dx: segment.dx / length,
            dy: segment.dy / length,
        }
    }
    function offset(alongKm: number, acrossKm: number) {
        const p = at(alongKm)
        let x = p.x,
            y = p.y
        // 距離場と同じ緯度で距離に換算し、高緯度でガイドの位置がずれないようにする。
        for (let i = 0; i < 10; i++) {
            const distance = acrossKm * 1000 * metersToMercator(latitudeFromMercator(y))
            x = p.x - p.dy * distance
            y = p.y + p.dx * distance
        }
        return { x, y, longitude: longitudeFromMercator(x), latitude: latitudeFromMercator(y) }
    }
    const outlineSamples = [0, ...segments.flatMap((s) => [(s.start + s.end) / 2, s.end])]
    function outline(acrossKm: number) {
        return outlineSamples.map((s) => offset(s, acrossKm))
    }

    function field(bounds: GridBounds, size = 33): TrackField {
        const west = mercatorX(bounds.west),
            east = mercatorX(bounds.east),
            north = mercatorY(bounds.north),
            south = mercatorY(bounds.south)
        const x = (west + east) / 2,
            y = (north + south) / 2,
            radius = Math.hypot(east - west, south - north) / 2
        const distances = segments.map((s) => Math.sqrt(projectTo(s, x, y).distance2))
        const cutoff = Math.min(...distances) + 2 * radius
        const candidates = segments.filter((_s, i) => distances[i]! <= cutoff)
        const values = new Float32Array(size * size)
        const alongValues = new Float32Array(size * size)
        let min = Infinity,
            max = -Infinity
        for (let j = 0; j < size; j++)
            for (let i = 0; i < size; i++) {
                const p = project(
                    west + ((east - west) * i) / (size - 1),
                    north + ((south - north) * j) / (size - 1),
                    candidates,
                )
                const value = Math.fround(p.acrossKm)
                values[i + size * j] = value
                alongValues[i + size * j] = p.alongKm
                min = Math.min(min, value)
                max = Math.max(max, value)
            }
        return { values, alongValues, size, min, max }
    }
    return { at, offset, outline, outlineSamples, project, field, lengthKm }
}

type TrackExtent = { west: number; east: number; north: number; south: number }
const extentCache = new WeakMap<
    TrackField,
    { min: number; max: number; extent: TrackExtent | null }
>()

/** 双線形補間の値は四隅の最小から最大の間に収まるので、交差しうるセルは丸ごと残す。 */
export function trackClipExtent(field: TrackField, min: number, max: number) {
    const previous = extentCache.get(field)
    if (previous?.min === min && previous.max === max) return previous.extent
    const n = field.size - 1,
        epsilon = 0.001 // GPUの丸めで端を切らないよう1m余裕を持たせる。
    let west = n,
        east = 0,
        north = n,
        south = 0
    for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
            const i = x + y * field.size
            const a = field.values[i]!,
                b = field.values[i + 1]!,
                c = field.values[i + field.size]!,
                d = field.values[i + field.size + 1]!
            if (Math.max(a, b, c, d) < min - epsilon || Math.min(a, b, c, d) > max + epsilon)
                continue
            west = Math.min(west, x)
            east = Math.max(east, x + 1)
            north = Math.min(north, y)
            south = Math.max(south, y + 1)
        }
    const extent =
        west < east && north < south
            ? { west: west / n, east: east / n, north: north / n, south: south / n }
            : null
    extentCache.set(field, { min, max, extent })
    return extent
}
