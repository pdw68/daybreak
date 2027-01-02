import { APP, S, load, save, persist, mergeIn, onChange, idb, book, books, reading, queue, status, pct, anytime, setAnytime, counts, setCounts, readText, tick, setStatus, setQueue, moveQueue, finishedIn, lastOpened, marks, dropMark, putMark, journal,
  dayKey, addDays, daySecs, goalSecs, sum, wpm, minsLeft, streak, dailyPace, esc, fmtMins, fmtDate, plural, dawn, prefs, savePrefs, looks, saveLooks, syncCfg, now } from './store.js'
import { addFile, removeFile, removeBook, cover, loadCovers, loadHere, here } from './books.js'
import { backupJSON, backupZip, openBackup } from './backup.js'
import * as reader from './reader.js'
import * as cloud from './sync.js'
import { sheet, toast, closeSheet } from './ui.js'
import * as trivia from './trivia.js'
import { voiceSheet } from './listen.js'
import { openNote, flushNote, refreshNote } from './notes.js'

const $ = q => document.querySelector(q)
const main = $('#main'), ic = n => `<svg aria-hidden="true"><use href="#i-${n}"/></svg>`
const TABS = [['home', 'Home', 'home'], ['library', 'Library', 'lib'], ['stats', 'Reading', 'stats'], ['marks', 'Notebook', 'book']]
let tab = 'home', hero = null, query = '', busy = '', markBook = ''

const bar = b => `<span class="bar" style="--p:${pct(b)};--dawn:${dawn(pct(b))}"><b></b></span>`
const pctText = b => `${Math.floor(pct(b) * 100)}%`
const seriesText = b => b.meta.series ? `${esc(b.meta.series)}${b.meta.num ? ` ${b.meta.num}` : ''}` : ''

// ---------------------------------------------------------------- home
const mix = (a, b, t) => `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * t)).join(' ')})`
const SKY = [[0, [23, 26, 54], [52, 58, 118]], [.45, [47, 45, 104], [190, 92, 142]], [.8, [92, 104, 178], [246, 160, 112]], [1, [104, 156, 220], [255, 214, 140]]]
function sky(p) {
  p = Math.min(1, p); const i = Math.max(1, SKY.findIndex(s => s[0] >= p)), a = SKY[i - 1], b = SKY[i], t = (p - a[0]) / (b[0] - a[0])
  return [mix(a[1], b[1], t), mix(a[2], b[2], t)]
}
const stars = Array.from({ length: 34 }, (_, i) => `<circle cx="${(Math.abs(Math.sin(i * 12.99) * 4375.85) % 1 * 100).toFixed(1)}%" cy="${(Math.abs(Math.sin(i * 78.23) * 1543.31) % 1 * 66).toFixed(1)}%" r="${.6 + (i % 3) * .4}"/>`).join('')
function goalLine() {
  const m = Math.floor(daySecs(dayKey()) / 60), g = S.goals.daily, n = streak()
  const run = n > 1 ? `${n} days in a row.` : ''
  if (m >= g) return `<b>${m} minutes today.</b> Goal met. ${run}`
  if (m) return `<b>${m} of ${g} minutes today.</b> ${g - m} to go. ${n > 1 ? `Keeps your ${n}-day run alive.` : ''}`
  return n > 1 ? `<b>${g} minutes</b> keeps your ${n}-day run going.` : `<b>${g} minutes</b> brings the sun up.`
}
const blend = (c, t) => mix(c.match(/\d+/g).map(Number), [38, 31, 74], t)
// Only what's being read, one book at a time. Swipe the covers like pages.
let shown = []
function home() {
  const now_ = reading(), p = Math.min(1, daySecs(dayKey()) / goalSecs()), [top, low] = sky(p); shown = now_.map(b => b.id)
  if (!shown.includes(hero)) hero = shown[0] ?? null
  document.querySelector('meta[name=theme-color]').content = '#' + top.match(/\d+/g).map(x => (+x).toString(16).padStart(2, '0')).join('')
  const next = queue()[0]
  return `<section class="sky ${hero ? '' : 'bare'}" style="--top:${top};--low:${low};--far:${blend(low, .5)};--near:${blend(low, .78)};--p:${p}">
    <svg class="stars" aria-hidden="true" style="opacity:${Math.max(0, 1 - p * 1.5).toFixed(2)}">${stars}</svg>
    <div class="sun ${p >= 1 ? 'up' : ''}" aria-hidden="true"></div>
    <svg class="hills" viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0 62C40 40 70 34 112 50S190 74 236 46 330 22 400 52V100H0Z"/><path d="M0 84C52 62 92 88 150 80S262 56 312 72 372 86 400 76V100H0Z"/></svg>
    <div class="top"><h1>Daybreak Reader</h1><span><button class="ic" data-act="add" aria-label="Add books">${ic('plus')}</button><button class="ic" data-act="settings" aria-label="Settings">${ic('gear')}</button></span></div>
    ${hero ? `<div id="reel" role="group" aria-label="Books you’re reading">${now_.map(b => `<button data-act="reel" data-id="${b.id}" aria-label="${esc(b.meta.title)}">${cover(b)}</button>`).join('')}</div>` : ''}
  </section>` + (hero ? `<section class="now" id="hero">${heroInfo()}</section>`
    : `<section class="now">${!books().length ? `<h2>Add your first books</h2><p class="by">Choose EPUB files from iCloud Drive or anywhere else on this device. You can select several at once.</p><div class="row"><button class="btn big" data-act="add">Add books</button></div>`
      : `<h2>What’s next?</h2><p class="by">${next ? `${esc(next.meta.title)} is first in your Up next list.` : 'Pick a book from your library and it will stand here while you read it.'}</p><div class="row">${next ? `<button class="btn big" data-act="book" data-id="${next.id}">See ${esc(next.meta.title)}</button><button class="btn quiet" data-act="tab" data-id="library">Library</button>` : `<button class="btn big" data-act="tab" data-id="library">Open library</button>`}</div>`}</section>`) + (books().length ? weekPanel() : '')
}
function heroInfo() {
  const b = book(hero), left = minsLeft(b), pace = dailyPace(), when = pace >= 5 && left > 30 ? addDays(new Date(), Math.ceil(left / pace)) : null
  return `${shown.length > 1 ? `<p class="pips" aria-hidden="true">${shown.map(id => `<i class="${id === hero ? 'on' : ''}"></i>`).join('')}</p>` : ''}<h2>${esc(b.meta.title)}</h2><p class="by">${esc(b.meta.author)}</p>${bar(b)}
    <p class="ends"><span>${pctText(b)}</span><span>${fmtMins(left)} left${when ? `, done around ${when - new Date() < 6 * 864e5 ? when.toLocaleDateString(undefined, { weekday: 'long' }) : fmtDate(dayKey(when))}` : ''}</span></p>
    <div class="row"><button class="btn big" data-act="open" data-id="${b.id}">Continue reading</button><button class="btn quiet" data-act="book" data-id="${b.id}">Details</button></div>`
}
// the last seven days as seven sunrises
function weekPanel() {
  const days = Array.from({ length: 7 }, (_, i) => addDays(new Date(), i - 6)), m = days.map(d => daySecs(dayKey(d)) / 60), y = new Date().getFullYear()
  return `<section class="panel dawns"><button class="goal" data-act="goals">${goalLine()}</button><button class="suns" data-act="tab" data-id="stats" aria-label="See your reading. ${days.map((d, i) => `${d.toLocaleDateString(undefined, { weekday: 'long' })} ${Math.round(m[i])} minutes`).join(', ')}">${days.map((d, i) => { const p = Math.min(1, m[i] / S.goals.daily)
    return `<span class="${i === 6 ? 'today' : ''}"><i class="${p >= 1 ? 'full' : ''}">${m[i] >= 1 ? `<b style="--p:${Math.max(.12, p)};--c:${dawn(p)}"></b>` : ''}</i><small>${i === 6 ? 'Today' : d.toLocaleDateString(undefined, { weekday: 'short' })}</small></span>` }).join('')}</button>
    <p class="ends"><span>${fmtMins(m.reduce((a, x) => a + x, 0)).replace('under a minute', '0 min')} this week</span><span>${finishedIn(y).length} of ${S.goals.yearly} books in ${y}</span></p></section>`
}
// The browser does the swiping. This sizes each cover by its distance from the middle and shows the details of the one that's there.
let touching = false, rolled = 0
const rolling = () => tab === 'home' && (touching || Date.now() - rolled < 250)
const spot = (r, i) => { const c = r.children[i]; return c.offsetLeft + c.offsetWidth / 2 - r.clientWidth / 2 }
function roll(i, how = 'smooth') { const r = $('#reel'); if (r?.children[i]) r.scrollTo({ left: spot(r, i), behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'instant' : how }) }
function pose(r) {
  let best = 0, near = 9
  for (const [i, c] of [...r.children].entries()) {
    const d = (spot(r, i) - r.scrollLeft) / c.offsetWidth, a = Math.min(1, Math.abs(d))
    if (Math.abs(d) < near) { near = Math.abs(d); best = i }
    c.style.transform = `translateX(${(-Math.sign(d) * a * 13).toFixed(1)}%) scale(${(1 - a * .36).toFixed(3)})`; c.style.filter = a > .02 ? `brightness(${(1 - a * .28).toFixed(2)})` : ''; c.style.zIndex = a < .5 ? 2 : 1
  }
  return best
}
function stand() {
  const r = $('#reel'); if (!r) return
  roll(shown.indexOf(hero), 'instant'); pose(r)
  r.onscroll = () => { rolled = Date.now(); const id = shown[pose(r)]; if (id !== hero) { hero = id; $('#hero').innerHTML = heroInfo() } }
  r.ontouchstart = () => { touching = true }; r.ontouchend = r.ontouchcancel = () => { touching = false }   // braces matter: returning false would cancel the tap
}
addEventListener('resize', () => { if (tab === 'home' && !reader.isOpen()) stand() })
addEventListener('keydown', e => {
  const way = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
  if (way && tab === 'home' && !reader.isOpen() && !$('#sheet').open && !e.metaKey && !e.altKey && !e.ctrlKey) { e.preventDefault(); roll(shown.indexOf(hero) + way) }
})

