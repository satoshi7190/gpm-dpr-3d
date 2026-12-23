import type { BufferGeometry } from 'three'
import type { GridBounds } from './volume-clipping'
import { latitudeFromMercator } from './track-clipping'
import { metersToMercator } from '../geo/map-coordinates'

export type ScreenBox = { minX: number; maxX: number; minY: number; maxY: number }
/** 緯度・経度・高さの箱が画面上で占める範囲。カメラをまたぐなど、絞れないときは undefined */
export type ProjectBox = (bounds: GridBounds) => ScreenBox | undefined
export type PickChunk<T> = {
    start: number
    end: number
    bounds: GridBounds
    /** 今の視点での画面上の範囲。'all' は絞れないので必ず調べる */
    box?: ScreenBox | 'all'
    /** 今の視点で画面へ投影した図形。必要になるまで作らない */
    items?: T[]
}

// 1つのまとまりに入れる頂点の数。三角形（3点）でも線分（2点）でも割り切れる数にする
const CHUNK_VERTICES = 384

/** 頂点の並び順に小さなまとまりへ分け、それぞれを囲む箱を求める。形が変わったときだけ呼ぶ。 */
export function createPickChunks<T>(
    positions: ReturnType<BufferGeometry['getAttribute']>,
    start: number,
    end: number,
    origin: [number, number],
    heightScale: number,
): PickChunk<T>[] {
    const chunks: PickChunk<T>[] = []
    for (let from = start; from < end; from += CHUNK_VERTICES) {
        const to = Math.min(end, from + CHUNK_VERTICES)
        let x0 = Infinity,
            x1 = -Infinity,
            y0 = Infinity,
            y1 = -Infinity,
            z0 = Infinity,
            z1 = -Infinity
        for (let i = from; i < to; i++) {
            const x = positions.getX(i),
                y = positions.getY(i),
                z = positions.getZ(i) * heightScale
            if (x < x0) x0 = x
            if (x > x1) x1 = x
            if (y < y0) y0 = y
            if (y > y1) y1 = y
            if (z < z0) z0 = z
            if (z > z1) z1 = z
        }
        const north = latitudeFromMercator(y0 + origin[1]),
            south = latitudeFromMercator(y1 + origin[1])
        // 1mあたりの長さは赤道に近いほど小さいので、箱が必ず図形を囲むよう両端で割り分ける
        const widest = metersToMercator(Math.max(Math.abs(north), Math.abs(south)))
        const narrowest = metersToMercator(
            north > 0 && south < 0 ? 0 : Math.min(Math.abs(north), Math.abs(south)),
        )
        chunks.push({
            start: from,
            end: to,
            bounds: {
                west: (x0 + origin[0]) * 360 - 180,
                east: (x1 + origin[0]) * 360 - 180,
                south,
                north,
                minHeight: z0 / widest,
                maxHeight: z1 / narrowest,
            },
        })
    }
    return chunks
}

/** 触れた位置にかかりうるまとまりか。丸め誤差で取りこぼさないよう1px広く見る。 */
export function chunkNear<T>(
    chunk: PickChunk<T>,
    x: number,
    y: number,
    tolerance: number,
    projectBox: ProjectBox,
) {
    chunk.box ??= projectBox(chunk.bounds) ?? 'all'
    if (chunk.box === 'all') return true
    const margin = tolerance + 1
    return (
        x >= chunk.box.minX - margin &&
        x <= chunk.box.maxX + margin &&
        y >= chunk.box.minY - margin &&
        y <= chunk.box.maxY + margin
    )
}

/** 視点が変わったら、画面上の範囲と投影した図形を捨てる。箱は使い回す。 */
export function resetChunks<T>(chunks: PickChunk<T>[]) {
    for (const chunk of chunks) chunk.box = chunk.items = undefined
}
