import { PenLineIcon, TriangleAlertIcon, UploadIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Header } from '@/app'
import { Files } from '@/dashboard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Progress } from '@/components/ui/progress'
import { explain, settings, Told } from '@/lib/api'
import { ACCEPT, add, BIG, doc, forget, library, pages, readPage, working, type Doc } from '@/lib/documents'
import { createScene } from '@/lib/postman'
import { signal } from '@/lib/store'

export const dropped = signal<{ file: File; x: number; y: number } | null>(null)
export const hovering = signal(false)

type Trip = { name: string; state: 'packing' | 'reading' | 'ready' | 'crashed'; progress: number; why?: string }
const STAGES = { packing: 'Opening the file', reading: 'Reading the first page', ready: 'Ready', crashed: '' }

function DropBox() {
  const canvas = useRef<HTMLCanvasElement>(null), input = useRef<HTMLInputElement>(null)
  const scene = useRef<ReturnType<typeof createScene>>(null)
  const cancel = useRef<AbortController>(null)
  const [trip, setTrip] = useState<Trip | null>(null)
  const over = hovering.use(), file = dropped.use(), engine = settings.use().ocr
  const busy = !!trip && trip.state !== 'crashed'

  useEffect(() => {
    const it = scene.current = createScene(canvas.current!)
    const point = ({ clientX, clientY }: MouseEvent) => {
      const box = canvas.current!.getBoundingClientRect()
      it.point(clientX - box.left, clientY - box.top)
    }
    addEventListener('pointermove', point)
    addEventListener('dragover', point)
    return () => {
      removeEventListener('pointermove', point)
      removeEventListener('dragover', point)
      cancel.current?.abort()
      it.destroy()
    }
  }, [])
  useEffect(() => { if (!busy) { if (over && trip) { setTrip(null); scene.current!.reset() } scene.current!.hover(over) } }, [over])
  useEffect(() => {
    if (!file) return
    dropped.set(null)
    if (!busy) deliver(file.file, file.x, file.y)
  }, [file])

  async function deliver(file: File, x: number, y: number) {
    const { signal } = cancel.current = new AbortController()
    const it = scene.current!, box = canvas.current!.getBoundingClientRect()
    const stage = (state: Trip['state'], progress: number) => { setTrip({ name: file.name, state, progress }); it.progress(progress) }
    let creep = 0, added: Doc | null = null
    try {
      it.ride(x - box.left, y - box.top)
      stage('packing', 0.1)
      added = await add(file)
      signal.throwIfAborted()
      if (pages.get()[0].state === 'waiting' && pages.get().length <= BIG) {
        const began = performance.now()
        creep = window.setInterval(() => stage('reading', 0.3 + 0.55 * (1 - Math.exp((began - performance.now()) / 8000))), 250)
        const both = AbortSignal.any([signal, working()])
        await readPage(0, both)
        signal.throwIfAborted()
        const [first] = pages.get()
        if (first?.state === 'error') throw new Told(first.error)
      }
      clearInterval(creep)
      stage('ready', 1)
      await Promise.race([it.arrive(), new Promise((_, stop) => signal.addEventListener('abort', () => stop(signal.reason)))])
      location.hash = `#/d/${added.id}`
    } catch (error) {
      clearInterval(creep)
      if (signal.reason === 'open') { location.hash = `#/d/${added!.id}`; return }
      const id = added?.id ?? doc.get()?.id
      const why = signal.aborted ? 'You cancelled it, so nothing was kept.' : explain(error)
      if (id) await forget(id).catch(() => {})
      setTrip({ name: file.name, state: 'crashed', progress: 0, why })
      it.crash()
    }
  }

  const choose = () => input.current!.click()
  return (
    <Empty
      data-over={over || undefined}
      className="relative min-h-124 flex-none items-center justify-start gap-0 overflow-hidden border border-dashed p-0 transition-[border-color,box-shadow] data-over:border-voice data-over:ring-4 data-over:ring-voice-soft sm:min-h-80 sm:items-start sm:justify-center"
    >
      <canvas ref={canvas} aria-hidden="true" className="absolute inset-x-0 bottom-0 h-60 w-full max-sm:mask-t-from-95% sm:h-full" />
      <input
        ref={input} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-label="Choose a document"
        onChange={(event) => {
          const [file] = event.target.files!
          event.target.value = ''
          const box = canvas.current!.getBoundingClientRect()
          if (file) deliver(file, box.left + box.width * 0.3, box.top + box.height * 0.5)
        }}
      />
      {!trip && (
        <div className="relative flex w-full flex-col items-center gap-5 p-8 sm:w-3/5 sm:items-start sm:p-12 sm:text-left">
          <EmptyHeader className="sm:items-start">
            <EmptyTitle className="text-xl">{over ? 'Let go, he has it' : 'Drop a document here'}</EmptyTitle>
            <EmptyDescription>PDF, scan or photo of a page, or a text file. It stays on this computer{engine === 'text' ? '.' : ', and page images go only to the page reader you connected.'}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row flex-wrap justify-center sm:justify-start">
            <Button size="lg" onClick={choose}><UploadIcon data-icon="inline-start" />Choose a file</Button>
            <Button size="lg" variant="outline" asChild><a href="#/write"><PenLineIcon data-icon="inline-start" />Write something</a></Button>
          </EmptyContent>
        </div>
      )}
      {busy && (
        <div role="status" className="absolute inset-x-0 top-0 flex items-start justify-between gap-4 p-4">
          <div className="min-w-0 rounded-lg bg-background/85 px-3 py-2 text-left backdrop-blur-sm">
            <p className="truncate text-sm font-medium">{trip.name}</p>
            <p className="font-mono text-xs text-muted-foreground">{STAGES[trip.state]}</p>
          </div>
          {trip.state === 'ready'
            ? <Button size="sm" onClick={() => cancel.current!.abort('open')}>Open now</Button>
            : <Button size="sm" variant="outline" onClick={() => cancel.current!.abort()}>Cancel</Button>}
        </div>
      )}
      {busy && <Progress value={trip.progress * 100} aria-label="Progress" className="absolute inset-x-0 bottom-0 rounded-none" />}
      {trip?.state === 'crashed' && (
        <div role="alert" className="relative flex w-full flex-col items-center gap-5 bg-linear-to-b from-background/90 to-transparent p-8 sm:h-full sm:min-h-80 sm:w-3/5 sm:justify-center sm:bg-linear-to-r sm:items-start sm:p-12 sm:text-left">
          <EmptyHeader className="sm:items-start">
            <EmptyTitle className="flex items-center gap-2 text-xl"><TriangleAlertIcon className="size-5 text-destructive" />That did not arrive</EmptyTitle>
            <EmptyDescription>{trip.why}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row justify-center sm:justify-start">
            <Button onClick={() => { setTrip(null); scene.current!.reset(); choose() }}>Choose another file</Button>
            {engine === 'text' && /page reader/.test(trip.why!) && <Button variant="outline" asChild><a href="#/connections">Connect a page reader</a></Button>}
          </EmptyContent>
        </div>
      )}
    </Empty>
  )
}