// ---------------------------------------------------------------- library
const sortKey = t => t.toLowerCase().replace(/^(the|a|an) /, '')
const last = a => (a || '').split(', ')[0].split(' ').at(-1).toLowerCase()
const SORTS = {
  recent: ['Recent', (a, b) => Math.max(lastOpened(b), b.added.v) - Math.max(lastOpened(a), a.added.v)],
  added: ['Newest', (a, b) => b.added.v - a.added.v],
  title: ['Title', (a, b) => sortKey(a.meta.title).localeCompare(sortKey(b.meta.title))],
  author: ['Author', (a, b) => last(a.meta.author).localeCompare(last(b.meta.author)) || (a.meta.num ?? 0) - (b.meta.num ?? 0)],
  short: ['Shortest first', (a, b) => a.meta.story - b.meta.story],
}
const FILTERS = [['all', 'All'], ['next', 'Up next'], ['unread', 'Unread'], ['reading', 'Reading'], ['anytime', 'Anytime'], ['finished', 'Finished'], ['series', 'Series']]
const tile = b => `<li><button data-act="book" data-id="${b.id}"><span class="slot">${cover(b, here.has(b.id) ? '' : 'away')}</span>${here.has(b.id) ? '' : `<span class="cloud" title="Not on this device">${ic('cloud')}</span>`}
  ${status(b) === 'reading' ? bar(b) : ''}<span class="t">${esc(b.meta.title)}</span><small>${esc(b.meta.author)}</small><small class="st">${status(b) === 'finished' ? `Finished ${fmtDate(b.status.finished, { month: 'short', year: 'numeric' })}` : status(b) === 'reading' ? `${pctText(b)}, ${fmtMins(minsLeft(b))} left` : anytime(b) ? readText(b) || 'Anytime' : fmtMins(minsLeft(b))}</small></button></li>`
