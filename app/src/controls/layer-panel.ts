import { setGuidesVisible } from '../config/guide-visibility'
import { cloudReliefEnabled, setCloudReliefEnabled } from '../config/cloud-relief'

/** 右下のレイヤーアイコンで、投影や重ねるレイヤーの切り替えパネルを開閉する。 */
const toggle = document.querySelector<HTMLButtonElement>('#layer-toggle')
const panel = document.querySelector<HTMLElement>('#layer-panel')

if (toggle && panel) {
    // パネルは下端をアイコンにそろえて置くので、全球降水の凡例を開くと上へ伸びてしまう。
    // 開いたときの高さをあらかじめ確保し、凡例の開閉でパネルの上端が動かないようにする
    const gsmapToggle = document.querySelector<HTMLInputElement>('#gsmap-visible')
    const gsmapOptions = document.querySelector<HTMLElement>('#gsmap-options')
    const reserveHeight = () => {
        // 閉じる動きの間も表示は残るので、高さを戻すと中身が下へずれる。次に開くときに測り直す
        if (panel.hidden) return
        panel.style.minHeight = ''
        if (!gsmapToggle || !gsmapOptions || gsmapToggle.disabled) return
        const wasHidden = gsmapOptions.hidden
        gsmapOptions.hidden = false
        const height = panel.offsetHeight
        gsmapOptions.hidden = wasHidden
        panel.style.minHeight = `${height}px`
    }
    const watch = new MutationObserver(reserveHeight)
    if (gsmapToggle) watch.observe(gsmapToggle, { attributeFilter: ['disabled'] })
    const gsmapLegend = document.querySelector('#gsmap-legend')
    if (gsmapLegend) watch.observe(gsmapLegend, { attributeFilter: ['hidden'] })
    window.addEventListener('resize', reserveHeight, { passive: true })
    const setOpen = (open: boolean) => {
        panel.hidden = !open
        toggle.setAttribute('aria-expanded', String(open))
        reserveHeight()
    }
    toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'))
    // パネル内でEscキーを押したら閉じて、アイコンへフォーカスを戻す
    panel.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return
        setOpen(false)
        toggle.focus()
    })
    // パネルの外をクリックしたら閉じる。地図のドラッグでは閉じないよう、
    // 押した位置から少しでも動いた操作はクリックとみなさない
    let down: { x: number; y: number; outside: boolean } | undefined
    window.addEventListener(
        'pointerdown',
        (event) => {
            const target = event.target as Node
            down = {
                x: event.clientX,
                y: event.clientY,
                outside: !panel.contains(target) && !toggle.contains(target),
            }
        },
        { capture: true, passive: true },
    )
    window.addEventListener(
        'pointerup',
        (event) => {
            const start = down
            down = undefined
            if (!start?.outside || panel.hidden || !event.isPrimary) return
            if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return
            setOpen(false)
        },
        { capture: true, passive: true },
    )
}

const guidesToggle = document.querySelector<HTMLInputElement>('#guides-visible')
guidesToggle?.addEventListener('change', () => setGuidesVisible(guidesToggle.checked))

// 雲の立体表示。最初はオフ。雲頂の高さのデータがある事例だけ押せるようにする
const cloudReliefToggle = document.querySelector<HTMLInputElement>('#cloud-relief-visible')
if (cloudReliefToggle) {
    cloudReliefToggle.checked = cloudReliefEnabled()
    cloudReliefToggle.addEventListener('change', () =>
        setCloudReliefEnabled(cloudReliefToggle.checked),
    )
}

