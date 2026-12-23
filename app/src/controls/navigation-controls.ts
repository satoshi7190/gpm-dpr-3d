import type { Map } from 'maplibre-gl'

export function bindNavigationControls(map: Map, signal: AbortSignal) {
    const zoomIn = document.querySelector<HTMLButtonElement>('#zoom-in')!
    const zoomOut = document.querySelector<HTMLButtonElement>('#zoom-out')!
    const compass = document.querySelector<HTMLButtonElement>('#compass')!
    const needle = document.querySelector<SVGSVGElement>('#compass-needle')!
    const listen = { signal }

    function update() {
        const zoom = map.getZoom()
        zoomIn.disabled = zoom >= map.getMaxZoom() - 1e-6
        zoomOut.disabled = zoom <= map.getMinZoom() + 1e-6
        const bearing = map.getBearing()
        needle.style.transform = `rotate(${-bearing}deg)`
        const degrees = (Math.round(bearing) + 360) % 360
        compass.setAttribute('aria-label', `北向きに戻す。今の方位は${degrees}度`)
    }
    function zoomBy(delta: number) {
        const zoom = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), map.getZoom() + delta))
        map.stop()
        map.zoomTo(zoom, { duration: 300 })
    }
    zoomIn.addEventListener('click', () => zoomBy(0.5), listen)
    zoomOut.addEventListener('click', () => zoomBy(-0.5), listen)
    compass.addEventListener(
        'click',
        () => {
            map.stop()
            map.resetNorth({ duration: 350 })
        },
        listen,
    )
    map.on('zoom', update)
    map.on('rotate', update)
    compass.disabled = false
    update()
    signal.addEventListener(
        'abort',
        () => {
            map.off('zoom', update)
            map.off('rotate', update)
            zoomIn.disabled = zoomOut.disabled = compass.disabled = true
        },
        { once: true },
    )
}
