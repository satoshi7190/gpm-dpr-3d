import vertexHeader from '../shaders/globe.vert-header.glsl?raw'
import vertexProject from '../shaders/globe.vert-project.glsl?raw'
import fragmentHeader from '../shaders/globe.frag-header.glsl?raw'
import fragmentMain from '../shaders/globe.frag-main.glsl?raw'
import { Vector2, Vector3 } from 'three'
import type { WebGLProgramParametersWithUniforms } from 'three'

/** 底面と切断ガイドの投影を切り替え、球体では地球の裏側を隠す。 */
export function createGlobeMaterialProjection() {
    const uniforms = {
        mercatorProjection: { value: false },
        globeMercatorAnchor: { value: new Vector2() },
        globeAnchor: { value: new Vector3() },
        globeCamera: { value: new Vector3() },
    }
    function compile(shader: WebGLProgramParametersWithUniforms) {
        Object.assign(shader.uniforms, uniforms)
        shader.vertexShader = (vertexHeader + shader.vertexShader).replace(
            '#include <project_vertex>',
            vertexProject,
        )
        shader.fragmentShader = (fragmentHeader + shader.fragmentShader).replace(
            'void main() {',
            fragmentMain,
        )
    }
    return { uniforms, compile }
}
