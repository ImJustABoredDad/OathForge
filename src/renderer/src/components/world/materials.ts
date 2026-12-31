import {
  AddEquation,
  ClampToEdgeWrapping,
  CustomBlending,
  DataArrayTexture,
  DataTexture,
  DoubleSide,
  DstColorFactor,
  FrontSide,
  GLSL3,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix3,
  NormalBlending,
  OneFactor,
  RepeatWrapping,
  RGBAFormat,
  ShaderMaterial,
  SrcAlphaFactor,
  SrcColorFactor,
  Vector3,
  ZeroFactor
} from 'three'
import type { M2Batch, TextureData } from '@shared/model'
import { LIGHTING_GLSL, type WorldUniforms } from './lighting'
import type { RequestQueue } from './queue'
import { worldData } from './world-data'

/**
 * Materials for M2 doodads, WMOs and the sky dome: one shader, lit like the terrain (Noggit's
 * lighting) and fogged the same way. Batches animate through three uniforms the animator sets:
 * a texture matrix (uUv), a tint (uTint) and opacity. WMO paint (vertex colour) is multiplied in
 * when the model has it.
 */

/** M2/WMO alpha key: the client drops pixels below 224/255. */
const ALPHA_REF = 224 / 255

const VERTEX = /* glsl */ `
#include <batching_pars_vertex>
uniform bool uSky;
// Per vertex, from the batch it belongs to: (texture array layer or -1, flags: 1 unlit,
// 2 clamp U, 4 clamp V, 8 both sides lit alike). Parts of a model with different textures are drawn together.
in vec2 batchInfo;
flat out vec2 vBatch;
out vec2 vUv;
out vec3 vNormal;
out float vDistance;
#ifdef USE_VERTEX_COLOR
in vec4 wmoPaint;
out vec4 vPaint;
#endif
#ifdef USE_GPU_SKIN
// Skinning on the GPU: each bone's matrix is one row of uBones (4 texels, one per column); a
// vertex moves by up to four of them, weighted (same sum as skin() in skeleton.ts).
uniform sampler2D uBones;
in vec4 skinIdx;
in vec4 skinWgt;
mat4 boneMatrix(float i) {
  int y = int(i);
  return mat4(
    texelFetch(uBones, ivec2(0, y), 0),
    texelFetch(uBones, ivec2(1, y), 0),
    texelFetch(uBones, ivec2(2, y), 0),
    texelFetch(uBones, ivec2(3, y), 0)
  );
}
#endif
#ifdef USE_BILLBOARD
// Billboard vertices (skeleton.ts): the mode of the billboard bone they hang from (0: none) and
// its pivot. Every instance faces them to the camera; same maths as billboardRotation.
in float billboardMode;
in vec3 billboardPivot;
mat3 billboardTurn(float mode, vec3 to, vec3 up) {
  vec3 x;
  vec3 y;
  vec3 z;
  if (mode < 1.5) {
    x = normalize(to);
    y = normalize(cross(up, x));
    z = cross(x, y);
  } else if (mode < 2.5) {
    x = vec3(1.0, 0.0, 0.0);
    z = normalize(vec3(0.0, to.y, to.z));
    y = cross(z, x);
  } else if (mode < 3.5) {
    y = vec3(0.0, 1.0, 0.0);
    x = normalize(vec3(to.x, 0.0, to.z));
    z = cross(x, y);
  } else {
    z = vec3(0.0, 0.0, 1.0);
    x = normalize(vec3(to.xy, 0.0));
    y = cross(z, x);
  }
  return mat3(x, y, z);
}
#endif

void main() {
#if defined(USE_BATCHING)
  // Many models in one draw (batches.ts): this copy's matrix from the batch.
  mat4 m = modelMatrix * getBatchingMatrix(getIndirectIndex(gl_DrawID));
#elif defined(USE_INSTANCING)
  mat4 m = modelMatrix * instanceMatrix;
#else
  mat4 m = modelMatrix;
#endif
  vec3 p = position;
  vec3 n = normal;
#ifdef USE_GPU_SKIN
  float total = skinWgt.x + skinWgt.y + skinWgt.z + skinWgt.w;
  if (total > 0.001) {
    mat4 skinMatrix = skinWgt.x * boneMatrix(skinIdx.x) + skinWgt.y * boneMatrix(skinIdx.y) +
      skinWgt.z * boneMatrix(skinIdx.z) + skinWgt.w * boneMatrix(skinIdx.w);
    p = (skinMatrix * vec4(position, 1.0)).xyz;
    n = normalize(mat3(skinMatrix) * normal);
  }
#endif
#ifdef USE_BILLBOARD
  if (billboardMode > 0.5) {
    mat4 inv = inverse(m);
    vec3 eye = (inv * vec4(cameraPosition, 1.0)).xyz;
    vec3 up = normalize(mat3(inv) * vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]));
    mat3 turn = billboardTurn(billboardMode, eye - billboardPivot, up);
    p = billboardPivot + turn * (position - billboardPivot);
    n = turn * normal;
  }
#endif
  vec4 world = m * vec4(p, 1.0);
  vNormal = mat3(m) * n;
  vUv = uv;
  vBatch = batchInfo;
#ifdef USE_VERTEX_COLOR
  vPaint = wmoPaint;
#endif
  vec4 mv = viewMatrix * world;
  vDistance = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
  // The sky dome sits on the far plane: everything in front of it wins the depth test.
  if (uSky) gl_Position.z = gl_Position.w;
}
`

