import 'server-only'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { z } from 'zod'
import { sceneSchema, sceneToSvg } from '../drawing.mjs'
import { jsonCompletion } from './ai'
import { promptFor } from './prompts'
import { render } from './render'
import { saveImage } from './media'
import * as store from './store'
import { settleBeforeDeadline } from './deadline'
import type { Box, Profile, Template } from './types'

export const codeCandidateTimeoutMs = 10000
const boxes: Box[] = [[24, 16, 876, 124], [24, 576, 876, 684]]
const schema = z.object({ scene: sceneSchema, previewCaptions: z.array(z.string().trim().min(1).max(56)).length(2) })

/** Same three image variants and caption regions as catalog templates. */
export async function registerCodeTemplate(owner: string, input: z.infer<typeof schema>, signal: AbortSignal): Promise<Template> {
  const { scene, previewCaptions } = schema.parse(input)
  signal.throwIfAborted()
  const background = /^#[\da-f]{3,8}$/i.test(scene.background) ? scene.background : '#ffffff'
  // Crop the generated illustration to the central band so no generated shape can invade caption regions.
  const illustration = await sharp(Buffer.from(sceneToSvg(scene))).extract({ left: 0, top: 140, width: 900, height: 420 }).png().toBuffer()
  const base = await sharp({ create: { width: 900, height: 700, channels: 3, background } }).composite([{ input: illustration, left: 0, top: 140 }]).png().toBuffer()
  signal.throwIfAborted()
  const outline = Buffer.from(`<svg width="900" height="700">${boxes.map(([x1,y1,x2,y2]) => `<rect x="${x1}" y="${y1}" width="${x2-x1}" height="${y2-y1}" fill="none" stroke="red" stroke-width="2"/>`).join('')}</svg>`)
  const [origin, drawn] = await Promise.all([render(base, boxes, previewCaptions), sharp(base).composite([{ input: outline }]).png().toBuffer()])
  signal.throwIfAborted()
  const id = `code_${randomUUID()}`
  const [originUrl, drawnUrl, baseUrl] = await Promise.all([
    saveImage(owner, `${id}_origin`, origin, signal), saveImage(owner, `${id}_drawn`, drawn, signal), saveImage(owner, `${id}_base`, base, signal),
  ])
  signal.throwIfAborted()
  const item: Template = { id, filename: id, width: 900, height: 700, labels: { 'Scene or Theme': [scene.title], 'Template Type': ['code illustration'], description: scene.explanation }, boxes, originalTexts: previewCaptions, assets: { origin: originUrl, drawn: drawnUrl, inpainting: baseUrl } }
  await store.set(`code:${owner}:${id}`, item)
  signal.throwIfAborted()
  return item
}

export async function codeCandidates(owner: string, profile: Profile, consumeBudget: () => Promise<void>, parent?: AbortSignal) {
  return settleBeforeDeadline<Template>([
    'An expressive original two-panel stick-figure comic. Show an expectation versus reality visual contrast, using recognizable faces, poses and props.',
    'An original funny visual diagram, mock application window or exaggerated progress indicator. Use a strong visual metaphor with simple shapes and a different composition from a two-panel comic.',
  ].map((style, variant) => async signal => {
    await consumeBudget()
    signal.throwIfAborted()
    const result = await jsonCompletion(
      `${await promptFor('codeTemplate')}\nCandidate art direction: ${style}`,
      { task: 'code-template', variant, user: { keywords: profile.keywords, tags: profile.tags, question: profile.question, answer: profile.answer } },
      schema, [], { signal, maxTokens: 5000, maxRetries: 0, validationAttempts: 1 },
    )
    return registerCodeTemplate(owner, result, signal)
  }), codeCandidateTimeoutMs, parent)
}