const line = b => `<li><button data-act="book" data-id="${b.id}">${cover(b, here.has(b.id) ? '' : 'away')}<span class="mid"><span class="t">${esc(b.meta.title)}</span><small>${esc(b.meta.author)}</small>${status(b) === 'reading' ? bar(b) : ''}</span>
  <small class="st">${here.has(b.id) ? '' : `<span title="Not on this device">${ic('cloud')}</span>`}${status(b) === 'finished' ? `Finished<br>${fmtDate(b.status.finished, { month: 'short', year: 'numeric' })}` : status(b) === 'reading' ? `${pctText(b)}<br>${fmtMins(minsLeft(b))} left` : anytime(b) ? readText(b) || 'Anytime' : fmtMins(minsLeft(b))}</small></button></li>`
const rack = l => prefs.view === 'list' ? `<ul class="lines">${l.map(line).join('')}</ul>` : `<ul class="grid">${l.map(tile).join('')}</ul>`
function shelf() {
  const q = query.toLowerCase(), f = prefs.filter
  let l = books().filter(b => !q || `${b.meta.title} ${b.meta.author} ${b.meta.series}`.toLowerCase().includes(q))
  if (f === 'series') {
    const g = Object.groupBy(l.filter(b => b.meta.series), b => b.meta.series), names = Object.keys(g).sort((a, b) => sortKey(a).localeCompare(sortKey(b)))
    return names.length ? names.map(n => `<h3 class="ser">${esc(n)} <span>${g[n].filter(b => status(b) === 'finished').length} of ${g[n].length} read</span></h3>${rack(g[n].sort((a, b) => (a.meta.num ?? 99) - (b.meta.num ?? 99)))}`).join('')
      : '<p class="empty">No series yet. Calibre’s series details are picked up automatically, or you can type one in under a book’s Edit details.</p>'
  }
  if (f === 'next') l = queue().filter(b => l.includes(b))
  else { if (f !== 'all') l = l.filter(b => status(b) === f); l.sort(SORTS[prefs.sort][1]) }
  return l.length ? rack(l) : `<p class="empty">${q ? `Nothing matches “${esc(query)}”.` : f === 'next' ? 'Nothing lined up. Open an unread book and choose Add to Up next.' : f === 'anytime' && !q ? 'For cookbooks, story collections and anything else you don’t read from cover to cover. Open a book’s details and switch on Anytime book.' : books().length ? 'No books here right now.' : 'Your library is empty. Add some EPUBs to start.'}</p>`
}
const library = () => `<header class="page"><h1>Library</h1><button class="btn" data-act="add">Add books</button></header>
  <div class="tools"><input id="q" type="search" placeholder="Search" aria-label="Search library" value="${esc(query)}">
  <select data-pref="sort" aria-label="Sort by">${Object.entries(SORTS).map(([k, [n]]) => `<option value="${k}" ${prefs.sort === k ? 'selected' : ''}>${n}</option>`).join('')}</select><button class="ic view" data-act="view" aria-label="${prefs.view === 'list' ? 'Show covers' : 'Show as a list'}">${ic(prefs.view === 'list' ? 'grid' : 'toc')}</button></div>
  <div class="chips" role="group" aria-label="Show">${FILTERS.map(([k, n]) => `<button data-act="filter" data-id="${k}" aria-pressed="${prefs.filter === k}">${n}</button>`).join('')}</div><div id="shelf">${shelf()}</div>`

// ---------------------------------------------------------------- reading stats
function stats() {
  const g = S.goals, y = new Date().getFullYear(), done = finishedIn(y), today = new Date()
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)), wm = week.map(d => daySecs(dayKey(d)) / 60), max = Math.max(g.daily * 1.35, ...wm, 1)
  const daysLeft = Math.round((new Date(y, 11, 31, 12) - new Date(y, today.getMonth(), today.getDate(), 12)) / 864e5) + 1, to = g.yearly - done.length
  const every = daysLeft / to, year = Object.keys(S.days).filter(k => k.startsWith(y)).reduce((a, k) => a + daySecs(k), 0) / 60
  const pace = dailyPace(), up = queue(), upM = up.reduce((a, b) => a + minsLeft(b), 0) + reading().reduce((a, b) => a + minsLeft(b), 0)
  const grid = Array.from({ length: 15 * 7 }, (_, i) => addDays(today, i - (14 * 7 + today.getDay()))).map(d => {
    if (d > today) return '<i class="x"></i>'
    const m = daySecs(dayKey(d)) / 60; return `<i style="${m >= 1 ? `background:${dawn(Math.min(1, m / g.daily))}` : ''}" title="${fmtDate(dayKey(d))}: ${Math.round(m)} min"></i>`
  }).join('')
  const n = streak(), rec = wpm()
  return `<header class="page"><h1>Reading</h1><button class="btn quiet" data-act="goals">Change goals</button></header>
  <section class="panel"><p class="goal">${goalLine()}</p>
    <div class="week" role="img" aria-label="${week.map((d, i) => `${d.toLocaleDateString(undefined, { weekday: 'long' })} ${Math.round(wm[i])} minutes`).join(', ')}">
      <span class="line" style="bottom:calc(22px + (100% - 44px) * ${g.daily / max})"><small>${g.daily} min</small></span>
      ${week.map((d, i) => `<div><em>${wm[i] >= 1 ? Math.round(wm[i]) : ''}</em><b style="height:calc((100% - 44px) * ${wm[i] / max});background:${dawn(Math.min(1, wm[i] / g.daily))}"></b><small>${i === 6 ? 'Today' : d.toLocaleDateString(undefined, { weekday: 'short' })}</small></div>`).join('')}</div></section>
  <section class="panel"><h2>${done.length} of ${g.yearly} books in ${y}</h2>
    <div class="spines" aria-hidden="true">${Array.from({ length: Math.min(60, Math.max(g.yearly, done.length)) }, (_, i) => `<i class="${i < done.length ? 'on' : ''}" style="--h:${74 + (i * 37) % 26}%;--c:${dawn((i + 1) / Math.max(g.yearly, done.length))}"></i>`).join('')}</div>
    <p class="mute">${to <= 0 ? `Goal met${to < 0 ? `, with ${plural(-to, 'extra book')}` : ''}.` : every >= 5 ? `${plural(to, 'book')} to go. One every ${every >= 14 ? `${Math.round(every / 7)} weeks` : `${Math.round(every)} days`} gets you there.` : `${plural(to, 'book')} to go and ${plural(daysLeft, 'day')} left in the year.`}</p>
    ${done.length ? `<ul class="done">${done.map(b => `<li><button data-act="book" data-id="${b.id}">${cover(b)}<span><b>${esc(b.meta.title)}</b><small>${fmtDate(b.status.finished)}</small></span></button></li>`).join('')}</ul>` : ''}</section>
  <section class="panel"><h2>Last 15 weeks</h2><div class="heat" aria-hidden="true">${grid}</div><p class="mute">Each square is a day. Brighter means closer to your goal.</p></section>
  <section class="panel facts"><p><b>${n}</b>${n === 1 ? 'day' : 'days'} in a row</p><p><b>${fmtMins(year).replace('under a minute', '0 min')}</b>read in ${y}</p><p><b>${rec}</b>words a minute${Object.values(S.speed).reduce((a, x) => a + x.s, 0) < 600 ? ' (estimate for now)' : ''}</p></section>
  ${upM > 30 ? `<p class="mute wide">What you’re reading plus Up next comes to ${fmtMins(upM)}.${pace >= 5 ? ` At your recent ${Math.round(pace)} minutes a day, that’s done around ${fmtDate(dayKey(addDays(today, Math.ceil(upM / pace))), { month: 'long', day: 'numeric', year: 'numeric' })}.` : ''}</p>` : ''}`
}

