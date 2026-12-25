// Reading pages and recording passages, for any stretch of the document. Each job can be stopped and carried on by itself.
import { toast } from 'sonner'
import { explain, settings } from '@/lib/api'
import { BIG, doc, download, marks, pages, readPage, title, trouble, view, voiceDone, working, type Page } from '@/lib/documents'
import { pagesIn, pagesRange, rangeOf, scriptOf, within, type Place, type Range, type Scope } from '@/lib/outline'
import { clip, collect, voiceOf } from '@/lib/player'
import { entries, jobs, voiced } from '@/lib/progress'

export type Job = { id: string; kind: 'read' | 'voice'; scope: Scope; at: Place; voice?: string; save?: boolean; stopped?: boolean; only?: number[] }

/** `only` lists the pages when they were picked by hand. */
export const range = (scope: Scope, at: Place, only?: number[]): Range => (only ? pagesRange(only) : rangeOf(scope, at, pages.get(), entries(), marks.get().length > 1))
/** A page left blank by one reader is worth another try with the next. */
const unread = (page: Page) => page.state !== 'done' && !(page.state === 'blank' && page.by === settings.get().ocr)
export const toRead = (of: Range) => pagesIn(of, pages.get()).filter(unread)
export const linesIn = (of: Range) => scriptOf(pages.get()).lines.filter((line) => within(of, line))
export const toVoice = (of: Range, voice: string) => { const made = voiced.get().get(voice); return linesIn(of).filter((line) => !made?.has(line.text)) }
/** How much of a job is done, in pages or in passages. */
export function amount({ kind, scope, at, voice, only }: Pick<Job, 'kind' | 'scope' | 'at' | 'voice' | 'only'>) {
  const of = range(scope, at, only)
  const [all, left] = kind === 'read' ? [pagesIn(of, pages.get()).length, toRead(of).length] : [linesIn(of).length, toVoice(of, voice!).length]
  return { all, left, done: all - left, title: of.title }
}

// ---------------------------------------------------------------- who is working on the open document
type Crew = { signal: AbortSignal; lanes: number; voicing: boolean; misses: number; tried: Set<number> }
let crew: Crew | null = null
const change = (id: string, changes: Partial<Job> | null) =>
  jobs.set(jobs.get().flatMap((job) => (job.id !== id ? [job] : changes ? [{ ...job, ...changes }] : [])))

function go() {
  const signal = working()
  if (crew?.signal !== signal) crew = { signal, lanes: 0, voicing: false, misses: 0, tried: new Set() }
  // Two at a time on a worker: one page travels while the other is on the GPU.
  const most = { text: 1, worker: 2, paddle: 3 }[settings.get().ocr]
  while (crew.lanes < most && nextPage(crew) !== undefined) { crew.lanes++; readLane(crew) }
  settle(crew)
  if (!crew.voicing) voiceLane(crew)
}

const readJobs = () => jobs.get().filter((job) => job.kind === 'read' && !job.stopped)
const leftIn = (job: Job, { tried }: Crew) => toRead(range(job.scope, job.at, job.only)).filter((page) => page.state === 'reading' || !tried.has(page.index))
function nextPage(crew: Crew) {
  for (const job of readJobs()) {
    const left = leftIn(job, crew).filter((page) => page.state !== 'reading')
    const page = ((job.scope === 'whole' || job.only) && left.find((p) => p.index >= view.get())) || left[0] // what is on screen comes first
    if (page) return page.index
  }
}
/** Takes finished reading jobs off the list. */
function settle(crew: Crew) {
  for (const job of readJobs()) {
    if (leftIn(job, crew).length) continue
    change(job.id, null)
    const { title, left } = amount(job)
    if (left) toast.error(`${title}: ${left} ${left === 1 ? 'page' : 'pages'} could not be read.`)
    else if (job.scope === 'section' || job.scope === 'chapter') toast.success(`${title} is read.`)
    else if (job.only) toast.success(`${title}: the text is ready.`)
  }
}
async function readLane(crew: Crew) {
  for (;;) {
    await voiceDone()
    const index = crew.signal.aborted ? undefined : nextPage(crew)
    if (index === undefined) break
    crew.tried.add(index)
    await readPage(index, crew.signal)
    if (crew.signal.aborted) break
    crew.misses = pages.get()[index].state === 'error' ? crew.misses + 1 : 0
    if (crew.misses >= 3) {
      crew.misses = 0
      trouble.set(`Reading stopped after three pages failed. ${pages.get()[index].error ?? ''}`)
      for (const job of readJobs()) change(job.id, { stopped: true })
    }
    settle(crew)
  }
  crew.lanes--
}

