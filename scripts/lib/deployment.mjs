import { readFile, writeFile, rename, unlink, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export const variants = ['origin', 'drawn', 'inpainting']
export const templatePrefix = 'templates/v1/'
export const defaultCatalog = 'data/templates.json'

export function requireNode22() {
  if (Number(process.versions.node.split('.')[0]) !== 22) throw new Error('Use Node.js 22 (see package.json engines).')
}

export function isMain(url) {
  return Boolean(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === url)
}

export function concurrencyOption(value = '6') {
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1 || number > 16) throw new Error('--concurrency must be an integer from 1 to 16.')
  return number
}

export function publicUrl(source) {
  try {
    const url = new URL(source)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
  } catch { return false }
}

export function localAsset(root, source) {
  if (!root) throw new Error('MEME_DATA_DIR is required while the catalog contains local assets.')
  const resolved = path.resolve(root, source)
  if (!resolved.startsWith(path.resolve(root) + path.sep)) throw new Error('A catalog asset escapes MEME_DATA_DIR.')
  return resolved
}

export async function readCatalog(file = defaultCatalog) {
  const raw = await readFile(file, 'utf8')
  const catalog = JSON.parse(raw)
  if (catalog.version !== 1 || !Array.isArray(catalog.templates) || !catalog.templates.length) throw new Error('The template catalog is empty or has an unsupported version.')
  const ids = new Set()
  for (const item of catalog.templates) {
    if (typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(item.id) || ids.has(item.id)) throw new Error('Catalog template IDs must be valid and unique.')
    ids.add(item.id)
    if (![item.width, item.height].every(value => Number.isInteger(value) && value > 0)) throw new Error(`Invalid dimensions for template ${item.id}.`)
    if (!Array.isArray(item.boxes) || !item.boxes.length || item.boxes.some(box => !Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite) || box[0] < 0 || box[1] < 0 || box[2] > item.width || box[3] > item.height || box[2] <= box[0] || box[3] <= box[1])) throw new Error(`Invalid caption regions for template ${item.id}.`)
    for (const variant of variants) {
      const source = item.assets?.[variant]
      if (typeof source !== 'string' || !source || (!publicUrl(source) && (path.isAbsolute(source) || source.includes('://') || source.split(/[\\/]/).includes('..')))) throw new Error(`Invalid ${variant} asset for template ${item.id}.`)
    }
  }
  return { catalog, raw }
}

export function assetTasks(catalog) {
  return catalog.templates.flatMap(item => variants.map(variant => ({ item, variant, source: item.assets[variant], pathname: `${templatePrefix}${item.id}/${variant}.jpg` })))
}

/** Stop assigning new work on failure, then wait for all in-flight work to settle. */
export async function runPool(items, concurrency, operation) {
  let index = 0, failure
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!failure && index < items.length) {
      const item = items[index++]
      try { await operation(item) } catch (error) { failure ??= error }
    }
  }))
  if (failure) throw failure
}

export async function atomicJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(value), { flag: 'wx' })
    await rename(temporary, file)
  } finally { await unlink(temporary).catch(() => {}) }
}

export function fail(error) {
  // Provider errors can contain request URLs/headers. Never print their raw bodies.
  const message = error instanceof Error && error.name === 'Error' ? error.message : 'The operation failed. Check credentials, connectivity, and the deployment guide, then retry.'
  console.error(message)
  process.exitCode = 1
}
