/**
 * 溝を青のグラデーションで塗るスライダー（.fill-slider）の、灰色で覆う位置を値に合わせる。
 * 溝の色を変えるために標準の見た目を外しているので、つまみの左側にだけ色を見せる処理を、ここで代わりに受け持つ。
 * 覆う位置は CSS 変数 --fill に、0%〜100%で書く。
 * コードから value を書き換えたときは input イベントが起きないので、updateFill を呼ぶ。
 */
export function updateFill(input: HTMLInputElement) {
    const min = Number(input.min || 0),
        max = Number(input.max || 100)
    const ratio = max > min ? (Number(input.value) - min) / (max - min) : 0
    input.style.setProperty('--fill', `${ratio * 100}%`)
}

/**
 * ページ内の .fill-slider をすべて、今の値で塗り、操作に合わせて塗り直すようにする。
 * 読み込んだだけでは document に触れないよう、main.ts から一度だけ呼ぶ。
 * height-intro.ts は updateFill だけを使うので、DOM のない確認スクリプトからも読み込める。
 */
export function bindFillSliders() {
    for (const input of document.querySelectorAll<HTMLInputElement>('input.fill-slider')) {
        updateFill(input)
        input.addEventListener('input', () => updateFill(input))
    }
}
