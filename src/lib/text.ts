// Turning pages into passages a voice can read, and voiced passages into one recording. No DOM in here.

export type Box = [number, number, number, number]
export type Block = { label: string; text: string; bbox?: Box; skip: boolean }

/** What a listener can switch on and off. The labels are PaddleOCR's; everything not listed is always read. */
export const GROUPS = {
  margins: { name: 'Headers, footers, page numbers', labels: ['header', 'footer', 'number', 'aside_text'], read: false },
  notes: { name: 'Footnotes', labels: ['footnote', 'vision_footnote'], read: false },
  captions: { name: 'Captions', labels: ['figure_title', 'figure_table_chart_title', 'table_title', 'chart_title'], read: true },
  tables: { name: 'Tables', labels: ['table'], read: false },
  formulas: { name: 'Formulas', labels: ['display_formula', 'formula', 'formula_number'], read: false },
} as const
export type Group = keyof typeof GROUPS
export type Read = Partial<Record<Group, boolean>>
const WORDLESS = new Set(['image', 'chart', 'seal', 'header_image', 'footer_image'])

export const isPicture = (block: Block) => !block.text && WORDLESS.has(block.label)
/** A paragraph that goes on elsewhere on the page is put together in its first block. The other pieces stay empty and belong to it. */
export const ownerOf = (blocks: Block[], i: number) => {
  if (isPicture(blocks[i])) return i
  while (i > 0 && !blocks[i].text) i--
  return i
}

export const groupOf = (label: string) => (Object.keys(GROUPS) as Group[]).find((g) => (GROUPS[g].labels as readonly string[]).includes(label))
export function isSilent(label: string, read: Read = {}) {
  const group = groupOf(label)
  return WORDLESS.has(label) || (group ? !(read[group] ?? GROUPS[group].read) : false)
}
export const toBlock = ({ label, text, bbox }: { label: string; text: string; bbox?: Box }, read?: Read): Block =>
  ({ label, text: text.trim(), ...(bbox && { bbox }), skip: isSilent(label, read) })

const median = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0

export type Item = { str: string; x: number; y: number; width: number; size: number }
type Line = { text: string; x: number; right: number; y: number; size: number }
type Paragraph = { text: string; left: number; right: number; top: number; bottom: number; size: number; lines: number }
/**
 * Rebuilds paragraphs from the text already inside a PDF page.
 * `items` come from pdf.js as { str, x, y, width, size } with y as the baseline, measured down from the top.
 */
export function blocksFromPdfText(items: Item[], pageHeight: number, read?: Read): Block[] {
  const lines: Line[] = []
  for (const item of items) {
    if (!item.str.trim()) continue
    const line = lines.at(-1)
    const sameLine = line && Math.abs(item.y - line.y) < line.size * 0.5 && item.x >= line.x - 1
    if (!sameLine) {
      lines.push({ text: item.str, x: item.x, right: item.x + item.width, y: item.y, size: item.size })
      continue
    }
    const gap = item.x - line.right
    line.text += (gap > line.size * 0.15 && !/\s$/.test(line.text) ? ' ' : '') + item.str
    line.right = Math.max(line.right, item.x + item.width)
    line.size = Math.max(line.size, item.size)
  }

  const bodySize = median(lines.map((l) => l.size))
  const steps = lines.slice(1).map((l, i) => l.y - lines[i].y).filter((d) => d > 0 && d < bodySize * 3)
  const lineStep = median(steps) || bodySize * 1.2

  const blocks: Paragraph[] = []
  let last: Line | undefined
  for (const line of lines) {
    const block = blocks.at(-1)
    const step = last ? line.y - last.y : 0
    const heading = line.size > bodySize * 1.15 // set wider apart than the text, and often centred
    const continues = block && last && step > 0 && step < Math.max(lineStep, heading ? line.size * 1.2 : 0) * 1.45
      && Math.abs(line.size - last.size) < last.size * 0.15
      && (heading || line.x - block.left < line.size * 0.8) // a first-line indent starts a new paragraph
    if (continues) {
      const hyphenated = /\p{L}-$/u.test(block.text) && /^\p{Ll}/u.test(line.text)
      block.text = hyphenated ? block.text.slice(0, -1) + line.text : `${block.text} ${line.text}`
      block.left = Math.min(block.left, line.x)
      block.right = Math.max(block.right, line.right)
      block.bottom = line.y + line.size * 0.25
      block.lines++
    } else {
      blocks.push({ text: line.text, left: line.x, right: line.right, top: line.y - line.size * 0.85, bottom: line.y + line.size * 0.25, size: line.size, lines: 1 })
    }
    last = line
  }

  return blocks.map((b) => {
    const margin = b.lines === 1 && (b.bottom < pageHeight * 0.08 || b.top > pageHeight * 0.92)
    const label = margin ? (/^[\divxlc\s.–-]+$/i.test(b.text) ? 'number' : b.top < pageHeight / 2 ? 'header' : 'footer')
      : b.size > bodySize * 1.15 && b.lines < 4 ? 'paragraph_title' : 'text'
    return toBlock({ label, text: b.text, bbox: [b.left, b.top, b.right, b.bottom] }, read)
  })
}

