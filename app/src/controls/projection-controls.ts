import type { Map } from 'maplibre-gl'
import type { SegmentedControl } from './segmented-control'

/** レイヤーメニューのタブで、地図の投影を球体とメルカトルで切り替える。 */
export function bindProjectionControls(map: Map, signal: AbortSignal) {
    const control = document.querySelector<SegmentedControl>('#map-projection')
    if (!control) return
    function ready() {
        control!.value =
            map.getProjection()?.type === 'mercator' ? 'mercator' : 'vertical-perspective'
        control!.disabled = false
    }
    control.addEventListener(
        'change',
        () => {
            const type = control.value === 'mercator' ? 'mercator' : 'vertical-perspective'
            // 演出やドラッグの慣性を止めてから投影を変える
            map.stop()
            map.setProjection({ type })
        },
        { signal },
    )
    if (map.loaded()) ready()
    else map.once('load', ready)
    signal.addEventListener('abort', () => map.off('load', ready), { once: true })
}