const FRAGMENT = /* glsl */ `
uniform sampler2DArray uMaps;
uniform float uMapSize;
uniform bool uSky;
uniform float uAlphaRef;
uniform float uOpacity;
uniform int uBlend;
uniform mat3 uUv;
uniform vec3 uTint;
in vec2 vUv;
flat in vec2 vBatch;
in vec3 vNormal;
in float vDistance;
#ifdef USE_VERTEX_COLOR
in vec4 vPaint;
#endif
out vec4 outColor;
${LIGHTING_GLSL}

void main() {
  vec2 uv = (uUv * vec3(vUv, 1.0)).xy;
  int flags = int(vBatch.y + 0.5);
  bool unlit = (flags & 1) != 0;
  // The array repeats; textures that clamp stay half a texel inside their edge.
  float edge = 0.5 / uMapSize;
  if ((flags & 2) != 0) uv.x = clamp(uv.x, edge, 1.0 - edge);
  if ((flags & 4) != 0) uv.y = clamp(uv.y, edge, 1.0 - edge);
  vec4 tex = vBatch.x >= 0.0 ? texture(uMaps, vec3(uv, vBatch.x)) : vec4(0.6, 0.6, 0.6, 1.0);
  float alphaRef = uAlphaRef;
  if ((flags & 8) != 0 && alphaRef > 0.5) {
    // Ground clutter is mostly gaps: shrunk (far away), its blades average below the alpha key and would vanish.
    vec2 dx = dFdx(vUv) * uMapSize;
    vec2 dy = dFdy(vUv) * uMapSize;
    float level = 0.5 * log2(max(dot(dx, dx), dot(dy, dy)) + 1e-6);
    alphaRef = mix(alphaRef, 0.2, clamp(level / 3.0, 0.0, 1.0));
  }
  if (tex.a < alphaRef) discard;
  vec3 color = tex.rgb * uTint;
  // Flag 8 (ground clutter): both sides are lit alike.
  vec3 normal = gl_FrontFacing || (flags & 8) != 0 ? vNormal : -vNormal;
#ifdef USE_VERTEX_COLOR
  // Paint: 127 is neutral and the client doubles it. Indoors the paint is the light; outdoors
  // the sun lights the surface as usual (paint there is only shading, and darkens too much).
  if (vPaint.a > 0.5) color *= mix(vec3(1.0), vPaint.rgb * 2.0, uShadow);
  else if (!unlit) color = clamp(color * worldLight(normal), 0.0, 1.0);
#else
  if (!unlit) color = clamp(color * worldLight(normal), 0.0, 1.0);
#endif
  float fog = uSky ? 0.0 : smoothstep(uFogNear, uFogFar, vDistance);
  if (uBlend >= 3 && uBlend <= 4) {
    // Additive: fades out instead of turning fog-coloured.
    outColor = vec4(color * (1.0 - fog), tex.a * uOpacity);
  } else if (uBlend >= 5) {
    // Modulate: fades to white (no change).
    outColor = vec4(mix(color, vec3(1.0), fog), 1.0);
  } else {
    outColor = vec4(mix(color, uFogColor, fog), uBlend == 2 ? tex.a * uOpacity : 1.0);
  }
}
`

