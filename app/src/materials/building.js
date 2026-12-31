// Façades are drawn in the shader rather than textured: analytically anti-aliased windows stay sharp
// from street level to 5 km, and night lighting is a per-window decision.
import { Color, DataTexture, MeshStandardMaterial, NearestFilter, RGBAFormat, UnsignedByteType, Vector2, Vector3 } from 'three'
import { hashGLSL } from './shared.glsl.js'

export const shared = {
  uFeat: { value: null },
  uState: { value: null },
  uTexW: { value: 512 },
  uNight: { value: 0 },
  uTime: { value: 0 },
  uGhost: { value: 0 },
  uHiddenBuilding: { value: -1 },
  uSelColor: { value: new Color('#3fd0ff') },
  uSnow: { value: 0 },
  uWet: { value: 0 },
}

// Where the surface gets cut away. Lens is a circle (x, z, radius); Excavation an oriented box.
export const cutUniforms = {
  uLens: { value: new Vector3(0, 0, 0) },
  uPitC: { value: new Vector2() },
  uPitH: { value: new Vector2() },
  uPitA: { value: 0 },
  uPitOn: { value: 0 },
  uLensFloor: { value: 0 },        // 1: the lens opens only the ground, as Walk Mode's X-ray window does
}
// cutAway: is this surface object removed (buildings, trees, traffic, furniture)? cutGround: is the ground open here?
export const CUT_GLSL = /* glsl */`
  uniform vec3 uLens; uniform vec2 uPitC, uPitH; uniform float uPitA, uPitOn, uLensFloor;
  bool inPit (vec3 w) {
    if (uPitOn < 0.5) return false;
    vec2 d = w.xz - uPitC;
    float c = cos(uPitA), s = sin(uPitA);
    vec2 q = vec2(c * d.x + s * d.y, -s * d.x + c * d.y);
    return abs(q.x) < uPitH.x && abs(q.y) < uPitH.y;
  }
  bool inLens (vec3 w) { return uLens.z > 0.5 && length(w.xz - uLens.xy) < uLens.z; }
  bool cutGround (vec3 w) { return inLens(w) || inPit(w); }
  bool cutAway (vec3 w) { return (uLensFloor < 0.5 && inLens(w)) || inPit(w); }
`

export function makeFeatureTextures (styleBytes) {
  const n = styleBytes.length / 8
  const w = shared.uTexW.value
  const h = Math.ceil((n * 2) / w)
  const data = new Uint8Array(w * h * 4)
  data.set(styleBytes)
  for (let i = 7; i < n * 8; i += 8) data[i] = 0          // each Tower's top tier, filled in as tiles load (towerTiers)
  const feat = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType)
  feat.magFilter = feat.minFilter = NearestFilter
  feat.needsUpdate = true
  shared.uFeat.value = feat

  const hs = Math.ceil(n / w)
  const state = new DataTexture(new Uint8Array(w * hs * 4), w, hs, RGBAFormat, UnsignedByteType)
  state.magFilter = state.minFilter = NearestFilter
  state.needsUpdate = true
  shared.uState.value = state
  return { feat, state, count: n }
}

// Marks the demo corridor's buildings (ADR-0021) in the feature texture's spare byte, which the façade reads as vFlags.b.
export function markCorridor (ids) {
  const tex = shared.uFeat.value
  const d = tex.image.data
  for (let i = 0; i < d.length; i += 8) d[i + 6] = 0
  for (const id of ids) if (id >= 0 && id * 8 + 6 < d.length) d[id * 8 + 6] = 255
  tex.needsUpdate = true
}

// Candidate-only facade uses 2–4. The existing corridor flag uses 255.
export function markVisualFacades (entries) {
  const tex = shared.uFeat.value
  const data = tex.image.data
  for (const [id, use] of entries) {
    if (id != null && id >= 0 && id * 8 + 6 < data.length) data[id * 8 + 6] = use
  }
  tex.needsUpdate = true
}

// Where each Tower's top tier starts (ADR-0028), read from a tile's geometry: the lowest bottom of the wall quads that reach
// within 3 m of the stored height (a quad's top is its triangles' last vertex). Written into the feature bytes' last one as
// that start's share of the stored height, 0.5 to 1 in 510ths rounded down, or 0 where the top tier is the whole building.
// feat: the 8 bytes a building; geometry arrays as the tiles carry them. Returns how many Towers it saw.
export function towerTiers (feat, { uv, gid, kind, index }) {
  const lowest = new Map()
  for (let t = 0; t < index.length; t += 3) {
    const c = index[t + 2]
    if (kind[c] !== 0) continue
    const g = Math.round(gid[c])
    const h = feat[g * 8 + 4] * 4
    if (h < 88 || feat[g * 8] > 2) continue
    const top = uv[c * 2 + 1]
    if (top < h - 3) continue
    const bottom = Math.min(uv[index[t] * 2 + 1], uv[index[t + 1] * 2 + 1], top)
    lowest.set(g, Math.min(lowest.get(g) ?? Infinity, bottom))
  }
  for (const [g, bottom] of lowest) {
    const s = bottom / (feat[g * 8 + 4] * 4)
    feat[g * 8 + 7] = s > 0.5 ? Math.max(1, Math.floor((s - 0.5) * 510)) : 0
  }
  return lowest.size
}

// The same for a tile as it arrives, before it is first drawn.
export function markTowerTiers (geometry) {
  const tex = shared.uFeat.value
  const a = geometry.attributes
  if (!tex || !a._gid || !a._kind || !a.uv || !geometry.index) return
  if (towerTiers(tex.image.data, { uv: a.uv.array, gid: a._gid.array, kind: a._kind.array, index: geometry.index.array })) tex.needsUpdate = true
}

