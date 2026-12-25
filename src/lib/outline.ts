// What a document is made of: chapters, sections, the passages a voice reads, and how much of it is done. No DOM in here.
import type { Page } from '@/lib/documents'
import { isHeading, passages, type Block, type Passage } from './text.ts'

export type Place = { page: number; block: number }
export type Spot = Place & { part: number }
export type Line = Spot & Passage & { from: number } // `from` counts the characters before it

const cut = new WeakMap<Block, Passage[]>()
export function partsOf(block: Block) {
  if (!cut.has(block)) cut.set(block, passages(block.text))
  return cut.get(block)!
}
const scripts = new WeakMap<Page[], { lines: Line[]; total: number }>()
/** Everything that will be read aloud, in order. */
export function scriptOf(pages: Page[]) {
  if (!scripts.has(pages)) {
    let total = 0
    const lines = pages.flatMap((page) => (page.state !== 'done' ? [] : page.blocks.flatMap((block, b) => (block.skip ? [] : partsOf(block).map((passage, part) => {
      const line = { ...passage, page: page.index, block: b, part, from: total }
      total += passage.text.length
      return line
    })))))
    scripts.set(pages, { lines, total })
  }
  return scripts.get(pages)!
}

// ---------------------------------------------------------------- chapters and sections
/** A bookmark that came with a PDF. */
export type Mark = { title: string; page: number; level: number }
/** Level 1 is a chapter; anything deeper is a section of it. */
export type Entry = Place & { title: string; level: number }

const CHAPTER = /^(chapter|part|book|appendix|prologue|epilogue|preface|introduction|foreword|afterword|conclusions?|chapitre|kapitel|cap[ií]tulo|capitolo|глава|فصل|第.{1,4}[章部])(?!\p{L})|^[IVXLC]+[.:)](\s|$)|^[IVXLC]+$/iu
function levelOf({ label, text }: Block) {
  const [, number] = /^(\d{1,2}(?:\.\d{1,2})*)[.:)]?\s+\S/.exec(text) ?? []
  if (number) return number.split('.').length
  return label === 'doc_title' || CHAPTER.test(text) ? 1 : 2
}
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
export const isRead = (page: Page) => page.state === 'done' || page.state === 'blank'

