import 'server-only'
import { NextResponse, after } from 'next/server'
import { cookies } from 'next/headers'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import * as store from './store'
import { jsonCompletion } from './ai'
import { promptFor } from './prompts'
import { AppError, type Profile } from './types'
import { session, sessionCookie, updateProfile, modelBudget, recommendTemplates, createJob, runJob, readJob, templateFromSelection } from './service'

const userSchema = z.string().uuid()
const tagsSchema = z.record(z.array(z.object({ content: z.string().trim().min(1).max(120), degree: z.enum(['slightly','moderate','moderately','very']).optional() })).max(20))
  .refine(tags => Object.keys(tags).length <= 10)
const inputSchema = z.object({ user_id: userSchema, keywords: z.array(z.string().trim().min(1).max(120)).max(100).optional(), tags: tagsSchema.optional() })
const ok = (ret: unknown) => NextResponse.json({ code: 0, ret, error_msg: null })
export function failure(error: unknown) {
  const status = error instanceof AppError ? error.status : error instanceof z.ZodError || error instanceof SyntaxError ? 400 : 500
  const message = error instanceof AppError ? error.message : status === 400 ? 'Invalid request. Please check your input.' : 'The request failed. Please try again.'
  if (status === 500) console.error('API failed', error instanceof Error ? error.name : 'unknown')
  return NextResponse.json({ success: false, error: message, code: 1, ret: null, error_msg: message }, { status })
}
export async function handleAction(action: string, request: Request) {
  try {
    const body = await request.json()
    if (action === 'register') {
      const cookie = (await cookies()).get(sessionCookie)?.value
      let id = cookie && /^[a-f0-9-]{36}$/.test(cookie) ? cookie : undefined
      if (!id || !await store.get<Profile>(`profile:${id}`)) {
        const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'
        await store.consume(`registration:${ip}`, 60, 3600)
        id = randomUUID()
        await store.set(`profile:${id}`, { keywords: [], tags: {} })
      }
      const response = NextResponse.json({ success: true, uid: id })
      const secure = new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https'
      response.cookies.set(sessionCookie, id, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: 86400 })
      return response
    }
    const { user_id } = z.object({ user_id: userSchema }).parse(body)
    const { id, profile } = await session(user_id)
    await store.consume(`requests:${id}`, 120, 60)
    if (action === 'process_keywords') {
      const data = inputSchema.parse(body)
      if (!data.keywords?.length && !data.tags) throw new AppError('Provide keywords or tags.')
      await updateProfile(id, { keywords: data.keywords ?? profile.keywords, tags: data.tags ?? profile.tags, question: '', answer: '', templateIds: [] })
      return ok(true)
    }
    if (action === 'recommend_scene_themes') {
      const { keywords, top_k } = z.object({ keywords: z.array(z.string().max(120)).max(100), top_k: z.number().int().min(1).max(30).default(9) }).parse(body)
      await modelBudget(id)
      const result = await jsonCompletion('Recommend distinct, concise scene/topic labels for the user\'s meme. Return {"themes":["Work","Daily Life"]}. Return exactly the requested count.', { keywords, tags: profile.tags, count: top_k }, z.object({ themes: z.array(z.string().trim().min(1).max(60)).length(top_k) }).refine(r => new Set(r.themes.map(t => t.toLowerCase())).size === top_k))
      return ok(result.themes)
    }
    if (action === 'get_question') {
      const { themes } = z.object({ themes: z.array(z.string().trim().min(1).max(60)).max(15).optional() }).parse(body)
      const input = themes ? await updateProfile(id, { tags: { ...profile.tags, 'Scene or Theme': themes.map(content => ({ content })) }, templateIds: [] }) : profile
      await modelBudget(id)
      const generated = await jsonCompletion(
        await promptFor('question'),
        input,
        z.object({
          question: z.string().trim().min(1).max(250).refine(text => text.split(/\s+/).length <= 20),
          options: z.array(z.string().trim().min(1).max(16).regex(/^[\x20-\x7E]+$/).refine(text => text.split(/\s+/).length <= 3)).length(4),
        }).refine(value => new Set(value.options.map(text => text.toLowerCase())).size === 4),
      )
      const result = { question: generated.question, option: generated.options }
      await updateProfile(id, { question: result.question })
      return ok(result)
    }
    if (action === 'post_answer') {
      const { answer_data } = z.object({ answer_data: z.object({ question: z.string().min(1).max(250), answer: z.string().trim().min(1).max(500) }) }).parse(body)
      if (answer_data.question !== profile.question) throw new AppError('This question has changed. Please return to the previous step.')
      await updateProfile(id, { answer: answer_data.answer })
      return ok(true)
    }
    if (action === 'get_base_images') {
      const images = await recommendTemplates(id, profile)
      return NextResponse.json({ success: true, images })
    }
    if (action === 'get_result' || action === 'regenerate') {
      const { job_id, request_id, template_image, source_job_id, detail_modify, element } = z.object({
        job_id: z.string().uuid().optional(), request_id: z.string().uuid().optional(), template_image: z.string().max(500).optional(),
        source_job_id: z.string().uuid().optional(), detail_modify: z.enum(['style','add','minus']).optional(), element: z.string().trim().max(300).optional(),
      }).parse(body)
      if (job_id) {
        const job = await readJob(id, job_id)
        if (job.status === 'failed') throw new AppError(job.error || 'Generation failed.', 502)
        return NextResponse.json({ success: true, job_id: job.id, status: job.status, generated_image: job.image })
      }
      if (!request_id) throw new AppError('A generation request ID is required.')
      let previous
      if (action === 'regenerate') {
        if (!source_job_id || !detail_modify) throw new AppError('Choose a completed meme to modify.')
        if (detail_modify !== 'style' && !element) throw new AppError('Enter the content to add or remove.')
        previous = await readJob(id, source_job_id)
        if (previous.status !== 'succeeded') throw new AppError('The original meme is not ready.')
      }
      const item = previous?.template ?? await templateFromSelection(template_image || '', id)
      if (!previous && !item.id.startsWith('upload_') && !profile.templateIds?.includes(item.id)) throw new AppError('Please select one of your recommended templates.')
      const result = await createJob(id, previous?.input ?? profile, item, request_id, previous, previous ? { kind: detail_modify!, element } : undefined)
      if (result.created) after(() => runJob(result.job))
      if (result.job.status === 'failed') throw new AppError(result.job.error || 'Generation failed.', 502)
      return NextResponse.json({ success: true, job_id: result.job.id, status: result.job.status, generated_image: result.job.image }, { status: result.job.status === 'succeeded' ? 200 : 202 })
    }
    throw new AppError('Endpoint not found.', 404)
  } catch (error) { return failure(error) }
}
