// Pyright 1.1.407 waits for workspace/didChangeConfiguration before it
// publishes diagnostics. Editor clients send that notification; the
// opencode-lsp client does not, so this bridge adds an empty one after
// `initialized` and forwards every other frame unchanged.
import { spawn } from 'node:child_process';

const [bin, ...args] = process.argv.slice(2);
const child = spawn(bin, args.length ? args : ['--stdio'], {
  stdio: ['pipe', 'pipe', 'inherit'],
});
child.stdout.pipe(process.stdout);

const forward = (message) =>
  child.stdin.write(`Content-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`);

let pending = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  for (;;) {
    const end = pending.indexOf('\r\n\r\n');
    if (end < 0) break;
    const match = /content-length:\s*(\d+)/i.exec(pending.subarray(0, end).toString());
    if (!match) break;
    const length = Number(match[1]);
    const start = end + 4;
    if (pending.length < start + length) break;
    const body = pending.subarray(start, start + length).toString();
    pending = pending.subarray(start + length);
    forward(body);
    try {
      if (JSON.parse(body).method === 'initialized') {
        forward(
          JSON.stringify({
            jsonrpc: '2.0',
            method: 'workspace/didChangeConfiguration',
            params: { settings: {} },
          }),
        );
      }
    } catch {
      // A non-JSON frame is still forwarded; only the configuration hook needs JSON.
    }
  }
});
process.stdin.on('end', () => child.stdin.end());
child.on('exit', (code) => process.exit(code ?? 0));
