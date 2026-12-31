// The night sky over a city. The Bruneton model goes black once the sun is down, which is true of a desert and
// false of Guangzhou: low cloud picks up the street light and the horizon stays warm. Added over the sky model,
// and part of the scene, so the river reflects it too.
import { AdditiveBlending, BackSide, Mesh, ShaderMaterial, SphereGeometry } from 'three'
import { shared } from '../materials/building.js'
import { hashGLSL } from '../materials/shared.glsl.js'

const RADIUS = 150000

export class NightSky {
  constructor (engine) {
    const material = new ShaderMaterial({
      side: BackSide,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      uniforms: { uNight: shared.uNight, uTime: shared.uTime },
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main () {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        precision highp float;
        uniform float uNight, uTime;
        varying vec3 vDir;
        ${hashGLSL}
        void main () {
          vec3 d = normalize(vDir);
          float y = max(d.y, 0.0);
          vec3 horizon = vec3(0.042, 0.03, 0.036);
          vec3 zenith = vec3(0.0032, 0.0062, 0.0165);
          vec3 c = mix(horizon, zenith, pow(y, 0.3));
          // Thin cloud lit from below, strongest low in the sky where the city's light reaches it.
          vec2 q = d.xz / (y + 0.14);
          float cloud = smoothstep(0.42, 0.82, fbm(q * 0.9 + vec2(uTime * 0.004, 0.0)));
          c += vec3(0.014, 0.012, 0.018) * cloud * smoothstep(0.5, 0.02, y);
          gl_FragColor = vec4(c * uNight, 1.0);
        }
      `,
    })
    this.mesh = new Mesh(new SphereGeometry(RADIUS, 32, 16), material)
    // Glass and wet ground reflect the same sky through the environment map.
    engine.envScene.add(new Mesh(new SphereGeometry(4000, 24, 12), material))
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -500
    engine.scene.add(this.mesh)
  }

  update (camera) {
    this.mesh.position.copy(camera.position)
    this.mesh.visible = shared.uNight.value > 0.002
  }
}
