#!/usr/bin/env node
// Zero-dependency server: static bundle plus the spatial API (ADR-0005). Node 20.19+.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { Twin } from './network.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '..')
const PORT = +(process.env.PORT || 8080)
const HOST = process.env.HOST || '127.0.0.1'
const DIST = process.env.TWIN_DIST_DIR ? path.resolve(process.env.TWIN_DIST_DIR) : path.join(ROOT, 'dist')
const DATA = path.join(ROOT, 'data')
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream', '.webp': 'image/webp', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.map': 'application/json', '.wasm': 'application/wasm',
}
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg'])

export function createServer (twin) {
  const started = Date.now()
  const distRoot = fs.existsSync(DIST) ? fs.realpathSync(DIST) : DIST
  const json = (res, code, obj) => {
    const body = JSON.stringify(obj)
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(body)
  }
  const readBody = req => new Promise((resolve, reject) => {
    const parts = []
    let n = 0
    req.on('data', d => {
      n += d.length
      if (n > 2e6) { reject(new Error('body too large')); req.destroy() } else parts.push(d)
    })
    req.on('end', () => {
      try { resolve(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}) } catch (e) { reject(e) }
    })
    req.on('error', reject)
  })

  const routes = {
    'GET /api/health': () => ({ ok: true, uptimeS: Math.round((Date.now() - started) / 1000), buildings: twin.buildings.length, pipes: twin.pipes.length, nodes: twin.nodes.size, synthetic: twin.synthetic, loadMs: twin.loadMs }),
    'GET /api/overview': () => twin.overview(),
    'GET /api/meta': () => ({ synthetic: twin.synthetic, note: twin.note, campus: twin.campus, heightModel: twin.heights, report: twin.report }),
    'POST /api/buildings/query': (b) => {
      const ids = twin.filterBuildings(b)
      return { ids, stats: twin.buildingStats(ids) }
    },
    // Height-Limit Analysis: the fields of every building whose centre the box picked, and the same filter 框选 uses.
    // A missing polygon is no range, not a request for the whole table.
    'POST /api/buildings/height-limit': (b) => {
      if (!Array.isArray(b.polygon) || b.polygon.length < 3) return { buildings: [], queryMs: 0 }
      const t0 = process.hrtime.bigint()
      const ids = twin.filterBuildings({ polygon: b.polygon })
      return { buildings: twin.buildingHeights(ids), queryMs: Number(process.hrtime.bigint() - t0) / 1e6 }
    },
    'POST /api/pipes/query': (b) => {
      const t0 = process.hrtime.bigint()
      const ids = twin.filterPipes(b)
      const stats = twin.pipeStats(ids)
      return { ids, stats, queryMs: Number(process.hrtime.bigint() - t0) / 1e6 }
    },
    // Geometry of the Pipes around a point, so a click can be matched against what's actually drawn on screen.
    'POST /api/pipes/near': (b) => ({
      synthetic: twin.synthetic,
      pipes: twin.filterPipes(b).map(i => {
        const p = twin.pipes[i]
        return { id: p.id, z0: p.z0, z1: p.z1, g0: twin.nodes.get(p.from).ground, g1: twin.nodes.get(p.to).ground, dn: p.dn, coords: p.coords, layer: p.layer, service: p.service }
      }),
    }),
    // Simulated Sensors: positions made up by rule, readings simulated (CONTEXT.md, Provenance).
    'GET /api/sensors': () => ({ positions: '合成', readings: '模拟', ...twin.sensors() }),
    'POST /api/pipes/section': (b) => twin.crossSection(b.a, b.b),
    'POST /api/pipes/isolate': (b) => twin.isolate(b.pipe),
    'POST /api/selection': (b) => {
      // One box, both worlds: the single Selection that drives every chart.
      const t0 = process.hrtime.bigint()
      const bIds = twin.filterBuildings({ polygon: b.polygon })
      const pIds = b.layers?.length === 0 ? [] : twin.filterPipes({ polygon: b.polygon, layers: b.layers })
      return {
        buildings: { ids: bIds, stats: twin.buildingStats(bIds) },
        pipes: { ids: pIds, stats: twin.pipeStats(pIds) },
        queryMs: Number(process.hrtime.bigint() - t0) / 1e6,
      }
    },
  }

  const serveFile = (req, res, file) => {
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        return res.end('not found')
      }
      const ext = path.extname(file).toLowerCase()
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' }
      const wantGz = COMPRESSIBLE.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && st.size > 2048
      if (req.method === 'HEAD') {
        res.writeHead(200, { ...headers, 'Content-Length': st.size })
        return res.end()
      }
      const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range)
      if (range && !wantGz) {
        const s = range[1] ? +range[1] : 0
        const e = range[2] ? Math.min(+range[2], st.size - 1) : st.size - 1
        res.writeHead(206, { ...headers, 'Content-Range': `bytes ${s}-${e}/${st.size}`, 'Content-Length': e - s + 1 })
        return fs.createReadStream(file, { start: s, end: e }).pipe(res)
      }
      if (wantGz) {
        res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' })
        return fs.createReadStream(file).pipe(zlib.createGzip({ level: 4 })).pipe(res)
      }
      res.writeHead(200, { ...headers, 'Content-Length': st.size })
      fs.createReadStream(file).pipe(res)
    })
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    let p
    try { p = decodeURIComponent(url.pathname) } catch { return json(res, 400, { error: 'invalid path' }) }
    if (p.includes('\\') || p.includes('\0') || p.split('/').includes('..')) {
      return json(res, 403, { error: 'forbidden' })
    }
    try {
      if (p.startsWith('/api/')) {
        if (p === '/api/telemetry') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
          const send = () => res.write(`data: ${JSON.stringify(twin.simulated(Math.floor(Date.now() / 1000)))}\n\n`)
          send()
          const h = setInterval(send, 2000)
          req.on('close', () => clearInterval(h))
          return
        }
        const m = /^\/api\/buildings\/(\d+)$/.exec(p)
        if (m && req.method === 'GET') {
          const b = twin.buildings[+m[1]]
          if (!b) return json(res, 404, { error: 'unknown building' })
          const { ring, ...rest } = b
          return json(res, 200, { ...rest, servicePipe: twin.buildingService[+m[1]] })
        }
        const m2 = /^\/api\/pipes\/(\d+)$/.exec(p)
        if (m2 && req.method === 'GET') {
          const q = twin.pipes[+m2[1]]
          return q ? json(res, 200, twin.pipeRecord(q)) : json(res, 404, { error: 'unknown pipe' })
        }
        const h = routes[`${req.method} ${p}`]
        if (!h) return json(res, 404, { error: 'unknown route' })
        const body = req.method === 'POST' ? await readBody(req) : {}
        return json(res, 200, h(body))
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method not allowed' })
      const isData = p.startsWith('/data/')
      const base = isData ? DATA : distRoot
      const rel = isData ? p.slice('/data/'.length) : p === '/' ? 'index.html' : p.replace(/^\/+/, '')
      const file = path.normalize(path.join(base, rel))
      if (!file.startsWith(base + path.sep)) return json(res, 403, { error: 'forbidden' })
      let target
      try { target = await fs.promises.realpath(file) } catch (e) {
        if (e.code === 'ENOENT' || e.code === 'ENOTDIR' || e.code === 'ELOOP') return json(res, 404, { error: 'not found' })
        throw e
      }
      if (!target.startsWith(base + path.sep)) {
        return json(res, 403, { error: 'forbidden' })
      }
      if ([file, target].some(f => path.basename(f).startsWith('._') || path.basename(f) === '.DS_Store')) {
        return json(res, 404, { error: 'not found' })
      }
      return serveFile(req, res, target)
    } catch (e) {
      console.error(e)
      return json(res, 500, { error: 'internal error' })
    }
  })
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!fs.existsSync(path.join(DATA, 'features/buildings.json'))) {
    console.error(`Data bundle not found under ${DATA}. See README for how to build or restore it.`)
    process.exit(1)
  }
  const twin = new Twin(DATA)
  const srv = createServer(twin)
  srv.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is in use. Stop whatever is using it, or set PORT=xxxx and run again.`)
      process.exit(1)
    }
    throw e
  })
  srv.listen(PORT, HOST, () => {
    console.log(`CityBrain Twin ready in ${twin.loadMs} ms: http://${HOST}:${PORT}`)
    console.log(`  ${twin.buildings.length} buildings, ${twin.pipes.length} pipes, ${twin.nodes.size} nodes${twin.synthetic ? ' (Synthetic Network)' : ''}`)
  })
}
