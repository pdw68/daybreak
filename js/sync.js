// Keeps the library list, places, highlights and stats in step through a secret GitHub gist.
// Book files are never sent.
import { S, mergeIn, merge, syncCfg, saveSyncCfg, onChange, now } from './store.js'
const FILE = 'daybreak.json'
export const on = () => !!(syncCfg.token && syncCfg.gist)
let after = () => {}, before = () => {}
export const beforePull = f => before = f
export const onPulled = f => after = f

async function gh(path, opt = {}) {
  let r
  try {
    r = await fetch('https://api.github.com' + path, { ...opt, cache: 'no-store', headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + syncCfg.token } })
  } catch { throw new Error('Could not reach GitHub. Changes will sync when you are back online.') }
  if (r.status === 401) throw new Error('GitHub did not accept the token. It may have expired.')
  if (r.status === 404) throw new Error('The sync gist was not found, or the token lacks the gist permission.')
  if (!r.ok) throw new Error(`GitHub answered with an error (${r.status}). Try again in a few minutes.`)
  return r.json()
}
async function read() {
  const f = (await gh('/gists/' + syncCfg.gist)).files?.[FILE]
  if (!f) return null
  const t = f.truncated ? await (await fetch(f.raw_url, { cache: 'no-store' })).text() : f.content
  return JSON.parse(t)
}
// key order can differ between devices, so compare a sorted form
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x)

let busy = null, again = false, dirty = false, timer
export function sync() {
  if (!on()) return Promise.resolve()
  if (busy) { again = true; return busy }
  clearTimeout(timer); timer = null
  busy = (async () => {
    try {
      const remote = await read()
      before()
      if (remote) mergeIn(remote)
      after()
      const mine = merge(S, S)
      dirty = false
      if (!remote || canon(merge(remote, remote)) !== canon(mine))
        await gh('/gists/' + syncCfg.gist, { method: 'PATCH', body: JSON.stringify({ files: { [FILE]: { content: JSON.stringify(mine) } } }) })
      syncCfg.last = now(); syncCfg.err = ''
    } catch (e) { dirty = true; syncCfg.err = e.message }
    saveSyncCfg()
    busy = null
    if (again) { again = false; schedule() }
  })()
  return busy
}
const schedule = (ms = 20000) => { timer ??= setTimeout(sync, ms) }
export function start() {
  onChange(() => { if (on()) { dirty = true; schedule() } })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' || dirty) sync() })
  addEventListener('online', sync)
  sync()
}
export async function connect(token) {
  syncCfg.token = token.trim()
  try {
    let found
    for (let p = 1; p <= 5 && !found; p++) {
      const list = await gh(`/gists?per_page=100&page=${p}`)
      found = list.find(g => g.files?.[FILE])
      if (list.length < 100) break
    }
    syncCfg.gist = found?.id ?? (await gh('/gists', { method: 'POST', body: JSON.stringify({ description: 'Daybreak reading app (sync)', public: false, files: { [FILE]: { content: JSON.stringify(S) } } }) })).id
    saveSyncCfg()
  } catch (e) { syncCfg.token = syncCfg.gist = ''; saveSyncCfg(); throw e }
  await sync()
  if (syncCfg.err) throw new Error(syncCfg.err)
}
export function disconnect() { Object.assign(syncCfg, { token: '', gist: '', last: 0, err: '' }); saveSyncCfg() }
