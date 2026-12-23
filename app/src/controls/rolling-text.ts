/**
 * 文字列を差し替えるとき、変わった数字の桁だけを縦に回して入れ替える。
 *
 * 新しい数字は上から入り、古い数字は下へ抜ける。同じ数字のままの桁と、数字以外の文字は動かさない。
 * 桁ごとに少しずつ遅らせて、左から順に回るように見せる。
 * 動きを減らす設定のとき、初回の表示、文字数が変わるとき、Web Animations APIがないときは、すぐに差し替える。
 * 回っている間は、見た目の文字を読み上げから外し、最終的な文字列だけを読み上げる。
 * 回り終えたら、ただの文字列に戻す。
 */

const DURATION = 450
const STAGGER = 25
const EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)'

// 回っている途中でも次の差し替えを正しく比べられるよう、最後に指定した文字列を覚えておく
const latestText = new WeakMap<HTMLElement, string>()
const running = new WeakMap<HTMLElement, Animation[]>()

const isDigit = (char: string | undefined) => char !== undefined && char >= '0' && char <= '9'

function span(className: string, text?: string) {
    const element = document.createElement('span')
    element.className = className
    if (text !== undefined) element.textContent = text
    return element
}

export function setRollingText(element: HTMLElement, text: string) {
    // 同じ文字列なら、回っている途中でもそのまま続ける
    if (latestText.get(element) === text) return
    const previous = latestText.get(element) ?? element.textContent ?? ''
    latestText.set(element, text)
    for (const animation of running.get(element) ?? []) animation.cancel()
    running.delete(element)
    if (
        previous === text ||
        previous.length !== text.length ||
        typeof element.animate !== 'function' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
        element.textContent = text
        return
    }

    const visual = span('')
    visual.setAttribute('aria-hidden', 'true')
    const animations: Animation[] = []
    for (let i = 0; i < text.length; i++) {
        const next = text[i]!
        const before = previous[i]
        if (next === before || !isDigit(next) || !isDigit(before)) {
            visual.append(next)
            continue
        }
        // 1行分の窓の中に、新しい数字を上、古い数字を下に縦に並べ、窓ごと下へずらす
        const reel = span('flex flex-col')
        reel.append(span('', next), span('', before))
        const cell = span('inline-block h-[1lh] overflow-hidden align-top')
        cell.append(reel)
        visual.append(cell)
        animations.push(
            reel.animate([{ transform: 'translateY(-50%)' }, { transform: 'translateY(0)' }], {
                duration: DURATION,
                delay: animations.length * STAGGER,
                easing: EASING,
                fill: 'backwards',
            }),
        )
    }
    element.replaceChildren(visual, span('sr-only', text))
    running.set(element, animations)
    Promise.all(animations.map((animation) => animation.finished)).then(
        () => {
            if (latestText.get(element) !== text) return
            running.delete(element)
            element.textContent = text
        },
        // 次の差し替えで止めたときは、そちらが表示を引き継ぐ
        () => {},
    )
}
