// Utility Network shading, in two looks (ADR-0014):
//  - X-ray: seen from far above through the lens. Layer colour carries the identity, value carries the depth.
//  - Physical: in a cut. Real pipe materials and joints, with bands of the layer colour for identification.
// Layer colours follow CJJ 61 conventions, brightened so they read on a dark void.
// Palette check on #0b1219: CVD separation 13.9 and normal-vision 17.9 pass; the lightness band does not, on purpose.
// Inside that band red, green, brown and yellow collapse under deuteranopia (delta E as low as 0.8), and these hues are
// required by convention, so lightness has to carry the separation. Every mark also has a text label.
import { Color, DataTexture, DoubleSide, MeshStandardMaterial, NearestFilter, RGBAFormat, UnsignedByteType, Vector3 } from 'three'
import { shared } from './building.js'
import { hashGLSL } from './shared.glsl.js'

export const LAYER_META = [
  { key: 'water', zh: '给水', color: '#3ea6ff' },
  { key: 'storm', zh: '雨水', color: '#2fd8c4' },
  { key: 'sewage', zh: '污水', color: '#d39552' },
  { key: 'gas', zh: '燃气', color: '#ffd23f' },
  { key: 'power', zh: '电力', color: '#ff5a54' },
  { key: 'telecom', zh: '通信', color: '#8fe86a' },
]

export const pipeUniforms = {
  uLayerColor: { value: LAYER_META.map(l => new Color(l.color).convertSRGBToLinear()) },
  uLayerVis: { value: [1, 1, 1, 1, 1, 1] },
  uPipeState: { value: null },
  uPipeTexW: { value: 1024 },
  uFlowSpeed: { value: 1 },
  uGlow: { value: 0.6 },
  uPxScale: { value: 0.001 },
  uMinPx: { value: 1.5 },
  uExagg: { value: 1 },                  // depth below the surface is drawn this many times over
  uReal: { value: 0 },                   // 0 X-ray look, 1 physical look
  uClipOn: { value: 0 },                 // a Cross-Section keeps only what's behind its plane
  uClipN: { value: new Vector3(0, 0, 1) },
  uClipD: { value: 0 },
}

export function makePipeState (count) {
  const w = pipeUniforms.uPipeTexW.value
  const h = Math.ceil(count / w)
  const t = new DataTexture(new Uint8Array(w * h * 4), w, h, RGBAFormat, UnsignedByteType)
  t.magFilter = t.minFilter = NearestFilter
  t.needsUpdate = true
  pipeUniforms.uPipeState.value = t
  return t
}

