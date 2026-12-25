import { ArrowUpRightIcon, DownloadIcon } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Header } from '@/app'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Spinner } from '@/components/ui/spinner'
import { change, check, explain, health, settings, workerUrls, type Settings } from '@/lib/api'
import notebook from '../worker/kaggle.ipynb?url'

const JOBS: Record<string, string> = { ocr: 'reads pages', speak: 'speaks' }
const attempt = (changes: Parameters<typeof change>[0]) => change(changes).catch((error) => { toast.error(explain(error)) })

function WorkerCard() {
  const now = settings.use(), answers = health.use(), urls = workerUrls(now)
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget, url = String(new FormData(form).get('address')).trim().replace(/\/+$/, '')
    setBusy(true)
    setProblem('')
    try {
      const worker = await check(url), { jobs } = worker
      health.set({ ...health.get(), [url]: { state: 'online', ...worker } })
      await change({ ...(jobs.includes('ocr') && { ocr: 'worker', ocrUrl: url }), ...(jobs.includes('speak') && { speak: 'worker', speakUrl: url }) })
      form.reset()
      toast.success(`Connected. This worker ${jobs.map((job) => JOBS[job] ?? job).join(' and ')}.`)
    } catch (error) {
      setProblem(explain(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your own GPU</CardTitle>
        <CardDescription>Paste the address your worker printed. If it runs both models, one address sets up both.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <form onSubmit={connect}>
          <Field data-invalid={!!problem || undefined}>
            <FieldLabel htmlFor="address">Worker address</FieldLabel>
            <InputGroup className="h-10">
              <InputGroupInput id="address" name="address" type="url" required placeholder="https://….gradio.live/…" autoComplete="off" spellCheck={false} aria-invalid={!!problem} className="font-mono text-sm" />
              <InputGroupAddon align="inline-end"><InputGroupButton type="submit" variant="default" size="sm" disabled={busy}>{busy && <Spinner />}Connect</InputGroupButton></InputGroupAddon>
            </InputGroup>
            {problem && <FieldError>{problem}</FieldError>}
          </Field>
        </form>
        {urls.map((url) => {
          const answer = answers[url] ?? { state: 'checking' }
          return (
            <Item key={url} variant="muted" size="sm">
              <ItemContent>
                <ItemTitle className="font-mono text-xs">{new URL(url).host}</ItemTitle>
                <ItemDescription>{answer.state === 'online' ? `${answer.gpu || 'Running'} · ${answer.jobs.map((job) => JOBS[job] ?? job).join(' and ')}` : answer.state === 'offline' ? answer.why : 'Waiting for its answer'}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Badge variant="outline">
                  <span className={`size-1.5 rounded-full ${{ online: 'bg-online', offline: 'bg-destructive', checking: 'animate-pulse bg-muted-foreground' }[answer.state]}`} />
                  {{ online: 'Online', offline: 'Offline', checking: 'Checking' }[answer.state]}
                </Badge>
              </ItemActions>
            </Item>
          )
        })}
      </CardContent>
      <CardFooter className="flex-col items-start gap-4">
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">No worker yet? Host both on Kaggle, for free</h3>
          <p className="text-sm text-muted-foreground">Kaggle gives you two T4 GPUs for 30 hours a week. PaddleOCR gets one and OmniVoice the other.</p>
        </div>
        <ItemGroup className="gap-1">
          {[
            ['Download the notebook', 'It installs both models and starts the worker.'],
            ['Import it on Kaggle', 'Create a notebook, then choose File, Import Notebook.'],
            ['Pick the GPUs and run', 'Set the accelerator to GPU T4 x2, turn Internet on, then Run All.'],
            ['Paste the address above', 'The last cell prints it after about four minutes. It changes on every run.'],
          ].map(([step, how], i) => (
            <Item key={step} size="xs" role="listitem">
              <ItemMedia><Badge variant="outline" className="size-6 rounded-full p-0 font-mono">{i + 1}</Badge></ItemMedia>
              <ItemContent><ItemTitle>{step}</ItemTitle><ItemDescription>{how}</ItemDescription></ItemContent>
            </Item>
          ))}
        </ItemGroup>
        <div className="flex flex-wrap gap-2">
          <Button asChild><a href={notebook} download="rida-worker.ipynb"><DownloadIcon data-icon="inline-start" />Download notebook</a></Button>
          <Button variant="outline" asChild><a href="https://www.kaggle.com/code" target="_blank" rel="noreferrer">Open Kaggle<ArrowUpRightIcon data-icon="inline-end" /></a></Button>
        </div>
      </CardFooter>
    </Card>
  )
}

type Choice = { value: string; name: string; about: string; tag?: string; disabled?: boolean }
function Choices({ title, about, value, choices, onPick, children }: { title: string; about: string; value: string; choices: Choice[]; onPick: (value: string) => void; children?: ReactNode }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle><CardDescription>{about}</CardDescription></CardHeader>
      <CardContent className="flex flex-col gap-5">
        <RadioGroup value={value} onValueChange={onPick} aria-label={title}>
          {choices.map((choice) => (
            <FieldLabel key={choice.value} htmlFor={`${title}-${choice.value}`}>
              <Field orientation="horizontal" data-disabled={choice.disabled || undefined}>
                <FieldContent>
                  <FieldTitle>{choice.name}{choice.tag && <Badge variant="secondary">{choice.tag}</Badge>}</FieldTitle>
                  <FieldDescription>{choice.about}</FieldDescription>
                </FieldContent>
                <RadioGroupItem id={`${title}-${choice.value}`} value={choice.value} disabled={choice.disabled} />
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>
        {children}
      </CardContent>
    </Card>
  )
}

function Token({ name, label, saved, help }: { name: 'paddleToken' | 'hfToken'; label: string; saved: boolean; help: ReactNode }) {
  return (
    <form onSubmit={(event) => {
      event.preventDefault()
      const form = event.currentTarget
      change({ [name]: String(new FormData(form).get('token')) }).then(() => { form.reset(); toast.success('Token saved on this computer.') }, (error) => toast.error(explain(error)))
    }}>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor={name}>{label}</FieldLabel>
          <div className="flex gap-2">
            <Input id={name} name="token" type="password" required autoComplete="off" placeholder={saved ? 'Saved. Type to replace it' : ''} />
            <Button variant="outline">Save</Button>
          </div>
          <FieldDescription>{help}</FieldDescription>
        </Field>
      </FieldGroup>
    </form>
  )
}

export function Connections() {
  const now = settings.use()
  return (
    <div className="flex min-h-dvh flex-col">
      <Header />
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-12">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">Connections</h1>
          <p className="text-muted-foreground">Two models do the heavy work: one reads pages, one speaks. Choose where each of them runs.</p>
        </div>
        <WorkerCard />
        <Choices
          title="Page reader" about="Turns scans, photos and PDFs into text." value={now.ocr} onPick={(ocr) => attempt({ ocr: ocr as Settings['ocr'] })}
          choices={[
            { value: 'worker', name: 'Your own GPU', tag: 'PaddleOCR-VL', about: now.ocrUrl ? new URL(now.ocrUrl).host : 'Connect a worker above first.', disabled: !now.ocrUrl },
            { value: 'paddle', name: 'PaddleOCR cloud', tag: 'PaddleOCR-VL', about: 'Run by Baidu, free with a daily page limit. Page images are sent there.' },
            { value: 'text', name: 'Text inside the PDF', about: 'Instant and private, but blind to scans and photos.' },
          ]}
        >
          {now.ocr === 'paddle' && <Token name="paddleToken" label="PaddleOCR access token" saved={now.hasPaddleToken} help={<>Free, from your <a href="https://aistudio.baidu.com/account/accessToken" target="_blank" rel="noreferrer">AI Studio account</a>.</>} />}
        </Choices>
        <Choices
          title="Voice" about="Speaks the text, in a preset voice or one you add." value={now.speak} onPick={(speak) => attempt({ speak: speak as Settings['speak'] })}
          choices={[
            { value: 'worker', name: 'Your own GPU', tag: 'OmniVoice', about: now.speakUrl ? new URL(now.speakUrl).host : 'Connect a worker above first.', disabled: !now.speakUrl },
            { value: 'space', name: 'OmniVoice demo', tag: 'OmniVoice', about: 'Its public Hugging Face page. Good for a few passages a day, not for a book.' },
          ]}
        >
          {now.speak === 'space' && <Token name="hfToken" label="Hugging Face token (optional)" saved={now.hasHfToken} help="A free account's token raises the daily limit a little." />}
        </Choices>
      </main>
    </div>
  )
}
