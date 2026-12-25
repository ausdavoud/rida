import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blocksFromPdfText, blocksToMarkdown, isWav, makeWav, ownerOf, pagesFromText, passages, readWav, sentenceEnds, silence, splitMath, toBlock, wordEnds, wordsOf } from '../src/lib/text.ts'

const line = (str, x, y, size = 10) => ({ str, x, y, size, width: str.length * 5 })

test('PDF lines become paragraphs, with running heads and page numbers left unread', () => {
  const blocks = blocksFromPdfText([
    line('MOBY DICK', 200, 30),
    line('Loomings', 50, 90, 16),
    line('Call me Ish-', 50, 120), line('mael. Some years ago', 50, 132), line('I went to sea.', 50, 144),
    line('It is a way I have.', 62, 156), line('Of driving off.', 50, 168),
    line('A new block after a gap.', 50, 200),
    line('17', 200, 780),
  ], 800)
  assert.deepEqual(blocks.map((b) => [b.label, b.skip, b.text]), [
    ['header', true, 'MOBY DICK'],
    ['paragraph_title', false, 'Loomings'],
    ['text', false, 'Call me Ishmael. Some years ago I went to sea.'],
    ['text', false, 'It is a way I have. Of driving off.'],
    ['text', false, 'A new block after a gap.'],
    ['number', true, '17'],
  ])
})

test('a centred title over two lines stays one heading', () => {
  const blocks = blocksFromPdfText([line('A Long Title Over', 100, 100, 22), line('Two Lines', 140, 131, 22), line('Body starts here', 50, 180), line('and goes', 50, 192), line('on', 50, 204)], 800)
  assert.deepEqual(blocks.map((b) => [b.label, b.text]), [['paragraph_title', 'A Long Title Over Two Lines'], ['text', 'Body starts here and goes on']])
})

test('a second column starts a new paragraph', () => {
  const blocks = blocksFromPdfText([line('left one', 50, 300), line('left two', 50, 312), line('right one', 300, 300), line('right two', 300, 312)], 800)
  assert.deepEqual(blocks.map((b) => b.text), ['left one left two', 'right one right two'])
})

test('passages keep every word, stay short and drop markup', () => {
  const text = `# Title\n${'One sentence here. '.repeat(60)}<b>Bold</b> end.`
  const parts = passages(text, 200).map((p) => p.text)
  assert.ok(parts.every((p) => p.length <= 200))
  assert.equal(parts.join(' '), `Title ${'One sentence here. '.repeat(60)}Bold end.`)
  assert.deepEqual(passages('* * *'), [])
  assert.equal(passages('字'.repeat(1000), 420).map((p) => p.text).join('').length, 1000)
  assert.equal(passages(text, 200).flatMap((p) => p.sentences).map((s) => s.show).join(''), text, 'the page still shows every character')
})

test('the empty pieces of a joined paragraph belong to its first block', () => {
  const blocks = [['text', 'Starts here'], ['text', ''], ['image', ''], ['text', 'Next']].map(([label, text]) => toBlock({ label, text }))
  assert.deepEqual(blocks.map((_, i) => ownerOf(blocks, i)), [0, 0, 2, 3])
})

test('formulas are told apart from prices, and get words a voice can say', () => {
  assert.deepEqual(splitMath('Use  $ d_k $, $h$ and $$ x $$ for $5 or $10.'),
    ['Use  ', { tex: 'd_k', display: false }, ', ', { tex: 'h', display: false }, ' and ', { tex: ' x ', display: true }, ' for $5 or $10.'])
  const say = (text) => passages(text)[0].text
  assert.equal(say('Scale by $ \\frac{1}{\\sqrt{d_k}} $, so $ d_{\\text{model}} = 512 $.'), 'Scale by 1 over square root of d k, so d model equals 512.')
  assert.equal(say('It took $1.0 \\cdot 10^{20}$ steps.$ ^{4} $'), 'It took 1.0 times 10 to the 20 steps.')
  assert.equal(say('Pay $5 or $10.'), 'Pay $5 or $10.')
})

