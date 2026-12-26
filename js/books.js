// Reading an EPUB's details when it's added, and showing covers.
import { makeBook } from '../vendor/foliate/view.js'
import { S, idb, book, now, save, esc } from './store.js'

const BACK = /acknowledg|about[ _-]?the[ _-]?(author|publisher|translator)|abouttheauthor|also[ _-]?by|other[ _-]?(books|titles)|by[ _-]the[ _-]same|newsletter|copyright|colophon|excerpt|teaser|preview|sneak[ _-]?peek|adcard|torad|^contents|\bcontents\b|discover[ _-]?more|reading[ _-]?group|discussion[ _-]?questions|author.?s[ _-]?note|endnotes|^notes$|bibliography|^index$|credits|back[ _-]?cover|advert/i

const text = v => typeof v === 'string' ? v : v ? Object.values(v)[0] : ''
export const words = s => (s.match(/[\p{L}\p{N}’'-]+/gu) ?? []).length
const slug = s => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80)

function readMeta(m, file) {
  let title = text(m.title).trim() || file.name.replace(/\.epub$/i, '')
  const people = [m.author ?? []].flat().map(a => typeof a === 'string' ? a : text(a.name)).filter(Boolean)
    // "Dugoni, Robert" -> "Robert Dugoni", but leave "Smith, Jr." style and lists alone
    .map(n => /^[^,]+, [^,]+$/.test(n) && !/, (jr|sr|ii|iii|phd|md)\.?$/i.test(n) ? n.split(', ').reverse().join(' ') : n)
  const raw = `${title}|${people.join('|')}`
  const ser = [m.belongsTo?.series ?? []].flat()[0]
  const series = text(ser?.name), num = Number.isFinite(+ser?.position) ? +ser.position : null
  // "Keera Duggan 01-Her Deadly Game" -> "Her Deadly Game"
  if (series && title.toLowerCase().startsWith(series.toLowerCase()))
    title = title.slice(series.length).replace(/^[\s,#]*(book\s*)?\d+(\.\d+)?\s*[-–—:.]\s*/i, '').trim() || title
  const desc = new DOMParser().parseFromString((m.description ?? '').replace(/<\/(p|div)>|<br\s*\/?>/gi, '\n'), 'text/html').body.textContent.trim().replace(/\s*\n\s*/g, '\n\n')
  return { id: slug(raw), meta: { title, author: people.join(', '), series: series || '', num: series ? num : null }, desc }
}

// Works out where each chapter starts and where the story really ends, so 100% means
// "the last page of the story" and not "after eleven pages of ads for other books".
async function measure(bk) {
  const w = []
  for (const s of bk.sections) {
    if (s.linear === 'no') { w.push(0); continue }
    try { const d = await s.createDocument(); w.push(words(d.body?.textContent ?? d.documentElement.textContent)) } catch { w.push(0) }
  }
  const cum = [0]; for (const n of w) cum.push(cum.at(-1) + n)
  const own = {}, ticks = []
  const walk = async items => {
    for (const it of items ?? []) {
      try { const r = await bk.resolveHref(it.href); if (r && own[r.index] == null) { own[r.index] = it.label?.trim() ?? ''; ticks.push([cum[r.index], own[r.index]]) } } catch {}
      await walk(it.subitems)
    }
  }
  await walk(bk.toc)
  let end = w.length
  for (let i = w.length - 1; i > 0; i--) {
    const name = `${bk.sections[i].id}`.split('/').at(-1).replace(/\.x?html?$/i, '')
    if (own[i] != null ? BACK.test(own[i]) || BACK.test(name) : BACK.test(name) || w[i] < 30) end = i
    else break
  }
  let story = cum[end]
  if (story < cum.at(-1) * .55 || !story) story = Math.max(1, cum.at(-1))
  return { words: w, story, ticks: ticks.sort((a, b) => a[0] - b[0]).filter(t => t[0] < story) }
}

async function shrink(blob, width = 480) {
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image(); img.src = url; await img.decode()
    const k = Math.min(1, width / img.naturalWidth), c = document.createElement('canvas')
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
    return await new Promise(ok => c.toBlob(ok, 'image/jpeg', .85))
  } finally { URL.revokeObjectURL(url) }
}

export const here = new Set()     // ids whose file is on this device
export const loadHere = async () => { here.clear(); for (const k of await idb.keys('files')) here.add(k) }

export async function addFile(file, knownId) {
  const buf = await file.arrayBuffer()
  const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength))
  if (head[0] !== 0x50 || head[1] !== 0x4b) throw new Error('is not an EPUB file')
  let bk
  try { bk = await makeBook(new File([buf], 'book.epub', { type: 'application/epub+zip' })) } catch (e) { console.error(e); throw new Error('could not be opened. The file may be damaged') }
  const { id: ownId, meta, desc } = readMeta(bk.metadata ?? {}, file), id = knownId ?? ownId
  const m = await measure(bk)
  if (!m.words.some(Boolean)) throw new Error('has no readable text. It may still have DRM on it')
  let cover = null
  try { const c = await bk.getCover?.(); if (c) cover = await (await shrink(c)).arrayBuffer() } catch {}   // plain bytes: Safari can refuse to store Blobs
  await idb.set('files', id, buf)
  await idb.set('local', id, { ...m, desc, bytes: buf.byteLength })
  if (cover) await idb.set('covers', id, cover)
  forgetCover(id); here.add(id)
  const known = book(id), fresh = !known || known.gone?.v
  if (!known) S.books[id] = { id, meta: { ...meta, story: m.story, at: now() }, added: { v: now(), at: now() } }
  else if (known.gone?.v) { known.gone = { v: false, at: now() }; known.added = { v: now(), at: now() } }
  save()
  return { id, fresh }
}
export async function removeFile(id) { await idb.del('files', id); here.delete(id) }
export async function removeBook(id) {
  await removeFile(id); await idb.del('covers', id); await idb.del('local', id); forgetCover(id)
  S.books[id].gone = { v: true, at: now() }; save()
}

// ---- covers
const urls = new Map()
const forgetCover = id => { if (urls.get(id)) URL.revokeObjectURL(urls.get(id)); urls.delete(id) }
export async function loadCovers() {
  for (const id of await idb.keys('covers')) if (!urls.has(id)) { const b = await idb.get('covers', id); if (b) urls.set(id, URL.createObjectURL(new Blob([b], { type: 'image/jpeg' }))) }
}
const CLOTH = ['#39427c', '#6b3f7c', '#8c3f5c', '#2f6470', '#94552f', '#4a5a37', '#50506a']
export function cover(b, cls = '') {
  const u = urls.get(b.id)
  if (u) return `<span class="cover ${cls}"><img src="${u}" alt="" draggable="false"></span>`
  let h = 0; for (const c of b.id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return `<span class="cover cloth ${cls}" style="--cloth:${CLOTH[h % CLOTH.length]}"><b>${esc(b.meta.title)}</b><i>${esc(b.meta.author)}</i></span>`
}