/** From the PDF's own bookmarks when it has them, because those also cover pages nobody has read yet. Otherwise from the headings. */
export function outlineOf(pages: Page[], marks: Mark[]): Entry[] {
  if (marks.length > 1) {
    return marks.filter((mark) => mark.page < pages.length).map((mark) => {
      const name = plain(mark.title)
      const block = pages[mark.page].blocks.findIndex(({ label, text }) => isHeading(label) && name && plain(text).endsWith(name))
      return { ...mark, block: Math.max(0, block) }
    }).sort((a, b) => a.page - b.page || a.block - b.block)
  }
  const found = pages.flatMap((page) => page.blocks.flatMap((block, i) => (isHeading(block.label) && block.text
    ? [{ title: block.text.replace(/^#+\s*/, ''), level: levelOf(block), page: page.index, block: i }] : [])))
  const top = found.reduce((least, entry) => Math.min(least, entry.level), Infinity)
  return found.map((entry) => ({ ...entry, level: entry.level - top + 1 }))
}

export type Scope = 'paragraph' | 'page' | 'section' | 'chapter' | 'pages' | 'whole'
/** `to` is where the range stops, itself not included; null is the end of the document. Where a chapter stops on an unread page is only known once it is read. */
export type Range = { from: Place; to: Place | null; title: string; loose?: boolean; only?: Set<number> }
const before = (a: Place, b: Place) => a.page - b.page || a.block - b.block

export function rangeOf(scope: Scope, at: Place, pages: Page[], entries: Entry[], marked = false): Range {
  if (scope === 'whole') return { from: { page: 0, block: 0 }, to: null, title: 'Whole document' }
  if (scope === 'page') return { from: { page: at.page, block: 0 }, to: { page: at.page + 1, block: 0 }, title: `Page ${at.page + 1}` }
  if (scope === 'paragraph') return { from: at, to: { ...at, block: at.block + 1 }, title: `Page ${at.page + 1}, paragraph ${at.block + 1}` }
  // A heading beyond a page nobody has read may not be the nearest one, so the search back stops there.
  let first = at.page
  if (marked) first = 0
  else while (first > 0 && isRead(pages[first]) && isRead(pages[first - 1])) first--
  const deepest = scope === 'chapter' ? 1 : Infinity
  const start = entries.findLast((entry) => entry.level <= deepest && entry.page >= first && before(entry, at) <= 0)
  const from = start ?? { page: first, block: 0 }
  const end = entries.find((entry) => before(entry, from) > 0 && entry.level <= (start?.level ?? deepest))
  return { from: { page: from.page, block: from.block }, to: end ? { page: end.page, block: end.block } : null, title: start?.title ?? (first ? `From page ${first + 1}` : 'Beginning'), loose: true }
}
export const within = ({ from, to, only }: Range, place: Place) => before(place, from) >= 0 && (!to || before(place, to) < 0) && (!only || only.has(place.page))
export const pagesIn = ({ from, to, loose, only }: Range, pages: Page[]) =>
  pages.filter((page) => page.index >= from.page && (!only || only.has(page.index)) && (!to || page.index < to.page || (page.index === to.page && (to.block > 0 || (!!loose && !isRead(page))))))

// ---------------------------------------------------------------- pages picked by hand
/** `[2, 3, 4, 8]` as people write it: "Pages 3–5, 9". */
export function pagesRange(only: number[]): Range {
  const runs: [number, number][] = []
  for (const page of only) if (runs.at(-1)?.[1] === page - 1) runs.at(-1)![1] = page; else runs.push([page, page])
  const names = runs.map(([a, b]) => (a === b ? a + 1 : `${a + 1}–${b + 1}`)).join(', ')
  return { from: { page: only[0], block: 0 }, to: null, title: `${only.length === 1 ? 'Page' : 'Pages'} ${names}`, only: new Set(only) }
}
/** The other way round, from what was typed: "3-5, 9". Null when that makes no sense for this many pages. */
export function pagesNamed(typed: string, count: number): number[] | null {
  const found = new Set<number>()
  for (const part of typed.replace(/\s*[-–—]\s*/g, '-').split(/[\s,;]+/).filter(Boolean)) {
    const [, a, b = a] = /^(\d+)(?:-(\d+))?$/.exec(part) ?? [], first = Number(a), last = Number(b)
    if (!(first >= 1 && last >= first && last <= count)) return null
    for (let page = first; page <= last; page++) found.add(page - 1)
  }
  return found.size ? [...found].sort((a, b) => a - b) : null
}
/** The document in pieces to pick from: its chapters if they are all known, or else tens of pages. A page that two chapters share goes with the later one. */
export function piecesOf(count: number, entries: Entry[]): { title: string; pages: number[] }[] {
  const starts: { title: string; page: number }[] = []
  for (const { title, page, level } of entries) {
    if (level > 1) continue
    if (starts.at(-1)?.page === page) starts.at(-1)!.title += ` · ${title}`; else starts.push({ title, page })
  }
  if (starts.length > 1 && starts[0].page > 0) starts.unshift({ title: 'Beginning', page: 0 })
  const cuts = starts.length > 1 ? starts : Array.from({ length: Math.ceil(count / 10) }, (_, i) => ({ title: '', page: i * 10 }))
  return cuts.map(({ title, page }, i) => ({ title, pages: Array.from({ length: (cuts[i + 1]?.page ?? count) - page }, (_, n) => page + n) }))
}

// ---------------------------------------------------------------- how much is done
export const heardKey = (spot: Spot, sentence: number) => `${spot.page}/${spot.block}/${spot.part}/${sentence}`

/** All in characters, so that a long paragraph counts for more than a short one. */
export type Stats = {
  pages: number; read: number; failed: number
  whole: number // everything there is to listen to, with unread pages counted at the length of an average one
  heard: number
  voiced: number // recorded in at least one voice
  voices: Record<string, { made: number; parts: { title: string; page: number; made: number; of: number }[] }>
}
export function measure(pages: Page[], entries: Entry[], heard: Set<string>, voiced: Map<string, Set<string>>): Stats {
  const { lines, total } = scriptOf(pages)
  const done = pages.filter((p) => p.state === 'done').length, read = pages.filter(isRead).length
  const heads = entries.filter((entry) => entry.level <= 2)
  const stats: Stats = {
    pages: pages.length, read, failed: pages.filter((p) => p.state === 'error').length,
    whole: total + (done ? total / done * (pages.length - read) : 0), heard: 0, voiced: 0, voices: {},
  }
  const sizes = new Map<number, number>() // characters in each part of the outline
  const made = [...voiced].map(([voice, texts]) => ({ voice, texts, made: 0, parts: new Map<number, number>() }))
  let head = -1
  for (const line of lines) {
    while (heads[head + 1] && before(heads[head + 1], line) <= 0) head++
    const length = line.text.length, all = line.sentences.reduce((sum, s) => sum + s.say.length, 0) || 1
    sizes.set(head, (sizes.get(head) ?? 0) + length)
    line.sentences.forEach((s, i) => { if (heard.has(heardKey(line, i))) stats.heard += s.say.length / all * length })
    let any = false
    for (const one of made) {
      if (!one.texts.has(line.text)) continue
      any = true
      one.made += length
      one.parts.set(head, (one.parts.get(head) ?? 0) + length)
    }
    if (any) stats.voiced += length
  }
  for (const { voice, made: sum, parts } of made) {
    if (sum) stats.voices[voice] = { made: sum, parts: [...parts].map(([i, part]) => ({ title: heads[i]?.title ?? (heads.length ? 'Beginning' : ''), page: heads[i]?.page ?? 0, made: part, of: sizes.get(i)! })) }
  }
  return stats
}
export const share = (part: number, whole: number) => (whole ? Math.min(1, part / whole) : 0)
/** Never says 0% once something is done, nor 100% while something is left. */
export const percent = (part: number, whole: number) => {
  const exact = share(part, whole) * 100
  return exact > 99.5 ? 100 : exact > 0 ? Math.min(99, Math.max(1, Math.round(exact))) : 0
}
