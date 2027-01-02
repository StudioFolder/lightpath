// Bundles the study of totality along the path into one HTML file that opens by double-click.
// Usage, from the repo root: node prototypes/eclipse/build.js
import { rolldown } from 'rolldown'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '../..')
const out = path.join(root, 'archive/eclipse-prototype-2-totality.html')
const dataOf = (file, type) => `data:${type};base64,${fs.readFileSync(path.join(root, 'public', file)).toString('base64')}`
const icons = Object.fromEntries(['departure', 'arrival', 'sunset', 'sunset-bw', 'sunrise', 'sunrise-bw'].map(name => [name, dataOf(`${name.replace('-bw', '')}-icon${name.endsWith('-bw') ? '-bw' : ''}.svg`, 'image/svg+xml')]))
const bundle = await rolldown({
  input: path.join(here, 'main.js'),
  moduleTypes: { '.geojson': 'json', '.webp': 'dataurl', '.avif': 'dataurl', '.jpg': 'dataurl', '.svg': 'dataurl' },
  plugins: [{
    name: 'icons-in-the-file',
    transform(code, id) {
      if (!id.endsWith('sceneUtils.js')) return null
      return code.replace(/`\/\$\{name\}-icon\.svg`/, `(${JSON.stringify(icons)})[name]`).replace(/'\/(sunset|sunrise)-icon(-bw)?\.svg'/g, (_, name, bw = '') => JSON.stringify(icons[name + bw]))
    },
  }],
})
const { output } = await bundle.generate({ format: 'esm', minify: true })
const js = output[0].code.replace(/<\/script/g, '<\\/script')
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, fs.readFileSync(path.join(here, 'template.html'), 'utf8').replace('/*FONT*/', () => dataOf('fonts/ABCRepro-Screen.otf', 'font/otf')).replace('/*MONO*/', () => dataOf('fonts/ABCReproMono-Thin.otf', 'font/otf')).replace('/*BUNDLE*/', () => js))
console.log(`archive/eclipse-prototype-2-totality.html, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`)
