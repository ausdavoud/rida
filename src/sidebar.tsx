import { AudioLinesIcon, MoreHorizontalIcon, ScanTextIcon, TriangleAlertIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { doc, marks, pages, thumbnail, view, type Page } from '@/lib/documents'
import { scriptOf, type Place, type Scope } from '@/lib/outline'
import { cue, follow, player, voiceOf, voices } from '@/lib/player'
import { entries, voiced } from '@/lib/progress'
import { RangeItems } from '@/process'

export const turnTo = (index: number) => { follow.set(false); view.set(index) }

export function RangeMenu({ scope, at, name, className }: { scope: Scope; at: Place; name: string; className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="secondary" size="icon-xs" aria-label={`More for ${name}`} className={className}><MoreHorizontalIcon /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel className="truncate">{name}</DropdownMenuLabel>
        <RangeItems scope={scope} at={at} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Drawn when it scrolls into view, so a long book opens as fast as a short one. */
function Thumb({ page, shape }: { page: Page; shape: string }) {
  const [url, setUrl] = useState<string>(), box = useRef<HTMLSpanElement>(null), text = doc.use()?.kind === 'text'
  useEffect(() => {
    if (text) return
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      seen.disconnect()
      thumbnail(page.index).then(setUrl, () => {}) // the page itself says when it cannot be drawn
    }, { rootMargin: '300px' })
    seen.observe(box.current!)
    return () => seen.disconnect()
  }, [page.index, text])
  return (
    <span ref={box} className="relative block w-full overflow-hidden rounded-sm bg-white ring-1 ring-border" style={{ aspectRatio: page.width ? `${page.width} / ${page.height}` : shape }}>
      {text ? <span aria-hidden="true" className="block p-2 text-left font-serif text-[4px] leading-[6px] font-normal whitespace-normal text-neutral-700">{page.blocks.map((b) => b.text).join(' ').slice(0, 1200)}</span>
        : url ? <img src={url} alt="" className="size-full" /> : <Skeleton className="size-full rounded-none" />}
    </span>
  )
}

const READ = { waiting: 'Not read yet', reading: 'Being read', done: 'Text is read', blank: 'Read, no words found', error: 'Could not be read' }
type Sound = { all: number; made: number; others: Set<string> }
function PageBadges({ page, sound, voice }: { page: Page; sound?: Sound; voice: string }) {
  const { all = 0, made = 0, others } = sound ?? {}, full = all > 0 && made === all
  const read = page.state === 'done' || page.state === 'blank'
  const audio = full ? `Audio is ready in ${voice}` : made ? `Audio in ${voice}: ${made} of ${all} passages` : others?.size ? `Audio in ${[...others].map((id) => voiceOf(id)?.name).join(', ')}, not in ${voice}` : page.state === 'done' && !all ? 'Nothing to read aloud' : 'No audio yet'
  return (
    <span className="flex gap-1">
      <Badge variant={read ? 'default' : page.state === 'error' ? 'destructive' : 'outline'} title={READ[page.state]} className={`size-5 p-0 ${page.state === 'waiting' ? 'text-muted-foreground/50' : ''}`}>
        {page.state === 'reading' ? <Spinner /> : page.state === 'error' ? <TriangleAlertIcon /> : <ScanTextIcon />}<span className="sr-only">{READ[page.state]}</span>
      </Badge>
      <Badge variant="outline" title={audio} className={`size-5 p-0 ${full ? 'border-voice bg-voice text-white' : made || others?.size ? 'border-voice text-voice' : 'text-muted-foreground/50'}`}><AudioLinesIcon /><span className="sr-only">{audio}</span></Badge>
    </span>
  )
}

function Pages({ onGo }: { onGo?: () => void }) {
  const all = pages.use(), at = view.use(), made = voiced.use(), voice = voiceOf(doc.use()?.voice, voices.use())
  const here = useRef<HTMLButtonElement>(null)
  useEffect(() => { here.current?.scrollIntoView({ block: 'nearest' }) }, [at])
  const known = all.find((page) => page.width), shape = known ? `${known.width} / ${known.height}` : '3 / 4'
  const sounds = useMemo(() => {
    const out = new Map<number, Sound>()
    for (const line of scriptOf(all).lines) {
      if (!out.has(line.page)) out.set(line.page, { all: 0, made: 0, others: new Set() })
      const sound = out.get(line.page)!
      sound.all++
      for (const [id, texts] of made) if (texts.has(line.text)) { if (id === voice?.id) sound.made++; else sound.others.add(id) }
    }
    return out
  }, [all, made, voice?.id])
  return (
    <div className="grid gap-1.5 p-2 max-md:grid-cols-3">
      {all.map((page) => (
        <div key={page.index} className="group/page relative">
          <Button
            ref={page.index === at ? here : undefined} variant={page.index === at ? 'secondary' : 'ghost'} onClick={() => { turnTo(page.index); onGo?.() }}
            aria-current={page.index === at ? 'page' : undefined} aria-label={`Page ${page.index + 1}`}
            className={`h-auto w-full scroll-my-2 flex-col gap-1.5 p-2 ${page.index === at ? 'ring-1 ring-voice' : ''}`}
          >
            <Thumb page={page} shape={shape} />
            <span className="flex w-full items-center justify-between font-mono text-xs tabular-nums">{page.index + 1}<PageBadges page={page} sound={sounds.get(page.index)} voice={voice?.name ?? ''} /></span>
          </Button>
          <RangeMenu scope="page" at={{ page: page.index, block: 0 }} name={`Page ${page.index + 1}`} className="absolute top-3 right-3 opacity-0 shadow-sm pointer-coarse:opacity-100 group-focus-within/page:opacity-100 group-hover/page:opacity-100 aria-expanded:opacity-100" />
        </div>
      ))}
    </div>
  )
}

function Contents({ onGo }: { onGo?: () => void }) {
  const at = view.use(), { spot, state } = player.use()
  pages.use()
  marks.use()
  const list = entries(), place = spot?.page === at ? spot : { page: at, block: Infinity }
  const now = list.findLast((entry) => entry.page < place.page || (entry.page === place.page && entry.block <= place.block))
  const here = useRef<HTMLButtonElement>(null)
  useEffect(() => { here.current?.scrollIntoView({ block: 'nearest' }) }, [now?.page, now?.block])
  if (!list.length) return <p className="p-4 text-sm text-muted-foreground">No headings found yet. They appear here as pages are read.</p>
  return (
    <div className="flex flex-col gap-0.5 p-2">
      {list.map((entry, i) => (
        <div key={i} className="group/page relative">
          <Button
            ref={entry === now ? here : undefined} variant={entry === now ? 'secondary' : 'ghost'} size="sm" aria-current={entry === now || undefined} title={entry.title}
            onClick={() => { if (state === 'idle' || state === 'paused') cue(entry.page, entry.block); else turnTo(entry.page); onGo?.() }}
            className={`w-full scroll-my-2 justify-start font-normal ${entry.level === 1 ? 'font-medium' : ''}`} style={{ paddingLeft: `${Math.min(entry.level, 4) * 0.6}rem` }}
          >
            <span className="min-w-0 flex-1 truncate text-left">{entry.title}</span>
            <span className="font-mono text-xs text-muted-foreground tabular-nums pointer-coarse:invisible group-focus-within/page:invisible group-hover/page:invisible">{entry.page + 1}</span>
          </Button>
          <RangeMenu scope={entry.level === 1 ? 'chapter' : 'section'} at={entry} name={entry.title} className="absolute inset-y-0 right-1.5 my-auto opacity-0 pointer-coarse:opacity-100 group-focus-within/page:opacity-100 group-hover/page:opacity-100 aria-expanded:opacity-100" />
        </div>
      ))}
    </div>
  )
}

/** `onGo` is for a phone, where this fills the screen and has to make way for the place that was chosen. */
export function Sidebar({ className, onGo }: { className: string; onGo?: () => void }) {
  return (
    <Tabs defaultValue="pages" asChild>
      <aside aria-label="Pages and contents" className={`flex shrink-0 flex-col gap-0 ${className}`}>
        <div className="flex h-11 shrink-0 items-center border-b px-2"><TabsList className="w-full"><TabsTrigger value="pages">Pages</TabsTrigger><TabsTrigger value="contents">Contents</TabsTrigger></TabsList></div>
        <TabsContent value="pages" className="min-h-0 flex-1"><ScrollArea className="h-full"><Pages onGo={onGo} /></ScrollArea></TabsContent>
        <TabsContent value="contents" className="min-h-0 flex-1"><ScrollArea className="h-full *:data-[slot=scroll-area-viewport]:*:block!"><Contents onGo={onGo} /></ScrollArea></TabsContent>
      </aside>
    </Tabs>
  )
}
