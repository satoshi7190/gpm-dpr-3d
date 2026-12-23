import type { Map } from 'maplibre-gl'
import type { ClippingSelection } from './volume-clipping'
import type { TrackLimits } from './track-clipping'
import { createInteractionQuality } from '../controls/interaction-quality'
import { createClippingDragHint } from './clipping-drag-hint'
import { createClippingHoverHint } from './clipping-hover-hint'

import type { OutlineHit, OutlineScreenPoint } from './clipping-outline'

type ClippingLayer = {
    clippingLimits: TrackLimits
    setClipping(selection: ClippingSelection): void
    setClippingInteracting(active: boolean): void
    setClippingFaceHover(hit?: OutlineHit, dragging?: boolean): void
    pickClippingOutline(x: number, y: number, tolerance?: number): OutlineHit | undefined
    projectClippingDrag(hit: OutlineHit, deltaKm: number): OutlineScreenPoint | undefined
}

/** 観測幅は両端面を、高度は上面を掴んで動かす。 */
export function bindClippingControls(
    map: Map,
    layer: ClippingLayer,
    maxHeightKm: number,
    signal: AbortSignal,
) {
    type Direction = ClippingSelection['direction']
    const heightLimit = Math.floor(maxHeightKm * 10) / 10
    const { minKm, maxKm } = layer.clippingLimits
    const boundaries = { min: minKm, max: maxKm }
    let selectedBoundary: 'min' | 'max' = 'min'
    let heightPosition = heightLimit
    const currentPosition = () =>
        direction === 'vertical' ? boundaries[selectedBoundary] : heightPosition
    let direction: Direction = 'vertical'
    let enabled = false
    let frame = 0
    let pending: PointerEvent | undefined
    let drag:
        | {
              id: number
              x: number
              y: number
              position: number
              point: OutlineScreenPoint
              hit: OutlineHit
          }
        | undefined
    const quality = createInteractionQuality((active) => layer.setClippingInteracting(active))
    const canvas = map.getCanvas()
    const container = map.getContainer()
    const dragHint = createClippingDragHint(map)
    const hoverHint = createClippingHoverHint(map)
    function setFaceHover(hit?: OutlineHit, dragging = false) {
        layer.setClippingFaceHover(hit, dragging)
        hoverHint.update(hit)
    }
    let hovering = false
    let suppressClick = false
    const originalCursor = canvas.style.cursor
    // 掴める面の上では開いた手、ドラッグ中は握った手にする。地図の上は通常の矢印のまま。
    const setCursor = () => {
        canvas.style.cursor = drag ? 'grabbing' : hovering ? 'grab' : originalCursor
        container.toggleAttribute('data-clipping-dragging', Boolean(drag))
    }
    function hitAt(event: { clientX: number; clientY: number; pointerType?: string }) {
        const rect = canvas.getBoundingClientRect()
        return layer.pickClippingOutline(
            ((event.clientX - rect.left) * canvas.clientWidth) / rect.width,
            ((event.clientY - rect.top) * canvas.clientHeight) / rect.height,
            event.pointerType === 'touch' ? 14 : 8,
        )
    }

    const range = () =>
        direction === 'vertical'
            ? selectedBoundary === 'min'
                ? ([minKm, boundaries.max - 1] as const)
                : ([boundaries.min + 1, maxKm] as const)
            : ([0.1, heightLimit] as const)
    function commit() {
        setCursor()
        const common = { enabled }
        layer.setClipping(
            direction === 'vertical'
                ? { ...common, direction, minKm: boundaries.min, maxKm: boundaries.max }
                : { ...common, direction, heightKm: heightPosition },
        )
        updateDragHint()
    }
    function setBoundary(next: number) {
        const [min, max] = range()
        const rounded = Math.max(min, Math.min(max, Math.round(next * 10) / 10))
        if (!Number.isFinite(rounded) || rounded === currentPosition()) return
        if (direction === 'vertical') boundaries[selectedBoundary] = rounded
        else heightPosition = rounded
        quality.update()
        commit()
    }
    function project(position: number) {
        return drag ? layer.projectClippingDrag(drag.hit, position - drag.position) : undefined
    }
    function dragAxis() {
        if (!drag) return undefined
        const [min, max] = range()
        const before = project(Math.max(min, drag.position - 0.5))
        const after = project(Math.min(max, drag.position + 0.5))
        if (!before || !after) return undefined
        const x = after.x - before.x,
            y = after.y - before.y,
            length = Math.hypot(x, y)
        // 真上から高度を操作するときも、ドラッグの向きと矢印の上下をそろえる。
        if (direction === 'horizontal' && length < 0.5) return { x: 0, y: -1, fallback: true }
        return length < 0.01 ? undefined : { x: x / length, y: y / length, fallback: false }
    }
    function updateDragHint() {
        const axis = dragAxis()
        if (!drag || !axis) {
            dragHint.hide()
            return
        }
        const position = currentPosition()
        const point = axis.fallback
            ? { x: drag.point.x, y: drag.point.y - (position - drag.position) * 20 }
            : project(position)
        if (!point) {
            dragHint.hide()
            return
        }
        const [min, max] = range()
        dragHint.update(point, axis, direction === 'horizontal', position > min, position < max)
    }
    function updateDrag() {
        frame = 0
        const event = pending
        pending = undefined
        if (!event) return
        if (!drag) {
            const hit =
                !event.buttons && !event.shiftKey && !event.ctrlKey && !map.isMoving()
                    ? hitAt(event)
                    : undefined
            hovering = Boolean(hit)
            setFaceHover(hit)
            setCursor()
            return
        }
        const dx = event.clientX - drag.x,
            dy = event.clientY - drag.y
        const [min, max] = range()
        const axis = dragAxis()
        if (!axis) return
        // 真上では高度軸がほぼ点になるため、上下20pxを1kmとして操作する。
        if (axis.fallback) {
            setBoundary(drag.position - dy / 20)
            return
        }
        const ux = axis.x,
            uy = axis.y
        const target = (drag.point.x + dx) * ux + (drag.point.y + dy) * uy
        let next = currentPosition()
        // 軌道上の位置は固定したまま、画面に投影した移動軸に沿って位置を逆算する。
        for (let i = 0; i < 8; i++) {
            const p = project(next)
            const lo = Math.max(min, next - 0.1),
                hi = Math.min(max, next + 0.1)
            const a = project(lo),
                b = project(hi)
            if (!p || !a || !b) break
            const slope = ((b.x - a.x) * ux + (b.y - a.y) * uy) / (hi - lo)
            if (Math.abs(slope) < 0.01) break
            const error = target - p.x * ux - p.y * uy
            if (Math.abs(error) < 0.1) break
            next = Math.max(min, Math.min(max, next + error / slope))
        }
        setBoundary(next)
    }
    function finish() {
        if (frame) cancelAnimationFrame(frame)
        updateDrag()
        const id = drag?.id
        drag = undefined
        dragHint.hide()
        if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
        hovering = false
        setFaceHover()
        quality.end()
        setCursor()
    }
    const listen = { signal }
    const capture = { signal, capture: true }
    canvas.addEventListener(
        'pointerdown',
        (event) => {
            // 面を掴んでいる間に2本目の指が触れたら、面を離して地図のピンチに譲る
            if (drag && event.pointerType === 'touch' && !event.isPrimary) {
                finish()
                suppressClick = false
                return
            }
            if (drag || !event.isPrimary || event.button !== 0 || event.shiftKey || event.ctrlKey)
                return
            suppressClick = false
            const hit = hitAt(event)
            if (!hit) return
            const point = layer.projectClippingDrag(hit, 0)
            if (!point) return
            if (frame) cancelAnimationFrame(frame)
            frame = 0
            pending = undefined
            event.preventDefault()
            event.stopImmediatePropagation()
            map.stop()
            direction = hit.direction
            enabled = true
            if (hit.direction === 'vertical' && hit.boundary) selectedBoundary = hit.boundary
            setFaceHover(hit, true)
            drag = {
                id: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                position: currentPosition(),
                point,
                hit,
            }
            suppressClick = true
            canvas.focus({ preventScroll: true })
            canvas.setPointerCapture(event.pointerId)
            quality.begin()
            commit()
        },
        capture,
    )
    canvas.addEventListener(
        'pointermove',
        (event) => {
            if (drag && drag.id !== event.pointerId) return
            if (drag) {
                event.preventDefault()
                event.stopImmediatePropagation()
            }
            pending = event
            if (!frame) frame = requestAnimationFrame(updateDrag)
        },
        capture,
    )
    canvas.addEventListener(
        'pointerleave',
        () => {
            if (drag) return
            if (frame) cancelAnimationFrame(frame)
            frame = 0
            pending = undefined
            hovering = false
            setFaceHover()
            setCursor()
        },
        listen,
    )
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
        canvas.addEventListener(
            type,
            (event) => {
                if (drag?.id !== event.pointerId) return
                event.stopImmediatePropagation()
                if (type === 'pointerup') pending = event
                finish()
                // 離した位置に断面があれば、掴んだ濃さからホバーの濃さへ戻す。
                if (type === 'pointerup' && event.pointerType !== 'touch') {
                    pending = event
                    updateDrag()
                }
            },
            capture,
        )
    canvas.addEventListener(
        'dblclick',
        (event) => {
            if (event.button !== 0 || event.shiftKey || event.ctrlKey || !hitAt(event)) return
            event.preventDefault()
            event.stopImmediatePropagation()
            clearClipping()
        },
        capture,
    )
    for (const type of ['mousedown', 'click'] as const)
        canvas.addEventListener(
            type,
            (event) => {
                if (!suppressClick || event.button !== 0 || event.shiftKey || event.ctrlKey) return
                event.preventDefault()
                event.stopImmediatePropagation()
            },
            capture,
        )
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const)
        canvas.addEventListener(
            type,
            (event) => {
                if (!drag && !suppressClick) return
                event.stopImmediatePropagation()
            },
            capture,
        )
    function clearClipping() {
        finish()
        enabled = false
        commit()
    }
    canvas.addEventListener(
        'keydown',
        (event) => {
            if (!enabled || drag) return
            const step = (direction === 'vertical' ? 1 : 0.1) * (event.shiftKey ? 10 : 1)
            const delta =
                event.key === 'ArrowUp' || event.key === 'ArrowRight'
                    ? step
                    : event.key === 'ArrowDown' || event.key === 'ArrowLeft'
                      ? -step
                      : 0
            if (!delta) return
            event.preventDefault()
            event.stopImmediatePropagation()
            setBoundary(currentPosition() + delta)
        },
        capture,
    )
    window.addEventListener(
        'keydown',
        (event) => {
            if (event.key !== 'Escape') return
            if (drag) finish()
            else if (event.target === canvas) clearClipping()
        },
        listen,
    )
    window.addEventListener('blur', finish, listen)
    map.on('movestart', finish)
    map.on('resize', finish)
    signal.addEventListener(
        'abort',
        () => {
            finish()
            quality.dispose()
            dragHint.dispose()
            hoverHint.dispose()
            map.off('movestart', finish)
            map.off('resize', finish)
            canvas.style.cursor = originalCursor
        },
        { once: true },
    )
    commit()
}
