import {
    BufferAttribute,
    DataTexture,
    Float32BufferAttribute,
    FloatType,
    RGFormat,
    Vector2,
} from 'three'
import type { BufferGeometry, WebGLProgramParametersWithUniforms } from 'three'
import { mercatorY } from '../geo/map-coordinates'
import { ORBIT_REVEAL_CONFIG } from '../config/map-config'
import type { GridBounds } from '../clipping/volume-clipping'
import type { createTrackProjection, TrackField } from '../clipping/track-clipping'

/** 軌道に沿う距離場は読み込み時に一度だけ作り、演出中は先端位置だけ変える。 */
export function createTrackTexture(field?: TrackField) {
    const size = field?.size ?? 1
    const values = new Float32Array(size * size * 2)
    if (field)
        for (let i = 0; i < field.values.length; i++) {
            values[i * 2] = field.values[i]!
            values[i * 2 + 1] = field.alongValues[i]!
        }
    const texture = new DataTexture(values, size, size, RGFormat, FloatType)
    texture.needsUpdate = true
    return texture
}

export function createOrbitReveal(
    track?: ReturnType<typeof createTrackProjection>,
    startRatio = ORBIT_REVEAL_CONFIG.startRatio,
) {
    const normalizedStart = Number.isFinite(startRatio) ? Math.max(0, Math.min(1, startRatio)) : 0
    const uniforms = {
        scanActive: { value: false },
        scanFront: { value: 0 },
        scanFeather: { value: 20 },
        // 観測帯の輪郭を出す先端。ふだんは降水の走査と同じに動かす。
        // 事例の切り替えでは、降水より先に輪郭だけを軌道に沿って出す
        guideActive: { value: false },
        guideFront: { value: 0 },
    }
    // true のあいだ、輪郭は降水の走査と切り離して revealGuides で動かす
    let guidesDetached = false
    let progress = 1,
        start = 0,
        end = track?.lengthKm ?? 1
    const sliceCount = 48
    const guideCache = new WeakMap<BufferGeometry, { position: BufferAttribute; version: number }>()
    function setProgress(value: number) {
        progress = Math.max(0, Math.min(1, value))
        uniforms.scanActive.value = Boolean(track && progress < 1)
        // 表示用の断面を一枚ずつ積み上げる。開始前は画面外を含めて全て隠す。
        const completed = Math.ceil(progress * sliceCount)
        uniforms.scanFront.value =
            completed === 0 ? -1 : start + ((end - start) * completed) / sliceCount
        if (!guidesDetached) {
            uniforms.guideActive.value = uniforms.scanActive.value
            uniforms.guideFront.value = uniforms.scanFront.value
        }
    }
    /** 輪郭だけを、軌道の始めから終わりまで順に出す。0で全部隠し、1で全部出す */
    function revealGuides(value: number) {
        guidesDetached = true
        const shown = Math.max(0, Math.min(1, value))
        uniforms.guideActive.value = Boolean(track && shown < 1)
        uniforms.guideFront.value = shown <= 0 ? -1 : (track?.lengthKm ?? 1) * shown
    }
    return {
        uniforms,
        setProgress,
        revealGuides,
        /** 軌道に沿う距離が alongKm 以上の降水が、まだすべて隠れているか。距離場の丸めの分だけ余裕を持たせる */
        hidesFrom(alongKm: number) {
            return uniforms.scanActive.value && alongKm > uniforms.scanFront.value + 0.01
        },
        updateGuide(geometry: BufferGeometry, origin: [number, number]) {
            // 軌道に沿う距離は、走査の演出の間しか使わない。頂点ごとに軌道へ投影するのは重く、
            // 事例の切り替えのたびに止まる原因になるため、演出が動いているときだけ計算する
            // 走査が始まる前は先端が -1 で、輪郭はどの距離でもすべて隠れるので、まだ計算しない。
            // こうすると、事例の切り替えで飛んでいる途中に新しい層を隠しても、カメラの動きが止まらない
            if (!uniforms.guideActive.value || uniforms.guideFront.value < 0) return
            const position = geometry.getAttribute('position')
            if (!(position instanceof BufferAttribute)) return
            const cached = guideCache.get(geometry)
            if (cached?.position === position && cached.version === position.version) return
            const along = new Float32Array(position.count)
            const count = Math.min(
                position.count,
                geometry.drawRange.start + geometry.drawRange.count,
            )
            for (let i = geometry.drawRange.start; track && i < count; i++)
                along[i] = track.project(
                    position.getX(i) + origin[0],
                    position.getY(i) + origin[1],
                ).alongKm
            geometry.setAttribute('scanAlongKm', new Float32BufferAttribute(along, 1))
            guideCache.set(geometry, { position, version: position.version })
        },
        compileGuide(shader: WebGLProgramParametersWithUniforms) {
            Object.assign(shader.uniforms, uniforms)
            shader.vertexShader = (
                'attribute float scanAlongKm;\nvarying float guideAlongKm;\n' + shader.vertexShader
            ).replace(
                '#include <begin_vertex>',
                '#include <begin_vertex>\nguideAlongKm = scanAlongKm;',
            )
            shader.fragmentShader = (
                'uniform bool guideActive;\nuniform float guideFront;\nvarying float guideAlongKm;\n' +
                shader.fragmentShader
            ).replace(
                'void main() {',
                'void main() {\nif (guideActive && guideAlongKm >= guideFront) discard;',
            )
        },
        prepare(isVisible: (longitude: number, latitude: number) => boolean, across: number[]) {
            if (!track) return
            let first = Infinity,
                last = -Infinity
            // 全周回は走査せず、いま画面に入っている観測帯だけを走査する。
            for (let i = 0; i <= 1000; i++) {
                const along = (track.lengthKm * i) / 1000
                if (
                    across.some((km) => {
                        const point = track.offset(along, km)
                        return isVisible(point.longitude, point.latitude)
                    })
                ) {
                    first = Math.min(first, along)
                    last = Math.max(last, along)
                }
            }
            const margin = track.lengthKm / 1000
            const visibleStart = Number.isFinite(first) ? Math.max(0, first - margin) : 0
            end = Number.isFinite(last) ? Math.min(track.lengthKm, last + margin) : track.lengthKm
            start = visibleStart + (end - visibleStart) * normalizedStart
            uniforms.scanFeather.value = Math.max(8, Math.min(60, (end - start) * 0.025))
            setProgress(progress)
        },
        forTile(texture: DataTexture, bounds: GridBounds) {
            return {
                ...uniforms,
                scanField: { value: texture },
                scanLatitude: { value: new Vector2(bounds.south, bounds.north) },
                scanMercator: {
                    value: new Vector2(mercatorY(bounds.north), mercatorY(bounds.south)),
                },
            }
        },
    }
}

export type OrbitReveal = ReturnType<typeof createOrbitReveal>
