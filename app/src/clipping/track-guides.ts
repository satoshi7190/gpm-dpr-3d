import { BufferGeometry, Color, Float32BufferAttribute } from 'three'
import type { createTrackProjection, TrackClipping, TrackLimits } from './track-clipping'
import { latitudeFromMercator } from './track-clipping'
import { metersToMercator } from '../geo/map-coordinates.ts'
import { updateOutlineDistances } from '../geo/outline-distances'
import { emitMercatorLine } from '../geo/mercator-line'

/** カメラ位置によらない座標で持ち、設定が変わった部分だけを作り直す。 */
export function createTrackGuides(
    track: ReturnType<typeof createTrackProjection>,
    origin: [number, number],
    limits: TrackLimits,
) {
    const geometry = new BufferGeometry()
    const distances = [limits.minKm, limits.maxKm]
    const boundaries = distances.map((distance) => track.outline(distance))
    const capacity = boundaries.reduce((sum, points) => sum + points.length * 8, 0)
    const positions = new Float32BufferAttribute(new Float32Array(capacity * 3), 3)
    const faceGeometry = new BufferGeometry()
    const facePositions = new Float32BufferAttribute(new Float32Array(capacity * 9), 3)
    faceGeometry.setAttribute('position', facePositions)
    const colors = new Float32BufferAttribute(new Float32Array(capacity * 3), 3)
    const palette = [new Color('#67e8f9'), new Color('#67e8f9')]
    geometry.setAttribute('position', positions)
    geometry.setAttribute('color', colors)
    geometry.setAttribute('outlineShift', new Float32BufferAttribute(new Float32Array(capacity), 1))
    // 降水の向こうに隠れうる線の面。0は隠れない線、1は左側の面、2は右側の面。
    const sides = new Float32BufferAttribute(new Float32Array(capacity), 1)
    geometry.setAttribute('outlineSide', sides)
    let previous = ''
    function update(clip: TrackClipping, low: number, high: number, exaggeration: number) {
        const key = `${clip.boundary}/${clip.minKm}/${clip.maxKm}/${low}/${high}/${exaggeration}`
        if (previous === key) return false
        previous = key
        let vertex = 0,
            faceVertex = 0
        faceGeometry.clearGroups()
        for (const [side, distance] of [clip.minKm, clip.maxKm].entries()) {
            if (clip.boundary && (clip.boundary === 'min' ? side !== 0 : side !== 1)) continue
            if (distances[side] !== distance) {
                boundaries[side] = track.outline(distance)
                distances[side] = distance
            }
            const boundary = boundaries[side]!,
                color = palette[clip.boundary ? 0 : side]!
            const at = (
                p: (typeof boundary)[number],
                altitude: number,
            ): [number, number, number] => [
                p.x,
                p.y,
                altitude * metersToMercator(p.latitude) * exaggeration,
            ]
            let hideable = 0
            const emit = ([x, y, z]: [number, number, number]) => {
                sides.setX(vertex, hideable)
                positions.setXYZ(vertex, x - origin[0], y - origin[1], z)
                colors.setXYZ(vertex++, color.r, color.g, color.b)
            }
            const faceStart = faceVertex
            for (let i = 1; i < boundary.length; i++) {
                const pairs: [number, number, number][] = []
                emitMercatorLine(at(boundary[i - 1]!, low), at(boundary[i]!, low), (p) =>
                    pairs.push(p),
                )
                for (let j = 0; j < pairs.length; j += 2) {
                    const a = pairs[j]!,
                        b = pairs[j + 1]!
                    const top = (p: [number, number, number]): [number, number, number] => [
                        p[0],
                        p[1],
                        high * metersToMercator(latitudeFromMercator(p[1])) * exaggeration,
                    ]
                    const c = top(a),
                        d = top(b)
                    for (const p of [a, b, c, b, d, c])
                        facePositions.setXYZ(faceVertex++, p[0] - origin[0], p[1] - origin[1], p[2])
                }
            }
            faceGeometry.addGroup(faceStart, faceVertex - faceStart, side)
            // 上端の線は上から見えるので隠さない。地面の線と縦の線だけを隠す対象にする。
            for (const altitude of [low, high]) {
                hideable = altitude === low ? side + 1 : 0
                for (let i = 1; i < boundary.length; i++) {
                    emitMercatorLine(
                        at(boundary[i - 1]!, altitude),
                        at(boundary[i]!, altitude),
                        emit,
                    )
                }
            }
            hideable = side + 1
            for (const p of [boundary[0]!, boundary.at(-1)!]) {
                emitMercatorLine(at(p, low), at(p, high), emit)
            }
        }
        faceGeometry.setDrawRange(0, faceVertex)
        facePositions.needsUpdate = true
        geometry.setDrawRange(0, vertex)
        positions.needsUpdate = colors.needsUpdate = sides.needsUpdate = true
        updateOutlineDistances(geometry)
        return true
    }
    return { geometry, faceGeometry, update }
}
