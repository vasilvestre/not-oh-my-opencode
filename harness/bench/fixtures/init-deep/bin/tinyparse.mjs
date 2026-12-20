import { parse } from '../src/parser/index.mjs';
import { render } from '../src/format/render.mjs';

const input = process.argv.slice(2).join(' ') || '1 + 2';
console.log(render(parse(input)));
