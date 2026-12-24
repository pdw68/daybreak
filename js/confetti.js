import { dawn } from './store.js'
export function confetti(amount = 120) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const c = document.createElement('canvas'); c.className = 'confetti'
  const k = Math.min(2, devicePixelRatio || 1), W = c.width = innerWidth * k, H = c.height = innerHeight * k, g = c.getContext('2d')
  ;(document.querySelector('dialog[open]') ?? document.body).append(c)
  const bits = Array.from({ length: amount }, () => ({
    x: Math.random() * W, y: -Math.random() * H * .7 - 20, w: (5 + Math.random() * 6) * k, h: (8 + Math.random() * 8) * k,
    vy: (2.2 + Math.random() * 2.6) * k, sway: Math.random() * 6.3, spin: Math.random() * 6.3, vs: .05 + Math.random() * .14, color: dawn(Math.random()),
  }))
  let last = performance.now()
  const end = last + 9000
  const step = t => {
    const f = Math.min(3, (t - last) / 16.7); last = t
    g.clearRect(0, 0, W, H); let alive = 0
    for (const b of bits) {
      b.y += b.vy * f; b.sway += .03 * f; b.spin += b.vs * f; b.x += Math.sin(b.sway) * .9 * k * f
      if (b.y < H + 30) alive++
      g.save(); g.translate(b.x, b.y); g.rotate(b.sway * .6); g.scale(1, Math.cos(b.spin)); g.fillStyle = b.color; g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); g.restore()
    }
    if (alive && t < end) requestAnimationFrame(step); else c.remove()
  }
  requestAnimationFrame(step)
}
