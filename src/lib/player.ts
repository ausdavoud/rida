import { toast } from 'sonner'
import { ask, explain, Told } from '@/lib/api'
import { doc, holdPagesFor, pages, readPage, title, updateDoc, view, working } from '@/lib/documents'
import { isRead, partsOf, scriptOf, type Line, type Spot } from '@/lib/outline'
import { forgetVoice, markHeard, markVoiced } from '@/lib/progress'
import { joinMp3, joinWav, openRecording, type About } from '@/lib/recording'
import { load, save, signal } from '@/lib/store'
import { isWav, makeWav, sentenceEnds, silence, wordEnds, wordsOf } from '@/lib/text'

const SAMPLE_SECONDS = 10
const RATE = 24000
export const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3]

// ---------------------------------------------------------------- voices
/** `wav` is the sample (the presets are MP3, which uploads faster). `demo` is what the voice said once it was learned. */
export type Voice = { id: string; name: string; refText: string; wav: ArrayBuffer; language?: string; demo?: ArrayBuffer }
const SAMPLE_LINE = 'Good evening. Put the kettle on, find a comfortable chair, and I will read to you for a while.'
export const PRESETS: Record<string, string> = { nell: 'Warm, unhurried', otis: 'Deep, steady' }
/** As OmniVoice spells them. It knows hundreds; these are the ones most people will look for. */
export const LANGUAGES = ['English', 'Bengali', 'Chinese', 'Czech', 'Danish', 'Dutch', 'Finnish', 'French', 'German', 'Greek', 'Hebrew', 'Hindi', 'Hungarian', 'Indonesian', 'Italian', 'Japanese', 'Korean', 'Norwegian', 'Persian', 'Polish', 'Portuguese', 'Romanian', 'Russian', 'Spanish', 'Standard Arabic', 'Swedish', 'Thai', 'Turkish', 'Ukrainian', 'Urdu', 'Vietnamese']

export const voices = signal<Voice[]>([])
export async function loadVoices() {
  const presets = await Promise.all([['nell', 'Nell'], ['otis', 'Otis']].map(async ([id, name]) =>
    ({ id, name, refText: SAMPLE_LINE, wav: await (await ask(`/voices/${id}.mp3`)).arrayBuffer() })))
  voices.set([...presets, ...await load<Voice[]>('voices', (s) => s.getAll())])
}
export const voiceOf = (id: string | undefined, all = voices.get()) => all.find((v) => v.id === id) ?? all[0]

export async function chooseVoice(id: string) {
  const { state, spot } = player.get()
  localStorage.voice = id // the next document starts with the voice used last
  await updateDoc({ voice: id })
  if (state === 'playing' || state === 'loading') play(spot ?? undefined) // carry on from here in the new voice
  else stop()
}

const playable = (clip: ArrayBuffer) => new Blob([clip], { type: isWav(clip) ? 'audio/wav' : 'audio/mpeg' })
const toBytes = (samples: Float32Array) => new Uint8Array(Int16Array.from(samples, (v) => Math.max(-1, Math.min(1, v)) * 32767).buffer)
const samplesOf = async (clip: ArrayBuffer) => // the copy is because decoding empties the buffer it is given
  (await new OfflineAudioContext(1, 1, RATE).decodeAudioData(clip.slice())).getChannelData(0)

/** How far the voice being added is. It lives here, so closing the window does not stop it. */
export type Cloning = { voice: Voice; state: 'learning' | 'ready' | 'failed'; began: number; expected: number; why?: string }
export const cloning = signal<Cloning | null>(null)
/** Whether the window for adding a voice is open. */
export const adding = signal(false)

