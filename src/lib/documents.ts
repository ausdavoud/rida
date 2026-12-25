import * as pdfjs from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { ask, explain, settings, Told } from '@/lib/api'
import type { Mark } from '@/lib/outline'
import { load, save, signal } from '@/lib/store'
import { blocksFromPdfText, blocksToMarkdown, groupOf, isSilent, pagesFromText, paginate, toBlock, type Block, type Box, type Group, type Item, type Read } from '@/lib/text'

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker
const PDF_ASSETS = { cMapUrl: '/vendor/pdfjs-dist/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/pdfjs-dist/standard_fonts/', wasmUrl: '/vendor/pdfjs-dist/wasm/' }
/** A document with more pages than this does not start reading by itself. The pages are chosen first. */
export const BIG = 20
export const PAGE_WIDTH = 1600 // sharp enough for OCR, small enough to send quickly

export type Doc = { id: string; name: string; kind: 'pdf' | 'image' | 'text'; file: File; total: number; voice: string; added: number; read?: Read }
export type Page = {
  book: string; index: number; state: 'waiting' | 'reading' | 'done' | 'blank' | 'error'; blocks: Block[]
  image?: Blob; width?: number; height?: number; error?: string
  by?: string // which engine found nothing here, so that another one gets a try
}

export const doc = signal<Doc | null>(null)
export const pages = signal<Page[]>([])
export const library = signal<Doc[] | null>(null)
/** The page on screen. Unread pages from here on are read first. */
export const view = signal(0)
/** The bookmarks inside a PDF. */
export const marks = signal<Mark[]>([])
export const trouble = signal<string | null>(null)

let pdf: pdfjs.PDFDocumentProxy | null = null
let work = new AbortController() // cancelled whenever another document opens
export const working = () => work.signal

export const pagesOf = (id: string) => IDBKeyRange.bound([id, 0], [id, Infinity])
/** Recordings are kept as document/voice/text, so one document can hold any number of voices. */
export const clipsOf = (id: string, voice?: string) => { const start = voice ? `${id}/${voice}/` : `${id}/`; return IDBKeyRange.bound(start, `${start}\uffff`) }

export const title = (name: string) => name.replace(/\.\w+$/, '')

async function bookmarks(from: pdfjs.PDFDocumentProxy): Promise<Mark[]> {
  type Node = { title: string; dest: string | unknown[] | null; items: Node[] }
  const walk = async (nodes: Node[], level: number): Promise<Mark[]> => (await Promise.all(nodes.map(async ({ title, dest, items }) => {
    const [target] = (typeof dest === 'string' ? await from.getDestination(dest) : dest) ?? []
    const page = typeof target === 'number' ? target : target ? await from.getPageIndex(target as Parameters<typeof from.getPageIndex>[0]).catch(() => -1) : -1
    return [...(page < 0 ? [] : [{ title: title.trim(), page, level }]), ...await walk(items, level + 1)]
  }))).flat()
  const found = await walk((await from.getOutline() ?? []) as Node[], 1)
  // One bookmark for the whole book with everything inside it is not a chapter.
  return found.filter((m) => m.level === 1).length === 1 && found.length > 2 ? found.flatMap((m) => (m.level > 1 ? [{ ...m, level: m.level - 1 }] : [])) : found
}

export const loadLibrary = async () =>
  library.set((await load<Doc[]>('books', (s) => s.getAll())).sort((a, b) => b.added - a.added))

async function open(next: Doc) {
  close()
  const { signal } = work
  const [saved, source] = await Promise.all([
    load<Page[]>('pages', (s) => s.getAll(pagesOf(next.id))),
    next.kind === 'pdf' ? next.file.arrayBuffer().then((data) => pdfjs.getDocument({ data, ...PDF_ASSETS }).promise) : null,
  ])
  signal.throwIfAborted() // another document was opened in the meantime
  pdf = source
  doc.set(next)
  pages.set(saved)
  if (source) bookmarks(source).then((found) => { if (!signal.aborted) marks.set(found) }, console.error)
}

export function close() {
  work.abort()
  work = new AbortController()
  doc.set(null)
  pages.set([])
  marks.set([])
  view.set(0)
  trouble.set(null)
  for (const thumb of thumbs.values()) thumb.then(URL.revokeObjectURL, () => {})
  thumbs.clear()
  waiting.length = 0
}

export async function openSaved(id: string) {
  if (doc.get()?.id === id) return
  const saved = await load<Doc | undefined>('books', (s) => s.get(id))
  if (!saved) throw new Told('That document is no longer in this browser.')
  await open(saved)
}

const KINDS = [['pdf', /\.pdf$/i], ['image', /\.(png|jpe?g|webp|bmp)$/i], ['text', /\.(txt|md)$/i]] as const
export const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.bmp,.txt,.md'

