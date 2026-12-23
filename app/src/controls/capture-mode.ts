// 画像の撮影用に、Hキーで操作部品をまとめて隠す・戻す。URLに ?capture を付けたときだけ使える。
// 日本語入力がオンでも効くよう、文字ではなくキーの位置で判定する
if (new URLSearchParams(location.search).has('capture'))
    window.addEventListener('keydown', (event) => {
        if (event.code !== 'KeyH' || event.repeat) return
        if (event.ctrlKey || event.metaKey || event.altKey) return
        document.documentElement.toggleAttribute('data-ui-hidden')
    })

export {}
