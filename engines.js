// Where the heavy work happens. To swap a provider, add one function here and one choice in src/connections.tsx.
//   ocr(image: Buffer, settings, signal)                    -> { width?, height?, blocks: [{ label, text, bbox }] }
//   speak({ text, language?, refAudio: Buffer, refText }, settings, signal) -> WAV or MP3 Buffer
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

/** An error whose message is safe and useful to show to the person using the app. */
export class EngineError extends Error {}

const PADDLE_JOBS = 'https://paddleocr.aistudio-app.com/api/v2/ocr/jobs'
const SPACE = 'https://k2-fsa-omnivoice.hf.space/gradio_api'

async function request(who, url, options) {
  let res
  try {
    res = await fetch(url, options)
  } catch (cause) {
    if (options.signal?.aborted) throw options.signal.reason
    throw new EngineError(`${who} could not be reached. Check your connection and its address.`, { cause })
  }
  if (res.ok) return res
  const body = await res.text(), detail = body.trimStart().startsWith('<') ? '' : body.slice(0, 200) // a web page explains nothing here
  if (res.status === 401 || res.status === 403) throw new EngineError(`${who} refused the access token.`)
  if (res.status === 429) throw new EngineError(`${who} says today's free quota is used up.`)
  throw Object.assign(new EngineError(`${who} answered with an error (${res.status}). ${detail}`.trim()), { status: res.status })
}

export function toPage(result) {
  return {
    width: result.width,
    height: result.height,
    blocks: result.parsing_res_list.map((b) => ({ label: b.block_label, text: b.block_content, bbox: b.block_bbox })),
  }
}

async function paddle(image, { paddleToken }, signal) {
  if (!paddleToken) throw new EngineError('Add your PaddleOCR access token first.')
  const who = 'PaddleOCR'
  const headers = { Authorization: `Bearer ${paddleToken}` }
  const data = async (res) => {
    const body = await res.json()
    if (body.code) throw new EngineError(`PaddleOCR: ${body.msg}`)
    return body.data
  }
  const form = new FormData()
  form.append('model', 'PaddleOCR-VL-1.6')
  form.append('optionalPayload', '{}')
  form.append('file', new Blob([image]), 'page.jpg')
  const { jobId } = await data(await request(who, PADDLE_JOBS, { method: 'POST', headers, body: form, signal }))
  for (;;) {
    await sleep(1500, null, { signal })
    const job = await data(await request(who, `${PADDLE_JOBS}/${encodeURIComponent(jobId)}`, { headers, signal }))
    if (job.state === 'failed') throw new EngineError(`PaddleOCR could not read this page. ${job.errorMsg ?? ''}`)
    if (job.state !== 'done') continue
    const jsonl = await (await request(who, job.resultUrl.jsonUrl, { signal })).text()
    return toPage(JSON.parse(jsonl.trim().split('\n')[0]).result.layoutParsingResults[0].prunedResult)
  }
}

async function space({ text, language, refAudio, refText }, { hfToken }, signal) {
  const who = 'The free OmniVoice Space'
  const auth = hfToken ? { Authorization: `Bearer ${hfToken}` } : {}
  const form = new FormData()
  form.append('files', new Blob([refAudio]), refAudio.subarray(0, 4).equals(Buffer.from('RIFF')) ? 'voice.wav' : 'voice.mp3')
  const [path] = await (await request(who, `${SPACE}/upload`, { method: 'POST', headers: auth, body: form, signal })).json()
  const file = { path, meta: { _type: 'gradio.FileData' } }
  // text, language, reference, its transcript, instruct, steps, guidance, denoise, speed, duration, trim prompt, tidy output
  const input = [text, language || 'Auto', file, refText || null, null, 32, 2, true, 1, null, true, true]
  const call = `${SPACE}/call/_clone_fn`
  const started = await request(who, call, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ data: input }), signal,
  })
  const { event_id } = await started.json()
  const events = await (await request(who, `${call}/${event_id}`, { headers: auth, signal })).text()
  const last = events.trim().split('\n\n').at(-1)
  const payload = JSON.parse(last.slice(last.indexOf('data: ') + 6))
  // ZeroGPU reports a spent quota as a bare "error" event with no reason attached.
  if (last.startsWith('event: error')) {
    throw new EngineError(payload?.error ?? `${who} stopped. Its daily free quota is probably used up${hfToken ? '' : '; a Hugging Face token gives you more'}.`)
  }
  const [audio, status] = payload
  if (!audio) throw new EngineError(`OmniVoice: ${status}`)
  return Buffer.from(await (await request(who, audio.url, { headers: auth, signal })).arrayBuffer())
}

const workerUrl = (base, path) => {
  if (!base) throw new EngineError('Add the address your worker printed first.')
  return base.replace(/\/+$/, '') + path
}

/** A worker's address dies with it, and then the tunnel answers in its place. */
const callWorker = (url, options) => request('Your worker', url, options).catch((error) => {
  throw [404, 502, 503, 504].includes(error.status)
    ? new EngineError('Your worker is no longer running. Start its notebook again, then paste the new address under Connections.') : error
})

/** Asks a worker what it can do. Each worker answers GET {address} with { jobs, gpu }. */
export async function checkWorker(url, signal) {
  if (!/^https?:\/\//.test(url ?? '')) throw new EngineError('A worker address starts with http:// or https://')
  const answer = await request('Your worker', url.trim().replace(/\/+$/, ''), { signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]) })
    .catch((error) => {
      if (error.name === 'TimeoutError') throw new EngineError('Your worker did not answer within 45 seconds. Is its notebook still running?')
      throw error.status ? new EngineError('No worker is running at this address. Kaggle prints a new one on every run.') : error
    })
  const { jobs, gpu } = await answer.json().catch(() => ({}))
  if (!Array.isArray(jobs)) throw new EngineError('Something answered at this address, but it is not a Rida worker.')
  return { jobs: jobs.map(String), gpu: String(gpu ?? '') }
}

export const ocr = {
  paddle,
  worker: async (image, settings, signal) =>
    (await callWorker(workerUrl(settings.ocrUrl, '/ocr'), { method: 'POST', body: image, signal })).json(),
}

// Voices each worker already holds. A sample takes longer to upload than a passage takes to speak, so send it once.
const heard = new Map()

export const speak = {
  space,
  worker: async ({ text, language, refAudio, refText }, settings, signal) => {
    const url = workerUrl(settings.speakUrl, '/speak')
    const send = (job) => callWorker(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, language: language || undefined, ...job }), signal,
    })
    const sample = createHash('sha256').update(JSON.stringify([url, refText || null])).update(refAudio).digest('hex')
    let res
    if (heard.has(sample)) {
      res = await send({ voice: heard.get(sample) }).catch((error) => {
        if (error.status !== 410) throw error // 410: the worker restarted and forgot it
      })
    }
    res ??= await send({ ref_audio: refAudio.toString('base64'), ref_text: refText || null })
    const voice = res.headers.get('X-Voice')
    if (voice) heard.set(sample, voice)
    return Buffer.from(await res.arrayBuffer())
  },
}
