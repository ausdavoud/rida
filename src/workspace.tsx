import { ArrowDownToLineIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, CopyIcon, EyeIcon, EyeOffIcon, FileAudioIcon, FileTextIcon, FolderOpenIcon, ListFilterIcon, LocateFixedIcon, PencilIcon, PlayIcon, RefreshCwIcon, ScanTextIcon, TriangleAlertIcon, ZoomInIcon, ZoomOutIcon } from 'lucide-react'
import katex from 'katex'
import { flushSync } from 'react-dom'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { Header, IconButton } from '@/app'
import { Alert, AlertAction, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { explain, settings } from '@/lib/api'
import { BIG, doc, download, editBlock, markdown, openSaved, PAGE_WIDTH, pages, readGroup, readPage, showPage, thumbnail, title, trouble, view, type Page } from '@/lib/documents'
import { carryOn, isQueued, resume, start } from '@/lib/jobs'
import type { Scope } from '@/lib/outline'
import { announce, byWord, chooseVoice, cue, follow, importAudio, partsOf, pause, play, player, restore, voiceOf, voices, word } from '@/lib/player'
import { jobs, openProgress } from '@/lib/progress'
import { signal } from '@/lib/store'
import { markerOf, runsOf, type Run } from '@/lib/compose'
import { GROUPS, isHeading, isPicture, ownerOf, splitMath, wordsOf, type Block, type Group, type Math } from '@/lib/text'
import { ChoosePages, choosing } from '@/choose'
import { herePlace, ProcessButton } from '@/process'
import { RangeMenu, Sidebar, turnTo } from '@/sidebar'
import { PlayerBar } from '@/player'

const media = matchMedia('(min-width: 768px)')
const useWide = () => useSyncExternalStore((tell) => { media.addEventListener('change', tell); return () => media.removeEventListener('change', tell) }, () => media.matches)

/** The block under the pointer, lit up on the page and in the text at once. */
const pointed = signal<number | null>(null)
/** Set by a button elsewhere that opens a document in order to hear it. */
export const listenNext = signal(false)
const label = (name: string) => name.replaceAll('_', ' ')

function useUrl(blob?: Blob) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) return setUrl(undefined)
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url
}

