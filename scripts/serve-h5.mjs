#!/usr/bin/env node
/**
 * H5 網頁版本地伺服器（電腦麥克風用）
 *
 * 為甚麼要有 H5 版：微信用戶端與開發者工具模擬器不採集電腦麥克風（官方限制）。
 * 用電腦時開 H5 版，瀏覽器會用 getUserMedia 拿電腦（或外接）麥克風；
 * 瀏覽器要求安全來源，所以要在 http://localhost 或 https 下開。
 *
 * 用法：
 *   npm run build:h5     # 產出 dist-h5/
 *   npm run serve:h5     # http://localhost:10086
 *   （可加 H5_PORT=9000 換埠）
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..', process.env.H5_DIR || 'dist-h5')
const PORT = Number(process.env.H5_PORT || 10086)
const HOST = process.env.H5_HOST || '127.0.0.1'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8'
}

if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
  console.error(`❌ 找不到 ${ROOT}/index.html，先執行：npm run build:h5`)
  process.exit(1)
}

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost')
    let rel = decodeURIComponent(url.pathname)
    if (rel.endsWith('/')) rel += 'index.html'
    let file = path.normalize(path.join(ROOT, rel))
    if (!file.startsWith(ROOT)) {
      res.writeHead(403)
      res.end('forbidden')
      return
    }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      // SPA（hash router）後備
      file = path.join(ROOT, 'index.html')
    }
    const ext = path.extname(file).toLowerCase()
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    })
    fs.createReadStream(file).pipe(res)
  } catch (e) {
    res.writeHead(500)
    res.end(String(e && e.message ? e.message : e))
  }
})

server.listen(PORT, HOST, () => {
  console.log(`🌐 H5 網頁版已啟動：http://localhost:${PORT}`)
  console.log('   1) 用 Chrome／Safari 開啟（localhost 屬安全來源，可用麥克風）')
  console.log('   2) 第一次按「開始說話」時，瀏覽器會詢問麥克風權限 → 允許')
  console.log('   3) 網頁版走「近實時分片」：邊說邊出字；停止後定稿成盲文')
  console.log('   Ctrl+C 結束')
})
