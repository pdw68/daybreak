import '../vendor/foliate/view.js'
import { Overlayer } from '../vendor/foliate/overlayer.js'
import { S, idb, book, now, save, persist, prefs, savePrefs, LOOK, looks, saveLooks, marks, putMark, dropMark, credit, wpm, status, setStatus, pct as bookPct, anytime, ticked, tick, readText, esc, fmtMins, plural, dawn, queue, streak, lastOpened } from './store.js'
import { words } from './books.js'
import { confetti } from './confetti.js'
import { sheet, toast, closeSheet } from './ui.js'
import { openNote } from './notes.js'
import * as voice from './listen.js'
import * as trivia from './trivia.js'

export const THEMES = {
  paper: ['Paper', '#fbfaf6', '#22201d'], sepia: ['Sepia', '#f1e6d0', '#43341f'], sage: ['Sage', '#e2eadf', '#23301f'], mist: ['Mist', '#e6ebf1', '#1f2933'],
  slate: ['Slate', '#2a2e35', '#dcdcd6'], dusk: ['Dusk', '#241f33', '#e0d8e6'], ember: ['Ember', '#2a1f1a', '#e8d6bf'], black: ['Black', '#000000', '#b9b6b0'],
}
export const FONTS = {
  literata: ['Literata', "'Literata', Georgia, serif"], newyork: ['New York', "ui-serif, 'New York', 'Iowan Old Style', Georgia, serif"], georgia: ['Georgia', 'Georgia, serif'],
  lexend: ['Lexend', "'Lexend', system-ui, sans-serif"], atkinson: ['Atkinson Hyperlegible', "'Atkinson', system-ui, sans-serif"], system: ['System sans', 'system-ui, -apple-system, sans-serif'], book: ["Publisher's own", ''],
}
export const COLORS = { amber: '#f5b63f', rose: '#ee6f93', violet: '#9d7be0', blue: '#5aa2ee' }

const $ = q => document.querySelector(q)
const el = $('#reader')
const fontURL = f => new URL('../fonts/' + f, import.meta.url).href
const FACES = [['Literata', 'normal', 'literata'], ['Literata', 'italic', 'literata-italic'], ['Atkinson', 'normal', 'atkinson'], ['Atkinson', 'italic', 'atkinson-italic'], ['Lexend', 'normal', 'lexend']]
  .map(([n, s, f]) => `@font-face{font-family:'${n}';font-style:${s};font-weight:${n === 'Lexend' ? '100 900' : '200 900'};src:url('${fontURL(f + '.woff2')}') format('woff2')}`).join('')

let R = null          // the open book
let onClose = () => {}
export const whenClosed = f => onClose = f
export const isOpen = () => !!R
export const theme = () => prefs.theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? prefs.dark : prefs.light) : prefs.theme

const look = k => (R && looks[R.id]?.[k]) ?? prefs[k]

// Books disagree about size: one asks for its text at 120% of what the reader chose, another at 92%.
// Find the size most of the words in the longest chapter are set in, so css() can cancel it out. Done once per book.
async function measure(view, local) {
  const n = local.words, i = n.indexOf(Math.max(...n)), f = document.createElement('iframe')
  f.setAttribute('sandbox', 'allow-same-origin'); f.setAttribute('aria-hidden', 'true'); f.style.cssText = 'position:fixed;left:-9999px;top:0;width:600px;height:600px;visibility:hidden'
  try {
    const src = await view.book.sections[i].load()
    await new Promise((ok, no) => { f.onload = ok; setTimeout(no, 4000, Error('too slow')); f.src = src; document.body.append(f) })
    const doc = f.contentDocument, win = f.contentWindow, tally = new Map()
    doc.body.style.setProperty('font-size', '1rem', 'important')
    const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
    for (let t; t = walk.nextNode();) { const c = t.data.trim().length; if (!c) continue; const px = parseFloat(win.getComputedStyle(t.parentElement).fontSize); tally.set(px, (tally.get(px) ?? 0) + c) }
    const [px] = [...tally].reduce((a, b) => b[1] > a[1] ? b : a), em = px / parseFloat(win.getComputedStyle(doc.documentElement).fontSize)
    return em > .4 && em < 2.5 ? em : 1
  } catch (e) { console.warn('text size:', e); return null } finally { f.remove() }
}

function css() {
  const [, bg, fg] = THEMES[theme()], fam = FONTS[look('font')][1], dark = parseInt(bg.slice(1, 3), 16) < 128
  return [`${FACES} html{font-size:${+(look('size') / (R?.local.em ?? 1)).toFixed(3)}px}`, `
    html{color-scheme:${dark ? 'dark' : 'light'};background:none!important;color:${fg}!important;}
    body{background:none!important;color:${fg}!important;font-size:1rem!important;-webkit-text-size-adjust:none;text-size-adjust:none}
    ${fam ? `body,body :not(pre,code,kbd,samp,pre *,svg *){font-family:${fam}!important}` : ''}
    p,li,blockquote,dd,div{line-height:${look('leading')}!important}
    [data-flow]{${look('align') === 'book' ? '' : `text-align:${look('align') === 'left' ? 'start' : 'justify'}!important;`}-webkit-hyphens:${look('hyphens') ? 'auto' : 'manual'}!important;hyphens:${look('hyphens') ? 'auto' : 'manual'}!important}
    p,li,blockquote,dd{hanging-punctuation:allow-end last;widows:2;orphans:2}
    ${dark ? `body *:not(img,svg,svg *){color:inherit!important;background-color:transparent!important;border-color:currentColor}` : ''}
    a:any-link{color:${dark ? '#b9a5f0' : '#6b46b8'}!important;text-decoration-thickness:1px}
    img,svg{max-width:100%;max-height:100%}
    ::selection{background:${dark ? '#8d6bd888' : '#c9b4f588'}}
  `]
}

export function paint() {
  const [, bg, fg] = THEMES[theme()]
  el.style.setProperty('--page', bg); el.style.setProperty('--ink', fg)
  el.classList.toggle('dark', parseInt(bg.slice(1, 3), 16) < 128)
  el.classList.toggle('edges', prefs.edges)
  const line = ['footL', 'footC', 'footR'].some(k => prefs[k] !== 'none')
  $('#r-line').hidden = !line; $('#r-bar').hidden = !prefs.bar
  el.style.setProperty('--foot', voice.on() ? '60px' : (line ? 26 : 0) + (prefs.bar ? 12 : 0) + 6 + 'px')
  // iOS always shows its status bar, so make it the same color as the page
  if (R) { $('meta[name=theme-color]').content = bg; document.documentElement.style.background = document.body.style.background = bg }
  if (R) R.pages = {}
  const r = R?.view.renderer; if (!r) return
  r.setAttribute('margin', '34px')
  r.setAttribute('gap', look('margin') + '%')
  r.setAttribute('max-inline-size', '680px')
  r.setAttribute('max-column-count', prefs.spread ? 2 : 1)
  r.toggleAttribute('animated', prefs.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches)
  r.setStyles?.(css())
  voice.repaint()
}