// ---------------------------------------------------------------- highlights
const ofKind = (id, kind) => marks(id).filter(m => m.kind === kind && book(m.book) && !book(m.book).gone?.v)
const place = m => `${m.chapter ? esc(m.chapter) + ', ' : ''}${Math.round(m.pct * 100)}%`
const active = b => status(b) === 'reading' || (anytime(b) && lastOpened(b) > 0)
const hasNote = b => !!journal(b.id).trim()
function notebook() {
  if (markBook === 'random') { const cs = trivia.randoms(); return `<button class="backto" data-act="hl-book" data-id="">${ic('back')}All books</button><header class="page"><h1>Random trivia<small>${cs.length} of ${trivia.randomTotal()} collected</small></h1></header>${trivia.list(cs, true)}` }
  const b = markBook && book(markBook)
  if (b) {
    const hl = ofKind(b.id, 'highlight'), bm = ofKind(b.id, 'bookmark'), note = journal(b.id).trim()
    return `<button class="backto" data-act="hl-book" data-id="">${ic('back')}All books</button>
      <header class="page"><h1>${esc(b.meta.title)}<small>${esc(b.meta.author)}</small></h1>${hl.length || bm.length || note ? `<button class="btn quiet" data-act="export-marks" data-id="${b.id}">Export</button>` : ''}</header>
      <section class="panel"><button class="notecard" data-act="note" data-id="${b.id}"><h2>Note</h2>${note ? `<span>${esc(note)}</span><em>Open note</em>` : '<em>Start a note</em>'}</button></section>
      <section class="panel"><h2>Highlights${hl.length ? `<span>${hl.length}</span>` : ''}</h2>${hl.map(m => `<button class="hl" data-act="goto" data-id="${m.id}" style="--c:${reader.COLORS[m.color]}"><span>${esc(m.text)}</span>${m.note ? `<em>${esc(m.note)}</em>` : ''}<small>${place(m)}</small></button><div class="hlx">${m.note ? `<button data-act="edit-mark" data-id="${m.id}">Edit its note</button>` : ''}<button class="rm" data-act="rm-mark" data-id="${m.id}">Remove</button></div>`).join('') || '<p class="mute">Select text while you’re reading and pick a color.</p>'}</section>
      ${bm.length ? `<section class="panel"><h2>Bookmarks<span>${bm.length}</span></h2>${bm.map(m => `<button class="hl bm" data-act="goto" data-id="${m.id}"><span>${esc(m.text || 'Bookmarked page')}</span><small>${place(m)}</small></button><div class="hlx"><button class="rm" data-act="rm-mark" data-id="${m.id}">Remove</button></div>`).join('')}</section>` : ''}
      ${triviaPanel(b)}`
  }
  // every book with something in it, plus whatever is being read now so a note can be started
  const when = b => Math.max(b.journal?.at ?? 0, active(b) ? lastOpened(b) : 0, ...marks(b.id).map(m => m.at))
  const luck = trivia.randoms().length, list = books().filter(b => hasNote(b) || marks(b.id).length || trivia.cardsOf(b).length || active(b)).sort((a, b) => when(b) - when(a))
  return `<header class="page"><h1>Notebook</h1>${list.some(b => hasNote(b) || marks(b.id).length) ? '<button class="btn quiet" data-act="export-marks" data-id="">Export all</button>' : ''}</header>${list.length
    ? `<ul class="hlbooks">${list.map(b => { const hl = ofKind(b.id, 'highlight'), bm = ofKind(b.id, 'bookmark')
      const has = [hasNote(b) && 'Note', hl.length && plural(hl.length, 'highlight'), bm.length && plural(bm.length, 'bookmark'), trivia.cardsOf(b).length && plural(trivia.cardsOf(b).length, 'trivia card')].filter(Boolean).join(', ')
      return `<li><button data-act="hl-book" data-id="${b.id}">${cover(b)}<span><b>${esc(b.meta.title)}</b><small>${esc(b.meta.author)}</small><small>${has || 'Nothing yet'}</small>${hl.length ? `<span class="dots" aria-hidden="true">${Object.entries(reader.COLORS).filter(([k]) => hl.some(m => m.color === k)).map(([, c]) => `<i style="--c:${c}"></i>`).join('')}</span>` : ''}</span></button></li>` }).join('')}</ul>`
    : luck ? '' : '<p class="empty">Your notes, highlights and bookmarks collect here, book by book, once you start reading.</p>'}${luck ? `<section class="panel"><button class="luck" data-act="hl-book" data-id="random"><b>Random trivia</b><span>${luck} of ${trivia.randomTotal()} collected</span></button></section>` : ''}`
}
function triviaPanel(b) {
  const cs = trivia.cardsOf(b), of = trivia.totalOf(b), end = trivia.done(b)
  if (!of || (prefs.trivia === 'off' && !cs.length)) return ''
  return `<section class="panel"><h2>Trivia<span>${cs.length} of ${of}</span></h2>${cs.length ? trivia.list(cs, end) : ''}${end ? '' : `<p class="mute">${cs.length ? 'More turn up' : 'Cards turn up'} as you read. ${anytime(b) ? 'Ticking off everything in the contents' : 'Finishing the book'} reveals the rest and opens the source links, which could hold spoilers until then.</p>`}</section>`
}

