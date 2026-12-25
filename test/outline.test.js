import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heardKey, measure, outlineOf, pagesIn, pagesNamed, pagesRange, percent, piecesOf, rangeOf, scriptOf, within } from '../src/lib/outline.ts'
import { toBlock } from '../src/lib/text.ts'

const page = (index, ...blocks) => ({ book: 'b', index, state: blocks.length ? 'done' : 'waiting', blocks: blocks.map((text) => toBlock({ label: text.startsWith('# ') ? 'paragraph_title' : 'text', text: text.replace('# ', '') })) })
const book = [
  page(0, '# The Book', 'By someone.'),
  page(1, '# 1 Start', 'one', '# 1.1 Detail', 'two'),
  page(2, 'three', '# 1.2 More', 'four'),
  page(3, 'five', '# 2 End', 'six'),
]
const spans = (range) => [range.from.page, range.from.block, range.to?.page, range.to?.block]

test('headings become chapters and sections', () => {
  assert.deepEqual(outlineOf(book, []).map((e) => [e.title, e.level]), [['The Book', 2], ['1 Start', 1], ['1.1 Detail', 2], ['1.2 More', 2], ['2 End', 1]])
  const names = ['Chapter 4', 'IV. The Rabbit', 'Prologue', 'Partly cloudy', 'I know', '2019 was a year', '3.2.1 Deep'].map((t) => `# ${t}`)
  assert.deepEqual(outlineOf([page(0, ...names)], []).map((e) => e.level), [1, 1, 1, 2, 2, 2, 3])
  assert.deepEqual(outlineOf([page(0, '# Tea', 'x', '# Milk')], []).map((e) => e.level), [1, 1], 'without chapters, every heading is one')
})

test('a scope covers the right stretch, from anywhere inside it', () => {
  const outline = outlineOf(book, []), at = { page: 2, block: 0 }
  const of = (scope, place = at) => rangeOf(scope, place, book, outline)
  assert.deepEqual([of('chapter').title, spans(of('chapter'))], ['1 Start', [1, 0, 3, 1]])
  assert.deepEqual([of('section').title, spans(of('section'))], ['1.1 Detail', [1, 2, 2, 1]])
  assert.deepEqual(spans(of('paragraph')), [2, 0, 2, 1])
  assert.deepEqual(spans(of('chapter', { page: 3, block: 2 })), [3, 1, undefined, undefined])
  assert.deepEqual(spans(of('chapter', { page: 0, block: 1 })), [0, 0, 1, 0], 'what stands before the first chapter')
  assert.deepEqual(pagesIn(of('chapter'), book).map((p) => p.index), [1, 2, 3], 'the last page counts, because the chapter ends in the middle of it')
  assert.deepEqual(pagesIn(of('page'), book).map((p) => p.index), [2])
  assert.deepEqual(scriptOf(book).lines.filter((l) => within(of('section'), l)).map((l) => l.text), ['1.1 Detail', 'two', 'three'])
})

test('unread pages: a chapter grows until the next heading turns up, and bookmarks know it beforehand', () => {
  const pages = [page(0, '# Chapter 1', 'x'), page(1), page(2), page(3, 'y', '# Chapter 3')]
  const open = rangeOf('chapter', { page: 0, block: 1 }, pages, outlineOf(pages, []))
  assert.deepEqual(pagesIn(open, pages).map((p) => p.index), [0, 1, 2, 3])
  pages[1] = page(1, 'z', '# Chapter 2')
  assert.deepEqual(pagesIn(rangeOf('chapter', { page: 0, block: 1 }, pages, outlineOf(pages, [])), pages).map((p) => p.index), [0, 1])
  assert.equal(rangeOf('chapter', { page: 2, block: 0 }, [page(0, '# Chapter 1'), page(1), page(2)], outlineOf([page(0, '# Chapter 1'), page(1), page(2)], [])).from.page, 2, 'the page between could hold another chapter')

  const marks = [{ title: 'Start', page: 0, level: 1 }, { title: 'End', page: 2, level: 1 }], unread = [0, 1, 2, 3].map((i) => page(i))
  const known = rangeOf('chapter', { page: 1, block: 0 }, unread, outlineOf(unread, marks), true)
  assert.deepEqual([known.title, pagesIn(known, unread).map((p) => p.index)], ['Start', [0, 1, 2]])
  assert.equal(outlineOf(book, [{ title: 'START', page: 1, level: 1 }, { title: 'More', page: 2, level: 2 }])[1].block, 1, 'a bookmark finds its heading')
})

