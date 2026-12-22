// Installs the AWF `opencode` shim the way the plugin does and runs one agent
// step through it against a fake broker. check-images.sh pipes this file into
// `node` inside each task image, so it stays free of relative imports.
// HARNESS_DIR points at another harness directory.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const harness = process.env.HARNESS_DIR || '/opt/opencode-harness'
const plugin = process.env.AWF_PLUGIN_DIR || path.join(harness, 'node_modules/@vasilvestre/opencode-awf')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'awf-shim-check-'))

const { ensureShim } = await import(pathToFileURL(path.join(plugin, 'lib/shim.js')).href)
const shim = ensureShim(dir)

const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => (body += chunk))
  req.on('end', () => {
    const { token, text } = JSON.parse(body)
    res.end(JSON.stringify({ ok: token === 'check', text: `answer to ${text}` }))
  })
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))

const env = {
  ...process.env,
  OPENCODE_AWF_BROKER: `http://127.0.0.1:${server.address().port}`,
  OPENCODE_AWF_TOKEN: 'check',
}
// Run the file itself, as AWF does: its shebang picks the image's Node.
execFile(shim, ['run', 'ping', '--format', 'json'], { env, timeout: 20000 }, (error, stdout, stderr) => {
  server.close()
  fs.rmSync(dir, { recursive: true, force: true })
  if (!error && stdout.includes('"answer to ping"')) {
    console.log(`awf shim ok on node ${process.version}`)
    return
  }
  const reason = stderr.split('\n').find((line) => /^\w*Error\b|^awf opencode shim/.test(line)) || error?.message || 'no answer'
  console.log(`awf shim fails on node ${process.version}: ${reason.trim()}`)
  process.exitCode = 8
})