// ---------------------------------------------------------------- shell
function render() {
  if (reader.isOpen()) return
  $('#nav').innerHTML = TABS.map(([k, n, i]) => `<button data-act="tab" data-id="${k}" ${tab === k ? 'aria-current="page"' : ''}>${ic(i)}<span>${n}</span></button>`).join('')
  document.body.dataset.tab = tab
  if (tab !== 'home') document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.body).backgroundColor
  main.innerHTML = { home, library, stats, marks: notebook }[tab]() + (busy ? `<p id="busy" role="status">${esc(busy)}</p>` : '')
  if (tab === 'home') stand()
}
let rt; const soon = () => { clearTimeout(rt); rt = setTimeout(() => { if (rolling()) soon(); else if (document.activeElement?.id !== 'q') render() }, 60) }   // a redraw mid-swipe would drop the book
const go = t => { tab = t; markBook = ''; render(); scrollTo(0, 0) }

async function addFiles(files, restoring) {
  const list = [...files].filter(f => /\.epub$/i.test(f.name) || f.type === 'application/epub+zip'), bad = []
  if (!list.length) return toast('Those aren’t EPUB files.')
  navigator.storage?.persist?.().catch(() => {})
  let n = 0, one
  for (const [i, f] of list.entries()) {
    busy = `Adding ${i + 1} of ${list.length}: ${f.name.replace(/\.epub$/i, '')}`; render()
    try { one = await addFile(f.load ? await f.load() : f, f.id); n++ } catch (e) { bad.push(`${f.name} ${e.name === 'QuotaExceededError' ? 'did not fit: this device is out of space for the app' : e instanceof DOMException ? `couldn’t be saved on this device (${e.message.replace(/\.$/, '')})` : e.message}.`) }
  }
  busy = ''; await loadCovers(); await persist(); render()
  if (bad.length) sheet(`<h2>${restoring ? 'Backup restored, except for some books' : n ? `Added ${plural(n, 'book')}, but not all of them` : 'Nothing was added'}</h2><ul class="plain">${bad.map(b => `<li>${esc(b)}</li>`).join('')}</ul>`)
  else if (restoring) toast(`Backup restored, with ${plural(n, 'book file')}`)
  else if (n === 1) details(one.id); else toast(`Added ${plural(n, 'book')}`)
}
const pick = () => { const f = $('#file'); f.value = ''; f.click() }
$('#file').onchange = e => { closeSheet(); addFiles(e.target.files) }

async function openBook(id, at) {
  if (!here.has(id)) return details(id)
  closeSheet(); hero = id
  try { await reader.open(id); if (anytime(book(id)) && at !== 'mark') reader.openContents() } catch (e) { toast(e.message) }
}
document.addEventListener('open-book', e => openBook(e.detail))
reader.whenClosed(() => { render(); cloud.sync() })

