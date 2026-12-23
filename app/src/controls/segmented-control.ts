/**
 * 選択肢をボタンのように横に並べる切り替え。中身は同じnameのラジオボタンで、
 * 矢印キーでの移動や読み上げはブラウザの標準動作に任せる。
 *
 * select要素と同じく value・disabled・add(option) を持ち、選択が変わると
 * ラジオボタンのchangeイベントがこの要素まで伝わる。
 * 初期の選択肢は子要素の<option>で書ける。
 * optionにdata-descriptionがあれば、ホバーとキーボードのフォーカスで吹き出しに出す。
 * 選択中の背景は1枚の板にして、選択が変わると横に滑らせる。
 */
export class SegmentedControl extends HTMLElement {
    static #count = 0
    readonly #name = `segmented-control-${++SegmentedControl.#count}`

    #indicator?: HTMLSpanElement
    #resize?: ResizeObserver

    connectedCallback() {
        this.setAttribute('role', 'radiogroup')
        this.classList.add('relative')
        for (const option of this.querySelectorAll(':scope > option')) {
            option.remove()
            this.add(option as HTMLOptionElement)
        }
        this.addEventListener('change', () => this.#moveIndicator())
        // 文字の読み込みや画面幅の変化でボタンの幅が変わったら、板を合わせ直す
        this.#resize = new ResizeObserver(() => this.#moveIndicator(false))
        this.#resize.observe(this)
        this.#moveIndicator(false)
    }

    disconnectedCallback() {
        this.#resize?.disconnect()
    }

    /** 選択肢を末尾に追加する。最初の選択肢は自動で選択する。 */
    add(option: HTMLOptionElement) {
        const label = document.createElement('label')
        label.className = 'group relative min-w-0 flex-1 cursor-pointer has-disabled:cursor-default'
        const input = document.createElement('input')
        input.type = 'radio'
        input.name = this.#name
        input.value = option.value
        input.disabled = this.disabled
        input.checked = this.#inputs().length === 0
        input.className = 'peer sr-only'
        const text = document.createElement('span')
        // 「名前（単位）」の形なら、スマホ版では単位をかっこなしで2行目に小さく出す。
        // 幅の狭い画面で、ある選択肢だけが折り返して高さがそろわなくなるのを防ぐ
        const match = /^(.+?)（(.+)）$/.exec(option.text.trim())
        if (match) {
            const unit = document.createElement('span')
            unit.className =
                'in-data-[layout=mobile]:block in-data-[layout=mobile]:text-[10px] in-data-[layout=mobile]:opacity-80'
            for (const [part, mobileHidden] of [
                ['（', true],
                [match[2]!, false],
                ['）', true],
            ] as const) {
                const span = document.createElement('span')
                span.textContent = part
                if (mobileHidden) span.className = 'in-data-[layout=mobile]:hidden'
                unit.append(span)
            }
            text.append(match[1]!, unit)
        } else text.textContent = option.text
        text.className =
            'block rounded-full px-2 py-1.5 text-center text-[12px] leading-tight text-[#cbd5e1] transition-colors duration-300 peer-checked:text-[#0b1726] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-[#7dd3fc] peer-focus-visible:outline-solid peer-enabled:hover:text-[#f1f5f9] peer-checked:peer-enabled:hover:text-[#0b1726]'
        label.append(input, text)
        const description = option.dataset.description
        if (description) {
            // 吹き出しはボタンの上に出し、入力のpeerより後ろに置いてフォーカスでも表示する。
            // 両端のボタンでは、画面の外にはみ出さないよう端をそろえる
            const tip = document.createElement('span')
            tip.id = `${this.#name}-${option.value}-description`
            tip.setAttribute('role', 'tooltip')
            tip.textContent = description
            tip.className =
                'pointer-events-none invisible absolute bottom-full left-1/2 z-10 mb-2 box-border w-60 -translate-x-1/2 rounded-md bg-[#1e2a3ad9] px-3 py-2 text-left backdrop-blur-[6px] text-[11px] leading-relaxed text-[#e2e8f0] opacity-0 shadow-[0_6px_20px_#0005] transition-opacity group-first:left-0 group-first:translate-x-0 group-last:right-0 group-last:left-auto group-last:translate-x-0 group-hover:visible group-hover:opacity-100 peer-focus-visible:visible peer-focus-visible:opacity-100'
            input.setAttribute('aria-describedby', tip.id)
            label.append(tip)
        }
        this.append(label)
        this.#resize?.observe(label)
        this.#moveIndicator(false)
    }

    get value() {
        return this.#inputs().find((input) => input.checked)?.value ?? ''
    }

    set value(value: string) {
        for (const input of this.#inputs()) input.checked = input.value === value
        this.#moveIndicator()
    }

    get disabled() {
        return this.hasAttribute('disabled')
    }

    set disabled(disabled: boolean) {
        this.toggleAttribute('disabled', disabled)
        this.setAttribute('aria-disabled', String(disabled))
        for (const input of this.#inputs()) input.disabled = disabled
    }

    /** 選択中のボタンの位置へ板を動かす。animateがfalseなら滑らせずに合わせる。 */
    #moveIndicator(animate = true) {
        const label = this.#inputs()
            .find((input) => input.checked)
            ?.closest('label')
        if (!label) return
        if (!this.#indicator) {
            // ボタンより前に置き、後ろのボタンの文字が板の上に描かれるようにする
            this.#indicator = document.createElement('span')
            this.#indicator.setAttribute('aria-hidden', 'true')
            // 事例のサムネイルと同じく、3pxごとに1pxの暗い走査線を重ね、まわりに同じ色の光を薄くにじませる
            this.#indicator.className =
                'pointer-events-none absolute top-0 left-0 rounded-full bg-[#38bdf8] bg-[image:repeating-linear-gradient(to_bottom,#0b17262e_0_1px,transparent_1px_3px)] shadow-[0_0_10px_#38bdf866] transition-transform duration-300 ease-out will-change-transform motion-reduce:transition-none'
            this.prepend(this.#indicator)
        }
        const indicator = this.#indicator
        if (!animate) indicator.style.transition = 'none'
        // 位置はtransformだけで動かす。切り替えの読み込みでJavaScriptが重い間も、
        // transformのアニメーションならブラウザが止めずに描き続けられる
        indicator.style.width = `${label.offsetWidth}px`
        indicator.style.height = `${label.offsetHeight}px`
        indicator.style.transform = `translate(${label.offsetLeft}px, ${label.offsetTop}px)`
        if (!animate) {
            // 位置を確定させてから、次の切り替えで滑るよう戻す
            void indicator.offsetWidth
            indicator.style.transition = ''
        }
    }

    #inputs() {
        return Array.from(this.querySelectorAll<HTMLInputElement>('input[type="radio"]'))
    }
}

customElements.define('segmented-control', SegmentedControl)

declare global {
    interface HTMLElementTagNameMap {
        'segmented-control': SegmentedControl
    }
}
