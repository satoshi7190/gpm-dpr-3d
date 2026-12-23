import type { Map } from 'maplibre-gl'
import type { OutlinePoint, OutlineScreenPoint } from './clipping-outline'

/** 投影した位置に実高度の目盛りを置く。線のアニメーションとは独立して更新する。 */
export function createClippingHeightScale(
    map: Map,
    project: (point: OutlinePoint) => OutlineScreenPoint | undefined,
) {
    const ns = 'http://www.w3.org/2000/svg'
    const root = document.createElementNS(ns, 'svg')
    root.setAttribute(
        'class',
        'invisible opacity-0 [transition:opacity_180ms_ease-in-out,visibility_0s_linear_180ms] data-[visible=true]:visible data-[visible=true]:opacity-100 data-[visible=true]:delay-0 motion-reduce:transition-none pointer-events-none absolute inset-0 h-full w-full',
    )
    root.setAttribute('aria-hidden', 'true')
    const axis = document.createElementNS(ns, 'path')
    axis.setAttribute('fill', 'none')
    axis.setAttribute('stroke', '#ffffff')
    axis.setAttribute('stroke-opacity', '0.8')
    root.append(axis)
    const labels: SVGTextElement[] = []
    function label(index: number, x: number, y: number, text: string, active: boolean) {
        let node = labels[index]
        if (!node) {
            node = document.createElementNS(ns, 'text')
            node.setAttribute('font-size', '11')
            node.setAttribute('dominant-baseline', 'middle')
            node.setAttribute('stroke', '#0a1725')
            node.setAttribute('stroke-width', '3')
            node.setAttribute('stroke-linejoin', 'round')
            node.setAttribute('paint-order', 'stroke')
            labels.push(node)
            root.append(node)
        }
        node.setAttribute('x', String(x))
        node.setAttribute('y', String(y))
        node.setAttribute('fill', active ? '#fef08a' : '#ffffff')
        node.setAttribute('font-weight', active ? '600' : '400')
        node.textContent = text
        node.style.display = ''
    }
    map.getCanvasContainer().append(root)
    return {
        update(
            anchor: OutlinePoint | undefined,
            vertical: boolean,
            maxHeightKm: number,
            heightKm: number,
        ) {
            root.dataset.visible = String(Boolean(anchor))
            // フェードアウト中は最後に描いた目盛りを残す。
            if (!anchor) return
            for (const node of labels) node.style.display = 'none'
            axis.setAttribute('d', '')
            const width = map.getCanvas().clientWidth,
                height = map.getCanvas().clientHeight
            root.setAttribute('viewBox', `0 0 ${width} ${height}`)
            const at = (heightKm: number) => project({ ...anchor, heightKm })
            const inView = (p: OutlineScreenPoint | undefined) =>
                p && p.x >= 0 && p.x < width - 65 && p.y >= 10 && p.y < height - 10
            const current = at(heightKm)
            let count = 0
            if (inView(current))
                label(count++, current!.x + 16, current!.y, `${heightKm.toFixed(1)} km`, true)
            if (!vertical) return
            const bottom = at(0),
                top = at(maxHeightKm)
            if (!bottom || !top) return
            const span = Math.hypot(top.x - bottom.x, top.y - bottom.y)
            if (span < 30) return
            const step =
                [1, 2, 5, 10, 20, 50].find((km) => (span * km) / maxHeightKm >= 28) ?? maxHeightKm
            // 目盛りは細かく刻み、数字は5 kmごとの太い目盛りにだけ付ける
            const labelStep = Math.max(5, step)
            let path = `M ${bottom.x} ${bottom.y} L ${top.x} ${top.y}`
            let previousLabel: OutlineScreenPoint | undefined
            for (let km = 0; km <= maxHeightKm; km += step) {
                const point = at(km)
                if (!inView(point)) continue
                const major = km % labelStep === 0
                path += major
                    ? ` M ${point!.x - 6} ${point!.y} h 16`
                    : ` M ${point!.x - 3} ${point!.y} h 8`
                if (!major) continue
                if (
                    inView(current) &&
                    Math.hypot(point!.x - current!.x, point!.y - current!.y) < 24
                )
                    continue
                if (
                    previousLabel &&
                    Math.hypot(point!.x - previousLabel.x, point!.y - previousLabel.y) < 24
                )
                    continue
                label(count++, point!.x + 16, point!.y, `${km} km`, false)
                previousLabel = point
            }
            axis.setAttribute('d', path)
        },
        dispose() {
            root.remove()
        },
    }
}
