import { useSyncExternalStore } from 'react'

/** A value that lives outside React, so reading and playback carry on while screens come and go. */
export function signal<T>(value: T) {
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  const get = () => value
  return {
    get,
    set(next: T) { value = next; for (const listener of listeners) listener() },
    on: subscribe,
    use: () => useSyncExternalStore(subscribe, get),
  }
}

/** True while an older Rida in another tab keeps the storage from opening. */
export const held = signal(false)

// Documents, edits, voices and recordings stay in this browser.
const db = new Promise<IDBDatabase>((resolve, reject) => {
  const open = indexedDB.open('readme', 2) // the app's first name: another one would leave everyone's library behind
  open.onupgradeneeded = ({ oldVersion }) => {
    if (oldVersion < 1) {
      open.result.createObjectStore('books', { keyPath: 'id' })
      open.result.createObjectStore('pages', { keyPath: ['book', 'index'] })
      open.result.createObjectStore('clips')
      open.result.createObjectStore('voices', { keyPath: 'id' })
    }
    open.result.createObjectStore('progress', { keyPath: 'id' })
  }
  const timer = setTimeout(held.set, 2000, true) // behind another waiting tab there is no `blocked` event
  open.onsuccess = () => {
    clearTimeout(timer)
    open.result.onversionchange = () => { open.result.close(); location.search = 'moved' } // a newer Rida in another tab needs the storage
    resolve(open.result)
  }
  open.onblocked = () => held.set(true)
  open.onerror = () => reject(open.error)
})

type Store = 'books' | 'pages' | 'clips' | 'voices' | 'progress'
async function run<T>(name: Store, mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T> | void) {
  const tx = (await db).transaction(name, mode)
  const request = act(tx.objectStore(name))
  return new Promise<T>((resolve, reject) => {
    tx.oncomplete = () => resolve(request?.result as T)
    tx.onabort = () => reject(tx.error)
  })
}
export const load = <T>(name: Store, act: (store: IDBObjectStore) => IDBRequest<T>) => run(name, 'readonly', act)
export const save = (name: Store, act: (store: IDBObjectStore) => void) => run(name, 'readwrite', (store) => { act(store) })
