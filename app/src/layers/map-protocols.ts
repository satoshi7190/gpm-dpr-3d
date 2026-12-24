import { addProtocol, removeProtocol } from 'maplibre-gl'
import { FetchSource, PMTiles, Protocol } from 'pmtiles'
import { isNetworkError, retry } from '../data/retry'

/** 接続の失敗と、サーバーの一時的なエラーのときに読み直す、PMTilesの配信元 */
class RetryingSource extends FetchSource {
    override getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string) {
        return retry(
            () => super.getBytes(offset, length, signal, etag),
            (error) =>
                isNetworkError(error) ||
                (error instanceof Error && /^Bad response code: (429|5\d\d)$/.test(error.message)),
            signal,
        )
    }
}

/**
 * 地名・降水・赤外雲画像で同じPMTilesプロトコルとキャッシュを使う。
 * MapLibreは失敗したタイルを読み直さず、PMTilesはファイルの先頭を読めなかったことを覚え続ける。
 * 1回の通信の失敗で層が丸ごと消えないよう、ここで読み直す
 */
export function registerMapProtocols() {
    const protocol = new Protocol()
    addProtocol('pmtiles', async (request, controller) => {
        const archive = request.url
            .slice('pmtiles://'.length)
            .replace(request.type === 'json' ? /$^/ : /\/\d+\/\d+\/\d+$/, '')
        if (!protocol.get(archive)) protocol.add(new PMTiles(new RetryingSource(archive)))
        try {
            return await protocol.tile(request, controller)
        } catch (error) {
            // 覚えている失敗を捨て、次に必要になったときに始めから読めるようにする
            if (!controller.signal.aborted) protocol.tiles.delete(archive)
            throw error
        }
    })
    return () => removeProtocol('pmtiles')
}
