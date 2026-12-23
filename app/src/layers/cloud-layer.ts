import type { ErrorEvent, Map } from 'maplibre-gl'
import { fadeInLayer, fadeOutAndRemove, removeIfFading } from './layer-fade'

interface CloudFrame {
    id: string
    time: string
    archive: string
    revision?: string
}
export interface CloudManifest {
    baseUrl: string
    version: number
    encoding: string
    tileSize: number
    maxzoom: number
    bounds: [number, number, number, number]
    frames: CloudFrame[]
    interpolation?: { maxGapPixels: number; maxDistanceKm: number }
}

export async function loadCloudManifest(signal: AbortSignal, path: string): Promise<CloudManifest> {
    const baseUrl = new URL(path, document.baseURI)
    const response = await fetch(new URL('manifest.json', baseUrl), { signal })
    if (response.status === 404 || response.headers.get('content-type')?.includes('text/html'))
        throw new Error('この観測日の雲データはまだ登録されていません。')
    if (!response.ok)
        throw new Error(`赤外雲画像の観測情報を取得できませんでした (${response.status})`)
    const manifest = (await response.json()) as CloudManifest
    if (
        manifest.version !== 2 ||
        manifest.encoding !== 'white-alpha' ||
        !manifest.frames?.length ||
        manifest.frames.some((frame) => !frame.archive || !Number.isFinite(Date.parse(frame.time)))
    )
        throw new Error('対応していない赤外雲画像です')
    return { ...manifest, baseUrl: baseUrl.href }
}

export function createCloudLayer(
    map: Map,
    manifest: CloudManifest,
    observation: { start: string; end: string },
    beforeId: string | undefined,
    signal: AbortSignal,
    initialTime?: string,
) {
    const baseUrl = new URL(manifest.baseUrl)
    const toggle = document.querySelector<HTMLInputElement>('#cloud-visible')!
    const error = document.querySelector<HTMLParagraphElement>('#cloud-error')!
    const midpoint = initialTime
        ? Date.parse(initialTime)
        : (Date.parse(observation.start) + Date.parse(observation.end)) / 2
    const initial = manifest.frames.reduce((best, frame) =>
        Math.abs(Date.parse(frame.time) - midpoint) < Math.abs(Date.parse(best.time) - midpoint)
            ? frame
            : best,
    )
    // 時刻は選ばせず、DPRの観測時刻に最も近い1コマだけを表示する。ほかのコマは配信データに残す。
    const id = `cloud-${initial.id}`
    const ids = [id]
    document.querySelector('#cloud-time')!.textContent =
        `${initial.time.slice(0, 10)} ${initial.time.slice(11, 16)} UTC`
    // 同じコマの層が前の切り替えでフェードアウト中なら、先に取り除く
    removeIfFading(map, id)
    const archiveUrl = new URL(initial.archive, baseUrl)
    if (initial.revision) archiveUrl.searchParams.set('v', initial.revision)
    map.addSource(id, {
        // タイルは輝度温度を不透明度に焼き込んだ白一色の画像。配色は python/scripts/merg_to_tiles.py で決める
        type: 'raster',
        url: `pmtiles://${archiveUrl.href}`,
        tileSize: manifest.tileSize,
        maxzoom: manifest.maxzoom,
        bounds: manifest.bounds,
        attribution:
            '<a href="https://gpm.nasa.gov/data/directory/ncepcpc-level-3-merged-infrared-brightness-temperatures-0" target="_blank">NOAA/NCEP/CPC · NASA GES DISC</a>',
    })
    map.addLayer(
        {
            id,
            type: 'raster',
            source: id,
            layout: { visibility: toggle.checked ? 'visible' : 'none' },
            paint: {
                // 追加したあとに、前の事例の層と重ねながら0.6までフェードさせる
                'raster-opacity': 0,
                // 欠損は透明で、色は白一色なので、補間しても欠損の縁に雲は出ない。拡大時は滑らかに見せる
                'raster-resampling': 'linear',
                // 読み込んだタイルは、0.3秒かけて切り替える
                'raster-fade-duration': 300,
            },
        },
        beforeId,
    )
    fadeInLayer(map, id, 'raster-opacity', 0.6)
    toggle.disabled = false
    const updateVisibility = () => {
        error.textContent = ''
        map.setLayoutProperty(id, 'visibility', toggle.checked ? 'visible' : 'none')
    }
    toggle.addEventListener('change', updateVisibility, { signal })
    const onError = (event: ErrorEvent) => {
        if (
            'sourceId' in event &&
            typeof event.sourceId === 'string' &&
            ids.includes(event.sourceId)
        )
            error.textContent = '赤外雲画像を読み込めませんでした。ページを再読み込みしてください。'
    }
    map.on('error', onError)
    signal.addEventListener(
        'abort',
        () => {
            map.off('error', onError)
            // 事例の切り替えでは、次の事例の層と重ねながらフェードアウトさせる
            for (const id of ids) fadeOutAndRemove(map, id, 'raster-opacity', toggle.checked)
        },
        { once: true },
    )
}
