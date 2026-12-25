// Between what the editor holds and the paragraphs the rest of the app works with. No DOM in here.
import { FORMULA, isHeading, toBlock, type Block } from './text.ts'

/** The editor's own document format, as far as it is used here. */
export type Node = { type?: string; attrs?: Record<string, unknown>; content?: Node[]; text?: string; marks?: { type: string }[] }
/** A stretch of a paragraph and how it looks. The asterisks around it are not part of it. */
export type Run = { from: number; to: number; bold: boolean; italic: boolean }

const MARKS = new RegExp(`${FORMULA.source}|\\\\\\*|\\*{1,3}`, 'gs')
const gap = (character?: string) => !character || /\s/.test(character)
/** Finds *italic* and **bold**. An asterisk after a backslash, in a formula, without a partner or not touching a word is just an asterisk. */
export function runsOf(text: string): Run[] {
  const runs: Run[] = []
  let from = 0, bold = false, italic = false
  const add = (to: number) => { if (to > from) runs.push({ from, to, bold, italic }) }
  for (const { 0: found, index } of text.matchAll(MARKS)) {
    const end = index + found.length, one = found.length !== 2, two = found.length > 1
    if (found[0] === '$') continue
    if (found === '\\*') { add(index); from = index + 1; continue }
    const opens = (one && !italic) || (two && !bold), closes = (one && italic) || (two && bold)
    if ((opens && gap(text[end])) || (closes && gap(text[index - 1]))) continue
    add(index)
    if (one) italic = !italic
    if (two) bold = !bold
    from = end
  }
  add(text.length)
  return bold || italic ? [{ from: 0, to: text.length, bold: false, italic: false }] : runs
}

const LIST = /^(?:(-)|(\d{1,3})\.) (?=\S)/
/** "- " or "3. " in front of a list item. */
export const markerOf = (text: string) => LIST.exec(text)?.[0].trim() ?? ''

function inline(nodes: Node[] = []) {
  // Spaces at the edge of something bold go outside it, as Markdown wants.
  const written = (node: Node) => (node.type === 'hardBreak' ? '\n' : (node.text ?? '').replace(MARKS, (found) => (found[0] === '$' ? found : found.replaceAll('*', '\\*'))))
  const pieces = nodes.flatMap((node) => written(node).split(/(\s+)/).filter(Boolean).map((text) => ({ text, bold: false, italic: false, ...Object.fromEntries((node.marks ?? []).map((m) => [m.type, true])) })))
  let out = '', bold = false, italic = false
  const turn = (to: { bold: boolean; italic: boolean }) => { out += (to.bold !== bold ? '**' : '') + (to.italic !== italic ? '*' : ''); ({ bold, italic } = to) }
  pieces.forEach((piece, i) => {
    const space = !piece.text.trim(), next = pieces[i + 1]
    turn(space ? { bold: bold && !!next?.bold, italic: italic && !!next?.italic } : piece)
    out += !space ? piece.text : piece.text.includes('\n') ? '\n' : ' '
  })
  turn({ bold: false, italic: false })
  return out.replace(/ ?\n ?/g, '\n').trim()
}

/** One block for each paragraph, heading and list item that has words. */
export function blocksOf(doc: Node): Block[] {
  return (doc.content ?? []).flatMap((node) => {
    const items = /List$/.test(node.type ?? '') ? node.content ?? [] : [node], start = Number(node.attrs?.start ?? 1)
    return items.flatMap((item, i) => {
      const text = inline(item === node ? node.content : item.content?.[0]?.content)
      if (!text) return []
      const marker = item === node ? '' : node.type === 'orderedList' ? `${start + i}. ` : '- '
      return [toBlock({ label: node.type !== 'heading' ? 'text' : node.attrs?.level === 1 ? 'doc_title' : 'paragraph_title', text: marker + text })]
    })
  })
}

/** What to call a text nobody has named: its first words. */
export function nameOf([first]: Block[]) {
  if (!first) return 'Untitled'
  const words = first.text.slice(isHeading(first.label) ? 0 : markerOf(first.text).length)
  return /^.{1,60}(?=\s|$)|^.{60}/u.exec(runsOf(words).map(({ from, to }) => words.slice(from, to)).join('').replace(/\s+/g, ' ').trim())![0].replace(/(?<=.)[.,:;]+$/, '')
}

/** The other way round. Every block becomes exactly one paragraph, heading or list item. */
export function contentOf(blocks: Block[]): Node {
  const content: Node[] = []
  for (const { label, text } of blocks) {
    const marker = isHeading(label) ? '' : markerOf(text), body = marker ? text.slice(marker.length + 1) : text
    const words = runsOf(body).flatMap(({ from, to, bold, italic }) => body.slice(from, to).split(/(\n)/).filter(Boolean).map((text): Node =>
      (text === '\n' ? { type: 'hardBreak' } : { type: 'text', text, marks: [...(bold ? [{ type: 'bold' }] : []), ...(italic ? [{ type: 'italic' }] : [])] })))
    if (!marker) { content.push({ ...(isHeading(label) ? { type: 'heading', attrs: { level: label === 'doc_title' ? 1 : 2 } } : { type: 'paragraph' }), content: words }); continue }
    const type = marker === '-' ? 'bulletList' : 'orderedList', number = parseInt(marker), last = content.at(-1)
    const item = { type: 'listItem', content: [{ type: 'paragraph', content: words }] }
    if (last?.type === type && (type === 'bulletList' || Number(last.attrs!.start) + last.content!.length === number)) last.content!.push(item)
    else content.push({ type, ...(type === 'orderedList' && { attrs: { start: number } }), content: [item] })
  }
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }
}