type NewVoice = { name: string; file: File; transcript?: string; language?: string }
/** Any audio file in, plain 24 kHz mono WAV out, which every engine understands. */
export async function addVoice({ name, file, transcript = '', language }: NewVoice) {
  const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer())
    .catch(() => { throw new Told('That recording could not be opened. Try an MP3, M4A or WAV file.') })
  if (sound.duration < 3) throw new Told('That is too short to learn a voice from. Use 3 to 10 seconds of speech.')
  // Without a transcript the recording can be cut to fit. With one, the two have to stay equal.
  if (transcript && sound.duration > 20) throw new Told(`That recording is ${Math.round(sound.duration)} seconds long. With a transcript, use 20 seconds or less.`)
  const offline = new OfflineAudioContext(1, Math.round(RATE * (transcript ? sound.duration : Math.min(sound.duration, SAMPLE_SECONDS))), RATE)
  const source = new AudioBufferSourceNode(offline, { buffer: sound })
  source.connect(offline.destination)
  source.start()
  const wav = await makeWav([toBytes((await offline.startRendering()).getChannelData(0))], RATE).arrayBuffer()
  const voice: Voice = { id: crypto.randomUUID(), name, refText: transcript, wav, ...(language && { language }) }
  await save('voices', (s) => { s.put(voice) })
  await loadVoices()
  learn(voice)
}
/** Sends the sample and has the voice say one line, so that the wait is over before the first page is played. */
export async function learn(voice: Voice) {
  // What the server and the worker do cannot be watched from here, so the bar follows how long this took last time.
  const bytes = voice.wav.byteLength, pace = Number(localStorage.learnPace) || 1 / 20 // milliseconds for each byte
  const now: Cloning = { voice, state: 'learning', began: Date.now(), expected: 6000 + bytes * pace }
  const tell = (changes: Partial<Cloning>) => { if (cloning.get()?.voice.id === voice.id) cloning.set({ ...now, ...changes }) }
  cloning.set(now)
  try {
    // Its own words, when they are known, are sure to be in a language it speaks.
    const demo = await record(voice, voice.refText || SAMPLE_LINE)
    localStorage.learnPace = Math.max(0.001, (Date.now() - now.began - 6000) / bytes)
    await save('voices', (s) => { s.put({ ...voice, demo }) })
    await loadVoices()
    tell({ state: 'ready', voice: { ...voice, demo } })
    if (adding.get()) return
    cloning.set(null)
    toast.success(`${voice.name} is ready.`, doc.get() ? { action: { label: 'Use this voice', onClick: () => chooseVoice(voice.id) } } : {})
  } catch (error) {
    tell({ state: 'failed', why: explain(error) })
    if (adding.get()) return
    cloning.set(null)
    toast.error(`${voice.name} is saved, but not learned yet. ${explain(error)}`, { duration: 10_000, action: { label: 'Try again', onClick: () => learn(voice) } })
  }
}
export async function removeVoice(id: string) {
  if (doc.get()?.voice === id) await chooseVoice('nell')
  await save('voices', (s) => { s.delete(id) })
  await forgetVoice(id)
  await loadVoices()
}

const preview = new Audio()
export function hear(voice: Voice, original = false) {
  pause()
  URL.revokeObjectURL(preview.src)
  preview.src = URL.createObjectURL(playable(original ? voice.wav : voice.demo ?? voice.wav))
  preview.play()
}
export const hush = () => preview.pause()

// ---------------------------------------------------------------- the script: everything that will be read aloud, in order
export { partsOf, type Spot }
export const script = () => scriptOf(pages.get())
const order = (a: Spot, b: Spot) => a.page - b.page || a.block - b.block || a.part - b.part
const lineAt = (lines: Line[], spot: Spot) => lines.findIndex((line) => order(line, spot) >= 0)

// ---------------------------------------------------------------- recordings
const base64 = (buffer: ArrayBuffer) => new Promise<string>((done) => {
  const reader = new FileReader()
  reader.onload = () => done((reader.result as string).split(',')[1])
  reader.readAsDataURL(new Blob([buffer]))
})
const AHEAD = 1500 // characters to have recorded beyond the passage being read: a minute and a half, for lines that stall
let making = '' // the passage a recording job is waiting for
let wanted: string[] = [] // jumping elsewhere drops recordings that were lined up but not begun
const flights = new Map<string, Promise<ArrayBuffer>>()
let queue: Promise<unknown> = Promise.resolve() // one passage at a time: these engines are single GPUs