const GUESS = /cook ?book|\brecipes\b|\bcooking\b|\bstories\b|short fiction|\bpoems\b|\bpoetry\b|\bessays\b|\banthology\b/i   // only ever a suggestion
async function details(id) {
  const b = book(id), local = await idb.get('local', id).catch(() => null), s = status(b), on = here.has(id), secs = sum(b.secs)
  const notes = notesOf(b, local), act = { ...{
    describe: () => editBook(id, true),
    open: () => openBook(id), queue: () => { setQueue(book(id), book(id).queue?.n == null); again() },
    up: () => { moveQueue(book(id), -1); again() }, down: () => { moveQueue(book(id), 1); again() },
    finish: () => { setStatus(book(id), 'finished'); again() }, unfinish: () => { setStatus(book(id), book(id).pos ? 'reading' : 'unread'); again() },
    unread: () => { const b = book(id); b.pos = { cfi: null, pct: 0, at: now() }; b.ms = 0; setStatus(b, 'unread'); again() },
    when: i => { if (i.value) { setStatus(book(id), 'finished', i.value); render() } }, pick,
    any: i => { setAnytime(book(id), i.checked ?? true); again(true) }, notany: () => { setAnytime(book(id), false); again() }, counts: i => { setCounts(book(id), i.checked); again(true) },
    untick: () => { const b = book(id), had = Object.keys(b.done).filter(h => b.done[h].v); for (const h of had) tick(b, h, false); again(); toast('Checkmarks cleared', 'Undo', () => { for (const h of had) tick(book(id), h, true); render(); if ($('#sheet').open) details(id) }) },
    off: async () => { await removeFile(id); toast('Removed from this device. Your place and highlights are kept.'); again() },
    edit: () => editBook(id),
    del: () => sheet(`<h2>Remove ${esc(b.meta.title)}?</h2><p>This takes it out of your library on every synced device and removes the copy stored in this app. Your original file in iCloud Drive isn’t touched.</p><div class="row"><button class="btn danger" data-do="yes">Remove book</button><button class="btn quiet" data-do="no">Keep it</button></div>`, { yes: async () => { await removeBook(id); closeSheet(); render() }, no: () => details(id) }),
  } }
  const again = async stay => { const y = $('#sheet-body').scrollTop; render(); await details(id); if (stay === true) $('#sheet-body').scrollTop = y }
  const inQ = b.queue?.n != null && s === 'unread'
  sheet(`<div class="bookhead">${cover(b)}<div><h2>${esc(b.meta.title)}</h2><p>${esc(b.meta.author)}</p>${b.meta.series ? `<p class="mute">${seriesText(b)}</p>` : ''}
      <p class="mute">${plural(b.meta.story, 'word')}, ${s === 'anytime' ? readText(b) || 'an Anytime book' : s === 'reading' ? `${pctText(b)} read, ${fmtMins(minsLeft(b))} left` : `about ${fmtMins(b.meta.story / wpm())}`}${secs >= 60 ? `. ${fmtMins(secs / 60)} spent so far` : ''}</p></div></div>
    ${s === 'reading' ? bar(b) : ''}
    ${on ? `<button class="btn big" data-do="open">${s === 'reading' ? 'Continue reading' : s === 'finished' ? 'Open again' : s === 'anytime' ? 'Open' : 'Start reading'}</button>`
      : `<p class="note">This book isn’t on this device yet. Choose its EPUB from iCloud Drive and it picks up where you left off.</p><button class="btn big" data-do="pick">Choose file</button>`}
    ${!b.any && s !== 'finished' && GUESS.test(b.meta.title) ? '<div class="note"><p>Is this one you’ll read here and there? An Anytime book stays off your Home screen and opens at its contents.</p><div class="row"><button class="btn quiet" data-do="any">Make it an Anytime book</button><button class="btn quiet" data-do="notany">No, I’ll read it through</button></div></div>' : ''}
    <div class="acts">${s === 'unread' ? `<button data-do="queue">${inQ ? 'Take out of Up next' : 'Add to Up next'}</button>${inQ ? '<button data-do="up">Move earlier</button><button data-do="down">Move later</button>' : ''}` : ''}
      ${s === 'anytime' ? readText(b) && Object.values(b.done ?? {}).some(x => x.v) ? '<button data-do="untick">Clear checkmarks</button>' : '' : s !== 'finished' ? '<button data-do="finish">Mark as finished</button>' : '<button data-do="unfinish">Mark as not finished</button>'}
      ${b.pos?.pct && s !== 'unread' && s !== 'anytime' ? '<button data-do="unread">Start over</button>' : ''}
      <button data-do="edit">Edit details</button>${on ? `<button data-do="off">Free up space${local?.bytes ? ` (${(local.bytes / 1048576).toFixed(1)} MB)` : ''}</button>` : ''}<button data-do="del" class="danger">Remove from library</button></div>
    <label class="setting"><span>Anytime book<small>For cookbooks, story collections and other books you don’t read cover to cover.</small></span><input type="checkbox" class="switch" data-change="any" ${anytime(b) ? 'checked' : ''}></label>
    <label class="setting"><span>Count toward my goals<small>${counts(b) ? 'Time here adds to your daily goal and streak.' : 'Time here stays out of your daily goal and streak.'}</small></span><input type="checkbox" class="switch" data-change="counts" ${counts(b) ? 'checked' : ''}></label>
    ${s === 'finished' ? `<label class="setting"><span>Finished on</span><input type="date" data-change="when" value="${b.status.finished}" max="${dayKey()}"></label>` : ''}
    ${notes ? `<div class="desc">${notes.split(/\n{2,}/).map(p => `<p>${esc(p)}</p>`).join('')}</div>` : '<div class="acts"><button data-do="describe">Add a description</button></div>'}`, act)
}
// The description starts out as the one inside the EPUB (stored as "notes", its name before 1.6). An edited version is kept with the book's
// record instead, so it syncs and survives the file being removed.
const notesOf = (b, local) => (b.notes?.v ?? local?.desc ?? '').replace(/ +([,.])(?=\s|$)/g, '$1')
async function editBook(id, atNotes) {
  const m = book(id).meta, had = notesOf(book(id), await idb.get('local', id).catch(() => null))
  sheet(`<h2>Edit details</h2><form data-submit="save">${[['title', 'Title'], ['author', 'Author'], ['series', 'Series'], ['num', 'Number in series']].map(([k, n]) => `<label class="field">${n}<input name="${k}" value="${esc(m[k])}" ${k === 'num' ? 'inputmode="decimal"' : ''} ${k === 'title' ? 'required' : ''} autocomplete="off"></label>`).join('')}<label class="field">Description<textarea name="notes" rows="9">${esc(had)}</textarea></label><div class="row"><button class="btn">Save details</button><button type="button" class="btn quiet" data-do="no">Cancel</button></div></form>`, {
    no: () => details(id),
    save: f => { const v = Object.fromEntries(new FormData(f)), n = parseFloat(v.num), b = book(id); b.meta = { ...b.meta, title: v.title.trim(), author: v.author.trim(), series: v.series.trim(), num: Number.isFinite(n) ? n : null, at: now() }; const t = v.notes.replace(/\r\n?/g, '\n').trim(); if (t !== had) b.notes = { v: t, at: now() }; save(); render(); details(id) },
  })
  if (atNotes) $('[name=notes]').focus()
}
function goals() {
  sheet(`<h2>Goals</h2><form data-submit="save"><label class="field">Minutes a day<input name="daily" type="number" min="1" max="600" value="${S.goals.daily}" required></label><label class="field">Books a year<input name="yearly" type="number" min="1" max="500" value="${S.goals.yearly}" required></label><button class="btn">Save goals</button></form>`, {
    save: f => { const v = new FormData(f); S.goals = { daily: +v.get('daily'), yearly: +v.get('yearly'), at: now() }; save(); closeSheet(); render() },
  })
}
const download = (name, text, type) => { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type })), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9000) }

