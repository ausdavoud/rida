import { CheckIcon, ChevronsUpDownIcon, PauseIcon, PlayIcon, PlusIcon, SkipBackIcon, SkipForwardIcon, Trash2Icon, Volume2Icon, WholeWordIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { IconButton } from '@/app'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Kbd } from '@/components/ui/kbd'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Slider } from '@/components/ui/slider'
import { Spinner } from '@/components/ui/spinner'
import { RemoveVoice } from '@/dashboard'
import { Toggle } from '@/components/ui/toggle'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { doc, pages } from '@/lib/documents'
import { percent, scriptOf } from '@/lib/outline'
import { adding, byWord, chooseVoice, hear, hush, passed, player, PRESETS, secondsFor, seek, setByWord, setSpeed, speed, SPEEDS, step, toggle, voiceOf, voices, type Voice } from '@/lib/player'
import { progress } from '@/lib/progress'

const clock = (seconds: number) => {
  const whole = Math.round(seconds), [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60]
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s).padStart(2, '0')}`
}

function VoicePicker() {
  const all = voices.use(), now = doc.use(), current = voiceOf(now?.voice, all), stats = progress.use()[now?.id ?? '']?.stats
  const [open, setOpen] = useState(false), [removing, setRemoving] = useState<Voice | null>(null)
  if (!current) return <span /> // the voices could not be loaded, which the app has already said
  return (
    <>
      <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) hush() }}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="lg" className="justify-start" aria-label={`Voice: ${current.name}. Change it`}>
            <Avatar size="sm"><AvatarFallback>{current.name[0]}</AvatarFallback></Avatar>
            <span className="max-w-32 truncate max-sm:hidden">{current.name}</span>
            <ChevronsUpDownIcon className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 gap-1 p-1.5">
          <ScrollArea className="max-h-80">
            <ItemGroup className="gap-0.5">
              {all.map((voice) => (
                <Item key={voice.id} size="xs" role="listitem" className="flex-nowrap hover:bg-muted">
                  <Button variant="ghost" aria-pressed={voice === current} className="h-auto min-w-0 flex-1 justify-start gap-2.5 p-0 text-left hover:bg-transparent dark:hover:bg-transparent" onClick={() => chooseVoice(voice.id)}>
                    <ItemMedia><Avatar size="sm"><AvatarFallback>{voice.name[0]}</AvatarFallback></Avatar></ItemMedia>
                    <ItemContent className="min-w-0">
                      <ItemTitle>{voice.name}{voice === current && <CheckIcon className="size-3.5" />}</ItemTitle>
                      <ItemDescription>{stats?.voices[voice.id] ? `${percent(stats.voices[voice.id].made, stats.whole)}% of this document is voiced` : PRESETS[voice.id] ?? 'Your recording'}</ItemDescription>
                    </ItemContent>
                  </Button>
                  <ItemActions className="gap-0">
                    <IconButton size="icon-sm" label={`Hear ${voice.name}`} onClick={() => hear(voice)}><Volume2Icon /></IconButton>
                    {!(voice.id in PRESETS) && (
                      <IconButton size="icon-sm" label={`Remove ${voice.name}`} onClick={() => { setOpen(false); setRemoving(voice) }}><Trash2Icon /></IconButton>
                    )}
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          </ScrollArea>
          <Separator />
          <Button variant="ghost" className="justify-start" onClick={() => { setOpen(false); adding.set(true) }}><PlusIcon data-icon="inline-start" />Add a voice</Button>
        </PopoverContent>
      </Popover>
      <RemoveVoice voice={removing} onClose={() => setRemoving(null)} />
    </>
  )
}

function Timeline() {
  const { lines, total } = scriptOf(pages.use()), now = passed.use()
  speed.use() // the times below depend on it
  const [dragged, setDragged] = useState<number | null>(null)
  // Pages still to be read count too, at the length of an average page.
  const all = pages.use(), read = all.filter((p) => p.state === 'done').length, unread = all.filter((p) => p.state === 'waiting' || p.state === 'reading').length
  const whole = total + (read ? total / read * unread : 0), at = dragged ?? now
  return (
    <div className="flex w-full items-center gap-3 font-mono text-xs text-muted-foreground tabular-nums">
      <span className="w-12 text-right">{clock(secondsFor(at))}</span>
      <Slider
        aria-label="Position in the document" max={Math.max(1, whole)} step={1} value={[at]} disabled={!lines.length}
        onValueChange={([value]) => setDragged(Math.min(value, total))}
        onValueCommit={([value]) => { setDragged(null); seek(Math.min(value, total - 1)) }}
      />
      <span className="w-14" title="Time left, estimated">-{clock(secondsFor(Math.max(0, whole - at)))}</span>
    </div>
  )
}

export function PlayerBar() {
  const { state, note } = player.use(), now = speed.use(), words = byWord.use()
  const going = state === 'playing' || state === 'loading'

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || (event.target as Element).closest('input, textarea, select, button, a, [role="slider"], [role="dialog"], [role="menu"]')) return
      const act = { ' ': toggle, ArrowLeft: () => step(-1), ArrowRight: () => step(1) }[event.key]
      if (!act) return
      event.preventDefault()
      act()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  return (
    <footer className="shrink-0 border-t bg-background px-4 py-2.5" aria-label="Player">
      <div className="mx-auto grid max-w-6xl grid-cols-[1fr_auto_1fr] items-center gap-x-4 gap-y-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <VoicePicker />
          <span role="status" className="truncate text-xs text-muted-foreground max-md:hidden">{note}</span>
        </div>
        <div className="flex items-center gap-1">
          <IconButton label="Previous passage" hint={<Kbd>←</Kbd>} onClick={() => step(-1)}><SkipBackIcon /></IconButton>
          <Button size="icon-lg" className="rounded-full" aria-label={going ? 'Pause' : 'Play'} onClick={toggle}>
            {state === 'loading' ? <Spinner aria-label="Preparing" /> : going ? <PauseIcon className="fill-current" /> : <PlayIcon className="fill-current" />}
          </Button>
          <IconButton label="Next passage" hint={<Kbd>→</Kbd>} onClick={() => step(1)}><SkipForwardIcon /></IconButton>
        </div>
        <div className="flex justify-end gap-1">
          <Tooltip>
            <TooltipTrigger asChild><span><Toggle pressed={words} onPressedChange={setByWord} aria-label="Highlight word by word" className={words ? 'text-voice' : ''}><WholeWordIcon /></Toggle></span></TooltipTrigger>
            <TooltipContent>{words ? 'Highlighting each word' : 'Highlight word by word'}</TooltipContent>
          </Tooltip>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" className="font-mono tabular-nums" aria-label={`Speed: ${now} times. Change it`}>{now}×</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-24">
              <DropdownMenuRadioGroup value={String(now)} onValueChange={(value) => setSpeed(Number(value))}>
                {SPEEDS.map((value) => <DropdownMenuRadioItem key={value} value={String(value)} className="font-mono">{value}×</DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="col-span-3 mx-auto w-full max-w-3xl"><Timeline /></div>
      </div>
    </footer>
  )
}
