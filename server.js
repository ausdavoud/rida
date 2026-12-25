import { createServer } from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EngineError, checkWorker, ocr, speak } from './engines.js'

const ROOT = fileURLToPath(new URL('.', import.meta.url))
const SETTINGS = process.env.SETTINGS_FILE ?? join(ROOT, 'settings.json')
const PORT = Number(process.env.PORT ?? 4321)
const MAX_BODY = 25 * 1024 * 1024
const ENGINE_TIMEOUT = 5 * 60 * 1000

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.pdf': 'application/pdf', '.ipynb': 'application/x-ipynb+json',
}
// What pdf.js loads while it runs. Everything else the browser needs is built into dist/.
const VENDOR = /^\/vendor\/pdfjs-dist\/(cmaps|standard_fonts|wasm)\//

const DEFAULTS = { ocr: 'text', speak: 'space', ocrUrl: '', speakUrl: '', paddleToken: '', hfToken: '' }

async function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(await readFile(SETTINGS, 'utf8')) }
  } catch (error) {
    if (error.code === 'ENOENT') return { ...DEFAULTS }
    throw error
  }
}

/** Tokens go in but never come back out to the page. */
const publicSettings = ({ paddleToken, hfToken, ...rest }) => ({ ...rest, hasPaddleToken: !!paddleToken, hasHfToken: !!hfToken })

function checkSettings(input, current) {
  const next = { ...current }
  for (const key of Object.keys(DEFAULTS)) {
    if (typeof input[key] === 'string') next[key] = input[key].trim()
  }
  if (next.ocr !== 'text' && !Object.hasOwn(ocr, next.ocr)) throw new EngineError('Unknown page reader.')
  if (!Object.hasOwn(speak, next.speak)) throw new EngineError('Unknown voice engine.')
  for (const url of [next.ocrUrl, next.speakUrl]) {
    if (url && !/^https?:\/\//.test(url)) throw new EngineError('A worker address must start with http:// or https://')
  }
  return next
}

async function readBody(req) {
  const parts = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > MAX_BODY) throw new EngineError('That is too large to send in one piece.')
    parts.push(part)
  }
  return Buffer.concat(parts)
}

const json = (res, status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))

const api = {
  'GET /api/settings': async (req, res) => json(res, 200, publicSettings(await loadSettings())),
  'PUT /api/settings': async (req, res) => {
    const next = checkSettings(JSON.parse(await readBody(req)), await loadSettings())
    await writeFile(SETTINGS, JSON.stringify(next, null, 2), { mode: 0o600 })
    json(res, 200, publicSettings(next))
  },
  'POST /api/check': async (req, res, signal) => json(res, 200, await checkWorker(JSON.parse(await readBody(req)).url, signal)),
  'POST /api/ocr': async (req, res, signal) => {
    const image = await readBody(req)
    const settings = await loadSettings()
    if (!Object.hasOwn(ocr, settings.ocr)) throw new EngineError('Connect a page reader first.')
    json(res, 200, await ocr[settings.ocr](image, settings, signal))
  },
  'POST /api/speak': async (req, res, signal) => {
    const { text, language, refAudio, refText } = JSON.parse(await readBody(req))
    const settings = await loadSettings()
    const sound = await speak[settings.speak]({ text, language, refAudio: Buffer.from(refAudio, 'base64'), refText }, settings, signal)
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(sound)
  },
}

async function serveFile(rawPath, res) {
  const path = normalize(rawPath) // resolves any ".." before the folder is chosen, so it cannot climb out
  const file = VENDOR.test(path) ? join(ROOT, 'node_modules', path.slice('/vendor'.length)) : join(ROOT, 'dist', path === '/' ? 'index.html' : path)
  try {
    const body = await readFile(file)
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body)
  } catch {
    json(res, 404, { error: 'Not found' })
  }
}

export async function handle(req, res) {
  // shortcut: one person on their own machine, saved tokens and all. Add accounts before hosting this for others.
  // The Host and Sec-Fetch-Site checks stop other websites from spending those tokens through localhost.
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')
  const site = req.headers['sec-fetch-site']
  let path
  try {
    path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
  } catch {
    return json(res, 400, { error: 'Bad address' })
  }
  if (!local || (path.startsWith('/api/') && site && site !== 'same-origin')) return json(res, 403, { error: 'Forbidden' })

  const handler = api[`${req.method} ${path}`]
  if (!handler) return serveFile(path, res)

  const gone = new AbortController()
  res.on('close', () => gone.abort())
  try {
    await handler(req, res, AbortSignal.any([gone.signal, AbortSignal.timeout(ENGINE_TIMEOUT)]))
  } catch (error) {
    if (gone.signal.aborted) return
    if (!(error instanceof EngineError) && error.name !== 'TimeoutError') console.error(error)
    const message = error instanceof EngineError ? error.message
      : error.name === 'TimeoutError' ? 'That took more than five minutes, so it was stopped.' : 'Something broke on the server. Its log has the details.'
    json(res, 502, { error: message })
  }
}

export const server = createServer(handle)

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, '127.0.0.1', () => console.log(`Rida is at http://localhost:${PORT}`))
}
