// Bundles the air study into one HTML file that opens by double-click.
// Usage, from the repo root: node prototypes/air/build.js
import { rolldown } from 'rolldown'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.join(here, '../../archive/air-prototype-2-colours.html')
const bundle = await rolldown({ input: path.join(here, 'main.js'), moduleTypes: { '.geojson': 'json', '.webp': 'dataurl', '.avif': 'dataurl', '.jpg': 'dataurl', '.svg': 'dataurl' } })
const { output } = await bundle.generate({ format: 'esm', minify: true })
const js = output[0].code.replace(/<\/script/g, '<\\/script')
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, fs.readFileSync(path.join(here, 'template.html'), 'utf8').replace('/*BUNDLE*/', () => js))
console.log(`archive/air-prototype-2-colours.html, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`)