// ---------------------------------------------------------------- the original page
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5]
/** 1 is as wide as the pane. */
const zoom = signal(1)
/** Changes the size and keeps the point `x`, `y` of the window where it is; without one, the middle of the pane. */
function zoomTo(next: number, x?: number, y?: number) {
  const sheet = document.querySelector<HTMLElement>('[data-sheet]'), pane = sheet?.closest('[data-slot=scroll-area-viewport]')
  const to = Math.min(ZOOMS.at(-1)!, Math.max(ZOOMS[0], next))
  if (!sheet || !pane) return zoom.set(to)
  const box = pane.getBoundingClientRect(), before = sheet.getBoundingClientRect()
  x ??= box.left + box.width / 2
  y ??= box.top + box.height / 2
  flushSync(() => zoom.set(to))
  const after = sheet.getBoundingClientRect()
  pane.scrollLeft += after.left + (x - before.left) / before.width * after.width - x
  pane.scrollTop += after.top + (y - before.top) / before.height * after.height - y
}
function Sheet({ page }: { page: Page }) {
  const url = useUrl(page.image), at = pointed.use(), { spot, state } = player.use()
  const current = state !== 'idle' && spot?.page === page.index ? spot.block : null
  const lit = useRef<HTMLButtonElement>(null), sheet = useRef<HTMLDivElement>(null), size = zoom.use()
  const [sharp, setSharp] = useState({ index: -1, url: '' })
  useEffect(() => { // the usual picture is made for reading by machine; a closer look needs more detail
    if (sharp.index === page.index || !url || sheet.current!.clientWidth * devicePixelRatio < PAGE_WIDTH * 1.1) return
    const timer = setTimeout(() => thumbnail(page.index, PAGE_WIDTH * 2).then((url) => setSharp({ index: page.index, url }), () => {}), 250)
    return () => clearTimeout(timer)
  }, [size, page.index, url])
  useLayoutEffect(() => { sheet.current?.closest('[data-slot=scroll-area-viewport]')?.scrollTo({ top: 0 }) }, [page.index])
  useEffect(() => { if (follow.get()) lit.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [current])
  const [broken, setBroken] = useState('')
  useEffect(() => { if (!page.image) showPage(page.index).catch((error) => setBroken(explain(error))) }, [page.index, !page.image])
  if (broken) return <Empty className="min-h-80"><EmptyHeader><EmptyTitle>This page could not be shown</EmptyTitle><EmptyDescription>{broken}</EmptyDescription></EmptyHeader></Empty>
  const width = `calc(min(100cqw - 3rem, 48rem) * ${size})`
  if (!page.width || !page.height || !url) return <Skeleton className="mx-auto aspect-[3/4]" style={{ width }} />
  return (
    <div ref={sheet} data-sheet className="relative mx-auto overflow-hidden rounded-md bg-white shadow-sm ring-1 ring-border" style={{ width, aspectRatio: `${page.width} / ${page.height}` }}>
      <img src={sharp.index === page.index ? sharp.url : url} alt={`Page ${page.index + 1}, original`} className="size-full" />
      {page.state === 'reading' && <Skeleton className="absolute inset-0 rounded-none bg-voice-soft" />}
      {page.blocks.map((block, i) => {
        if (!block.bbox) return null
        const [x1, y1, x2, y2] = block.bbox.map((v, side) => v / (side % 2 ? page.height! : page.width!) * 100)
        const owner = ownerOf(page.blocks, i), now = owner === current, near = owner === at
        return (
          <button
            key={i} ref={i === current ? lit : undefined} type="button" tabIndex={-1} aria-label={`Read from ${label(block.label)} ${i + 1}`}
            className={`absolute rounded-xs border transition-colors ${now ? 'border-voice bg-voice-soft' : near ? 'border-voice/70 bg-voice-soft' : 'border-transparent'}`}
            style={{ left: `${x1 - 0.4}%`, top: `${y1 - 0.3}%`, width: `${x2 - x1 + 0.8}%`, height: `${y2 - y1 + 0.6}%` }}
            onPointerEnter={() => pointed.set(owner)} onPointerLeave={() => pointed.set(null)}
            onClick={() => { if (!page.blocks[owner].skip) play({ page: page.index, block: owner, part: 0 }) }}
          >
            {i === at && <Badge className="absolute -top-2.5 left-1 h-4.5 bg-voice px-1.5 font-mono text-[0.65rem] text-white">{label(block.label)}</Badge>}
          </button>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------- the text
/** As MathML, which browsers lay out themselves, so KaTeX needs no fonts or styles. */
const Formula = memo(({ tex, display }: Math) => (
  <span className={display ? 'block overflow-x-auto py-1' : ''} dangerouslySetInnerHTML={{ __html: katex.renderToString(tex, { displayMode: display, output: 'mathml', throwOnError: false, errorColor: 'currentColor' }) }} />
))
/** The sentence being read, with the word being said lit up inside it. */
function SpokenWords({ text, ...looks }: { text: string } & Looks) {
  const at = word.use(), words = useMemo(() => wordsOf(text), [text])
  let end = 0
  return words.map(({ show }, i) => {
    const start = text.indexOf(typeof show === 'string' ? show : show.tex, end)
    end = typeof show === 'string' ? start + show.length : text.indexOf('$', start + show.tex.length) + (show.display ? 2 : 1)
    return <span key={i} className={i === at ? 'rounded-xs bg-voice text-white' : ''}>{typeof show === 'string' ? <Styled text={show} {...looks} from={looks.from + start} /> : <Formula {...show} />}</span>
  })
}
/** The bold and italic stretches of a paragraph, and where in it a piece of text starts. */
type Looks = { runs?: Run[]; from: number }
function Styled({ text, runs, from }: { text: string } & Looks) {
  if (!runs) return <Words text={text} />
  return runs.filter((run) => run.to > from && run.from < from + text.length).map((run) => (
    <span key={run.from} className={`${run.bold ? 'font-semibold' : ''} ${run.italic ? 'italic' : ''}`}><Words text={text.slice(Math.max(0, run.from - from), run.to - from)} /></span>
  ))
}
const Words = ({ text }: { text: string }) => splitMath(text).map((piece, i) => (typeof piece === 'string' ? piece : <Formula key={i} {...piece} />))

function HtmlTable({ html }: { html: string }) {
  // Only the words and spans are taken out of the engine's HTML, so nothing in it can run.
  const rows = useMemo(() => [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('tr')].map((row) =>
    [...row.querySelectorAll('td, th')].map((cell) => ({ text: cell.textContent ?? '', wide: Number(cell.getAttribute('colspan')) || 1, tall: Number(cell.getAttribute('rowspan')) || 1 }))), [html])
  return (
    <div className="rounded-lg border">
      <Table>
        <TableBody>
          {rows.map((row, i) => <TableRow key={i}>{row.map((cell, j) => <TableCell key={j} colSpan={cell.wide} rowSpan={cell.tall} className={`whitespace-normal ${i ? '' : 'font-medium'}`}><Words text={cell.text} /></TableCell>)}</TableRow>)}
        </TableBody>
      </Table>
    </div>
  )
}

/** A picture has no words, so its own piece of the page stands in for them. */
function Figure({ page, block }: { page: Page; block: Block }) {
  const url = useUrl(page.image)
  if (!block.bbox || !page.width || !url) return <span className="text-sm text-muted-foreground">Picture</span>
  const [x1, y1, x2, y2] = block.bbox
  return (
    <div role="img" aria-label="Picture from the page" className="relative w-full overflow-hidden rounded-md ring-1 ring-border" style={{ aspectRatio: `${x2 - x1} / ${y2 - y1}`, maxWidth: (x2 - x1) / 2 }}>
      <img src={url} alt="" className="absolute max-w-none" style={{ width: `${page.width / (x2 - x1) * 100}%`, left: `${-x1 / (x2 - x1) * 100}%`, top: `${-y1 / (y2 - y1) * 100}%` }} />
    </div>
  )
}

function Passage({ page, block, index }: { page: Page; block: Block; index: number }) {
  const { spot, sentence, state } = player.use(), at = pointed.use(), lit = byWord.use()
  const [draft, setDraft] = useState<string | null>(null)
  const row = useRef<HTMLDivElement>(null)
  const current = state !== 'idle' && spot?.page === page.index && spot.block === index ? spot : null
  const isTable = /<table/i.test(block.text), picture = isPicture(block)
  // Only a text of one's own has marks for bold, italic and lists. On a scanned page an asterisk is an asterisk.
  const own = doc.get()?.kind === 'text', marker = own && !isHeading(block.label) ? markerOf(block.text) : ''
  const runs = useMemo(() => (own ? runsOf(block.text).map((run) => ({ ...run, from: Math.max(run.from, marker ? marker.length + 1 : 0) })) : undefined), [own, block.text])
  let end = 0
  const next = (text: string) => { const from = block.text.indexOf(text, end); end = from + text.length; return from }
  useEffect(() => { if (current && follow.get()) row.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, [current?.part, !!current])
  const save = () => {
    if (draft !== null && draft.trim() !== block.text) editBlock(page.index, index, { text: draft.trim() })
    setDraft(null)
  }

  if (draft !== null) {
    return (
      <div className="flex flex-col gap-2 py-2">
        <Textarea
          autoFocus dir="auto" aria-label="Edit this passage" value={draft} className="text-base leading-7 md:text-base"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setDraft(null)
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) save()
          }}
        />
        <div className="flex gap-2">
          <Button size="sm" onClick={save}>Save</Button>
          <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
        </div>
      </div>
    )
  }
  return (
    <div
      ref={row} dir="auto" onPointerEnter={() => pointed.set(index)} onPointerLeave={() => pointed.set(null)}
      onDoubleClick={() => { if (!picture) { pause(); setDraft(block.text) } }} // its first click started the voice
      style={{ animationDelay: `${Math.min(index, 12) * 45}ms` }}
      className={`group/passage relative -mx-3 rounded-lg px-3 py-2 transition-colors motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:fill-mode-backwards ${at === index ? 'bg-muted/60' : ''}`}
    >
      <div className={`${block.skip && !picture ? 'text-muted-foreground/70' : ''} ${isHeading(block.label) ? (block.label === 'doc_title' ? 'text-2xl font-semibold tracking-tight' : 'text-lg font-semibold tracking-tight') : 'text-base leading-7'} ${own ? 'whitespace-pre-line' : ''} ${marker ? 'ms-6 list-item' : ''}`} style={{ listStyleType: marker === '-' ? 'disc' : `"${marker} "` }}>
        {picture ? <Figure page={page} block={block} />
          : isTable ? <div className={current ? 'rounded-lg ring-2 ring-voice' : ''}><HtmlTable html={block.text} /></div>
          : block.skip ? <Styled text={block.text} runs={runs} from={0} />
          : partsOf(block).flatMap((part, p) => part.sentences.map((s, i) => ({ ...s, p, i, from: next(s.show) }))).map(({ show, p, i, from }) => (
            <span
              key={`${p}-${i}`} onClick={() => { if (!getSelection()?.toString()) play({ page: page.index, block: index, part: p }, i) }}
              className={`cursor-pointer rounded-xs box-decoration-clone py-0.5 transition-colors ${current?.part === p && sentence === i ? 'bg-voice-soft' : 'hover:bg-muted'}`}
            >{lit && current?.part === p && sentence === i ? <SpokenWords text={show} runs={runs} from={from} /> : <Styled text={show} runs={runs} from={from} />}</span>
          ))}
      </div>
      <div className="absolute -top-3 right-2 z-10 flex rounded-lg border bg-popover opacity-0 shadow-sm transition-opacity group-focus-within/passage:opacity-100 group-hover/passage:opacity-100 has-aria-expanded:opacity-100">
        {!block.skip && <IconButton size="icon-sm" label="Read from here" onClick={() => play({ page: page.index, block: index, part: 0 })}><PlayIcon /></IconButton>}
        {!picture && <IconButton size="icon-sm" label="Edit" onClick={() => setDraft(block.text)}><PencilIcon /></IconButton>}
        {!picture && <IconButton size="icon-sm" label={block.skip ? 'Read this aloud' : 'Skip this when reading aloud'} onClick={() => editBlock(page.index, index, { skip: !block.skip })}>{block.skip ? <EyeIcon /> : <EyeOffIcon />}</IconButton>}
        {isHeading(block.label) ? <RangeMenu scope="section" at={{ page: page.index, block: index }} name={`From here: ${block.text}`} />
          : !picture && <RangeMenu scope="paragraph" at={{ page: page.index, block: index }} name="This paragraph" />}
      </div>
    </div>
  )
}

function PageText({ page }: { page: Page }) {
  const engine = settings.use().ocr, big = pages.use().length > BIG
  jobs.use()
  if (page.state === 'waiting' && !isQueued(page)) {
    return (
      <Empty className="min-h-80">
        <EmptyHeader>
          <EmptyMedia variant="icon"><ScanTextIcon /></EmptyMedia>
          <EmptyTitle>This page is not read yet</EmptyTitle>
          <EmptyDescription>{big ? 'Read just this page, or choose which ones you want.' : 'Reading is stopped. Read just this page, or carry on with the whole document.'}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex-row justify-center">
          <Button onClick={() => start('read', 'page', { page: page.index, block: 0 })}>Read this page</Button>
          {big ? <Button variant="outline" onClick={() => choosing.set(true)}>Choose pages</Button> : <Button variant="outline" onClick={() => start('read', 'whole', { page: 0, block: 0 })}>Carry on</Button>}
        </EmptyContent>
      </Empty>
    )
  }
  if (page.state === 'waiting' || page.state === 'reading') {
    return (
      <div className="flex flex-col gap-3" role="status" aria-label={page.state === 'reading' ? 'Reading this page' : 'Waiting to be read'}>
        <span className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">{page.state === 'reading' && <Spinner />}{page.state === 'reading' ? 'Reading this page' : 'This page is next in line'}</span>
        {[60, 100, 96, 100, 72, 0, 100, 94, 98, 40].map((width, i) => <Skeleton key={i} className="h-4" style={{ width: `${width}%`, opacity: width ? 1 : 0 }} />)}
      </div>
    )
  }
  if (page.state === 'done') return page.blocks.map((block, i) => (block.text || isPicture(block)) && <Passage key={`${page.index}-${i}`} page={page} block={block} index={i} />)
  const unconnected = page.state === 'blank' && engine === 'text' && !!page.image
  return (
    <Empty className="min-h-80">
      <EmptyHeader>
        <EmptyMedia variant="icon">{page.state === 'error' ? <TriangleAlertIcon /> : <ScanTextIcon />}</EmptyMedia>
        <EmptyTitle>{page.state === 'error' ? 'This page could not be read' : unconnected ? 'This page is a picture' : 'No words on this page'}</EmptyTitle>
        <EmptyDescription>{page.error ?? (unconnected ? 'It has no text inside it, so it needs a page reader. You can host one on Kaggle for free.' : 'The page reader looked and found nothing to read.')}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {unconnected ? <Button asChild><a href="#/connections">Connect a page reader</a></Button> : <Button variant="outline" onClick={() => readPage(page.index)}><RefreshCwIcon data-icon="inline-start" />Try again</Button>}
      </EmptyContent>
    </Empty>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('Your browser did not allow copying. Select the text and copy it yourself.')
    }
  }
  return <IconButton size="icon-sm" label={copied ? 'Copied' : 'Copy this page'} onClick={copy}>{copied ? <CheckIcon /> : <CopyIcon />}</IconButton>
}

function TextPanel({ page }: { page: Page }) {
  const [tab, setTab] = useState('text'), following = follow.use(), { spot, state } = player.use()
  const top = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { top.current?.scrollIntoView({ block: 'end' }) }, [page.index])
  const away = !following && spot && (state === 'playing' || state === 'loading')
  const json = () => JSON.stringify({ page: page.index + 1, width: page.width, height: page.height, blocks: page.blocks }, null, 2)
  const md = markdown([page])
  return (
    <Tabs value={tab} onValueChange={setTab} className="relative h-full gap-0">
      <div className="flex h-11 shrink-0 items-center justify-between border-b px-3">
        <TabsList>
          <TabsTrigger value="text">Text</TabsTrigger>
          <TabsTrigger value="markdown">Markdown</TabsTrigger>
          <TabsTrigger value="json">JSON</TabsTrigger>
        </TabsList>
        <CopyButton text={tab === 'json' ? json() : md} />
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div ref={top} />
        <TabsContent value="text" className="mx-auto max-w-2xl px-6 py-6"><PageText page={page} /></TabsContent>
        <TabsContent value="markdown" className="p-6"><pre className="font-mono text-xs leading-6 whitespace-pre-wrap">{md}</pre></TabsContent>
        <TabsContent value="json" className="p-6"><pre className="font-mono text-xs leading-6 whitespace-pre-wrap">{tab === 'json' && json()}</pre></TabsContent>
      </ScrollArea>
      {away && (
        <Button size="sm" className="absolute bottom-4 left-1/2 -translate-x-1/2 shadow-md" onClick={() => { follow.set(true); view.set(spot.page) }}>
          <LocateFixedIcon data-icon="inline-start" />Back to the voice, page {spot.page + 1}
        </Button>
      )}
    </Tabs>
  )
}

// ---------------------------------------------------------------- around them
function ReadMenu() {
  const now = doc.use()!
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="outline" size="sm" aria-label="What to read aloud"><ListFilterIcon data-icon="inline-start" /><span className="max-xl:hidden">What to read</span></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>Read these aloud</DropdownMenuLabel>
        {(Object.keys(GROUPS) as Group[]).map((group) => (
          <DropdownMenuCheckboxItem
            key={group} checked={now.read?.[group] ?? GROUPS[group].read} onSelect={(event) => event.preventDefault()}
            onCheckedChange={(on) => readGroup(group, on).catch((error) => toast.error(explain(error)))}
          >{GROUPS[group].name}</DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ExportMenu() {
  const now = doc.use()!, voice = voiceOf(now.voice, voices.use()), input = useRef<HTMLInputElement>(null)
  const saveText = () => download(new Blob([markdown(pages.get())], { type: 'text/markdown' }), `${title(now.name)}.md`)
  const saveSound = (scope: Scope) => start('voice', scope, herePlace(), voice.id, true)
  const bringBack = async (files: File[]) => {
    for (const file of files) {
      const id = toast.loading(`Loading ${file.name}`)
      await importAudio(file).then(({ voice, passages, known }) => toast.success(`${passages} passages loaded in ${voice.name}’s voice.`, {
        id, description: known < passages ? `${passages - known} of them belong to text that has changed or is not read yet.` : undefined,
        action: { label: 'Use this voice', onClick: () => chooseVoice(voice.id) },
      }), (error) => toast.error(explain(error), { id, duration: 10_000 }))
    }
  }
  return (
    <>
      <input ref={input} type="file" multiple accept=".mp3,.wav,audio/mpeg,audio/wav" className="sr-only" tabIndex={-1} aria-label="Load saved audio" onChange={(event) => { const files = [...event.target.files!]; event.target.value = ''; bringBack(files) }} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="outline" size="sm" aria-label="Export"><ArrowDownToLineIcon data-icon="inline-start" /><span className="max-xl:hidden">Export</span></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onSelect={saveText}><FileTextIcon />Text (Markdown)</DropdownMenuItem>
          {voice && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Audio in {voice.name}’s voice</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => saveSound('page')}><FileAudioIcon />This page</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => saveSound('chapter')}><FileAudioIcon />This chapter</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => saveSound('whole')}><FileAudioIcon />Whole document</DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => input.current!.click()}><FolderOpenIcon />Load saved audio…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/** Pinching on a trackpad arrives as a wheel turning with Ctrl held down. */
function usePinch() {
  const pane = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault() // or the browser would zoom the whole app
      zoomTo(zoom.get() * Math.exp(-Math.max(-25, Math.min(25, event.deltaY)) / 100), event.clientX, event.clientY)
    }
    const { current } = pane
    current?.addEventListener('wheel', onWheel, { passive: false })
    return () => current?.removeEventListener('wheel', onWheel)
  }, [])
  return pane
}

function Original({ page }: { page: Page }) {
  return (
    <div className="flex h-full flex-col">
      <Pager />
      <ScrollArea ref={usePinch()} className="@container min-h-0 flex-1 bg-muted/40"><div className="p-6"><Sheet page={page} /></div><ScrollBar orientation="horizontal" /></ScrollArea>
    </div>
  )
}

function Pager() {
  const all = pages.use(), at = view.use(), size = zoom.use()
  return (
    <div className="flex h-11 shrink-0 items-center gap-1 border-b px-2">
      <IconButton size="icon-sm" label="Previous page" disabled={!at} onClick={() => turnTo(at - 1)}><ChevronLeftIcon /></IconButton>
      <span className="font-mono text-xs text-muted-foreground tabular-nums">{at + 1} / {all.length}</span>
      <IconButton size="icon-sm" label="Next page" disabled={at + 1 >= all.length} onClick={() => turnTo(at + 1)}><ChevronRightIcon /></IconButton>
      <IconButton size="icon-sm" className="ml-auto" label="Zoom out" disabled={size <= ZOOMS[0]} onClick={() => zoomTo(ZOOMS.findLast((z) => z < size - 0.01)!)}><ZoomOutIcon /></IconButton>
      <IconButton size="sm" className="w-13 font-mono text-xs text-muted-foreground tabular-nums" label={`Zoom: ${Math.round(size * 100)}%. Fit to the pane`} onClick={() => zoomTo(1)}>{Math.round(size * 100)}%</IconButton>
      <IconButton size="icon-sm" label="Zoom in" disabled={size >= ZOOMS.at(-1)!} onClick={() => zoomTo(ZOOMS.find((z) => z > size + 0.01)!)}><ZoomInIcon /></IconButton>
    </div>
  )
}

export function Workspace({ id, page: at, voice }: { id: string; page?: string; voice?: string }) {
  const now = doc.use(), all = pages.use(), problem = trouble.use(), engine = settings.use().ocr
  const [failed, setFailed] = useState(''), [side, setSide] = useState('text')
  const wide = useWide(), page = all[view.use()]

  useEffect(() => {
    openSaved(id).then(async () => {
      if (doc.get()?.id !== id) return
      await openProgress(id)
      restore()
      if (voice && voice !== doc.get()!.voice && voices.get().some((v) => v.id === voice)) await chooseVoice(voice)
      if (at) cue(Math.min(Number(at) || 0, pages.get().length - 1))
      announce()
      if (listenNext.get()) { listenNext.set(false); play() }
      carryOn()
      if (pages.get().length > BIG && !jobs.get().length && pages.get().every((p) => p.state === 'waiting')) choosing.set(true)
    }, (error) => { if ((error as Error).name !== 'AbortError') setFailed(explain(error)) })
    return () => { pause(); choosing.set(false) }
  }, [id])
  const first = useRef(engine)
  useEffect(() => { if (engine !== first.current) { first.current = engine; carryOn() } }, [engine])

  if (failed) {
    return (
      <div className="flex h-dvh flex-col">
        <Header />
        <Empty>
          <EmptyHeader><EmptyMedia variant="icon"><TriangleAlertIcon /></EmptyMedia><EmptyTitle>This document would not open</EmptyTitle><EmptyDescription>{failed}</EmptyDescription></EmptyHeader>
          <EmptyContent><Button asChild><a href="#/">Go to your library</a></Button></EmptyContent>
        </Empty>
      </div>
    )
  }
  if (!now || now.id !== id || !page) return <div className="flex h-dvh items-center justify-center"><Spinner /></div>

  const plain = now.kind === 'text'
  const sheet = <Original page={page} />
  const words = <TextPanel page={page} />
  return (
    <div className="flex h-dvh flex-col">
      <Header>
        <Breadcrumb className="min-w-0 flex-1">
          <BreadcrumbList className="flex-nowrap">
            <BreadcrumbItem className="max-sm:hidden"><BreadcrumbLink href="#/">Library</BreadcrumbLink></BreadcrumbItem>
            <BreadcrumbSeparator className="max-sm:hidden" />
            <BreadcrumbItem className="min-w-0"><BreadcrumbPage className="truncate">{title(now.name)}</BreadcrumbPage></BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <ProcessButton />
        {plain ? <Button variant="outline" size="sm" asChild><a href={`#/write/${id}`} aria-label="Edit"><PencilIcon data-icon="inline-start" /><span className="max-xl:hidden">Edit</span></a></Button> : <ReadMenu />}
        <ExportMenu />
      </Header>
      {problem && (
        <Alert variant="destructive" className="rounded-none border-x-0 border-t-0">
          <TriangleAlertIcon />
          <AlertDescription>{problem}</AlertDescription>
          <AlertAction><Button size="xs" variant="outline" onClick={() => { trouble.set(null); for (const job of jobs.get()) if (job.kind === 'read') resume(job.id) }}>Try again</Button></AlertAction>
        </Alert>
      )}
      <main className="flex min-h-0 flex-1">
        {wide && all.length > 1 && <Sidebar className="w-52 border-r" />}
        {plain && (wide || all.length === 1) ? <div className="min-w-0 flex-1">{words}</div>
          : wide ? (
            <ResizablePanelGroup orientation="horizontal">
              <ResizablePanel defaultSize="50%" minSize="25%">{sheet}</ResizablePanel>
              <ResizableHandle withHandle />
              <ResizablePanel defaultSize="50%" minSize="30%">{words}</ResizablePanel>
            </ResizablePanelGroup>
          ) : (
            <Tabs value={side} onValueChange={setSide} className="min-w-0 flex-1 gap-0">
              <TabsList className="mx-3 my-2 w-auto">
                {all.length > 1 && <TabsTrigger value="places">Browse</TabsTrigger>}
                {!plain && <TabsTrigger value="page">Original</TabsTrigger>}
                <TabsTrigger value="text">Text</TabsTrigger>
              </TabsList>
              <TabsContent value="places" className="min-h-0 border-t"><Sidebar className="h-full" onGo={() => setSide('text')} /></TabsContent>
              <TabsContent value="page" className="min-h-0 border-t">{sheet}</TabsContent>
              <TabsContent value="text" className="min-h-0 border-t">{words}</TabsContent>
            </Tabs>
          )}
      </main>
      <PlayerBar />
      <ChoosePages />
    </div>
  )
}
