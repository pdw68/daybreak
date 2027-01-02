// Everything the app remembers. Book files live in IndexedDB on this device only;
// the "state" object (library list, places, highlights, stats, goals) is what syncs.
export const APP = self.DAYBREAK

let dbp
const db = () => dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open('daybreak', 1)
  r.onupgradeneeded = () => { for (const s of ['kv', 'files', 'local', 'covers']) r.result.createObjectStore(s) }
  r.onsuccess = () => ok(r.result)
  r.onerror = () => no(r.error)
})
const op = async (store, mode, fn) => {
  const d = await db()
  return new Promise((ok, no) => {
    const t = d.transaction(store, mode), q = fn(t.objectStore(store))
    t.oncomplete = () => ok(q?.result)
    t.onerror = t.onabort = () => no(t.error ?? q?.error)
  })
}
export const idb = {
  get: (s, k) => op(s, 'readonly', o => o.get(k)),
  set: (s, k, v) => op(s, 'readwrite', o => o.put(v, k)),
  del: (s, k) => op(s, 'readwrite', o => o.delete(k)),
  keys: s => op(s, 'readonly', o => o.getAllKeys()),
}

const ls = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} },
}
export const device = ls.get('daybreak:device') ?? (() => {
  const id = Math.random().toString(36).slice(2, 8); ls.set('daybreak:device', id); return id
})()

// Per-device reading settings: a phone and a Mac want different type sizes.
export const prefs = Object.assign({
  theme: 'auto', font: 'literata', size: 19, leading: 1.6, margin: innerWidth < 700 ? 3 : 7, align: 'justify', hyphens: true, spread: true, light: 'paper', dark: 'black',
  footL: 'pct', footC: 'none', footR: 'chpage', bar: false, awake: 10,
  edges: true, confetti: true, animate: true, sort: 'recent', filter: 'all', view: 'grid',
  voice: 'af_heart', rate: 1, heard: false, trivia: 'some',
}, ls.get('daybreak:prefs', {}))
if ('justify' in prefs) { prefs.align = prefs.justify ? 'justify' : 'left'; delete prefs.justify }   // from 1.0
// How the text looks can differ from book to book: {book id: {font, size, …}}. A book without an entry uses prefs.
// Like prefs this stays on the device, since a phone and a Mac want different sizes.
export const LOOK = ['font', 'size', 'leading', 'margin', 'align', 'hyphens']
export const looks = ls.get('daybreak:looks', {})
export const saveLooks = () => ls.set('daybreak:looks', looks)
export const savePrefs = () => ls.set('daybreak:prefs', prefs)
export const syncCfg = Object.assign({ token: '', gist: '', last: 0, err: '' }, ls.get('daybreak:sync', {}))
export const saveSyncCfg = () => ls.set('daybreak:sync', syncCfg)

const blank = () => ({ v: 1, books: {}, marks: {}, days: {}, speed: {}, cards: {}, packs: {}, goals: { daily: 20, yearly: 12, at: 0 } })
export let S = blank()
const listeners = new Set()
export const onChange = f => listeners.add(f)

export async function load() {
  const s = await idb.get('kv', 'state')
  if (s) S = Object.assign(blank(), s)
}
let timer
export function save({ remote = false } = {}) {
  clearTimeout(timer)
  timer = setTimeout(persist, 250)
  if (!remote) for (const f of listeners) f()
}
export const persist = () => { clearTimeout(timer); return idb.set('kv', 'state', S) }

