/**
 * Label page server:  node scripts/eval/serve.mjs  →  http://127.0.0.1:4178
 * Serves label.html plus the local eval folder under /data, and saves labels.json on PUT.
 * Binds to this machine only.
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DIR } from './analyze.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const TYPES = { '.html': 'text/html', '.json': 'application/json', '.m4a': 'audio/mp4' }

const handler = (req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0])
  if (req.method === 'PUT' && url === '/data/labels.json') {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      try { JSON.parse(body) } catch { res.writeHead(400).end(); return }
      fs.writeFileSync(path.join(DIR, 'labels.json'), body)
      res.writeHead(204).end()
    })
    return
  }
  const page = { '/': 'label.html', '/demo': 'demo.html' }[url]
  const file = page ? path.join(here, page) : path.join(DIR, path.normalize(url.replace(/^\/data\//, '')))
  if (!page && (!url.startsWith('/data/') || !file.startsWith(DIR))) { res.writeHead(404).end(); return }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404).end(); return }
    const head = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' }
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '') // the audio element needs ranges to seek
    if (m) {
      const start = Number(m[1])
      const end = m[2] ? Number(m[2]) : st.size - 1
      res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 })
      fs.createReadStream(file, { start, end }).pipe(res)
    } else {
      res.writeHead(200, { ...head, 'Content-Length': st.size })
      fs.createReadStream(file).pipe(res)
    }
  })
}
for (const host of ['127.0.0.1', '::1']) http.createServer(handler).listen(4178, host) // both loopbacks: 'localhost' may mean either
console.log('Label page: http://localhost:4178')