test('pages can be picked by number, and in pieces that cover the document once', () => {
  assert.deepEqual(pagesNamed(' 3 - 5, 9 4;1', 9), [0, 2, 3, 4, 8])
  for (const wrong of ['', '0', '10', '5-3', '2-', 'two', '1-99999999999']) assert.equal(pagesNamed(wrong, 9), null, wrong)
  const some = pagesRange([1, 2, 3])
  assert.equal(pagesRange([0, 2, 3, 4, 8]).title, 'Pages 1, 3–5, 9')
  assert.equal(pagesRange([6]).title, 'Page 7')
  assert.deepEqual(pagesIn(pagesRange([1, 3]), book).map((p) => p.index), [1, 3])
  assert.deepEqual(scriptOf(book).lines.filter((l) => within(pagesRange([0, 2]), l)).map((l) => l.page), [0, 0, 2, 2, 2])
  assert.equal(within(some, { page: 4, block: 0 }), false)

  const of = (count, entries) => piecesOf(count, entries).map(({ title, pages }) => [title, pages[0], pages.at(-1), pages.length])
  assert.deepEqual(of(23, []), [['', 0, 9, 10], ['', 10, 19, 10], ['', 20, 22, 3]])
  const at = (title, page, level = 1) => ({ title, page, block: 0, level })
  assert.deepEqual(of(30, [at('One', 4), at('1.1', 6, 2), at('Two', 9), at('Three', 9), at('Four', 29)]), [['Beginning', 0, 3, 4], ['One', 4, 8, 5], ['Two · Three', 9, 28, 20], ['Four', 29, 29, 1]])
})

test('only what was played counts as heard, wherever in the book it was', () => {
  const pages = [page(0, 'a'.repeat(100)), page(1, 'b'.repeat(100)), page(2, 'Short one. And here is its second sentence.'), page(3)]
  const heard = new Set(), get = () => measure(pages, [], heard, new Map())
  assert.equal(get().heard, 0)
  heard.add(heardKey({ page: 2, block: 0, part: 0 }, 1)) // jumped to the last paragraph and heard half of it
  const { heard: characters, whole } = get()
  assert.ok(characters > 25 && characters < 40, `${characters}`)
  assert.ok(whole > 300, 'the unread page counts at an average length')
  assert.ok(percent(characters, whole) < 15)
  heard.add(heardKey({ page: 9, block: 9, part: 9 }, 0))
  assert.equal(get().heard, characters, 'something that is no longer there does not count')
})

test('voices are counted apart, by chapter, and together', () => {
  const voiced = new Map([['nell', new Set(['one', 'two', 'gone'])], ['otis', new Set(['two', 'six'])], ['none', new Set()]])
  const stats = measure(book, outlineOf(book, []), new Set(), voiced)
  assert.equal(stats.voiced, 9)
  assert.deepEqual(Object.keys(stats.voices), ['nell', 'otis'])
  assert.equal(stats.voices.nell.made, 6)
  assert.deepEqual(stats.voices.otis.parts.map((p) => [p.title, p.page, p.made]), [['1.1 Detail', 1, 3], ['2 End', 3, 3]])
  assert.deepEqual([[0, 0], [1, 1000], [999, 1000], [996, 1000], [5, 5]].map((p) => percent(...p)), [0, 1, 100, 100, 100])
  assert.equal(percent(99, 100), 99)
})
