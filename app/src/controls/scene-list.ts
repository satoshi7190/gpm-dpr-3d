import type { SceneBands } from './scene-bands'

/**
 * スマホ版で、観測事例を1枚のカードにまとめる。カードを押すと、ほかの事例の一覧を下に開く。
 * 開いているかは data-open に書き、見た目は style.css で付ける。PC版では何も変わらない。
 */
export function bindSceneList(
    panel: HTMLElement,
    toggle: HTMLButtonElement,
    control: SceneBands,
    onOpen: () => void,
) {
    function setOpen(open: boolean) {
        if (open === panel.hasAttribute('data-open')) return
        panel.toggleAttribute('data-open', open)
        toggle.setAttribute('aria-expanded', String(open))
        panel.scrollTop = 0
        // 一番上のカードの裏から順に滑り出せるよう、上から何番目に並ぶかを渡す
        if (open)
            control
                .querySelectorAll<HTMLElement>(':scope > label:not(:has(:checked))')
                .forEach((card, i) => card.style.setProperty('--scene-row', String(i + 1)))
        if (open) onOpen()
    }
    toggle.addEventListener('click', () => setOpen(!panel.hasAttribute('data-open')))
    control.addEventListener('change', () => setOpen(false))
    // 一覧の外を触ったら閉じる
    document.addEventListener(
        'pointerdown',
        (event) => {
            if (!panel.contains(event.target as Node)) setOpen(false)
        },
        { capture: true, passive: true },
    )
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') setOpen(false)
    })
    // 起動中と、表示する変数を読み直している間は開けない
    const sync = () => {
        toggle.disabled = control.disabled
        if (control.disabled) setOpen(false)
    }
    new MutationObserver(sync).observe(control, { attributeFilter: ['disabled'] })
    sync()
    return { close: () => setOpen(false) }
}
