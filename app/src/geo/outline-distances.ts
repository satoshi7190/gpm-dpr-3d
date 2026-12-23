import { Float32BufferAttribute } from 'three'
import type { BufferGeometry } from 'three'

/** 輪郭が変わったときだけ線に沿う距離を更新する。日付変更線でも位相をつなぐ。 */
export function updateOutlineDistances(geometry: BufferGeometry) {
    const position = geometry.getAttribute('position')
    let distance = geometry.getAttribute('lineDistance')
    if (!distance || distance.count !== position.count) {
        distance = new Float32BufferAttribute(new Float32Array(position.count), 1)
        geometry.setAttribute('lineDistance', distance)
    }
    const count = Math.min(position.count, geometry.drawRange.count)
    let accumulated = 0
    for (let i = 0; i + 1 < count; i += 2) {
        if (i > 0) {
            const dx = position.getX(i) - position.getX(i - 1)
            if (
                Math.abs(dx - Math.round(dx)) > 1e-6 ||
                Math.abs(position.getY(i) - position.getY(i - 1)) > 1e-6 ||
                Math.abs(position.getZ(i) - position.getZ(i - 1)) > 1e-6
            )
                accumulated = 0
        }
        distance.setX(i, accumulated)
        accumulated += Math.hypot(
            position.getX(i + 1) - position.getX(i),
            position.getY(i + 1) - position.getY(i),
            position.getZ(i + 1) - position.getZ(i),
        )
        distance.setX(i + 1, accumulated)
    }
    distance.needsUpdate = true
}