export async function open(id) {
  const [buf, local] = await Promise.all([idb.get('files', id), idb.get('local', id)])
  if (!buf || !local) throw new Error('That book is not on this device.')
  const view = document.createElement('foliate-view')
  const cum = [0]; for (const n of local.words) cum.push(cum.at(-1) + n)
  R = { id, view, local, cum, at: null, input: 0, turn: now(), jumped: null, ready: false, seen: 0, sel: null, mark: null, pages: {} }
  el.hidden = false; document.body.classList.add('reading'); el.classList.remove('chrome')
  $('#r-name').textContent = book(id).meta.title
  $('#r-stage').replaceChildren(view)
  $('#r-load').hidden = false
  paint()
  try {
    await view.open(new File([buf], 'book.epub', { type: 'application/epub+zip' }))
    if (!local.em) { const em = await measure(view, local); if (em) { local.em = em; await idb.set('local', id, local) } if (!R) return }
    wire(view)
    paint()
    if (anytime(book(id))) { await itemize(); if (!R) return }
    const pos = book(id).pos
    await view.init({ lastLocation: pos?.cfi, showTextStart: !pos?.cfi })
    if (!R) return
    if (!R.at) { await view.goToFraction(0) }
  } catch (e) { console.error(e); close(); throw new Error('This book could not be opened.') }
  if (!R) return
  R.ready = true; R.turn = now(); stayAwake()
  $('#r-load').hidden = true
  const b = book(id)
  b.opened = { at: now() }
  if (status(b) === 'unread') setStatus(b, 'reading'); else save()
  R.lastPage = Math.max(0, ...(view.book.pageList ?? []).map(p => /^\d+$/.test(p.label?.trim()) ? +p.label : 0))
  drawTicks(); show()
  view.renderer.focusView?.()
}

export async function close() {
  if (!R) return
  voice.stop(true); menu(false); trivia.leave(); clearTimeout(frames)
  settle(0)
  const r = R; R = null; sleepy(); showBack()
  try { r.view.close() } catch {}
  r.view.remove(); hideSel(); closeSheet()
  el.hidden = true; document.body.classList.remove('reading')
  document.documentElement.style.background = document.body.style.background = ''
  await persist(); onClose()
}

// ---- keeping the screen on
// Held while a page is being read, and let go once nobody has touched the page for a while,
// so a phone left on the nightstand still goes to sleep.
let lock = null, asking = false, idle
async function stayAwake() {
  clearTimeout(idle)
  if (!R || !prefs.awake || !navigator.wakeLock) return sleepy()
  // listening means nobody touches the page, so it stays lit unless a sleep timer is running
  if (prefs.awake < 999 && !(voice.playing() && !voice.napping())) idle = setTimeout(sleepy, prefs.awake * 60000)
  if (lock || asking || document.hidden) return
  asking = true
  try {
    const l = await navigator.wakeLock.request('screen')
    lock = l; l.addEventListener('release', () => { if (lock === l) lock = null })
    if (!R || !prefs.awake) sleepy()
  } catch {}   // refused, for example in Low Power Mode: the next tap asks again
  asking = false
}
function sleepy() { clearTimeout(idle); const l = lock; lock = null; l?.release().catch(() => {}) }

// ---- turning pages
const touch = () => { if (R) { R.input = now(); stayAwake() } }
function next() { touch(); if (lastPage()) return finish(); R.view.goRight() }
function prev() { touch(); R.view.goLeft() }
const lastPage = () => R.at && R.at.to >= R.cum.at(-1) - 1
const inStory = () => R.at.from < R.local.story