test('Markdown keeps tables and formulas that are not read aloud, and drops the margins', () => {
  const blocks = [['header', 'A Journal'], ['doc_title', 'Title'], ['text', 'With  $ d_k $ and $5.'], ['table', '<table></table>'], ['display_formula', '$$ x $$'], ['image', ''], ['number', '7']]
    .map(([label, text]) => toBlock({ label, text }))
  assert.equal(blocksToMarkdown(blocks), '# Title\n\nWith  $d_k$ and $5.\n\n<table></table>\n\n$$x$$')
})

test('plain text splits into pages without losing paragraphs', () => {
  const pages = pagesFromText('# One\r\n\r\nfirst\nline\r\n\r\n\r\nsecond', 5)
  assert.deepEqual(pages.flat().map((b) => b.text), ['One', 'first line', 'second'])
  assert.equal(pages.flat()[0].label, 'paragraph_title')
  assert.deepEqual(pagesFromText('  \n\n '), [])
})

test('tables and formulas are kept but not read aloud', () => {
  assert.equal(toBlock({ label: 'table', text: ' <table/> ' }).skip, true)
  assert.equal(toBlock({ label: 'text', text: 'x' }).skip, false)
  assert.equal(toBlock({ label: 'table', text: 'x' }, { tables: true }).skip, false, 'unless the listener asks for them')
  assert.equal(passages('<table><tr><td>Tea</td><td>2 &amp; 3</td></tr><tr><td>Milk</td></tr></table>')[0].text, 'Tea, 2 & 3. Milk.')
})

test('sentence ends land on real pauses, not on the guess', () => {
  const rate = 8000, clip = new Float32Array(rate * 6)
  // speech with a breath at 1.0 s, and full stops at 1.6 s and 4.2 s; equal text would guess 2 s and 4 s
  for (let i = 0; i < clip.length; i++) {
    const t = i / rate, pause = (t > 0.97 && t < 1.03) || (t > 1.45 && t < 1.75) || (t > 4 && t < 4.4)
    clip[i] = pause ? 0.001 : Math.sin(i) * 0.5
  }
  const same = { show: '', say: 'ten chars.' }
  const [one, two, end] = sentenceEnds(silence(clip, rate), 6, [same, same, same])
  assert.ok(Math.abs(one - 1.6) < 0.05 && Math.abs(two - 4.2) < 0.05, `${one} ${two}`)
  assert.equal(end, 6)
  const flat = sentenceEnds(silence(new Float32Array(rate).fill(0.5), rate), 1, [same, same])
  assert.deepEqual(flat, [0.5, 1], 'without a pause it keeps the guess')
})

test('a sentence splits into words that add up to it again, in any script', () => {
  const show = (text) => wordsOf(text).map((w) => (typeof w.show === 'string' ? w.show : `$${w.show.tex}$`))
  assert.deepEqual(show('He said “well, no.”  Then $ x^2 $ left'), ['He', ' ', 'said', ' ', '“well,', ' ', 'no.”', '  ', 'Then', ' ', '$x^2$', ' ', 'left'])
  assert.equal(show('今日はいい天気です。').join(''), '今日はいい天気です。')
  assert.ok(show('今日はいい天気です。').length > 3)
  const [year, , word] = wordsOf('1997 cats')
  assert.ok(year.weight > 2 * word.weight, 'a year takes longer to say than it does to write')
})

test('words follow the sound and wait through pauses', () => {
  // two equal words, one second each, with a second of silence between them
  const silent = Array.from({ length: 200 }, (_, i) => i >= 50 && i < 100 || i >= 150)
  const [one, gap, two] = wordEnds(silent, 0, 3, wordsOf('four five'))
  assert.ok(Math.abs(one - 1) < 0.05 && Math.abs(gap - 1) < 0.05 && Math.abs(two - 3) < 0.05, `${one} ${gap} ${two}`)
  assert.deepEqual(wordEnds([], 0, 1, wordsOf('...')).length, 1)
})
