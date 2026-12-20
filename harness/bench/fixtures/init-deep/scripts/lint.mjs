import fs from 'node:fs';
import path from 'node:path';

const roots = ['bin', 'src', 'test'];
let violations = 0;
for (const root of roots) {
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (!String(file).endsWith('.mjs')) continue;
    const name = path.join(root, String(file));
    const text = fs.readFileSync(name, 'utf8');
    if (/export\s+default\b/.test(text)) {
      violations += 1;
      console.error(`default export in ${name}`);
    }
  }
}
if (violations) process.exit(1);