const VERT_PARS = /* glsl */`
  attribute float _gid;
  attribute float _kind;
  uniform sampler2D uFeat;
  uniform sampler2D uState;
  uniform float uTexW;
  flat varying float vGid;
  flat varying vec4 vFeat;     // style, floorHeight (m), seed, height (m)
  flat varying vec4 vFlags;    // height / 4, function, Demo Corridor flag, where a Tower's top tier starts (towerTiers)
  flat varying vec4 vStateV;
  flat varying float vKind;
  flat varying float vSegTop;  // height of the top of this wall quad: its tier's top (see FRAG_COLOR, Crown)
  varying vec2 vWall;
  varying vec3 vWorld;
  varying vec3 vWorldN;
`
const VERT_MAIN = /* glsl */`
  {
    vGid = _gid;
    int gid = int(_gid + 0.5);
    int w = int(uTexW);
    ivec2 a = ivec2((gid * 2) % w, (gid * 2) / w);
    ivec2 b = ivec2((gid * 2 + 1) % w, (gid * 2 + 1) / w);
    vec4 f0 = texelFetch(uFeat, a, 0) * 255.0;
    vec4 f1 = texelFetch(uFeat, b, 0) * 255.0;
    vFeat = vec4(f0.r, f0.g / 16.0, f0.b + f0.a * 256.0, f1.r * 4.0);
    vFlags = f1;
    vStateV = texelFetch(uState, ivec2(gid % w, gid / w), 0);
    vKind = _kind;
    vWall = uv;
    vSegTop = uv.y;
    vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    vWorldN = normal;
  }
`

const FRAG_PARS = /* glsl */`
  uniform float uNight;
  uniform float uTime;
  uniform float uGhost;
  uniform float uHiddenBuilding;
  uniform vec3 uSelColor;
  uniform float uSnow;
  uniform float uWet;
  flat varying float vGid;
  flat varying vec4 vFeat;
  flat varying vec4 vFlags;
  flat varying vec4 vStateV;
  flat varying float vKind;
  flat varying float vSegTop;
  varying vec2 vWall;
  varying vec3 vWorld;
  varying vec3 vWorldN;
  ${hashGLSL}
  ${CUT_GLSL}

  // A box edge with a one-pixel filtered transition.
  float boxAA (vec2 p, vec4 r, vec2 w) {
    vec2 a = smoothstep(r.xy - w, r.xy + w, p);
    vec2 b = 1.0 - smoothstep(r.zw - w, r.zw + w, p);
    return a.x * a.y * b.x * b.y;
  }
  vec3 palette (float s, vec3 a, vec3 b, vec3 c, vec3 d) {
    float t = fract(s) * 4.0;
    if (t < 1.0) return mix(a, b, t);
    if (t < 2.0) return mix(b, c, t - 1.0);
    if (t < 3.0) return mix(c, d, t - 2.0);
    return mix(d, a, t - 3.0);
  }

  // Parallax room behind a window. p = 0..1 across the glass, rd in (x along wall, y up, z into wall).
  vec3 interior (vec2 p, vec3 rd, float rnd, float lit) {
    vec3 ro = vec3(p, 0.0);
    rd = normalize(rd);
    vec3 t = (step(0.0, rd) - ro) / (rd + vec3(1e-5));
    float d = min(t.x, min(t.y, t.z));
    vec3 hit = ro + rd * d;
    vec3 wallC = mix(vec3(0.62, 0.58, 0.52), vec3(0.42, 0.46, 0.5), hash11(rnd * 3.7));
    vec3 col;
    if (t.z <= t.x && t.z <= t.y) {          // back wall
      col = wallC * (0.7 + 0.3 * smoothstep(0.0, 1.0, hit.y));
      float furn = step(hit.y, 0.32 + 0.2 * hash11(rnd * 9.1)) * step(0.2, hit.x) * step(hit.x, 0.8);
      col = mix(col, wallC * 0.35, furn * 0.8);
    } else if (t.y <= t.x) {                 // floor or ceiling
      col = rd.y > 0.0 ? vec3(0.85, 0.84, 0.8) : vec3(0.26, 0.2, 0.16);
    } else {                                 // side walls
      col = wallC * 0.72;
    }
    float depthShade = mix(1.0, 0.55, clamp(hit.z, 0.0, 1.0));
    float keyLight = rd.y > 0.0 && t.y <= t.x && t.y <= t.z ? 1.4 : 1.0;
    return col * depthShade * keyLight * lit;
  }
`

