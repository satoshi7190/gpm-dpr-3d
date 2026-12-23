import { BufferGeometry, Float32BufferAttribute } from 'three'
import { metersToMercator } from '../geo/map-coordinates'
import type { createTrackProjection, TrackLimits } from './track-clipping'
import type { SwathRow } from '../geo/swath-geometry'
import { createHeightGuide } from './height-guide'

type Edge = ReturnType<ReturnType<typeof createTrackProjection>['outline']>

/**
 * 観測帯の左右の端を結ぶだけの上面。高度1mで作り、高度変更時はZ倍率だけを更新する。
 * 直線で結ぶ分だけ中央が約1.2km沈むが、上面の色付けと当たり判定には影響しない。
 * 軌道に沿う距離も端の計算で決まっているので、頂点を軌道へ投影し直さない
 */
function createRoofFace(left: Edge, right: Edge, alongSamples: number[], origin: [number, number]) {
    const positions: number[] = [],
        along: number[] = []
    const geometry = new BufferGeometry()
    let groupStart = 0,
        previousX = left[0]!.x
    for (let i = 1; i < left.length; i++) {
        const base = left[i - 1]!.x
        // 日付変更線をまたいだところで組を分け、当たり判定の範囲が地球を一周しないようにする
        if (Math.abs(base - previousX) > 0.5) {
            const start = positions.length / 3
            geometry.addGroup(groupStart, start - groupStart, 0)
            groupStart = start
        }
        previousX = base
        for (const [edge, row] of [
            [left, i - 1],
            [right, i - 1],
            [left, i],
            [right, i - 1],
            [right, i],
            [left, i],
        ] as const) {
            const p = edge[row]!
            positions.push(
                // 日付変更線は短い側へつなぐ
                p.x - Math.round(p.x - base) - origin[0],
                p.y - origin[1],
                metersToMercator(p.latitude),
            )
            along.push(alongSamples[row]!)
        }
    }
    geometry.addGroup(groupStart, positions.length / 3 - groupStart, 0)
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
    geometry.setAttribute('scanAlongKm', new Float32BufferAttribute(along, 1))
    return geometry
}

/** 高度の操作面は観測幅に固定し、左右の切断面と交差させる。 */
export function createClippingRoof(
    track: ReturnType<typeof createTrackProjection>,
    origin: [number, number],
    limits: TrackLimits,
) {
    const left = track.outline(limits.minKm),
        right = track.outline(limits.maxKm)
    const rows = left.map((p, i): SwathRow => [
        p.longitude,
        p.latitude,
        right[i]!.longitude,
        right[i]!.latitude,
    ])
    return {
        face: createRoofFace(left, right, track.outlineSamples, origin),
        outline: createHeightGuide([rows], origin),
    }
}
