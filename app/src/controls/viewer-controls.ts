import type { OrbitManifest } from '../data/orbit-data'
import type { OrbitProgress, VolumeSettings } from '../data/volume-types'
import { bindPrecipitationRange } from '../data/precipitation-range'
import { prepareHeightIntro } from './height-intro'
import { updateFill } from './fill-slider'
import { isCategoryVariable, manifestVariable } from '../config/dpr-variable'

export interface ViewerActions {
    update(settings: Omit<VolumeSettings, 'clipping'>, visible: boolean): void
    setRainRange(min: number, max: number): void
    setPhaseVisible(visible: [boolean, boolean, boolean]): void
    prepareHeightAnimation(target: number): Promise<boolean>
    setExaggeration(height: number): void
    setScanProgress(progress: number): void
    revealGuides(progress: number): void
    guidesShown(): number
    finishHeightAnimation(): void
    retry(): void
}

export function bindViewerControls(
    manifest: OrbitManifest,
    getLayer: () => ViewerActions,
    signal: AbortSignal,
) {
    let variable = manifestVariable(manifest)
    let rangeController = new AbortController()
    signal.addEventListener('abort', () => rangeController.abort(), { once: true })
    const bindRange = () =>
        bindPrecipitationRange(
            manifest.max,
            (min, max) => getLayer().setRainRange(min, max),
            rangeController.signal,
            variable,
        )
    let rainRange = bindRange()
    // 雨と雪の表示の種類の切り替え。変数や事例を切り替えても、選んだ種類は残す
    const phaseInputs = Array.from(
        document.querySelectorAll<HTMLInputElement>('input[name="phase-visible"]'),
    )
    const applyPhaseVisible = () => {
        const [rain, mixed, snow] = phaseInputs.map((input) => input.checked)
        getLayer().setPhaseVisible([rain ?? true, mixed ?? true, snow ?? true])
    }
    for (const input of phaseInputs) input.addEventListener('change', applyPhaseVisible, { signal })
    const opacity = document.querySelector<HTMLInputElement>('#opacity')!
    const exaggeration = document.querySelector<HTMLInputElement>('#exaggeration')!
    const retry = document.querySelector<HTMLButtonElement>('#retry-tiles')!
    const displayControls = document.querySelector<HTMLFieldSetElement>('#display-controls')!
    const heightControls = document.querySelector<HTMLFieldSetElement>('#height-controls')!
    // 降水が今どこまで出ているか。0で全部隠れ、1で全部出ている
    let shown = 1
    /** 出現の演出の1コマ。高さ・走査の進み・凡例の範囲をそろえて動かす */
    const applyIntroFrame = (height: number, progress: number) => {
        shown = progress
        document.querySelector('#exaggeration-value')!.textContent =
            `${Number(height.toFixed(1))}倍`
        getLayer().setExaggeration(height)
        getLayer().setScanProgress(progress)
        rainRange.setIntroProgress(progress)
    }
    // 出現の演出は、起動時のほか、事例を切り替えたあとにもやり直す。
    // やり直すたびに作り直し、前の演出の操作の監視は止める
    let introController = new AbortController()
    signal.addEventListener('abort', () => introController.abort(), { once: true })
    const createHeightIntro = () =>
        prepareHeightIntro(
            exaggeration,
            document.querySelector<HTMLElement>('#height-intro-hint')!,
            applyIntroFrame,
            () => {
                if (!signal.aborted) rainRange.setIntroProgress(1)
                getLayer().finishHeightAnimation()
            },
            introController.signal,
        )
    let heightIntro = createHeightIntro()
    if (heightIntro.pending()) rainRange.setIntroProgress(0, false)
    // 引っ込める直前の高さ。次の出現の演出は、この高さまで伸ばす
    let retractedFrom: number | undefined
    let retractFrame = 0
    // 引っ込める途中でやり直すとき、前の待ちを終わらせる
    let finishRetract: (() => void) | undefined
    const time = (value: string) => value.replace('T', ' ').replace('Z', '')
    const observation = document.querySelector<HTMLElement>('#observation')!
    const showObservation = () => {
        observation.textContent = `${time(manifest.time.start)} — ${manifest.time.end.slice(11, 19)} UTC`
    }
    showObservation()

    function report(progress: OrbitProgress) {
        document.querySelector('#tile-error')!.textContent = progress.errors
            ? `${progress.errors} 領域を読み込めませんでした。`
            : ''
        retry.hidden = progress.errors === 0
    }

    function updateControls() {
        const settings = {
            reflectivity: variable === 'zFactorFinal',
            phase: isCategoryVariable(variable),
            precipType: variable === 'precipType',
            threshold: rainRange.values().min,
            maxRain: rainRange.values().max,
            opacity: Number(opacity.value) / 100,
            exaggeration: Number(exaggeration.value),
            maxHeight: manifest.maxHeight,
            keepSurface: true,
        }
        document.querySelector('#opacity-value')!.textContent = `${opacity.value}%`
        document.querySelector('#exaggeration-value')!.textContent = `${settings.exaggeration}倍`
        getLayer().update(settings, true)
        shown = heightIntro.pending() ? 0 : 1
        getLayer().setScanProgress(shown)
    }
    const listen = { signal }
    displayControls.addEventListener('input', updateControls, listen)
    heightControls.addEventListener('input', updateControls, listen)
    retry.addEventListener('click', () => getLayer().retry(), listen)
    displayControls.disabled = false
    heightControls.disabled = false
    return {
        report,
        update: updateControls,
        setManifest(next: OrbitManifest) {
            heightIntro.cancel()
            rangeController.abort()
            rangeController = new AbortController()
            manifest = next
            variable = manifestVariable(manifest)
            showObservation()
            rainRange = bindRange()
            updateControls()
        },
        async startIntro(onStart: (startData: () => void) => void = (startData) => startData()) {
            if (signal.aborted) return
            if (!heightIntro.pending()) {
                onStart(() => {})
                return
            }
            const ready = await getLayer().prepareHeightAnimation(heightIntro.target)
            if (signal.aborted) return
            if (!ready) heightIntro.cancel()
            // 先読み後にカメラを開始し、降水の開始タイミングはカメラ側から受け取る。
            onStart(() => {
                if (ready && !signal.aborted) heightIntro.start()
            })
        },
        cancelIntro() {
            heightIntro.cancel()
        },
        /**
         * 出現の演出を逆に再生して、3Dの降水を引っ込める。
         * 高さを1倍まで縮め、観測帯を走査線のように消す。動きを減らす設定では何もしない
         */
        retract(duration = 900) {
            // 演出の途中で呼ばれたら、今出ているところから続けて引っ込める
            const startShown = shown
            const startGuides = getLayer().guidesShown()
            heightIntro.cancel()
            cancelAnimationFrame(retractFrame)
            finishRetract?.()
            finishRetract = undefined
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden)
                return Promise.resolve()
            const from = retractedFrom ?? Number(exaggeration.value)
            const to = Number(exaggeration.min)
            retractedFrom = from
            const length = duration * Math.max(startShown, startGuides)
            return new Promise<void>((resolve) => {
                finishRetract = resolve
                const start = performance.now()
                const animate = (now: number) => {
                    if (signal.aborted) return resolve()
                    const progress = length > 0 ? Math.min(1, (now - start) / length) : 1
                    // 出現の演出の動きを、そのまま逆にたどる
                    const remaining = 1 - progress ** 3
                    const eased = startShown * remaining
                    const height = to + (from - to) * eased
                    exaggeration.value = String(Math.round(height * 10) / 10)
                    updateFill(exaggeration)
                    applyIntroFrame(height, eased)
                    // 軌道の輪郭も、降水と一緒に走査を逆にたどって消す
                    getLayer().revealGuides(startGuides * remaining)
                    if (progress < 1) retractFrame = requestAnimationFrame(animate)
                    else {
                        retractFrame = 0
                        resolve()
                    }
                }
                animate(start)
            })
        },
        /** 引っ込めたあと、新しい層を隠したまま、次の出現の演出を用意する */
        rearmIntro() {
            cancelAnimationFrame(retractFrame)
            retractFrame = 0
            if (retractedFrom === undefined) return
            introController.abort()
            introController = new AbortController()
            exaggeration.value = String(retractedFrom)
            retractedFrom = undefined
            heightIntro = createHeightIntro()
            if (heightIntro.pending()) rainRange.setIntroProgress(0, false)
            updateControls()
        },
    }
}