/** Splits a plain text file into pages of whole paragraphs. */
export const pagesFromText = (text: string, target?: number) => paginate(text.replace(/\r\n?/g, '\n').split(/\n\s*\n/).flatMap((paragraph) => {
  const clean = paragraph.replace(/\s*\n\s*/g, ' ').trim(), heading = /^#{1,6}\s+/.exec(clean)
  return clean ? [toBlock({ label: heading ? 'paragraph_title' : 'text', text: clean.slice(heading?.[0].length ?? 0) })] : []
}), target)
/** Text has no pages of its own, so it is cut after about this many characters. */
export function paginate(blocks: Block[], target = 3000): Block[][] {
  const pages: Block[][] = []
  let size = Infinity
  for (const block of blocks) {
    if (size > target) {
      pages.push([])
      size = 0
    }
    pages.at(-1)!.push(block)
    size += block.text.length
  }
  return pages
}

/** PaddleOCR writes formulas as $$x$$, $ x $ or $x$. The spaces and digits it leaves out are what tells them from prices. */
export const FORMULA = /\$\$(.+?)\$\$|\$ ([^$\n]+?) \$|\$(?! )([^$\n]+?)(?<! )\$(?!\d)/gs
export type Math = { tex: string; display: boolean }
export function splitMath(text: string): (string | Math)[] {
  const out: (string | Math)[] = []
  let from = 0
  for (const match of text.matchAll(FORMULA)) {
    out.push(text.slice(from, match.index), { tex: match[1] ?? match[2] ?? match[3], display: !!match[1] })
    from = match.index + match[0].length
  }
  return [...out, text.slice(from)].filter((piece) => piece !== '')
}
const SPOKEN_MATH: Record<string, string> = { cdot: 'times', times: 'times', sqrt: 'square root of', infty: 'infinity', leq: 'at most', geq: 'at least', neq: 'is not', approx: 'about' }
const mathWords = (tex: string) => (/^\s*\^/.test(tex) ? '' : tex // a raised mark on its own points to a note
  .replace(/\\frac\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g, '$1 over ').replace(/\\(text|math[a-z]+|operatorname)\b\*?/g, ' ')
  .replace(/\\([a-zA-Z]+)/g, (_, name) => ` ${SPOKEN_MATH[name] ?? name} `).replace(/\^\{?(-?[\d.]+)\}?/g, ' to the $1 ')
  .replace(/=/g, ' equals ').replace(/[\\{}_^~]/g, ' '))

export const isHeading = (label: string) => /title/.test(label) && !/figure|table|chart/.test(label)
/** Everything but the margins, read aloud or not. Most Markdown apps want formulas without inner spaces, and two spaces where a line has to end. */
export const blocksToMarkdown = (blocks: Block[]) => blocks.filter((b) => b.text && groupOf(b.label) !== 'margins').map((b) => {
  const text = splitMath(b.text).map((m) => (typeof m === 'string' ? m.replace(/ *\n/g, '  \n') : m.display ? `$$${m.tex.trim()}$$` : `$${m.tex.trim()}$`)).join('')
  return isHeading(b.label) ? `${b.label === 'doc_title' ? '#' : '##'} ${text.replace(/^#+\s*/, '')}` : text
}).join('\n\n')

