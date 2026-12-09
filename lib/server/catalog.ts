import 'server-only'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Catalog, Profile, Template, Variant } from './types'
import { AppError } from './types'

let cache: Promise<Catalog> | undefined
export function catalog() {
  return cache ??= readFile(path.join(process.cwd(), 'data/templates.json'), 'utf8')
    .then(text => JSON.parse(text) as Catalog)
    .catch(error => { cache = undefined; throw error })
}
export async function template(id: string) {
  const item = (await catalog()).templates.find(item => item.id === id)
  if (!item) throw new AppError('Template not found.', 404)
  return item
}
export function assetUrl(item: Template, variant: Variant) {
  return `/api/templates/${encodeURIComponent(item.id)}/${variant}`
}
export async function asset(item: Template, variant: Variant): Promise<Buffer> {
  const source = item.assets[variant]
  if (source.startsWith('https://')) {
    const response = await fetch(source, { signal: AbortSignal.timeout(20000), redirect: 'error' })
    if (!response.ok) throw new AppError('Template image is unavailable.', 502)
    return Buffer.from(await response.arrayBuffer())
  }
  if (process.env.VERCEL) throw new AppError('Template assets have not been published. Run data:publish before deployment.', 503)
  const root = process.env.MEME_DATA_DIR
  if (!root) throw new AppError('MEME_DATA_DIR is not configured.', 503)
  const resolved = path.resolve(root, source)
  if (!resolved.startsWith(path.resolve(root) + path.sep)) throw new AppError('Invalid asset path.')
  return readFile(resolved)
}
function tokens(value: unknown) { return JSON.stringify(value).toLowerCase().match(/[a-z0-9]+/g) ?? [] }
export async function candidates(profile: Profile) {
  const all = (await catalog()).templates
  const query = new Set(tokens([profile.keywords, profile.tags, profile.answer]))
  const ranked = all.map(item => {
    const terms = new Set(tokens(item.labels))
    let score = 0
    for (const term of query) if (terms.has(term)) score += term.length > 3 ? 2 : 1
    for (const [category, values] of Object.entries(profile.tags)) {
      const label = JSON.stringify(item.labels[category] ?? '').toLowerCase()
      for (const value of values) if (label.includes(value.content.toLowerCase())) score += value.degree === 'very' ? 8 : 4
    }
    return { item, score }
  }).sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id))
  return ranked.slice(0, 30).map(({ item }) => item)
}
