// What ?perf shows (stop-line 9): frame rate, CPU time per frame split into scene update and draw submission, draw
// calls and triangles across every pass, tiles still loading, main-thread long tasks, and GPU time where the browser
// offers a timer. Off unless asked for, so it costs nothing otherwise.

const WINDOW_S = 10

export class Perf {
  constructor (renderer) {
    this.renderer = renderer
    renderer.info.autoReset = false            // the post stack renders several times a frame; count them all
    this.tickMs = 0; this.submitMs = 0; this.calls = 0; this.tris = 0; this.gpuMs = null
    this.longTasks = []                        // [time, duration] within the last WINDOW_S
    this.switches = []                         // [label, ms] for mode changes, newest last
    try {
      this._obs = new PerformanceObserver(list => {
        for (const e of list.getEntries()) this.longTasks.push([e.startTime, e.duration])
      })
      this._obs.observe({ type: 'longtask', buffered: true })
    } catch { this._obs = null }               // not every browser reports long tasks
    const gl = renderer.getContext()
    this._ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    this._gl = gl
    this._queries = []
  }

  get gpuTimer () { return !!this._ext }

  tick (ms) { this.tickMs = this.tickMs * 0.9 + ms * 0.1 }

  beginFrame () {
    this.renderer.info.reset()
    if (this._ext && this._queries.length < 3) {
      const q = this._gl.createQuery()
      this._gl.beginQuery(this._ext.TIME_ELAPSED_EXT, q)
      this._open = q
    }
  }

  endFrame (submitMs) {
    const info = this.renderer.info.render
    this.calls = info.calls
    this.tris = info.triangles
    this.submitMs = this.submitMs * 0.9 + submitMs * 0.1
    if (this._open) {
      this._gl.endQuery(this._ext.TIME_ELAPSED_EXT)
      this._queries.push(this._open)
      this._open = null
    }
    this._readQueries()
  }

  _readQueries () {
    const gl = this._gl
    while (this._queries.length) {
      const q = this._queries[0]
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break
      const disjoint = gl.getParameter(this._ext.GPU_DISJOINT_EXT)
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT)
      gl.deleteQuery(q)
      this._queries.shift()
      if (!disjoint) this.gpuMs = this.gpuMs == null ? ns / 1e6 : this.gpuMs * 0.9 + ns / 1e6 * 0.1
    }
  }

  // A mode change, timed for its synchronous part. Returns what fn returned.
  timed (label, fn) {
    const t0 = performance.now()
    const out = fn()
    this.switches.push([label, performance.now() - t0])
    if (this.switches.length > 8) this.switches.shift()
    return out
  }

  recentLongTasks (now = performance.now()) {
    this.longTasks = this.longTasks.filter(([t]) => now - t < WINDOW_S * 1000)
    return { count: this.longTasks.length, worst: this.longTasks.reduce((m, [, d]) => Math.max(m, d), 0) }
  }
}
