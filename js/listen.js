// Reading aloud. The voice (Kokoro) runs in voice/worker.js, on this device. This file decides what to say,
// keeps a few sentences ready ahead of the one being heard, and moves the page along.
import { book, prefs, savePrefs, credit, streak, now, save, idb } from './store.js'
import { words } from './books.js'
import { sheet, toast, closeSheet } from './ui.js'

export const VOICES = {
  af_heart: 'Heart', af_bella: 'Bella', am_michael: 'Michael', am_fenrir: 'Fenrir',
  bf_emma: 'Emma', bf_isabella: 'Isabella', bf_alice: 'Alice', bf_lily: 'Lily', bm_george: 'George', bm_fable: 'Fable', bm_lewis: 'Lewis', bm_daniel: 'Daniel',
}
const $ = q => document.querySelector(q)
const audio = $('#audio')
let H                 // what the reader lends us: { R(), paint(), awake(), milestone(), finish() }
export const attach = h => H = h
let L = null          // the listening session, while the player is showing
export const on = () => !!L
export const playing = () => !!L?.playing

// ---------------------------------------------------------------- finding sentences
const BLOCK = /^(p|div|h[1-6]|li|ul|ol|dl|dt|dd|blockquote|section|article|aside|header|footer|figure|figcaption|table|tr|td|th|pre|hr|br|body|main|nav|address)$/i
const SKIP = /^(script|style|head|title|svg|math|rt|rp|audio|video|iframe|object|template)$/i
const TITLE = /(?:^|[\s“"‘(])(?:Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr|Capt|Col|Gen|Lt|Sgt|Maj|Rev|Hon|Mt|vs|No|\p{Lu})\.\s*$/u
const seg = globalThis.Intl?.Segmenter ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null
export function sentences(p) {
  const out = []
  for (const s of seg ? [...seg.segment(p)].map(s => s.segment) : p.match(/[^.!?]+[.!?]*["”’)]*\s*/g) ?? [p]) {
    const last = out.at(-1)   // keep “Stop!” she said. and Mr. Smith in one piece
    if (last != null && (/^\s*\p{Ll}/u.test(s) || TITLE.test(last) || !/[\p{L}\p{N}]/u.test(s))) out[out.length - 1] += s
    else out.push(s)
  }
  return out.flatMap(s => s.length < 230 ? [s] : s.match(/.{1,180}(?:[,;:—]["”’]?\s*|\s|$)|.+$/gs))
}
// what a reader's eye skips over but a voice would trip on
export function speakable(t) {
  t = t.replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '').replace(/[ﬀ-ﬆ]/g, c => c.normalize('NFKC')).normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC').replace(/\[(\d+|\*)\]/g, '')
  const calm = w => w[0] + w.slice(1).toLowerCase()
  t = t.replace(/\p{Lu}[\p{Lu}’'-]*(?:[\s,]+\p{Lu}[\p{Lu}’'-]*)+(?!\p{Ll})/gu, run => run.replace(/\p{Lu}[\p{Lu}’'-]+/gu, calm))   // SMALL CAPS OPENINGS
    .replace(/\p{Lu}[\p{Lu}’'-]{4,}/gu, calm)
  return t.replace(/([^\P{L}w])\1{2,}/giu, '$1$1').replace(/\s+/g, ' ').trim()
}
const seen = new WeakMap()
// Every sentence in a document, with where it starts and ends in the text and how many words come before it.
export function itemsOf(doc) {
  if (seen.has(doc)) return seen.get(doc)
  const out = []; let text = '', at = [], w = 0
  const flush = () => {
    let from = 0
    if (/[\p{L}\p{N}]/u.test(text)) {
      const parts = sentences(text)
      parts.forEach((raw, i) => {
        const a = from + raw.search(/\S|$/), z = from + raw.trimEnd().length; from += raw.length
        const n = words(raw), say = speakable(raw)
        if (z > a && /[\p{L}\p{N}]/u.test(say)) out.push({ say, w0: w, w: n, s: at[a], e: [at[z - 1][0], at[z - 1][1] + 1], pause: i === parts.length - 1 ? .55 : .22 })
        w += n
      })
    } else if (text.trim() && out.length) out.at(-1).pause = 1.1   // a scene break
    text = ''; at = []
  }
  const walk = n => {
    if (n.nodeType === 3) {
      for (let i = 0; i < n.data.length; i++) { const c = n.data[i], sp = /\s/.test(c); if (sp && (!text || text.endsWith(' '))) continue; text += sp ? ' ' : c; at.push([n, i]) }
      return
    }
    if (n.nodeType !== 1) return
    const name = n.localName, type = `${n.getAttribute('epub:type') ?? ''} ${n.getAttribute('role') ?? ''}`
    if (SKIP.test(name) || n.hidden || /noteref|pagebreak/.test(type) || (name === 'sup' && /^\W*\d*\W*$/.test(n.textContent))) return
    const block = BLOCK.test(name)
    if (block) flush()
    for (const c of n.childNodes) walk(c)
    if (block) flush()
    if (/^h[1-6]$/.test(name) && out.length) out.at(-1).pause = .9
  }
  if (doc.body) walk(doc.body)
  flush(); seen.set(doc, out)
  return out
}
const range = (doc, it) => { const r = doc.createRange(); r.setStart(...it.s); r.setEnd(...it.e); return r }
const live = () => H.R()?.view.renderer.getContents()[0]
async function docOf(i) {
  const c = live(); if (c?.index === i) return c.doc
  if (L.docs.has(i)) return L.docs.get(i)
  let d = null; try { d = await H.R().view.book.sections[i].createDocument() } catch {}
  if (L) { L.docs.set(i, d); if (L.docs.size > 4) L.docs.delete(L.docs.keys().next().value) }
  return d
}
const itemsAt = async i => { const d = await docOf(i); return d ? itemsOf(d) : [] }
const spot = async (i, n) => { const it = (await itemsAt(i))[n]; return it && { i, n, say: it.say, pause: it.pause, word: wordAt(i, it) } }
// how far into the book a sentence is, in the same word count the rest of the app uses
const wordAt = (i, it) => { const { cum, local } = H.R(); return cum[i] + Math.min(it.w0, local.words[i] ?? 0) }
async function after({ i, n }) {
  const r = H.R(), next = await spot(i, n + 1); if (next) return next
  for (let j = i + 1; j < r.local.words.length; j++) {
    if (r.cum[j] >= r.local.story && r.cum[i] < r.local.story) return null   // the story is over: don't read the ads
    if (!r.local.words[j] || r.view.book.sections[j].linear === 'no') continue
    const x = await spot(j, 0); if (x) return x
  }
  return null
}
async function before({ i, n }) {
  if (n > 0) return spot(i, n - 1)
  for (let j = i - 1; j >= 0; j--) if (H.R().local.words[j]) { const k = (await itemsAt(j)).length; if (k) return spot(j, k - 1) }
  return null
}
async function pageStart() {                // the first sentence that begins on the page being shown
  const r = H.R(), c = live(), seen = r.view.lastLocation?.range; if (!c) return null
  const items = itemsOf(c.doc)
  let n = -1
  if (seen?.startContainer?.ownerDocument === c.doc) {
    n = items.findIndex(it => seen.comparePoint(...it.s) === 0)
    if (n < 0) n = items.findIndex(it => seen.comparePoint(...it.e) >= 0)
  } else n = items.length ? 0 : -1
  return n >= 0 ? spot(c.index, n) : after({ i: c.index, n: items.length })
}

// ---------------------------------------------------------------- the voice
let worker = null, ready = false, run = 0, misses = 0, retire
const shared = self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'
const MOST = shared ? Math.min(4, navigator.hardwareConcurrency || 1) : 1
const plain = t => /memory/i.test(t) ? 'There wasn’t enough memory for the voice. Close Daybreak completely, open it again and try once more.' : /Download/.test(t) ? 'The voice couldn’t be downloaded. Check your connection and try again.' : 'The voice stopped working. Try again, or close Daybreak completely and reopen it.'
const kill = () => { clearTimeout(retire); worker?.terminate(); worker = null; ready = false }
function boot(threads = MOST) {
  kill()
  let w; try { w = worker = new Worker(new URL('../voice/worker.js', import.meta.url), { type: 'module' }) } catch (e) { return fail(e.message) }
  let timer
  const wait = s => { clearTimeout(timer); timer = setTimeout(() => slip('no answer'), s * 1000) }
  const slip = why => {
    clearTimeout(timer); if (w !== worker) return
    console.warn('voice:', why); kill()
    // one simpler try, after a moment for the memory to come back
    if (threads > 1 && !/Download/.test(why)) setTimeout(() => { if (L && !worker) boot(1) }, 2500); else fail(why)
  }
  wait(30)
  w.onerror = e => { e.preventDefault?.(); slip(e.message || 'would not load') }
  w.onmessage = ({ data: m }) => {
    if (w !== worker) return
    if (m.type === 'up') { wait(90); w.postMessage({ type: 'load', threads, ort: threads > 1 ? 2 : 1, cores: threads, voice: prefs.voice }) }
    else if (m.type === 'progress') { wait(90); status(m.got < m.total ? `Downloading, ${Math.round(m.got / 1e6)} of ${Math.round(m.total / 1e6)} MB` : 'Warming up') }
    else if (m.type === 'starting') wait(90)
    else if (m.type === 'ready') { clearTimeout(timer); ready = true; prefs.heard = true; savePrefs(); status(''); fill() }
    else if (m.type === 'said') { misses = 0; made(m.n, m.run, URL.createObjectURL(new Blob([m.buf], { type: 'audio/wav' })), m.secs) }
    else if (m.type === 'error') {
      if (m.at === 'load') return slip(m.text)
      if (m.run !== run) return
      // one odd sentence shouldn't end the chapter
      console.warn('voice:', m.text); if (/memory/i.test(m.text) || ++misses > 2) { kill(); fail(m.text) } else made(m.n, m.run, hush(), .1)
    }
  }
}
function fail(why) { if (!L) return; pause(); status(''); toast(plain(why)); if (!worker) stop() }

let silence
function hush() {                          // a tenth of a second of nothing
  if (!silence) { const n = 4800, d = new DataView(new ArrayBuffer(44 + n)), s = (o, t) => [...t].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0))); s(0, 'RIFF'); s(8, 'WAVEfmt '); s(36, 'data')
    d.setUint32(4, 36 + n, true); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, 24000, true); d.setUint32(28, 48000, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); d.setUint32(40, n, true); silence = URL.createObjectURL(new Blob([d.buffer], { type: 'audio/wav' })) }
  return silence
}
const drop = u => { if (u && u !== silence) URL.revokeObjectURL(u) }

// L.q holds the sentence being heard, then the ones after it
let filling = false, serial = 0
async function fill() {
  if (filling || !L || !ready || !L.playing) return
  filling = true
  const mine = run
  try {
    while (L && mine === run && ready) {
      const fresh = L.q.find(x => !x.id); if (fresh) { fresh.id = ++serial; worker.postMessage({ type: 'say', n: fresh.id, run, text: fresh.say, pause: fresh.pause, voice: prefs.voice }); continue }
      if (L.q.length >= 9 || !L.q.length || L.last) break
      const x = await after(L.q.at(-1)); if (!L || mine !== run) break
      if (x) L.q.push(x); else L.last = true
    }
  } finally { filling = false }
  if (L && mine !== run) fill()
}
function made(id, r, url, secs) {
  const x = r === run && L?.q.find(x => x.id === id); if (!x) return drop(url)
  x.url = url; x.secs = secs
  if (x === L.q[0] && L.playing && L.waiting) sound()
}
function clear(first) { run++; for (const x of L?.q ?? []) drop(x.url); if (L) { L.q = first ? [first] : []; L.last = false } }

// ---------------------------------------------------------------- playing
function unlock() { L.swap = true; audio.src = hush(); audio.play().catch(() => {}) }   // iPhones only allow sound that begins during a tap
function sound() {
  const x = L.q[0]; if (!x) return
  if (!x.url) { L.waiting = true; if (ready) status('One moment'); return fill() }
  L.waiting = false; L.swap = true; L.clock = now()
  audio.src = x.url; audio.preservesPitch = true; audio.playbackRate = prefs.rate
  audio.play().then(() => { if (L) { L.swap = false; L.clock = now(); status('') } }).catch(e => { if (L?.playing && e.name !== 'AbortError') pause() })
  fill()
}
function tally() { if (L?.clock) { L.secs += Math.min(90, (now() - L.clock) / 1000); L.clock = 0 } }
// place, time and goals. Kept back for a while so that sync isn't bothered at every sentence.
async function keep(force) {
  if (!L || (!force && now() - L.kept < 20000)) return
  const r = H.R(), l = L, x = l.q[0] ?? l.done, secs = l.secs; if (!r) return
  l.kept = now(); l.secs = 0; r.turn = now()
  if (secs >= 1 && credit(r.id, secs, 0)) { const n = streak(); toast(n > 1 ? `Daily goal met, ${n} days in a row` : 'Daily goal met'); H.goal() }
  if (!x || !l.moved) return
  const doc = await docOf(x.i), it = doc && itemsOf(doc)[x.n]; if (!it || H.R() !== r) return
  const g = range(doc, it); g.collapse(true)
  const b = book(r.id), old = b.pos?.pct ?? 0, p = Math.min(1, x.word / r.local.story)
  b.pos = { cfi: r.view.getCFI(x.i, g), pct: +p.toFixed(5), at: now() }; r.own = b.pos.at; save()
  if (p > old && p - old < .02) H.milestone(old, p)
}
audio.addEventListener('ended', async () => {
  if (!L?.playing || L.swap) return
  tally(); const x = L.q[0]; if (!x) return
  L.moved = true; L.done = x
  if (!L.q[1] && !L.last) { const n = await after(x); if (!L?.playing || L.q[0] !== x) return; if (n) L.q.push(n); else L.last = true }
  L.q.shift(); drop(x.url)
  const y = L.q[0]
  if (!y) { await keep(true); stop(); return H.finish() }
  const chapter = H.R().local.ticks.find(t => t[0] > x.word)?.[0]
  H.passed(x.word - .5, y.word)
  if (chapter != null && y.word >= chapter && y.word < H.R().local.story && chapter - (H.R().local.ticks.findLast(t => t[0] < chapter)?.[0] ?? 0) >= 300) H.chapter()
  if (L.sleep && (L.sleep === 'chapter' ? chapter != null && y.word >= chapter : now() >= L.sleep)) { L.sleep = null; await keep(true); pause(); return toast('Sleep timer: stopped here') }
  sound(); follow(); keep()
})
audio.addEventListener('pause', () => { if (L?.playing && !L.swap && !audio.ended) pause() })   // a phone call, or headphones coming out
audio.addEventListener('timeupdate', () => {
  const x = L?.q[0]; if (!x || L.swap || L.turnAt == null || document.hidden) return
  if (audio.currentTime / Math.max(.2, x.secs - x.pause) >= L.turnAt) { L.turnAt = null; ours(() => H.R().view.renderer.next()).then(follow) }
})

async function begin(x) {
  if (!x) return toast('There’s nothing to read aloud from here')
  if (L.playing) tally()
  if (L.q[0] !== x) clear(x)
  L.playing = true; L.turnAt = null; draw(); H.awake()
  if (!worker) boot(); sound(); follow()
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'
}
export function pause() {
  if (!L?.playing) return
  tally(); L.playing = false; audio.pause(); draw(); keep(true); H.R() && (H.R().turn = now()); H.awake(); H.quiet()
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
}
export async function resume() {
  if (!L || L.playing) return
  const x = L.q[0]
  if (x && (document.hidden || onPage(x))) {
    if (x.url && audio.src === x.url && audio.currentTime > 0 && !audio.ended) {
      L.playing = true; L.swap = false; L.clock = now(); audio.playbackRate = prefs.rate; draw(); fill(); H.awake(); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'
      return audio.play().catch(() => pause())
    }
    unlock(); return begin(x)
  }
  unlock(); L.moved = true; begin(await pageStart())      // they paged on by eye, so carry on from there
}
export const toggle = () => L ? (L.playing ? pause() : resume()) : start()
async function step(dir) {
  if (!L?.q[0]) return
  const x = L.q[0]; tally(); L.moved = true; unlock()
  if (dir > 0 && L.q[1]) { drop(x.url); L.q.shift(); return begin(L.q[0]) }
  const y = dir > 0 ? await after(x) : audioLate(x) ? x : await before(x) ?? x
  if (!L) return
  if (y === x) return begin(x)
  if (y) begin(y)
}
const audioLate = x => x.url && L.late > 2
$('#v-prev').addEventListener('pointerdown', () => { if (L) L.late = audio.src === L.q[0]?.url ? audio.currentTime : 0 })

export async function start() {
  const r = H.R(); if (!r?.ready || L) return
  const lang = [r.view.book.metadata?.language ?? 'en'].flat()[0] || 'en'
  if (!/^en/i.test(lang)) return toast('Sorry, the voices only speak English')
  if (!prefs.heard) return intro()
  go()
}
function intro() {
  sheet(`<h2>Listen to this book</h2><p>A voice reads aloud from the page you’re on, highlights each sentence and turns the pages. Everything happens on this device, so it works offline and nothing you read is sent anywhere.</p>
    <p class="mute">The voice needs a one-time download of about 100 MB on each device. Wi-Fi is a good idea.</p>${chooser()}<div class="row"><button class="btn" data-do="go">Download and listen</button></div>`,
    { voice: pickVoice, go: () => { closeSheet(); go() } })
}
async function go() {
  const r = H.R(); clearTimeout(retire)
  L = { q: [], docs: new Map(), playing: false, waiting: false, secs: 0, clock: 0, kept: now(), sleep: null, self: 0, moved: false }
  unlock()
  const x = await pageStart(); if (!L || H.R() !== r) return
  if (!x) { stop(); return toast('There’s nothing to read aloud from here') }
  $('#r-voice').hidden = false; $('#reader').classList.add('voiced'); $('#reader').classList.remove('chrome'); L.self = now() + 1200
  H.paint(); media(r); begin(x)
}
export function stop(closing) {
  if (!L) return
  tally(); keep(true); const c = live(); try { c?.overlayer?.remove('listen') } catch {}
  clear(); L = null; audio.pause(); audio.removeAttribute('src'); clearInterval(tick)
  $('#r-voice').hidden = true; $('#reader').classList.remove('voiced')
  if (H.R()) { H.R().turn = now(); if (!closing) { H.paint(); H.awake(); H.quiet() } }
  if ('mediaSession' in navigator) { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none' }
  retire = setTimeout(kill, 120000)        // ready for a change of mind, but not hogging memory all evening
}

// ---------------------------------------------------------------- the page
const ours = async f => { if (!L) return; L.self = now() + 3000; try { await f() } catch {} if (L) L.self = now() + 400 }
function spread(x) {                       // where a sentence sits compared with the page on screen
  const c = live(), it = c?.index === x.i && itemsOf(c.doc)[x.n]; if (!it) return null
  const g = range(c.doc, it), off = c.doc.defaultView.frameElement.getBoundingClientRect().left, box = H.R().view.renderer.getBoundingClientRect()
  let on = 0, all = 0, first
  for (const b of g.getClientRects()) { if (!b.width) continue; const l = b.left + off; first ??= l; all += b.width; if (l < box.right - 4) on += b.width }
  return first == null ? null : { c, g, starts: first >= box.left - 4 && first < box.right - 4, share: on / all }
}
const onPage = x => { const s = spread(x); return !!s && (s.starts || (s.share > 0 && s.share < 1)) }
let busy = false, more = false
async function follow() {                  // highlight the sentence and make sure its page is showing
  if (!L || document.hidden) return
  if (busy) { more = true; return } busy = true
  try {
    const x = L.q[0]; if (!x) return
    L.turnAt = null
    let s = spread(x)
    if (!s || !(s.starts || L.halfway === x)) {
      await ours(() => H.R().view.renderer.goTo({ index: x.i, anchor: doc => { const it = itemsOf(doc)[x.n]; if (!it) return 0; const g = range(doc, it); g.collapse(true); return g } }))
      s = spread(x)
    }
    if (!L || !s || L.q[0] !== x) return
    paintLine(s)
    if (s.share < .995 && s.starts) { L.turnAt = s.share; L.halfway = x }
  } finally { busy = false; if (more) { more = false; follow() } }
}
function paintLine(s) {
  const ink = getComputedStyle($('#reader')).getPropertyValue('--ink')
  for (const o of [s.c.overlayer]) o?.add('listen', s.g, rects => {
    const ns = 'http://www.w3.org/2000/svg', g = document.createElementNS(ns, 'g'); g.setAttribute('fill', ink); g.style.opacity = $('#reader').classList.contains('dark') ? .2 : .11
    for (const { left, top, width, height } of rects) { if (!width) continue; const b = document.createElementNS(ns, 'rect'); for (const [k, v] of Object.entries({ x: left - 2, y: top, width: width + 4, height, rx: 3 })) b.setAttribute(k, v); g.append(b) }
    return g
  })
}
export const repaint = () => { if (L) requestAnimationFrame(() => { const s = L?.q[0] && spread(L.q[0]); if (s) paintLine(s) }) }
// the reader calls this whenever the page changes for a reason that wasn't ours
let settle
export function pageMoved() {
  if (!L || now() < L.self) return
  clearTimeout(settle); if (!L.playing) return
  settle = setTimeout(async () => { if (!L?.playing) return; tally(); audio.pause(); L.swap = true; L.moved = true; const x = await pageStart(); if (L?.playing && x) begin(x) }, 500)
}
// while it reads, a tap in the middle of the page on another sentence jumps there
export function tapped(doc, x, y) {
  if (!L?.playing) return false
  const c = live(); if (c?.doc !== doc) return false
  const n = itemsOf(doc).findIndex(it => [...range(doc, it).getClientRects()].some(b => x >= b.left && x <= b.right && y >= b.top - 3 && y <= b.bottom + 3))
  if (n < 0 || (L.q[0]?.i === c.index && L.q[0]?.n === n)) return false
  L.moved = true; unlock(); tally(); spot(c.index, n).then(begin)
  return true
}
document.addEventListener('visibilitychange', () => { if (!L) return; if (document.hidden) keep(true); else setTimeout(follow, 60) })

// ---------------------------------------------------------------- the player bar, the lock screen and the sheet
let note = '', tick
function status(t) { note = t; draw() }
function draw() {
  if (!L) return
  $('#v-who').textContent = VOICES[prefs.voice]
  const left = L.sleep && L.sleep !== 'chapter' ? Math.max(1, Math.ceil((L.sleep - now()) / 60000)) : 0
  $('#v-say').textContent = note || [`${prefs.rate}× speed`, left ? `stops in ${left} min` : L.sleep ? 'stops after this chapter' : ''].filter(Boolean).join(', ')
  $('#v-play').setAttribute('aria-label', L.playing ? 'Pause' : 'Play'); $('#v-play use').setAttribute('href', L.playing ? '#i-pause' : '#i-play')
}
async function media(r) {
  if (!('mediaSession' in navigator)) return
  const m = navigator.mediaSession, b = book(r.id), set = art => { m.metadata = new MediaMetadata({ title: b.meta.title, artist: b.meta.author, album: 'Daybreak', artwork: art }) }
  set([{ src: new URL('../icons/icon-512.png', import.meta.url).href, sizes: '512x512', type: 'image/png' }])
  for (const [a, f] of [['play', resume], ['pause', pause], ['previoustrack', () => { L.late = audio.currentTime; step(-1) }], ['nexttrack', () => step(1)], ['stop', () => stop()]]) try { m.setActionHandler(a, () => L && f()) } catch {}
  const c = await idb.get('covers', r.id).catch(() => null); if (!L || !c) return
  const blob = new Blob([c], { type: 'image/jpeg' })
  const url = await new Promise(ok => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = () => ok(null); f.readAsDataURL(blob) })
  if (L && url) try { set([{ src: url, sizes: '480x720', type: blob.type }]) } catch {}
}
const chooser = () => `<h3>Voice</h3>${[['American', /^a/], ['British', /^b/]].map(([n, t]) => `<p class="mute">${n}</p><div class="voices">${Object.entries(VOICES).filter(([k]) => t.test(k)).map(([k, v]) => `<button data-do="voice" data-v="${k}" aria-pressed="${k === prefs.voice}">${v}</button>`).join('')}</div>`).join('')}`
function pickVoice(b) {
  prefs.voice = b.dataset.v; savePrefs(); document.querySelectorAll('.voices button').forEach(x => x.setAttribute('aria-pressed', x === b))
  if (!L) return
  const x = L.q[0], was = L.playing; draw(); if (!x) return
  const y = { i: x.i, n: x.n, say: x.say, pause: x.pause, word: x.word }; tally(); audio.pause()
  if (was) { L.swap = true; unlock(); begin(y) } else clear(y)
}
export async function voiceSheet() {
  const nap = L?.sleep === 'chapter' ? 'chapter' : L?.sleep ? 'on' : ''
  sheet(`<h2>${L ? 'Listening' : 'Voice'}</h2>
    <div class="setting"><span>Speed</span><span class="stepper"><button data-do="rate" data-v="-0.1" aria-label="Slower">−</button><output id="o-rate">${prefs.rate}×</output><button data-do="rate" data-v="0.1" aria-label="Faster">+</button></span></div>
    ${L ? `<label class="setting"><span>Sleep timer</span><select data-change="nap">${nap === 'on' ? '<option value="on" selected>On</option>' : ''}${Object.entries({ '': 'Off', 10: '10 minutes', 15: '15 minutes', 30: '30 minutes', 45: '45 minutes', 60: '1 hour', chapter: 'End of chapter' }).map(([k, v]) => `<option value="${k}" ${k === nap ? 'selected' : ''}>${v}</option>`).join('')}</select></label>` : ''}
    ${chooser()}${L ? '<p class="mute">Tap a sentence in the middle of the page to jump to it. Pause to use the page as usual.</p>' : prefs.heard ? '<div class="row"><button class="btn quiet" data-do="wipe">Remove the voice download</button></div>' : '<p class="mute">The voice downloads the first time you listen to a book.</p>'}`, {
    voice: pickVoice,
    rate: b => { prefs.rate = +Math.max(.7, Math.min(2, prefs.rate + +b.dataset.v)).toFixed(1); savePrefs(); audio.playbackRate = prefs.rate; $('#o-rate').textContent = prefs.rate + '×'; draw() },
    nap: s => { if (!L || s.value === 'on') return; L.sleep = s.value === 'chapter' ? 'chapter' : s.value ? now() + s.value * 60000 : null; clearInterval(tick); if (L.sleep > 0) tick = setInterval(draw, 20000); draw(); H.awake() },
    wipe: async () => { kill(); await caches.delete('voice-daybreak-models'); for (const k of await caches.keys()) if (/^voice-daybreak-\d/.test(k)) await caches.delete(k); prefs.heard = false; savePrefs(); closeSheet(); toast('Voice download removed') },
  }, { clear: !!L })
}
export const napping = () => !!L?.sleep
$('#v-play').onclick = toggle; $('#v-x').onclick = () => stop(); $('#v-set').onclick = () => voiceSheet()
$('#v-prev').onclick = () => step(-1); $('#v-next').onclick = () => step(1)