export async function add(file: File) {
  const kind = KINDS.find(([, pattern]) => pattern.test(file.name))?.[0]
  if (!kind) throw new Told(`“${file.name}” is not a type Rida can open. Use a PDF, a picture of a page, or a .txt or .md file.`)
  if (!file.size) throw new Told('That file is empty.')
  if (kind === 'image' && settings.get().ocr === 'text') throw new Told('Pictures need a page reader. Connect one, then try again.')
  const next: Doc = { id: crypto.randomUUID(), name: file.name, kind, file, total: 1, voice: localStorage.voice ?? 'nell', added: Date.now() }
  await open(next)
  const texts = kind === 'text' ? pagesFromText(await file.text()) : null
  if (texts && !texts.length) throw new Told('There are no words in that file.')
  next.total = texts?.length ?? pdf?.numPages ?? 1
  pages.set(Array.from({ length: next.total }, (_, index) => ({ book: next.id, index, state: texts ? 'done' : 'waiting', blocks: texts?.[index] ?? [] })))
  await save('books', (s) => { s.put(next) })
  await save('pages', (s) => { for (const page of pages.get()) s.put(page) })
  await loadLibrary() // the dashboard, and removing a voice, go by this list
  return next
}

/** Keeps a text written here. It becomes a new document unless one is open. */
export async function write(name: string, blocks: Block[]) {
  const words = (b: Block) => b.text.replaceAll('\\*', '*'), skipped = new Set(pages.get().flatMap((page) => page.blocks).filter((b) => b.skip).map(words))
  const sheets = paginate(blocks.map((b) => ({ ...b, skip: skipped.has(words(b)) })))
  const old: Doc = doc.get() ?? { id: crypto.randomUUID(), name, kind: 'text', file: new File([], name), total: 1, voice: localStorage.voice ?? 'nell', added: Date.now() }
  const next = { ...old, name, total: sheets.length || 1 } // without a word it is still one page, an empty one
  const all = Array.from({ length: next.total }, (_, index): Page => ({ book: next.id, index, state: 'done', blocks: sheets[index] ?? [] }))
  doc.set(next)
  pages.set(all)
  await save('books', (s) => { s.put(next) })
  await save('pages', (s) => { s.delete(pagesOf(next.id)); for (const page of all) s.put(page) })
  await loadLibrary()
}

export async function forget(id: string) {
  if (doc.get()?.id === id) close()
  await save('books', (s) => { s.delete(id) })
  await save('pages', (s) => { s.delete(pagesOf(id)) })
  await save('clips', (s) => { s.delete(clipsOf(id)) })
  await save('progress', (s) => { s.delete(id) })
  localStorage.removeItem(`at/${id}`)
  await loadLibrary()
}

export async function updateDoc(changes: Partial<Doc>) {
  const next = { ...doc.get()!, ...changes }
  doc.set(next)
  await save('books', (s) => { s.put(next) })
}

// ---------------------------------------------------------------- pages
const patch = (index: number, changes: Partial<Page>) => pages.set(pages.get().with(index, { ...pages.get()[index], ...changes }))

async function keep(index: number) {
  const page = pages.get()[index]
  try {
    await save('pages', (s) => { s.put(page) })
  } catch (error) {
    trouble.set(`Page ${index + 1} could not be saved. ${explain(error)}`)
  }
}

export function editBlock(page: number, index: number, changes: Partial<Block>) {
  patch(page, { blocks: pages.get()[page].blocks.with(index, { ...pages.get()[page].blocks[index], ...changes }) })
  return keep(page)
}

/** Reads or skips a whole kind of text, such as footnotes, on every page. */
export async function readGroup(group: Group, on: boolean) {
  const read = { ...doc.get()!.read, [group]: on }
  pages.set(pages.get().map((page) => ({ ...page, blocks: page.blocks.map((b) => (groupOf(b.label) === group ? { ...b, skip: isSilent(b.label, read) } : b)) })))
  await updateDoc({ read })
  await save('pages', (s) => { for (const page of pages.get()) s.put(page) })
}

const canvasOf = (picture: ImageBitmap, width: number) => {
  const scale = Math.min(1, width / picture.width)
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) })
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
  return canvas
}
const pictureOf = (blob: Blob) => createImageBitmap(blob).catch(() => { throw new Told('That picture could not be opened.') })
const encode = (canvas: HTMLCanvasElement, type: string, quality: number) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality))

// ---------------------------------------------------------------- the same page in other sizes: small previews as they scroll into view, and a large one when zoomed in
const thumbs = new Map<string, Promise<string>>()
const waiting: (() => Promise<void>)[] = []
let drawing = false
async function drawThumbs() {
  if (drawing) return
  drawing = true
  for (let next = waiting.pop(); next; next = waiting.pop()) await next() // the newest first: that is where the reader is now
  drawing = false
}
export function thumbnail(index: number, width = 260) {
  const key = `${index}/${width}`
  if (!thumbs.has(key)) {
    const { signal } = work, from = pdf, file = doc.get()!.file
    thumbs.set(key, new Promise((done, fail) => {
      waiting.push(async () => {
        try {
          signal.throwIfAborted()
          let canvas: HTMLCanvasElement
          if (from) {
            const page = await from.getPage(index + 1), viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width })
            canvas = Object.assign(document.createElement('canvas'), { width: viewport.width, height: viewport.height })
            await page.render({ canvas, viewport }).promise
          } else canvas = canvasOf(await pictureOf(file), width)
          done(URL.createObjectURL((await encode(canvas, 'image/jpeg', 0.8))!))
        } catch (error) { fail(error) }
      })
      drawThumbs()
    }))
  }
  return thumbs.get(key)!
}

