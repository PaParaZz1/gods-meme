import { readFile, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import { put, list } from '@vercel/blob'

const root = process.env.MEME_DATA_DIR
if (!root || !process.env.BLOB_READ_WRITE_TOKEN) throw new Error('Set MEME_DATA_DIR and BLOB_READ_WRITE_TOKEN (use node --env-file=.env.local scripts/publish-data.mjs).')
const catalog = JSON.parse(await readFile('data/templates.json', 'utf8'))
// Resume from already uploaded objects, including uploads from an interrupted run.
const existing = new Map()
let cursor
do {
  const page = await list({ prefix: 'templates/v1/', cursor, limit: 1000 })
  for (const blob of page.blobs) existing.set(blob.pathname, blob.url)
  cursor = page.hasMore ? page.cursor : undefined
} while (cursor)
const tasks = catalog.templates.flatMap(item => Object.entries(item.assets).map(([variant, source]) => ({ item, variant, source })))
let index = 0, completed = 0
await Promise.all(Array.from({ length: 6 }, async () => {
  while (index < tasks.length) {
    const { item, variant, source } = tasks[index++]
    if (source.startsWith('https://')) { completed++; continue }
    const pathname = `templates/v1/${item.id}/${variant}.jpg`
    let url = existing.get(pathname)
    if (!url) {
      const result = await put(pathname, createReadStream(path.join(root, source)), { access: 'public', contentType: 'image/jpeg', addRandomSuffix: false, allowOverwrite: false })
      url = result.url
    }
    item.assets[variant] = url
    if (++completed % 100 === 0) console.log(`${completed}/${tasks.length} assets ready`)
  }
}))
// Keep the deployment independent of the local mount; URLs are committed with the catalog.
await writeFile('data/templates.json', JSON.stringify(catalog))
console.log(`Published ${catalog.templates.length} templates. Commit data/templates.json before deploying.`)