async function voiceLane(crew: Crew) {
  crew.voicing = true
  const { signal } = crew
  for (;;) {
    const job = jobs.get().find((one) => one.kind === 'voice' && !one.stopped)
    if (signal.aborted || !job) break
    const of = range(job.scope, job.at, job.only), [line] = toVoice(of, job.voice!)
    try {
      if (line) await clip(line.text, job.voice!, true)
      else if (toRead(of).some((page) => page.state === 'reading' || (readJobs().length && !crew.tried.has(page.index)))) await new Promise((done) => setTimeout(done, 400)) // its pages are still being read
      else await finish(job, of)
    } catch (error) {
      if (signal.aborted) break
      if ((error as Error).name === 'AbortError') continue // the listener dropped it while this job wanted it too
      change(job.id, { stopped: true })
      toast.error(`Recording stopped. What is done is kept. ${explain(error)}`, { id: 'job', duration: 10_000, action: { label: 'Resume', onClick: () => resume(job.id) } })
    }
  }
  crew.voicing = false
}
async function finish(job: Job, of: Range) {
  const voice = voiceOf(job.voice), lines = linesIn(of), missing = toRead(of).length, many = (job.only?.length ?? 1) > 1
  if (job.save && lines.length) await saveAudio(of, voice.id)
  change(job.id, null)
  if (!lines.length) return toast(`${of.title} ${many ? 'have' : 'has'} nothing to read aloud.`)
  const note = missing ? { description: `${missing} ${missing === 1 ? 'page is' : 'pages are'} not read yet, so ${missing === 1 ? 'it is' : 'they are'} not in it.` } : {}
  toast.success(job.save ? `${of.title} ${many ? 'are' : 'is'} saved.` : `${of.title} ${many ? 'are' : 'is'} ready in ${voice.name}’s voice.`, note)
}

/** Joins what is recorded into one file. */
async function saveAudio(of: Range, voice: string) {
  const { name } = voiceOf(voice), book = title(doc.get()!.name)
  const { blob, extension } = await collect(linesIn(of).map((line) => line.text), voice, { document: book, title: of.title, voice: { id: voice, name } })
  download(blob, `${book} - ${of.title} - ${name}.${extension}`)
}

// ---------------------------------------------------------------- what the buttons do
export function start(kind: Job['kind'], scope: Scope, at: Place, voice?: string, save?: boolean, only?: number[]) {
  const spot = { page: at.page, block: at.block }, { from } = range(scope, spot, only)
  const same = jobs.get().find((job) => {
    const other = range(job.scope, job.at, job.only).from
    return job.kind === kind && job.scope === scope && job.voice === voice && String(job.only) === String(only) && other.page === from.page && other.block === from.block
  })
  if (kind === 'voice' && toRead(range(scope, spot, only)).length) start('read', scope, spot, undefined, undefined, only) // there is nothing to voice before it is read
  if (same) change(same.id, { stopped: false, save: same.save || save })
  else jobs.set([{ id: crypto.randomUUID(), kind, scope, at: spot, voice, save, only }, ...jobs.get()]) // the newest wish first
  crew?.tried.clear()
  trouble.set(null)
  go()
}
const EVERYTHING = { page: 0, block: 0 }
/** Starts what was ticked in the list of pages. What gets a voice is read before the rest. */
export function startPicked(read: Set<number>, voiced: Set<number>, voice: string) {
  const left = toRead(range('whole', EVERYTHING)).map((page) => page.index), some = (of: number[]) => ({ page: of[0], block: 0 })
  const rest = left.filter((i) => read.has(i) && !voiced.has(i)), sung = [...voiced].sort((a, b) => a - b)
  if (rest.length) {
    if (left.every((i) => read.has(i))) start('read', 'whole', EVERYTHING)
    else start('read', 'pages', some(rest), undefined, undefined, rest)
  }
  if (sung.length === pages.get().length) start('voice', 'whole', EVERYTHING, voice)
  else if (sung.length) start('voice', 'pages', some(sung), voice, undefined, sung)
}
/** The pages with nothing left to do: read already, and already recorded in this voice. */
export function finished(voice: string) {
  const whole = range('whole', EVERYTHING), left = new Set(toRead(whole).map((page) => page.index)), silent = new Set(toVoice(whole, voice).map((line) => line.page))
  const read = pages.get().map((page) => page.index).filter((i) => !left.has(i))
  return { read: new Set(read), voice: new Set(read.filter((i) => !silent.has(i))) }
}
/** Whether a page is about to be read without anyone asking for it again. */
export const isQueued = (page: Page) => readJobs().some((job) => toRead(range(job.scope, job.at, job.only)).includes(page))
/** What is on the GPU right now is finished and kept; nothing new begins. */
export const stop = (id: string) => change(id, { stopped: true })
export const drop = (id: string) => change(id, null)
export function resume(id: string) {
  crew?.tried.clear()
  trouble.set(null)
  change(id, { stopped: false })
  go()
}
/** Picks up where this document was left. A new one starts reading by itself, unless that was stopped or it is a big one. */
export function carryOn() {
  const whole = jobs.get().some((job) => job.kind === 'read' && job.scope === 'whole')
  if (!whole && pages.get().length <= BIG && toRead(range('whole', EVERYTHING)).length) start('read', 'whole', EVERYTHING)
  else go()
}
