import { updateFill } from './fill-slider'

/** 初回は1倍から設定倍率まで伸ばし、高さのスライダーと立体を連動させる。 */
export function prepareHeightIntro(
    input: HTMLInputElement,
    hint: HTMLElement,
    change: (height: number, progress: number) => void,
    finish: () => void,
    signal: AbortSignal,
) {
    const target = Number(input.value)
    const startValue = Number(input.min)
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let active = !reducedMotion.matches && !document.hidden && !signal.aborted
    let started = false
    let frame = 0
    let timer = 0
    if (active) {
        input.value = String(startValue)
        updateFill(input)
    }

    function cancel(restore = true) {
        window.clearTimeout(timer)
        cancelAnimationFrame(frame)
        timer = frame = 0
        hint.dataset.visible = 'false'
        input.removeAttribute('data-intro')
        if (!active) return
        active = false
        if (restore) {
            input.value = String(target)
            updateFill(input)
            if (!signal.aborted) change(target, 1)
        }
        finish()
    }
    const stop = () => cancel()
    const listen = { signal }
    for (const type of ['pointerdown', 'keydown', 'wheel'])
        window.addEventListener(
            type,
            (event) => {
                // 事例を選び直す操作では、演出を飛ばして降水を一度に出さない。続きは切り替えの処理に任せる
                if (event.target instanceof Element && event.target.closest('#scene-panel')) return
                // 事例の切り替えで飛んでいる間は、地図のクリックとホイールを無効にしているので演出も続ける
                if (
                    type !== 'keydown' &&
                    document.documentElement.hasAttribute('data-flying') &&
                    event.target instanceof Element &&
                    event.target.closest('#maplibre-container')
                )
                    return
                stop()
            },
            { signal, capture: true, passive: true },
        )
    window.addEventListener('blur', stop, listen)
    input.addEventListener('focus', stop, listen)
    // スライダーを操作したときは、選んだ倍率をそのまま引き継ぐ。
    input.addEventListener('input', () => cancel(false), listen)
    document.addEventListener(
        'visibilitychange',
        () => {
            if (document.hidden) stop()
        },
        listen,
    )
    reducedMotion.addEventListener('change', stop, listen)
    signal.addEventListener('abort', stop, { once: true })

    return {
        target,
        pending: () => active && !started,
        cancel: stop,
        start() {
            if (!active || started || signal.aborted) return
            if (reducedMotion.matches || document.hidden) {
                cancel()
                return
            }
            started = true
            hint.dataset.visible = 'true'
            input.dataset.intro = 'true'
            const start = performance.now()
            function animate(now: number) {
                const progress = Math.min(1, (now - start) / 1200)
                const eased = 1 - (1 - progress) ** 3
                const height = startValue + (target - startValue) * eased
                input.value = String(Math.round(height * 10) / 10)
                updateFill(input)
                change(height, eased)
                if (progress < 1) frame = requestAnimationFrame(animate)
                else {
                    frame = 0
                    active = false
                    finish()
                    input.removeAttribute('data-intro')
                    timer = window.setTimeout(stop, 1000)
                }
            }
            animate(start)
        },
    }
}