function wire(view) {
  view.renderer.addEventListener('relocate', e => { R && (R.raw = e.detail) }, true)
  view.addEventListener('relocate', e => moved(e.detail))
  view.addEventListener('load', ({ detail: { doc, index } }) => {
    let down = null
    prepare(doc, view)
    doc.addEventListener('touchstart', touch, { passive: true })
    doc.addEventListener('touchend', touch, { passive: true })
    doc.addEventListener('pointerdown', e => { down = [e.screenX, e.screenY, now(), !!R?.sel] })
    // tapping a highlight comes before anything else a tap could mean
    doc.addEventListener('click', e => {
      if (!R || doc.getSelection()?.isCollapsed === false) return
      if (R.mark) { e.preventDefault(); e.stopImmediatePropagation(); return hideSel() }
      if (e.target.closest?.('a[href]') || (down && Math.hypot(e.screenX - down[0], e.screenY - down[1]) > 10)) return
      const m = hit(doc, index, e.clientX, e.clientY)
      if (m) { e.preventDefault(); e.stopImmediatePropagation(); touchMark(m, doc, index) }
    }, true)
    // the outer edges always turn the page, even where a link runs that wide
    doc.addEventListener('click', e => {
      const x = e.clientX + doc.defaultView.frameElement.getBoundingClientRect().left
      if (!R || doc.getSelection()?.isCollapsed === false || R.sel || (x > innerWidth * .1 && x < innerWidth * .9)) return
      if (down && Math.hypot(e.screenX - down[0], e.screenY - down[1]) > 10) return
      e.preventDefault(); e.stopImmediatePropagation(); settled(() => tap(x))
    }, true)
    doc.addEventListener('click', e => {
      if (e.target.closest?.('a[href]')) return
      const moved = down && Math.hypot(e.screenX - down[0], e.screenY - down[1]) > 10, held = down && now() - down[2] > 450, had = down?.[3]
      const x = e.clientX + doc.defaultView.frameElement.getBoundingClientRect().left
      settled(() => {
        if (!R) return
        if (moved || held || had || doc.getSelection()?.isCollapsed === false) return
        if (x >= innerWidth * .28 && x <= innerWidth * .72 && !el.classList.contains('chrome') && voice.tapped(doc, e.clientX, e.clientY)) return
        tap(x)
      })
    })
    doc.addEventListener('keydown', keys)
    wheel(doc)
    let t
    doc.addEventListener('selectionchange', () => {
      clearTimeout(t)
      t = setTimeout(() => {
        if (!R) return
        const s = doc.getSelection(); if (!s) return   // the page was swapped out meanwhile
        const text = s.toString().trim()
        if (s.isCollapsed || !text) { if (!R.mark) hideSel(); return }
        const range = toText(s.getRangeAt(0))
        R.sel = { text: text.slice(0, 2000), cfi: view.getCFI(index, range), doc }
        R.mark = overlapping(doc, index, range)
        showSel(range)
      }, 300)
    })
  })
  view.addEventListener('create-overlay', ({ detail: { index } }) => {
    for (const m of marks(R.id)) if (m.kind === 'highlight') { const r = view.resolveNavigation(m.cfi); if (r?.index === index) view.addAnnotation({ value: m.cfi, color: m.color }) }
  })
  view.addEventListener('draw-annotation', ({ detail: { draw, annotation } }) => draw(Overlayer.highlight, { color: COLORS[annotation.color] ?? COLORS.amber }))
  view.addEventListener('link', () => leap())
  view.addEventListener('external-link', e => { e.preventDefault(); window.open(e.detail.href_, '_blank', 'noopener') })
}
// Note which paragraphs are ordinary running text, going by the book's own styles, so the
// alignment setting can overrule those while centered and right-aligned lines stay put.
function prepare(doc, view) {
  const root = doc.documentElement, f = doc.defaultView.frameElement, was = f.style.display
  if (!root.lang && !root.getAttribute('xml:lang')) root.lang = [view.book.metadata?.language ?? 'en'].flat()[0] || 'en'   // hyphenation needs a language
  else if (!root.lang) root.lang = root.getAttribute('xml:lang')
  f.style.display = 'block'
  const run = [...doc.querySelectorAll('p,li,blockquote,dd,div')].filter(n => /^(justify|start|left|-webkit-auto|-webkit-left)$/.test(doc.defaultView.getComputedStyle(n).textAlign))
  for (const n of run) n.setAttribute('data-flow', '')
  f.style.display = was
}
// highlights in this section, with where they are on the page
const placed = (doc, index) => marks(R.id).filter(m => m.kind === 'highlight').flatMap(m => {
  try { const r = R.view.resolveNavigation(m.cfi); return r?.index === index ? [[m, r.anchor(doc)]] : [] } catch { return [] }
})
const hit = (doc, index, x, y) => placed(doc, index).findLast(([, r]) => [...r.getClientRects()].some(b => x >= b.left - 4 && x <= b.right + 4 && y >= b.top - 5 && y <= b.bottom + 5))?.[0] ?? null
const overlapping = (doc, index, range) => placed(doc, index).findLast(([, r]) => range.compareBoundaryPoints(Range.END_TO_START, r) < 0 && range.compareBoundaryPoints(Range.START_TO_END, r) > 0)?.[0] ?? null
// Lifting a finger makes the engine re-center the page on the next frame; act after that.
const settled = f => requestAnimationFrame(() => requestAnimationFrame(() => { if (R) f() }))
let wheelAt = 0
function wheel(t) {
  t.addEventListener('wheel', e => {
    if (!R || e.ctrlKey || now() - wheelAt < 420 || Math.max(Math.abs(e.deltaX), Math.abs(e.deltaY)) < 12) return
    wheelAt = now(); (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) > 0 ? next() : prev()
  }, { passive: true })
}
wheel($('#r-stage'))
function tap(x) {
  const w = innerWidth
  stayAwake()
  if (x < w * .28) prev(); else if (x > w * .72) next(); else { menu(false); el.classList.toggle('chrome') }
}
// taps outside the text itself: the margins, the page-edge strips and the footer
el.addEventListener('click', e => {
  if (!R || e.target.closest('button,input,#r-top,#r-scrub,#r-sel,#r-pills,#r-voice,#r-menu')) return
  if (R.mark || R.sel) return clearSel()
  tap(e.clientX)
})
function keys(e) {
  if (!R || document.querySelector('dialog[open]')) return
  // Command-F (Control-F elsewhere) searches the book. Globe-F and Control-Command-F are the Mac's own full screen keys.
  if (e.key.toLowerCase() === 'f' && !e.altKey && !e.shiftKey && (e.metaKey !== e.ctrlKey)) { e.preventDefault(); return search() }
  if (e.getModifierState?.('Fn') && e.key.length === 1) return
  if (e.metaKey || e.ctrlKey || e.altKey || /input|textarea|select/i.test(e.target.tagName ?? '')) return
  const k = e.key
  if (k === ' ' && voice.on()) { e.preventDefault(); return voice.toggle() }
  if (['ArrowRight', 'PageDown', ' ', 'ArrowDown'].includes(k) && !(k === ' ' && e.shiftKey)) next()
  else if (['ArrowLeft', 'PageUp', 'ArrowUp'].includes(k) || k === ' ') prev()
  else if (k === 'Escape' && trivia.showing()) trivia.hide()
  else if (k === 'Escape') R.sel ? clearSel() : close()
  else if (k === 'b') bookmark(); else if (k === 't') contents(); else if (k === 'n') openNote(R.id); else if (k === 'l') voice.on() ? voice.stop() : voice.start(); else if (k === '/') search()
  else return
  e.preventDefault()
}
addEventListener('keydown', keys)

// jumping around isn't reading: remember where we were and don't count the words
function leap() { if (!R?.at) return; touch(); settle(0); R.jumped = { cfi: R.at.cfi, pct: R.at.pct }; R.skip = true; R.seen = 0; showBack() }
// Shows for a few seconds after a jump, then only along with the other controls.
let fade
function showBack() {
  const b = $('#r-back'); clearTimeout(fade)
  b.hidden = !R?.jumped; b.classList.toggle('fresh', !!R?.jumped)
  if (R?.jumped) { b.textContent = anytime(book(R.id)) ? 'Back to where you were' : `Back to ${Math.round(R.jumped.pct * 100)}%`; fade = setTimeout(() => b.classList.remove('fresh'), 6000) }
}
async function go(target) { leap(); await R.view.goTo(target); el.classList.remove('chrome') }

// give credit for the time since the last page turn
function settle(words) {
  if (!R?.ready) return
  const secs = Math.min((now() - R.turn) / 1000, 180)
  R.turn = now()
  if (R.away) return
  if (credit(R.id, secs, words) ) { const n = streak(); toast(n > 1 ? `Daily goal met, ${n} days in a row` : 'Daily goal met'); trivia.maybe('goal') }
}
document.addEventListener('visibilitychange', () => {
  if (!R) return
  if (document.hidden) { settle(0); R.away = true; persist() } else { R.away = false; R.turn = now(); stayAwake() }
})

