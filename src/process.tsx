import { AudioLinesIcon, CheckIcon, DownloadIcon, HeadphonesIcon, ListChecksIcon, PauseIcon, PlayIcon, ScanTextIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { IconButton } from '@/app'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from '@/components/ui/dropdown-menu'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { explain } from '@/lib/api'
import { BIG, doc, editBlock, pages, putPage, readAgain, readPage, view } from '@/lib/documents'
import { amount, drop, range, resume, start, stop, toRead, type Job } from '@/lib/jobs'
import { isRead, percent, type Place, type Scope, type Stats } from '@/lib/outline'
import { play, player, voiceOf, voices } from '@/lib/player'
import { jobs, progress } from '@/lib/progress'
import { isHeading } from '@/lib/text'
import { choosing } from '@/choose'

const minutes = (characters: number) => { // at the pace of a calm voice, about 15 characters a second
  const all = Math.round(characters / 15 / 60)
  return all >= 60 ? `${Math.floor(all / 60)} h ${all % 60} min` : characters && !all ? 'under 1 min' : `${all} min`
}
/** What is done and what is left, for each of the three things that can happen to a document. */
const metersOf = ({ pages, read, failed, whole, heard, voiced }: Stats) => [
  { name: 'Text (OCR)', Icon: ScanTextIcon, tone: 'text-foreground', done: percent(read, pages), detail: `${read} of ${pages} pages read`, left: pages - read ? `${pages - read} left${failed ? `, ${failed} failed` : ''}` : 'Complete' },
  { name: 'Audio', Icon: AudioLinesIcon, tone: 'text-voice', done: percent(voiced, whole), detail: `${minutes(voiced)} voiced`, left: percent(voiced, whole) === 100 ? 'Complete' : `${minutes(whole - voiced)} left` },
  { name: 'Listened', Icon: HeadphonesIcon, tone: 'text-online', done: percent(heard, whole), detail: `${minutes(heard)} heard`, left: percent(heard, whole) === 100 ? 'Finished' : `${minutes(whole - heard)} left` },
]

/** Three small rings: text, audio, listened. shadcn/ui has no ring, so this one is drawn by hand. */
export function Rings({ stats, small }: { stats?: Stats; small?: boolean }) {
  if (!stats) return null
  const meters = metersOf(stats), size = small ? 'size-5' : 'size-7'
  return (
    <span role="img" aria-label={meters.map((m) => `${m.name} ${m.done}%`).join(', ')} className="flex items-center gap-1.5">
      {meters.map(({ name, Icon, tone, done }) => (
        <span key={name} className={`relative flex items-center justify-center ${size} ${tone}`}>
          <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90" fill="none" strokeWidth="3.5">
            <circle cx="18" cy="18" r="15.5" className="stroke-foreground/15" />
            {done > 0 && <circle cx="18" cy="18" r="15.5" stroke="currentColor" strokeLinecap="round" pathLength="100" strokeDasharray={`${done} 100`} />}
          </svg>
          <Icon className={`${small ? 'size-2.5' : 'size-3.5'} ${done ? '' : 'text-muted-foreground'}`} />
        </span>
      ))}
    </span>
  )
}
function Meters({ stats }: { stats: Stats }) {
  return (
    <dl className="flex flex-col gap-3">
      {metersOf(stats).map(({ name, Icon, tone, done, detail, left }) => (
        <div key={name} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-sm">
          <dt className="flex items-center gap-2 font-medium"><Icon className={`size-4 ${tone}`} />{name}</dt>
          <dd className="text-right font-mono tabular-nums">{done}%</dd>
          <Progress value={done} aria-label={name} className={`col-span-2 ${tone} *:data-[slot=progress-indicator]:bg-current`} />
          <dd className="text-xs text-muted-foreground">{detail}</dd>
          <dd className="text-right text-xs text-muted-foreground">{left}</dd>
        </div>
      ))}
    </dl>
  )
}
export function RingsHint({ stats }: { stats?: Stats }) {
  if (!stats) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild><span className="cursor-default"><Rings stats={stats} /></span></TooltipTrigger>
      <TooltipContent className="flex flex-col items-start gap-1">
        {metersOf(stats).map(({ name, done, detail, left }) => <span key={name}>{name} {done}%: {detail}, {left.toLowerCase()}</span>)}
      </TooltipContent>
    </Tooltip>
  )
}

