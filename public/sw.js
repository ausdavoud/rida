// Only runs when someone presses "Use Rida here". It moves every other open Rida tab aside, then removes itself.
// A service worker is the one thing that can reach a tab still running an older version.
addEventListener('install', () => skipWaiting())
addEventListener('message', (event) => event.waitUntil((async () => {
  await clients.claim()
  const others = (await clients.matchAll({ type: 'window' })).filter((tab) => tab.id !== event.source.id)
  await Promise.allSettled(others.map(async (tab) => {
    await tab.navigate(`/?moved${new URL(tab.url).hash}`)
    tab.postMessage('') // the page it left stays alive for the Back button and keeps the library. A message makes the browser drop it.
  }))
  await registration.unregister()
})()))