// Ids from MATERIAL_IDS in pipeline/09_utility_tiles.py. Joint spacing follows typical pipe lengths for each material.
const MATERIAL_GLSL = /* glsl */`
  void pipeMaterial (float id, float along, vec3 lc, vec3 w, vec3 n, out vec3 c, out float rough, out float metal) {
    float period = 6.0; float jw = 0.3;
    float m = floor(id + 0.5);
    float grain = vnoise(w.xz * 4.0 + w.y * 7.0);
    if (m < 0.5) {               // ductile iron: bitumen-coated, with bell joints
      c = vec3(0.13, 0.15, 0.18) * (0.85 + 0.3 * grain); rough = 0.46; metal = 0.35; period = 6.0; jw = 0.34;
    } else if (m < 1.5) {        // steel: wrapped, welded every twelve metres
      c = vec3(0.17, 0.13, 0.09) * (0.8 + 0.4 * grain); rough = 0.5; metal = 0.3; period = 12.0; jw = 0.1;
    } else if (m < 2.5) {        // PE: the layer's own colour is the pipe's colour
      c = lc * 0.72; rough = 0.34; metal = 0.0; period = 12.0; jw = 0.06;
    } else if (m < 3.5) {        // reinforced concrete: short lengths and proud collars
      c = vec3(0.4, 0.39, 0.36) * (0.72 + 0.5 * grain); rough = 0.94; metal = 0.0; period = 2.5; jw = 0.26;
    } else if (m < 4.5) {        // double-wall HDPE: black and corrugated
      float rib = 0.5 + 0.5 * sin(along * 41.9);
      float ribs = mix(rib, 0.5, smoothstep(0.015, 0.06, fwidth(along)));
      c = vec3(0.06, 0.06, 0.066) * (0.7 + 0.9 * ribs); rough = 0.5 - 0.14 * ribs; metal = 0.0; period = 6.0; jw = 0.2;
    } else if (m < 5.5) {        // MPP conduit
      c = vec3(0.72, 0.29, 0.07); rough = 0.42; metal = 0.0; period = 6.0; jw = 0.14;
    } else if (m < 6.5) {        // concrete duct block
      c = vec3(0.36, 0.35, 0.33) * (0.72 + 0.5 * grain); rough = 0.95; metal = 0.0; period = 1.0; jw = 0.04;
    } else if (m < 7.5) {        // silicon-core HDPE
      c = lc * 0.55; rough = 0.3; metal = 0.0; period = 20.0; jw = 0.03;
    } else if (m < 8.5) {        // PVC
      c = vec3(0.6, 0.61, 0.58); rough = 0.36; metal = 0.0; period = 4.0; jw = 0.12;
    } else {                     // whatever a real export calls it, and Nodes
      c = vec3(0.34, 0.34, 0.32) * (0.75 + 0.45 * grain); rough = 0.86; metal = 0.0; period = 1e6; jw = 0.0;
    }
    float a = abs(along);
    float joint = step(fract(a / period), jw / period);
    float fade = 1.0 - smoothstep(jw * 0.5, jw * 2.0, fwidth(a));
    c *= 1.0 + (jw > 0.2 ? 0.28 : -0.45) * joint * fade;
    // A band of the layer's colour every twelve metres, which is how a pipe gets identified in a trench.
    float band = step(fract(a / 12.0 + 0.3), 0.5 / 12.0) * (1.0 - smoothstep(0.2, 0.8, fwidth(a)));
    c = mix(c, lc * 0.85, band * step(period, 1e5));
    rough = mix(rough, 0.5, band);
    // A stripe of the layer's colour along the crown, as real plastic and coated pipe is marked.
    float stripe = smoothstep(0.9, 0.94, n.y) * step(period, 1e5) * (1.0 - step(1.5, m) * (1.0 - step(2.5, m)));
    c = mix(c, lc * 0.8, stripe);
  }
`