// ---------------------------------------------------------------- updates
async function newest() {
  const r = await fetch('version.js?' + now(), { cache: 'no-store' }); if (!r.ok) throw new Error('offline')
  const t = await r.text(); return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1))
}
const isNewer = (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0
async function checkUI(b) {
  b.disabled = true; b.textContent = 'Checking…'
  let v; try { v = await newest() } catch { b.disabled = false; b.textContent = 'Check for updates'; return toast('Couldn’t check. Are you online?') }
  if (!isNewer(v.version, APP.version)) { $('#verb').innerHTML = '<p class="mute">You have the latest version.</p>'; return }
  $('#verb').innerHTML = `<div><p><b>Version ${esc(v.version)} is ready.</b></p><ul class="plain">${(v.notes ?? []).map(n => `<li>${esc(n)}</li>`).join('')}</ul><button class="btn" data-do="update">Update now</button></div>`
}
async function applyUpdate(b) {
  b.disabled = true; b.textContent = 'Updating…'
  await persist()
  const later = () => { b.disabled = false; b.textContent = 'Update now'; toast('GitHub is still publishing the new files. Try again in a few minutes.') }
  const reg = await navigator.serviceWorker?.getRegistration(); if (!reg) return location.reload()
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
  try { await reg.update() } catch { return later() }
  const w = reg.waiting ?? reg.installing; if (!w) return later()
  const go = () => { if (w.state === 'installed') w.postMessage('update'); else if (w.state === 'redundant') later() }
  w.addEventListener('statechange', go); go()
}
// Home Screen apps on iPhone have no Downloads list, so there the share sheet offers Save to Files.
async function saveFile(name, data, type) {
  const f = new File([data], name, { type })
  if (navigator.maxTouchPoints > 1 && navigator.canShare?.({ files: [f] })) {
    try { return await navigator.share({ files: [f] }) } catch (e) { if (e.name === 'AbortError') return }
  }
  download(name, f, type)
}
const size = n => n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`
async function fullBackup(b) {
  b.disabled = true
  try {
    const zip = await backupZip([...here], (i, n) => { b.textContent = `Packing ${i} of ${n}…` })
    if (!b.isConnected || !$('#sheet').open) return   // they moved on
    // saving needs a fresh tap, because packing can take a while
    sheet(`<h2>Backup ready</h2><p>${plural(here.size, 'book')} and everything else, ${size(zip.size)}.</p><p class="mute">Keep it somewhere outside this app, such as iCloud Drive.</p><div class="row"><button class="btn" data-do="go">Save backup</button><button class="btn quiet" data-do="back">Done</button></div>`,
      { go: () => saveFile(`daybreak-backup-${dayKey()}.zip`, zip, 'application/zip'), back: () => settings() })
  } catch (e) { if (b.isConnected) settings(); throw e }
}
async function restore(file) {
  if (!file) return
  const { state, books: list } = await openBackup(file), fresh = !here.size
  closeSheet()
  // Type and theme choices belong to a device, so only a brand new one takes them from the backup.
  if (fresh && state.prefs) { Object.assign(prefs, state.prefs, { heard: false }); savePrefs(); Object.assign(looks, state.looks ?? {}); saveLooks() }
  mergeIn(state); save(); render()
  const missing = list.filter(x => !x.id || !here.has(x.id))
  if (missing.length) await addFiles(missing, true)
  else toast('Backup restored')
}

async function settings() {
  const est = await navigator.storage?.estimate?.().catch(() => null)
  const sizes = await Promise.all([...here].map(id => idb.get('local', id))), bytes = sizes.reduce((a, l) => a + (l?.bytes ?? 0), 0), away = books().filter(b => !here.has(b.id)).length
  const syncUI = cloud.on()
    ? `<p>${syncCfg.err ? `<span class="warn">${esc(syncCfg.err)}</span>` : `Synced ${syncCfg.last ? new Date(syncCfg.last).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'soon'}.`}</p><div class="row"><button class="btn quiet" data-do="now">Sync now</button><button class="btn quiet" data-do="off">Stop syncing this device</button></div>`
    : `<p>Keeps your library list, places, highlights, goals and stats the same on your Mac and iPhone, through a secret GitHub gist. Book files are never sent.</p>
      <ol class="plain"><li><a href="https://github.com/settings/tokens/new?scopes=gist&description=Daybreak%20sync" target="_blank" rel="noopener">Create a GitHub token</a> with only the <b>gist</b> permission.</li><li>Paste it here, on each device.</li></ol>
      <form data-submit="connect" class="row"><input name="token" type="password" aria-label="GitHub token" autocomplete="off" required><button class="btn">Turn on sync</button></form>
      <p class="mute">A secret gist isn’t listed anywhere, but anyone who has its link can read it. That includes book titles, highlights and your notes.</p>`
  sheet(`<h2>Settings</h2><h3>Sync</h3>${syncUI}
    <h3>Reading</h3><div class="row"><button class="btn quiet" data-do="look">Appearance</button><button class="btn quiet" data-do="voice">Voice</button><button class="btn quiet" data-do="goals">Goals</button></div>
    <h3>Trivia</h3><label class="setting"><span>Show cards</span><select data-change="often">${Object.entries(trivia.OFTEN).map(([k, v]) => `<option value="${k}" ${prefs.trivia === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label><p class="mute">Cards appear after some chapters and when you meet your daily goal, and collect in your Notebook.</p><div class="row"><button class="btn quiet" data-do="packs">Trivia packs${trivia.added().length ? ` (${trivia.added().length})` : ''}</button></div>
    <h3>Backup</h3><p>A full backup is one ZIP with your books, places, highlights, stats and settings. Without books, it’s a much smaller file.</p><div class="row">${here.size ? `<button class="btn quiet" data-do="saveAll">Back up with books (${size(bytes)})</button>` : ''}<button class="btn quiet" data-do="save">Back up without books</button><button class="btn quiet" data-do="load">Restore a backup</button></div>${away ? `<p class="mute">${plural(away, 'book')} in your library ${away === 1 ? 'isn’t' : 'aren’t'} on this device, so the full backup can’t include ${away === 1 ? 'its file' : 'their files'}.</p>` : ''}<input id="restore" type="file" accept=".json,.zip,application/json,application/zip" data-change="restore" hidden>
    <h3>Storage</h3><p class="mute">${plural(here.size, 'book')} on this device${est?.usage ? `, using ${(est.usage / 1048576).toFixed(0)} MB` : ''}.</p>
    <h3>Version</h3><p id="ver">Daybreak ${APP.version}, ${fmtDate(APP.date, { month: 'long', day: 'numeric', year: 'numeric' })}</p><div class="row" id="verb"><button class="btn quiet" data-do="check">Check for updates</button></div>`, {
    check: checkUI, update: applyUpdate,
    connect: async f => { const b = f.querySelector('button'); b.disabled = true; b.textContent = 'Connecting…'; try { await cloud.connect(new FormData(f).get('token')); toast('Sync is on'); render() } finally { settings() } },
    now: async () => { await cloud.sync(); render(); settings() }, off: () => { cloud.disconnect(); settings() },
    often: i => { prefs.trivia = i.value; savePrefs(); render() },
    packs,
    look: () => reader.appearance(), voice: () => voiceSheet(), goals, save: () => saveFile(`daybreak-backup-${dayKey()}.json`, backupJSON(), 'application/json'), saveAll: fullBackup,
    load: () => $('#restore').click(),
    restore: i => restore(i.files[0]),
  })
}
async function packs() {
  await trivia.load()
  const row = p => { const b = trivia.bookFor(p); return `<li><span><b>${esc(p.title)}</b><small>${plural(p.cards.length, 'card')}${b ? `, ${trivia.cardsOf(b).length} collected` : '. This book isn’t in your library yet.'}</small></span><button class="btn quiet" data-do="unpack" data-id="${esc(p.id)}" aria-label="Remove the pack for ${esc(p.title)}">Remove</button></li>` }
  const l = trivia.added().sort((a, b) => sortKey(a.title).localeCompare(sortKey(b.title)))
  sheet(`<h2>Trivia packs</h2><div class="row"><button class="btn" data-do="pack">Add packs</button><button class="btn quiet" data-do="back">Back to Settings</button></div><input id="pack" type="file" accept=".json,application/json" data-change="pack" multiple hidden>
    ${l.length ? `<ul class="packs">${l.map(row).join('')}</ul>` : '<p class="mute gap">Nothing added yet. A pack is a small file with cards for one book.</p>'}<p class="mute gap">Built in: ${esc(trivia.included().join(', '))}.</p>`, {
    back: () => settings(),
    pack: async i => {
      if (!i.files) return $('#pack').click()
      const ok = [], bad = []
      for (const f of i.files) try { ok.push(await trivia.addPack(f)) } catch (e) { bad.push(`${f.name}: ${e.message}`) }
      if (ok.length) { render(); await packs() }
      const [o] = ok
      if (bad.length) toast(bad[0]); else if (ok.length > 1) toast(`Added ${ok.length} packs`)
      else if (o) toast(o.book ? `Added ${plural(o.pack.cards.length, 'card')} for ${o.book.meta.title}` : `Added. The cards will appear once ${o.pack.title} is in your library.`)
    },
    unpack: b => { trivia.dropPack(b.dataset.id); render(); packs() },
  })
}
function exportMarks(only) {
  const at = m => `*${m.chapter ? m.chapter + ', ' : ''}${Math.round(m.pct * 100)}%*`
  const page = b => {
    const hl = ofKind(b.id, 'highlight'), bm = ofKind(b.id, 'bookmark'), note = journal(b.id).trim()
    return [`# ${b.meta.title}\n${b.meta.author}`, note && `## Note\n\n${note}`,
      hl.length && `## Highlights\n\n${hl.map(m => `> ${m.text.replace(/\n+/g, '\n> ')}\n\n${m.note ? m.note + '\n\n' : ''}${at(m)}`).join('\n\n')}`,
      bm.length && `## Bookmarks\n\n${bm.map(m => `- ${m.text ? m.text + '… ' : ''}${at(m)}`).join('\n')}`].filter(Boolean).join('\n\n')
  }
  const list = only ? [book(only)] : books().filter(b => hasNote(b) || marks(b.id).length)
  saveFile(only ? `${book(only).meta.title.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'Book'} notebook.md` : 'notebook.md', list.map(page).join('\n\n') + '\n', 'text/markdown')
}

document.addEventListener('open-notebook', e => { tab = 'marks'; markBook = e.detail; render(); scrollTo(0, 0) })
const ACTS = {
  tab: go, reel: id => { const i = shown.indexOf(id); if (id === hero) openBook(id); else roll(i) }, open: openBook, book: details, add: pick, settings, goals, 'export-marks': exportMarks,
  view: () => { prefs.view = prefs.view === 'list' ? 'grid' : 'list'; savePrefs(); render() },
  filter: id => { prefs.filter = id; savePrefs(); render() },
  note: id => openNote(id), 'hl-book': id => { markBook = id; render(); scrollTo(0, 0) }, 'edit-mark': id => reader.editMark(S.marks[id]), 'rm-mark': id => reader.removeMark(S.marks[id]),
  goto: async id => { const m = S.marks[id]; if (!here.has(m.book)) return details(m.book); await openBook(m.book, 'mark'); reader.jump(m.cfi) },
}
$('#app').addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) ACTS[b.dataset.act](b.dataset.id) })
main.addEventListener('input', e => { if (e.target.id === 'q') { query = e.target.value; $('#shelf').innerHTML = shelf() } })
main.addEventListener('change', e => { if (e.target.dataset.pref) { prefs[e.target.dataset.pref] = e.target.value; savePrefs(); render() } })

