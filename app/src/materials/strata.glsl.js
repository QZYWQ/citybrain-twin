// The soil of the Pearl River delta, as every cut shows it: pavement over fill, sandy silt, clay, then weathered rock.
// Depths are illustrative (标示为示意), not from any borehole. Needs hashGLSL.
export const STRATA_GLSL = /* glsl */`
  // depth: metres below the surface. p: position on the cut face. scale: larger for a face seen from far away.
  vec3 strata (float depth, vec2 p, float scale) {
    float n = fbm(p * vec2(0.45, 1.3) / scale);
    float fine = fbm(p * 2.6 / scale + 7.0);
    float d = depth + (fbm(vec2(p.x * 0.16, 3.0)) - 0.5) * 0.7;
    vec3 c;
    if (depth < 0.34) c = vec3(0.05, 0.05, 0.054) * (0.85 + 0.3 * fine);                                // asphalt, always level
    else if (depth < 0.85) c = vec3(0.2, 0.185, 0.16) * (0.7 + 0.6 * fine);                             // graded stone base
    else if (d < 2.6) c = mix(vec3(0.17, 0.125, 0.085), vec3(0.11, 0.08, 0.055), fine);                 // made ground
    else if (d < 5.6) c = mix(vec3(0.25, 0.185, 0.115), vec3(0.17, 0.125, 0.08), fine);                 // sandy silt
    else if (d < 13.0) c = mix(vec3(0.14, 0.11, 0.09), vec3(0.09, 0.075, 0.065), fine);                 // clay
    else if (d < 30.0) c = mix(vec3(0.2, 0.14, 0.11), vec3(0.13, 0.09, 0.075), fine);                   // weathered red bed
    else c = mix(vec3(0.14, 0.115, 0.11), vec3(0.09, 0.08, 0.075), fine);                               // rock
    // Horizons are stained and soft, not ruled lines.
    float horizon = smoothstep(0.16, 0.0, abs(d - 2.6)) + smoothstep(0.16, 0.0, abs(d - 5.6)) + smoothstep(0.22, 0.0, abs(d - 13.0));
    c *= 1.0 - 0.3 * horizon;
    // Darker where it holds water, lighter where it's dry.
    c *= 0.72 + 0.56 * n;
    return c;
  }
`