export function createPipeMaterial () {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.1, envMapIntensity: 0.7, side: DoubleSide })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, pipeUniforms, { uTime: shared.uTime })
    s.vertexShader = s.vertexShader
      .replace('#include <common>', /* glsl */`#include <common>
        attribute float _gid; attribute float _layer; attribute float _along; attribute float _kind; attribute float _cover; attribute float _mat;
        uniform sampler2D uPipeState; uniform float uPipeTexW;
        uniform float uLayerVis[6]; uniform float uPxScale, uMinPx, uExagg;
        flat varying float vLayer; varying float vAlong; flat varying float vKind; flat varying float vMat; flat varying vec4 vPState; varying vec3 vWorldP; varying float vCover; varying vec3 vPipeN;
      `)
      .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
        int gid = int(_gid + 0.5); int ww = int(uPipeTexW);
        vPState = texelFetch(uPipeState, ivec2(gid % ww, gid / ww), 0);
        vLayer = _layer; vAlong = _along; vKind = _kind; vMat = _mat; vCover = _cover; vPipeN = normal;
        transformed.y -= _cover * (uExagg - 1.0);
        vWorldP = (modelMatrix * vec4(transformed, 1.0)).xyz;
        // A hidden Utility Layer collapses to nothing: cheaper than discarding every fragment.
        if (uLayerVis[int(_layer + 0.5)] < 0.5) transformed = vec3(0.0);
        // Thin pipes never drop below a visible width, so the network still reads from the air.
        else if (abs(normal.y) < 0.99 || _kind < 0.5) {
          float dPx = distance(cameraPosition, vWorldP) * uPxScale;
          float wide = _kind > 0.5 ? uMinPx * 0.55 : _kind < -0.5 ? uMinPx * 0.5 : uMinPx;
          transformed += normal * dPx * wide * 0.5 * (1.0 + 1.6 * vPState.r + 2.4 * vPState.b);
        }
      `)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
        uniform vec3 uLayerColor[6]; uniform float uTime, uFlowSpeed, uGlow, uReal, uExagg, uClipOn, uClipD; uniform vec3 uClipN;
        flat varying float vLayer; varying float vAlong; flat varying float vKind; flat varying float vMat; flat varying vec4 vPState; varying vec3 vWorldP; varying float vCover; varying vec3 vPipeN;
        ${hashGLSL}
        ${MATERIAL_GLSL}
      `)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        float clipDist = uClipOn > 0.5 ? uClipD - dot(vWorldP, uClipN) : 1e3;
        if (clipDist < 0.0) discard;
        vec3 lc = uLayerColor[int(vLayer + 0.5)];
        float isNode = step(0.5, vKind);
        float sel = vPState.r, dim = vPState.g, alarm = vPState.b;

        vec3 realC; float realRough; float realMetal;
        pipeMaterial(isNode > 0.5 ? 9.0 : vMat, vAlong, lc, vWorldP, vPipeN, realC, realRough, realMetal);
        // A band of layer colour round the top of a Node, so it can be told apart from the wall behind it.
        if (isNode > 0.5) realC = mix(realC, lc * 0.8, smoothstep(0.5, 0.2, vCover) * 0.9);

        // In the X-ray view, the deeper the darker: stacked layers separate by value as well as by height.
        float deep = smoothstep(0.4, 6.0, vCover);
        float isService = step(vKind, -0.5);
        vec3 xray = mix(lc, mix(vec3(0.5), lc, 0.45), isNode * 0.6) * mix(0.8, 0.3, deep) * (1.0 - 0.72 * isService);

        vec3 pipeC = mix(xray, realC, uReal);
        // Inside a cut Pipe: unlit, and darker the further in you look. Lit, grazing sky reflection turns it white.
        vec3 pipeInner = (realC * 0.2 + vec3(0.004)) * exp(-clipDist * 0.75);
        diffuseColor.rgb = pipeC * mix(1.0, 0.14, dim);

        // Flow moves with its direction: sign carried in the along-pipe coordinate.
        float dashF = fract(vAlong / 14.0 - uTime * 0.45 * uFlowSpeed * sign(vAlong + 0.0001));
        float dash = smoothstep(0.0, 0.08, dashF) * (1.0 - smoothstep(0.26, 0.42, dashF));
        // A 14 m dash is under a pixel from the air, where it reads as noise: it fades to its average with distance.
        dash = mix(dash, 0.3, smoothstep(220.0, 700.0, distance(cameraPosition, vWorldP)));
        vec3 pipeEmis = lc * (uGlow * 0.14 * mix(1.0, 0.45, deep) + uGlow * 0.16 * dash * (1.0 - isNode)) * (1.0 - uReal) * (1.0 - dim * 0.95) * (1.0 - 0.8 * isService);
        // Selected keeps its layer colour: brighter, with the flow showing, never white.
        pipeEmis += lc * sel * (0.75 + 0.75 * dash) * (gl_FrontFacing ? 1.0 : 0.0);
        pipeEmis += vec3(1.0, 0.22, 0.14) * alarm * (0.8 + 0.8 * sin(uTime * 5.0));
        // Work lights: a Pipe in the shade of the wall can still be told by its colour.
        pipeEmis += pipeC * 0.32 * uReal;
      `)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, realRough, uReal);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, realMetal, uReal);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += pipeEmis;')
      .replace('#include <opaque_fragment>', 'if (!gl_FrontFacing) outgoingLight = pipeInner;\n#include <opaque_fragment>')
  }
  return m
}
