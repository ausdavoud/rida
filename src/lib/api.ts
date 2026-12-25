import { signal } from '@/lib/store'

/** An error whose message is meant for the person using the app. */
export class Told extends Error {}

export function explain(error: unknown) {
  if (error instanceof Told) return error.message
  const name = (error as Error | undefined)?.name
  if (name === 'QuotaExceededError') return 'Your browser has run out of storage space. Free some disk space, then try again.'
  if (name === 'PasswordException') return 'This PDF is locked with a password. Save an unlocked copy and use that one.'
  if (name === 'InvalidPDFException') return 'This PDF is damaged and could not be opened.'
  console.error(error)
  return 'Something unexpected went wrong. The browser console has the details.'
}

export async function ask(path: string, options?: RequestInit) {
  let res: Response
  try {
    res = await fetch(path, options)
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error
    throw new Told('The Rida server is not answering. Is it still running?')
  }
  // The sign in the header should not go on saying "online" after a page or a recording failed, nor "offline" once one worked.
  if (/ocr|speak/.test(path) && res.ok === Object.values(health.get()).some((worker) => worker.state === 'offline')) checkWorkers()
  if (!res.ok) throw new Told((await res.json().catch(() => ({}))).error ?? `The server answered with an error (${res.status}).`)
  return res
}
const send = (method: string, path: string, body: unknown) =>
  ask(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((res) => res.json())

export type Settings = { ocr: 'text' | 'paddle' | 'worker'; speak: 'space' | 'worker'; ocrUrl: string; speakUrl: string; hasPaddleToken: boolean; hasHfToken: boolean }
type Change = Partial<Settings & { paddleToken: string; hfToken: string }>

export const settings = signal<Settings>({ ocr: 'text', speak: 'space', ocrUrl: '', speakUrl: '', hasPaddleToken: false, hasHfToken: false })
export const loadSettings = async () => settings.set(await (await ask('/api/settings')).json())
export async function change(changes: Change) {
  settings.set(await send('PUT', '/api/settings', changes))
  checkWorkers()
}

export type Worker = { jobs: string[]; gpu: string }
export const check = (url: string): Promise<Worker> => send('POST', '/api/check', { url })

/** What each worker address in use last answered. */
export type Health = { state: 'checking' } | ({ state: 'online' } & Worker) | { state: 'offline'; why: string }
export const health = signal<Record<string, Health>>({})
export const workerUrls = ({ ocr, speak, ocrUrl, speakUrl }: Settings) =>
  [...new Set([ocr === 'worker' && ocrUrl, speak === 'worker' && speakUrl].filter((url) => !!url) as string[])]
export function checkWorkers() {
  for (const url of workerUrls(settings.get())) {
    const note = (next: Health) => health.set({ ...health.get(), [url]: next })
    if (!health.get()[url]) note({ state: 'checking' })
    check(url).then((worker) => note({ state: 'online', ...worker }), (error) => note({ state: 'offline', why: explain(error) }))
  }
}
