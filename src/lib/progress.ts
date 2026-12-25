// How far each document is: what has been read, voiced and listened to. Kept beside the documents, so the library can show it without opening them.
import { clipsOf, doc, library, marks, pages, pagesOf, type Doc, type Page } from '@/lib/documents'
import type { Job } from '@/lib/jobs'
import { heardKey, measure, outlineOf, scriptOf, type Entry, type Line, type Stats } from '@/lib/outline'
import { load, save, signal } from '@/lib/store'

export type Progress = { id: string; heard: string[]; stats: Stats; jobs: Job[] }
export const progress = signal<Record<string, Progress>>({})
/** Of the open document: the sentences that were played, and the passages each voice has recorded. */
export const heard = signal<Set<string>>(new Set())
export const voiced = signal<Map<string, Set<string>>>(new Map())
export const jobs = signal<Job[]>([])

let outlined: { pages: Page[]; marks: unknown; entries: Entry[] } | null = null
export function entries() {
  if (outlined?.pages !== pages.get() || outlined.marks !== marks.get()) outlined = { pages: pages.get(), marks: marks.get(), entries: outlineOf(pages.get(), marks.get()) }
  return outlined.entries
}

async function voicedIn(id: string) {
  const found = new Map<string, Set<string>>()
  for (const key of await load<IDBValidKey[]>('clips', (s) => s.getAllKeys(clipsOf(id)))) {
    const [voice] = String(key).slice(id.length + 1).split('/', 1)
    if (!found.has(voice)) found.set(voice, new Set())
    found.get(voice)!.add(String(key).slice(id.length + voice.length + 2))
  }
  return found
}

/** Measures a document that is not open. */
async function survey({ id }: Doc) {
  const [all, clips] = await Promise.all([load<Page[]>('pages', (s) => s.getAll(pagesOf(id))), voicedIn(id)])
  const old = progress.get()[id]
  const next = { id, heard: old?.heard ?? [], jobs: old?.jobs ?? [], stats: measure(all, outlineOf(all, []), new Set(old?.heard), clips) }
  await save('progress', (s) => { s.put(next) })
  progress.set({ ...progress.get(), [id]: next })
}

export async function loadProgress() {
  progress.set(Object.fromEntries((await load<Progress[]>('progress', (s) => s.getAll())).map((p) => [p.id, p])))
  for (const saved of library.get() ?? []) if (!progress.get()[saved.id]) await survey(saved) // from before this was counted
}

let open = ''
export async function openProgress(id: string) {
  if (open === id) return
  const clips = await voicedIn(id)
  if (doc.get()?.id !== id) return
  const saved = progress.get()[id]
  heard.set(new Set(saved?.heard))
  jobs.set(saved?.jobs ?? [])
  voiced.set(clips)
  open = id
  update()
}

let timer = 0
function update() {
  clearTimeout(timer)
  timer = 0
  if (!open) return
  const next = { id: open, heard: [...heard.get()], jobs: jobs.get(), stats: measure(pages.get(), entries(), heard.get(), voiced.get()) }
  progress.set({ ...progress.get(), [open]: next })
  save('progress', (s) => { s.put(next) }).catch(console.error)
}
for (const source of [pages, marks, heard, voiced, jobs]) source.on(() => { timer ||= window.setTimeout(update, 300) })
doc.on(() => { // hears of a closing document while its pages are still here
  if (!open || doc.get()?.id === open) return
  if (timer) update()
  open = ''
})
addEventListener('pagehide', () => { if (timer) update() })

/** Notes that sentences `from` up to `to` of a passage were played. */
export function markHeard(line: Line, from: number, to: number) {
  const keys = Array.from({ length: to - from }, (_, i) => heardKey(line, from + i)).filter((key) => !heard.get().has(key))
  if (keys.length) heard.set(new Set([...heard.get(), ...keys]))
}
/** Places are counted, so rewriting a text moves them. What was heard, and where the listener stopped, goes along with its words. */
export function moveHeard(before: Page[]) {
  const { lines } = scriptOf(pages.get()), old = scriptOf(before).lines
  const said = new Set(old.flatMap((line) => line.sentences.filter((_, i) => heard.get().has(heardKey(line, i))).map((s) => s.say)))
  heard.set(new Set(lines.flatMap((line) => line.sentences.flatMap((s, i) => (said.has(s.say) ? [heardKey(line, i)] : [])))))
  const at = JSON.parse(localStorage.getItem(`at/${open}`) ?? 'null'), was = at && old.find((l) => l.page === at.page && l.block === at.block && l.part === at.part)
  const now = was && lines.find((line) => line.text === was.text)
  if (now) localStorage.setItem(`at/${open}`, JSON.stringify({ page: now.page, block: now.block, part: now.part }))
}
export function markVoiced(id: string, voice: string, texts: string[]) {
  if (id !== open) return
  voiced.set(new Map(voiced.get()).set(voice, new Set([...voiced.get().get(voice) ?? [], ...texts])))
}
/** Deletes everything a voice has recorded, in every document. */
export async function forgetVoice(voice: string) {
  await save('clips', (s) => { for (const { id } of library.get() ?? []) s.delete(clipsOf(id, voice)) })
  jobs.set(jobs.get().filter((job) => job.voice !== voice))
  const rest = new Map(voiced.get())
  if (rest.delete(voice)) voiced.set(rest)
  for (const saved of library.get() ?? []) if (saved.id !== open && progress.get()[saved.id]?.stats.voices[voice]) await survey(saved)
}