// ---- merging two devices. Each part of a record carries its own time, newest wins.
const newer = (a, b) => !a ? b : !b ? a : (b.at ?? 0) > (a.at ?? 0) ? b : a
const eachNewer = (x = {}, y = {}) => { const o = { ...x }; for (const k in y) o[k] = newer(o[k], y[k]); return o }
export function merge(a, b) {
  const out = blank()
  for (const id of new Set([...Object.keys(a.books), ...Object.keys(b.books)])) {
    const x = a.books[id], y = b.books[id]
    if (!x || !y) { out.books[id] = x ?? y; continue }
    const r = { id }
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (k !== 'id') r[k] = k === 'secs' ? maxEach(x.secs, y.secs) : k === 'journal' ? mergeJournal(x.journal, y.journal) : k === 'ms' ? Math.max(x.ms ?? 0, y.ms ?? 0) : k === 'done' ? eachNewer(x.done, y.done) : newer(x[k], y[k])
    out.books[id] = r
  }
  for (const id of new Set([...Object.keys(a.marks), ...Object.keys(b.marks)])) out.marks[id] = newer(a.marks[id], b.marks[id])
  for (const d of new Set([...Object.keys(a.days), ...Object.keys(b.days)])) out.days[d] = maxEach(a.days[d], b.days[d])
  for (const d of new Set([...Object.keys(a.speed ?? {}), ...Object.keys(b.speed ?? {})])) {
    const x = a.speed?.[d], y = b.speed?.[d]
    out.speed[d] = !x ? y : !y ? x : (x.s >= y.s ? x : y)
  }
  out.cards = maxEach(a.cards, b.cards)
  for (const id of new Set([...Object.keys(a.packs ?? {}), ...Object.keys(b.packs ?? {})])) out.packs[id] = newer(a.packs?.[id], b.packs?.[id])
  out.goals = newer(a.goals, b.goals)
  return out
}
// The running note is the one thing typed at length on two devices, so newest-wins could lose
// work. Each device counts its own edits; if neither side has seen the other's, keep both.
function mergeJournal(x, y) {
  if (!x || !y) return x ?? y
  const knows = (p, q) => Object.keys(q.vv).every(d => (p.vv[d] ?? 0) >= q.vv[d])
  if (knows(x, y)) return x
  if (knows(y, x)) return y
  const [n, o] = x.at > y.at || (x.at === y.at && x.v > y.v) ? [x, y] : [y, x]
  const have = new Set(n.v.split('\n').map(l => l.trim())), extra = o.v.split('\n').filter(l => l.trim() && !have.has(l.trim()))
  return { v: extra.length ? `${n.v.trimEnd()}\n${extra.join('\n')}` : n.v, at: n.at, vv: maxEach(x.vv, y.vv) }
}
export const journal = id => S.books[id]?.journal?.v ?? ''
export function setJournal(id, v) {
  const b = S.books[id]; if (!b || v === journal(id)) return
  const j = b.journal, at = Math.max(now(), (j?.vv[device] ?? 0) + 1)
  b.journal = { v, at, vv: { ...j?.vv, [device]: at } }
  save()
}
// each device only ever adds to its own number, so the larger one is the later one
const maxEach = (x = {}, y = {}) => { const o = { ...x }; for (const k in y) o[k] = Math.max(o[k] ?? 0, y[k]); return o }
export const mergeIn = other => { S = merge(S, Object.assign(blank(), other)); save({ remote: true }) }

// ---- books
// record: { id, meta:{title,author,series,num,words,story,at}, pos:{cfi,pct,at}, status:{v,finished,at}, queue:{n,at}, gone:{v,at}, secs:{device:n}, ms,
//           any:{v,at} an Anytime book, count:{v,at} false keeps it out of the goals, done:{href:{v,at}} ticked in the contents, of:{v,at} how many can be }
export const now = () => Date.now()
export const books = () => Object.values(S.books).filter(b => !b.gone?.v)
export const book = id => S.books[id]
// Anytime books (cookbooks, story collections) aren't read from cover to cover, so they're never unread, reading or finished.
// What they were before is kept underneath and comes back if the switch is turned off.
export const anytime = b => !!b?.any?.v
export const status = b => anytime(b) ? 'anytime' : b.status?.v ?? 'unread'
export const setAnytime = (b, on) => { b.any = { v: on, at: now() }; if (!on && status(b) === 'unread' && b.pos?.cfi) b.status = { v: 'reading', at: now() }; save() }
export const counts = b => b?.count?.v !== false
export const setCounts = (b, on) => { b.count = { v: on, at: now() }; save() }
export const ticked = (b, h) => !!b.done?.[h]?.v
export const tick = (b, h, on) => { (b.done ??= {})[h] = { v: on, at: now() }; save() }
export const readCount = b => Object.values(b.done ?? {}).filter(x => x.v).length
export const readText = b => b.of?.v ? `${readCount(b)} of ${b.of.v} read` : ''
export const pct = b => status(b) === 'finished' ? 1 : b.pos?.pct ?? 0
export const lastOpened = b => b.opened?.at ?? 0
export const reading = () => books().filter(b => status(b) === 'reading').sort((a, b) => lastOpened(b) - lastOpened(a))
export const queue = () => books().filter(b => b.queue?.n != null && status(b) === 'unread').sort((a, b) => a.queue.n - b.queue.n)
export const setStatus = (b, v, finished) => { b.status = { v, at: now(), ...(v === 'finished' ? { finished: finished ?? dayKey() } : {}) }; if (v !== 'unread') b.queue = { n: null, at: now() }; save() }
export const setQueue = (b, on) => { b.queue = { n: on ? Math.max(0, ...queue().map(q => q.queue.n)) + 1 : null, at: now() }; save() }
export const moveQueue = (b, dir) => {
  const q = queue(), i = q.indexOf(b), j = i + dir
  if (j < 0 || j >= q.length) return
  ;[q[i], q[j]] = [q[j], q[i]]
  q.forEach((x, n) => { if (x.queue.n !== n + 1) x.queue = { n: n + 1, at: now() } })
  save()
}
export const finishedIn = y => books().filter(b => status(b) === 'finished' && counts(b) && b.status.finished?.startsWith(String(y)))
  .sort((a, b) => b.status.finished.localeCompare(a.status.finished))

