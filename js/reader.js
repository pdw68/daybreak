import '../vendor/foliate/view.js'
import { Overlayer } from '../vendor/foliate/overlayer.js'
import { S, idb, book, now, save, persist, prefs, savePrefs, marks, putMark, dropMark, credit, wpm, status, setStatus, pct as bookPct, esc, fmtMins, plural, dawn, queue, streak, lastOpened } from './store.js'
import { confetti } from './confetti.js'
import { sheet, toast, closeSheet } from './ui.js'

export const THEMES = {
  paper: ['Paper', '#fbfaf6', '#22201d'], sepia: ['Sepia', '#f1e6d0', '#43341f'], sage: ['Sage', '#e2eadf', '#23301f'], mist: ['Mist', '#e6ebf1', '#1f2933'],
  slate: ['Slate', '#2a2e35', '#dcdcd6'], dusk: ['Dusk', '#241f33', '#e0d8e6'], ember: ['Ember', '#2a1f1a', '#e8d6bf'], black: ['Black', '#000000', '#b9b6b0'],
}
export const FONTS = {
  literata: ['Literata', "'Literata', Georgia, serif"], newyork: ['New York', "ui-serif, 'New York', 'Iowan Old Style', Georgia, serif"], georgia: ['Georgia', 'Georgia, serif'],
  atkinson: ['Atkinson Hyperlegible', "'Atkinson', system-ui, sans-serif"], system: ['System sans', 'system-ui, -apple-system, sans-serif'], book: ["Publisher's own", ''],
}
export const COLORS = { amber: '#f5b63f', rose: '#ee6f93', violet: '#9d7be0', blue: '#5aa2ee' }

const $ = q => document.querySelector(q)
const el = $('#reader')
const fontURL = f => new URL('../fonts/' + f, import.meta.url).href
const FACES = [['Literata', 'normal', 'literata'], ['Literata', 'italic', 'literata-italic'], ['Atkinson', 'normal', 'atkinson'], ['Atkinson', 'italic', 'atkinson-italic']]
  .map(([n, s, f]) => `@font-face{font-family:'${n}';font-style:${s};font-weight:200 900;src:url('${fontURL(f + '.woff2')}') format('woff2')}`).join('')

let R = null          // the open book
let onClose = () => {}
export const whenClosed = f => onClose = f
export const isOpen = () => !!R
export const theme = () => prefs.theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dusk' : 'paper') : prefs.theme