function moved(d) {
  if (!R) return
  const raw = R.raw ?? {}, i = raw.index ?? d.section?.current ?? 0, w = R.local.words[i] ?? 0
  const f = Math.max(0, Math.min(1, raw.fraction ?? 0)), size = raw.size ?? 0
  const from = R.cum[i] + f * w, to = R.cum[i] + Math.min(1, f + size) * w
  const old = R.at, p = Math.min(1, from / R.local.story)
  const listening = voice.playing()   // then the voice keeps the place and the time
  R.at = { from, to, pct: p, cfi: d.cfi, chapter: d.tocItem?.label?.trim() ?? '', page: d.pageItem?.label, index: i }
  if (listening && R.ready && old && raw.reason !== 'anchor' && (old.from !== from || old.index !== i)) { R.skip = false; voice.pageMoved() }
  else if (R.ready && now() - R.input < 3000 && old && (old.from !== from || old.index !== i)) {
    const step = from - old.from, jump = R.skip || Math.abs(step) > 2500
    R.skip = false
    if (!jump) settle(step > 0 ? step : 0); else { R.turn = now(); R.start = from }
    if (!jump && R.jumped && ++R.seen > 15) { R.jumped = null; R.seen = 0; showBack() }
    const b = book(R.id)
    b.pos = { cfi: d.cfi, pct: +p.toFixed(5), at: now() }
    save()
    if (trivia.showing()) trivia.hide()
    if (R.found && !jump && now() - R.found > 800) unframe()   // the page settling after the jump isn't a page turn
    if (!jump) { milestone(old.pct, p); passed(old.from, from); chapterEnd(old.from, from) }
  }
  show()
}
// Did this page turn finish a real chapter? Title pages and the like don't count.
function chapterEnd(a, z) {
  const t = R.local.ticks, i = t.findLastIndex(x => x[0] > a + 1 && x[0] <= z + 1)
  if (i > 0 && t[i][0] - t[i - 1][0] >= 300 && z < R.local.story) trivia.maybe('chapter')
}
// ---- Anytime books: the contents is a checklist
// Every entry that can be ticked: the innermost ones, leaving out covers, copyright pages and the like.
const SKIP = /^(cover|front ?cover|title ?page|half ?title|copyright.*|(table of )?contents|dedication|epigraph|frontispiece|acknowledge?ments?|about the (author|editor|publisher)s?|also by.*|(other )?(books|titles) by.*|praise.*|newsletter.*|index|credits|permissions|colophon|notes|bibliography)$/i
async function itemize() {
  const { local, cum, id } = R, bk = R.view.book
  if (!local.items) {
    const at = [], leaf = []
    const walk = async a => { for (const t of a ?? []) { let i; try { i = (await bk.resolveHref(t.href))?.index } catch {}; if (i != null) { at.push(i); if (!t.subitems?.length) leaf.push([t.href, i, t.label?.trim() ?? '']) } await walk(t.subitems) } }
    await walk(bk.toc)
    local.items = leaf.filter(([h, i, n], k) => !SKIP.test(n) && cum[i] < local.story && leaf.findIndex(x => x[0] === h) === k).map(([h, i]) => {
      const end = Math.min(local.story, cum[Math.min(...at.filter(x => x > i), cum.length - 1)])
      return { h, from: cum[i], end, alone: at.filter(x => x === i).length === 1 }   // sharing a file with others, there's no telling where it ends
    }).filter(x => x.end - x.from >= 30)
    if (await idb.get('local', id)) await idb.set('local', id, local)
  }
  const b = book(id); if (b.of?.v !== local.items.length) { b.of = { v: local.items.length, at: now() }; save() }
}
// Reading past the end of something ticks it, unless it was joined past the halfway point. Short pieces such as recipes are left to you.
function passed(a, z) {
  const b = R && book(R.id); if (!anytime(b)) return
  for (const x of R.local.items ?? []) if (x.alone && x.end > a + 1 && x.end <= z + 1 && x.end - x.from >= 300 && (R.start ?? 0) <= (x.from + x.end) / 2 && !ticked(b, x.h)) { tick(b, x.h, true); if (!voice.playing()) toast(readText(b)) }
}
function milestone(a, z) {
  if (anytime(book(R.id))) return
  const b = book(R.id), hit = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => n / 10).findLast(m => a < m && z >= m)
  if (!hit || (b.ms ?? 0) >= hit) return
  b.ms = hit; save()
  if (hit === 1) return finish()
  if (prefs.confetti) { confetti(hit === .5 ? 190 : 100); toast(hit === .5 ? 'Halfway there' : `${Math.round(hit * 100)}% done`) }
}

function finish() {
  if (!R) return
  const b = book(R.id)
  settle(0)
  if (anytime(b)) { const n = readText(b); passed(R.at.from, Infinity); if (readText(b) === n) toast('That’s the last page'); return }
  const first = status(b) !== 'finished', cards = trivia.totalOf(b)
  trivia.leave()
  if (first) { b.ms = 1; setStatus(b, 'finished') }
  if (first && prefs.confetti) setTimeout(() => confetti(260), 150)
  const mins = Object.values(b.secs ?? {}).reduce((x, y) => x + y, 0) / 60, up = queue()[0]
  sheet(`<h2>You finished it</h2><p class="lede">${esc(b.meta.title)}</p>
    <p class="mute">${mins >= 1 ? `${fmtMins(mins)} of reading in this app. ` : ''}${plural(b.meta.story, 'word')}.</p>
    <div class="stack">${up ? `<button class="btn" data-do="next">Start ${esc(up.meta.title)}</button>` : ''}
    <button class="btn ${up ? 'quiet' : ''}" data-do="home">Back to home</button>
    ${cards && prefs.trivia !== 'off' ? `<button class="btn quiet" data-do="cards">See all ${cards} trivia cards</button>` : ''}
    <button class="btn quiet" data-do="stay">Keep looking around</button>
    ${first ? '<button class="btn quiet" data-do="undo">I haven’t finished yet</button>' : ''}</div>`, {
    home: () => close(), cards: async () => { const id = R.id; await close(); document.dispatchEvent(new CustomEvent('open-notebook', { detail: id })) }, stay: () => closeSheet(), undo: () => { const b = book(R.id); b.ms = .9; setStatus(b, 'reading'); closeSheet() },
    next: async () => { await close(); document.dispatchEvent(new CustomEvent('open-book', { detail: up.id })) },
  })
}

