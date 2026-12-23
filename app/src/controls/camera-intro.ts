import type { Map } from 'maplibre-gl'
import { ORBIT_REVEAL_CONFIG } from '../config/map-config'

/** 少し引いて視点を傾け、ズームインしながら水平へ戻す。 */
export function prepareCameraIntro(map: Map, signal: AbortSignal) {
    const target = {
        center: map.getCenter(),
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
        roll: map.getRoll(),
    }
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const animate = !reducedMotion.matches && !document.hidden && !signal.aborted

    const listeners = new AbortController()
    let done = false
    let started = false
    let moving = false
    let complete: ((arrived: boolean) => void) | undefined
    let startData: (() => void) | undefined
    let dataStarted = false
    const configuredProgress = ORBIT_REVEAL_CONFIG.startAtCameraProgress
    const dataStartProgress = Number.isFinite(configuredProgress)
        ? Math.max(0, Math.min(1, configuredProgress))
        : 0
    function revealData() {
        if (done || dataStarted || signal.aborted) return
        dataStarted = true
        startData?.()
    }
    function finish(arrived: boolean) {
        if (done) return
        if (arrived) revealData()
        done = true
        listeners.abort()
        map.off('moveend', arrive)
        if (moving && !arrived) map.stop()
        moving = false
        // 中断したあとの操作に、導入演出で付けた傾きを残さない。
        if (!arrived && animate) map.jumpTo({ roll: target.roll })
        complete?.(arrived)
    }
    const arrive = () => finish(true)
    const cancel = () => finish(false)
    // 地図操作や操作パネルへの入力を、導入アニメーションより優先する。
    for (const type of ['pointerdown', 'wheel', 'keydown', 'blur'])
        window.addEventListener(type, cancel, {
            signal: listeners.signal,
            capture: true,
            passive: true,
        })
    document.addEventListener(
        'visibilitychange',
        () => {
            if (document.hidden) cancel()
        },
        { signal: listeners.signal },
    )
    reducedMotion.addEventListener('change', cancel, { signal: listeners.signal })
    signal.addEventListener('abort', cancel, { once: true, signal: listeners.signal })

    return {
        start(onComplete: (arrived: boolean) => void, onDataStart: () => void = () => {}) {
            if (started) return
            started = true
            if (done || signal.aborted) {
                onComplete(false)
                return
            }
            complete = onComplete
            startData = onDataStart
            if (!animate) {
                finish(!document.hidden)
                return
            }
            // 終点の視点でデータを先読みし、開始直前にだけ引いた位置へ移す。
            // jumpToのmoveendを到着と誤認しないよう、リスナーはこの後に登録する。
            map.jumpTo({
                ...target,
                zoom: Math.max(map.getMinZoom(), target.zoom - 1.2),
                roll: target.roll - 20,
            })
            moving = true
            map.once('moveend', arrive)
            if (dataStartProgress === 0) revealData()
            map.easeTo({
                ...target,
                duration: 1200,
                easing: (t) => {
                    if (t >= dataStartProgress) revealData()
                    return 1 - (1 - t) ** 3
                },
            })
        },
    }
}