export interface ModelMaterialOptions {
  /** The model has per-vertex paint (WMOs): its geometry has a wmoPaint attribute. */
  vertexColor?: boolean
  /** The sky dome: no fog, drawn behind everything without depth. */
  sky?: boolean
  /** The model has billboard bones: its geometry has billboardMode and billboardPivot attributes. */
  billboard?: boolean
  /** Skinned on the GPU with these bone matrices: its geometry has skinIdx and skinWgt attributes. */
  bones?: DataTexture | null
}

/**
 * A material for one draw: M2 batches (or WMO materials, which use the same blend values) that
 * blend alike, whose textures are layers of `maps` (the layer and the unlit and clamp flags
 * come with each vertex, in batchInfo).
 */
export function createModelMaterial(
  batch: M2Batch,
  maps: DataArrayTexture | null,
  uniforms: WorldUniforms,
  options: ModelMaterialOptions = {}
): ShaderMaterial {
  const material = new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    defines: {
      ...(options.vertexColor ? { USE_VERTEX_COLOR: '' } : {}),
      ...(options.billboard ? { USE_BILLBOARD: '' } : {}),
      ...(options.bones ? { USE_GPU_SKIN: '' } : {})
    },
    side: batch.flags & 0x4 || options.sky ? DoubleSide : FrontSide,
    uniforms: {
      ...uniforms,
      uMaps: { value: maps },
      uMapSize: { value: maps?.image.width ?? 256 },
      uSky: { value: !!options.sky },
      uAlphaRef: { value: batch.blend === 1 ? ALPHA_REF : batch.blend === 0 ? -1 : 1 / 255 },
      uOpacity: { value: batch.opacity },
      uBlend: { value: batch.blend },
      uUv: { value: new Matrix3() },
      uTint: { value: new Vector3(1, 1, 1) },
      uBones: { value: options.bones ?? null }
    }
  })
  switch (batch.blend) {
    case 0:
    case 1:
      break
    case 2:
      material.transparent = true
      material.blending = NormalBlending
      material.depthWrite = false
      break
    case 3:
    case 4:
      material.transparent = true
      material.blending = CustomBlending
      material.blendEquation = AddEquation
      material.blendSrc = SrcAlphaFactor
      material.blendDst = OneFactor
      material.depthWrite = false
      break
    default:
      material.transparent = true
      material.blending = CustomBlending
      material.blendSrc = DstColorFactor
      material.blendDst = batch.blend === 5 ? ZeroFactor : SrcColorFactor
      material.depthWrite = false
  }
  if (batch.flags & 0x10 || options.sky) material.depthWrite = false
  // Two-sided blended batches in one pass, as the client draws them (three would draw them twice).
  material.forceSinglePass = true
  return material
}

/**
 * Model textures (M2 and WMO), shared by every model that uses them and freed when the last
 * one goes. Large textures are read at a smaller mip level: the world is seen from afar.
 */
export class ModelTextures {
  private readonly entries = new Map<string, { texture: Promise<DataTexture | null>; refs: number }>()

  constructor(
    private readonly queue: RequestQueue,
    private readonly maxSize = 512
  ) {}

  acquire(path: string, flags: number, priority: () => number): Promise<DataTexture | null> {
    const key = `${path.toLowerCase()}|${flags & 3}`
    let entry = this.entries.get(key)
    if (!entry) {
      entry = {
        refs: 0,
        texture: this.queue
          .run(priority, () => worldData.texture({ path, maxSize: this.maxSize }))
          .then((data) => (data ? makeTexture(data, flags) : null))
          .catch(() => null)
      }
      this.entries.set(key, entry)
    }
    entry.refs++
    return entry.texture
  }

  release(path: string, flags: number): void {
    const key = `${path.toLowerCase()}|${flags & 3}`
    const entry = this.entries.get(key)
    if (!entry || --entry.refs > 0) return
    this.entries.delete(key)
    void entry.texture.then((t) => t?.dispose())
  }

  dispose(): void {
    for (const entry of this.entries.values()) void entry.texture.then((t) => t?.dispose())
    this.entries.clear()
  }
}

function makeTexture(data: TextureData, flags: number): DataTexture {
  const texture = new DataTexture(data.rgba, data.width, data.height, RGBAFormat)
  texture.wrapS = flags & 1 ? RepeatWrapping : ClampToEdgeWrapping
  texture.wrapT = flags & 2 ? RepeatWrapping : ClampToEdgeWrapping
  texture.generateMipmaps = true
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}
