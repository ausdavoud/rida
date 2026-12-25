import { FileTextIcon, FileTypeIcon, ImageIcon, MoreHorizontalIcon, PlusIcon, Trash2Icon, Volume2Icon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Header, IconButton } from '@/app'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { explain } from '@/lib/api'
import { forget, library, title, type Doc } from '@/lib/documents'
import { percent } from '@/lib/outline'
import { adding, cloning, hear, PRESETS, removeVoice, voices, type Voice } from '@/lib/player'
import { progress } from '@/lib/progress'
import { RingsHint } from '@/process'
import { LearningBar } from '@/voices'

const ICONS = { pdf: FileTypeIcon, image: ImageIcon, text: FileTextIcon }
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Asks before something is deleted for good. */
function Removal<T>({ what, name, children, remove, onClose }: { what: T | null; name: (it: T) => string; children: string; remove: (it: T) => Promise<unknown>; onClose: () => void }) {
  const last = useRef<T>(null) // keeps the name on screen while the window fades out
  if (what) last.current = what
  return (
    <AlertDialog open={!!what} onOpenChange={onClose}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove “{last.current && name(last.current)}”?</AlertDialogTitle>
          <AlertDialogDescription>{children}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => remove(what!).catch((error) => toast.error(explain(error)))}>Remove</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
export const RemoveVoice = ({ voice, onClose }: { voice: Voice | null; onClose: () => void }) => (
  <Removal what={voice} name={(v) => v.name} remove={(v) => removeVoice(v.id)} onClose={onClose}>The voice and everything it has recorded, in every document, are deleted from this browser. This cannot be undone. Files you downloaded stay.</Removal>
)

/** What one voice has recorded of one document. Each part opens the document right there, in that voice. */
function Recorded({ file, voice }: { file: Doc; voice: string }) {
  const stats = progress.use()[file.id]?.stats, [all, setAll] = useState(false)
  const made = stats?.voices[voice]
  if (!made) return null
  const parts = made.parts.filter((part) => part.title), shown = all ? parts : parts.slice(0, 12)
  return (
    <span className="flex flex-wrap gap-1.5">
      {!parts.length && <Badge variant="secondary" asChild><a href={`#/d/${file.id}/0/${voice}`} className="no-underline!">Open in this voice</a></Badge>}
      {shown.map((part, i) => (
        <Badge key={i} variant="secondary" asChild>
          <a href={`#/d/${file.id}/${part.page}/${voice}`} className="max-w-64 no-underline!" title={part.title}>
            <span className="truncate">{part.title}</span>
            {part.made < part.of && <span className="font-mono text-muted-foreground">{percent(part.made, part.of)}%</span>}
          </a>
        </Badge>
      ))}
      {parts.length > shown.length && <Button variant="ghost" size="xs" onClick={() => setAll(true)}>{parts.length - shown.length} more</Button>}
    </span>
  )
}

const row = 'rounded-lg border px-4 not-last:border-b'
export function Files() {
  const files = library.use() ?? [], every = progress.use(), list = voices.use(), [removing, setRemoving] = useState<Doc | null>(null)
  return (
    <>
      <Accordion type="multiple" className="gap-2">
        {files.map((file) => {
          const Icon = ICONS[file.kind], stats = every[file.id]?.stats, made = list.filter((voice) => stats?.voices[voice.id])
          return (
            <AccordionItem key={file.id} value={file.id} className={row}>
              <div className="flex items-center gap-x-3 py-1.5">
                <a href={`#/d/${file.id}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-md py-1 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium">{title(file.name)}</span>
                    <span className="text-xs text-muted-foreground">{count(file.total, 'page')} · added {new Date(file.added).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
                  </span>
                </a>
                <RingsHint stats={stats} />
                <AccordionTrigger className="w-24 flex-none items-center text-xs font-normal max-sm:w-6 max-sm:[&>span]:sr-only"><span>{count(made.length, 'voice')}</span></AccordionTrigger>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`More for ${title(file.name)}`}><MoreHorizontalIcon /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end"><DropdownMenuItem variant="destructive" onSelect={() => setRemoving(file)}><Trash2Icon />Remove</DropdownMenuItem></DropdownMenuContent>
                </DropdownMenu>
              </div>
              <AccordionContent className="flex flex-col gap-3 pl-7">
                {!made.length && <span className="text-muted-foreground">No audio yet. Press play in the document, or choose Make audio there.</span>}
                {made.map((voice) => (
                  <span key={voice.id} className="flex flex-col gap-1.5">
                    <span className="flex items-center gap-2"><Avatar size="sm"><AvatarFallback>{voice.name[0]}</AvatarFallback></Avatar>{voice.name}<span className="font-mono text-xs text-muted-foreground">{percent(stats!.voices[voice.id].made, stats!.whole)}% of the document</span></span>
                    <Recorded file={file} voice={voice.id} />
                  </span>
                ))}
              </AccordionContent>
            </AccordionItem>
          )
        })}
      </Accordion>
      <Removal what={removing} name={(file) => title(file.name)} remove={(file) => forget(file.id)} onClose={() => setRemoving(null)}>Its text, your edits and its recordings are deleted from this browser. This cannot be undone. Your original file is not touched.</Removal>
    </>
  )
}

function Voices() {
  const files = library.use() ?? [], every = progress.use(), list = voices.use(), learning = cloning.use(), [removing, setRemoving] = useState<Voice | null>(null)
  return (
    <>
      <Accordion type="multiple" className="gap-2">
        {list.map((voice) => {
          const made = files.filter((file) => every[file.id]?.stats.voices[voice.id])
          return (
            <AccordionItem key={voice.id} value={voice.id} className={row}>
              <div className="flex items-center gap-x-3 py-1.5">
                <Avatar><AvatarFallback>{voice.name[0]}</AvatarFallback></Avatar>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{voice.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{PRESETS[voice.id] ?? `Your recording${voice.language ? `, ${voice.language}` : ''}`}</span>
                </span>
                <IconButton size="icon-sm" label={`Hear ${voice.name}`} onClick={() => hear(voice)}><Volume2Icon /></IconButton>
                {!(voice.id in PRESETS) && <IconButton size="icon-sm" label={`Remove ${voice.name}`} onClick={() => setRemoving(voice)}><Trash2Icon /></IconButton>}
                <AccordionTrigger className="w-24 flex-none items-center text-xs font-normal"><span>{count(made.length, 'file')}</span></AccordionTrigger>
              </div>
              {learning?.state === 'learning' && learning.voice.id === voice.id && <div className="pb-3"><LearningBar now={learning} /></div>}
              <AccordionContent className="flex flex-col gap-3 pl-11">
                {!made.length && <span className="text-muted-foreground">This voice has not recorded anything yet.</span>}
                {made.map((file) => {
                  const stats = every[file.id].stats
                  return (
                    <span key={file.id} className="flex flex-col gap-1.5">
                      <span className="flex items-center gap-2"><a href={`#/d/${file.id}/0/${voice.id}`} className="truncate font-medium">{title(file.name)}</a><span className="shrink-0 font-mono text-xs text-muted-foreground">{percent(stats.voices[voice.id].made, stats.whole)}% of the document</span></span>
                      <Recorded file={file} voice={voice.id} />
                    </span>
                  )
                })}
              </AccordionContent>
            </AccordionItem>
          )
        })}
      </Accordion>
      <RemoveVoice voice={removing} onClose={() => setRemoving(null)} />
    </>
  )
}

