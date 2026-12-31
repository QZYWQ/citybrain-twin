// The Route being edited, drawn in the scene so the person can see where it goes.
import { BufferAttribute, BufferGeometry, Color, Group, Line, LineBasicMaterial, Points, PointsMaterial } from 'three'
import { buildRoute } from '../roam/route.js'

const STEP = 12         // metres between drawn points

export class RouteLine {
  constructor (engine) {
    this.group = new Group()
    this.group.visible = false
    const color = new Color(0.5, 1.15, 1.35)
    this.line = new Line(new BufferGeometry(), new LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.85 }))
    this.line.frustumCulled = false
    this.line.renderOrder = 40
    this.marks = new Points(new BufferGeometry(), new PointsMaterial({ color, size: 9, sizeAttenuation: false, depthTest: false, transparent: true }))
    this.marks.frustumCulled = false
    this.marks.renderOrder = 41
    this.group.add(this.line, this.marks)
    engine.scene.add(this.group)
  }

  show (waypoints, loop) {
    if (waypoints.length === 0) { this.group.visible = false; return }
    const marks = new Float32Array(waypoints.flatMap(w => w.p))
    this.marks.geometry.setAttribute('position', new BufferAttribute(marks, 3))
    if (waypoints.length >= 2) {
      const route = buildRoute(waypoints, { loop })
      const n = Math.max(2, Math.min(4000, Math.ceil(route.length / STEP)))
      const pts = new Float32Array((n + 1) * 3)
      for (let i = 0; i <= n; i++) pts.set(route.sample(route.length * i / n).p, i * 3)
      this.line.geometry.setAttribute('position', new BufferAttribute(pts, 3))
      this.line.visible = true
    } else {
      this.line.visible = false
    }
    this.group.visible = true
  }
}
