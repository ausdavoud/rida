// Saving voiced passages as one file, and taking them back out of it. No DOM in here.
import { makeWav, readWav } from './text.ts'

/** Written inside every saved file, so that it can be matched to its text again. `at` counts from where the sound begins. */
// Saved files are marked with the app's first name, `readme`. Changing it would make the older ones unloadable.
export type About = { app: 'readme'; document: string; title: string; voice: { id: string; name: string }; clips: { text: string; at: number; size: number }[] }
type Clip = { text: string; sound: ArrayBuffer }
type Naming = Omit<About, 'app' | 'clips'>
const BREATH = 0.35 // seconds between passages

const encode = (text: string) => new TextEncoder().encode(text)
const ascii = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length))

// ---------------------------------------------------------------- MP3: joined as it is, so a whole book never has to be decoded
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] } as Record<number, number[]>
const KBITS = { v1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], v2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] }

function frameAt(bytes: Uint8Array, at: number) {
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1] & 0xe6) !== 0xe2) return null // not the start of a layer 3 frame
  const version = (bytes[at + 1] >> 3) & 3, v1 = version === 3
  const rate = RATES[version]?.[(bytes[at + 2] >> 2) & 3], kbits = KBITS[v1 ? 'v1' : 'v2'][bytes[at + 2] >> 4]
  if (!rate || !kbits) return null
  const mono = bytes[at + 3] >> 6 === 3, samples = v1 ? 1152 : 576
  return { rate, samples, info: v1 ? (mono ? 17 : 32) : mono ? 9 : 17, size: Math.floor(samples / 8 * kbits * 1000 / rate) + ((bytes[at + 2] >> 1) & 1) }
}

/** Just the sound of an MP3: no tags, and no index of a length that will no longer be true. */
function soundOf(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer)
  let from = ascii(bytes, 0, 3) === 'ID3' ? 10 + synchsafe(bytes, 6) : 0
  const first = frameAt(bytes, from)
  if (!first) throw new Error('Not an MP3 recording')
  if (/Xing|Info/.test(ascii(bytes, from + 4 + first.info, 4))) from += first.size
  let to = from, frames = 0
  for (let frame = frameAt(bytes, to); frame && to + frame.size <= bytes.length; frame = frameAt(bytes, to)) { to += frame.size; frames++ }
  if (!frames || bytes.length - to > 2048) throw new Error('This MP3 has a gap in it')
  return { bytes: bytes.subarray(from, to), frames, first, header: bytes.subarray(from, from + 4) }
}
const synchsafe = (bytes: Uint8Array, at: number) => bytes[at] << 21 | bytes[at + 1] << 14 | bytes[at + 2] << 7 | bytes[at + 3]

const tagFrame = (id: string, body: Uint8Array) => {
  const frame = new Uint8Array(10 + body.length)
  frame.set(encode(id))
  new DataView(frame.buffer).setUint32(4, body.length)
  frame.set(body, 10)
  return frame
}
const tagText = (id: string, text: string) => // UTF-16, the only way this kind of tag can hold every language
  tagFrame(id, new Uint8Array([1, 0xff, 0xfe, ...[...text].flatMap((c) => [...Array(c.length).keys()].flatMap((i) => [c.charCodeAt(i) & 255, c.charCodeAt(i) >> 8]))]))
function tag(about: About) {
  const owner = encode('readme\0'), json = encode(JSON.stringify(about)), note = new Uint8Array(owner.length + json.length)
  note.set(owner)
  note.set(json, owner.length)
  const frames = [tagText('TIT2', about.title), tagText('TALB', about.document), tagText('TPE1', about.voice.name), tagFrame('PRIV', note)]
  const size = frames.reduce((sum, f) => sum + f.length, 0)
  return [new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, size >> 21 & 127, size >> 14 & 127, size >> 7 & 127, size & 127]), ...frames]
}

