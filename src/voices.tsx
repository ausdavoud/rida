import { CheckCircle2Icon, TriangleAlertIcon, Volume2Icon } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { explain } from '@/lib/api'
import { doc } from '@/lib/documents'
import { adding, addVoice, chooseVoice, cloning, hear, hush, LANGUAGES, learn, type Cloning } from '@/lib/player'

/** The bar follows how long this usually takes and only fills up once the voice has really spoken. */
export function LearningBar({ now }: { now: Cloning }) {
  const [, tick] = useState(0)
  useEffect(() => {
    if (now.state !== 'learning') return
    const timer = setInterval(() => tick((n) => n + 1), 500)
    return () => clearInterval(timer)
  }, [now.state])
  const seconds = (Date.now() - now.began) / 1000, done = now.state === 'ready' ? 100 : Math.min(96, 95 * (1 - Math.exp(-2 * seconds * 1000 / now.expected)))
  return (
    <div role="status" className="flex flex-col gap-2">
      <Progress value={done} aria-label={`Learning ${now.voice.name}`} />
      <p className="flex justify-between gap-3 text-xs text-muted-foreground">
        <span>{done < 60 ? 'Sending the recording' : `Learning the voice and trying it out`}</span>
        <span className="font-mono tabular-nums">{Math.round(seconds)} s of about {Math.round(now.expected / 1000)} s</span>
      </p>
    </div>
  )
}

function Learning({ now }: { now: Cloning }) {
  const { voice, state, why } = now
  return (
    <>
      <DialogHeader>
        <DialogTitle>{state === 'ready' ? `${voice.name} is ready` : state === 'failed' ? `${voice.name} is not learned yet` : `Learning ${voice.name}`}</DialogTitle>
        <DialogDescription>{state === 'learning' ? 'You can close this window. A message will tell you when it is done.' : state === 'ready' ? 'Compare the two, then let it read to you.' : 'The recording is saved, so nothing is lost.'}</DialogDescription>
      </DialogHeader>
      {state === 'learning' && <LearningBar now={now} />}
      {state === 'ready' && (
        <>
          <Alert><CheckCircle2Icon className="text-online" /><AlertTitle>The voice has spoken its first words</AlertTitle><AlertDescription>If it sounds off, try a cleaner recording, or add it in manual mode with its exact words.</AlertDescription></Alert>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={() => hear(voice, true)}><Volume2Icon data-icon="inline-start" />Your recording</Button>
            <Button variant="outline" onClick={() => hear(voice)}><Volume2Icon data-icon="inline-start" />The new voice</Button>
          </div>
        </>
      )}
      {state === 'failed' && <Alert variant="destructive"><TriangleAlertIcon /><AlertTitle>It could not be tried out</AlertTitle><AlertDescription>{why}</AlertDescription></Alert>}
      <DialogFooter>
        <DialogClose asChild><Button variant="outline">{state === 'learning' ? 'Carry on in the background' : 'Close'}</Button></DialogClose>
        {state === 'failed' && <Button onClick={() => learn(voice)}>Try again</Button>}
        {state === 'ready' && doc.get() && location.hash.startsWith('#/d/') && <DialogClose asChild><Button onClick={() => chooseVoice(voice.id)}>Read with this voice</Button></DialogClose>}
      </DialogFooter>
    </>
  )
}

function Form() {
  const [mode, setMode] = useState('auto'), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false)
  const manual = mode === 'manual'
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget), text = (key: string) => String(form.get(key) ?? '').trim()
    setBusy(true)
    setProblem('')
    try {
      await addVoice({ name: text('name'), file: form.get('sample') as File, ...(manual && { transcript: text('transcript').replace(/\s+/g, ' '), language: text('language') }) })
    } catch (error) {
      setProblem(explain(error))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle>Add a voice</DialogTitle>
        <DialogDescription>{manual ? 'Give the exact words of the recording. The voice is learned faster, and no word can be misheard.' : 'Ten seconds of one person speaking clearly is enough. The words are recognised for you.'}</DialogDescription>
      </DialogHeader>
      <Tabs value={mode} onValueChange={setMode}><TabsList className="w-full"><TabsTrigger value="auto">Auto</TabsTrigger><TabsTrigger value="manual">Manual</TabsTrigger></TabsList></Tabs>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="voice-name">Name</FieldLabel>
          <Input id="voice-name" name="name" required maxLength={40} placeholder="Grandpa" autoComplete="off" />
        </Field>
        <Field data-invalid={!!problem || undefined}>
          <FieldLabel htmlFor="voice-sample">Recording</FieldLabel>
          <Input id="voice-sample" name="sample" type="file" accept="audio/*" required aria-invalid={!!problem} />
          {problem ? <FieldError>{problem}</FieldError>
            : <FieldDescription>{manual ? 'MP3, M4A or WAV, 3 to 20 seconds. It is used whole, so that it matches your words.' : 'MP3, M4A or WAV. Only the first ten seconds are used.'} Only use a voice whose owner has agreed.</FieldDescription>}
        </Field>
        {manual && (
          <>
            <Field>
              <FieldLabel htmlFor="voice-language">Language</FieldLabel>
              <Select name="language" defaultValue="English">
                <SelectTrigger id="voice-language" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent className="max-h-72">{LANGUAGES.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent>
              </Select>
              <FieldDescription>What this voice speaks and reads. For books in another language, add it again in auto mode.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="voice-transcript">Exact words in the recording</FieldLabel>
              <Textarea id="voice-transcript" name="transcript" required dir="auto" maxLength={600} className="min-h-24" placeholder="Type every word that is said, with punctuation." />
            </Field>
          </>
        )}
      </FieldGroup>
      <DialogFooter>
        <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
        <Button disabled={busy}>{busy && <Spinner data-icon="inline-start" />}Add voice</Button>
      </DialogFooter>
    </form>
  )
}

export function AddVoice() {
  const open = adding.use(), now = cloning.use()
  return (
    <Dialog open={open} onOpenChange={(next) => {
      adding.set(next)
      hush()
      if (!next && now?.state !== 'learning') setTimeout(() => cloning.set(null), 200) // once the window has faded
    }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">{now ? <Learning now={now} /> : <Form />}</DialogContent>
    </Dialog>
  )
}