/** Tables arrive as HTML; a voice needs cells and rows as phrases. */
const tableWords = (html: string) => html.replace(/<\/t[dh]>\s*(?=<t[dh])/gi, ', ').replace(/<\/tr>/gi, '. ')
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' }
const spoken = (text: string) => text.replace(FORMULA, (_, a, b, c) => mathWords(a ?? b ?? c)).replace(/<\/?[a-z][^>]*>/gi, ' ').replace(/&(amp|lt|gt|quot|nbsp);/g, (_, name) => ENTITIES[name])
  .replace(/^#{1,6}\s+/gm, '').replace(/\\(?=\*)|[*_`]+|\$(?!\d)/g, '').replace(/\s+/g, ' ').replace(/ ([,.])/g, '$1').trim()
const hasWords = (text: string) => /[\p{L}\p{N}]/u.test(text)

/** `show` is the text exactly as it stands on the page; `say` is what the voice gets. */
export type Sentence = { show: string; say: string }
export type Passage = { text: string; sentences: Sentence[] }

/** Cuts text at sentence ends into passages short enough to voice quickly, remembering which sentences each one holds. */
export function passages(text: string, max = 420): Passage[] {
  const out: Passage[] = []
  const source = /<table/i.test(text) ? tableWords(text) : text
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(source)) {
    let rest = segment
    while (rest) {
      let end = rest.length
      if (end > max) {
        const space = rest.lastIndexOf(' ', max - 1) + 1
        end = space > max / 2 ? space : max
      }
      const show = rest.slice(0, end), say = spoken(show)
      rest = rest.slice(end)
      const now = out.at(-1)
      if (now && now.text.length + say.length < max) {
        now.sentences.push({ show, say })
        now.text = `${now.text} ${say}`.trim()
      } else out.push({ text: say, sentences: [{ show, say }] })
    }
  }
  return out.filter((p) => hasWords(p.text))
}

/** Which stretches of 0.02 seconds are silent. */
export function silence(samples: Float32Array, rate: number): boolean[] {
  const frame = Math.round(rate * 0.02)
  const loud = Array.from({ length: Math.floor(samples.length / frame) }, (_, i) => {
    let sum = 0
    for (let j = i * frame; j < (i + 1) * frame; j++) sum += samples[j] ** 2
    return Math.sqrt(sum / frame)
  })
  const quiet = loud.reduce((a, b) => Math.max(a, b), 0) * 0.07
  return loud.map((l) => l < quiet)
}

/**
 * Seconds at which each sentence of a clip ends. The voice gives no timings, so each end is guessed from
 * the length of the text and then moved to the clearest pause nearby.
 */
export function sentenceEnds(silent: boolean[], length: number, sentences: Sentence[]): number[] {
  const pauses: { at: number; long: number }[] = []
  for (let i = 0, from = -1; i <= silent.length; i++) {
    if (silent[i]) { if (from < 0) from = i; continue }
    if (from > 0 && i < silent.length) pauses.push({ at: (from + i) / 2 * 0.02, long: (i - from) * 0.02 })
    from = -1
  }
  const total = sentences.reduce((sum, s) => sum + s.say.length, 0) || 1
  let said = 0, before = 0
  return sentences.map((sentence, i) => {
    said += sentence.say.length
    if (i === sentences.length - 1) return length
    const guess = said / total * length
    const near = pauses.filter((p) => p.at > before + 0.1 && Math.abs(p.at - guess) < 1.5 && p.long >= 0.08)
    const score = (p: { at: number; long: number }) => p.long - Math.abs(p.at - guess) * 0.15
    before = Math.max(before, near.length ? near.reduce((a, b) => (score(b) > score(a) ? b : a)).at : guess)
    return before
  })
}

