import { FetchStore, open } from 'zarrita'
import type { Readable } from 'zarrita'
import type { GridManifest } from './volume-types'
import type { DprVariable } from '../config/dpr-variable'
import { isCategoryVariable } from '../config/dpr-variable'
import type { OrbitWorkerRequest, OrbitWorkerResponse } from './orbit-worker'
import { defaultObservationScene, sceneStorePath } from '../config/observation-scenes'
import type { ObservationScene } from '../config/observation-scenes'

export type DetailLevel = 'overview' | 'detail'
export interface OrbitTile {
    id: string
    index: number
    bounds: GridManifest['bounds']
    levels: Record<
        DetailLevel,
        {
            observedCells: number
            rainCells: number
            max: number
            interpolatedCells?: number
        }
    >
}
export interface OrbitManifest {
    version: number
    source: string
    variable: string
    units: string
    valueEncoding?: 'identity' | 'linear-reflectivity'
    component?: string
    /** 読み込んだあとに付ける表示の種類。雨と雪の表示のとき 'phase'、降水タイプのとき 'precipType' */
    display?: 'phase' | 'precipType'
    componentIndex?: number
    dtype: string
    encoding: string
    order: string
    noData: number
    scanCount: number
    observedRegions: number
    maxHeight: number
    levels: Record<DetailLevel, Pick<GridManifest, 'dimensions' | 'resolution'>>
    center: [number, number]
    time: GridManifest['time']
    max: number
    track: [number, number][]
    /** 連続する観測区間ごとの [左端経度, 左端緯度, 右端経度, 右端緯度]。 */
    swaths?: [number, number, number, number][][]
    trackTiming?: { origin: string; seconds: number[]; focusSeconds: number; duration: number }
    interpolation?: { method: string; maxDistanceKm: number; masks: Record<DetailLevel, string> }
    /** 降水のある観測点のうち雪の割合を入れた配列。古いデータには無い。 */
    solidFraction?: { source: string; arrays: Record<DetailLevel, string> }
    /** 降水のある観測点のうち対流性の割合を入れた配列。古いデータには無い。 */
    convectiveFraction?: { source: string; arrays: Record<DetailLevel, string> }
    tiles: OrbitTile[]
}

/** 1地域・1解像度の値。区分の割合があれば同じ並びで添える。0〜1、未定義は-1。
 * solid は雪の割合、convective は対流性の割合 */
export type TileValues = Float32Array & {
    solid?: Float32Array
    convective?: Float32Array
    /** Workerで先に詰めたテクスチャの中身。3Dの層に渡したら外す */
    packed?: Uint16Array
}

/** 線形の反射強度は半精度に入りきらないため、1000で割ってテクスチャに入れる */
export const textureValueScale = (manifest: OrbitManifest) =>
    manifest.valueEncoding === 'linear-reflectivity' ? 1000 : 1

