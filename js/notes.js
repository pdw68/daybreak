// One running note per book: characters, questions, anything. Saves as you type, and syncs.
import { book, journal, setJournal, persist, esc } from './store.js'
import { sheet, closeSheet, toast } from './ui.js'

const dlg = document.querySelector('#sheet')
let cur = null, timer
const box = () => cur && dlg.open ? document.querySelector('#journal') : null

export function flushNote() {
  clearTimeout(timer)
  const t = document.querySelector('#journal')
  if (cur && t && t.value !== cur.saved) { cur.saved = t.value; setJournal(cur.id, t.value) }
}
// something arrived from another device while the note was open
export function refreshNote() {
  const t = box(); if (!t) return
  const v = journal(cur.id); if (v === t.value) return
  const a = t.selectionStart, z = t.selectionEnd, y = t.scrollTop
  t.value = cur.saved = v; t.setSelectionRange(a, z); t.scrollTop = y
}

// add: { text, where } from a selection. back: what Done returns to, if not just closing.
export function openNote(id, { add, back } = {}) {
  let v = journal(id), at = null
  if (add) {
    const text = add.text.trim().replace(/\s+/g, ' '), name = text.replace(/^[“"‘']+|[”"’',;:.!?]+$/g, '')
    if (name.split(' ').length <= 5 && name.length <= 50 && !/[.!?]["”’']?$/.test(text)) {
      // a name or short phrase starts a line of its own, unless it already has one
      const lines = v.split('\n'), i = lines.findIndex(l => l.toLowerCase().startsWith(name.toLowerCase() + ':'))
      if (i >= 0) at = lines.slice(0, i + 1).join('\n').length
      else { v = `${v.trimEnd()}${v.trim() ? '\n' : ''}${name}: `; at = v.length }
    } else {
      v = `${v.trimEnd()}${v.trim() ? '\n\n' : ''}“${text.replace(/^[“"]|[”"]$/g, '')}” (${add.where})\n`; at = v.length
    }
  }
  sheet(`<h2>Notes</h2><p class="mute">${esc(book(id).meta.title)}</p><textarea id="journal" aria-label="Notes for this book" autocapitalize="sentences"></textarea><div class="row"><button class="btn" data-do="done">Done</button></div>`, {
    done: () => { flushNote(); cur = null; back ? back() : closeSheet() },
  }, { cls: 'notes' })
  const t = document.querySelector('#journal')
  cur = { id, saved: journal(id) }
  t.value = v
  flushNote()
  t.oninput = () => { clearTimeout(timer); timer = setTimeout(flushNote, 700) }
  if (at != null) {
    t.focus(); t.setSelectionRange(at, at)
    // bring that line into view: its share of the text is a good enough guide
    t.scrollTop = at >= v.length - 1 ? t.scrollHeight : t.scrollHeight * at / v.length - t.clientHeight / 2
  }
  fit()
}
dlg.addEventListener('close', () => { if (cur) { flushNote(); cur = null; persist() } dlg.style.cssText = '' })
document.addEventListener('visibilitychange', () => { if (document.hidden) flushNote() }, true)
addEventListener('pagehide', flushNote)

// On a phone the note fills whatever the keyboard leaves free.
const vv = window.visualViewport
function fit() {
  if (!dlg.classList.contains('notes') || !dlg.open) return
  dlg.style.cssText = vv && innerWidth < 700 ? `height:${Math.round(vv.height)}px;top:${Math.round(vv.offsetTop)}px` : ''
}
vv?.addEventListener('resize', fit); vv?.addEventListener('scroll', fit)
