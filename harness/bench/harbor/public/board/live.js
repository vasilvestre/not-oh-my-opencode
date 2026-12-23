// Refreshes a live page in place: same URL, new <main>. What the reader has
// opened, focused or scrolled stays as it was.
const status = document.getElementById('status')
const pause = document.getElementById('pause')
let paused = false

async function refresh() {
  if (paused || document.hidden || !getSelection().isCollapsed) return
  const response = await fetch(location.href)
  if (!response.ok) throw new Error(String(response.status))
  // The server escaped every value, and its CSP blocks inline scripts.
  const next = new DOMParser().parseFromString(await response.text(), 'text/html').getElementById('main')
  const main = document.getElementById('main')
  const open = [...main.querySelectorAll('details[open]')].map((el) => el.id)
  const focus = main.contains(document.activeElement) ? document.activeElement : null
  const scrolls = [...main.querySelectorAll('.scroll')].map((el) => el.scrollLeft)
  main.replaceWith(next)
  for (const id of open) document.getElementById(id)?.setAttribute('open', '')
  next.querySelectorAll('.scroll').forEach((el, i) => (el.scrollLeft = scrolls[i] ?? 0))
  if (focus?.href) next.querySelector(`a[href="${CSS.escape(focus.getAttribute('href'))}"]`)?.focus({ preventScroll: true })
  else if (focus?.tagName === 'SUMMARY') document.getElementById(focus.parentElement.id)?.firstElementChild.focus({ preventScroll: true })
}

async function loop() {
  try {
    await refresh()
    status.textContent = paused ? 'Paused' : 'Refreshes every 5 s'
  } catch {
    status.textContent = 'No answer from live.mjs. Trying again.'
  }
  setTimeout(loop, 5000)
}
pause.addEventListener('click', () => {
  paused = !paused
  pause.textContent = paused ? 'Resume' : 'Pause'
  status.textContent = paused ? 'Paused' : 'Refreshes every 5 s'
})
pause.hidden = false
status.textContent = 'Refreshes every 5 s'
setTimeout(loop, 5000)
