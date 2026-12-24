import type { ErrorEvent, ExpressionSpecification, Map } from 'maplibre-gl'
import { fadeInLayer, fadeOutAndRemove, LAYER_FADE_MS, removeIfFading } from './layer-fade'
import { fetchWithRetry } from '../data/retry'

interface GsmapFrame {
    id: string
    source: string
    start: string
    end: string
    max: number
    archive: string
    revision?: string
}
export interface GsmapManifest {
    baseUrl: string
    version: number
    encoding: string
    tileSize: number
    maxzoom: number
    frames: GsmapFrame[]
}

const transparent = 'rgba(0,0,0,0)'
const palette = [
    [0, [59, 130, 246]],
    [2, [34, 211, 238]],
    [5, [74, 222, 128]],
    [10, [250, 204, 69]],
    [20, [250, 115, 23]],
    [50, [240, 69, 69]],
] as const

function colorAt(value: number) {
    const index = palette.findIndex(([stop]) => stop >= value)
    if (index < 0) return `rgb(${palette.at(-1)![1].join(',')})`
    const [high, b] = palette[index]!
    const [low, a] = palette[Math.max(0, index - 1)]!
    const t = high === low ? 0 : (value - low) / (high - low)
    return `rgb(${a.map((channel, i) => Math.round(channel + (b[i]! - channel) * t)).join(',')})`
}

/** 数値タイルは0.01 mm/h単位。色と表示範囲だけをGPU側で変更する。 */
function rainColors(min: number, max: number): ExpressionSpecification {
    const low = Math.max(1, Math.round(min * 100))
    const high = Math.max(low, Math.round(max * 100))
    const stops: (number | string)[] = [low - 1, transparent, low, colorAt(low / 100)]
    for (const [value] of palette)
        if (value * 100 > low && value * 100 < high) stops.push(value * 100, colorAt(value))
    if (high > low) stops.push(high, colorAt(high / 100))
    stops.push(high + 1, transparent)
    return ['interpolate', ['linear'], ['elevation'], ...stops] as ExpressionSpecification
}

export async function loadGsmapManifest(signal: AbortSignal, path: string): Promise<GsmapManifest> {
    const baseUrl = new URL(path, document.baseURI)
    const response = await fetchWithRetry(new URL('manifest.json', baseUrl), signal)
    if (response.status === 404 || response.headers.get('content-type')?.includes('text/html'))
        throw new Error('この観測日の全球降水データはまだ登録されていません。')
    if (!response.ok) throw new Error(`GSMaPの観測情報を取得できませんでした (${response.status})`)
    const manifest = (await response.json()) as GsmapManifest
    if (
        manifest.version !== 2 ||
        manifest.encoding !== 'centi-mm-plus-one' ||
        !manifest.frames?.length ||
        manifest.frames.some(
            (frame) =>
                !frame.archive ||
                !Number.isFinite(frame.max) ||
                !Number.isFinite(Date.parse(frame.start)) ||
                !Number.isFinite(Date.parse(frame.end)),
        )
    )
        throw new Error('対応していないGSMaPデータです')
    return { ...manifest, baseUrl: baseUrl.href }
}

