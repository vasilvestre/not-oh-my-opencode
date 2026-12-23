// Sorts and filters the leaderboard. The tables come from the same Blood
// module that built the page; without it the static tables stay as they are.
import { bind } from './abi.js'

const board = document.getElementById('board')
const controls = document.getElementById('controls')
const status = document.getElementById('status')
const load = async (file) => {
  const response = await fetch(file)
  if (!response.ok) throw new Error(`${file}: ${response.status}`)
  return response
}

const [wasm, rows] = await Promise.all([load('board.wasm').then((r) => r.arrayBuffer()), load('rows.json').then((r) => r.json())])
const call = bind((await WebAssembly.instantiate(wasm, {})).instance)
const query = { sort: 'score', desc: true, live: true }
// Text and costs read best from the smallest, scores from the largest.
const DESC = new Set(['score', 'delta', 'trials', 'dropped', 'date'])

function draw() {
  const form = new FormData(controls)
  for (const name of ['model', 'version', 'arm']) query[name] = form.get(name) ?? ''
  query.latest = form.has('latest')
  // Drawing replaces the buttons, so give the focus back to the same one.
  const active = document.activeElement
  const focus = active?.dataset?.sort && [active.closest('section').dataset.group, active.dataset.sort]
  const scrolls = [...board.querySelectorAll('.scroll')].map((el) => el.scrollLeft)
  // Every record value in this HTML was escaped by the module.
  board.innerHTML = call({ op: 'table', rows, query }).text
  board.querySelectorAll('.scroll').forEach((el, i) => (el.scrollLeft = scrolls[i] ?? 0))
  if (focus) board.querySelector(`[data-group="${focus[0]}"] [data-sort="${focus[1]}"]`)?.focus({ preventScroll: true })
  const shown = board.querySelectorAll('tbody tr').length
  status.textContent = `${shown} of ${rows.length} rows shown`
}

controls.addEventListener('input', draw)
controls.addEventListener('submit', (event) => event.preventDefault())
board.addEventListener('click', (event) => {
  const key = event.target.closest('[data-sort]')?.dataset.sort
  if (!key) return
  query.desc = key === query.sort ? !query.desc : DESC.has(key)
  query.sort = key
  draw()
})
controls.hidden = false
draw()