// ---- what's on the page around the text
function drawTicks() {
  for (const t of document.querySelectorAll('.r-ticks')) t.innerHTML = R.local.ticks.map(([w]) => `<i style="left:${(w / R.local.story * 100).toFixed(2)}%"></i>`).join('')
}
function show() {
  if (!R?.at) return
  const { pct: p, from, chapter, page } = R.at, story = R.local.story
  el.style.setProperty('--p', p); el.style.setProperty('--dawn', dawn(p))
  const nextTick = R.local.ticks.find(t => t[0] > from + 1)?.[0] ?? story
  const m = Math.max(0, nextTick - from) / wpm()
  const [n, of] = chapterPages(), book_ = p < 1 ? `${fmtMins((story - from) / wpm())} left in the book` : 'You’ve reached the end'
  const any = anytime(book(R.id)), say = { none: '', pct: any ? '' : `${Math.floor(p * 100)}%`, chpage: `${n} / ${of}`, chleft: inStory() ? `${fmtMins(m)} left in chapter` : '', bookleft: any ? '' : book_, chapter: inStory() ? chapter : 'After the story', page: page ? `p. ${page}` : '' }
  for (const k of ['footL', 'footC', 'footR']) $('#r-' + k).textContent = say[prefs[k]] ?? ''
  $('#r-ch').textContent = say.chapter
  $('#r-chinfo').textContent = `Chapter: page ${n} of ${of}`
  $('#r-chleft').textContent = say.chleft ? `${fmtMins(m)} left` : ''
  $('#r-pct').textContent = any ? readText(book(R.id)) : `Book: ${say.pct}${page ? `, page ${page}${R.lastPage ? ` of ${R.lastPage}` : ''}` : ''}`
  $('#r-range').value = Math.round(p * 1000)
  $('#r-book').textContent = any ? '' : p < 1 ? `${fmtMins((story - from) / wpm())} left` : 'The end'
  $('#r-scrub').classList.remove('drag'); $('#r-scrub').style.cssText = ''
  $('#r-done').hidden = !(!any && status(book(R.id)) !== 'finished' && (R.at.to >= story - 1))
  const mk = here()
  $('#r-mark').setAttribute('aria-pressed', !!mk); $('#r-mark').setAttribute('aria-label', mk ? 'Remove bookmark' : 'Bookmark this page'); el.classList.toggle('marked', !!mk)
}
// Page x of y in the chapter. A chapter split over several files is counted exactly for the
// files already seen at this text size, and estimated from word counts for the rest.
function chapterPages() {
  const { cum, at: { index: i, from }, local: { words, ticks } } = R, size = R.raw?.size || 1, mine = Math.max(1, Math.round(1 / size))
  R.pages[i] = mine
  const start = ticks.findLast(t => t[0] <= cum[i])?.[0] ?? 0, end = ticks.find(t => t[0] > cum[i])?.[0] ?? (from < R.local.story ? R.local.story : cum.at(-1))
  // words on a typical page: learned from proper text, not from an illustration or title page
  if (mine > 2) R.per = words[i] / mine
  const per = Math.max(40, R.per ?? 170), count = j => R.pages[j] ?? Math.max(1, Math.ceil(words[j] / per))
  let before = 0, total = mine
  for (let j = i - 1; j >= 0 && cum[j] >= start && words[j]; j--) { before += count(j); total += count(j) }
  for (let j = i + 1; j < words.length && cum[j] < end; j++) if (words[j]) total += count(j)
  return [before + Math.min(mine, Math.round((R.raw?.fraction ?? 0) / size) + 1), total]
}
const here = () => marks(R.id).find(m => m.kind === 'bookmark' && m.pct >= R.at.pct - 1e-6 && m.pct * R.local.story < Math.max(R.at.to, R.at.from + 1))
function bookmark() {
  const m = here()
  if (m) return removeMark(m)   // offers Undo
  {
    let text = ''; try { text = R.view.lastLocation.range.toString().trim().replace(/\s+/g, ' ').slice(0, 140) } catch {}
    putMark({ book: R.id, kind: 'bookmark', cfi: R.at.cfi, pct: R.at.pct + 1e-7, chapter: R.at.chapter, text })
  }
  show()
}

// ---- highlighting
// Triple-clicks and some browsers select whole elements; pin the range to the words themselves.
function toText(r) {
  const root = r.commonAncestorContainer; if (root.nodeType === 3) return r
  const w = root.ownerDocument.createTreeWalker(root, 4), t = []
  while (w.nextNode()) if (r.intersectsNode(w.currentNode) && w.currentNode.data.trim()) t.push(w.currentNode)
  const a = t.find(n => n !== r.startContainer || r.startOffset < n.length), z = t.findLast(n => n !== r.endContainer || r.endOffset > 0)
  if (!a || !z) return r
  const o = root.ownerDocument.createRange()
  o.setStart(a, a === r.startContainer ? r.startOffset : 0); o.setEnd(z, z === r.endContainer ? r.endOffset : z.length)
  return o
}
const hideSel = () => { $('#r-sel').hidden = true; if (R) R.sel = R.mark = null }
function showSel(range) {
  const m = R.mark
  for (const b of document.querySelectorAll('#r-sel [data-color]')) b.setAttribute('aria-pressed', m?.color === b.dataset.color)
  $('#r-sel [data-a=del]').hidden = !m
  const bar = $('#r-sel')
  bar.hidden = false; el.classList.remove('chrome')
  // The bar sits below the text. If the selection reaches down that far, it moves to the top
  // instead, unless the selection starts up there too.
  let high = false
  if (range) {
    const f = range.startContainer.ownerDocument.defaultView.frameElement.getBoundingClientRect()
    const seen = [...range.getClientRects()].filter(b => b.width && b.right + f.left > 24 && b.left + f.left < innerWidth - 24)   // not the neighboring pages, which start just off screen
    const top = Math.min(...seen.map(b => b.top + f.top)), end = Math.max(...seen.map(b => b.bottom + f.top))
    bar.classList.remove('high')
    high = end > bar.getBoundingClientRect().top - 44 && top > 170
  }
  bar.classList.toggle('high', high)
}
function touchMark(m, doc, index) { R.sel = null; R.mark = m; showSel(placed(doc, index).find(x => x[0].id === m.id)?.[1]) }
function recolor(m, color) { m = putMark({ ...m, color }); R?.view.addAnnotation({ value: m.cfi, color }); return m }
export function removeMark(m) {
  dropMark(m.id)
  if (R?.id === m.book && m.kind === 'highlight') R.view.deleteAnnotation({ value: m.cfi })
  if (R) show()
  toast(m.kind === 'highlight' ? 'Highlight removed' : 'Bookmark removed', 'Undo', () => {
    putMark({ ...m }); if (R?.id === m.book) { if (m.kind === 'highlight') R.view.addAnnotation({ value: m.cfi, color: m.color }); show() }
  })
}
const clearSel = () => { R?.view.deselect(); hideSel() }
const where = (chapter, p) => `${chapter ? chapter + ', ' : ''}${Math.floor(p * 100)}%`
function toNote(text, chapter, p) { const id = R.id; touch(); clearSel(); openNote(id, { add: { text, where: where(chapter, p) } }) }
function highlight(color) {
  const s = R?.sel; if (!s) return
  touch()
  const m = putMark({ book: R.id, kind: 'highlight', cfi: s.cfi, pct: R.at.pct, chapter: R.at.chapter, text: s.text, color, note: '' })
  R.view.addAnnotation({ value: m.cfi, color }); clearSel()
}
export function editMark(m) {
  sheet(`<h2>Highlight</h2><blockquote style="--c:${COLORS[m.color]}">${esc(m.text)}</blockquote>
    <div class="swatches">${Object.entries(COLORS).map(([k, c]) => `<button data-do="color" data-v="${k}" style="--c:${c}" aria-label="${k}" aria-pressed="${k === m.color}"></button>`).join('')}</div>
    <label class="field">Note<textarea id="note" rows="4">${esc(m.note)}</textarea></label>
    <div class="row"><button class="btn" data-do="ok">Save note</button><button class="btn quiet" data-do="copy">Copy</button><button class="btn quiet danger" data-do="del">Remove highlight</button></div>`, {
    color: b => { m = putMark({ ...m, color: b.dataset.v, note: $('#note').value }); if (R) R.view.addAnnotation({ value: m.cfi, color: m.color }); document.querySelectorAll('.swatches button').forEach(x => x.setAttribute('aria-pressed', x === b)) },
    ok: () => { putMark({ ...m, note: $('#note').value.trim() }); closeSheet() },
    copy: () => copy(m.text), del: () => { closeSheet(); removeMark(m) },
  })
}
export const copy = t => navigator.clipboard?.writeText(t).then(() => toast('Copied'), () => toast('Copying was blocked by the browser'))