/** A word as it stands on the page, or a space between two, and how long it takes to say compared with the others. */
export type Word = { show: string | Math; weight: number }
const WORDS = new Intl.Segmenter(undefined, { granularity: 'word' })
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const weigh = (text: string) => [...text].reduce((sum, c) => sum + (/\p{N}/u.test(c) ? 3.5 : UNSPACED.test(c) ? 3 : /\p{L}/u.test(c) ? 1 : 0), 0)
export function wordsOf(text: string): Word[] {
  return splitMath(text).flatMap((piece): Word[] => {
    if (typeof piece !== 'string') return [{ show: piece, weight: weigh(mathWords(piece.tex)) }]
    return piece.split(/(\s+)/).filter(Boolean).flatMap((chunk) => (UNSPACED.test(chunk) ? [...WORDS.segment(chunk)].map((s) => s.segment) : [chunk]))
      .map((show) => ({ show, weight: weigh(spoken(show)) }))
  })
}
/**
 * Seconds at which each word ends, between the start and the end of its sentence. Words share the moments
 * with sound in proportion to their length, so a pause at a comma holds the highlight still.
 */
export function wordEnds(silent: boolean[], from: number, to: number, words: Word[]): number[] {
  const first = Math.floor(from / 0.02), last = Math.min(silent.length, Math.ceil(to / 0.02))
  let sounding = 0
  for (let i = first; i < last; i++) if (!silent[i]) sounding++
  const whole = words.reduce((sum, w) => sum + w.weight, 0) || 1
  let said = 0, passed = 0, at = first
  return words.map((word) => {
    said += word.weight / whole * sounding
    while (at < last && passed < said - 0.001) if (!silent[at++]) passed++
    return Math.min(to, at * 0.02)
  })
}

const tag = (view: DataView, at: number) => String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + at, 4))

export const isWav = (buffer: ArrayBuffer) => buffer.byteLength >= 12 && tag(new DataView(buffer), 0) === 'RIFF'

/** Finds the samples in a WAV file. Some writers put extra chunks before them, so a fixed 44 bytes is not safe. */
export function readWav(buffer: ArrayBuffer) {
  const view = new DataView(buffer)
  if (!isWav(buffer)) throw new Error('Not a WAV recording')
  let rate = 0
  for (let at = 12; at + 8 <= buffer.byteLength;) {
    const size = view.getUint32(at + 4, true)
    if (tag(view, at) === 'fmt ') rate = view.getUint32(at + 12, true)
    if (tag(view, at) === 'data') return { rate, samples: new Uint8Array(buffer, at + 8, Math.min(size, buffer.byteLength - at - 8)) }
    at += 8 + size + (size % 2)
  }
  throw new Error('That recording has no sound in it')
}

/** Wraps 16-bit mono samples in a WAV header. A `note` travels in a chunk of its own, which players pass over. */
export function makeWav(parts: Uint8Array<ArrayBuffer>[], rate: number, note?: Uint8Array<ArrayBuffer>) {
  const size = parts.reduce((sum, p) => sum + p.byteLength, 0)
  const extra = note ? 8 + note.length + note.length % 2 : 0
  const head = new DataView(new ArrayBuffer(44 + extra))
  const word = (at: number, s: string) => [...s].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)))
  word(0, 'RIFF'); head.setUint32(4, 36 + extra + size, true); word(8, 'WAVEfmt '); head.setUint32(16, 16, true)
  head.setUint16(20, 1, true); head.setUint16(22, 1, true); head.setUint32(24, rate, true); head.setUint32(28, rate * 2, true)
  head.setUint16(32, 2, true); head.setUint16(34, 16, true)
  if (note) { word(36, 'rdme'); head.setUint32(40, note.length, true); new Uint8Array(head.buffer).set(note, 44) }
  word(36 + extra, 'data'); head.setUint32(40 + extra, size, true)
  return new Blob([head.buffer, ...parts], { type: 'audio/wav' })
}