const record = async (voice: Voice, text: string, signal?: AbortSignal) => {
  const body = JSON.stringify({ text, refText: voice.refText, language: voice.language, refAudio: await base64(voice.wav) })
  return (await ask('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal })).arrayBuffer()
}
export const clipKey = (id: string, voice: string, text: string) => `${id}/${voice}/${text}`
/** The recording of a passage, made now if there is none. */
export function clip(text: string, voiceId: string, forJob = false) {
  const voice = voiceOf(voiceId), signal = working(), id = doc.get()!.id
  const key = clipKey(id, voice.id, text)
  if (forJob) making = key
  if (!flights.has(key)) {
    flights.set(key, (async () => {
      const saved = await load<ArrayBuffer | undefined>('clips', (s) => s.get(key))
      if (saved) return saved
      const mine = queue.then(async () => {
        signal.throwIfAborted()
        if (key !== making && !wanted.includes(key)) throw new DOMException('No longer needed', 'AbortError')
        return record(voice, text, signal)
      })
      queue = mine.catch(() => {})
      const sound = await mine
      await save('clips', (s) => { s.put(sound, key) })
      markVoiced(id, voice.id, [text])
      return sound
    })().finally(() => flights.delete(key)))
  }
  return flights.get(key)!
}

// ---------------------------------------------------------------- playback
type Player = { state: 'idle' | 'loading' | 'playing' | 'paused'; spot: Spot | null; sentence: number; note: string }
const REST: Player = { state: 'idle', spot: null, sentence: 0, note: '' }
export const player = signal<Player>(REST)
/** Characters read so far. Separate from `player`, because it changes several times a second. */
export const passed = signal(0)
export const speed = signal(Number(localStorage.speed) || 1)
/** Whether single words light up, and which one of its sentence is being said. */
export const byWord = signal(localStorage.byWord === '1')
export const word = signal(-1)
export function setByWord(on: boolean) {
  localStorage.byWord = on ? '1' : ''
  byWord.set(on)
}
/** Whether the page on screen keeps up with the voice. Turning pages by hand switches it off. */
export const follow = signal(true)
/** How fast the voice speaks at normal speed, learnt from what it has said. */
let pace = { characters: 15, seconds: 1 }
export const secondsFor = (characters: number) => characters / (pace.characters / pace.seconds) / speed.get()

const sound = new Audio()
sound.defaultPlaybackRate = speed.get()
export function setSpeed(value: number) {
  localStorage.speed = value
  sound.defaultPlaybackRate = sound.playbackRate = value
  speed.set(value)
}

let turn = 0 // changes on every play, jump or stop, so older loops notice and leave
const set = (changes: Partial<Player>) => player.set({ ...player.get(), ...changes })

export function pause() {
  if (player.get().state === 'loading') turn++ // nothing is sounding yet: just stop waiting
  sound.pause()
  if (player.get().state !== 'idle') set({ state: 'paused', note: '' })
}
export function stop() {
  turn++
  sound.pause()
  sound.removeAttribute('src')
  set({ state: 'idle', note: '' })
}

const savedSpot = (id: string): Spot | null => JSON.parse(localStorage.getItem(`at/${id}`) ?? 'null')

/** Puts the voice where it was when this document was last open. */
export function restore() {
  stop()
  const spot = savedSpot(doc.get()!.id)
  const { lines } = script()
  const line = spot && lines[lineAt(lines, spot)]
  player.set({ ...REST, spot: line ? { page: line.page, block: line.block, part: line.part } : null })
  passed.set(line?.from ?? 0)
  follow.set(true)
  view.set(line?.page ?? 0)
}

/** Moves to a place without starting to read. */
export function cue(page: number, block = 0) {
  stop()
  const { lines, total } = script(), line = lines[lineAt(lines, { page, block, part: 0 })]
  // An unread page has nothing to say yet, but playing from there reads it first. So the place is kept as asked.
  const spot = line && isRead(pages.get()[page]) ? { page: line.page, block: line.block, part: line.part } : { page, block, part: 0 }
  set({ sentence: 0, spot })
  passed.set(line?.from ?? total)
  view.set(page)
}

export async function play(from?: Spot, sentence = 0) {
  const mine = ++turn, id = doc.get()!.id, voice = voiceOf(doc.get()!.voice).id
  sound.pause()
  hush()
  let at = from ?? player.get().spot ?? { page: 0, block: 0, part: 0 }
  if (from) follow.set(true)
  try {
    for (;;) {
      const { lines } = script()
      const i = lineAt(lines, at), now = lines[i]
      const unread = pages.get().find((p) => (p.state === 'waiting' || p.state === 'reading') && p.index >= at.page && (!now || p.index < now.page))
      if (unread) { // the voice caught up with the reader, or the reader was stopped
        if (unread.state === 'waiting') readPage(unread.index)
        set({ state: 'loading', note: `Waiting for page ${unread.index + 1}` })
        await new Promise((done) => setTimeout(done, 300))
        if (mine !== turn) return
        continue
      }
      if (!now) {
        stop()
        localStorage.setItem(`at/${id}`, JSON.stringify({ page: 0, block: 0, part: 0 }))
        player.set({ ...REST, note: lines.length ? 'End of the document' : 'There is nothing to read aloud yet' })
        passed.set(0)
        return
      }
      at = { page: now.page, block: now.block, part: now.part }
      set({ state: 'loading', spot: at, sentence, note: 'Preparing the voice' })
      passed.set(now.from)
      localStorage.setItem(`at/${id}`, JSON.stringify(at))
      if (follow.get()) view.set(at.page)
      wanted = lines.slice(i).filter((line) => line.from < now.from + now.text.length + AHEAD).map((line) => clipKey(id, voice, line.text))
      const ahead = lines.slice(i, i + wanted.length).map((line) => clip(line.text, voice))
      holdPagesFor(Promise.allSettled(ahead.slice(0, 3))) // on a slow line, page uploads would leave the listener waiting
      const recording = await ahead[0]
      if (mine !== turn) return
      const samples = await samplesOf(recording)
      const silent = silence(samples, RATE), ends = sentenceEnds(silent, samples.length / RATE, now.sentences)
      const words = now.sentences.map((s, n) => wordEnds(silent, ends[n - 1] ?? 0, ends[n], wordsOf(s.show)))
      if (mine !== turn) return
      pace = { characters: pace.characters + now.text.length, seconds: pace.seconds + samples.length / RATE }

      URL.revokeObjectURL(sound.src)
      sound.src = URL.createObjectURL(playable(recording))
      if (sentence) sound.currentTime = ends[sentence - 1] + 0.01 // clearly inside it, so the one before does not count as heard
      const ended = new Promise<void>((done, fail) => {
        sound.onended = () => done()
        sound.onerror = () => fail(new Told('That recording could not be played.'))
      })
      const track = () => {
        if (mine !== turn) return
        const current = Math.max(0, ends.findIndex((end) => sound.currentTime < end)), last = player.get().sentence
        if (current > last) markHeard(now, last, current)
        if (current !== last) set({ sentence: current })
        const saying = byWord.get() ? words[current].findIndex((end) => sound.currentTime < end) : -1
        if (saying !== word.get()) word.set(saying)
        passed.set(now.from + now.text.length * Math.min(1, sound.currentTime / ends.at(-1)!))
      }
      sound.ontimeupdate = track
      const frame = () => { if (mine === turn && !sound.ended) { if (!sound.paused) track(); requestAnimationFrame(frame) } }
      await sound.play()
      set({ state: 'playing', note: '' })
      requestAnimationFrame(frame)
      await ended
      if (mine !== turn) return
      markHeard(now, player.get().sentence, now.sentences.length)
      at = { ...at, part: at.part + 1 }
      sentence = 0
    }
  } catch (error) {
    if (mine !== turn || (error as Error).name === 'AbortError') return
    wanted = [] // the rest of the queue would fail too, one slow answer at a time
    sound.removeAttribute('src')
    set({ state: 'paused', note: '' })
    toast.error(explain(error), { id: 'voice', duration: 10_000 })
  }
}

export function toggle() {
  const { state } = player.get()
  if (state === 'playing' || state === 'loading') return pause()
  if (state === 'paused' && sound.src && !sound.ended && sound.currentTime > 0) {
    hush()
    sound.play()
    return set({ state: 'playing', note: '' })
  }
  play()
}
export function step(by: number) {
  const { lines } = script(), { spot } = player.get()
  if (!lines.length) return
  const i = spot ? lineAt(lines, spot) : 0
  play(lines[Math.max(0, Math.min(lines.length - 1, (i < 0 ? lines.length : i) + by))])
}
export function seek(characters: number) {
  const { lines } = script()
  const line = lines.findLast((l) => l.from <= characters)
  if (line) play(line)
}

if ('mediaSession' in navigator) { // the keyboard's own media keys
  navigator.mediaSession.setActionHandler('play', toggle)
  navigator.mediaSession.setActionHandler('pause', toggle)
  navigator.mediaSession.setActionHandler('previoustrack', () => step(-1))
  navigator.mediaSession.setActionHandler('nexttrack', () => step(1))
}
export const announce = () => { navigator.mediaSession.metadata = new MediaMetadata({ title: title(doc.get()!.name), artist: 'Rida' }) }

// ---------------------------------------------------------------- recordings as files
/** Joins the recordings of some passages into one file. */
export async function collect(texts: string[], voice: string, naming: Omit<About, 'app' | 'clips'>) {
  const id = doc.get()!.id
  const clips = await Promise.all(texts.map(async (text) => ({ text, sound: (await load<ArrayBuffer>('clips', (s) => s.get(clipKey(id, voice, text))))! })))
  if (!clips.some((c) => isWav(c.sound))) return { blob: joinMp3(clips, naming), extension: 'mp3' }
  // shortcut: engines that answer in WAV are joined in memory, about 170 MB an hour. For long books, have them answer in MP3.
  for (const c of clips) if (!isWav(c.sound)) c.sound = await makeWav([toBytes(await samplesOf(c.sound))], RATE).arrayBuffer()
  return { blob: joinWav(clips, naming), extension: 'wav' }
}

/** Takes the recordings back out of a file saved earlier. They are matched by their text, so the document may have been added anew. */
export async function importAudio(file: File) {
  const id = doc.get()!.id, saved = await openRecording(file).catch(() => null)
  if (!saved) throw new Told(`“${file.name}” was not saved by Rida, so there is no telling which words belong to which second.`)
  const { document: from, clips, voice: { id: voiceId, name } } = saved.about
  const here = new Set(script().lines.map((line) => line.text)), known = clips.filter((c) => here.has(c.text)).length
  if (!known && from !== title(doc.get()!.name)) throw new Told(`“${file.name}” belongs to “${from}”. Open that document, then load it there.`)
  let voice = voices.get().find((v) => v.id === voiceId)
  if (!voice) { // removed since, or from another browser. A passage it read is as good a sample as any.
    const long = clips.filter((c) => c.text.length >= 60).sort((a, b) => a.text.length - b.text.length)[0] ?? clips[0]
    voice = { id: voiceId, name, refText: long.text, wav: await saved.clip(long) }
    const added = voice
    await save('voices', (s) => { s.put(added) })
    await loadVoices()
  }
  for (let i = 0; i < clips.length; i += 50) { // a few at a time, so a whole book is never in memory at once
    const some = await Promise.all(clips.slice(i, i + 50).map(async (c) => ({ key: clipKey(id, voiceId, c.text), sound: await saved.clip(c) })))
    await save('clips', (s) => { for (const { key, sound } of some) s.put(sound, key) })
  }
  markVoiced(id, voiceId, clips.map((c) => c.text))
  return { voice, passages: clips.length, known }
}
