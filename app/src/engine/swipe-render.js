// Both images use the same camera matrix and full composer viewport. Only the final GPU copy
// uses the divider, so changing the ratio cannot affect projection, sampling or exposure.
import { HalfFloatType, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, WebGLRenderTarget } from 'three'
import { CopyPass } from 'postprocessing'

export class SwipeRender {
  constructor (engine) {
    this.engine = engine
    this.targets = [0, 1].map(() => new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false }))
    this.copy = new CopyPass(this.targets[0], false)
    this.scene = new Scene()
    this.camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
    this.material = new ShaderMaterial({
      uniforms: { left: { value: this.targets[0].texture }, right: { value: this.targets[1].texture }, ratio: { value: 0.5 } },
      vertexShader: 'varying vec2 vUv; void main () { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D left, right;
        uniform float ratio;
        varying vec2 vUv;
        void main () {
          gl_FragColor = vUv.x < ratio ? texture2D(left, vUv) : texture2D(right, vUv);
          #include <colorspace_fragment>
        }`,
      depthTest: false,
      depthWrite: false,
    })
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.material)
    this.scene.add(this.quad)
    engine.composer.addPass(this.copy)
    this.copy.renderToScreen = false
  }

  render (dt, session, draw) {
    const { renderer, composer } = this.engine
    const { width, height } = composer.inputBuffer
    const resized = this.targets[0].width !== width || this.targets[0].height !== height
    if (resized) for (const target of this.targets) target.setSize(width, height)
    const { mode, ratio, apply } = session
    const refreshBoth = resized || mode !== this.mode
    const side = this.nextSide ?? 0
    const before = renderer.getRenderTarget()
    try {
      for (const index of refreshBoth ? [0, 1] : [side]) {
        this.copy.renderTarget = this.targets[index]
        apply(index, () => draw(dt))
      }
      this.nextSide = 1 - side
      this.mode = mode
      this.material.uniforms.ratio.value = ratio
      renderer.setRenderTarget(null)
      renderer.render(this.scene, this.camera)
    } finally {
      renderer.setRenderTarget(before)
    }
  }

  dispose () {
    this.engine.composer.removePass(this.copy)
    this.copy.dispose()
    for (const target of this.targets) target.dispose()
    this.quad.geometry.dispose()
    this.material.dispose()
  }
}
