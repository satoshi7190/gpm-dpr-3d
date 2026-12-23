import vertexHeader from '../shaders/surface.vert-header.glsl?raw'
import vertexMain from '../shaders/surface.vert-main.glsl?raw'
import fragmentHeader from '../shaders/surface.frag-header.glsl?raw'
import fragmentColor from '../shaders/surface.frag-color.glsl?raw'
import revealShader from '../shaders/orbit-reveal.glsl?raw'
import { releaseMaterial } from './shared-programs'
import { createTrackTexture } from './orbit-reveal'
import type { OrbitReveal } from './orbit-reveal'
import type { TrackField } from '../clipping/track-clipping'
import {
    BufferGeometry,
    Color,
    DataTexture,
    DoubleSide,
    Float32BufferAttribute,
    FloatType,
    Mesh,
    MeshBasicMaterial,
    NearestFilter,
    RGBAFormat,
    Scene,
    Vector2,
    Vector3,
    Vector4,
} from 'three'
import type { Camera, WebGLProgramParametersWithUniforms, WebGLRenderer } from 'three'
import type { VolumeGrid } from '../data/volume-data'
import type { VolumeSettings } from '../data/volume-types'
import { mercatorX, mercatorY, metersToMercator } from '../geo/map-coordinates.ts'
import { lowestValidSample } from '../data/surface-data.ts'
import { CATEGORIES, displayIndex, phaseVisibleValues } from '../config/dpr-variable'
import { createSwathGeometry } from '../geo/swath-geometry.ts'
import type { SwathRow } from '../geo/swath-geometry'

