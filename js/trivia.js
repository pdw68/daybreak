// Trivia cards: small surprises at the end of some chapters and when the daily goal is met.
// trivia/random.json suits any book. trivia/books.json, and packs added by hand (S.packs), belong to one book each.
// S.cards remembers which cards have turned up, and when.
import { S, book, books, prefs, savePrefs, save, now, esc, status, pct, anytime, readCount } from './store.js'

const ODDS = { rare: .2, some: .4, often: .75 }
export const OFTEN = { off: 'Off', rare: 'Now and then', some: 'Sometimes', often: 'Often' }
let random = [], shipped = [], ready
export const load = () => ready ??= Promise.all(['random', 'books'].map(f => fetch(`trivia/${f}.json`).then(r => r.json()))).then(([r, b]) => { random = r.cards; shipped = b.packs }).catch(e => { ready = null; console.warn('trivia:', e) })

// ---- which pack goes with which book
const plain = t => String(t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[:(]/)[0].replace(/^(the|a|an) /, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const surname = a => plain(String(a ?? '').split(/,| and |&/)[0]).split(' ').at(-1)
export const added = () => Object.values(S.packs).filter(p => !p.gone)
export const included = () => shipped.map(p => p.title)
export const bookFor = p => books().find(b => fits(p, b))
const fits = (p, b) => plain(p.title) === plain(b.meta.title) && (!p.author || !b.meta.author || plain(b.meta.author).includes(surname(p.author)))
export const packFor = b => b && (added().find(p => fits(p, b)) ?? shipped.find(p => fits(p, b)))
const key = (p, c) => `${p ? p.id : 'random'}:${c.id}`

// ---- what has been collected. Finishing a book turns over the rest of its pack.
const share = b => b.of?.v ? readCount(b) / b.of.v : 0
export const done = b => anytime(b) ? share(b) >= 1 : status(b) === 'finished'
export const cardsOf = b => { const p = packFor(b); return p ? p.cards.filter(c => done(b) || S.cards[key(p, c)]).sort((x, y) => (S.cards[key(p, x)] ?? Infinity) - (S.cards[key(p, y)] ?? Infinity)) : [] }
export const totalOf = b => packFor(b)?.cards.length ?? 0
export const randoms = () => random.filter(c => S.cards[key(null, c)]).sort((x, y) => S.cards[key(null, y)] - S.cards[key(null, x)])
export const randomTotal = () => random.length

const link = c => /^https:\/\//.test(c.u ?? '')
// An interview behind a safe card may not be safe itself, so links wait until the book is finished.
export const face = (c, open) => `<b>${esc(c.t)}</b><p>${esc(c.b)}</p><small>${c.s ? `Source: ${open && link(c) ? `<a href="${esc(c.u)}" target="_blank" rel="noopener">${esc(c.s)}</a>` : esc(c.s)}` : ''}</small>`
export const list = (cs, open) => `<div class="cards">${cs.map(c => `<div class="tcard">${face(c, open)}</div>`).join('')}</div>`

// ---- dealing
function deal(b) {
  const p = packFor(b), at = anytime(b) ? share(b) : pct(b), fresh = p ? p.cards.filter(c => !S.cards[key(p, c)] && (done(b) || (c.after ?? 0) <= at)) : []
  const unseen = random.filter(c => !S.cards[key(null, c)])
  const pick = a => a[Math.floor(Math.random() * a.length)]
  if (fresh.length && (Math.random() < .75 || !unseen.length)) return [p, pick(fresh)]
  if (unseen.length) return [null, pick(unseen)]
  return random.length ? [null, random.reduce((x, y) => S.cards[key(null, x)] <= S.cards[key(null, y)] ? x : y)] : null   // seen them all: the oldest comes round again
}
const box = document.querySelector('#card')
let H, waiting = false, timer             // H: { id(), busy() } from the reader
export const attach = h => H = h
export const hide = () => { clearTimeout(timer); box.hidden = true }
export const showing = () => !box.hidden
const reset = () => { waiting = false; hide() }

// why: 'goal' always brings a card. 'chapter' leaves it to chance, but never makes you wait longer than four chapters.
export function maybe(why) {
  if (prefs.trivia === 'off') return
  if (why === 'chapter') {
    if (now() - (prefs.cardAt ?? 0) < 8 * 60000) return
    if (Math.random() >= ODDS[prefs.trivia] && (prefs.dry ?? 0) < 3) { prefs.dry = (prefs.dry ?? 0) + 1; return savePrefs() }
  }
  prefs.dry = 0; prefs.cardAt = now(); savePrefs()
  waiting = true; bring(why === 'goal' ? 2200 : 900)
}
// Shows a card that is due, unless the voice is reading or something else is open. Then it keeps.
export function bring(wait = 700) {
  if (!waiting) return
  clearTimeout(timer)
  timer = setTimeout(async () => {
    await load(); const id = H.id()
    if (!waiting || !id || H.busy() || document.hidden) return
    const b = book(id), d = deal(b); waiting = false; if (!d) return
    const [p, c] = d; S.cards[key(p, c)] = now(); save()
    box.querySelector('div').innerHTML = face(c, !p || done(b))
    box.querySelector('h2').textContent = p ? 'About this book' : 'Did you know?'
    box.hidden = false
  }, wait)
}
export const leave = reset
box.addEventListener('click', e => { if (!e.target.closest('a')) hide() })
document.addEventListener('visibilitychange', () => { if (!document.hidden) bring() })

// ---- packs from outside
export async function addPack(file) {
  const no = t => { throw Error(t) }
  if (file.size > 500000) no('That file is too big to be a trivia pack.')
  let p; try { p = JSON.parse(await file.text()) } catch { no('That file isn’t a trivia pack.') }
  if (p?.daybreak !== 'trivia' || !p.title || !Array.isArray(p.cards)) no('That file isn’t a trivia pack.')
  const str = (v, n) => String(v ?? '').slice(0, n), ids = new Set()
  const cards = p.cards.slice(0, 200).filter(c => c?.t && c?.b).map((c, i) => { let id = str(c.id, 80) || 'c' + i; while (ids.has(id)) id += '-'; ids.add(id)
    return { id, t: str(c.t, 120), b: str(c.b, 700), s: str(c.s, 120), u: link(c) ? str(c.u, 500) : '', ...(c.after > 0 && c.after <= 1 ? { after: +c.after } : {}) } })
  if (!cards.length) no('There aren’t any cards in that pack.')
  const id = (str(p.id, 80) || plain(p.title)).replace(/[^\w-]+/g, '-')
  if (id === 'random') no('That file isn’t a trivia pack.')
  S.packs[id] = { id, title: str(p.title, 200), author: str(p.author, 200), cards, at: now() }; save()
  return { pack: S.packs[id], book: books().find(b => fits(S.packs[id], b)) }
}
export const dropPack = id => { S.packs[id] = { id, gone: true, at: now() }; save() }