function Library() {
  const docs = library.use()
  if (!docs?.length) return null
  return (
    <section aria-labelledby="library" className="flex flex-col gap-3">
      <h2 id="library" className="flex items-center gap-2 text-sm font-medium">Your library <Badge variant="secondary" className="font-mono">{docs.length}</Badge></h2>
      <Files />
    </section>
  )
}

const trySample = async () => {
  try {
    const res = await fetch('/sample.pdf')
    if (!res.ok) throw new Told('The sample is missing. Run npm start again to rebuild the app.')
    dropped.set({ file: new File([await res.blob()], 'Alice in Wonderland.pdf'), x: innerWidth / 3, y: innerHeight / 2 })
  } catch (error) {
    toast.error(explain(error))
  }
}

export function Home() {
  return (
    <div className="flex min-h-dvh flex-col">
      <Header />
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-10 px-4 py-12 sm:py-16">
        <div className="flex flex-col gap-3">
          <h1 className="text-4xl font-semibold tracking-tighter text-balance sm:text-5xl">Read any document. Or let it read to you.</h1>
          <p className="max-w-2xl text-base text-pretty text-muted-foreground sm:text-lg">
            Every page becomes clean text beside the original. Fix it, copy it, or press play and follow along sentence by sentence, in a voice you choose.
          </p>
        </div>
        <div className="flex flex-col gap-3">
          <DropBox />
          <p className="text-sm text-muted-foreground">
            Nothing at hand? <Button variant="link" className="h-auto p-0" onClick={trySample}>Try the first pages of Alice in Wonderland</Button>
          </p>
        </div>
        <Library />
      </main>
    </div>
  )
}