// ---- contents and marks
// An Anytime book opens here, with the page it was left at one tap away.
export const openContents = () => { if (R?.view.book.toc?.length) contents('chapters', true) }
function contents(tab = 'chapters', opening) {
  const b = book(R.id), any = anytime(b), can = new Set(any ? R.local.items?.map(x => x.h) : []), left = any && opening && b.pos?.cfi
  const flat = []; const walk = (a, d) => a?.forEach(t => { flat.push({ ...t, d }); walk(t.subitems, d + 1) }); walk(R.view.book.toc, 0)
  const curLabel = R.at.chapter
  const ch = flat.map((t, i) => `<li${any ? ' class="any"' : ''}>${can.has(t.href) ? `<button class="chk" data-do="tick" data-v="${i}" role="checkbox" aria-checked="${ticked(b, t.href)}" aria-label="Read: ${esc(t.label?.trim())}"></button>` : any ? '<span class="chk"></span>' : ''}<button class="toc" data-do="href" data-v="${i}" style="padding-left:${t.d * 18 + 4}px" ${t.label?.trim() === curLabel ? 'aria-current="true"' : ''}><span>${esc(t.label?.trim() || 'Untitled')}</span><i></i></button></li>`).join('')
  const mk = marks(R.id).map(m => `<li class="two"><button data-do="mark" data-v="${m.id}"><span class="mk" style="--c:${COLORS[m.color] ?? 'var(--mute)'}">${esc(m.text || 'Bookmark')}</span>${m.note ? `<em>${esc(m.note)}</em>` : ''}<small>${m.kind === 'bookmark' ? 'Bookmark' : 'Highlight'} at ${Math.round(m.pct * 100)}%${m.chapter ? ', ' + esc(m.chapter) : ''}</small></button><button class="rm" data-do="rm" data-v="${m.id}">Remove</button></li>`).join('')
  sheet(`<div class="tabs stick" role="tablist">${[['chapters', 'Chapters'], ['marks', 'Marks']].map(([k, n]) => `<button role="tab" data-do="tab" data-v="${k}" aria-selected="${k === tab}">${n}</button>`).join('')}</div>
    <div data-tab="chapters">${any ? `<div class="anyhead">${left ? '<button class="btn" data-do="resume">Pick up where you left off</button>' : ''}<p id="anyread" class="mute">${readText(b)}</p></div>` : ''}<ul class="list">${ch || '<li class="mute">This book has no table of contents.</li>'}</ul></div>
    <div data-tab="marks"><ul class="list">${mk || '<li class="mute">Nothing marked yet. Select some text to highlight it, or tap the middle of the page and then the ribbon to bookmark it.</li>'}</ul></div>`, {
    tab: b => { setTab(b.dataset.v); $('#sheet-body').scrollTop = 0 },
    href: b => { closeSheet(); go(flat[b.dataset.v].href) }, resume: () => closeSheet(),
    tick: x => { const h = flat[x.dataset.v].href, on = !ticked(book(R.id), h); tick(book(R.id), h, on); for (const y of document.querySelectorAll('#sheet-body [data-do=tick]')) if (flat[y.dataset.v].href === h) y.setAttribute('aria-checked', on); $('#anyread').textContent = readText(book(R.id)); show() },
    mark: b => { closeSheet(); go(S.marks[b.dataset.v].cfi) },
    rm: b => { removeMark(S.marks[b.dataset.v]); b.closest('li').remove() },
  }, { wide: true })
  const setTab = k => { document.querySelectorAll('#sheet-body [data-tab]').forEach(x => x.hidden = x.dataset.tab !== k); document.querySelectorAll('.tabs button').forEach(x => x.setAttribute('aria-selected', x.dataset.v === k)) }
  setTab(tab)
  const c = $('.list [aria-current]'), sb = $('#sheet-body')
  if (tab === 'chapters' && c && !opening) sb.scrollTop = c.offsetTop - sb.clientHeight / 2
  const spots = [...document.querySelectorAll('.toc i')]
  starts(flat).then(l => l?.forEach((t, i) => { if (spots[i]) spots[i].textContent = any && /%/.test(t) ? '' : t }), e => console.error(e))
}

// Where each chapter begins: the page number when the book carries page numbers, otherwise a
// percentage. Worked out the first time a book's contents are opened, then remembered.
async function starts(flat) {
  const { id, local, cum } = R, bk = R.view.book
  if (local.starts?.length === flat.length) return local.starts
  const place = async href => { try { const r = await bk.resolveHref(href); return r && r.index >= 0 ? r : null } catch { return null } }
  const items = await Promise.all(flat.map(t => t.href ? place(t.href) : null)), pages = {}
  for (const p of bk.pageList ?? []) { const r = await place(p.href); if (r) (pages[r.index] ??= []).push({ label: p.label?.trim(), r }) }
  const out = Array(flat.length).fill('')
  let before = ''   // the last page number seen in earlier sections
  for (let i = 0; i < bk.sections.length; i++) {
    const mine = items.flatMap((r, n) => r?.index === i ? [n] : []), marks = pages[i] ?? []
    if (mine.length) {
      let doc; try { doc = await bk.sections[i].createDocument() } catch { continue }
      const at = r => {
        let n; try { n = r.anchor?.(doc) } catch {}
        if (n?.startContainer) n = n.startContainer
        if (!n?.nodeType || !doc.body?.contains(n) || n === doc.body) return 0
        const g = doc.createRange(); g.setStart(doc.body, 0); g.setEndBefore(n); return words(g.toString())
      }
      const spots = marks.map(m => [at(m.r), m.label])
      for (const n of mine) {
        const w = at(items[n])
        // a page marker often sits just after the heading it belongs to
        const label = spots.findLast(s => s[0] <= w + 25)?.[1] ?? before
        out[n] = bk.pageList?.length ? label : `${Math.floor(Math.min(1, (cum[i] + w) / local.story) * 100)}%`
      }
    }
    if (marks.length) before = marks.at(-1).label
  }
  local.starts = out
  if (await idb.get('files', id)) await idb.set('local', id, local)
  return out
}

