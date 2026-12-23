type Point = [number, number, number]

/** 日付変更線で線分を分け、左右の地図の端に置く。 */
export function emitMercatorLine(a: Point, b: Point, emit: (point: Point) => void) {
    const x = a[0] - Math.floor(a[0])
    const dx = b[0] - a[0] - Math.round(b[0] - a[0])
    const end = x + dx
    const start: Point = [x, a[1], a[2]]
    if (end >= 0 && end <= 1) {
        emit(start)
        emit([end, b[1], b[2]])
        return
    }
    const edge = end < 0 ? 0 : 1
    const t = (edge - x) / dx
    const y = a[1] + (b[1] - a[1]) * t
    const z = a[2] + (b[2] - a[2]) * t
    emit(start)
    emit([edge, y, z])
    emit([1 - edge, y, z])
    emit([end + (end < 0 ? 1 : -1), b[1], b[2]])
}