const FRAG_COLOR = /* glsl */`
  if (abs(vGid - uHiddenBuilding) < 0.5 || cutAway(vWorld)) discard;
  float style = floor(vFeat.x + 0.5);
  float floorH = max(vFeat.y, 2.4);
  float seed = vFeat.z / 65535.0;
  float bHeight = vFeat.w;
  float kind = floor(vKind + 0.5);
  float isWall = step(kind, 0.5);

  vec3 sel = vStateV.rgb;
  float selAmt = vStateV.r;       // highlighted
  float dimAmt = vStateV.g;       // dimmed by a Selection elsewhere
  float heatAmt = vStateV.b;      // thematic value

  vec3 albedo = vec3(0.6);
  float rough = 0.85;
  float metal = 0.0;
  vec3 emis = vec3(0.0);
  vec3 tiltLocal = vec3(0.0);

  vec3 viewW = normalize(cameraPosition - vWorld);
  float dist = length(cameraPosition - vWorld);

  if (kind > 3.5) {
    // Pitched tile roof: courses run with world position.
    vec2 q = vWorld.xz * vec2(1.0, 3.0);
    float line = smoothstep(0.42, 0.5, abs(fract(q.y) - 0.5));
    vec3 tile = palette(seed * 3.1, vec3(0.42, 0.22, 0.16), vec3(0.26, 0.33, 0.3), vec3(0.34, 0.31, 0.3), vec3(0.5, 0.3, 0.2));
    float n = vnoise(vWorld.xz * 0.9);
    albedo = tile * (0.78 + 0.32 * n) * (1.0 - 0.28 * line * smoothstep(120.0, 40.0, dist));
    rough = 0.75;
  } else if (kind > 2.5) {
    // Roof plant: painted steel and tanks.
    albedo = mix(vec3(0.52, 0.53, 0.54), vec3(0.7, 0.72, 0.72), hash11(seed * 91.0 + floor(vWorld.x / 3.0)));
    rough = 0.55;
    metal = 0.2;
  } else if (kind > 1.5) {
    albedo = vec3(0.58, 0.57, 0.54) * (0.85 + 0.2 * vnoise(vWorld.xz * 1.3));
  } else if (kind > 0.5) {
    // Flat roof. Waterproofing colours and weathering are what make a dense city read as real from the air.
    vec3 c = palette(seed * 7.3,
      vec3(0.36, 0.34, 0.3), vec3(0.2, 0.32, 0.38), vec3(0.42, 0.36, 0.3), vec3(0.18, 0.34, 0.27));
    // Red, blue and green waterproof coatings are common, and they make a dense district read as real from above.
    float coat = fract(seed * 31.0);
    if (coat < 0.1) c = vec3(0.42, 0.16, 0.12);
    else if (coat < 0.17) c = vec3(0.14, 0.28, 0.42);
    else if (coat < 0.22) c = vec3(0.2, 0.36, 0.24);
    if (style > 2.5 && style < 3.5) c = palette(seed * 11.0, vec3(0.42, 0.39, 0.35), vec3(0.3, 0.28, 0.26), vec3(0.46, 0.32, 0.25), vec3(0.24, 0.3, 0.36));
    float n1 = fbm(vWorld.xz * 0.25);
    float n2 = vnoise(vWorld.xz * 2.1);
    float grid = 1.0 - 0.12 * smoothstep(0.46, 0.5, abs(fract(vWorld.x / 4.0) - 0.5)) * smoothstep(90.0, 30.0, dist);
    albedo = c * (0.65 + 0.55 * n1) * (0.9 + 0.2 * n2) * grid;
    rough = 0.92;
  } else {
    // ---- walls
    vec2 cell = vec2(vWall.x, vWall.y / floorH);
    vec2 fw = fwidth(cell) * 0.9;
    vec2 id = floor(cell);
    vec2 f = fract(cell);
    float rnd = hash21(id + vec2(seed * 137.0, seed * 59.0));
    float rndFloor = hash11(id.y * 0.37 + seed * 71.0);
    // How unresolved the pattern is on screen: once windows are smaller than a pixel, use the average.
    float lodFade = smoothstep(0.34, 0.9, max(fw.x, fw.y));

    // ---- Towers (ADR-0028): from an Aerial Route a tower reads by its floors, its vertical lines, its Crown and, at night,
    // its Light Bands. Bays and floors fade to their average one axis at a time, so the floors still read after the bays
    // have gone below a pixel.
    float tower = step(88.0, bHeight) * step(style, 2.5);
    float lodX = smoothstep(0.34, 0.9, fw.x);
    float lodY = smoothstep(0.34, 0.9, fw.y);
    if (tower > 0.5) {
      lodFade = lodY;
      rnd = mix(rnd, rndFloor, lodX);       // one window's tint would only shimmer once a bay is below a pixel
    }
    // The Crown is the top tier where the tower steps back (pipeline/03_building_tiles.py, tiers()), or its top few floors.
    // A wall quad reaching within 3 m of the stored height is on the top tier: its provoking vertex is a top corner. Where
    // that tier starts was read from the tile's geometry as it loaded (towerTiers): 0 when it is the whole building.
    float tierAt = vFlags.a;
    float oneTier = step(tierAt, 0.5);
    float crownD = mix(0.05, 0.1, hash11(seed * 29.3));
    float crownFrom = oneTier > 0.5 ? floor(bHeight * (1.0 - crownD) / floorH) * floorH : bHeight * (0.5 + tierAt / 510.0);
    float crown = tower * step(bHeight - 3.0, vSegTop) * step(crownFrom, vWall.y);

    vec3 wall;
    vec3 glass = vec3(0.05, 0.07, 0.09);
    vec4 win;
    float glassRough = 0.1;
    float glassMetal = 0.85;
    float reveal = 0.06;            // inset shading around each opening

    // Each building picks its own rhythm from its seed, so neighbours never look stamped from one mould.
    float rhythm = floor(fract(seed * 17.3) * 4.0) + 2.0;      // bays per group
    float groupPos = mod(id.x, rhythm);
    float atGroupEdge = step(groupPos, 0.5);

    if (style < 0.5) {
      // Curtain wall: glass floor to floor, thin mullions, opaque spandrels, strong floor lines.
      vec3 tint = palette(seed * 5.0, vec3(0.03, 0.09, 0.15), vec3(0.05, 0.12, 0.13), vec3(0.1, 0.11, 0.13), vec3(0.03, 0.06, 0.14));
      glass = tint * (0.5 + 0.6 * rnd);
      wall = palette(seed * 13.0, vec3(0.16, 0.2, 0.24), vec3(0.3, 0.3, 0.3), vec3(0.1, 0.12, 0.16), vec3(0.42, 0.38, 0.32));
      float heavy = step(0.5, fract(seed * 7.0));
      win = mix(vec4(0.03, 0.12, 0.97, 0.92), vec4(0.09, 0.2, 0.91, 0.86), heavy);
      glassRough = 0.03 + 0.08 * rnd;
      glassMetal = 0.95;
      reveal = 0.012;
      if (atGroupEdge > 0.5 && heavy > 0.5) win.x = 0.2;
    } else if (style < 1.5) {
      // Stone-faced office: punched openings with pilasters every few bays.
      wall = palette(seed * 5.0, vec3(0.5, 0.43, 0.34), vec3(0.36, 0.36, 0.38), vec3(0.58, 0.5, 0.4), vec3(0.28, 0.3, 0.34));
      win = vec4(0.16, 0.2, 0.84, 0.86);
      if (atGroupEdge > 0.5) win.x = 0.34;
      glass = vec3(0.03, 0.05, 0.07) * (0.7 + 0.5 * rnd);
      glassRough = 0.1;
      reveal = 0.09;
    } else if (style < 2.5) {
      // Housing: tile in banded colours, balconies in groups, air-conditioner ledges.
      vec3 tileA = palette(seed * 5.0, vec3(0.62, 0.55, 0.44), vec3(0.58, 0.56, 0.54), vec3(0.68, 0.5, 0.38), vec3(0.42, 0.46, 0.5));
      vec3 tileB = palette(seed * 5.0 + 0.37, vec3(0.42, 0.28, 0.2), vec3(0.32, 0.36, 0.4), vec3(0.5, 0.36, 0.26), vec3(0.28, 0.3, 0.34));
      wall = tileA;
      float band = step(0.5, fract(id.x / rhythm + 0.25)) * step(0.6, fract(seed * 23.0));
      wall = mix(wall, tileB, band);
      float balc = step(groupPos, rhythm * 0.5 - 0.5);
      win = balc > 0.5 ? vec4(0.08, 0.1, 0.92, 0.8) : vec4(0.24, 0.32, 0.76, 0.78);
      glass = vec3(0.03, 0.045, 0.055) * (0.6 + 0.9 * rnd);
      glassRough = 0.1;
      glassMetal = 0.6;
      reveal = 0.05;
      if (balc > 0.5) {
        // Balcony front: lighter slab with a dark gap above, read at any distance as horizontal banding.
        float front = step(f.y, 0.3);
        wall = mix(wall, wall * 1.2, front);
        float rail = smoothstep(0.015 + fw.y, 0.015, abs(f.y - 0.31));
        wall = mix(wall, vec3(0.12), rail);
      } else {
        // Air-conditioner ledge below the window.
        float ledge = boxAA(f, vec4(0.3, 0.06, 0.7, 0.2), fw);
        wall = mix(wall, wall * 0.55, ledge * step(0.55, rnd));
      }
    } else if (style < 3.5) {
      // Urban village: mismatched tile, small barred windows, water stains.
      wall = palette(seed * 9.0, vec3(0.6, 0.55, 0.46), vec3(0.62, 0.48, 0.4), vec3(0.46, 0.46, 0.44), vec3(0.68, 0.62, 0.56));
      float stain = fbm(vec2(vWorld.x + vWorld.z, vWorld.y * 0.35) * 0.6);
      wall *= 0.6 + 0.6 * stain;
      win = vec4(0.28, 0.32, 0.72, 0.76);
      glass = vec3(0.03, 0.035, 0.04);
      glassRough = 0.35;
      glassMetal = 0.2;
      if (rnd < 0.18) win = vec4(2.0);                 // some bays have no window
    } else if (style < 4.5) {
      // Campus red brick with white-painted window surrounds.
      float brick = smoothstep(0.86, 0.94, fract(vWorld.y * 3.8)) * smoothstep(60.0, 20.0, dist);
      float n = vnoise(vec2(vWorld.x + vWorld.z, vWorld.y) * 3.1);
      wall = vec3(0.42, 0.15, 0.1) * (0.82 + 0.34 * n);
      wall = mix(wall, vec3(0.55, 0.48, 0.42), brick * 0.5);
      win = vec4(0.27, 0.22, 0.73, 0.8);
      glass = vec3(0.04, 0.05, 0.05);
      glassRough = 0.14;
      glassMetal = 0.5;
      float surround = boxAA(f, win + vec4(-0.05, -0.05, 0.05, 0.05), fw);
      wall = mix(wall, vec3(0.74, 0.72, 0.66), surround);
    } else if (style < 5.5) {
      // Retail: shopfronts low down, coloured panels above.
      float isGround = 1.0 - step(1.0, id.y);
      wall = palette(seed * 5.0, vec3(0.4, 0.42, 0.45), vec3(0.62, 0.58, 0.54), vec3(0.26, 0.3, 0.36), vec3(0.5, 0.36, 0.28));
      win = isGround > 0.5 ? vec4(0.03, 0.1, 0.97, 0.82) : vec4(0.05, 0.3, 0.95, 0.74);
      if (atGroupEdge > 0.5 && isGround < 0.5) win = vec4(2.0);
      glass = vec3(0.04, 0.06, 0.08);
      glassRough = 0.05;
    } else {
      // Sheds: corrugated cladding with a high window band.
      wall = palette(seed * 5.0, vec3(0.4, 0.44, 0.46), vec3(0.2, 0.32, 0.42), vec3(0.5, 0.44, 0.36), vec3(0.32, 0.38, 0.36));
      float rib = 0.9 + 0.1 * sin(vWall.x * 60.0);
      wall *= mix(rib, 0.97, smoothstep(0.1, 0.3, fw.x * 10.0));
      win = vec4(0.1, 0.72, 0.9, 0.88);
      glass = vec3(0.08, 0.1, 0.12);
    }

    vec3 wallH = wall;                    // a tower's spandrels; its mullions and fins stay wall
    if (tower > 0.5) {
      float emph = hash11(seed * 53.1);   // under 0.4 the vertical lines lead, under 0.8 the floor bands, else an even grid
      if (style < 0.5) {
        // Whichever leads is a light metal; the other is a dark panel that reads as glass from the air.
        vec3 metalT = palette(seed * 19.0, vec3(0.44, 0.46, 0.48), vec3(0.56, 0.53, 0.48), vec3(0.34, 0.38, 0.42), vec3(0.62, 0.62, 0.6));
        vec3 darkT = glass * 1.4 + 0.02;
        wall = emph < 0.4 ? metalT : emph < 0.8 ? darkT : metalT * 0.85;
        wallH = emph < 0.4 ? darkT : emph < 0.8 ? metalT : metalT * 0.85;
        win = emph < 0.4 ? vec4(0.13, 0.05, 0.87, 0.97) : emph < 0.8 ? vec4(0.025, 0.2, 0.975, 0.95) : vec4(0.07, 0.13, 0.93, 0.95);
      }
      // Never thinner than about a pixel and a half, so they still read at the distances an Aerial Route keeps.
      if (win.x < 1.5) {
        float bandY = win.y + 1.0 - win.w;
        float addY = clamp(1.5 * fw.y - bandY, 0.0, max(0.5 - bandY, 0.0));
        win.y += addY * 0.75; win.w -= addY * 0.25;
        float bandX = win.x + 1.0 - win.z;
        float addX = clamp(1.5 * fw.x - bandX, 0.0, max(0.5 - bandX, 0.0));
        win.x += addX * 0.5; win.z -= addX * 0.5;
      }
    }

    // Shadow line under each floor ledge and a lit sill above it: the cheapest way to imply depth. The ground floor is usually
    // different from the rest of a building. One shade for the wall and a tower's spandrels alike.
    float ledgeMask = smoothstep(0.035 + fw.y, 0.0, f.y) * step(style, 2.5);
    float sill = smoothstep(0.045 + fw.y, 0.0, abs(f.y - 0.965)) * step(style, 2.5);
    float base = 1.0 - smoothstep(floorH * 0.98, floorH * 1.02, vWall.y);
    float shade = (1.0 - 0.42 * ledgeMask) * (1.0 + 0.154 * sill);
    if (style > 0.5 && style < 3.5) shade *= 1.0 - 0.38 * base;
    wall *= shade;
    wallH *= shade;

    // Window and its reveal, one axis at a time; on a tower, across the bays it's their average once they're below a pixel.
    vec4 wr = win + vec4(-reveal, -reveal, reveal, reveal);
    vec2 inW = smoothstep(win.xy - fw, win.xy + fw, f) * (1.0 - smoothstep(win.zw - fw, win.zw + fw, f));
    vec2 inR = smoothstep(wr.xy - fw, wr.xy + fw, f) * (1.0 - smoothstep(wr.zw - fw, wr.zw + fw, f));
    if (tower > 0.5) {
      inW.x = mix(inW.x, clamp(win.z - win.x, 0.0, 1.0), lodX);
      inR.x = mix(inR.x, clamp(wr.z - wr.x, 0.0, 1.0), lodX);
    }
    float mask = inW.x * inW.y * (1.0 - crown);
    float frame = (inR.x * inR.y - inW.x * inW.y) * (1.0 - crown);

    // Whole-wall weathering, stronger toward the base and in streaks below ledges.
    float grime = fbm(vec2((vWorld.x + vWorld.z) * 0.05, vWorld.y * 0.02));
    float weather = 0.82 + 0.3 * grime;

    // Average appearance once the pattern can't be resolved, to prevent moiré.
    float winArea = (win.z - win.x) * (win.w - win.y);
    winArea = clamp(winArea, 0.0, 1.0);
    vec3 wallAvg = wall;
    if (tower > 0.5) {
      float sp = clamp(1.0 - (win.w - win.y), 0.0, 1.0 - winArea);
      wallAvg = (wallH * sp + wall * (1.0 - winArea - sp)) / max(1.0 - winArea, 0.001);
      wall = mix(wall, wallH, 1.0 - inW.y);
    }
    wall *= weather;
    vec3 avg = mix(wallAvg * weather, glass, winArea);
    float avgRough = mix(0.85, glassRough + 0.1, winArea);
    float avgMetal = mix(0.0, glassMetal * 0.8, winArea);

    albedo = mix(wall, glass, mask);
    albedo = mix(albedo, wall * 0.42, clamp(frame, 0.0, 1.0));
    rough = mix(0.85, glassRough, mask);
    metal = mix(0.0, glassMetal, mask);
    // Individual panes are never quite coplanar. This is what breaks a reflection into a real curtain wall.
    tiltLocal = vec3(hash11(rnd * 31.7) - 0.5, hash11(rnd * 47.3) - 0.5, 0.0) * mask * 0.05 * (1.0 - lodFade);

    albedo = mix(albedo, avg, lodFade);
    rough = mix(rough, avgRough, lodFade);
    metal = mix(metal, avgMetal, lodFade);

    // ---- what's behind the glass
    vec3 N = vWorldN;
    vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
    vec3 rdW = -viewW;
    vec3 rdT = vec3(dot(rdW, T), dot(rdW, vec3(0.0, 1.0, 0.0)), dot(rdW, -N));
    vec2 inP = clamp((f - win.xy) / max(win.zw - win.xy, vec2(0.001)), 0.0, 1.0);

    // ---- demo corridor (ADR-0021): close up, real joinery. Windows get frames, mullions and a transom, panes differ,
    // a granite plinth meets the pavement, and a street building's ground floor becomes shopfronts under lit fascias.
    // By size on screen, not distance: a tower's floors read from the air as a house's do from the pavement.
    float corridor = step(0.5, vFlags.b) * (1.0 - smoothstep(0.05, 0.12, max(fw.x, fw.y)));
    if (corridor > 0.001) {
      vec2 span = max(win.zw - win.xy, vec2(0.001));
      vec2 pw = fw / span;
      float panes = style < 0.5 ? 2.0 : (span.x > 0.62 ? 3.0 : 2.0);
      float fr = fract(inP.x * panes);
      // Never thinner than about a pixel, so the joinery still reads on a tower seen from the air.
      vec2 hw = max(vec2(0.022, 0.024), pw * 0.75);
      float vLine = 1.0 - smoothstep(hw.x, hw.x + pw.x * 1.5, min(fr, 1.0 - fr) / panes);
      float transom = style < 0.5 ? 1.0 : abs(inP.y - 0.74);
      float hLine = 1.0 - smoothstep(hw.y, hw.y + pw.y * 1.5, min(min(inP.y, 1.0 - inP.y), transom));
      float frameM = max(vLine, hLine) * mask * corridor;
      float pane = hash21(id * 3.1 + vec2(floor(inP.x * panes), step(0.74, inP.y)) + seed * 13.0);
      albedo *= mix(1.0, 0.8 + 0.4 * pane, mask * corridor * (1.0 - frameM));
      tiltLocal += vec3(pane - 0.5, hash11(pane * 17.0) - 0.5, 0.0) * 0.03 * mask * corridor;
      vec3 frameCol = style < 0.5 ? vec3(0.52, 0.55, 0.58) : vec3(0.15, 0.16, 0.17);
      albedo = mix(albedo, frameCol, frameM);
      rough = mix(rough, 0.42, frameM);
      metal = mix(metal, 0.75, frameM);

      float plinth = (1.0 - smoothstep(0.42, 0.42 + fw.y * floorH, vWall.y)) * corridor;
      albedo = mix(albedo, vec3(0.13, 0.13, 0.14) * (0.85 + 0.3 * vnoise(vWorld.xz * 4.0 + vWorld.y)), plinth);
      rough = mix(rough, 0.5, plinth);

      // Housing, offices and shops; not campus halls, public buildings or sheds.
      float func = floor(vFlags.g + 0.5);
      float street = (1.0 - step(2.5, func)) * step(0.5, style) * (1.0 - step(5.5, style)) * (1.0 - step(2.5, style) * step(style, 4.5));
      float sampleFace = step(1.5, vFlags.b) * (1.0 - step(4.5, vFlags.b));
      float baseLevel = 1.0 - step(0.5, id.y);
      float shop = street * baseLevel * corridor * (1.0 - sampleFace);
      if (sampleFace > 0.5) {
        float streetDetail = baseLevel * (1.0 - smoothstep(0.10, 0.24, max(fw.x, fw.y)));
        float isOffice = 1.0 - step(0.5, abs(func - 1.0));
        float isCommercial = (1.0 - step(0.5, abs(func - 2.0))) * (1.0 - step(2.5, vFlags.b));
        float bay = hash11(id.x + seed * 0.19);
        vec3 stone = mix(vec3(0.39, 0.35, 0.29), vec3(0.29, 0.31, 0.29), isOffice);
        stone *= 0.81 + 0.24 * bay;
        float facePanel = boxAA(f, vec4(0.022, 0.075, 0.978, 0.94), fw);
        float activeBay = max(isOffice * step(0.20, bay), isCommercial * step(0.39, bay));
        vec4 opening = mix(vec4(0.15, 0.28, 0.85, 0.73), vec4(0.10, 0.13, 0.90, 0.83), activeBay);
        float recess = boxAA(f, opening + vec4(-0.025,-0.025,0.025,0.025), fw);
        float glazing = boxAA(f, opening, fw) * (1.0 - step(2.5, vFlags.b) * step(bay, 0.64));
        float transom = boxAA(f, vec4(opening.x, 0.66, opening.z, 0.68), fw) * glazing;
        float mullion = boxAA(f, vec4(0.482, opening.y, 0.518, opening.w), fw) * glazing * isOffice;
        float panelJoints = (1.0 - smoothstep(0.015, 0.015 + fw.y, abs(fract(vWall.y * 2.4) - 0.5))) * facePanel;
        vec3 surface = mix(stone * 0.64, stone, facePanel);
        surface *= 1.0 - 0.16 * panelJoints;
        surface = mix(surface, stone * 0.44, recess);
        vec3 glassBase = mix(vec3(0.087, 0.103, 0.095), vec3(0.053, 0.083, 0.093), isOffice);
        glassBase *= 0.86 + 0.34 * bay;
        surface = mix(surface, glassBase, glazing);
        surface = mix(surface, stone * 0.58, max(transom, mullion));
        float baseBand = 1.0 - smoothstep(0.28, 0.31 + fw.y * floorH, vWall.y);
        surface = mix(surface, stone * 0.54, baseBand);
        albedo = mix(albedo, surface, streetDetail);
        rough = mix(rough, mix(0.88, 0.58, glazing), streetDetail);
        metal = mix(metal, 0.06, streetDetail);
        float paneVariation = hash21(vec2(floor(id.x / 3.0), floor(id.y / 4.0)) + seed);
        albedo *= mix(1.0, 0.88 + 0.22 * paneVariation, (1.0 - baseLevel) * corridor);
      }
      if (shop > 0.001) {
        float glassM = boxAA(f, vec4(0.06, 0.04, 0.94, 0.72), fw) * shop;
        float fascia = boxAA(f, vec4(0.0, 0.78, 1.0, 0.95), fw) * shop;
        vec3 signCol = palette(hash11(id.x * 7.0 + seed * 3.0), vec3(0.72, 0.16, 0.1), vec3(0.08, 0.3, 0.6), vec3(0.85, 0.6, 0.1), vec3(0.1, 0.48, 0.3));
        albedo = mix(albedo, vec3(0.025, 0.035, 0.045), glassM);
        rough = mix(rough, 0.05, glassM);
        metal = mix(metal, 0.9, glassM);
        albedo = mix(albedo, signCol * 0.8, fascia);
        float open = step(0.3, hash21(id + vec2(seed * 5.0, 77.0)));
        // Shops keep their lights on by day too, which is what tells a shopfront from a dark window.
        emis += vec3(1.0, 0.8, 0.56) * glassM * open * (0.16 * uNight + 0.035 * (1.0 - uNight)) + signCol * 0.3 * fascia * uNight;
      }
    }

    // The Crown by day: on offices a screen of metal fins, one to a bay so they still part at an Aerial Route's distances,
    // over a dark plant room, or a glass lantern; on housing a plain band with pilasters. A single-tier tower gets a cornice
    // where its Crown begins. Mid-grey and not metallic (the lantern is glass): bright metal here overflows the highlights.
    if (crown > 0.5) {
      vec3 metalC = palette(seed * 23.0, vec3(0.4, 0.41, 0.42), vec3(0.46, 0.43, 0.38), vec3(0.33, 0.36, 0.4), vec3(0.5, 0.5, 0.49));
      float lantern = step(style, 0.5) * step(hash11(seed * 41.3), 0.3);
      float fx = abs(fract(vWall.x) - 0.5);
      // The gap between fins (half-width hwF) widens to stay visible, but never past two-thirds of a bay; once bays are
      // below a pixel, the fins' share of it.
      float hwF = clamp(fw.x * 0.75, 0.17, 0.33);
      float fin = clamp(mix(1.0 - smoothstep(0.5 - hwF - fw.x, 0.5 - hwF + fw.x, fx), 1.0 - 2.0 * hwF, lodX), 0.0, 1.0);
      vec3 cAlb = mix(vec3(0.05, 0.055, 0.06), metalC, fin);
      float cRough = mix(0.8, 0.45, fin);
      float cMetal = 0.0;
      if (lantern > 0.5) { cAlb = mix(glass * 1.5, metalC, fin * 0.5); cRough = mix(0.12, 0.45, fin); cMetal = mix(0.85, 0.25, fin); }
      if (style > 1.5) {
        float pil = 1.0 - smoothstep(0.08, 0.08 + fw.x, min(f.x, 1.0 - f.x));
        cAlb = min(mix(wall * 1.05, wall * 1.25, pil), vec3(0.55));
        cRough = 0.8; cMetal = 0.0;
      }
      float cornice = oneTier * (1.0 - smoothstep(0.9, 0.9 + 1.5 * fw.y * floorH, vWall.y - crownFrom));
      albedo = mix(cAlb, metalC * 1.15, cornice);
      rough = mix(cRough, 0.5, cornice);
      metal = mix(cMetal, 0.0, cornice);
      tiltLocal = vec3(0.0);
    }

    // Office lights drop earlier than homes; a bright floor here and there shows night cleaners.
    float isOffice = step(style, 1.5);
    float onChance = isOffice > 0.5 ? mix(0.12, 0.62, rndFloor) : 0.42;
    // A tower dressed in Light Bands keeps fewer and dimmer windows lit, or the bands drown in them.
    float scheme = hash11(seed * 71.9);
    float dressed = tower * step(0.25, scheme);
    onChance *= 1.0 - 0.3 * dressed;
    float pick = hash21(id + vec2(seed * 241.0, 17.0));
    float patch_ = vnoise(id * vec2(0.3, 0.55) + vec2(seed * 91.0, seed * 37.0));
    float on = step(pick, onChance * (0.25 + 1.5 * patch_));
    on = mix(on, clamp(onChance * (0.25 + 1.5 * patch_), 0.0, 1.0), lodX * tower);   // on a tower, a floor's share once bays blur
    float temp = hash21(id + vec2(seed * 11.0, 301.0));
    vec3 lamp = temp < 0.55 ? vec3(1.0, 0.72, 0.42) : temp < 0.9 ? vec3(1.0, 0.86, 0.66) : vec3(0.72, 0.84, 1.0);
    // On a tower, once its bays are below a pixel, one window's lamp and brightness would only flicker: their means instead.
    lamp = mix(lamp, vec3(0.972, 0.781, 0.562), lodX * tower);
    if (style < 0.5) lamp = mix(lamp, vec3(0.86, 0.92, 1.0), 0.45);
    // The tone mapper's exposure multiplies by 5.7, so radiance past about 0.15 here is already going white.
    // Staying below it is what keeps a lit window warm.
    float bright = mix(0.13 + 0.62 * pow(hash21(id + vec2(seed * 5.0, 9.0)), 2.0), 0.337, lodX * tower) * (1.0 - 0.35 * dressed);

    float close = smoothstep(420.0, 140.0, dist);
    vec3 room = vec3(0.0);
    if (close > 0.001) {
      float depth = style < 0.5 ? 0.42 : 0.6;
      vec3 rdI = vec3(rdT.x * max(vWall.x / max(length(vWall), 1.0), 0.3), rdT.y, rdT.z * depth);
      room = interior(inP, vec3(rdT.x, rdT.y, rdT.z * depth), rnd + seed, 1.0);
    }
    float nightOn = uNight * on;
    vec3 litFar = lamp * bright;
    vec3 litNear = room * lamp * bright * 1.15;
    vec3 glow = mix(litFar, litNear, close) * nightOn;
    // Average window light fades in as windows shrink to below a pixel, so a far district still twinkles.
    // Sub-pixel windows average to a low glow; buildings and bands of floors differ, so a far district isn't one flat wall.
    float farLit = onChance * winArea * 0.5 * (0.4 + 1.2 * hash11(seed * 9.1)) * (0.7 + 0.6 * vnoise(vec2(seed * 40.0, vWall.y / 14.0)));
    vec3 farGlow = lamp * farLit * uNight * (1.0 - crown);
    emis += mix(glow * mask, farGlow, lodFade);

    // In daylight the room is only visible through the glass at steep angles.
    if (close > 0.001) {
      float see = pow(1.0 - clamp(dot(viewW, N), 0.0, 1.0), 2.0);
      albedo = mix(albedo, room * 0.18, mask * (1.0 - see) * close * (1.0 - lodFade) * 0.55 * (1.0 - uNight));
    }

    // Light Bands (ADR-0028). By its seed a tower has none, lines along every first, second or third floor slab, lines up
    // its corners, or both; some Crowns are washed with light from below, a few outlined, the rest stay dark. Lines stay
    // about a pixel and a half wide, then fade to a glow once the floors are below a pixel. Fewer than half the Crowns are
    // lit, so the skyline isn't capped in snow.
    if (tower > 0.5 && uNight > 0.01) {
      vec3 led = palette(seed * 3.0, vec3(1.0, 0.84, 0.6), vec3(0.6, 0.84, 1.0), vec3(1.0, 0.96, 0.9), vec3(0.45, 1.0, 0.86));
      float pulse = 0.82 + 0.18 * sin(uTime * 0.5 - vWall.y * 0.04 + seed * 40.0);
      float k = 1.0 + floor(hash11(seed * 13.7) * 3.0);
      float hwY = clamp(0.75 * fw.y, 0.03, 0.12);
      float slab = (1.0 - smoothstep(hwY, hwY + fw.y, abs(fract(cell.y + 0.5) - 0.5))) * step(mod(floor(cell.y + 0.5), k), 0.5);
      // Slab lines on offices only; housing towers are outlined at the corners and Crown, as they are in Guangzhou.
      slab = mix(slab, 0.2 / k, lodY) * step(0.25, scheme) * (1.0 - step(0.55, scheme) * step(scheme, 0.75)) * step(style, 1.5);
      float hwX = max(0.04, 0.75 * fw.x);
      float corner = (1.0 - smoothstep(hwX, hwX + fw.x, f.x)) * step(id.x, 0.5) * max(step(0.55, scheme), step(1.5, style) * step(0.25, scheme)) * (1.0 - lodX)
        * step(1e-4, fw.x);                // a wall too short for a bay has no bays (uv.x is 0 across it): no corner there
      emis += led * (slab * 0.85 + corner) * pulse * uNight * (1.0 - crown);

      float crownLit = hash11(seed * 37.1);
      vec3 ledC = palette(seed * 5.7, vec3(1.0, 0.78, 0.45), vec3(0.5, 0.72, 1.0), vec3(0.95, 0.55, 0.9), vec3(1.0, 0.64, 0.32));
      float up = clamp((vWall.y - crownFrom) / max(bHeight - crownFrom, 1.0), 0.0, 1.0);
      float wash = crown * step(0.4, crownLit) * step(crownLit, 0.7) * (0.25 + 0.75 * up * up) * (1.0 - 0.45 * step(1.5, style));
      float hwT = max(0.35, 1.2 * fw.y * floorH);
      float outline = crown * step(0.7, crownLit) * step(crownLit, 0.85) * max(1.0 - smoothstep(hwT, hwT * 2.0, abs(vWall.y - crownFrom - 0.45)),
        1.0 - smoothstep(hwT, hwT * 2.0, abs(vSegTop - vWall.y)));
      emis += ledC * (wash * 0.9 + outline * 1.2) * pulse * uNight;
    }

    // Street-level glow from shopfronts bleeds up the lower floors at night.
    emis += vec3(1.0, 0.72, 0.46) * smoothstep(9.0, 0.0, vWall.y) * 0.05 * uNight * (0.4 + hash11(seed * 3.3));
  }

  // Rain darkens and sharpens; snow settles on what faces up.
  if (uWet > 0.001) {
    albedo *= mix(1.0, 0.6, uWet);
    rough = mix(rough, rough * 0.35, uWet);
  }
  if (uSnow > 0.001) {
    float up = smoothstep(0.35, 0.8, vWorldN.y);
    float amt = uSnow * up * (0.7 + 0.5 * vnoise(vWorld.xz * 0.4));
    albedo = mix(albedo, vec3(0.92, 0.94, 0.97), clamp(amt, 0.0, 1.0));
    rough = mix(rough, 0.9, clamp(amt, 0.0, 1.0));
    metal = mix(metal, 0.0, clamp(amt, 0.0, 1.0));
  }

  // Selection: a dimmed city and a clearly lit subject. Colour-coded highlight is what a Linkage shows.
  if (dimAmt > 0.003) {
    float l = dot(albedo, vec3(0.3, 0.59, 0.11));
    albedo = mix(albedo, vec3(l) * 0.4, dimAmt);
    emis *= 1.0 - 0.85 * dimAmt;
  }
  if (selAmt > 0.003) {
    albedo = mix(albedo, uSelColor * 0.5, selAmt * 0.75);
    metal *= 1.0 - selAmt;
    float rim = pow(1.0 - clamp(dot(viewW, vWorldN), 0.0, 1.0), 2.0);
    emis += uSelColor * (0.7 + 1.5 * rim) * selAmt;
  }
  // Building Inspect: the real façade kept, outlined by a glowing rim, the parapet and a base line, with the roof
  // faintly lit. Not a band at the top of the wall: the height it would need is stored in 4 m steps.
  float focusAmt = vStateV.a;
  if (focusAmt > 0.003) {
    float rimF = pow(1.0 - clamp(dot(viewW, vWorldN), 0.0, 1.0), 5.0);
    float edge = isWall * step(vWall.y, 0.3) + step(1.5, kind) * step(kind, 2.5);
    float roof = step(0.5, kind) * step(kind, 1.5);
    emis += uSelColor * (rimF * 0.6 + min(edge, 1.0) * 1.6 + roof * 0.35) * focusAmt;
  }
  if (heatAmt > 0.003) {
    vec3 hc = mix(vec3(0.12, 0.45, 0.95), mix(vec3(1.0, 0.8, 0.2), vec3(1.0, 0.22, 0.14), smoothstep(0.5, 1.0, heatAmt)), smoothstep(0.0, 0.5, heatAmt));
    albedo = mix(albedo, hc * 0.5, 0.75);
    emis += hc * 0.35 * uNight;
    metal *= 0.25;
  }

  diffuseColor.rgb = albedo;
`

export function createBuildingMaterial () {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, envMapIntensity: 1.0 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, cutUniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_MAIN}`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_COLOR}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = rough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = metal;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(normal + (viewMatrix * vec4(tiltLocal.x, tiltLocal.y, tiltLocal.x, 0.0)).xyz);`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += emis * 0.32;')
  }
  return m
}
