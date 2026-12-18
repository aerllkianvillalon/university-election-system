// Builds ONE self-contained file, packages/count/dist/count.html (all code and styles inside, nothing loaded from anywhere). Copy it to the offline computer
// and open it in a browser. Prints its SHA-256: compare it with the value another committee member got from a fresh build of the same source.
//   cd packages/count && npm install && node build.mjs
import { build } from 'esbuild'; import fs from 'node:fs'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url'; import path from 'node:path';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = await build({ entryPoints: [path.join(here, 'app.mjs')], bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2022', minify: true, legalComments: 'none', charset: 'ascii' });
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = fs.readFileSync(path.join(here, 'count.html'), 'utf8').replace('<!--SCRIPT-->', () => `<script>${js}</script>`);
fs.mkdirSync(path.join(here, 'dist'), { recursive: true }); fs.writeFileSync(path.join(here, 'dist/count.html'), html);
console.log(`OK dist/count.html (${(html.length / 1024).toFixed(0)} KB)\nSHA-256 ${crypto.createHash('sha256').update(html).digest('hex')}`);
