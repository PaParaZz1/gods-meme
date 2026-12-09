import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const args = Object.fromEntries(process.argv.slice(2).map((arg, i, all) => arg.startsWith('--') ? [arg.slice(2), all[i + 1]] : []).filter(pair => pair.length))
const source = args.source || process.env.MEME_DATA_DIR
if (!source || !args.metadata) throw new Error('Usage: pnpm data:import --source /path/Eimages --metadata /path/base_image_data.json [--labels /path/base_image_data_update.json]')
const records = JSON.parse(await readFile(args.metadata, 'utf8'))
const labels = args.labels ? JSON.parse(await readFile(args.labels, 'utf8')) : {}
const valid = [], errors = []
let cursor = 0, clipped = 0
const entries = Object.entries(records)
await Promise.all(Array.from({ length: 12 }, async () => {
  while (cursor < entries.length) {
    const [id, record] = entries[cursor++]
    try {
      const filename = path.basename(record.local_path)
      const assets = Object.fromEntries(['origin','drawn','inpainting'].map(variant => [variant, `Eimages_${variant}/${filename}`]))
      // Buffer input avoids many small seek/read operations on a mounted object filesystem.
      const metadata = await Promise.all(Object.values(assets).map(async file => sharp(await readFile(path.join(source, file))).metadata()))
      const { width, height } = metadata[0]
      if (!width || !height || metadata.some(m => m.width !== width || m.height !== height)) throw new Error('Variant dimensions differ')
      const boxes = [], originalTexts = []
      for (const detection of record.detections) {
        const [y1,x1,y2,x2] = detection.bbox
        if (![x1,y1,x2,y2].every(Number.isFinite)) throw new Error('Invalid coordinates')
        const box = [Math.max(0,Math.floor(x1)),Math.max(0,Math.floor(y1)),Math.min(width,Math.ceil(x2)),Math.min(height,Math.ceil(y2))]
        if (box[2] - box[0] < 12 || box[3] - box[1] < 12) throw new Error('Text box too small or outside image')
        if (JSON.stringify(box) !== JSON.stringify([x1,y1,x2,y2])) clipped++
        boxes.push(box); originalTexts.push(detection.text || '')
      }
      if (!boxes.length) throw new Error('No text boxes')
      valid.push({ id, filename, width, height, labels: { ...record.label, ...labels[id]?.label }, boxes, originalTexts, assets })
      if (valid.length % 500 === 0) console.log(`${valid.length} templates verified`)
    } catch (error) { errors.push({ id, path: record.local_path, error: error.message }) }
  }
}))
valid.sort((a,b) => Number(a.id)-Number(b.id))
await mkdir('data', { recursive: true })
await writeFile('data/templates.json', JSON.stringify({ version: 1, templates: valid }))
await writeFile('data/import-report.json', JSON.stringify({ sourceCount: entries.length, imported: valid.length, clippedBoxes: clipped, rejected: errors }, null, 2))
console.log(JSON.stringify({ sourceCount: entries.length, imported: valid.length, clippedBoxes: clipped, rejected: errors.length }))
if (!valid.length) process.exitCode = 1
