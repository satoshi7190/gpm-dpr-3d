/**
 * 読み込み画面の進み具合。割合を数字で出し、画面の上下の中央の太い線を、中央から左右へ伸ばす。
 * 割合は戻さない。数字と線は、目標の割合をなめらかに追いかける。
 */
let target = 0
let shown = 0
let frame = 0
// 表示が目標に追いついたときに呼ぶ処理
let arrived: (() => void)[] = []

function draw() {
    const percent = document.querySelector('#startup-percent-text')
    const bar = document.querySelector<HTMLElement>('#startup-bar')
    if (percent) percent.textContent = `${Math.floor(shown * 100)}%`
    if (bar) bar.style.width = `${shown * 100}%`
}

function step() {
    // 残りの差を毎フレーム少しずつ詰める。最後は目標に合わせて止める
    shown += (target - shown) * 0.12
    if (target - shown < 0.002) shown = target
    draw()
    frame = shown < target ? requestAnimationFrame(step) : 0
    if (!frame) settle()
}

function settle() {
    const callbacks = arrived
    arrived = []
    for (const callback of callbacks) callback()
}

/** 進み具合を0〜1で伝える。今より小さい値は無視する。 */
export function setStartupProgress(value: number) {
    const next = Math.min(1, Math.max(0, value))
    if (next <= target) return
    target = next
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        shown = target
        draw()
        settle()
        return
    }
    if (!frame) frame = requestAnimationFrame(step)
}

/**
 * 100%にし、数字と線が100%に届いたところを少し見せてから解決する。
 * 画面を開く前に待ち、100%になる前に画面が切り替わらないようにする。
 */
export function finishStartupProgress(hold = 300): Promise<void> {
    setStartupProgress(1)
    return new Promise((resolve) => {
        const done = () => {
            const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
            setTimeout(resolve, reduced ? 0 : hold)
        }
        if (shown >= 1) done()
        else arrived.push(done)
    })
}