// ---- search
// Found words are framed on the page. The frames go when you're back to reading: after a moment if you followed one
// (long enough to spot it) or on the next page turn, and at once if you didn't.
let frames
function unframe(wait = 0) {
  clearTimeout(frames); const v = R?.view
  if (wait) frames = setTimeout(unframe, wait); else if (v) { v.clearSearch(); R.found = 0 }
}
function search() {
  let run = 0, hit = false
  clearTimeout(frames)
  sheet(`<div class="stick"><form data-submit="find" class="row"><input id="find" type="search" placeholder="Search this book" aria-label="Search this book" enterkeyhint="search"><button class="btn">Search</button></form></div><p id="found" class="mute" role="status"></p><ul class="list" id="hits"></ul>`, {
    hit: async b => { hit = true; closeSheet(); await go(b.dataset.v); if (!R) return; R.found = now(); unframe(2500) },
    find: async () => {
      const q = $('#find').value.trim(), me = ++run; if (!q) return
      $('#hits').innerHTML = ''; $('#found').textContent = 'Searching…'; let n = 0
      for await (const r of R.view.search({ query: q, draw: Overlayer.outline, drawOptions: { color: COLORS.rose } })) {
        if (me !== run || !R || !$('#hits')) return
        if (r.subitems) { for (const s of r.subitems) if (++n <= 300) $('#hits').insertAdjacentHTML('beforeend', `<li><button data-do="hit" data-v="${esc(s.cfi)}"><span>${esc(s.excerpt.pre)}<mark>${esc(s.excerpt.match)}</mark>${esc(s.excerpt.post)}</span><small>${esc(r.label)}</small></button></li>`); $('#found').textContent = `${plural(n, 'match').replace('matchs', 'matches')} so far` }
      }
      $('#found').textContent = n ? `${n} ${n === 1 ? 'match' : 'matches'}${n > 300 ? ', showing the first 300' : ''}` : `No matches for “${q}”.`
    },
  }, { wide: true })
  $('#find').focus()
  document.querySelector('#sheet').addEventListener('close', () => { run++; if (!hit) unframe() }, { once: true })
}