// ---------------------------------------------------------------- the same actions for a paragraph, a page, a section, a chapter or everything
const pageCount = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`
async function readPageAgain(index: number) {
  const before = pages.get()[index]
  await readPage(index)
  if (pages.get()[index]?.state === 'done') toast.success(`Page ${index + 1} was read again.`, { action: { label: 'Undo', onClick: () => putPage(before) } })
}
async function readParagraphAgain({ page, block }: Place) {
  const { text } = pages.get()[page].blocks[block], id = toast.loading('Reading this paragraph again')
  try {
    const next = await readAgain(page, block)
    if (!next) toast.error('The page reader found no words there, so nothing was changed.', { id })
    else if (next === text) toast.success('Read again. The text was already the same.', { id })
    else {
      await editBlock(page, block, { text: next })
      toast.success('This paragraph was read again.', { id, action: { label: 'Undo', onClick: () => editBlock(page, block, { text }) } })
    }
  } catch (error) {
    toast.error(explain(error), { id })
  }
}

/** Menu items for one stretch of the document. */
export function RangeItems({ scope, at }: { scope: Scope; at: Place }) {
  const all = pages.use(), now = doc.use()!, list = voices.use(), current = voiceOf(now.voice, list)
  const unread = toRead(range(scope, at)).length, page = all[at.page]
  const text = now.kind === 'text'
  return (
    <>
      <DropdownMenuItem onSelect={() => play({ ...range(scope, at).from, part: 0 })}><PlayIcon />Listen from here</DropdownMenuItem>
      {!text && (scope === 'paragraph' ? page.blocks[at.block]?.bbox && <DropdownMenuItem onSelect={() => readParagraphAgain(at)}><ScanTextIcon />Read again (OCR)</DropdownMenuItem>
        : scope === 'page' ? <DropdownMenuItem onSelect={() => (isRead(page) ? readPageAgain(at.page) : start('read', scope, at))}><ScanTextIcon />{isRead(page) ? 'Read again (OCR)' : 'Read this page (OCR)'}</DropdownMenuItem>
        : <DropdownMenuItem disabled={!unread} onSelect={() => start('read', scope, at)}><ScanTextIcon />{unread ? `Read ${pageCount(unread)} (OCR)` : 'All pages are read'}</DropdownMenuItem>)}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger><AudioLinesIcon />Make audio</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="min-w-48">
          {list.map((voice) => {
            const { left, all: every } = amount({ kind: 'voice', scope, at, voice: voice.id }), ready = every > 0 && !left && !unread
            return (
              <DropdownMenuItem key={voice.id} disabled={ready} onSelect={() => start('voice', scope, at, voice.id)}>
                <Avatar size="sm"><AvatarFallback>{voice.name[0]}</AvatarFallback></Avatar>
                <span className="flex-1 truncate">{voice.name}</span>
                <span className="font-mono text-xs text-muted-foreground">{ready ? <CheckIcon /> : every && left < every ? `${percent(every - left, every)}%` : ''}</span>
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {current && <DropdownMenuItem onSelect={() => start('voice', scope, at, current.id, true)}><DownloadIcon />Download audio ({current.name})</DropdownMenuItem>}
    </>
  )
}

// ---------------------------------------------------------------- the panel in the header
/** The place the scopes below are measured from: the sentence being read if it is on screen, or else the page's first heading. A title right above a chapter's own heading gives way to that. */
export const herePlace = (): Place => {
  const page = view.get(), { spot } = player.get()
  const { blocks } = pages.get()[page], heads = (i: number) => !!blocks[i] && isHeading(blocks[i].label)
  let block = spot?.page === page ? spot.block : Math.max(0, blocks.findIndex((_, i) => heads(i)))
  while (heads(block) && heads(block + 1)) block++
  return { page, block }
}

function JobRow({ job }: { job: Job }) {
  const { all, done, title } = amount(job), reading = job.kind === 'read'
  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1">
      <span className="flex min-w-0 items-center gap-2 text-sm">
        {job.stopped ? (reading ? <ScanTextIcon className="size-4 text-muted-foreground" /> : <AudioLinesIcon className="size-4 text-muted-foreground" />) : <Spinner className="size-4" />}
        <span className="truncate">{title}</span>
        {!reading && <span className="shrink-0 text-muted-foreground">{voiceOf(job.voice)?.name}{job.save ? ', to save' : ''}</span>}
      </span>
      <span className="flex">
        {job.stopped
          ? <Button size="xs" variant="outline" onClick={() => resume(job.id)}><PlayIcon data-icon="inline-start" />Resume</Button>
          : <Button size="xs" variant="outline" onClick={() => stop(job.id)}><PauseIcon data-icon="inline-start" />Stop</Button>}
        {!(reading && job.scope === 'whole' && pages.get().length <= BIG) && <IconButton size="icon-xs" label="Take off the list" onClick={() => drop(job.id)}><XIcon /></IconButton>}
      </span>
      <Progress value={percent(done, all)} aria-label={title} className="col-span-2 h-1" />
      <span className="col-span-2 font-mono text-xs text-muted-foreground tabular-nums">
        {done} of {all} {reading ? 'pages' : 'passages'}, {all - done} left{job.stopped ? ', stopped' : ''}
      </span>
    </li>
  )
}

function StartForm() {
  const all = pages.use(), now = doc.use()!, list = voices.use()
  view.use()
  const [kind, setKind] = useState<Job['kind']>(now.kind === 'text' ? 'voice' : 'read'), [scope, setScope] = useState<Scope>('page'), [voice, setVoice] = useState(voiceOf(now.voice)?.id)
  const at = herePlace(), unread = toRead(range(scope, at)).length
  const { left, all: every } = amount({ kind, scope, at, voice })
  const ready = kind === 'read' ? !left : !unread && !left
  return (
    <div className="flex flex-col gap-3">
      <Tabs value={kind} onValueChange={(next) => setKind(next as Job['kind'])}>
        <TabsList className="w-full">
          <TabsTrigger value="read" disabled={now.kind === 'text'}><ScanTextIcon />Read text (OCR)</TabsTrigger>
          <TabsTrigger value="voice"><AudioLinesIcon />Make audio</TabsTrigger>
        </TabsList>
      </Tabs>
      <FieldGroup className="gap-3">
        <RadioGroup value={scope} onValueChange={(next) => setScope(next as Scope)} aria-label="How much" className="gap-1.5">
          {(['page', 'section', 'chapter', 'whole'] as const).map((one) => {
            const { left, all: every, title } = amount({ kind, scope: one, at, voice }), more = kind === 'voice' && toRead(range(one, at)).length
            return (
              <Field key={one} orientation="horizontal" className="gap-2">
                <RadioGroupItem value={one} id={`scope-${one}`} />
                <FieldLabel htmlFor={`scope-${one}`} className="min-w-0 flex-1 font-normal">
                  <span className="shrink-0">{{ page: 'This page', section: 'This section', chapter: 'This chapter', whole: 'Everything' }[one]}</span>
                  {(one === 'section' || one === 'chapter') && <span className="truncate text-muted-foreground">{title}</span>}
                </FieldLabel>
                <span className="font-mono text-xs whitespace-nowrap text-muted-foreground tabular-nums">{!left && !more ? (every ? 'Done' : 'Empty') : kind === 'read' ? pageCount(left) : more && !left ? 'Not read yet' : `${left} of ${every}${more ? '+' : ''} left`}</span>
              </Field>
            )
          })}
        </RadioGroup>
        {kind === 'voice' && (
          <Select value={voice} onValueChange={setVoice}>
            <SelectTrigger className="w-full" aria-label="Voice"><SelectValue /></SelectTrigger>
            <SelectContent>{list.map((v) => <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
      </FieldGroup>
      <div className="flex gap-2">
        <Button className="flex-1" disabled={ready} onClick={() => start(kind, scope, at, kind === 'voice' ? voice : undefined)}>
          {ready ? (kind === 'read' ? 'Nothing left to read' : every ? 'Audio is ready' : 'Nothing to read aloud') : kind === 'read' ? `Read ${pageCount(left)}` : 'Make audio'}
        </Button>
        {kind === 'voice' && <Button variant="outline" disabled={!every && !unread} onClick={() => start('voice', scope, at, voice, true)}><DownloadIcon data-icon="inline-start" />Download</Button>}
      </div>
      {all.length > 1 && <Button variant="outline" onClick={() => choosing.set(true)}><ListChecksIcon data-icon="inline-start" />Choose pages</Button>}
      <p className="text-xs text-muted-foreground">A single paragraph has its own ⋯ menu in the text.</p>
    </div>
  )
}

export function ProcessButton() {
  const now = doc.use()!, stats = progress.use()[now.id]?.stats, list = jobs.use()
  pages.use()
  const active = list.find((job) => !job.stopped)
  if (!stats) return null
  const { done, all } = active ? amount(active) : { done: 0, all: 0 }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" aria-label="Progress and processing">
          <Rings stats={stats} small />
          {active ? <span className="font-mono text-xs tabular-nums max-sm:hidden">{active.kind === 'read' ? 'Reading' : 'Voicing'} {done}/{all}</span>
            : <span className="max-xl:hidden">{list.length ? 'Stopped' : 'Process'}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[calc(100dvh-5rem)] w-96 max-w-[calc(100vw-1rem)] gap-4 overflow-y-auto">
        <Meters stats={stats} />
        {list.length > 0 && <><Separator /><ul aria-label="Jobs" className="flex flex-col gap-3">{list.map((job) => <JobRow key={job.id} job={job} />)}</ul></>}
        <Separator />
        <StartForm />
      </PopoverContent>
    </Popover>
  )
}
