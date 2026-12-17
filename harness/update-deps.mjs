import { readFileSync, writeFileSync } from 'node:fs';

const path = new URL('./package.json', import.meta.url);
const pkg = JSON.parse(readFileSync(path, 'utf8'));
let changed = false;

for (const name of Object.keys(pkg.dependencies)) {
  const res = await fetch(`https://registry.npmjs.org/${name}`);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const latest = (await res.json())['dist-tags'].latest;
  const next = `^${latest}`;
  if (pkg.dependencies[name] === next) continue;
  console.log(`${name}: ${pkg.dependencies[name]} -> ${next}`);
  pkg.dependencies[name] = next;
  changed = true;
}

if (!changed) {
  console.log('dependencies already current');
  process.exit(0);
}

const [major, minor, patch] = pkg.version.split('.').map(Number);
pkg.version = `${major}.${minor}.${patch + 1}`;
console.log(`version: ${major}.${minor}.${patch} -> ${pkg.version}`);
writeFileSync(path, `${JSON.stringify(pkg, null, 2)}\n`);
