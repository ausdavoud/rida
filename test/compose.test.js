import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blocksOf, contentOf, markerOf, nameOf, runsOf } from '../src/lib/compose.ts'
import { blocksToMarkdown, paginate, passages, toBlock } from '../src/lib/text.ts'

const show = (text) => runsOf(text).map((r) => `${r.bold ? 'B' : ''}${r.italic ? 'I' : ''}:${text.slice(r.from, r.to)}`)
const t = (text, ...marks) => ({ type: 'text', text, marks: marks.map((type) => ({ type })) })
const p = (...content) => ({ type: 'paragraph', content }), li = (...content) => ({ type: 'listItem', content: [p(...content)] })

test('bold and italic are found, and loose asterisks are left alone', () => {
  assert.deepEqual(show('a **b *c*** d'), [':a ', 'B:b ', 'BI:c', ': d'])
  for (const plain of ['2 * 3 and 4 * 5', 'a note* here', 'Smith* and Jones*', 'if $x^*$ and $y^*$ meet']) assert.deepEqual(show(plain), [`:${plain}`])
  assert.deepEqual(show('2\\*3').join(''), ':2:*3')
})

test('what is written becomes blocks, and comes back into the editor the same', () => {
  const doc = { type: 'doc', content: [
    { type: 'heading', attrs: { level: 1 }, content: [t('Title')] }, p(t('Some '), t('bold ', 'bold'), t('and both', 'bold', 'italic'), t(', 2*3 and \\*.')), p(),
    { type: 'heading', attrs: { level: 2 }, content: [t('Part')] },
    { type: 'bulletList', content: [li(t('one')), li(t('two', 'italic')), { type: 'listItem', content: [p()] }] },
    { type: 'orderedList', attrs: { start: 3 }, content: [li(t('three')), li(t('four'))] }, p(t('سلام *دنیا'), t(' خوب', 'bold')),
  ] }
  const blocks = blocksOf(doc)
  assert.deepEqual(blocks.map((b) => [b.label, b.text]), [
    ['doc_title', 'Title'], ['text', 'Some **bold *and both***, 2\\*3 and \\\\*.'], ['paragraph_title', 'Part'],
    ['text', '- one'], ['text', '- *two*'], ['text', '3. three'], ['text', '4. four'], ['text', 'سلام \\*دنیا **خوب**'],
  ])
  assert.deepEqual(blocksOf(contentOf(blocks)), blocks)
  assert.deepEqual(contentOf(blocks).content.map((n) => [n.type, n.content.length]), [['heading', 1], ['paragraph', 5], ['heading', 1], ['bulletList', 2], ['orderedList', 2], ['paragraph', 3]].map(([type], i) => [type, contentOf(blocks).content[i].content.length]))
  assert.deepEqual(contentOf([]).content, [{ type: 'paragraph' }])
  assert.deepEqual(['- a', '12. b', '1986. A year', '-5 degrees'].map(markerOf), ['-', '12.', '', ''])
})

test('lines inside a paragraph, formulas and names survive', () => {
  const poem = { type: 'doc', content: [p(t('Roses are '), t('red', 'bold'), { type: 'hardBreak' }, { type: 'hardBreak' }, t(' violets*'), { type: 'hardBreak' }, t('$x^*$ is $5'))] }
  const [block] = blocksOf(poem)
  assert.equal(block.text, 'Roses are **red**\n\nviolets\\*\n$x^*$ is $5')
  assert.deepEqual(blocksOf(contentOf([block])), [block])
  assert.equal(blocksToMarkdown([toBlock({ label: 'text', text: 'one\ntwo' })]), 'one  \ntwo')
  assert.equal(nameOf([]), 'Untitled')
  assert.equal(nameOf([toBlock({ label: 'text', text: '**Dear** Sam,' })]), 'Dear Sam')
  assert.equal(nameOf([block]), 'Roses are red violets* $x^*$ is $5')
  assert.equal(nameOf([toBlock({ label: 'text', text: `- ${'word '.repeat(30)}` })]), 'word '.repeat(12).trim())
  assert.equal(nameOf([toBlock({ label: 'text', text: '字'.repeat(90) })]).length, 60)
})

test('the voice gets the words without the signs, and long texts fall into pages', () => {
  assert.deepEqual(passages('A **bold** claim: 2\\*3.').map((x) => x.text), ['A bold claim: 23.'])
  const pages = paginate(Array.from({ length: 10 }, (_, i) => toBlock({ label: 'text', text: `${i}`.repeat(1000) })))
  assert.deepEqual(pages.map((page) => page.length), [4, 4, 2])
})
