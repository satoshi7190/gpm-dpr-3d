/**
 * 観測事例を、画面の左端から横に出た帯として縦に並べる切り替え。
 * 中身は同じnameのラジオボタンで、矢印キーでの移動や読み上げはブラウザの標準動作に任せる。
 *
 * segmented-controlと同じく value・disabled・add(option) を持ち、選択が変わると
 * ラジオボタンのchangeイベントがこの要素まで伝わる。
 * optionのdata-thumbnailの画像を帯の背景に敷き、data-iconのアイコンを名前の左に、data-dateを名前の下に出す。
 * 帯は塗りつぶさず暗いガラスのように敷き、選んだ帯だけ左端に水色の線を引いて文字を明るくする。
 * 選んだ帯は縦に広げてdata-noteの説明を出す。
 */

// 名前の左に置くアイコン。24の正方形で描く。
// 選んだ帯のアイコンは動かす。動きを減らす設定の利用者には止めておく
const icons: Record<string, { svg: string; className?: string }> = {
    // 天気図の台風の記号。中心の円から、反対向きに2本の腕が巻く。
    // 北半球の台風と同じ反時計回りに、アイコンごと回し続ける
    typhoon: {
        svg: '<circle cx="12" cy="12" r="3.5"/><path d="M12 8.5C12 4.5 14.5 2.5 19 2.5"/><path d="M12 15.5C12 19.5 9.5 21.5 5 21.5"/>',
        className: 'group-has-checked:animate-scene-typhoon motion-reduce:animate-none',
    },
    // 雨雲と、斜めに降る雨。雨粒は1本ずつ時間をずらして落とす
    rain: {
        svg:
            '<path d="M7 15a4 4 0 0 1 .4-7.98A5.5 5.5 0 0 1 17.9 8.6 3.3 3.3 0 0 1 17.5 15z"/>' +
            [8.5, 12.5, 16.5]
                .map(
                    (x, i) =>
                        `<path class="group-has-checked:animate-scene-rain motion-reduce:animate-none" style="animation-delay:${i * -0.37}s" d="M${x} 18l-1 3"/>`,
                )
                .join(''),
    },
    // 雪の結晶。6本の枝を、ゆっくり左右に揺らす
    snow: {
        svg: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M10 5l2 2 2-2M10 19l2-2 2 2"/>',
        className: 'group-has-checked:animate-scene-snow motion-reduce:animate-none',
    },
    // 雷雲と稲妻。稲妻はときどき光らせる
    thunder: {
        svg:
            '<path d="M7 14a4 4 0 0 1 .4-7.98A5.5 5.5 0 0 1 17.9 7.6 3.3 3.3 0 0 1 17.5 14"/>' +
            '<path class="group-has-checked:animate-scene-thunder motion-reduce:animate-none" d="M12.5 11l-2.5 5h3.5l-2 5"/>',
    },
}

export class SceneBands extends HTMLElement {
    static #count = 0
    readonly #name = `scene-bands-${++SceneBands.#count}`

    connectedCallback() {
        this.setAttribute('role', 'radiogroup')
    }

