import { CATEGORIES, dprRange, isCategoryVariable } from '../config/dpr-variable'
import type { DprVariable } from '../config/dpr-variable'

/** 凡例の6区分に位置を合わせた、2本の棒で操作するフィルター。 */
export function bindPrecipitationRange(
    observedMax: number,
    change: (min: number, max: number) => void,
    signal: AbortSignal,
    variable: DprVariable = 'precipRate',
) {
    const fieldset = document.querySelector<HTMLFieldSetElement>('#rain-range')!
    const track = document.querySelector<HTMLElement>('#rain-range-track')!
    const output = document.querySelector<HTMLOutputElement>('#rain-range-value')!
    const handles = [
        document.querySelector<HTMLButtonElement>('#rain-range-min')!,
        document.querySelector<HTMLButtonElement>('#rain-range-max')!,
    ] as const
    const {
        min: floor,
        max: limit,
        stops,
        unit,
        label,
        step,
        digits,
        pageStep,
    } = dprRange(observedMax, variable)
    document.querySelector('#legend-title')!.textContent = `${label}（${unit}）`
    // 区分の表示では、範囲のスライダーを見えなくして、その上に3つの区分の切り替えを出す。
    // 消さずに見えなくするだけにして、欄の高さを変えず、上のタブを動かさない。
    // 範囲は変数を切り替えるたびに全範囲へ戻るので、見えない間はすべての強度を描く
    const phase = isCategoryVariable(variable)
    document.querySelector<HTMLElement>('#phase-legend')!.hidden = !phase
    if (phase) {
        const { labels, colors, order } = CATEGORIES[variable]
        document
            .querySelectorAll<HTMLElement>('#phase-legend label')
            .forEach((label, i) => {
                label.style.setProperty('--category-color', colors[i] ?? '')
                // チェックボックスと区分の対応は変えず、見た目の並びだけを入れ替える
                label.style.order = String(order[i] ?? i)
                const name = label.querySelector('[data-category-label]')
                if (name) name.textContent = labels[i] ?? ''
            })
        // 区分の意味が変わるので、切り替えたら3つとも描く状態に戻し、描画にも伝える
        const inputs = Array.from(
            document.querySelectorAll<HTMLInputElement>('input[name="phase-visible"]'),
        )
        for (const input of inputs) input.checked = true
        inputs[0]?.dispatchEvent(new Event('change'))
    }
    for (const selector of ['#rain-range-header', '#rain-range-track', '#range-labels'])
        document.querySelector(selector)!.classList.toggle('invisible', phase)
    fieldset.querySelector('legend')!.textContent = `${label}の表示範囲`
    output.setAttribute('aria-label', `${label}の選択範囲（${unit}）`)
    handles.forEach((handle, i) =>
        handle.setAttribute('aria-label', `${label}の${i === 0 ? '下限' : '上限'}`),
    )
    document.querySelectorAll('#range-labels span').forEach((span, i) => {
        span.textContent = `${stops[i]}–${stops[i + 1]}`
    })
    let min = floor,
        max = limit
    let dragging: { pointerId: number; side: 0 | 1; offset: number } | undefined
    let lastSide: 0 | 1 = 1
    let frame = 0
    let pendingX: number | undefined

    function position(value: number) {
        const index = stops.slice(1).findIndex((end) => value <= end)
        const segment = index < 0 ? 5 : index
        return (segment + (value - stops[segment]!) / (stops[segment + 1]! - stops[segment]!)) / 6
    }
    function valueAtRatio(ratio: number) {
        const scaled = ratio * 6
        const segment = Math.min(5, Math.floor(scaled))
        return stops[segment]! + (scaled - segment) * (stops[segment + 1]! - stops[segment]!)
    }
    function valueAt(clientX: number) {
        const rect = track.getBoundingClientRect()
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
        return Math.round(valueAtRatio(ratio) / step) * step
    }
    function render() {
        fieldset.style.setProperty('--rain-min', `${position(min) * 100}%`)
        fieldset.style.setProperty('--rain-max', `${position(max) * 100}%`)
        // 単位は範囲の数字の後ろに付ける。下の色の区切りの数字も同じ単位で読める
        output.value = `${min.toFixed(digits)}–${max.toFixed(digits)} ${unit}`
        for (const [side, handle] of handles.entries()) {
            handle.setAttribute('aria-valuemin', (side === 0 ? floor : min + step).toFixed(digits))
            handle.setAttribute('aria-valuemax', (side === 0 ? max - step : limit).toFixed(digits))
            handle.setAttribute('aria-valuenow', String(side === 0 ? min : max))
            handle.setAttribute(
                'aria-valuetext',
                `${(side === 0 ? min : max).toFixed(digits)} ${unit}`,
            )
        }
    }
    function set(side: 0 | 1, value: number) {
        const next = Number(
            (side === 0
                ? Math.max(floor, Math.min(max - step, value))
                : Math.min(limit, Math.max(min + step, value))
            ).toFixed(digits),
        )
        if (next === (side === 0 ? min : max)) return
        if (side === 0) min = next
        else max = next
        render()
        change(min, max)
    }
    function flush() {
        cancelAnimationFrame(frame)
        frame = 0
        if (dragging && pendingX !== undefined)
            set(dragging.side, valueAt(pendingX - dragging.offset))
        pendingX = undefined
    }
    function finish() {
        flush()
        if (!dragging) return
        const { pointerId } = dragging
        dragging = undefined
        if (track.hasPointerCapture(pointerId)) track.releasePointerCapture(pointerId)
    }
    const listen = { signal }
    track.addEventListener(
        'pointerdown',
        (event) => {
            if (fieldset.disabled || dragging || !event.isPrimary || event.button !== 0) return
            event.preventDefault()
            const rect = track.getBoundingClientRect()
            if (!rect.width) return
            const ratio = (event.clientX - rect.left) / rect.width
            const leftDistance = Math.abs(ratio - position(min))
            const rightDistance = Math.abs(ratio - position(max))
            // 2本の棒が近くにあっても、クリックした位置に近いほうをつかめる。
            const side =
                Math.abs(leftDistance - rightDistance) < 1e-6
                    ? lastSide === 0
                        ? 1
                        : 0
                    : leftDistance < rightDistance
                      ? 0
                      : 1
            lastSide = side
            const handleX = rect.left + position(side === 0 ? min : max) * rect.width
            const offset = Math.abs(event.clientX - handleX) <= 12 ? event.clientX - handleX : 0
            dragging = { pointerId: event.pointerId, side, offset }
            handles[side].focus({ preventScroll: true })
            track.setPointerCapture(event.pointerId)
            set(side, valueAt(event.clientX - offset))
        },
        listen,
    )
    track.addEventListener(
        'pointermove',
        (event) => {
            if (dragging?.pointerId !== event.pointerId) return
            pendingX = event.clientX
            if (!frame) frame = requestAnimationFrame(flush)
        },
        listen,
    )
    track.addEventListener(
        'pointerup',
        (event) => {
            if (dragging?.pointerId !== event.pointerId) return
            pendingX = event.clientX
            finish()
        },
        listen,
    )
    for (const type of ['pointercancel', 'lostpointercapture'] as const)
        track.addEventListener(
            type,
            (event) => {
                if (dragging?.pointerId === event.pointerId) finish()
            },
            listen,
        )
    handles.forEach((handle, index) => {
        const side = index as 0 | 1
        handle.addEventListener(
            'keydown',
            (event) => {
                const current = side === 0 ? min : max
                const next: Record<string, number> = {
                    ArrowLeft: current - step,
                    ArrowDown: current - step,
                    ArrowRight: current + step,
                    ArrowUp: current + step,
                    PageDown: current - pageStep,
                    PageUp: current + pageStep,
                    Home: side === 0 ? floor : min + step,
                    End: side === 0 ? max - step : limit,
                }
                if (next[event.key] === undefined) return
                event.preventDefault()
                finish()
                lastSide = side
                set(side, next[event.key]!)
            },
            listen,
        )
    })
    window.addEventListener('blur', finish, listen)
    signal.addEventListener(
        'abort',
        () => {
            cancelAnimationFrame(frame)
            frame = 0
            pendingX = undefined
            finish()
            fieldset.disabled = true
        },
        { once: true },
    )
    render()
    fieldset.disabled = false
    return {
        values: () => ({ min, max }),
        // 高さと同じ進み具合で、下限を赤から青へ動かす。初期化のときはまだレイヤーを作っていないので、通知しない。
        setIntroProgress(progress: number, notify = true) {
            const start = position(floor)
            const next = valueAtRatio(start + (position(limit - step) - start) * (1 - progress))
            if (next === min && max === limit) return
            min = next
            max = limit
            render()
            if (notify) change(min, max)
        },
    }
}
