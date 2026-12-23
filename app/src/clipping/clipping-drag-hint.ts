import type { Map } from 'maplibre-gl'

/** 掴んだ点の両側に、画面へ投影した移動方向を表示する。 */
export function createClippingDragHint(map: Map) {
    const ns = 'http://www.w3.org/2000/svg'
    const root = document.createElementNS(ns, 'svg')
    root.setAttribute(
        'class',
        'invisible opacity-0 [transition:opacity_180ms_ease-in-out,visibility_0s_linear_180ms] data-[visible=true]:visible data-[visible=true]:opacity-100 data-[visible=true]:delay-0 motion-reduce:transition-none pointer-events-none absolute inset-0 h-full w-full',
    )
    root.setAttribute('aria-hidden', 'true')
    const group = document.createElementNS(ns, 'g')
    const arrows = [-1, 1].map((sign) => {
        const arrow = document.createElementNS(ns, 'g')
        arrow.setAttribute('transform', `scale(${sign} 1)`)
        for (let i = 0; i < 3; i++) {
            const chevron = document.createElementNS(ns, 'g')
            chevron.setAttribute(
                'class',
                'motion-safe:in-data-[flow=true]:animate-clipping-drag-flow',
            )
            chevron.style.transform = `translateX(${24 + i * 12}px)`
            chevron.style.animationDelay = `${-i * 0.4}s`
            for (const [color, width] of [
                ['#0a1725', '6'],
                ['currentColor', '2.5'],
            ]) {
                const path = document.createElementNS(ns, 'path')
                path.setAttribute('d', 'M -6 -6 L 0 0 L -6 6')
                path.setAttribute('fill', 'none')
                path.setAttribute('stroke', color!)
                path.setAttribute('stroke-width', width!)
                path.setAttribute('stroke-linecap', 'round')
                path.setAttribute('stroke-linejoin', 'round')
                chevron.append(path)
            }
            arrow.append(chevron)
        }
        group.append(arrow)
        return arrow
    })
    root.append(group)
    map.getCanvasContainer().append(root)
    return {
        update(
            point: { x: number; y: number },
            axis: { x: number; y: number },
            height: boolean,
            canDecrease: boolean,
            canIncrease: boolean,
        ) {
            const canvas = map.getCanvas()
            root.setAttribute('viewBox', `0 0 ${canvas.clientWidth} ${canvas.clientHeight}`)
            group.setAttribute(
                'transform',
                `translate(${point.x} ${point.y}) rotate(${(Math.atan2(axis.y, axis.x) * 180) / Math.PI})`,
            )
            group.style.color = height ? '#fef08a' : '#a5f3fc'
            for (const [i, allowed] of [canDecrease, canIncrease].entries()) {
                arrows[i]!.setAttribute('opacity', allowed ? '1' : '0.2')
                arrows[i]!.setAttribute('data-flow', String(allowed))
            }
            root.dataset.visible = 'true'
        },
        hide() {
            root.dataset.visible = 'false'
        },
        dispose() {
            root.remove()
        },
    }
}
