import type { Material, Texture } from 'three'

/**
 * M2 batches with two textures. The second texture is read on its own coordinates:
 * set 0 (the "uv" attribute), set 1 ("m2uv2"), or -1 = environment map (a reflection that
 * follows the view: shiny metal). How it combines with the first comes from the low bits of
 * the batch's shader value, as in the 3.3.5 client's two-texture combiners:
 * 3 add × first alpha, 4/6 multiply ×2, 7 add, otherwise multiply.
 */
export function addSecondLayer(material: Material, map2: Texture, uvSet: number, shader: number): void {
  const env = uvSet < 0
  const mode = shader & 7
  const attribute = uvSet === 1 ? 'm2uv2' : 'uv'
  const coords = env
    ? // Sphere map: the view-space normal picks the spot of the reflection texture.
      'vec3 m2n = normalize(normalMatrix * normal);\nvM2Uv2 = (m2Map2Transform * vec3(m2n.xy * 0.5 + 0.5, 1.0)).xy;'
    : `vM2Uv2 = (m2Map2Transform * vec3(${attribute}, 1.0)).xy;`
  const combine =
    mode === 3
      ? 'diffuseColor.rgb += m2t2.rgb * diffuseColor.a;'
      : mode === 4 || mode === 6
        ? 'diffuseColor.rgb *= m2t2.rgb * 2.0;'
        : mode === 7
          ? 'diffuseColor.rgb += m2t2.rgb;'
          : env
            ? 'diffuseColor.rgb *= m2t2.rgb;'
            : 'diffuseColor *= m2t2;'
  material.onBeforeCompile = (program) => {
    program.uniforms.m2Map2 = { value: map2 }
    program.uniforms.m2Map2Transform = { value: map2.matrix }
    program.vertexShader = program.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${uvSet === 1 ? 'attribute vec2 m2uv2;\n' : ''}uniform mat3 m2Map2Transform;\nvarying vec2 vM2Uv2;`
      )
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n${coords}`)
    program.fragmentShader = program.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D m2Map2;\nvarying vec2 vM2Uv2;')
      .replace('#include <map_fragment>', `#include <map_fragment>\nvec4 m2t2 = texture2D(m2Map2, vM2Uv2);\n${combine}`)
  }
  material.customProgramCacheKey = () => `m2-layer2-${uvSet}-${mode}`
}
