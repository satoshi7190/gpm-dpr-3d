import type { Map, MapMouseEvent, MapWheelEvent } from 'maplibre-gl'
import {
    DRAG_PITCH_DEGREES_PER_PIXEL,
    DRAG_ROTATE_DEGREES_PER_PIXEL,
    ROTATION_INERTIA_CONFIG,
} from '../../config/map-config'

type Sample = { time: number; bearing: number; pitch: number }

/** マウスの移動量に応じて方位と傾きを変える。ふつうの左ドラッグでのパンは、標準の処理に任せる。 */
export function configureMouseDragRotation(map: Map) {
    const canvas = map.getCanvas()
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
    let drag: { x: number; y: number; buttons: number; samples: Sample[] } | undefined
    let coasting = false
    let suppressClick = false
    let disposed = false

    function stopInertia() {
        if (!coasting) return
        coasting = false
        map.stop()
    }
    function cancel() {
        drag = undefined
        stopInertia()
    }
    function moved() {
        coasting = false
    }
    function visibility() {
        if (document.hidden) cancel()
    }
    function keydown(event: KeyboardEvent) {
        if (event.key === 'Escape') cancel()
    }
    const clampPitch = (pitch: number) =>
        Math.max(map.getMinPitch(), Math.min(85, map.getMaxPitch(), pitch))

    function down(event: MapMouseEvent) {
        const original = event.originalEvent
        if (original.target !== canvas) return
        cancel()
        suppressClick = false
        if (
            original.button !== 1 &&
            original.button !== 2 &&
            !(original.button === 0 && (original.shiftKey || original.ctrlKey))
        )
            return
        // DOMのpreventDefaultだけではShift+左ドラッグの標準パンは止まらない。
        event.preventDefault()
        original.preventDefault()
        map.stop()
        suppressClick = true
        drag = {
            x: original.clientX,
            y: original.clientY,
            buttons: original.button === 1 ? 4 : original.button === 2 ? 2 : 1,
            samples: [{ time: performance.now(), bearing: 0, pitch: 0 }],
        }
    }
    function end(event: MouseEvent) {
        if (!drag || event.buttons & drag.buttons) return
        const samples = drag.samples
        drag = undefined
        if (disposed || reducedMotion.matches || samples.length < 2) return
        const now = performance.now()
        const first = samples[0]!,
            last = samples.at(-1)!
        const config = ROTATION_INERTIA_CONFIG
        if (now - last.time > config.sampleWindow) return
        const elapsed = Math.max(8, now - first.time)
        const speed = (delta: number, limit: number) =>
            Math.max(-limit, Math.min(limit, (delta * 1000) / elapsed))
        const remaining = Math.exp(-config.duration / config.timeConstant)
        const distance = (config.timeConstant / 1000) * (1 - remaining)
        const bearingDelta = speed(last.bearing - first.bearing, config.maxBearingSpeed) * distance
        const pitch = clampPitch(
            map.getPitch() + speed(last.pitch - first.pitch, config.maxPitchSpeed) * distance,
        )
        if (Math.abs(bearingDelta) < 0.05 && Math.abs(pitch - map.getPitch()) < 0.05) return
        coasting = true
        map.easeTo(
            {
                bearing: map.getBearing() + bearingDelta,
                pitch,
                duration: config.duration,
                easing: (t) =>
                    (1 - Math.exp((-t * config.duration) / config.timeConstant)) / (1 - remaining),
            },
            { originalEvent: event },
        )
    }
    function move(event: MouseEvent) {
        if (!drag) return
        if (!(event.buttons & drag.buttons)) {
            cancel()
            return
        }
        const dx = event.clientX - drag.x
        const dy = event.clientY - drag.y
        drag.x = event.clientX
        drag.y = event.clientY
        if (!dx && !dy) return
        event.preventDefault()
        const bearingDelta = dx * DRAG_ROTATE_DEGREES_PER_PIXEL
        const pitch = clampPitch(map.getPitch() - dy * DRAG_PITCH_DEGREES_PER_PIXEL)
        const previous = drag.samples.at(-1)!
        const now = performance.now()
        // 方位角の±180度の折り返しと、ピッチ上限での余分な入力を速度に混ぜない。
        drag.samples.push({
            time: now,
            bearing: previous.bearing + bearingDelta,
            pitch: previous.pitch + pitch - map.getPitch(),
        })
        while (
            drag.samples.length > 2 &&
            drag.samples[1]!.time < now - ROTATION_INERTIA_CONFIG.sampleWindow
        )
            drag.samples.shift()
        map.jumpTo(
            {
                bearing: map.getBearing() + bearingDelta,
                pitch,
            },
            { originalEvent: event },
        )
    }
    function click(event: MapMouseEvent) {
        if (!suppressClick && !event.originalEvent.shiftKey && !event.originalEvent.ctrlKey) return
        event.preventDefault()
        event.originalEvent.preventDefault()
        suppressClick = false
    }
    function wheel(event: MapWheelEvent) {
        if (!drag) {
            stopInertia()
            return
        }
        event.preventDefault()
        event.originalEvent.preventDefault()
    }
    function contextMenu(event: MouseEvent) {
        // mouseup の後に contextmenu が起きるブラウザーでも、メニューを開かない。
        event.preventDefault()
    }
    function auxClick(event: MouseEvent) {
        if (event.button === 1) event.preventDefault()
    }
    function dispose() {
        if (disposed) return
        disposed = true
        cancel()
        map.off('mousedown', down)
        map.off('click', click)
        map.off('wheel', wheel)
        map.off('moveend', moved)
        map.off('remove', dispose)
        canvas.removeEventListener('contextmenu', contextMenu)
        canvas.removeEventListener('auxclick', auxClick)
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', end)
        window.removeEventListener('blur', cancel)
        window.removeEventListener('pointerdown', cancel, true)
        window.removeEventListener('keydown', keydown)
        document.removeEventListener('visibilitychange', visibility)
        reducedMotion.removeEventListener('change', cancel)
    }
    map.on('mousedown', down)
    map.on('click', click)
    map.on('wheel', wheel)
    map.on('moveend', moved)
    map.on('remove', dispose)
    canvas.addEventListener('contextmenu', contextMenu)
    canvas.addEventListener('auxclick', auxClick)
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', end)
    window.addEventListener('blur', cancel)
    window.addEventListener('pointerdown', cancel, true)
    window.addEventListener('keydown', keydown)
    document.addEventListener('visibilitychange', visibility)
    reducedMotion.addEventListener('change', cancel)
    return dispose
}
