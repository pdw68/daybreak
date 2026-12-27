// Kokoro in three pieces: ONNX Runtime does the text side, filt.wasm does the slow filters, ONNX Runtime finishes.
const G = '/decoder/decoder/generator/'
export function split(recipe, raw) {        // rebuilds the smaller models out of the original file
  const n = new DataView(recipe.buffer, recipe.byteOffset).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(recipe.subarray(4, 4 + n))), lit = recipe.subarray(4 + n)
  let at = 0; const out = { blocks: h.blocks, lit }
  for (const k of ['a', 'm', 'b']) { const b = new Uint8Array(h[k].size); let o = 0; for (const [q, len] of h[k].ops) { b.set(q < 0 ? lit.subarray(at, at + len) : raw.subarray(q, q + len), o); if (q < 0) at += len; o += len } out[k] = b }
  return out
}
export async function filters({ wasm, blocks, lit, raw, threads, spawn }) {
  const memory = new WebAssembly.Memory({ initial: 640, maximum: 6144, shared: true })
  const module = await WebAssembly.compile(wasm), x = (await WebAssembly.instantiate(module, { env: { memory } })).exports
  let top = x.__heap_base.value + 15 & ~15
  const need = n => { const more = Math.ceil((n - memory.buffer.byteLength) / 65536); if (more > 0) memory.grow(more) }
  const take = n => { const p = top; top = top + n + 63 & ~63; need(top); return p }
  const f32 = (p, n) => new Float32Array(memory.buffer, p, n)
  const tw = f32(x.twiddles(), 128); for (let i = 0; i < 64; i++) { tw[2 * i] = Math.cos(Math.PI * i / 32); tw[2 * i + 1] = Math.sin(Math.PI * i / 32) }
  const scratch = take(8 << 20), biggest = take(256 * 256 * 12), table = blocks.map(b => take(b.length * 32))
  blocks.forEach((b, i) => b.forEach((c, j) => {
    const k4 = (c.K + 3 >> 2) * 4, w = take(c.C * c.C * k4), bias = take(c.C * 8)
    new Uint8Array(memory.buffer).set(raw.subarray(c.w, c.w + c.C * c.C * c.K), biggest); x.pack(biggest, c.C, c.K, c.z, w)
    new Uint8Array(memory.buffer).set(lit.subarray(c.lit, c.lit + c.C * 8), bias)
    const d = new DataView(memory.buffer), p = table[i] + j * 32
    d.setInt32(p, c.C, true); d.setInt32(p + 4, c.K, true); d.setInt32(p + 8, c.d, true); d.setFloat32(p + 12, c.s, true); d.setFloat32(p + 16, c.z, true); d.setUint32(p + 20, w, true); d.setUint32(p + 24, bias, true); d.setUint32(p + 28, bias + c.C * 4, true)
  }))
  // time each kernel shape on this chip and keep the best
  x.setup(5, scratch); let vr = 5, best = 1e9; const W = scratch + 65536, X = W + 65536
  for (let r = 0; r < 3; r++) for (const v of [3, 4, 5]) { const t = performance.now(); x.kerntest(v, 256, W, X, Math.round(30000 / v)); const s = performance.now() - t; if (s < best) { best = s; vr = v } }
  x.setup(vr, scratch)
  for (let i = 1; i < threads; i++) await spawn({ module, memory, sp: take(131072) + 131072, n: i })   // one at a time: Safari trips over several at once
  const base = top
  return { vr, memory, cores: n => { if (!x.cores(n)) throw Error('Some processor cores never woke up') },
    run({ up0, src0, src1, ada, ups }) {     // ups: the little upsampling model that sits between the two halves
      top = base
      const A = take(4 * ada.length); f32(A, ada.length).set(ada)
      const half = async (C, first, src, up) => {
        const T = src.length / C, n = C * T, S = take(n * 4), U = take(n * 4), O = take(n * 4), work = take(n * 8 + 159 * C * 60 * 4 + 64)
        const a = i => A + 4 * (i < 4 ? i * 6 * 512 : 4 * 6 * 512 + (i - 4) * 6 * 256)
        f32(S, n).set(src); x.block(table[first], T, S, a(first), work)
        f32(U, n).set(up); x.plus(C, T, S, U); f32(O, n).fill(0)
        for (let i = 1; i < 4; i++) { f32(S, n).set(f32(U, n)); x.block(table[first + i], T, S, a(first + i), work); x.plus(C, T, S, O) }
        const o = new Float32Array(n), v = f32(O, n); for (let i = 0; i < n; i++) o[i] = v[i] / 3
        return o
      }
      return half(256, 0, src0, up0).then(async y => { top = base + 4 * ada.length + 63 & ~63; return half(128, 4, src1, await ups(y)) })
    } }
}
export async function fastKokoro({ ort, start, box, recipe, wasm, threads, spawn }) {
  const s = split(recipe, box.raw), f = await filters({ wasm, blocks: s.blocks, lit: s.lit, raw: box.raw, threads, spawn })
  box.raw = null                            // 92 MB we no longer need
  const a = await start(s.a); s.a = null; const m = await start(s.m), b = await start(s.b)
  const t = (d, dims) => new ort.Tensor('float32', d, dims)
  const run = async feeds => { const t0 = performance.now(), r = await a.run(feeds), t1 = performance.now(), g = k => r[G + k]
    const y = await f.run({ up0: g('ups.0/ConvTranspose_output_0').data, src0: g('noise_convs.0/Conv_output_0').data, src1: g('noise_convs.1/Conv_output_0').data, ada: r.ada.data,
      ups: async y => (await m.run({ [G + 'Div_2_output_0']: t(y, [1, 256, y.length / 256]) }))[G + 'reflection_pad/Pad_output_0'].data }), t2 = performance.now()
    const w = (await b.run({ [G + 'Div_4_output_0']: t(y, [1, 128, y.length / 128]) })).waveform; run.parts = [t1 - t0, t2 - t1, performance.now() - t2]; return w }
  run.vr = f.vr; run.cores = f.cores; run.memory = f.memory; return run
}
