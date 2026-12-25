import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { checkWorker, ocr, speak } from '../engines.js'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

/** Answers each request in turn and records what was asked. */
function fake(...answers) {
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), ...options })
    const answer = answers.shift()
    return answer instanceof Response ? answer : Response.json(answer)
  }
  return calls
}
const signal = new AbortController().signal
const block = { block_label: 'text', block_content: 'Hello', block_bbox: [1, 2, 3, 4] }

test('PaddleOCR: sends the page, waits for the job, returns its blocks', async () => {
  const calls = fake(
    { code: 0, data: { jobId: 'a/b' } },
    { code: 0, data: { state: 'running' } },
    { code: 0, data: { state: 'done', resultUrl: { jsonUrl: 'https://files.example/r.jsonl' } } },
    new Response(`${JSON.stringify({ result: { layoutParsingResults: [{ prunedResult: { width: 10, height: 20, parsing_res_list: [block] } }] } })}\n`),
  )
  const page = await ocr.paddle(Buffer.from('jpg'), { paddleToken: 'secret' }, signal)
  assert.deepEqual(page, { width: 10, height: 20, blocks: [{ label: 'text', text: 'Hello', bbox: [1, 2, 3, 4] }] })
  assert.equal(calls[0].body.get('model'), 'PaddleOCR-VL-1.6')
  assert.match(calls[1].url, /jobs\/a%2Fb$/)
  assert.equal(calls[3].headers, undefined, 'the token must not follow the link to the result file')
})

test('PaddleOCR: explains a missing token, a bad token, a spent quota and a failed job', async () => {
  await assert.rejects(ocr.paddle(null, {}, signal), /Add your PaddleOCR access token/)
  fake(new Response('', { status: 401 }))
  await assert.rejects(ocr.paddle(Buffer.from(''), { paddleToken: 'x' }, signal), /refused the access token/)
  fake(new Response('', { status: 429 }))
  await assert.rejects(ocr.paddle(Buffer.from(''), { paddleToken: 'x' }, signal), /quota is used up/)
  fake({ data: { jobId: '1' } }, { data: { state: 'failed', errorMsg: 'too blurry' } })
  await assert.rejects(ocr.paddle(Buffer.from(''), { paddleToken: 'x' }, signal), /too blurry/)
})

test('OmniVoice Space: uploads the sample, clones it, downloads the recording', async () => {
  const calls = fake(['/tmp/v.wav'], { event_id: 'e1' },
    new Response('event: heartbeat\ndata: null\n\nevent: complete\ndata: [{"url":"https://space.example/out.wav"},"Done."]\n\n'), new Response('RIFF'))
  const wav = await speak.space({ text: 'Hi', refAudio: Buffer.from('w'), refText: '' }, {}, signal)
  assert.equal(wav.toString(), 'RIFF')
  const { data } = JSON.parse(calls[1].body)
  assert.equal(data[0], 'Hi')
  assert.equal(data[2].path, '/tmp/v.wav')
  assert.equal(data[3], null, 'an empty transcript must be null so OmniVoice listens for itself')
})

test('OmniVoice Space: a bare error event is explained as a spent quota', async () => {
  fake(['/tmp/v.wav'], { event_id: 'e1' }, new Response('event: error\ndata: null\n\n'))
  await assert.rejects(speak.space({ text: 'Hi', refAudio: Buffer.from('w') }, {}, signal), /quota.*Hugging Face token/)
})

test('checking a worker: tells apart a worker, a stopped one and another website', async () => {
  const calls = fake({ jobs: ['ocr', 'speak'], gpu: '2 × Tesla T4' }, new Response('', { status: 404 }), new Response('<html>'))
  assert.deepEqual(await checkWorker('http://gpu/key/ ', signal), { jobs: ['ocr', 'speak'], gpu: '2 × Tesla T4' })
  assert.equal(calls[0].url, 'http://gpu/key')
  await assert.rejects(checkWorker('http://gpu/old', signal), /No worker is running/)
  await assert.rejects(checkWorker('http://gpu/site', signal), /not a Rida worker/)
  await assert.rejects(checkWorker('gpu/key', signal), /starts with http/)
})

test('own worker: needs an address and forgives a trailing slash', async () => {
  await assert.rejects(speak.worker({ refAudio: Buffer.from('') }, { speakUrl: '' }, signal), /address/)
  const calls = fake(new Response('RIFF'))
  await speak.worker({ text: 'Hi', refAudio: Buffer.from('w'), refText: 'ref' }, { speakUrl: 'http://gpu/key/' }, signal)
  assert.equal(calls[0].url, 'http://gpu/key/speak')
  assert.deepEqual(JSON.parse(calls[0].body), { text: 'Hi', ref_audio: 'dw==', ref_text: 'ref' })
})

test('own worker: a stopped worker is explained, without the web page that took its place', async () => {
  const settings = { speakUrl: 'http://gpu/k', ocrUrl: 'http://gpu/k' }
  fake(new Response('<!DOCTYPE html>', { status: 404 }), new Response('', { status: 502 }), new Response('\n<html>', { status: 500 }))
  await assert.rejects(speak.worker({ text: 'Hi', refAudio: Buffer.from('w') }, settings, signal), /no longer running.*Connections/)
  await assert.rejects(ocr.worker(Buffer.from(''), settings, signal), /no longer running/)
  await assert.rejects(ocr.worker(Buffer.from(''), settings, signal), { message: 'Your worker answered with an error (500).' })
})

test('own worker: uploads a voice once, and again only if the worker forgot it', async () => {
  const wav = () => new Response('RIFF', { headers: { 'X-Voice': 'v1' } })
  const calls = fake(wav(), wav(), new Response('', { status: 410 }), wav(), wav(), new Response('', { status: 500 }))
  const say = (text, refText = 'ref') =>
    speak.worker({ text, refAudio: Buffer.from('w'), refText, language: '' }, { speakUrl: 'http://gpu/once' }, signal)
  const full = { ref_audio: 'dw==', ref_text: 'ref' }
  for (const text of ['a', 'b', 'c']) assert.equal((await say(text)).toString(), 'RIFF')
  await say('d', 'another transcript')
  await assert.rejects(say('e'), /error \(500\)/)
  assert.deepEqual(calls.map((c) => JSON.parse(c.body)), [
    { text: 'a', ...full }, { text: 'b', voice: 'v1' }, { text: 'c', voice: 'v1' }, { text: 'c', ...full },
    { text: 'd', ...full, ref_text: 'another transcript' }, { text: 'e', voice: 'v1' },
  ])
})

test('the language of a voice goes along with every passage, and only when it is known', async () => {
  const worker = fake(new Response('RIFF', { headers: { 'X-Voice': 'v' } }), new Response('RIFF'))
  for (const text of ['a', 'b']) await speak.worker({ text, language: 'French', refAudio: Buffer.from('fr'), refText: 'oui' }, { speakUrl: 'http://gpu/fr' }, signal)
  assert.deepEqual(worker.map((c) => JSON.parse(c.body).language), ['French', 'French'])
  const space = (language) => {
    const calls = fake(['/v'], { event_id: 'e' }, new Response('event: complete\ndata: [{"url":"https://s/o.wav"},"Done."]\n\n'), new Response('RIFF'))
    return speak.space({ text: 'a', language, refAudio: Buffer.from('w') }, {}, signal).then(() => JSON.parse(calls[1].body).data[1])
  }
  assert.deepEqual([await space('French'), await space(undefined)], ['French', 'Auto'])
})
