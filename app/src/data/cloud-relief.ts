import { FetchStore, open } from 'zarrita'
import type { Readable } from 'zarrita'

/** 全球の雲頂の高さの1段階。merg_to_cloud_relief.py が書き出す */
export interface CloudReliefLevel {
    name: string
    width: number
    height: number
    rows: number
    columns: number
    /** 最初の格子の中心の経度・緯度（度） */
    origin: [number, number]
    /** 格子の間隔。経度・緯度（度） */
    step: [number, number]
    /** 雲のあるタイルの番号。行×列数＋列 */
    occupied: number[]
}

export interface CloudReliefManifest {
    version: 2
    encoding: 'uint8-height'
    /** 1バイトの値1あたりの高さ（m） */
    heightStep: number
    /** 1タイルの格子数。配列には東隣・北隣と重なる1列・1行を足した tileSize+1 で入っている */
    tileSize: number
    /** 粗い順 */
    levels: CloudReliefLevel[]
    time: string
}

export interface CloudReliefStore {
    manifest: CloudReliefManifest
    /** 1タイルの雲頂の高さ。西から東が先で、行は南から北の順。0は雲なし */
    readTile(level: number, row: number, column: number, signal: AbortSignal): Promise<Uint8Array>
}

export async function openCloudRelief(path: string, signal: AbortSignal): Promise<CloudReliefStore> {
    const source = new FetchStore(new URL(path, document.baseURI))
    const store: Readable = {
        async get(key, options) {
            options?.signal?.throwIfAborted()
            const bytes = await source.get(key, options)
            if (!bytes) throw new Error(`雲頂の高さのファイルが見つかりません: ${key}`)
            return bytes
        },
    }
    const group = await open.v3(store, { kind: 'group', signal })
    const manifest = group.attrs.cloudRelief as unknown as CloudReliefManifest | undefined
    if (
        !manifest ||
        manifest.version !== 2 ||
        manifest.encoding !== 'uint8-height' ||
        !Array.isArray(manifest.levels) ||
        !manifest.levels.length
    )
        throw new Error('対応していない雲頂の高さの形式です')
    const size = manifest.tileSize + 1
    const arrays = await Promise.all(
        manifest.levels.map(async (level) => {
            const array = await open.v3(group.resolve(level.name), { kind: 'array', signal })
            const shape = [level.rows, level.columns, size, size]
            if (
                !array.is('uint8') ||
                array.shape.length !== 4 ||
                array.shape.some((n, i) => n !== shape[i]) ||
                array.chunks.some((n, i) => n !== (i < 2 ? 1 : size))
            )
                throw new Error('雲頂の高さの配列の形状がメタデータと一致しません')
            return array
        }),
    )
    return {
        manifest,
        async readTile(level, row, column, tileSignal) {
            const chunk = await arrays[level]!.getChunk([row, column, 0, 0], { signal: tileSignal })
            return chunk.data as Uint8Array
        },
    }
}
