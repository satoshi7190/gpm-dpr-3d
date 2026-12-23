/** ドラッグ中は軽い表示のままにし、入力が終わったら必ず通常の画質へ戻す。 */
export function createInteractionQuality(change: (active: boolean) => void, delay = 150) {
    let active = false,
        held = false,
        disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    function clear() {
        clearTimeout(timer)
        timer = undefined
    }
    function set(value: boolean) {
        if (active === value) return
        active = value
        change(value)
    }
    function end() {
        clear()
        held = false
        set(false)
    }
    return {
        begin() {
            if (!disposed) {
                clear()
                held = true
                set(true)
            }
        },
        update() {
            if (disposed) return
            clear()
            set(true)
            if (!held) timer = setTimeout(end, delay)
        },
        end,
        dispose() {
            disposed = true
            end()
        },
    }
}
