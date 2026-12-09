import 'server-only'
import { cookies } from 'next/headers'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import sharp from 'sharp'
import * as store from './store'
import { asset, assetUrl, candidates, catalog, template } from './catalog'
import { jsonCompletion } from './ai'
import { promptFor } from './prompts'
import { imageForModel, render } from './render'
import { saveImage } from './media'
import { codeCandidates } from './code-templates'
import { AppError, type Job, type Profile, type Template, type Variant } from './types'

export const sessionCookie = 'meme_session'
export async function session(userId?: string) {
  const id = (await cookies()).get(sessionCookie)?.value
  if (!id || !/^[a-f0-9-]{36}$/.test(id) || (userId && userId !== id)) throw new AppError('Your session has expired. Please return to the generator.', 401)
  const profile = await store.get<Profile>(`profile:${id}`)
  if (!profile) throw new AppError('Your session has expired. Please return to the generator.', 401)
  return { id, profile }
}
export async function updateProfile(id: string, update: Partial<Profile>) {
  return store.exclusive(`profile:${id}`, async () => {
    const profile = await store.get<Profile>(`profile:${id}`)
    if (!profile) throw new AppError('Your session has expired.', 401)
    const next = { ...profile, ...update }
    await store.set(`profile:${id}`, next)
    return next
  })
}
export async function modelBudget(id: string) {
  await store.consume(`model-budget:${id}:${new Date().toISOString().slice(0, 10)}`, Number(process.env.DAILY_MODEL_CALL_LIMIT || 100), 86400)
}
export async function ownedTemplate(id: string, owner: string): Promise<Template> {
  const kind = id.startsWith('code_') ? 'code' : id.startsWith('upload_') ? 'upload' : undefined
  if (!kind) return template(id)
  const value = await store.get<Template>(`${kind}:${owner}:${id}`)
  if (!value) throw new AppError(kind === 'code' ? 'Generated template has expired. Please choose templates again.' : 'Uploaded image not found. Please upload it again.', 404)
  return value
}
export async function templateFromSelection(selection: string, owner: string) {
  const match = /^\/api\/templates\/([a-zA-Z0-9_-]+)\/origin$/.exec(selection)
  if (!match) throw new AppError('Please choose a template or upload an image.')
  return ownedTemplate(match[1], owner)
}
export async function imageAsset(item: Template, variant: Variant) {
  // Jobs can outlive a catalog update. Resolve built-in templates against the active subset.
  if (!item.id.startsWith('upload_') && !item.id.startsWith('code_')) item = await template(item.id)
  const source = item.assets[variant]
  if (source.startsWith('/api/files/')) {
    const { readFile } = await import('node:fs/promises')
    const path = await import('node:path')
    const match = /^\/api\/files\/([a-f0-9-]{36})\/([a-zA-Z0-9_-]+\.png)$/.exec(source)
    if (!match) throw new AppError('Invalid image reference.')
    return readFile(path.join(process.cwd(), '.data/images', match[1], match[2]))
  }
  return asset(item, variant)
}
export async function recommendTemplates(id: string, profile: Profile) {
  return store.exclusive(`recommendations:${id}`, async () => {
    const current = await store.get<Profile>(`profile:${id}`) ?? profile
    const allowedIds = new Set((await catalog()).templates.map(item => item.id))
    if (current.templateIds?.length === 5) {
      const cached = await Promise.all(current.templateIds.map(templateId => allowedIds.has(templateId) ? template(templateId) : templateId.startsWith('code_') ? store.get<Template>(`code:${id}:${templateId}`) : null))
      if (cached.every((item): item is Template => item !== null)) return cached.map(item => assetUrl(item, 'origin'))
    }
    const shortlist = await candidates(current)
    await modelBudget(id)
    const controller = new AbortController()
    const optional = codeCandidates(id, current, () => modelBudget(id), controller.signal)
    try {
      const result = await jsonCompletion(
        'Select the 5 meme templates best suited to the user intent, emotion, style, and topic. Return {"ids":["id1","id2","id3","id4","id5"]}. Choose distinct IDs only from candidates.',
        { user: current, candidates: shortlist.map(item => ({ id: item.id, labels: item.labels, originalTexts: item.originalTexts })) },
        z.object({ ids: z.array(z.string()).length(5) }).refine(value => new Set(value.ids).size === 5 && value.ids.every(id => shortlist.some(item => item.id === id))),
      )
      const generated = await optional
      const selected = result.ids.map(id => shortlist.find(item => item.id === id)!)
      generated.forEach((item, index) => { if (item) selected[3 + index] = item })
      await updateProfile(id, { templateIds: selected.map(item => item.id) })
      return selected.map(item => assetUrl(item, 'origin'))
    } finally { controller.abort() }
  }, 270)
}
export async function createJob(owner: string, input: Profile, item: Template, requestId: string, previous?: Job, modification?: Job['modification']) {
  return store.exclusive(`create:${owner}`, async () => {
    const key = `job:${owner}:${requestId}`
    const existing = await store.get<Job>(key)
    if (existing) return { job: existing, created: false }
    const activeId = await store.get<string>(`active:${owner}`)
    if (activeId) {
      const active = await store.get<Job>(`job:${owner}:${activeId}`)
      if (active && ['pending', 'running'].includes(active.status) && Date.now() - active.createdAt < 270000) throw new AppError('A meme is already generating. Please wait for it to finish.', 409)
    }
    await modelBudget(owner)
    const job: Job = { id: requestId, userId: owner, status: 'pending', createdAt: Date.now(), template: item, input, previousTexts: previous?.texts, modification }
    await store.set(key, job)
    await store.set(`active:${owner}`, requestId)
    return { job, created: true }
  })
}
export async function runJob(job: Job) {
  const release = await store.lock(`run:${job.userId}:${job.id}`, 300)
  if (!release) return
  const key = `job:${job.userId}:${job.id}`
  try {
    const current = await store.get<Job>(key)
    if (!current || current.status !== 'pending') return
    await store.set(key, { ...job, status: 'running' })
    // The numbered regions below refer to the existing red boxes in drawn, in metadata order.
    const [drawn, origin, base] = await Promise.all([
      imageAsset(job.template, 'drawn'), imageAsset(job.template, 'origin'), imageAsset(job.template, 'inpainting'),
    ])
    const regions = job.template.boxes.map((box, index) => ({ id: index + 1, box, maxCharacters: Math.max(12, Math.min(180, Math.floor((box[2] - box[0]) * (box[3] - box[1]) / 130))) }))
    const schema = z.object({ captions: z.array(z.object({ region: z.number().int(), text: z.string().trim().min(1).max(240) })).length(regions.length) })
      .superRefine((value, context) => {
        if (new Set(value.captions.map(c => c.region)).size !== regions.length) {
          context.addIssue({ code: 'custom', path: ['captions'], message: 'Use each supplied region ID exactly once.' })
        }
        for (const region of regions) {
          const index = value.captions.findIndex(caption => caption.region === region.id)
          if (index === -1) {
            context.addIssue({ code: 'custom', path: ['captions'], message: `A caption for region ${region.id} is required.` })
          } else if (value.captions[index].text.length > region.maxCharacters) {
            context.addIssue({ code: 'custom', path: ['captions', index, 'text'], message: `Region ${region.id} allows at most ${region.maxCharacters} characters including spaces and punctuation; received ${value.captions[index].text.length}. Rewrite it with a margin: aim for ${Math.floor(region.maxCharacters * 0.6)} characters or fewer.${region.maxCharacters <= 16 ? ' Use a single short word.' : ''}` })
          }
        }
      })
    const result = await jsonCompletion(
      await promptFor('meme'),
      { user: job.input, imageSize: { width: job.template.width, height: job.template.height }, regions, previousCaptions: job.previousTexts, modification: job.modification }, schema,
      await Promise.all([imageForModel(drawn), imageForModel(origin)]),
    )
    const texts = regions.map(r => result.captions.find(c => c.region === r.id)!.text)
    // Only the inpainting image is used for the final composition.
    const image = await saveImage(job.userId, job.id, await render(base, job.template.boxes, texts))
    await store.set(key, { ...job, status: 'succeeded', texts, image })
  } catch (error) {
    console.error('Generation failed', { jobId: job.id, type: error instanceof Error ? error.name : 'unknown' })
    await store.set(key, { ...job, status: 'failed', error: error instanceof AppError ? error.message : 'Image generation failed. Please try again.' })
  } finally { await release() }
}
export async function readJob(owner: string, id: string) {
  let job = await store.get<Job>(`job:${owner}:${id}`)
  if (!job) throw new AppError('Generation not found. Please start again.', 404)
  if (['pending', 'running'].includes(job.status) && Date.now() - job.createdAt > 270000) {
    job = { ...job, status: 'failed', error: 'Generation timed out. Please try again.' }
    // Leave terminal writes to the worker, so a late successful result cannot be overwritten here.
  }
  return job
}
export async function registerUploadedImage(owner: string, raw: Buffer) {
  try {
    const metadata = await sharp(raw, { limitInputPixels: 20000000 }).metadata()
    if (!metadata.format || !['jpeg','png','webp','gif'].includes(metadata.format)) throw new Error('Unsupported format')
  } catch { throw new AppError('Choose a valid JPEG, PNG, WebP, or GIF image of at most 20 megapixels.', 422) }
  const normal = await sharp(raw, { limitInputPixels: 20000000 }).rotate().resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).png().toBuffer()
  const meta = await sharp(normal).metadata(), width = Math.max(320, meta.width!), photoHeight = meta.height!
  const normalized = await sharp(normal).resize({ width, height: photoHeight, fit: 'contain', background: '#fff' }).png().toBuffer()
  // Custom uploads preserve their image; a separate caption band avoids painting over existing text.
  const band = Math.max(120, Math.round(width * 0.24)), height = photoHeight + band
  const base = await sharp(normalized).extend({ bottom: band, top: 0, left: 0, right: 0, background: '#fff' }).png().toBuffer()
  const box: [number, number, number, number] = [8, photoHeight + 8, width - 8, height - 8]
  const overlay = Buffer.from(`<svg width="${width}" height="${height}"><rect x="8" y="${photoHeight + 8}" width="${width - 16}" height="${band - 16}" fill="none" stroke="red" stroke-width="2"/></svg>`)
  const drawn = await sharp(base).composite([{ input: overlay }]).png().toBuffer()
  const id = `upload_${randomUUID()}`
  const [originUrl, baseUrl, drawnUrl] = await Promise.all([
    saveImage(owner, `${id}_origin`, base), saveImage(owner, `${id}_base`, base), saveImage(owner, `${id}_drawn`, drawn),
  ])
  const item: Template = { id, filename: id, width, height, labels: { 'Scene or Theme': ['custom upload'] }, boxes: [box], originalTexts: [], assets: { origin: originUrl, inpainting: baseUrl, drawn: drawnUrl } }
  await store.set(`upload:${owner}:${id}`, item)
  return assetUrl(item, 'origin')
}