// ---- type and theme
const INFO = { none: 'Nothing', pct: 'Percent of book', chpage: 'Page in chapter', chleft: 'Time left in chapter', bookleft: 'Time left in book', chapter: 'Chapter name', page: 'Page in book' }
export function appearance() {
  const sw = Object.entries(THEMES).map(([k, [n, bg, fg]]) => `<button data-do="theme" data-v="${k}" style="background:${bg};color:${fg}" aria-pressed="${prefs.theme === k}"><b>Aa</b>${n}</button>`).join('')
  // Opened from a book, the text settings are that book's own. Opened from Settings, they're for every book without its own.
  const id = R?.id, set = (k, v) => { if (id) { looks[id] ??= Object.fromEntries(LOOK.map(x => [x, prefs[x]])); looks[id][k] = v; saveLooks(); own() } else prefs[k] = v; apply() }
  const some = Object.keys(looks).filter(x => book(x)).length
  const own = () => { $('#own').innerHTML = id ? `<p class="mute">${looks[id] ? `Only for ${esc(book(id).meta.title)}.` : `Changes here are only for ${esc(book(id).meta.title)}.`}</p>${looks[id] ? '<div class="row"><button class="btn quiet" data-do="every">Use in every book</button><button class="btn quiet" data-do="usual">Back to my usual</button></div>' : ''}`
    : `<p class="mute">For every book that doesn’t have its own settings.${some ? ` ${some === 1 ? 'One book has its' : some + ' books have their'} own.` : ' To set one book differently, open it and choose Appearance there.'}</p>` }
  const step = (k, n, v) => `<div class="setting"><span>${n}</span><span class="stepper"><button data-do="step" data-k="${k}" data-v="-1" aria-label="Less ${n.toLowerCase()}">−</button><output id="o-${k}">${v}</output><button data-do="step" data-k="${k}" data-v="1" aria-label="More ${n.toLowerCase()}">+</button></span></div>`
  const tog = (k, n) => `<label class="setting"><span>${n}</span><input type="checkbox" class="switch" data-change="tog" data-k="${k}" ${(LOOK.includes(k) ? look(k) : prefs[k]) ? 'checked' : ''}></label>`
  const pick = (k, n, o) => `<label class="setting"><span>${n}</span><select data-change="pick" data-k="${k}">${Object.entries(o).map(([v, t]) => `<option value="${v}" ${String(LOOK.includes(k) ? look(k) : prefs[k]) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`
  const names = Object.fromEntries(Object.entries(THEMES).map(([k, [n]]) => [k, n]))
  const L = { size: v => v + ' px', leading: v => v.toFixed(1), margin: v => ({ 3: 'Slim', 5: 'Snug', 7: 'Normal', 9: 'Roomy', 11: 'Wide' }[v]) }
  const B = { size: [13, 34, 1], leading: [1.2, 2.2, .1], margin: [3, 11, 2] }
  const again = () => { apply(); const y = $('#sheet').scrollTop; appearance(); $('#sheet').scrollTop = y }
  const apply = () => { savePrefs(); paint(); show(); $('#modes').hidden = prefs.theme !== 'auto' }
  sheet(`<h2>Appearance</h2><div class="themes">${sw}</div>
    <label class="setting"><span>Match the system’s light or dark mode</span><input type="checkbox" class="switch" data-change="auto" ${prefs.theme === 'auto' ? 'checked' : ''}></label>
    <div id="modes" ${prefs.theme === 'auto' ? '' : 'hidden'}>${pick('light', 'In light mode', names)}${pick('dark', 'In dark mode', names)}</div>
    <h3>Text</h3><div id="own"></div>
    <label class="setting"><span>Typeface</span><select data-change="font">${Object.entries(FONTS).map(([k, [n]]) => `<option value="${k}" ${look('font') === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    ${step('size', 'Text size', L.size(look('size')))}${step('leading', 'Line spacing', L.leading(look('leading')))}${step('margin', 'Margins', L.margin(look('margin')))}
    ${pick('align', 'Text alignment', { justify: 'Justified', left: 'Left', book: "Publisher's own" })}${tog('hyphens', 'Hyphenate long words')}
    <h3>Always on the page</h3><p class="mute">Everything else appears when you tap the middle of the page.</p>
    ${pick('footL', 'Bottom left', INFO)}${pick('footC', 'Bottom middle', INFO)}${pick('footR', 'Bottom right', INFO)}${tog('bar', 'Progress bar')}${tog('edges', 'Page edges')}
    <h3>Pages</h3>${tog('spread', 'Two pages side by side on wide screens')}${tog('animate', 'Slide between pages')}${navigator.wakeLock ? pick('awake', 'Keep the screen on', { 0: 'Don’t', 5: '5 min a page', 10: '10 min a page', 20: '20 min a page', 999: 'While a book is open' }) : ''}${tog('confetti', 'Confetti every 10%')}`, {
    theme: b => { prefs.theme = b.dataset.v; apply(); document.querySelectorAll('.themes button').forEach(x => x.setAttribute('aria-pressed', x === b)); $('[data-change=auto]').checked = false },
    auto: i => { prefs.theme = i.checked ? 'auto' : theme(); apply(); document.querySelectorAll('.themes button').forEach(x => x.setAttribute('aria-pressed', x.dataset.v === prefs.theme)) },
    pick: i => { if (LOOK.includes(i.dataset.k)) return set(i.dataset.k, i.value); prefs[i.dataset.k] = i.dataset.k === 'awake' ? +i.value : i.value; apply(); stayAwake() },
    font: i => set('font', i.value), tog: i => { if (LOOK.includes(i.dataset.k)) return set(i.dataset.k, i.checked); prefs[i.dataset.k] = i.checked; apply() },
    step: b => { const k = b.dataset.k, [lo, hi, s] = B[k]; const v = +Math.max(lo, Math.min(hi, look(k) + s * b.dataset.v)).toFixed(1); $('#o-' + k).textContent = L[k](v); set(k, v) },
    usual: () => { delete looks[id]; saveLooks(); again() },
    every: () => {
      const was = Object.fromEntries(LOOK.map(k => [k, prefs[k]])), all = { ...looks }
      Object.assign(prefs, looks[id]); for (const k in looks) delete looks[k]; saveLooks(); again()
      toast('Every book now uses these settings', 'Undo', () => { Object.assign(prefs, was); Object.assign(looks, all); saveLooks(); savePrefs(); if ($('#sheet').open) again(); else if (R) { paint(); show() } })
    },
  }, { clear: true })
  own()
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (R) paint() })

// after a sync, offer to jump if another device is ahead
export function pulled() {
  if (!R?.ready || !R.at) return
  const pos = book(R.id)?.pos
  if (pos && pos.cfi !== R.at.cfi && pos.at !== R.own && !voice.playing() && pos.at > R.input && Math.abs(pos.pct - R.at.pct) > .002)
    toast(`Another device is at ${Math.floor(pos.pct * 100)}%`, 'Go there', () => go(pos.cfi))
}

$('#r-close').onclick = () => close()
$('#r-toc').onclick = () => contents()
$('#r-find').onclick = () => search()
$('#r-note').onclick = () => openNote(R.id)
$('#r-aa').onclick = () => appearance()
$('#r-ear').onclick = () => listen()
const listen = () => { menu(false); voice.on() ? voice.stop() : voice.start() }
function menu(open) { $('#r-menu').hidden = !open; $('#r-more').setAttribute('aria-expanded', !!open); $('#r-menu [data-m=listen]').lastChild.data = voice.on() ? 'Stop listening' : 'Listen'; if (open) $('#r-menu button').focus({ preventScroll: true }) }
$('#r-more').onclick = () => menu($('#r-menu').hidden)
$('#r-menu').onclick = e => { const m = e.target.closest('[data-m]')?.dataset.m; if (m === 'listen') listen(); else if (m) { menu(false); appearance() } }
voice.attach({ R: () => R, paint: () => paint(), awake: () => stayAwake(), milestone: (a, z) => milestone(a, z), finish: () => finish(), passed: (a, z) => passed(a, z), chapter: () => trivia.maybe('chapter'), goal: () => trivia.maybe('goal'), quiet: () => trivia.bring() })
trivia.attach({ id: () => R?.id, busy: () => voice.playing() || !!R?.sel || !!document.querySelector('#sheet').open })
document.querySelector('#sheet').addEventListener('close', () => trivia.bring())
$('#r-mark').onclick = () => bookmark()
$('#r-done').onclick = () => finish()
$('#r-back').onclick = async () => { const j = R?.jumped; if (!j) return; R.jumped = null; R.skip = true; touch(); await R.view.goTo(j.cfi); showBack() }
// while dragging, the bar follows the thumb and the top line names the chapter you'd land in
$('#r-range').oninput = e => {
  if (!R) return
  const f = e.target.value / 1000, s = $('#r-scrub')
  s.classList.add('drag'); s.style.setProperty('--p', f); s.style.setProperty('--dawn', dawn(f))
  $('#r-chinfo').textContent = R.local.ticks.findLast(t => t[0] <= f * R.local.story + 1)?.[1] || 'Start'
  $('#r-chleft').textContent = `Go to ${Math.round(f * 100)}%`
}
for (const t of ['pointerup', 'touchend']) $('#r-range').addEventListener(t, () => setTimeout(show, 700))
$('#r-range').onchange = e => {
  const w = Math.min(e.target.value / 1000 * R.local.story, R.local.story - 1)
  let i = R.cum.findLastIndex(c => c <= w); i = Math.min(i, R.local.words.length - 1)
  const f = R.local.words[i] ? (w - R.cum[i]) / R.local.words[i] : 0
  leap(); R.view.renderer.goTo({ index: i, anchor: f })
}
$('#r-sel').addEventListener('pointerdown', e => e.preventDefault())
$('#r-sel').addEventListener('click', e => {
  const b = e.target.closest('button'), m = R?.mark; if (!b || !(R?.sel || m)) return
  if (m) {   // an existing highlight
    if (b.dataset.color) recolor(m, b.dataset.color)
    else if (b.dataset.a === 'note') return toNote(m.text, m.chapter, m.pct)
    else if (b.dataset.a === 'copy') copy(m.text)
    else if (b.dataset.a === 'del') removeMark(m)
    return clearSel()
  }
  if (b.dataset.color) highlight(b.dataset.color)
  else if (b.dataset.a === 'note') toNote(R.sel.text, R.at.chapter, R.at.pct)
  else if (b.dataset.a === 'copy') { copy(R.sel.text); clearSel() }
})
export const jump = cfi => { if (R) return go(cfi) }
