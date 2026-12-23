/**
 * 雲の立体表示のオン・オフ。最初はオフにしておき、レイヤーパネルでオンにする。
 * 観測事例を切り替えて作り直した降水レイヤーにも引き継ぐ。
 */
let enabled = false
const listeners = new Set<() => void>()

export function cloudReliefEnabled() {
    return enabled
}

export function setCloudReliefEnabled(on: boolean) {
    if (enabled === on) return
    enabled = on
    for (const listener of listeners) listener()
}

/** 切り替わったときに呼ぶ処理を登録する。戻り値で登録を解除する。 */
export function onCloudReliefChange(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
}
