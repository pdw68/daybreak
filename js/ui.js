// One sheet and one toast, shared by everything.
const dlg = document.querySelector('#sheet'), body = document.querySelector('#sheet-body')
let acts = {}
export function sheet(html, handlers = {}, { wide, clear, cls = '' } = {}) {
  acts = handlers; body.innerHTML = html; body.scrollTop = 0
  dlg.className = `${wide ? 'wide' : ''} ${clear ? 'clear' : ''} ${cls}`
  dlg.style.cssText = ''
  if (!dlg.open) dlg.showModal()
}
export const closeSheet = () => { if (dlg.open) dlg.close(); acts = {} }
const run = (f, el, e) => Promise.resolve().then(() => f(el, e)).catch(err => { console.error(err); toast(err.message) })
dlg.addEventListener('click', e => {
  if (e.target === dlg) return closeSheet()
  const b = e.target.closest('[data-do]'); if (b && acts[b.dataset.do]) run(acts[b.dataset.do], b, e)
})
dlg.addEventListener('change', e => { const f = acts[e.target.dataset.change]; if (f) run(f, e.target, e) })
dlg.addEventListener('submit', e => { e.preventDefault(); const f = acts[e.target.dataset.submit]; if (f) run(f, e.target, e) })
document.querySelector('#sheet-x').onclick = closeSheet

const t = document.querySelector('#toast'); let timer
export function toast(msg, label, fn) {
  clearTimeout(timer)
  // a modal dialog covers the page, so the toast goes inside it while one is open
  ;(dlg.open ? dlg : document.body).append(t)
  t.replaceChildren(Object.assign(document.createElement('span'), { textContent: msg }))
  if (label) { const b = Object.assign(document.createElement('button'), { textContent: label }); b.onclick = () => { t.hidden = true; fn() }; t.append(b) }
  t.hidden = false; timer = setTimeout(() => t.hidden = true, label ? 12000 : 3800)
}