/** Pythonで生成したZarr v3を開く。1チャンク = 1地域・1解像度。 */
export async function openOrbitStore(source: Readable, signal: AbortSignal) {
    // 配信するチャンクはすべて実在する。欠けたチャンクは無観測とみなさず、エラーにして再試行できるようにする。
    const store: Readable = {
        async get(key, options) {
            options?.signal?.throwIfAborted()
            const bytes = await source.get(key, options)
            if (!bytes) throw new Error(`Zarrファイルが見つかりません: ${key}`)
            return bytes
        },
    }
    const group = await open.v3(store, { kind: 'group', signal })
    const manifest = group.attrs.gpm as unknown as OrbitManifest
    if (
        !manifest ||
        manifest.version !== 3 ||
        manifest.dtype !== 'float32-le' ||
        manifest.order !== 'x-fastest' ||
        manifest.encoding !== 'blosc-zstd-bitshuffle' ||
        !Array.isArray(manifest.tiles)
    ) {
        throw new Error('対応していない全軌道データの形式です')
    }
    const levels = ['overview', 'detail'] as const
    const arrays = await Promise.all(
        levels.map(async (level) => {
            const dimensions = manifest.levels[level]?.dimensions
            if (
                !dimensions ||
                dimensions.length !== 3 ||
                dimensions.some((n) => !Number.isInteger(n) || n < 1 || n > 128)
            ) {
                throw new Error('格子の寸法が不正です')
            }
            const array = await open.v3(group.resolve(level), { kind: 'array', signal })
            const shape = [manifest.tiles.length, ...dimensions.toReversed()]
            const chunks = [1, ...dimensions.toReversed()]
            if (
                !array.is('float32') ||
                array.shape.length !== 4 ||
                array.chunks.length !== 4 ||
                array.shape.some((n, i) => n !== shape[i]) ||
                array.chunks.some((n, i) => n !== chunks[i]) ||
                array.fillValue !== manifest.noData
            ) {
                throw new Error('Zarr配列の型・形状が観測情報と一致しません')
            }
            return array
        }),
    )
    // 区分の割合は、値の配列と同じ型・形状のときだけ使う。無ければ区分を色分けしない。
    // 雪の割合と対流性の割合を両方読み、表示の切り替えで読み直さずに済むようにする
    const openFraction = async (fraction: 'solidFraction' | 'convectiveFraction') => {
        const fractionManifest = manifest[fraction]
        if (!fractionManifest) return undefined
        return Promise.all(
            levels.map(async (level, i) => {
                const array = await open.v3(group.resolve(fractionManifest.arrays[level]), {
                    kind: 'array',
                    signal,
                })
                const values = arrays[i]!
                if (
                    !array.is('float32') ||
                    array.shape.some((n, j) => n !== values.shape[j]) ||
                    array.chunks.some((n, j) => n !== values.chunks[j])
                )
                    throw new Error('区分の割合の配列が観測情報と一致しません')
                return array
            }),
        )
    }
    const [solidArrays, convectiveArrays] = await Promise.all([
        openFraction('solidFraction'),
        openFraction('convectiveFraction'),
    ])
    if (
        new Set(manifest.tiles.map((tile) => tile.id)).size !== manifest.tiles.length ||
        manifest.tiles.some((tile, i) => tile.index !== i)
    ) {
        throw new Error('Zarrの地域索引が不正です')
    }
    return {
        manifest,
        async readTile(
            tile: OrbitTile,
            level: DetailLevel,
            signal: AbortSignal,
        ): Promise<TileValues> {
            signal.throwIfAborted()
            const index = level === 'overview' ? 0 : 1
            const array = arrays[index]!
            // 雨のない地域は色分けしないので、区分の割合は読まない
            const hasRain = tile.levels[level].rainCells > 0
            const [chunk, solidChunk, convectiveChunk] = await Promise.all([
                array.getChunk([tile.index, 0, 0, 0], { signal }),
                hasRain
                    ? solidArrays?.[index]!.getChunk([tile.index, 0, 0, 0], { signal })
                    : undefined,
                hasRain
                    ? convectiveArrays?.[index]!.getChunk([tile.index, 0, 0, 0], { signal })
                    : undefined,
            ])
            signal.throwIfAborted()
            const [nx, ny, nz] = manifest.levels[level].dimensions
            const stride = [nx * ny * nz, nx * ny, nx, 1]
            if (
                chunk.data.length !== nx * ny * nz ||
                chunk.stride.some((n, i) => n !== stride[i])
            ) {
                throw new Error('Zarrチャンクのサイズ・配列順が一致しません')
            }
            if (chunk.data.some((value) => !Number.isFinite(value))) {
                throw new Error('降水データに不正な数値があります')
            }
            const values: TileValues = chunk.data
            if (solidChunk && solidChunk.data.length === chunk.data.length)
                values.solid = solidChunk.data
            if (convectiveChunk && convectiveChunk.data.length === chunk.data.length)
                values.convective = convectiveChunk.data
            return values
        },
    }
}

export type OrbitData = Awaited<ReturnType<typeof openOrbitStore>>

// Zarrの展開を任せるWorker。最初に使うときに1つだけ作り、すべての事例と変数で使い回す
let worker: Worker | undefined
let workerFailed = false
let nextRequest = 1
// Worker自体が止まったときの失敗の名前。これを受けたら画面と同じスレッドで開き直す
const WORKER_FAILED = 'OrbitWorkerFailed'
const waiting = new Map<number, (response: OrbitWorkerResponse) => void>()