// Mac web app in Safari, filling the screen: leave room for the toolbar Safari may draw on top
if (navigator.standalone && navigator.maxTouchPoints) document.documentElement.classList.add('ios')
const mac = /Macintosh/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent) && !navigator.maxTouchPoints && matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches
const fit = () => document.documentElement.classList.toggle('macfull', mac && screen.height - innerHeight < 100)
addEventListener('resize', fit); fit()

let depth = 0
const hasFiles = e => e.dataTransfer?.types?.includes('Files') && !reader.isOpen()
addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; $('#drop').hidden = false } })
addEventListener('dragleave', e => { if (hasFiles(e) && --depth <= 0) { depth = 0; $('#drop').hidden = true } })
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault() })
addEventListener('drop', e => { if (hasFiles(e)) { e.preventDefault(); depth = 0; $('#drop').hidden = true; addFiles(e.dataTransfer.files) } })
document.addEventListener('visibilitychange', () => { if (document.hidden) persist(); else soon() })

try {
  await load(); await loadHere(); await loadCovers(); trivia.load().then(() => { if (tab === 'marks') render() })
  render()
  onChange(soon)
  cloud.beforePull(flushNote)
  cloud.onPulled(() => { soon(); refreshNote(); reader.pulled() })
  cloud.start()
} catch (e) {
  console.error(e)
  main.innerHTML = '<p class="empty">This browser won’t let the app store anything. Private browsing often causes that. Try a normal window.</p>'
}
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {})
  setTimeout(() => newest().then(v => { if (isNewer(v.version, APP.version) && !reader.isOpen() && !$('#sheet').open) toast(`Version ${v.version} is ready`, 'See update', async () => { await settings(); const b = $('[data-do=check]'); b.scrollIntoView(); checkUI(b) }) }, () => {}), 4000)
}
