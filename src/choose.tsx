import { AudioLinesIcon, ScanTextIcon } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { doc, marks, pages, view } from '@/lib/documents'
import { finished, startPicked } from '@/lib/jobs'
import { isRead, pagesNamed, pagesRange, piecesOf } from '@/lib/outline'
import { cue, player, voiceOf, voices } from '@/lib/player'
import { entries, voiced } from '@/lib/progress'
import { signal } from '@/lib/store'

/** Whether the list of pages to pick from is open. */
export const choosing = signal(false)

type Kind = 'read' | 'voice'
const GRID = 'grid grid-cols-[minmax(0,1fr)_3rem_3rem] items-center gap-x-2 *:data-[slot=checkbox]:justify-self-center'
const change = (from: Set<number>, some: number[], on: boolean) => { const next = new Set(from); for (const i of some) if (on) next.add(i); else next.delete(i); return next }

function Choices() {
  const now = doc.use()!, all = pages.use(), list = voices.use(), known = marks.use().length > 1 || all.every(isRead)
  voiced.use()
  const [picked, setPicked] = useState<Record<Kind, Set<number>>>({ read: new Set(), voice: new Set() })
  const [who, setWho] = useState(voiceOf(now.voice)!.id), [typed, setTyped] = useState(''), [wrong, setWrong] = useState(false)
  const kinds: Kind[] = now.kind === 'text' ? ['voice'] : ['read', 'voice'], done = finished(who)
  const pieces = piecesOf(all.length, known ? entries() : [])
  const todo = (kind: Kind) => [...picked[kind]].filter((i) => !done[kind].has(i)).length
  const reading = todo('read'), voicing = todo('voice')

  /** A voice needs the text, so ticking Voice ticks Text, and clearing Text clears Voice. */
  const pick = (kind: Kind, some: number[], on: boolean) => setPicked(({ read, voice }) => ({
    read: on || kind === 'read' ? change(read, some, on) : read,
    voice: !on || kind === 'voice' ? change(voice, some, on) : voice,
  }))
  const boxes = (name: string, some: number[]) => kinds.map((kind) => {
    const ticked = some.filter((i) => picked[kind].has(i) || done[kind].has(i)).length, ready = some.every((i) => done[kind].has(i))
    return (
      <Checkbox
        key={kind} aria-label={`${kind === 'read' ? 'Text' : 'Voice'}, ${name}`} title={ready ? (kind === 'read' ? 'Read already' : 'Nothing left to record') : undefined} disabled={ready}
        checked={ticked === some.length || (ticked > 0 && 'indeterminate')} onCheckedChange={(on) => pick(kind, some, on === true)} className={kind === 'voice' ? 'col-start-3' : ''}
      />
    )
  })
  function type(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const some = pagesNamed(typed, all.length), by = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement
    setWrong(!some)
    if (!some) return
    pick(by.value as Kind, some, true)
    setTyped('')
  }
  function begin() {
    startPicked(picked.read, picked.voice, who)
    choosing.set(false)
    const first = Math.min(...picked.read, ...picked.voice), { state } = player.get()
    if (!picked.read.has(view.get()) && (state === 'idle' || state === 'paused')) cue(first)
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Choose pages</DialogTitle>
        <DialogDescription>{all.length} pages. Tick what you want now; you can add more at any time. {kinds.length > 1 && 'Voice includes the text.'}</DialogDescription>
      </DialogHeader>
      <form onSubmit={type}>
        <Field data-invalid={wrong || undefined}>
          <FieldLabel htmlFor="page-numbers" >Pages by number</FieldLabel>
          <InputGroup>
            <InputGroupInput id="page-numbers" value={typed} onChange={(event) => { setTyped(event.target.value); setWrong(false) }} aria-invalid={wrong} autoComplete="off" placeholder="e.g. 1-20, 35" />
            <InputGroupAddon align="inline-end">
              {kinds.map((kind) => <InputGroupButton key={kind} type="submit" value={kind} variant="secondary" disabled={!typed.trim()}>{kind === 'read' ? 'Tick text' : 'Tick voice'}</InputGroupButton>)}
            </InputGroupAddon>
          </InputGroup>
          {wrong && <FieldError>Use page numbers from 1 to {all.length}, such as 1-20, 35.</FieldError>}
        </Field>
      </form>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className={`${GRID} border-b pr-3 pb-2`}>
          <span />
          {kinds.map((kind) => <span key={kind} aria-hidden="true" className={`flex flex-col items-center gap-0.5 text-xs text-muted-foreground ${kind === 'voice' ? 'col-start-3' : ''}`}>{kind === 'read' ? <><ScanTextIcon className="size-4" />Text</> : <><AudioLinesIcon className="size-4" />Voice</>}</span>)}
          <span className="mt-2 font-medium">All pages</span>
          <span className="contents *:mt-2 *:justify-self-center">{boxes('all pages', all.map((page) => page.index))}</span>
        </div>
        <Accordion type="multiple" className="min-h-0 flex-1 overflow-y-auto pr-3">
          {pieces.map(({ title, pages: some }) => {
            const range = pagesRange(some).title, name = title || range
            return (
              <AccordionItem key={some[0]} value={String(some[0])}>
                <div className={GRID}>
                  <AccordionTrigger className="min-w-0 items-center gap-2">
                    <span className="truncate">{name}</span>
                    {title && <span className="shrink-0 font-mono text-xs font-normal text-muted-foreground tabular-nums">{range.replace(/^\w+ /, '')}</span>}
                  </AccordionTrigger>
                  {boxes(name, some)}
                </div>
                <AccordionContent className="flex flex-col">
                  {some.map((i) => <div key={i} className={`${GRID} py-1.5`}><span className="pl-4 text-muted-foreground">Page {i + 1}</span>{boxes(`page ${i + 1}`, [i])}</div>)}
                </AccordionContent>
              </AccordionItem>
            )
          })}
        </Accordion>
      </div>
      <DialogFooter className="sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {voicing > 0 && (
            <Select value={who} onValueChange={setWho}>
              <SelectTrigger size="sm" className="max-w-36" aria-label="Voice"><SelectValue /></SelectTrigger>
              <SelectContent>{list.map((v) => <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>)}</SelectContent>
            </Select>
          )}
          <span role="status" className="text-xs text-muted-foreground tabular-nums">{!reading && !voicing ? 'Nothing ticked yet' : [reading && `${reading} to read`, voicing && `${voicing} to voice`].filter(Boolean).join(', ')}</span>
        </div>
        <DialogClose asChild><Button variant="outline">Not now</Button></DialogClose>
        <Button disabled={!reading && !voicing} onClick={begin}>Start</Button>
      </DialogFooter>
    </>
  )
}

export function ChoosePages() {
  return (
    <Dialog open={choosing.use()} onOpenChange={choosing.set}>
      <DialogContent className="flex h-160 max-h-[calc(100dvh-2rem)] flex-col sm:max-w-lg"><Choices /></DialogContent>
    </Dialog>
  )
}