export function joinMp3(clips: Clip[], naming: Naming) {
  const sounds = clips.map((clip) => soundOf(clip.sound))
  const [{ first, header }] = sounds
  const same = (h: Uint8Array) => (h[1] & 0xfe) === (header[1] & 0xfe) && (h[2] & 0x0c) === (header[2] & 0x0c) && (h[3] & 0xc0) === (header[3] & 0xc0)
  if (!sounds.every((s) => same(s.header))) throw new Error('These passages were recorded in different ways')
  // An empty frame is silence. 64 kbit/s leaves room in it for the index below.
  const kbits = first.samples === 1152 ? 5 : 8
  const empty = new Uint8Array(frameAt(new Uint8Array([0xff, header[1] | 1, kbits << 4 | header[2] & 0x0c, header[3]]), 0)!.size)
  empty.set([0xff, header[1] | 1, kbits << 4 | header[2] & 0x0c, header[3]])
  const rests = Math.round(BREATH * first.rate / first.samples), breath = new Uint8Array(empty.length * rests)
  for (let i = 0; i < rests; i++) breath.set(empty, i * empty.length)

  let at = empty.length, frames = 0
  const marks: [frame: number, byte: number][] = [[0, at]]
  const about: About = { app: 'readme', ...naming, clips: sounds.map((sound, i) => {
    const place = { text: clips[i].text, at, size: sound.bytes.length }
    at += sound.bytes.length + breath.length
    frames += sound.frames + rests
    marks.push([frames, at])
    return place
  }) }
  // The index tells players how long the file is and where to jump; without it they guess from the first second.
  const index = empty.slice(), view = new DataView(index.buffer), start = 4 + first.info
  index.set(encode('Xing'), start)
  view.setUint32(start + 4, 7)
  view.setUint32(start + 8, frames)
  view.setUint32(start + 12, at)
  for (let i = 0, m = 0; i < 100; i++) {
    const frame = frames * i / 100
    while (marks[m + 1][0] < frame) m++
    const [f0, b0] = marks[m], [f1, b1] = marks[m + 1]
    index[start + 16 + i] = Math.min(255, Math.floor((b0 + (b1 - b0) * (frame - f0) / (f1 - f0)) / at * 256))
  }
  return new Blob([...tag(about), index, ...sounds.flatMap((s) => [s.bytes, breath])] as BlobPart[], { type: 'audio/mpeg' })
}

// ---------------------------------------------------------------- WAV, for engines that answer with it
export function joinWav(clips: Clip[], naming: Naming) {
  const sounds = clips.map((clip) => readWav(clip.sound)), [{ rate }] = sounds
  if (sounds.some((s) => s.rate !== rate)) throw new Error('These passages were recorded at different speeds')
  const breath = new Uint8Array(Math.round(rate * BREATH) * 2)
  let at = 0
  const about: About = { app: 'readme', ...naming, clips: sounds.map(({ samples }, i) => {
    const place = { text: clips[i].text, at, size: samples.length }
    at += samples.length + breath.length
    return place
  }) }
  return makeWav(sounds.flatMap((s) => [s.samples, breath]), rate, encode(JSON.stringify(about)))
}

// ---------------------------------------------------------------- and back
/** Reads the note inside a saved file without loading the sound. Null when Rida did not save it. */
export async function openRecording(file: Blob) {
  const bytes = async (at: number, size: number) => new Uint8Array(await file.slice(at, at + size).arrayBuffer())
  const head = await bytes(0, 12)
  let note: Uint8Array | null = null, sound = 0, rate = 0
  if (ascii(head, 0, 3) === 'ID3') {
    const all = await bytes(10, synchsafe(head, 6)), view = new DataView(all.buffer)
    sound = 10 + all.length
    for (let at = 0; at + 10 <= all.length && all[at];) {
      const size = view.getUint32(at + 4)
      if (ascii(all, at, 4) === 'PRIV' && ascii(all, at + 10, 7) === 'readme\0') note = all.subarray(at + 17, at + 10 + size)
      at += 10 + size
    }
  } else if (ascii(head, 0, 4) === 'RIFF') {
    for (let at = 12; at + 8 <= file.size;) {
      const chunk = await bytes(at, 16), size = new DataView(chunk.buffer).getUint32(4, true), name = ascii(chunk, 0, 4)
      if (name === 'fmt ') rate = new DataView(chunk.buffer).getUint32(12, true)
      if (name === 'rdme') note = await bytes(at + 8, size)
      if (name === 'data') { sound = at + 8; break }
      at += 8 + size + size % 2
    }
  }
  if (!note || !sound) return null
  const about: About = JSON.parse(new TextDecoder().decode(note))
  if (about.app !== 'readme' || !Array.isArray(about.clips)) return null
  return {
    about,
    async clip({ at, size }: { at: number; size: number }) {
      const piece = await bytes(sound + at, size)
      return rate ? makeWav([piece], rate).arrayBuffer() : piece.buffer
    },
  }
}
