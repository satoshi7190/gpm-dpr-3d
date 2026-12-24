/// <reference lib="webworker" />
/**
 * DPRのZarrを開き、地域ごとのチャンクを展開するWorker。
 * 画面と同じスレッドで展開すると描画が止まるので、ここで展開して値だけを返す。
 * 開き方と検査は openOrbitStore をそのまま使う。
 */
import { FetchStore, registry } from 'zarrita'
import { openOrbitStore, textureValueScale } from './orbit-data'
import { packVolume } from './volume-data'
import type { DetailLevel, OrbitData } from './orbit-data'

export type OrbitWorkerRequest =
    | { type: 'open'; id: number; url: string }
    | { type: 'read'; id: number; store: number; tileIndex: number; level: DetailLevel }
    | { type: 'abort'; id: number }

export type OrbitWorkerResponse =
    | { id: number; ok: true; manifest: OrbitData['manifest'] }
    | {
          id: number
          ok: true
          values: Float32Array
          solid?: Float32Array
          convective?: Float32Array
          packed?: Uint16Array
      }
    | { id: number; ok: false; name: string; message: string }

const scope = self as unknown as DedicatedWorkerGlobalScope
// 開いたZarrは、open の要求の番号で覚える。目録だけなので、閉じずに持っておく
const stores = new Map<number, OrbitData>()
const controllers = new Map<number, AbortController>()

// 展開に使うBloscは、最初のチャンクが届くのを待たずに読み始めておく。
// 失敗しても、展開するときに zarrita が読み直してエラーを返すので、ここでは無視する
void Promise.resolve(registry.get('blosc')?.()).catch(() => {})

/** メインスレッドへ転送できるよう、配列が占める範囲だけの ArrayBuffer にそろえる */
function own(array: Float32Array) {
    return array.byteOffset === 0 && array.byteLength === array.buffer.byteLength
        ? array
        : array.slice()
}

async function handle(request: Exclude<OrbitWorkerRequest, { type: 'abort' }>) {
    const controller = new AbortController()
    controllers.set(request.id, controller)
    try {
        if (request.type === 'open') {
            const store = await openOrbitStore(new FetchStore(request.url), controller.signal)
            stores.set(request.id, store)
            scope.postMessage({ id: request.id, ok: true, manifest: store.manifest })
            return
        }
        const store = stores.get(request.store)
        const tile = store?.manifest.tiles[request.tileIndex]
        if (!store || !tile) throw new Error('開いていないZarr、または存在しない地域です')
        const chunk = await store.readTile(tile, request.level, controller.signal)
        const values = own(chunk)
        const solid = chunk.solid ? own(chunk.solid) : undefined
        const convective = chunk.convective ? own(chunk.convective) : undefined
        // テクスチャに詰める計算もここで済ませ、画面が止まらないようにする。雨の無い地域は立体を描かないので詰めない
        const packed =
            tile.levels[request.level].rainCells > 0
                ? packVolume({
                      values,
                      solid,
                      convective,
                      bounds: tile.bounds,
                      dimensions: store.manifest.levels[request.level].dimensions,
                      valueScale: textureValueScale(store.manifest),
                  }).data
                : undefined
        // 同じ ArrayBuffer を2回渡すとエラーになるので、重ならないものだけを並べる
        const transfer = [
            ...new Set(
                [values, solid, convective, packed].flatMap((array) =>
                    array ? [array.buffer as ArrayBuffer] : [],
                ),
            ),
        ]
        scope.postMessage({ id: request.id, ok: true, values, solid, convective, packed }, transfer)
    } catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error))
        scope.postMessage({
            id: request.id,
            ok: false,
            name: failure.name,
            message: failure.message,
        })
    } finally {
        controllers.delete(request.id)
    }
}

scope.addEventListener('message', (event: MessageEvent<OrbitWorkerRequest>) => {
    const request = event.data
    if (request.type === 'abort') controllers.get(request.id)?.abort()
    else void handle(request)
})