async function drawPage(index: number) {
  let canvas = document.createElement('canvas')
  let items: Item[] | null = null
  if (pdf) {
    const source = await pdf.getPage(index + 1)
    const viewport = source.getViewport({ scale: PAGE_WIDTH / source.getViewport({ scale: 1 }).width })
    canvas.width = viewport.width
    canvas.height = viewport.height
    await source.render({ canvas, viewport }).promise
    items = (await source.getTextContent()).items.filter((i) => 'str' in i).filter((i) => i.str).map((i) => {
      const [, , c, d, x, y] = pdfjs.Util.transform(viewport.transform, i.transform)
      return { str: i.str, x, y, width: i.width * viewport.scale, size: Math.hypot(c, d) }
    })
    source.cleanup()
  } else {
    canvas = canvasOf(await pictureOf(doc.get()!.file), PAGE_WIDTH)
  }
  // WebP is half the upload, which is most of the wait. Safari cannot write it, and Baidu's cloud is only promised JPEG.
  let image = settings.get().ocr === 'paddle' ? null : await encode(canvas, 'image/webp', 0.8)
  if (image?.type !== 'image/webp') image = await encode(canvas, 'image/jpeg', 0.86)
  if (!image) throw new Told('This page is too large to draw.')
  return { items, canvas, width: canvas.width, height: canvas.height, image }
}

/** Draws a page nobody has read yet, so that it can be looked at. */
export async function showPage(index: number) {
  const { signal } = work
  if (pages.get()[index]?.image || doc.get()?.kind === 'text') return
  const { width, height, image } = await drawPage(index)
  if (!signal.aborted && !pages.get()[index].image) patch(index, { width, height, image })
}

type Reading = { width?: number; height?: number; blocks: { label: string; text: string; bbox: Box }[] }

export async function readPage(index: number, signal = work.signal) {
  const by = settings.get().ocr
  patch(index, { state: 'reading', error: undefined })
  try {
    const { items, width, height, image } = await drawPage(index)
    signal.throwIfAborted()
    patch(index, { width, height, image })
    let blocks: Block[] = []
    if (by !== 'text') {
      const result: Reading = await (await ask('/api/ocr', { method: 'POST', body: image, signal })).json()
      const sx = width / (result.width || width), sy = height / (result.height || height)
      blocks = result.blocks.map((b) => toBlock({ ...b, bbox: b.bbox.map((v, i) => v * (i % 2 ? sy : sx)) as Box }, doc.get()?.read))
    } else if (items) blocks = blocksFromPdfText(items, height, doc.get()?.read)
    signal.throwIfAborted()
    patch(index, { blocks, state: blocks.length ? 'done' : 'blank', by })
  } catch (error) {
    if (signal.aborted) return
    patch(index, { state: 'error', error: explain(error) })
  }
  await keep(index)
}

/** Reads one paragraph again, from a cutout of the page, and gives back its text. */
export async function readAgain(index: number, block: number, signal = work.signal) {
  const page = pages.get()[index], [x1, y1, x2, y2] = page.blocks[block].bbox!, { items, canvas, height } = await drawPage(index)
  if (settings.get().ocr === 'text') {
    const inside = items?.filter((i) => i.x >= x1 - 2 && i.x + i.width <= x2 + 2 && i.y >= y1 && i.y <= y2 + 2) ?? []
    return blocksFromPdfText(inside, height).map((b) => b.text).join(' ')
  }
  // A white border, because the reader looks for paragraphs and wants to see where one ends.
  const edge = 60, cutout = Object.assign(document.createElement('canvas'), { width: x2 - x1 + 2 * edge, height: y2 - y1 + 2 * edge }), pen = cutout.getContext('2d')!
  pen.fillStyle = '#fff'
  pen.fillRect(0, 0, cutout.width, cutout.height)
  pen.drawImage(canvas, x1, y1, x2 - x1, y2 - y1, edge, edge, x2 - x1, y2 - y1)
  const result: Reading = await (await ask('/api/ocr', { method: 'POST', body: await encode(cutout, 'image/jpeg', 0.92), signal })).json()
  return result.blocks.map((b) => b.text.trim()).filter(Boolean).join(' ')
}
export const putPage = (page: Page) => { patch(page.index, page); return keep(page.index) }

let voiceFirst: Promise<unknown> = Promise.resolve()
/** No further page is sent until `voice` is done. */
export const holdPagesFor = (voice: Promise<unknown>) => { voiceFirst = voice }
export const voiceDone = () => voiceFirst

export const markdown = (from: Page[]) => blocksToMarkdown(from.flatMap((p) => p.blocks))

export function download(blob: Blob, name: string) {
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name.replace(/[\\/:*?"<>|\n]+/g, ' ').slice(0, 180) })
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
