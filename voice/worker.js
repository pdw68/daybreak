// Runs one AI voice off the main thread. Messages in: load, say. Messages out: progress, ready, said, error.
import vocab from './vocab.js'
import { fastKokoro } from './fast.js'
const CDN = ['https://cdn.jsdelivr.net/npm/', 'https://unpkg.com/']
const MISAKI = 'misaki-js@0.2.0/'
const seq = (pkg, ext, from, to, name = i => i) => Array.from({ length: to - from + 1 }, (_, i) => `${pkg}/${name(from + i)}${ext}`)
const PARTS = seq('kokoro-q8-shards@1.0.0', '.bin', 0, 5, i => 'kokoro-q8.part' + i), SIZE = 92361116
let ort, engine, setCores, size, relaxed = false, got = 0, total = 0
const helpers = []

async function store() { try { return await caches.open('voice-daybreak-models') } catch { return null } }
async function grab(path) {               // from this device if we have it, otherwise the first host that answers
  const key = 'https://voice.test/' + path, c = await store(), hit = await c?.match(key)
  if (hit) return new Uint8Array(await hit.arrayBuffer())
  let err
  for (const host of CDN) for (let go = 0; go < 2; go++) try {
    const r = await fetch(host + path, { mode: 'cors', credentials: 'omit' })
    if (!r.ok) throw Error(`${new URL(host).host} answered ${r.status}`)
    const bytes = new Uint8Array(await r.arrayBuffer())
    try { await c?.put(key, new Response(bytes)) } catch {}
    return bytes
  } catch (e) { err = e }
  throw Error('Download failed: ' + err.message)
}
async function file({ size, parts }) {
  const out = new Uint8Array(size); let at = 0
  for (const p of parts) {
    const b = await grab(p); if (at + b.length > size) throw Error('A download came through the wrong size')
    out.set(b, at); at += b.length; got += b.length
    postMessage({ type: 'progress', got, total })
  }
  if (at !== size) throw Error('A download came through the wrong size')
  return out
}
const json = async p => JSON.parse(new TextDecoder().decode(await grab(p)))

const here = async (p, f) => { const r = await fetch(new URL(p, location.href)); if (!r.ok) throw Error('Part of this page is missing: ' + p); return f(await r.arrayBuffer()) }
async function load(m) {
  total = SIZE; got = 0; ort = await import('./ort.wasm.min.mjs')
  ort.env.wasm.wasmPaths = new URL('./', location.href).href; ort.env.wasm.numThreads = m.ort; ort.env.logLevel = 'error'
  // idle helper threads normally spin at full speed; make them sleep so they don't fight over the fast cores
  const start = b => ort.InferenceSession.create(b, { executionProviders: ['wasm'], graphOptimizationLevel: 'all', extra: { session: { intra_op: { allow_spinning: '0' } } } })
  const box = { raw: await file({ size: SIZE, parts: PARTS }) }
  postMessage({ type: 'starting' })
  const recipe = await here('recipe.bin', b => new Uint8Array(b))
  let wasm = await here('filtr.wasm', b => b); relaxed = WebAssembly.validate(wasm); if (!relaxed) wasm = await here('filt.wasm', b => b)
  const run = await fastKokoro({ ort, start, box, recipe, wasm, threads: m.threads, spawn: d => new Promise((ok, no) => { const w = new Worker('pool.js'); const late = setTimeout(() => no(Error('A helper never answered')), 15000); w.onmessage = () => { clearTimeout(late); ok() }; w.onerror = e => no(Error(e.message || 'A helper would not start')); w.postMessage(d); helpers.push(w) }) })
  setCores = run.cores; size = () => run.memory.buffer.byteLength; engine = await kokoro(run)
}

async function kokoro(run) {
  const { createEnglishG2P } = await import('./misaki/index.js')
  const g2p = createEnglishG2P({ json: n => json(`${MISAKI}data/${n}`), binary: async n => { const b = await grab(`${MISAKI}data/${n}`); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) } })
  const say = {}, styles = {}
  return async (text, voice) => {
    const lang = voice[0] === 'b' ? 'gb' : 'us'
    say[lang] ??= await g2p(lang)
    styles[voice] ??= new Float32Array((await grab(`kokoro-js@1.2.1/voices/${voice}.bin`)).slice().buffer)
    const ids = [...say[lang](text)].map(c => vocab[c]).filter(i => i !== undefined).slice(0, 510)
    if (!ids.length) return { pcm: new Float32Array(2400), rate: 24000 }
    const at = 256 * Math.min(ids.length - 1, 509)
    const t = await run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from([0, ...ids, 0].map(BigInt)), [1, ids.length + 2]),
      style: new ort.Tensor('float32', styles[voice].slice(at, at + 256), [1, 256]),
      speed: new ort.Tensor('float32', [1], [1]),
    })
    return { pcm: new Float32Array(t.data), rate: 24000, parts: run.parts, vr: run.vr }
  }
}

function wav({ pcm, rate }, pause) {      // trims dead air, evens the volume, adds the pause we want
  let a = 0, b = pcm.length, top = 0
  for (const v of pcm) { const m = Math.abs(v); if (!(m < 4)) throw Error('The voice produced noise instead of speech'); if (m > top) top = m }
  const quiet = top * .012; while (a < b && Math.abs(pcm[a]) < quiet) a++; while (b > a && Math.abs(pcm[b - 1]) < quiet) b--
  a = Math.max(0, a - rate * .03 | 0); b = Math.min(pcm.length, b + rate * .06 | 0)
  const n = b - a + (rate * pause | 0), g = top > .02 ? Math.min(3, .85 / top) : 1, d = new DataView(new ArrayBuffer(44 + n * 2))
  const s = (o, t) => [...t].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)))
  s(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true)
  d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); s(36, 'data'); d.setUint32(40, n * 2, true)
  for (let i = a, o = 44; i < b; i++, o += 2) d.setInt16(o, pcm[i] * g * 32767, true)
  return { buf: d.buffer, secs: n / rate }
}

let line = Promise.resolve(), latest = 0
const breathe = () => new Promise(ok => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok() }; c.port2.postMessage(0) })   // lets a newer request in
onmessage = ({ data: m }) => { latest = m.run ?? latest; line = line.then(async () => {
  if (m.type === 'say') await breathe()
  if (m.type === 'say' && m.run !== latest) return      // they jumped somewhere else
  try {
    if (m.type === 'load') { await load(m); setCores(m.cores); await engine('Ready when you are.', m.voice); postMessage({ type: 'ready', relaxed, real: ort.env.wasm.numThreads }) }   // the first sentence is always slow, so get it out of the way
    else if (m.type === 'cores') setCores(m.n)
    else { const t = performance.now(), made = await engine(m.text, m.voice), r = wav(made, m.pause); postMessage({ type: 'said', n: m.n, run: m.run, ...r, parts: made.parts, vr: made.vr, mem: size(), took: (performance.now() - t) / 1000 }, [r.buf]) }
  } catch (e) { postMessage({ type: 'error', at: m.type, n: m.n, run: m.run, text: String(e?.message ?? e).slice(0, 300) }) }
}) }
postMessage({ type: 'up' })