export function Dashboard({ tab }: { tab: string }) {
  const files = library.use() ?? [], list = voices.use()
  return (
    <div className="flex min-h-dvh flex-col">
      <Header />
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-10 sm:py-14">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-muted-foreground">Every file and every voice, and which goes with which.</p>
        </div>
        <Tabs value={tab} onValueChange={(next) => { location.replace(next === 'voices' ? '#/dashboard/voices' : '#/dashboard') }} className="gap-4">
          <div className="flex items-center justify-between gap-3">
            <TabsList>
              <TabsTrigger value="files">Files <Badge variant="secondary" className="font-mono">{files.length}</Badge></TabsTrigger>
              <TabsTrigger value="voices">Voices <Badge variant="secondary" className="font-mono">{list.length}</Badge></TabsTrigger>
            </TabsList>
            {tab === 'voices' ? <Button size="sm" onClick={() => adding.set(true)}><PlusIcon data-icon="inline-start" />Add a voice</Button>
              : <Button size="sm" asChild><a href="#/"><PlusIcon data-icon="inline-start" />Add a file</a></Button>}
          </div>
          <TabsContent value="files">
            {files.length ? <Files /> : (
              <Empty className="border border-dashed">
                <EmptyHeader><EmptyTitle>No files yet</EmptyTitle><EmptyDescription>Drop a PDF, a scan or a text file on the home page.</EmptyDescription></EmptyHeader>
                <EmptyContent><Button asChild><a href="#/">Add a file</a></Button></EmptyContent>
              </Empty>
            )}
          </TabsContent>
          <TabsContent value="voices"><Voices /></TabsContent>
        </Tabs>
      </main>
    </div>
  )
}
