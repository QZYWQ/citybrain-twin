import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'node:path'
import fs from 'node:fs'

// Dev server serves runtime data from ../data so the bundle and the data stay separate on disk.
const dataDir = path.resolve(__dirname, '../data')
function serveData () {
  return {
    name: 'serve-data',
    configureServer (server) {
      server.middlewares.use('/data', (req, res, next) => {
        const file = path.join(dataDir, decodeURIComponent(req.url.split('?')[0]))
        if (!file.startsWith(dataDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
          res.statusCode = 404
          return res.end('not found')
        }
        res.setHeader('Content-Length', fs.statSync(file).size)
        fs.createReadStream(file).pipe(res)
      })
    },
  }
}

// The Cesium check page runs from the bundle: 23 MB, and it means the check needs no network.
function copyCesium () {
  return {
    name: 'copy-cesium',
    apply: 'build',
    writeBundle ({ dir }) {
      fs.cpSync(path.resolve(__dirname, 'node_modules/cesium/Build/Cesium'), path.resolve(dir, 'cesium'), { recursive: true })
    },
  }
}

export default defineConfig({
  plugins: [vue(), serveData(), copyCesium()],
  base: './',
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://127.0.0.1:' + (process.env.TWIN_API_PORT || '8080'), changeOrigin: true } },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 4000,
    target: 'es2022',
  },
})