function css() {
  const [, bg, fg] = THEMES[theme()], fam = FONTS[prefs.font][1], dark = parseInt(bg.slice(1, 3), 16) < 128
  return [`${FACES} html{font-size:${prefs.size}px}`, `
    html{color-scheme:${dark ? 'dark' : 'light'};background:none!important;color:${fg}!important;}
    body{background:none!important;color:${fg}!important;font-size:1rem!important;-webkit-text-size-adjust:none;text-size-adjust:none}
    ${fam ? `body,body :not(pre,code,kbd,samp,pre *,svg *){font-family:${fam}!important}` : ''}
    p,li,blockquote,dd,div{line-height:${prefs.leading}!important}
    p,li,blockquote,dd{text-align:${prefs.justify ? 'justify' : 'start'};-webkit-hyphens:${prefs.justify ? 'auto' : 'manual'};hyphens:${prefs.justify ? 'auto' : 'manual'};hanging-punctuation:allow-end last;widows:2;orphans:2}
    [align="center"],[style*="center"]{text-align:center}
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
  if (R) $('meta[name=theme-color]').content = bg
  const r = R?.view.renderer; if (!r) return
  r.setAttribute('margin', '34px')
  r.setAttribute('gap', prefs.margin + '%')
  r.setAttribute('max-inline-size', '680px')
  r.setAttribute('max-column-count', prefs.spread ? 2 : 1)
  r.toggleAttribute('animated', prefs.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches)
  r.setStyles?.(css())
}

export async function open(id) {
  const [buf, local] = await Promise.all([idb.get('files', id), idb.get('local', id)])
  if (!buf || !local) throw new Error('That book is not on this device.')
  const view = document.createElement('foliate-view')
  const cum = [0]; for (const n of local.words) cum.push(cum.at(-1) + n)
  R = { id, view, local, cum, at: null, input: 0, turn: now(), jumped: null, ready: false, seen: 0, sel: null }
  el.hidden = false; document.body.classList.add('reading'); el.classList.remove('chrome')
  $('#r-title').textContent = book(id).meta.title
  $('#r-stage').replaceChildren(view)
  $('#r-load').hidden = false
  paint()
  try {
    await view.open(new File([buf], 'book.epub', { type: 'application/epub+zip' }))
    wire(view)
    paint()
    const pos = book(id).pos
    await view.init({ lastLocation: pos?.cfi, showTextStart: !pos?.cfi })
    if (!R) return
    if (!R.at) { await view.goToFraction(0) }
  } catch (e) { console.error(e); close(); throw new Error('This book could not be opened.') }
  if (!R) return
  R.ready = true; R.turn = now()
  $('#r-load').hidden = true
  const b = book(id)
  b.opened = { at: now() }
  if (status(b) === 'unread') setStatus(b, 'reading'); else save()
  drawTicks(); show()
  view.renderer.focusView?.()
}

export async function close() {
  if (!R) return
  settle(0)
  const r = R; R = null
  try { r.view.close() } catch {}
  r.view.remove(); hideSel(); closeSheet()
  el.hidden = true; document.body.classList.remove('reading')
  await persist(); onClose()
}

// ---- turning pages
const touch = () => { if (R) R.input = now() }
function next() { touch(); if (lastPage()) return finish(); R.view.goRight() }
function prev() { touch(); R.view.goLeft() }
const lastPage = () => R.at && R.at.to >= R.cum.at(-1) - 1
const inStory = () => R.at.from < R.local.story

function wire(view) {
  view.renderer.addEventListener('relocate', e => { R && (R.raw = e.detail) }, true)
  view.addEventListener('relocate', e => moved(e.detail))
  view.addEventListener('load', ({ detail: { doc, index } }) => {
    let down = null
    doc.addEventListener('touchstart', touch, { passive: true })
    doc.addEventListener('touchend', touch, { passive: true })
    doc.addEventListener('pointerdown', e => { down = [e.screenX, e.screenY, now(), !!R?.sel] })
    // the outer edges always turn the page, even where a link runs that wide
    doc.addEventListener('click', e => {
      const x = e.clientX + doc.defaultView.frameElement.getBoundingClientRect().left
      if (!R || !doc.getSelection().isCollapsed || R.sel || (x > innerWidth * .1 && x < innerWidth * .9)) return
      if (down && Math.hypot(e.screenX - down[0], e.screenY - down[1]) > 10) return
      e.preventDefault(); e.stopImmediatePropagation(); tap(x)
    }, true)
    doc.addEventListener('click', e => {
      if (e.target.closest?.('a[href]')) return
      const moved = down && Math.hypot(e.screenX - down[0], e.screenY - down[1]) > 10, held = down && now() - down[2] > 450, had = down?.[3]
      const x = e.clientX + doc.defaultView.frameElement.getBoundingClientRect().left
      setTimeout(() => {
        if (!R || R.hit) { if (R) R.hit = false; return }
        if (moved || held || had || !doc.getSelection().isCollapsed) return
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
        const s = doc.getSelection(), text = s.toString().trim()
        if (s.isCollapsed || !text) return hideSel()
        const range = toText(s.getRangeAt(0))
        R.sel = { text: text.slice(0, 2000), cfi: view.getCFI(index, range), doc }
        $('#r-sel').hidden = false; el.classList.remove('chrome')
      }, 300)
    })
  })
  view.addEventListener('create-overlay', ({ detail: { index } }) => {
    for (const m of marks(R.id)) if (m.kind === 'highlight') { const r = view.resolveNavigation(m.cfi); if (r?.index === index) view.addAnnotation({ value: m.cfi, color: m.color }) }
  })
  view.addEventListener('draw-annotation', ({ detail: { draw, annotation } }) => draw(Overlayer.highlight, { color: COLORS[annotation.color] ?? COLORS.amber }))
  view.addEventListener('show-annotation', ({ detail: { value } }) => {
    R.hit = true; const m = marks(R.id).find(m => m.cfi === value); if (m) editMark(m)
    setTimeout(() => R && (R.hit = false), 50)
  })
  view.addEventListener('link', () => leap())
  view.addEventListener('external-link', e => { e.preventDefault(); window.open(e.detail.href_, '_blank', 'noopener') })
}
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
  if (x < w * .28) prev(); else if (x > w * .72) next(); else el.classList.toggle('chrome')
}
$('#r-stage').addEventListener('click', e => { if (R) tap(e.clientX) })
function keys(e) {
  if (!R || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey || /input|textarea|select/i.test(e.target.tagName ?? '')) return
  const k = e.key
  if (['ArrowRight', 'PageDown', ' ', 'ArrowDown'].includes(k) && !(k === ' ' && e.shiftKey)) next()
  else if (['ArrowLeft', 'PageUp', 'ArrowUp'].includes(k) || k === ' ') prev()
  else if (k === 'Escape') R.sel ? clearSel() : close()
  else if (k === 'b') bookmark(); else if (k === 't') contents(); else if (k === 'f') contents('search')
  else return
  e.preventDefault()
}
addEventListener('keydown', keys)

// jumping around isn't reading: remember where we were and don't count the words
function leap() { if (!R?.at) return; touch(); settle(0); R.jumped = { cfi: R.at.cfi, pct: R.at.pct }; R.skip = true; showBack() }
const showBack = () => { const b = $('#r-back'); b.hidden = !R?.jumped; if (R?.jumped) b.textContent = `Back to ${Math.round(R.jumped.pct * 100)}%` }
async function go(target) { leap(); await R.view.goTo(target); el.classList.remove('chrome') }

// give credit for the time since the last page turn
function settle(words) {
  if (!R?.ready) return
  const secs = Math.min((now() - R.turn) / 1000, 180)
  R.turn = now()
  if (R.away) return
  if (credit(R.id, secs, words) ) { const n = streak(); toast(n > 1 ? `Daily goal met, ${n} days in a row` : 'Daily goal met') }
}
document.addEventListener('visibilitychange', () => {
  if (!R) return
  if (document.hidden) { settle(0); R.away = true; persist() } else { R.away = false; R.turn = now() }
})

function moved(d) {
  if (!R) return
  const raw = R.raw ?? {}, i = raw.index ?? d.section?.current ?? 0, w = R.local.words[i] ?? 0
  const f = Math.max(0, Math.min(1, raw.fraction ?? 0)), size = raw.size ?? 0
  const from = R.cum[i] + f * w, to = R.cum[i] + Math.min(1, f + size) * w
  const old = R.at, p = Math.min(1, from / R.local.story)
  R.at = { from, to, pct: p, cfi: d.cfi, chapter: d.tocItem?.label?.trim() ?? '', page: d.pageItem?.label, index: i }
  if (R.ready && now() - R.input < 3000 && old && (old.from !== from || old.index !== i)) {
    const step = from - old.from, jump = R.skip || Math.abs(step) > 2500
    R.skip = false
    if (!jump) settle(step > 0 ? step : 0); else R.turn = now()
    if (!jump && R.jumped && ++R.seen > 4) { R.jumped = null; R.seen = 0; showBack() }
    const b = book(R.id)
    b.pos = { cfi: d.cfi, pct: +p.toFixed(5), at: now() }
    save()
    if (!jump) milestone(old.pct, p)
  }
  show()
}
function milestone(a, z) {
  const b = book(R.id), hit = [.25, .5, .75, 1].findLast(m => a < m && z >= m)
  if (!hit || (b.ms ?? 0) >= hit) return
  b.ms = hit; save()
  if (hit === 1) return finish()
  if (prefs.confetti) { confetti(hit === .5 ? 170 : 110); toast({ .25: 'A quarter of the way', .5: 'Halfway there', .75: 'Three quarters done' }[hit]) }
}

function finish() {
  if (!R) return
  const b = book(R.id)
  settle(0)
  const first = status(b) !== 'finished'
  if (first) { b.ms = 1; setStatus(b, 'finished') }
  if (first && prefs.confetti) setTimeout(() => confetti(260), 150)
  const mins = Object.values(b.secs ?? {}).reduce((x, y) => x + y, 0) / 60, up = queue()[0]
  sheet(`<h2>You finished it</h2><p class="lede">${esc(b.meta.title)}</p>
    <p class="mute">${mins >= 1 ? `${fmtMins(mins)} of reading in this app. ` : ''}${plural(b.meta.story, 'word')}.</p>
    <div class="stack">${up ? `<button class="btn" data-do="next">Start ${esc(up.meta.title)}</button>` : ''}
    <button class="btn ${up ? 'quiet' : ''}" data-do="home">Back to home</button>
    <button class="btn quiet" data-do="stay">Keep looking around</button>
    ${first ? '<button class="btn quiet" data-do="undo">I haven’t finished yet</button>' : ''}</div>`, {
    home: () => close(), stay: () => closeSheet(), undo: () => { const b = book(R.id); b.ms = .75; setStatus(b, 'reading'); closeSheet() },
    next: async () => { await close(); document.dispatchEvent(new CustomEvent('open-book', { detail: up.id })) },
  })
}

// ---- what's on the page around the text
function drawTicks() {
  $('#r-ticks').innerHTML = R.local.ticks.map(([w]) => `<i style="left:${(w / R.local.story * 100).toFixed(2)}%"></i>`).join('')
}
function show() {
  if (!R?.at) return
  const { pct: p, from, chapter, page } = R.at, story = R.local.story
  el.style.setProperty('--p', p); el.style.setProperty('--dawn', dawn(p))
  const nextTick = R.local.ticks.find(t => t[0] > from + 1)?.[0] ?? story
  const m = Math.max(0, nextTick - from) / wpm()
  $('#r-ch').textContent = inStory() ? chapter : 'After the story'
  $('#r-left').textContent = inStory() ? `${fmtMins(m)} left in chapter` : ''
  $('#r-right').textContent = `${page && /^\d+$/.test(page) ? `page ${page}, ` : ''}${Math.floor(p * 100)}%`
  $('#r-range').value = Math.round(p * 1000)
  $('#r-book').textContent = p < 1 ? `${fmtMins((story - from) / wpm())} left in the book` : 'You’ve reached the end'
  $('#r-done').hidden = !(status(book(R.id)) !== 'finished' && (R.at.to >= story - 1))
  const mk = here()
  $('#r-mark').setAttribute('aria-pressed', !!mk); el.classList.toggle('marked', !!mk)
}
const here = () => marks(R.id).find(m => m.kind === 'bookmark' && m.pct >= R.at.pct - 1e-6 && m.pct * R.local.story < Math.max(R.at.to, R.at.from + 1))
function bookmark() {
  const m = here()
  if (m) dropMark(m.id)
  else {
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
const hideSel = () => { $('#r-sel').hidden = true; if (R) R.sel = null }
const clearSel = () => { R?.view.deselect(); hideSel() }
function highlight(color, note) {
  const s = R?.sel; if (!s) return
  touch()
  const m = putMark({ book: R.id, kind: 'highlight', cfi: s.cfi, pct: R.at.pct, chapter: R.at.chapter, text: s.text, color, note: '' })
  R.view.addAnnotation({ value: m.cfi, color }); clearSel()
  if (note) editMark(m)
}
function editMark(m) {
  sheet(`<h2>Highlight</h2><blockquote style="--c:${COLORS[m.color]}">${esc(m.text)}</blockquote>
    <div class="swatches">${Object.entries(COLORS).map(([k, c]) => `<button data-do="color" data-v="${k}" style="--c:${c}" aria-label="${k}" aria-pressed="${k === m.color}"></button>`).join('')}</div>
    <label class="field">Note<textarea id="note" rows="4">${esc(m.note)}</textarea></label>
    <div class="row"><button class="btn" data-do="ok">Save note</button><button class="btn quiet" data-do="copy">Copy</button><button class="btn quiet danger" data-do="del">Remove highlight</button></div>`, {
    color: b => { m = putMark({ ...m, color: b.dataset.v, note: $('#note').value }); R.view.addAnnotation({ value: m.cfi, color: m.color }); document.querySelectorAll('.swatches button').forEach(x => x.setAttribute('aria-pressed', x === b)) },
    ok: () => { putMark({ ...m, note: $('#note').value.trim() }); closeSheet() },
    copy: () => copy(m.text), del: () => { dropMark(m.id); R.view.deleteAnnotation({ value: m.cfi }); closeSheet() },
  })
}
export const copy = t => navigator.clipboard?.writeText(t).then(() => toast('Copied'), () => toast('Copying was blocked by the browser'))

// ---- contents, bookmarks, search
function contents(tab = 'chapters') {
  const { ticks, story } = R.local, cur = ticks.findLast(t => t[0] <= R.at.from + 1)
  const flat = []; const walk = (a, d) => a?.forEach(t => { flat.push({ ...t, d }); walk(t.subitems, d + 1) }); walk(R.view.book.toc, 0)
  const curLabel = R.at.chapter
  const ch = flat.map((t, i) => `<li><button data-do="href" data-v="${i}" style="padding-left:${t.d * 18}px" ${t.label?.trim() === curLabel ? 'aria-current="true"' : ''}>${esc(t.label?.trim() || 'Untitled')}</button></li>`).join('')
  const mk = marks(R.id).map(m => `<li><button data-do="mark" data-v="${m.id}"><span class="mk" style="--c:${COLORS[m.color] ?? 'var(--mute)'}">${esc(m.text || 'Bookmark')}</span>${m.note ? `<em>${esc(m.note)}</em>` : ''}<small>${m.kind === 'bookmark' ? 'Bookmark' : 'Highlight'} at ${Math.round(m.pct * 100)}%${m.chapter ? ', ' + esc(m.chapter) : ''}</small></button></li>`).join('')
  const tabs = [['chapters', 'Chapters'], ['marks', 'Bookmarks'], ['search', 'Search']]
  let run = 0
  sheet(`<div class="tabs" role="tablist">${tabs.map(([k, n]) => `<button role="tab" data-do="tab" data-v="${k}" aria-selected="${k === tab}">${n}</button>`).join('')}</div>
    <div data-tab="chapters"><ul class="list">${ch || '<li class="mute">This book has no table of contents.</li>'}</ul></div>
    <div data-tab="marks"><ul class="list">${mk || '<li class="mute">Nothing marked yet. Select some text to highlight it, or tap the ribbon to bookmark a page.</li>'}</ul></div>
    <div data-tab="search"><form data-submit="find" class="row"><input id="find" type="search" aria-label="Search this book" enterkeyhint="search"><button class="btn">Search</button></form><p id="found" class="mute" role="status"></p><ul class="list" id="hits"></ul></div>`, {
    tab: b => setTab(b.dataset.v),
    href: b => { closeSheet(); go(flat[b.dataset.v].href) },
    mark: b => { closeSheet(); go(S.marks[b.dataset.v].cfi) },
    hit: b => { closeSheet(); go(b.dataset.v) },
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
  const setTab = k => { document.querySelectorAll('#sheet-body [data-tab]').forEach(x => x.hidden = x.dataset.tab !== k); document.querySelectorAll('.tabs button').forEach(x => x.setAttribute('aria-selected', x.dataset.v === k)); if (k === 'search') $('#find').focus() }
  setTab(tab)
  const c = $('.list [aria-current]'), sb = $('#sheet-body')
  if (tab === 'chapters' && c) sb.scrollTop = c.offsetTop - sb.clientHeight / 2
}

// ---- type and theme
export function appearance() {
  const sw = Object.entries(THEMES).map(([k, [n, bg, fg]]) => `<button data-do="theme" data-v="${k}" style="background:${bg};color:${fg}" aria-pressed="${prefs.theme === k}"><b>Aa</b>${n}</button>`).join('')
  const step = (k, n, v) => `<div class="setting"><span>${n}</span><span class="stepper"><button data-do="step" data-k="${k}" data-v="-1" aria-label="Less ${n.toLowerCase()}">−</button><output id="o-${k}">${v}</output><button data-do="step" data-k="${k}" data-v="1" aria-label="More ${n.toLowerCase()}">+</button></span></div>`
  const tog = (k, n) => `<label class="setting"><span>${n}</span><input type="checkbox" class="switch" data-change="tog" data-k="${k}" ${prefs[k] ? 'checked' : ''}></label>`
  const L = { size: v => v + ' px', leading: v => v.toFixed(1), margin: v => ({ 3: 'Slim', 5: 'Snug', 7: 'Normal', 9: 'Roomy', 11: 'Wide' }[v]) }
  const B = { size: [13, 34, 1], leading: [1.2, 2.2, .1], margin: [3, 11, 2] }
  const apply = () => { savePrefs(); paint() }
  sheet(`<h2>Appearance</h2><div class="themes">${sw}</div>
    <label class="setting"><span>Match the system’s light or dark mode</span><input type="checkbox" class="switch" data-change="auto" ${prefs.theme === 'auto' ? 'checked' : ''}></label>
    <label class="setting"><span>Typeface</span><select data-change="font">${Object.entries(FONTS).map(([k, [n]]) => `<option value="${k}" ${prefs.font === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    ${step('size', 'Text size', L.size(prefs.size))}${step('leading', 'Line spacing', L.leading(prefs.leading))}${step('margin', 'Margins', L.margin(prefs.margin))}
    ${tog('justify', 'Justify text')}${tog('spread', 'Two pages side by side on wide screens')}${tog('edges', 'Show page edges')}${tog('animate', 'Slide between pages')}${tog('confetti', 'Confetti at 25, 50, 75 and 100%')}`, {
    theme: b => { prefs.theme = b.dataset.v; apply(); document.querySelectorAll('.themes button').forEach(x => x.setAttribute('aria-pressed', x === b)); $('[data-change=auto]').checked = false },
    auto: i => { prefs.theme = i.checked ? 'auto' : theme(); apply(); document.querySelectorAll('.themes button').forEach(x => x.setAttribute('aria-pressed', x.dataset.v === prefs.theme)) },
    font: i => { prefs.font = i.value; apply() }, tog: i => { prefs[i.dataset.k] = i.checked; apply() },
    step: b => { const k = b.dataset.k, [lo, hi, s] = B[k]; prefs[k] = +Math.max(lo, Math.min(hi, prefs[k] + s * b.dataset.v)).toFixed(1); $('#o-' + k).textContent = L[k](prefs[k]); apply() },
  }, { clear: true })
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paint)

// after a sync, offer to jump if another device is ahead
export function pulled() {
  if (!R?.ready || !R.at) return
  const pos = book(R.id)?.pos
  if (pos && pos.cfi !== R.at.cfi && pos.at > R.input && Math.abs(pos.pct - R.at.pct) > .002)
    toast(`Another device is at ${Math.floor(pos.pct * 100)}%`, 'Go there', () => go(pos.cfi))
}

$('#r-close').onclick = () => close()
$('#r-toc').onclick = () => contents()
$('#r-find').onclick = () => contents('search')
$('#r-aa').onclick = () => appearance()
$('#r-mark').onclick = () => bookmark()
$('#r-done').onclick = () => finish()
$('#r-back').onclick = async () => { const j = R.jumped; R.jumped = null; R.skip = true; touch(); await R.view.goTo(j.cfi); showBack() }
$('#r-range').oninput = e => { $('#r-book').textContent = `Go to ${Math.round(e.target.value / 10)}%` }
$('#r-range').onchange = e => {
  const w = Math.min(e.target.value / 1000 * R.local.story, R.local.story - 1)
  let i = R.cum.findLastIndex(c => c <= w); i = Math.min(i, R.local.words.length - 1)
  const f = R.local.words[i] ? (w - R.cum[i]) / R.local.words[i] : 0
  leap(); R.view.renderer.goTo({ index: i, anchor: f })
}
$('#r-sel').addEventListener('pointerdown', e => e.preventDefault())
$('#r-sel').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !R?.sel) return
  if (b.dataset.color) highlight(b.dataset.color)
  else if (b.dataset.a === 'note') highlight('amber', true)
  else if (b.dataset.a === 'copy') { copy(R.sel.text); clearSel() }
})
export const jump = cfi => { if (R) return go(cfi) }
