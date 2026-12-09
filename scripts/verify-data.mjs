import sharp from 'sharp'
import { parseArgs } from 'node:util'
import { requireNode22, readCatalog, assetTasks, publicUrl, runPool, atomicJson, concurrencyOption, isMain, fail } from './lib/deployment.mjs'

export function sampleTemplates(templates, count) {
  if (!Number.isInteger(count) || count < 1) throw new Error('--sample must be a positive integer.')
  const size = Math.min(count, templates.length)
  return Array.from({ length: size }, (_, index) => templates[size === 1 ? 0 : Math.floor(index * (templates.length - 1) / (size - 1))])
}

export async function verifyAssets({ catalogPath, all = false, sample = 5, concurrency = 6, reportPath = '.data/deploy/verify-report.json', fetchImage = fetch, log = console.log } = {}) {
  const { catalog } = await readCatalog(catalogPath)
  const local = assetTasks(catalog).filter(task => !publicUrl(task.source))
  if (local.length) throw new Error(`${local.length} catalog assets still use local paths. Run pnpm data:publish first.`)
  const selected = all ? catalog.templates : sampleTemplates(catalog.templates, sample)
  const tasks = assetTasks({ templates: selected }), failures = []
  let bytes = 0
  log(`Downloading and checking ${tasks.length} images (${all ? 'all templates' : `${selected.length} sampled templates`}), including all three variants.`)
  await runPool(tasks, concurrency, async task => {
    try {
      const response = await fetchImage(task.source, { redirect: 'error', signal: AbortSignal.timeout(20000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const contentType = response.headers.get('content-type') || ''
      if (!contentType.startsWith('image/')) throw new Error('Response is not an image')
      const data = Buffer.from(await response.arrayBuffer())
      const meta = await sharp(data, { limitInputPixels: 20000000 }).metadata()
      if (meta.width !== task.item.width || meta.height !== task.item.height) throw new Error('Dimensions differ from the catalog')
      bytes += data.length
    } catch {
      failures.push({ template: task.item.id, variant: task.variant })
      log(`[FAIL] Template ${task.item.id}/${task.variant}: unavailable, invalid image, or dimension mismatch`)
    }
  })
  const report = { checkedAt: new Date().toISOString(), all, templates: selected.length, assets: tasks.length, bytes, failed: failures.length, failures }
  await atomicJson(reportPath, report)
  log(`Image verification: ${tasks.length - failures.length}/${tasks.length} passed. Report: ${reportPath}`)
  return report
}

async function main() {
  const { values } = parseArgs({ options: { all: { type: 'boolean' }, sample: { type: 'string' }, concurrency: { type: 'string' }, catalog: { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help) { console.log('Usage: pnpm data:verify [--sample 5 | --all] [--concurrency 1..16] [--catalog FILE]\nDownloads images to verify HTTP status, content type, decoding metadata, and catalog dimensions. --all downloads every variant.'); return }
  if (values.all && values.sample) throw new Error('Choose either --all or --sample.')
  requireNode22()
  const report = await verifyAssets({ all: values.all, sample: values.sample ? Number(values.sample) : 5, concurrency: concurrencyOption(values.concurrency), catalogPath: values.catalog })
  if (report.failed) process.exitCode = 1
}
if (isMain(import.meta.url)) main().catch(fail)