// ---- marks: bookmarks and highlights
export const marks = id => Object.values(S.marks).filter(m => !m.gone && (!id || m.book === id)).sort((a, b) => a.pct - b.pct)
export const putMark = m => { m.id ??= device + now().toString(36) + Math.random().toString(36).slice(2, 5); m.at = now(); S.marks[m.id] = m; save(); return m }
export const dropMark = id => { const m = S.marks[id]; S.marks[id] = { id, book: m.book, gone: true, at: now() }; save() }

// ---- time and pace
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }
export const sum = o => Object.values(o ?? {}).reduce((a, b) => a + b, 0)
export const daySecs = k => sum(S.days[k])
export const goalSecs = () => S.goals.daily * 60
export function credit(id, secs, words) {
  if (!(secs > 0)) return
  const b = S.books[id]; b.secs ??= {}; b.secs[device] = Math.round((b.secs[device] ?? 0) + secs)
  if (!counts(b)) { save(); return false }
  const k = dayKey(), before = daySecs(k)
  const d = S.days[k] ??= {}; d[device] = Math.round((d[device] ?? 0) + secs)
  const wpm = words / (secs / 60)
  if (words > 0 && wpm > 80 && wpm < 900) { const s = S.speed[device] ??= { w: 0, s: 0 }; s.w += words; s.s = Math.round(s.s + secs) }
  save()
  return before < goalSecs() && daySecs(k) >= goalSecs()
}
export function wpm() {
  const v = Object.values(S.speed), w = v.reduce((a, x) => a + x.w, 0), s = v.reduce((a, x) => a + x.s, 0)
  return s < 600 ? 250 : Math.round(w / (s / 60))
}
export const minsLeft = b => (b.meta.story * (1 - pct(b))) / wpm()
export function streak() {
  let d = new Date(), n = 0
  if (daySecs(dayKey(d)) < goalSecs()) d = addDays(d, -1)
  while (daySecs(dayKey(d)) >= goalSecs()) { n++; d = addDays(d, -1) }
  return n
}
// average minutes a day over the last two weeks, counting only from the first day used
export function dailyPace() {
  const keys = Object.keys(S.days).sort(); if (!keys.length) return 0
  const span = Math.min(14, Math.max(1, Math.round((new Date(dayKey() + 'T12:00') - new Date(keys[0] + 'T12:00')) / 864e5) + 1))
  let t = 0; for (let i = 0; i < span; i++) t += daySecs(dayKey(addDays(new Date(), -i)))
  return t / 60 / span
}

// ---- words on screen
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
export const fmtMins = m => {
  m = Math.round(m)
  if (m < 1) return 'under a minute'
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60), r = Math.round((m % 60) / 5) * 5
  return h >= 10 || !r ? `${r >= 30 && h >= 10 ? h + 1 : h} hr` : r === 60 ? `${h + 1} hr` : `${h} hr ${r} min`
}
export const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`
export const fmtDate = (k, o = { month: 'short', day: 'numeric' }) => new Date(k.length > 10 ? k : k + 'T12:00').toLocaleDateString(undefined, o)

// ---- the colour of progress: night, dusk, dawn, daylight
const STOPS = [[0, 84, 104, 200], [.35, 146, 95, 190], [.62, 222, 98, 134], [.84, 241, 140, 80], [1, 250, 194, 74]]
export function dawn(p) {
  p = Math.max(0, Math.min(1, p))
  const i = Math.max(1, STOPS.findIndex(s => s[0] >= p)), a = STOPS[i - 1], b = STOPS[i], t = (p - a[0]) / (b[0] - a[0])
  return `rgb(${[1, 2, 3].map(k => Math.round(a[k] + (b[k] - a[k]) * t)).join(' ')})`
}
