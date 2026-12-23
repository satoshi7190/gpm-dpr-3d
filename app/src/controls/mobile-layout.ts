/**
 * 画面幅が640px未満のとき、PC版の操作部品を画面の下側と上端へ移す。
 *
 * 部品そのものを移すので、main.ts などがIDで結び付けたイベントや状態はそのまま使える。
 * 移す前の位置には目印のコメントを置き、幅が広がったらそこへ戻す。
 * 今どちらの配置かは <html data-layout> に書き、スマホ版だけの見た目は style.css で上書きする。
 */
import type { SceneBands } from './scene-bands'
import { bindSceneList } from './scene-list'

const query = window.matchMedia('(max-width: 639px)')
const layerPanel = document.querySelector<HTMLElement>('#layer-panel')
const layerToggle = document.querySelector<HTMLButtonElement>('#layer-toggle')
const sceneControl = document.querySelector<SceneBands>('#observation-scene')

// 移す部品と、入れ先。上から順に入れ先の末尾へ追加する。
// 高さの強調はレイヤーのパネルの中にあり、パネルと一緒に移るが、スマホ版ではCSSで隠す
const moves: [selector: string, slot: string][] = [
    ['#observation', 'time'],
    ['#compass', 'compass'],
    ['#dpr-switch-status', 'legend'],
    ['#tile-error', 'legend'],
    ['#retry-tiles', 'legend'],
    ['#rain-range', 'legend'],
    ['#dpr-variable-group', 'legend'],
    ['#scene-panel', 'scenes'],
    ['#layer-panel', 'layers'],
    ['#layer-toggle', 'layers'],
    // レイヤーのパネルの中へ入れる
    ['#display-controls', 'display'],
    ['#attribution', 'attribution'],
    // 出典を移した後なので、出典の末尾の入れ先に入る
    ['#about-open', 'about'],
]

const placed: { node: Element; marker: Comment }[] = []

/** 部品を移すときと事例の一覧を開くときに、レイヤーのパネルを閉じる */
function closeLayerPanel() {
    if (layerPanel) layerPanel.hidden = true
    layerToggle?.setAttribute('aria-expanded', 'false')
}

function toMobile() {
    for (const [selector, slot] of moves) {
        const node = document.querySelector(selector)
        const container = document.querySelector(`[data-mobile-slot="${slot}"]`)
        if (!node || !container) continue
        const marker = document.createComment('mobile-layout')
        node.before(marker)
        container.append(node)
        placed.push({ node, marker })
    }
}

function toDesktop() {
    for (const { node, marker } of placed.splice(0)) marker.replaceWith(node)
}

function apply() {
    const mobile = query.matches
    const current = document.documentElement.dataset.layout
    if (current === (mobile ? 'mobile' : 'desktop')) return
    closeLayerPanel()
    if (mobile) toMobile()
    else toDesktop()
    document.documentElement.dataset.layout = mobile ? 'mobile' : 'desktop'
}

// 出典を切れ目なく流すための、2つ目の文字。読み上げとキーボード操作では1つ目だけを使う
const attribution = document.querySelector<HTMLElement>('[data-attribution-text]')
if (attribution) {
    const copy = attribution.cloneNode(true) as HTMLElement
    copy.dataset.attributionCopy = ''
    copy.setAttribute('aria-hidden', 'true')
    for (const link of copy.querySelectorAll('a')) link.tabIndex = -1
    attribution.after(copy)
}

const scenePanel = document.querySelector<HTMLElement>('#scene-panel')
const sceneToggle = document.querySelector<HTMLButtonElement>('#scene-list-toggle')
const sceneList =
    scenePanel &&
    sceneToggle &&
    sceneControl &&
    bindSceneList(scenePanel, sceneToggle, sceneControl, closeLayerPanel)

apply()
query.addEventListener('change', () => {
    sceneList?.close()
    apply()
})
