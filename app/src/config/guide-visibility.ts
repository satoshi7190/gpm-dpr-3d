/** 観測範囲の線の表示・非表示。観測事例を切り替えて作り直した降水レイヤーにも引き継ぐ。 */
let visible = true
const listeners = new Set<() => void>()

export function guidesVisible() {
    return visible
}

export function setGuidesVisible(show: boolean) {
    if (visible === show) return
    visible = show
    for (const listener of listeners) listener()
}

/** 表示が変わったときに呼ぶ処理を登録する。戻り値で登録を解除する。 */
export function onGuidesVisibleChange(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
}
