#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const configFile = path.join(os.homedir(), '.config/tiny-cli/config.json');
const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
const args = process.argv.slice(2);
if (args[0] === '--help') {
  console.log('Usage: tiny greet');
  process.exit(0);
}
console.log(config.greeting ?? 'Hello');
