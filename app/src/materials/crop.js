// The edge of the District (ADR-0013). Land and water are built to it exactly; roads and bridges are clipped against this
// distance field, because cutting their ribbons in the data would lose their lane coordinates.
import { LinearFilter, TextureLoader, Vector2 } from 'three'

export const cropUniforms = {
  uCropTex: { value: null },
  uCropScale: { value: new Vector2(1, 1) },   // half-size of the field (m), metres per unit of signed distance
}

export const CROP_GLSL = /* glsl */`
  uniform sampler2D uCropTex; uniform vec2 uCropScale;
  // Metres inside the edge at a world position, negative outside. x east, z = -north; the image's top is north.
  float cropInside (vec3 w) {
    vec2 uv = vec2(w.x, -w.z) / (2.0 * uCropScale.x) + 0.5;
    return (texture2D(uCropTex, uv).r - 0.5) * uCropScale.y;
  }
`

export async function loadCrop () {
  const boundary = await (await fetch('data/features/boundary.json')).json()
  const tex = await new TextureLoader().loadAsync('data/ground/crop_sdf.png')
  tex.minFilter = tex.magFilter = LinearFilter
  tex.generateMipmaps = false
  cropUniforms.uCropTex.value = tex
  cropUniforms.uCropScale.value.set(boundary.sdf.half, boundary.sdf.range * 2)
  return boundary
}
