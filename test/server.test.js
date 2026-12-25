import assert from 'node:assert/strict'
import { mkdtemp, stat } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

process.env.SETTINGS_FILE = join(await mkdtemp(join(tmpdir(), 'readme-')), 'settings.json')
const { server } = await import('../server.js')
before(() => new Promise((done) => server.listen(0, '127.0.0.1', done)))
after(() => server.close())

// node:http rather than fetch, so the test can forge Host and send unresolved ".." paths
const call = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((done, fail) => {
  const req = request({ port: server.address().port, host: '127.0.0.1', path, method, headers }, (res) => {
    let text = ''
    res.on('data', (part) => { text += part }).on('end', () => done({ status: res.statusCode, text }))
  })
  req.on('error', fail).end(body)
})
const put = (settings) => call('/api/settings', { method: 'PUT', body: JSON.stringify(settings) })

test('tokens are stored privately and never sent back', async () => {
  const saved = await put({ ocr: 'paddle', paddleToken: 'sekrit' })
  assert.equal(saved.status, 200)
  assert.ok(!saved.text.includes('sekrit'))
  assert.equal(JSON.parse((await call('/api/settings')).text).hasPaddleToken, true)
  assert.equal((await stat(process.env.SETTINGS_FILE)).mode & 0o777, 0o600)
  assert.equal(JSON.parse((await put({ speak: 'worker', speakUrl: 'http://gpu/k' })).text).hasPaddleToken, true, 'other changes keep the token')
})

test('nonsense settings are refused', async () => {
  for (const bad of [{ ocr: 'constructor' }, { speak: 'text' }, { speakUrl: 'file:///etc/passwd' }]) assert.equal((await put(bad)).status, 502)
})

test('a worker address is checked, and a dead one is explained', async () => {
  const worker = createServer((req, res) => res.end(JSON.stringify({ jobs: ['ocr'], gpu: 'T4' })))
  await new Promise((done) => worker.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${worker.address().port}/key`
  const check = () => call('/api/check', { method: 'POST', body: JSON.stringify({ url }) })
  assert.deepEqual(JSON.parse((await check()).text), { jobs: ['ocr'], gpu: 'T4' })
  await new Promise((done) => { worker.close(done); worker.closeAllConnections() })
  const dead = await check()
  assert.equal(dead.status, 502)
  assert.match(dead.text, /Your worker could not be reached/)
})

test('other websites and other host names cannot reach the API', async () => {
  assert.equal((await call('/api/settings', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403)
  assert.equal((await call('/api/settings', { headers: { Host: 'evil.example' } })).status, 403)
})

test('only public files are served', async () => {
  assert.equal((await call('/')).status, 200)
  assert.equal((await call('/vendor/pdfjs-dist/wasm/openjpeg.wasm')).status, 200)
  for (const path of ['/vendor/pdfjs-dist/package.json', '/engines.js', '/../server.js', '/%2e%2e/settings.json', '/vendor/pdfjs-dist/%2e%2e/%2e%2e/server.js', '/vendor/pdfjs-dist/../../../server.js', '/%zz']) {
    assert.ok([400, 404].includes((await call(path)).status), path)
  }
})
