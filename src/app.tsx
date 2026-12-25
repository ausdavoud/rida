import { AudioLinesIcon, LayoutDashboardIcon, MoonIcon, PlugIcon, SunIcon } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useEffect, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { checkWorkers, explain, health, loadSettings, settings, workerUrls } from '@/lib/api'
import { loadLibrary } from '@/lib/documents'
import { loadVoices } from '@/lib/player'
import { loadProgress } from '@/lib/progress'
import { held } from '@/lib/store'
import { Connections } from '@/connections'
import { Dashboard } from '@/dashboard'
import { dropped, hovering, Home } from '@/home'
import { AddVoice } from '@/voices'
import { Workspace } from '@/workspace'
import { Writer } from '@/write'

const onHash = (listener: () => void) => { addEventListener('hashchange', listener); return () => removeEventListener('hashchange', listener) }
/** Counts the times someone went elsewhere. Rewriting the address of a text that was just begun does not count. */
let visits = 0
addEventListener('hashchange', () => { visits++ })
const useRoute = () => useSyncExternalStore(onHash, () => location.hash.slice(1) || '/')

/** An icon button always says what it does, to a mouse and to a screen reader. */
export function IconButton({ label, hint, children, ...props }: { label: string; hint?: ReactNode } & ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} {...props}>{children}</Button>
      </TooltipTrigger>
      <TooltipContent>{label}{hint}</TooltipContent>
    </Tooltip>
  )
}

function ConnectionStatus() {
  const now = settings.use(), answers = health.use()
  const urls = workerUrls(now)
  const states = urls.map((url) => answers[url]?.state ?? 'checking')
  const [dot, text] = !urls.length ? ['bg-muted-foreground', 'Connections']
    : states.includes('offline') ? ['bg-destructive', 'Worker offline']
    : states.includes('checking') ? ['bg-muted-foreground animate-pulse', 'Checking worker'] : ['bg-online', 'Worker online']
  return (
    <Button variant="ghost" size="sm" asChild>
      <a href="#/connections">
        {urls.length ? <span className={`size-1.5 rounded-full ${dot}`} /> : <PlugIcon />}
        {text}
      </a>
    </Button>
  )
}

export function Header({ children }: { children?: ReactNode }) {
  const { resolvedTheme, setTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
      <a href="#/" className="flex shrink-0 items-center gap-2 rounded-md font-semibold tracking-tight outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" aria-label="Rida, your library">
        <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground"><AudioLinesIcon className="size-4" /></span>
        <span className={children ? 'max-lg:hidden' : ''}>Rida</span>
      </a>
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      <Button variant="ghost" size={children ? 'icon-sm' : 'sm'} asChild><a href="#/dashboard" aria-label="Dashboard" title="Dashboard"><LayoutDashboardIcon />{!children && <span className="max-sm:hidden">Dashboard</span>}</a></Button>
      <div className={children ? 'max-xl:hidden' : ''}><ConnectionStatus /></div>
      <IconButton label={dark ? 'Light theme' : 'Dark theme'} onClick={() => setTheme(dark ? 'light' : 'dark')}>{dark ? <SunIcon /> : <MoonIcon />}</IconButton>
    </header>
  )
}

/** Files can be dropped anywhere in the window. They always end up in the drop box on the home page. */
function useFileDrop() {
  useEffect(() => {
    let depth = 0
    const stop = new AbortController()
    const on = (type: 'dragenter' | 'dragleave' | 'dragover' | 'drop', act: (event: DragEvent) => void) =>
      addEventListener(type, (event) => {
        if (!event.dataTransfer?.types.includes('Files')) return
        event.preventDefault() // otherwise the browser leaves the app to show the file
        act(event)
      }, stop)
    on('dragenter', () => { if (++depth === 1) hovering.set(true) })
    on('dragleave', () => { if (--depth <= 0) { depth = 0; hovering.set(false) } })
    on('dragover', () => {})
    on('drop', (event) => {
      depth = 0
      hovering.set(false)
      const [file] = event.dataTransfer!.files
      if (!file) return
      dropped.set({ file, x: event.clientX, y: event.clientY })
      location.hash = '#/'
    })
    return () => stop.abort()
  }, [])
}

function Notice({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <Empty className="min-h-svh">
      <EmptyHeader>
        <EmptyMedia variant="icon"><AudioLinesIcon /></EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>{children}</EmptyContent>
    </Empty>
  )
}

/** Shown in place of the app while an older version in another tab holds the library. */
function Blocked() {
  const [busy, setBusy] = useState(false)
  const take = async () => {
    setBusy(true)
    try {
      await navigator.serviceWorker.register('/sw.js')
      const { active } = await navigator.serviceWorker.ready
      active!.postMessage('take')
    } catch (error) {
      console.error(error)
      setBusy(false)
      toast.error('The other tab did not answer. Close it, and Rida opens here.')
    }
  }
  return (
    <Notice title="Rida is open in another tab" text="An older version there is holding your library. Continue here, and that tab steps aside without closing.">
      <Button onClick={take} disabled={busy}>{busy && <Spinner data-icon="inline-start" />}Use Rida here</Button>
    </Notice>
  )
}

/** What the other tab shows after it stepped aside. */
export function Moved() {
  return (
    <Notice title="Rida is open in another tab" text="You continued in a different tab, so this one stopped.">
      <Button onClick={() => location.assign(`/${location.hash}`)}>Use Rida here</Button>
    </Notice>
  )
}

export function App() {
  const route = useRoute()
  const [ready, setReady] = useState(false)
  const blocked = held.use()
  useFileDrop()
  useEffect(() => {
    Promise.all([loadSettings(), loadVoices(), loadLibrary().then(loadProgress)])
      .then(checkWorkers, (error) => { toast.error(explain(error), { duration: Infinity }) })
      .finally(() => setReady(true))
    addEventListener('focus', checkWorkers)
    return () => removeEventListener('focus', checkWorkers)
  }, [])
  if (!ready) return blocked && <Blocked />
  const [, place, id, page, voice] = route.split('/')
  return (
    <>
      {place === 'd' ? <Workspace key={route} id={id} page={page} voice={voice} />
        : place === 'write' ? <Writer key={visits} id={id} />
        : place === 'dashboard' ? <Dashboard tab={id === 'voices' ? 'voices' : 'files'} />
        : place === 'connections' ? <Connections /> : <Home />}
      <AddVoice />
    </>
  )
}