function orbitWorker() {
    if (workerFailed || typeof Worker === 'undefined') return undefined
    if (worker) return worker
    try {
        worker = new Worker(new URL('./orbit-worker.ts', import.meta.url), { type: 'module' })
    } catch {
        workerFailed = true
        return undefined
    }
    worker.addEventListener('message', (event: MessageEvent<OrbitWorkerResponse>) => {
        const resolve = waiting.get(event.data.id)
        waiting.delete(event.data.id)
        resolve?.(event.data)
    })
    // Worker自体が動かないときは、待っている要求をすべて失敗にする
    // 以後はWorkerを使わず、画面と同じスレッドで展開する
    worker.addEventListener('error', () => {
        workerFailed = true
        worker?.terminate()
        worker = undefined
        for (const [id, resolve] of waiting)
            resolve({
                id,
                ok: false,
                name: WORKER_FAILED,
                message: 'データを展開するWorkerが止まりました',
            })
        waiting.clear()
    })
    return worker
}

type WorkerRequest = OrbitWorkerRequest extends infer R
    ? R extends { type: 'abort' }
        ? never
        : Omit<R, 'id'>
    : never

/** Workerに要求を送り、返事を待つ。signal で止めたら Worker 側の処理も止める */
function ask(target: Worker, request: WorkerRequest, signal: AbortSignal) {
    signal.throwIfAborted()
    const id = nextRequest++
    return new Promise<OrbitWorkerResponse & { ok: true }>((resolve, reject) => {
        const onAbort = () => {
            waiting.delete(id)
            target.postMessage({ type: 'abort', id } satisfies OrbitWorkerRequest)
            reject(signal.reason)
        }
        signal.addEventListener('abort', onAbort, { once: true })
        waiting.set(id, (response) => {
            signal.removeEventListener('abort', onAbort)
            if (response.ok) resolve(response)
            else reject(Object.assign(new Error(response.message), { name: response.name }))
        })
        target.postMessage({ ...request, id } as OrbitWorkerRequest)
    })
}

/** openOrbitStore と同じ使い方で、Zarrを開く処理と展開を Worker に任せる */
async function openOrbitStoreInWorker(target: Worker, url: string, signal: AbortSignal) {
    const opened = await ask(target, { type: 'open', url }, signal)
    if (!('manifest' in opened)) throw new Error('Zarrの目録を受け取れませんでした')
    const manifest = opened.manifest
    return {
        manifest,
        async readTile(
            tile: OrbitTile,
            level: DetailLevel,
            tileSignal: AbortSignal,
        ): Promise<TileValues> {
            const response = await ask(
                target,
                { type: 'read', store: opened.id, tileIndex: tile.index, level },
                tileSignal,
            )
            if (!('values' in response)) throw new Error('地域の値を受け取れませんでした')
            const values: TileValues = response.values
            if (response.solid) values.solid = response.solid
            if (response.convective) values.convective = response.convective
            if (response.packed) values.packed = response.packed
            return values
        },
    }
}

export async function loadOrbitData(
    signal: AbortSignal,
    variable: DprVariable = 'precipRate',
    scene: ObservationScene = defaultObservationScene,
) {
    const path = sceneStorePath(scene, variable)
    const url = new URL(path, document.baseURI).href
    const openHere = () => openOrbitStore(new FetchStore(url), signal)
    const target = orbitWorker()
    // Workerが使えない環境や、Workerが止まったときは、画面と同じスレッドで開いて展開する
    const store = target
        ? await openOrbitStoreInWorker(target, url, signal).catch((error: unknown) => {
              if (error instanceof Error && error.name === WORKER_FAILED) return openHere()
              throw error
          })
        : await openHere()
    // 区分の表示は、降水強度のデータに表示の種類だけ付けて使う
    return isCategoryVariable(variable)
        ? { ...store, manifest: { ...store.manifest, display: variable } }
        : store
}

export type OrbitLevelCandidate = {
    id: string
    pixels: number
    distance: number
    hasRain: boolean
}

/** 画面で大きく見える雨を優先して細かく読み、無降水の観測範囲は粗いデータで残す。 */
export function chooseLevels(candidates: OrbitLevelCandidate[]) {
    const ranked = candidates.toSorted(
        (a, b) =>
            Number(b.hasRain) - Number(a.hasRain) || b.pixels - a.pixels || a.distance - b.distance,
    )
    const detailed = new Set(
        ranked
            .filter((tile) => tile.hasRain && tile.pixels > 240)
            .slice(0, 12)
            .map((tile) => tile.id),
    )
    // この順に取得するので、遠くの粗いデータより目の前の細かいデータを先に読む。
    return new Map(
        ranked
            .toSorted((a, b) => Number(detailed.has(b.id)) - Number(detailed.has(a.id)))
            .map((tile) => [tile.id, detailed.has(tile.id) ? 'detail' : 'overview'] as const),
    )
}
