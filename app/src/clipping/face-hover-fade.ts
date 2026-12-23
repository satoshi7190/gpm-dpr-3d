import type { Material } from 'three'

/** 今の濃さから切り替えるので、ホバーがすぐ行き来してもフェードが途切れない。 */
export function createFaceHoverFade(materials: Material[], durationMs = 180) {
    const fades = materials.map((material) => ({
        material,
        from: 0,
        target: 0,
        start: 0,
        duration: durationMs,
    }))
    // 透明な面は描かない。ただし最初の1回は描き、初めて触れたときにシェーダーの作成で止まらないようにする
    let warmed = false
    function update(now: number, reducedMotion: boolean) {
        for (const fade of fades) {
            const t = reducedMotion
                ? 1
                : Math.max(0, Math.min(1, (now - fade.start) / fade.duration))
            const eased = t * t * (3 - 2 * t)
            fade.material.opacity = fade.from + (fade.target - fade.from) * eased
            fade.material.visible = fade.material.opacity > 0 || !warmed
        }
    }
    return {
        update(now: number, reducedMotion: boolean) {
            update(now, reducedMotion)
            warmed = true
        },
        select(index: number, opacity = 0.12, duration = durationMs) {
            if (!fades.some((fade, i) => fade.target !== (i === index ? opacity : 0))) return false
            const now = performance.now()
            update(now, false)
            fades.forEach((fade, i) => {
                const target = i === index ? opacity : 0
                if (target === fade.target) return
                fade.from = fade.material.opacity
                fade.target = target
                fade.start = now
                fade.duration = duration
            })
            return true
        },
    }
}
