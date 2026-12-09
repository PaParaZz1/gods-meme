import { readFile, writeFile, stat, mkdir } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { list, put } from '@vercel/blob'
import { requireNode22, isMain, concurrencyOption, readCatalog, assetTasks, publicUrl, localAsset, runPool, atomicJson, defaultCatalog, templatePrefix, fail } from './lib/deployment.mjs'

export async function publishCatalog({ catalogPath = defaultCatalog, root = process.env.MEME_DATA_DIR, token = process.env.BLOB_READ_WRITE_TOKEN, dryRun = false, concurrency = 6, reportDirectory = '.data/deploy', client = { list, put }, log = console.log } = {}) {
  if (!dryRun && !token) throw new Error('Set BLOB_READ_WRITE_TOKEN in .env.local before publishing. Use --dry-run to inspect local files without credentials.')
  const { catalog, raw } = await readCatalog(catalogPath)
  const tasks = assetTasks(catalog)
  let localBytes = 0, localCount = 0, uploaded = 0, reused = 0, completed = 0
  log(`Checking ${catalog.templates.length} templates / ${tasks.length} assets before any upload...`)
  await runPool(tasks, concurrency, async task => {
    if (publicUrl(task.source)) return
    task.file = localAsset(root, task.source)
    const info = await stat(task.file).catch(() => { throw new Error(`Missing local asset: template ${task.item.id}, ${task.variant}. Check MEME_DATA_DIR.`) })
    if (!info.isFile() || !info.size) throw new Error(`Empty or invalid local asset: template ${task.item.id}, ${task.variant}.`)
    localCount++; localBytes += info.size
  })
  const summary = { templates: catalog.templates.length, assets: tasks.length, localAssets: localCount, remoteAssets: tasks.length - localCount, localBytes }
  if (dryRun) {
    log(JSON.stringify({ ...summary, dryRun: true, uploads: 0, catalogChanged: false }))
    return summary
  }
  const started = Date.now(), existing = new Map()
  let cursor
  do {
    const page = await client.list({ token, prefix: templatePrefix, cursor, limit: 1000, abortSignal: AbortSignal.timeout(60000) }).catch(() => { throw new Error('Cannot list the Blob store. Check BLOB_READ_WRITE_TOKEN and network access; the catalog is unchanged.') })
    for (const blob of page.blobs) existing.set(blob.pathname, blob.url)
    cursor = page.hasMore ? page.cursor : undefined
  } while (cursor)
  // A published catalog must belong to this store, not silently retain another store's URLs.
  for (const task of tasks) {
    if (publicUrl(task.source) && existing.get(task.pathname) !== task.source) throw new Error(`Published template ${task.item.id}/${task.variant} is missing from this Blob store. Check the token/store; do not reuse a catalog from another store.`)
  }
  await runPool(tasks, concurrency, async task => {
    let url = existing.get(task.pathname)
    if (url) reused++
    else {
      const stream = createReadStream(task.file)
      try {
        const result = await client.put(task.pathname, stream, { token, access: 'public', contentType: 'image/jpeg', addRandomSuffix: false, allowOverwrite: false, abortSignal: AbortSignal.timeout(120000) })
        url = result.url; uploaded++
      } catch {
        throw new Error(`Upload failed for template ${task.item.id}/${task.variant}. The catalog is unchanged. Fix connectivity/credentials and rerun to resume.`)
      } finally { stream.destroy() }
    }
    if (!publicUrl(url)) throw new Error(`Blob returned an invalid URL for template ${task.item.id}/${task.variant}.`)
    task.item.assets[task.variant] = url
    if (++completed % 100 === 0 || completed === tasks.length) log(`${completed}/${tasks.length} assets ready (${uploaded} uploaded, ${reused} reused)`)
  })
  if (await readFile(catalogPath, 'utf8') !== raw) throw new Error('The catalog changed during publication. No index was replaced; stop other import/publish processes and retry.')
  const changed = JSON.stringify(catalog) !== raw
  let backup
  if (changed) {
    await mkdir(reportDirectory, { recursive: true })
    backup = path.join(reportDirectory, `templates-before-publish-${Date.now()}.json`)
    await writeFile(backup, raw, { flag: 'wx' })
    await atomicJson(catalogPath, catalog)
  }
  const report = { ...summary, uploaded, reused, elapsedSeconds: Math.round((Date.now() - started) / 1000), catalogChanged: changed, backup }
  await atomicJson(path.join(reportDirectory, 'publish-report.json'), report)
  log(JSON.stringify(report))
  log('Publication complete. Run pnpm data:verify, then commit data/templates.json before deploying.')
  return report
}

async function main() {
  const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean' }, concurrency: { type: 'string' }, catalog: { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help) { console.log('Usage: pnpm data:publish [--dry-run] [--concurrency 1..16] [--catalog data/templates.json]\nDry-run reads local files only, without credentials, network calls, or writes.'); return }
  requireNode22()
  await publishCatalog({ dryRun: values['dry-run'], concurrency: concurrencyOption(values.concurrency), catalogPath: values.catalog })
}
if (isMain(import.meta.url)) main().catch(fail)
