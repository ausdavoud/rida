import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { joinMp3, joinWav, openRecording } from '../src/lib/recording.ts'
import { isWav, makeWav, readWav } from '../src/lib/text.ts'

const file = async (path) => { const f = await readFile(new URL(path, import.meta.url)); return f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) }
const naming = { document: 'Alice ☂', title: 'I. Down the Rabbit-Hole', voice: { id: 'nell', name: 'Nell' } }

test('MP3 passages are joined and come back out byte for byte', async () => {
  const [nell, otis] = await Promise.all(['../public/voices/nell.mp3', '../public/voices/otis.mp3'].map(file))
  const saved = joinMp3([{ text: 'one', sound: nell }, { text: 'zwei ☂', sound: otis }], naming)
  const back = await openRecording(saved)
  assert.deepEqual({ document: back.about.document, title: back.about.title, voice: back.about.voice }, naming)
  assert.deepEqual(back.about.clips.map((c) => c.text), ['one', 'zwei ☂'])
  const [one, two] = await Promise.all(back.about.clips.map((c) => back.clip(c)))
  assert.ok(Buffer.from(nell).includes(Buffer.from(one)) && Buffer.from(otis).includes(Buffer.from(two)))
  assert.ok(one.byteLength > nell.byteLength - 1000, 'only tags and the old index are left out')
  // and once more, from what came out, so that a file can be saved again after it was loaded
  const again = await openRecording(joinMp3([{ text: 'one', sound: one }], naming))
  assert.deepEqual(new Uint8Array(await again.clip(again.about.clips[0])), new Uint8Array(one))
})

test('the index says how long the joined MP3 is', async () => {
  const nell = await file('../public/voices/nell.mp3')
  const bytes = Buffer.from(await joinMp3([{ text: 'a', sound: nell }, { text: 'b', sound: nell }], naming).arrayBuffer())
  const at = bytes.indexOf('Xing'), old = Buffer.from(nell), before = old.indexOf('Xing')
  const rest = Math.round(0.35 * 24000 / 576)
  assert.equal(bytes.readUInt32BE(at + 8), 2 * (old.readUInt32BE(before + 8) + rest))
  const map = [...bytes.subarray(at + 16, at + 116)]
  assert.ok(map.every((v, i) => !i || v >= map[i - 1]) && map[50] > 110 && map[50] < 146, 'half way through is half the file')
})

test('a real OmniVoice WAV survives being joined and split', async () => {
  const clip = await file('./omnivoice.wav'), one = readWav(clip)
  assert.equal(one.rate, 24000)
  const saved = joinWav([{ text: 'a', sound: clip }, { text: 'b', sound: clip }], naming)
  assert.equal(readWav(await saved.arrayBuffer()).samples.length, 2 * one.samples.length + 2 * 16800)
  const back = await openRecording(saved)
  assert.deepEqual(readWav(await back.clip(back.about.clips[1])).samples.slice(), one.samples.slice())
  const other = await makeWav([new Uint8Array(4)], 8000).arrayBuffer()
  assert.throws(() => joinWav([{ text: '', sound: clip }, { text: '', sound: other }], naming), /different speeds/)
  assert.throws(() => readWav(new ArrayBuffer(50)), /Not a WAV/)
  assert.deepEqual([clip, new ArrayBuffer(50), new ArrayBuffer(3)].map(isWav), [true, false, false], 'an MP3 answer is told apart from WAV')
})

test('sound that Rida did not save is recognised as such, and WAV is never joined as MP3', async () => {
  assert.equal(await openRecording(new Blob([await file('../public/voices/nell.mp3')])), null)
  assert.equal(await openRecording(new Blob([await file('./omnivoice.wav')])), null)
  assert.equal(await openRecording(new Blob(['hello'])), null)
  assert.throws(() => joinMp3([{ text: '', sound: new ArrayBuffer(500) }], naming), /Not an MP3/)
})
