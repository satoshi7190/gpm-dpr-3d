import type { Map } from 'maplibre-gl'

/** 雲・全球降水の層を、事例の切り替えで入れ替えるときに重ねて切り替える時間 */
export const LAYER_FADE_MS = 700

type OpacityProperty = 'raster-opacity' | 'color-relief-opacity'

// フェードアウト中の層を取り除く予定。同じ名前の層を作り直すときに取り消す
const pendingRemovals = new globalThis.Map<string, ReturnType<typeof setTimeout>>()

function fadeDuration() {
    return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : LAYER_FADE_MS
}

/**
 * 不透明度0で追加した層を、目標の不透明度までフェードさせる。
 * MapLibre の不透明度の遷移を使うので、タイルの読み込み中も続けて描かれる。
 * フェードが終わったら、遷移の時間を settledTransition に戻す。
 */
export function fadeInLayer(
    map: Map,
    id: string,
    property: OpacityProperty,
    opacity: number,
    settledTransition?: number,
) {
    const duration = fadeDuration()
    map.setPaintProperty(id, `${property}-transition`, { duration, delay: 0 })
    map.setPaintProperty(id, property, opacity)
    if (settledTransition === undefined) return
    setTimeout(() => {
        try {
            if (map.getLayer(id))
                map.setPaintProperty(id, `${property}-transition`, {
                    duration: settledTransition,
                    delay: 0,
                })
        } catch {
            // 地図を片付けたあとなら何もしない
        }
    }, duration)
}

/**
 * 層をフェードアウトさせてから、層と配信元を取り除く。
 * 見えていない層や、動きを減らす設定のときは、すぐに取り除く。
 */
export function fadeOutAndRemove(
    map: Map,
    id: string,
    property: OpacityProperty,
    visible: boolean,
) {
    const remove = () => {
        pendingRemovals.delete(id)
        try {
            if (map.getLayer(id)) map.removeLayer(id)
            if (map.getSource(id)) map.removeSource(id)
        } catch {
            // 地図を片付けたあとなら何もしない
        }
    }
    const duration = fadeDuration()
    if (!visible || duration === 0 || !map.getLayer(id)) {
        remove()
        return
    }
    map.setPaintProperty(id, `${property}-transition`, { duration, delay: 0 })
    map.setPaintProperty(id, property, 0)
    pendingRemovals.set(id, setTimeout(remove, duration + 50))
}

/** 前の事例の層がまだフェードアウト中で、同じ名前の層を作るときは、先に取り除く */
export function removeIfFading(map: Map, id: string) {
    clearTimeout(pendingRemovals.get(id))
    pendingRemovals.delete(id)
    if (map.getLayer(id)) map.removeLayer(id)
    if (map.getSource(id)) map.removeSource(id)
}
