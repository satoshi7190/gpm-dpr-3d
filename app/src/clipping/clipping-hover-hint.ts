import type { Map } from 'maplibre-gl'
import type { OutlineHit } from './clipping-outline'

/** 操作中の面の説明を、地図上部に表示する。 */
export function createClippingHoverHint(map: Map) {
    const root = document.createElement('div')
    root.className =
        'invisible opacity-0 [transition:opacity_180ms_ease-in-out,visibility_0s_linear_180ms] data-[visible=true]:visible data-[visible=true]:opacity-100 data-[visible=true]:delay-0 motion-reduce:transition-none pointer-events-none absolute inset-x-0 top-0 pt-[max(28px,env(safe-area-inset-top))] pb-20 max-sm:pt-[calc(max(8px,env(safe-area-inset-top))_+_68px)] max-sm:pb-14'
    // スマホ版では上に事例のカードがあるので、その下に文字を出す
    root.setAttribute('role', 'status')
    root.setAttribute('aria-atomic', 'true')
    const description = document.createElement('div')
    description.className =
        'mr-[84px] ml-[374px] text-center text-[13px] leading-relaxed tracking-wide text-slate-100 [text-shadow:0_1px_6px_#0009] max-sm:mr-[64px] max-sm:ml-2.5 max-sm:text-xs'
    root.append(description)
    // 地図のコンテナは独立した重なり順の文脈を作るので、その中からは、外にある上下の暗いグラデーションより上に出られない。
    // グラデーションの直後に置き、文字が暗く沈まないようにする。
    // 重なり順は指定せず並び順に任せ、後ろにある操作パネルの下に描く。
    const shade = document.querySelector('#edge-shade')
    if (shade) shade.after(root)
    else map.getContainer().append(root)
    let direction: OutlineHit['direction'] | undefined

    return {
        update(hit?: OutlineHit) {
            if (hit && hit.direction !== direction) {
                direction = hit.direction
                const height = direction === 'horizontal'
                root.style.backgroundImage = `linear-gradient(to bottom, ${height ? '#4a4212d9' : '#163b4bd9'}, transparent)`
                description.textContent = height
                    ? 'ドラッグで表示する高さを調整'
                    : 'ドラッグで表示する幅を調整'
            }
            // 消える途中も文面を残し、素早く戻ったときは現在の濃さから表示する。
            root.dataset.visible = String(Boolean(hit))
        },
        dispose() {
            root.remove()
        },
    }
}