    /** 選択肢を末尾に追加する。最初の選択肢は自動で選択する。 */
    add(option: HTMLOptionElement) {
        // 帯はすべて同じ長さで画面の左端に付け、選んでも横には動かさない。
        // 背景はぼかさない。ぼかしは動いている間、毎フレーム描き直しになってカクつく。
        // 読み込み画面が消えたら、上の帯から順に少しずつ遅らせて左から滑り込ませる
        const label = document.createElement('label')
        label.className =
            'group relative block min-h-12 w-[320px] max-w-[calc(100vw_-_24px)] animate-scene-band-in cursor-pointer will-change-transform overflow-hidden rounded-r has-disabled:cursor-default in-data-[startup=pending]:[animation-play-state:paused] motion-reduce:animate-none'
        label.style.animationDelay = `${200 + this.#inputs().length * 90}ms`
        const input = document.createElement('input')
        input.type = 'radio'
        input.name = this.#name
        input.value = option.value
        input.disabled = this.disabled
        input.checked = this.#inputs().length === 0
        input.className = 'peer sr-only'

        // 背景は左ほど濃い暗いガラス。選んだ帯とホバー中の帯だけ少し濃くする
        const background = document.createElement('span')
        background.setAttribute('aria-hidden', 'true')
        background.className =
            'absolute inset-0 rounded-r bg-[linear-gradient(to_right,#0f172a99,#0f172a4d)] transition-colors duration-300 group-hover:bg-[linear-gradient(to_right,#0f172acc,#0f172a80)] peer-checked:bg-[linear-gradient(to_right,#0f172ae6,#0f172a99)] peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-[#7dd3fc] peer-focus-visible:outline-solid'
        // 観測データから作った上から見た図を、帯全体に敷く。注目点は画像の右寄りにある。
        // 選んでいない帯では暗く、色を抑えて出す
        const thumbnail = document.createElement('img')
        if (option.dataset.thumbnail) {
            thumbnail.src = option.dataset.thumbnail
            thumbnail.alt = ''
            thumbnail.decoding = 'async'
            thumbnail.className =
                'absolute inset-0 size-full rounded-r object-cover object-right opacity-35 saturate-50 transition-[opacity,filter] duration-300 group-hover:opacity-60 group-has-checked:opacity-100 group-has-checked:saturate-100'
        }
        // 左に載る文字を読めるよう、画像の左側を暗く沈める
        const shade = document.createElement('span')
        shade.setAttribute('aria-hidden', 'true')
        shade.className =
            'absolute inset-0 rounded-r bg-[linear-gradient(to_right,#0f172af2_0%,#0f172acc_35%,#0f172a33_75%,#0f172a00_100%)]'
        // 選んだ帯の左端の線。上下の中央から伸ばして出す。
        // 線のすぐ近くの強い光と、帯の内側へ広がる弱い光を重ねて、少し光らせる
        const accent = document.createElement('span')
        accent.setAttribute('aria-hidden', 'true')
        accent.className =
            'absolute inset-y-0 left-0 w-[3px] scale-y-0 bg-[#38bdf8] shadow-[0_0_6px_#38bdf8,0_0_16px_#38bdf866] transition-transform duration-300 ease-out peer-checked:scale-y-100 motion-reduce:transition-none'

        // 選んでいない帯の文字は控えめにし、ホバーで少し、選ぶとはっきり明るくする
        const content = document.createElement('span')
        content.className =
            'relative flex min-h-12 items-center py-2.5 pr-24 pl-5 text-[#94a3b8] transition-colors duration-300 [text-shadow:0_1px_4px_#020617] group-hover:text-[#cbd5e1] peer-checked:text-[#f8fafc]'
        // 名前・日時・説明を縦に並べる
        const body = document.createElement('span')
        body.className = 'relative flex min-w-0 flex-col justify-center'
        content.append(body)
        // 選んだ帯は名前を少し大きくする。文字の大きさを変えると読み込み中に止まるので、
        // 変形で拡大してブラウザが止めずに描けるようにする
        const name = document.createElement('span')
        name.className =
            'relative flex origin-left items-center gap-1.5 text-[13px] leading-tight font-medium transition-transform duration-300 group-has-checked:scale-[1.15] motion-reduce:transition-none'
        const icon = icons[option.dataset.icon ?? '']
        if (icon) {
            // アイコンは名前の左に小さく置く。選んだ帯では水色にする
            name.insertAdjacentHTML(
                'beforeend',
                `<svg class="size-4 shrink-0 opacity-60 transition-[opacity,color] duration-300 group-has-checked:text-[#7dd3fc] group-has-checked:opacity-100 ${icon.className ?? ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon.svg}</svg>`,
            )
        }
        name.append(option.text)
        body.append(name)
        if (option.dataset.date) {
            const date = document.createElement('span')
            date.className = 'relative mt-0.5 text-[10px] leading-tight opacity-80'
            date.textContent = option.dataset.date
            body.append(date)
        }
        if (option.dataset.note) {
            // 説明は選んだ帯だけに出す。行の高さを0から本来の高さへ動かして、帯を縦に広げる
            const note = document.createElement('span')
            note.dataset.sceneNote = ''
            note.className =
                'relative grid grid-rows-[0fr] opacity-0 transition-[grid-template-rows,opacity] duration-300 ease-out group-has-checked:grid-rows-[1fr] group-has-checked:opacity-100 motion-reduce:transition-none'
            const text = document.createElement('span')
            text.className = 'min-h-0 overflow-hidden'
            const inner = document.createElement('span')
            // 帯が広がるのに合わせて、説明を少し左から入れる
            inner.className =
                'block -translate-x-2 pt-1.5 text-[11px] leading-relaxed transition-transform duration-300 ease-out group-has-checked:translate-x-0 motion-reduce:transition-none'
            inner.textContent = option.dataset.note
            text.append(inner)
            note.append(text)
            body.append(note)
        }

        // サムネイルが無い事例では、画像と暗いグラデーションを置かない
        label.append(input, background)
        if (option.dataset.thumbnail) label.append(thumbnail, shade)
        label.append(accent, content)
        this.append(label)
    }

    get value() {
        return this.#inputs().find((input) => input.checked)?.value ?? ''
    }

    set value(value: string) {
        for (const input of this.#inputs()) input.checked = input.value === value
    }

    get disabled() {
        return this.hasAttribute('disabled')
    }

    set disabled(disabled: boolean) {
        this.toggleAttribute('disabled', disabled)
        this.setAttribute('aria-disabled', String(disabled))
        for (const input of this.#inputs()) input.disabled = disabled
    }

    #inputs() {
        return Array.from(this.querySelectorAll<HTMLInputElement>('input[type="radio"]'))
    }
}

customElements.define('scene-bands', SceneBands)

declare global {
    interface HTMLElementTagNameMap {
        'scene-bands': SceneBands
    }
}