/** 既に展開した3D配列から、クリッピングの対象外となる2D底面を作る。 */
export function createMapLibreSurface(
    project: (shader: WebGLProgramParametersWithUniforms) => void,
    reveal: OrbitReveal,
    swaths?: SwathRow[][],
) {
    const scene = new Scene()
    const footprint = swaths ? createSwathGeometry(swaths) : undefined
    type Entry = {
        mesh: Mesh<BufferGeometry, MeshBasicMaterial>
        texture: DataTexture
        trackTexture: DataTexture
        threshold: { value: number }
        maxRain: { value: number }
        reflectivity: { value: boolean }
        phaseVisible: { value: Vector3 }
        origin: [number, number]
    }
    const entries = new Map<string, Entry | null>()
    let usedRenderer: WebGLRenderer | undefined
    const palette = ['#3b82f6', '#22d3ee', '#4ade80', '#facc45', '#fa7317', '#f04545'].map(
        (c) => new Color(c),
    )
    // 区分の色と表示の種類。全地域で共有する。
    // 表示の種類の切り替えの間は、区画ごとに displayFrom と displayTo のどちらかで塗る
    const phaseColors = CATEGORIES.phase.colors.map((c) => new Color(c))
    const typeColors = CATEGORIES.precipType.colors.map((c) => new Color(c))
    const displayFrom = { value: 0 },
        displayTo = { value: 0 },
        mosaicProgress = { value: 1 },
        // グリッチのちらつきに使う時刻(秒)。長時間開いても精度が落ちないよう、1時間で巻き戻す
        time = { value: 0 }

    function remove(id: string) {
        const entry = entries.get(id)
        if (!entry) {
            entries.delete(id)
            return
        }
        scene.remove(entry.mesh)
        entry.mesh.geometry.dispose()
        releaseMaterial(usedRenderer, 'surface', entry.mesh.material)
        entry.texture.dispose()
        entry.trackTexture.dispose()
        entries.delete(id)
    }
    return {
        add(id: string, grid: VolumeGrid, track?: TrackField) {
            if (entries.has(id)) return // 解像度の差し替え時は呼び出し側がremoveする。
            const [nx, ny] = grid.dimensions,
                b = grid.bounds
            const values = lowestValidSample(
                grid.values,
                grid.solid,
                grid.convective,
                grid.dimensions,
            )
            if (!footprint && !values.some((value, i) => i % 4 === 0 && value >= 0)) {
                entries.set(id, null)
                return
            }
            const texture = new DataTexture(values, nx, ny, RGBAFormat, FloatType)
            texture.minFilter = texture.magFilter = NearestFilter
            texture.generateMipmaps = false
            texture.needsUpdate = true
            const threshold = { value: 0.5 }
            const trackTexture = createTrackTexture(track)
            const maxRain = { value: 1e20 }
            const reflectivity = { value: false }
            const phaseVisible = { value: new Vector3(1, 1, 1) }
            const material = new MeshBasicMaterial({
                side: DoubleSide,
                transparent: true,
                forceSinglePass: true,
                depthTest: false,
                depthWrite: false,
                toneMapped: false,
            })
            material.customProgramCacheKey = () => 'globe-lowest-rain-v9-wipe'
            material.onBeforeCompile = (shader) => {
                Object.assign(shader.uniforms, {
                    ...reveal.forTile(trackTexture, b),
                    surfaceRain: { value: texture },
                    surfaceDimensions: { value: new Vector2(nx, ny) },
                    surfaceThreshold: threshold,
                    surfaceMaxRain: maxRain,
                    surfaceReflectivity: reflectivity,
                    surfaceDisplayFrom: displayFrom,
                    surfaceDisplayTo: displayTo,
                    surfaceMosaicProgress: mosaicProgress,
                    surfaceTime: time,
                    surfaceBounds: { value: new Vector4(b.west, b.east, b.south, b.north) },
                    surfacePhaseVisible: phaseVisible,
                    surfacePhaseColors: { value: phaseColors },
                    surfaceTypeColors: { value: typeColors },
                    surfacePalette: { value: palette },
                    surfaceHasFootprint: { value: footprint ? 1 : 0 },
                })
                shader.vertexShader = (vertexHeader + shader.vertexShader).replace(
                    '#include <begin_vertex>',
                    vertexMain,
                )
                shader.fragmentShader =
                    revealShader +
                    fragmentHeader +
                    shader.fragmentShader.replace('#include <color_fragment>', fragmentColor)
                project(shader)
            }
            const geometry = new BufferGeometry(),
                positions: number[] = [],
                uv: number[] = [],
                indices: number[] = []
            const origin: [number, number] = [
                mercatorX((b.west + b.east) / 2),
                mercatorY((b.south + b.north) / 2),
            ]
            // 0.25度以下に分割して球面に沿わせる。地表と重ならないよう、表示位置だけ50m上げる。
            if (footprint) {
                const points = footprint(b)
                if (!points.length) {
                    material.dispose()
                    texture.dispose()
                    trackTexture.dispose()
                    geometry.dispose()
                    entries.set(id, null)
                    return
                }
                for (const [longitude, latitude] of points) {
                    positions.push(
                        mercatorX(longitude) - origin[0],
                        mercatorY(latitude) - origin[1],
                        50 * metersToMercator(latitude),
                    )
                    uv.push(
                        (longitude - b.west) / (b.east - b.west),
                        (latitude - b.south) / (b.north - b.south),
                    )
                }
            } else {
                const sx = Math.ceil((b.east - b.west) / 0.25),
                    sy = Math.ceil((b.north - b.south) / 0.25)
                for (let y = 0; y <= sy; y++)
                    for (let x = 0; x <= sx; x++) {
                        const latitude = b.south + ((b.north - b.south) * y) / sy
                        positions.push(
                            mercatorX(b.west + ((b.east - b.west) * x) / sx) - origin[0],
                            mercatorY(latitude) - origin[1],
                            50 * metersToMercator(latitude),
                        )
                        uv.push(x / sx, y / sy)
                    }
                for (let y = 0; y < sy; y++)
                    for (let x = 0; x < sx; x++) {
                        const i = x + (sx + 1) * y
                        indices.push(i, i + 1, i + sx + 1, i + 1, i + sx + 2, i + sx + 1)
                    }
            }
            geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
            geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
            if (indices.length) geometry.setIndex(indices)
            const mesh = new Mesh(geometry, material)
            mesh.frustumCulled = false
            scene.add(mesh)
            entries.set(id, {
                mesh,
                texture,
                trackTexture,
                threshold,
                maxRain,
                reflectivity,
                phaseVisible,
                origin,
            })
        },
        remove,
        render(
            renderer: WebGLRenderer,
            camera: Camera,
            x: number,
            y: number,
            settings: VolumeSettings,
        ) {
            usedRenderer = renderer
            for (const entry of entries.values()) {
                if (!entry) continue
                const { mesh, threshold, maxRain, origin } = entry
                mesh.position.set(origin[0] - x, origin[1] - y, 0)
                mesh.visible = settings.opacity > 0
                mesh.material.opacity = settings.opacity
                threshold.value = settings.threshold
                entry.reflectivity.value = settings.reflectivity ?? false
                entry.phaseVisible.value.set(...phaseVisibleValues(settings))
                maxRain.value = settings.maxRain
            }
            displayTo.value = displayIndex(settings)
            displayFrom.value = settings.displayFrom ?? displayTo.value
            mosaicProgress.value = settings.mosaicProgress ?? 1
            time.value = (performance.now() / 1000) % 3600
            // 底面を先に通常のアルファ合成で描き、その上に立体を重ねる。追加の描画バッファは不要。
            renderer.render(scene, camera)
        },
        dispose() {
            for (const id of entries.keys()) remove(id)
        },
    }
}
