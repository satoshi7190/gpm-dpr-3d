import type { Map } from 'maplibre-gl'

/** レイヤーメニューのチェックで、地名ラベルと、境界線・海岸線の表示を切り替える。 */
export function bindBaseMapToggles(map: Map, signal: AbortSignal) {
    // チェックボックスと、それで切り替えるレイヤーIDの先頭の文字列
    const toggles = [
        { id: '#labels-visible', prefixes: ['label-'] },
        { id: '#lines-visible', prefixes: ['boundary-', 'coastline-'] },
    ]
    for (const { id, prefixes } of toggles) {
        const input = document.querySelector<HTMLInputElement>(id)
        if (!input) continue
        const apply = () => {
            const visibility = input.checked ? 'visible' : 'none'
            for (const layer of map.getStyle().layers)
                if (prefixes.some((prefix) => layer.id.startsWith(prefix)))
                    map.setLayoutProperty(layer.id, 'visibility', visibility)
        }
        // チェックは地図の読み込み後に有効にするので、変更時はそのまま反映できる。
        // isStyleLoaded はタイルの読み込み中も false を返すので、ここでは使わない。
        input.addEventListener('change', apply, { signal })
        const ready = () => {
            apply()
            input.disabled = false
        }
        if (map.loaded()) ready()
        else map.once('load', ready)
        signal.addEventListener('abort', () => map.off('load', ready), { once: true })
    }
}