export function createGsmapLayer(
    map: Map,
    manifest: GsmapManifest,
    beforeId: string | undefined,
    signal: AbortSignal,
    initialTime?: string,
    /** false なら透明のまま作り、setShown(true) で出す */
    shown = true,
) {
    const baseUrl = new URL(manifest.baseUrl)
    const instant = initialTime ? Date.parse(initialTime) : NaN
    const initial =
        manifest.frames.find(
            (frame) => Date.parse(frame.start) <= instant && instant <= Date.parse(frame.end),
        ) ?? manifest.frames[0]!
    const toggle = document.querySelector<HTMLInputElement>('#gsmap-visible')!
    const options = document.querySelector<HTMLElement>('#gsmap-options')!
    const error = document.querySelector<HTMLParagraphElement>('#gsmap-error')!
    let min = 0,
        max = Math.max(...manifest.frames.map((frame) => frame.max)),
        opacity = 0.2
    // 時間帯は選ばせず、DPRの観測時刻を含む1時間だけを表示する。ほかの時間帯は配信データに残す。
    const id = `gsmap-${initial.id}`
    const ids = [id]
    document.querySelector('#gsmap-time')!.textContent =
        `${initial.start.slice(0, 10)} ${initial.start.slice(11, 16)}–${initial.end.slice(11, 16)} UTC`
    // 同じ時間帯の層が前の切り替えでフェードアウト中なら、先に取り除く
    removeIfFading(map, id)
    const archiveUrl = new URL(initial.archive, baseUrl)
    // タイルを作り直したとき、古いタイルがキャッシュから使われないよう版をURLに付ける
    if (initial.revision) archiveUrl.searchParams.set('v', initial.revision)
    // raster-demは数値タイルの読み込みにのみ使い、地形の起伏には適用しない。
    map.addSource(id, {
        type: 'raster-dem',
        url: `pmtiles://${archiveUrl.href}`,
        tileSize: manifest.tileSize,
        maxzoom: manifest.maxzoom,
        encoding: 'custom',
        redFactor: 65536,
        greenFactor: 256,
        blueFactor: 1,
        baseShift: 1,
        attribution:
            '<a href="https://earth.jaxa.jp/ja/data/products/precipitation/index.html" target="_blank">GSMaP / JAXA</a>',
    })
    map.addLayer(
        {
            id,
            type: 'color-relief',
            source: id,
            layout: { visibility: toggle.checked && shown ? 'visible' : 'none' },
            paint: {
                'color-relief-color': rainColors(min, max),
                // 追加したあとに、前の事例の層と重ねながら目標の不透明度までフェードさせる
                'color-relief-opacity': 0,
                'color-relief-opacity-transition': { duration: 0 },
                resampling: 'linear',
            },
        },
        beforeId,
    )
    // フェードが終わったら、不透明度のスライダーにはすぐ追従させる
    if (shown) fadeInLayer(map, id, 'color-relief-opacity', opacity, 0)
    toggle.disabled = false
    options.hidden = !toggle.checked
    // 層を描いているか。消したあとは非表示にし、見えないタイルを読まないようにする
    let drawn = shown
    const applyVisibility = () =>
        map.setLayoutProperty(id, 'visibility', toggle.checked && drawn ? 'visible' : 'none')
    const updateVisibility = () => {
        error.textContent = ''
        options.hidden = !toggle.checked
        if (toggle.checked) map.setPaintProperty(id, 'color-relief-color', rainColors(min, max))
        applyVisibility()
    }
    toggle.addEventListener('change', updateVisibility, { signal })
    const onError = (event: ErrorEvent) => {
        if (
            'sourceId' in event &&
            typeof event.sourceId === 'string' &&
            ids.includes(event.sourceId)
        )
            error.textContent = '全球降水を読み込めませんでした。ページを再読み込みしてください。'
    }
    map.on('error', onError)
    signal.addEventListener(
        'abort',
        () => {
            map.off('error', onError)
            // 事例の切り替えでは、次の事例の層と重ねながらフェードアウトさせる
            for (const id of ids)
                fadeOutAndRemove(map, id, 'color-relief-opacity', toggle.checked && drawn)
        },
        { once: true },
    )
    return {
        setRainRange(nextMin: number, nextMax: number) {
            if (nextMin === min && nextMax === max) return
            min = nextMin
            max = nextMax
            // 初回演出中も非表示の時刻レイヤーまで毎フレーム更新しない。
            if (toggle.checked) map.setPaintProperty(id, 'color-relief-color', rainColors(min, max))
        },
        setOpacity(next: number) {
            if (next === opacity) return
            opacity = next
            if (shown) map.setPaintProperty(id, 'color-relief-opacity', opacity)
        },
        /** 事例の切り替えで地球を黒く沈めている間だけ、フェードで消しておく */
        setShown(next: boolean) {
            if (next === shown) return
            shown = next
            if (shown) {
                drawn = true
                applyVisibility()
            } else
                setTimeout(() => {
                    if (shown || signal.aborted) return
                    drawn = false
                    applyVisibility()
                }, LAYER_FADE_MS)
            fadeInLayer(map, id, 'color-relief-opacity', shown ? opacity : 0, 0)
        },
    }
}
