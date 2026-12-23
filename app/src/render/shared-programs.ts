import { WebGLRenderer } from 'three'
import type { Material } from 'three'
import type { Map as MapLibreMap } from 'maplibre-gl'

const renderers = new WeakMap<MapLibreMap, WebGLRenderer>()
const keptKinds = new WeakMap<WebGLRenderer, Set<string>>()

/** 地図のキャンバスに描くレンダラー。シェーダーを使い回せるよう、事例を切り替えても同じものを使う */
export function mapRenderer(map: MapLibreMap, context: WebGL2RenderingContext) {
    let renderer = renderers.get(map)
    if (!renderer) {
        const created = new WebGLRenderer({ canvas: map.getCanvas(), context, antialias: true })
        created.autoClear = false
        renderers.set(map, created)
        map.once('remove', () => created.dispose())
        renderer = created
    }
    return renderer
}

/**
 * 材質を破棄する。ただし種類ごとに最初の1つは破棄しない。
 * three.js は、使う材質が無くなるとシェーダーを消す。事例を切り替えるたびに消えると、
 * 次の事例が出る直前に作り直しで画面が止まるため、1つ分の参照を残しておく
 */
export function releaseMaterial(
    renderer: WebGLRenderer | undefined,
    kind: string,
    material: Material,
) {
    if (renderer) {
        const kinds = keptKinds.get(renderer) ?? new Set<string>()
        keptKinds.set(renderer, kinds)
        const { currentProgram } = renderer.properties.get(material) as { currentProgram?: unknown }
        if (currentProgram && !kinds.has(kind)) {
            kinds.add(kind)
            return
        }
    }
    material.dispose()
}
