// Backups: a small JSON file, or a ZIP that also holds every EPUB on this device.
import { S, idb, book, prefs, looks } from './store.js'
const JSON_NAME = 'daybreak-backup.json'

export const backupJSON = (files = {}) => JSON.stringify({ ...S, prefs, looks, files })

// A plain, uncompressed ZIP. EPUBs are already compressed, so squeezing them again gains nothing.
// Never let an EPUB be the first entry: it is a ZIP too, and macOS identifies a file by its first
// bytes, so it would refuse to open the whole thing. The folder and the JSON go first.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n })
const crc32 = u8 => { let c = ~0; for (let i = 0; i < u8.length; i++) c = TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8); return ~c >>> 0 }
function zipper() {
  const parts = [], central = [], d = new Date()
  const time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, date = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate()
  let at = 0
  const head = (sig, name, crc, size, offset) => {
    const c = offset != null, h = new DataView(new ArrayBuffer(c ? 46 : 30)); let p = 0
    const u16 = v => { h.setUint16(p, v, true); p += 2 }, u32 = v => { h.setUint32(p, v, true); p += 4 }
    u32(sig); if (c) u16(3 << 8 | 20)   // made on Unix, so permissions count
    u16(20); u16(0x800); u16(0); u16(time); u16(date); u32(crc); u32(size); u32(size); u16(name.length); u16(0)
    if (c) { u16(0); u16(0); u16(0); u32(((name.at(-1) === 47 ? 0o40755 : 0o100644) << 16 | (name.at(-1) === 47 ? 16 : 0)) >>> 0); u32(offset) }
    return h.buffer
  }
  return {
    add(filename, buf) {
      const name = new TextEncoder().encode(filename), u8 = new Uint8Array(buf), crc = crc32(u8)
      if (at + u8.length > 4e9) throw new Error('That’s more than one ZIP file can hold (4 GB). Free up some books first.')
      parts.push(new Blob([head(0x04034b50, name, crc, u8.length), name, u8]))   // a Blob, so big libraries needn't sit in memory
      central.push(head(0x02014b50, name, crc, u8.length, at), name)
      at += 30 + name.length + u8.length
    },
    done() {
      const dir = new Blob(central), e = new DataView(new ArrayBuffer(22)), n = central.length / 2
      e.setUint32(0, 0x06054b50, true); e.setUint16(8, n, true); e.setUint16(10, n, true); e.setUint32(12, dir.size, true); e.setUint32(16, at, true)
      return new Blob([...parts, dir, e.buffer], { type: 'application/zip' })
    },
  }
}

export async function backupZip(ids, progress) {
  const z = zipper(), files = {}, used = new Set()
  for (const id of ids) {
    const m = book(id)?.meta ?? { title: id }
    const base = `${m.author ? m.author.split(', ').slice(0, 2).join(' and ') + ' - ' : ''}${m.title}`.replace(/[^\p{L}\p{N} ._()-]+/gu, '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Book'
    let name = `${base}.epub`; for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base} (${k}).epub`
    used.add(name.toLowerCase()); files[`Books/${name}`] = id
  }
  z.add('Books/', new ArrayBuffer(0))
  z.add(JSON_NAME, new TextEncoder().encode(backupJSON(files)))
  let i = 0
  for (const [name, id] of Object.entries(files)) {
    progress(++i, ids.length)
    const buf = await idb.get('files', id); if (buf) z.add(name, buf)
  }
  return z.done()
}

// Accepts either kind. Returns the saved state, and the books as things that load when needed.
export async function openBackup(file) {
  const bad = () => new Error('That file isn’t a Daybreak backup.')
  const parse = t => { let v; try { v = JSON.parse(t) } catch {} if (!v?.books || !v?.days) throw bad(); return v }
  const sig = new Uint8Array(await file.slice(0, 2).arrayBuffer())
  if (sig[0] !== 0x50 || sig[1] !== 0x4b) return { state: parse(await file.text()), books: [] }
  const { configure, ZipReader, BlobReader, TextWriter, BlobWriter } = await import('../vendor/foliate/vendor/zip.js')
  configure({ useWebWorkers: false })
  let entries; try { entries = await new ZipReader(new BlobReader(file)).getEntries() } catch { throw bad() }
  const j = entries.find(e => e.filename.split('/').at(-1) === JSON_NAME); if (!j) throw bad()
  const state = parse(await j.getData(new TextWriter())), root = j.filename.slice(0, -JSON_NAME.length)
  const books = entries.filter(e => /\.epub$/i.test(e.filename) && !e.filename.startsWith('__MACOSX')).map(e => {
    const name = e.filename.split('/').at(-1)
    return { name, id: state.files?.[e.filename.slice(root.length)], load: async () => new File([await e.getData(new BlobWriter('application/epub+zip'))], name, { type: 'application/epub+zip' }) }
  })
  return { state, books }
}
