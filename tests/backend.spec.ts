import { test, expect, type APIRequestContext } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { readFile } from 'node:fs/promises'
import { codeTemplateDirections } from '../lib/server/code-template-directions'

async function post(context: APIRequestContext, endpoint: string, data: unknown) {
  const response = await context.post(`/api/${endpoint}`, { data })
  const body = await response.json()
  expect(response.ok(), JSON.stringify(body)).toBeTruthy()
  return body
}
async function setup(context: APIRequestContext, keyword = 'Monday work') {
  const { uid } = await post(context,'register',{})
  await post(context,'process_keywords',{ user_id: uid, keywords: [keyword], tags: { 'Style Preference': [{ content: 'funny', degree: 'very' }] } })
  const themes = await post(context,'recommend_scene_themes',{ user_id: uid, keywords: [keyword], top_k: 18 })
  expect(themes.ret).toHaveLength(18)
  const question = await post(context,'get_question',{ user_id: uid, themes: ['Work'] })
  await post(context,'post_answer',{ user_id: uid, answer_data: { question: question.ret.question, answer: question.ret.option[0] } })
  const templates = await post(context,'get_base_images',{ user_id: uid })
  return { uid, image: templates.images[0] as string }
}
async function wait(context: APIRequestContext, uid: string, job: string) {
  let result
  await expect.poll(async () => {
    result = await post(context,'get_result',{ user_id: uid, job_id: job })
    return result.status
  }, { timeout: 90000, intervals: [200,500,1000] }).toBe('succeeded')
  return result! as { generated_image: string }
}
test('complete flow, variant routing, deduplication, all modifications, and session isolation', async ({ request, playwright }) => {
  const { uid, image } = await setup(request)
  const catalog = JSON.parse(await readFile('data/templates.json','utf8'))
  const id = image.split('/')[3], item = catalog.templates.find((t: { id: string }) => t.id === id)
  const root = process.env.MEME_DATA_DIR || '/mnt/ws-jfs/mnt/posttrain/i-niuyazhe/model/Eimages'
  for (const variant of ['origin','drawn','inpainting']) {
    const response = await request.get(image.replace('/origin',`/${variant}`))
    expect(response.ok()).toBeTruthy()
    const source = item.assets[variant].startsWith('https://') ? `Eimages_${variant}/${item.filename}` : item.assets[variant]
    expect(await response.body()).toEqual(await readFile(`${root}/${source}`))
  }
  const params = { user_id: uid, template_image: image, request_id: randomUUID() }
  const jobs = await Promise.all([post(request,'get_result',params),post(request,'get_result',params)])
  expect(jobs[0].job_id).toBe(jobs[1].job_id)
  const result = await wait(request,uid,jobs[0].job_id)
  const png = await request.get(result.generated_image)
  expect(png.ok()).toBeTruthy()
  const meta = await sharp(await png.body()).metadata()
  expect([meta.width,meta.height]).toEqual([item.width,item.height])
  const calls = await (await request.get('http://127.0.0.1:3099/stats')).json()
  const generated = calls.filter((call: { input: { regions?: unknown; user?: { keywords: string[] } } }) => call.input.regions && call.input.user?.keywords.includes('Monday work'))
  expect(generated).toHaveLength(1)
  expect(generated[0].images).toHaveLength(2)
  expect(generated[0].instruction).toContain(await readFile('prompts/legacy/generate_meme.txt', 'utf8'))
  const questions = calls.filter((call: { input: { keywords?: string[] } }) => call.input.keywords?.includes('Monday work'))
  expect(questions).toHaveLength(2) // theme recommendation and clarifying question
  expect(questions[1].instruction).toContain(await readFile('prompts/legacy/generate_qa.txt', 'utf8'))
  const other = await playwright.request.newContext({ baseURL: 'http://127.0.0.1:3100' })
  const otherUid = (await post(other,'register',{})).uid
  expect((await other.post('/api/get_result',{ data: { user_id: uid, job_id: jobs[0].job_id } })).status()).toBe(401)
  expect((await other.post('/api/get_result',{ data: { user_id: otherUid, job_id: jobs[0].job_id } })).status()).toBe(404)
  for (const kind of ['style','add','minus']) {
    const job = await post(request,'regenerate',{ user_id: uid, request_id: randomUUID(), source_job_id: jobs[0].job_id, detail_modify: kind, element: 'coffee' })
    await wait(request,uid,job.job_id)
  }
  await other.dispose()
})
test('real file upload, caption band, and cross-session upload protection', async ({ request, playwright }) => {
  const { uid } = await post(request,'register',{})
  const input = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#29a' } }).png().toBuffer()
  const upload = await request.post('/api/uploads',{ multipart: { file: { name: 'test.png', mimeType: 'image/png', buffer: input } } })
  expect(upload.ok()).toBeTruthy()
  const { image } = await upload.json()
  expect(image).toContain('/api/templates/upload_')
  const view = await request.get(image)
  const meta = await sharp(await view.body()).metadata()
  expect(meta.height).toBeGreaterThan(300)
  const other = await playwright.request.newContext({ baseURL: 'http://127.0.0.1:3100' })
  await post(other,'register',{})
  expect((await other.get(image)).status()).toBe(404)
  const job = await post(request,'get_result',{ user_id: uid, template_image: image, request_id: randomUUID() })
  expect((await request.get((await wait(request,uid,job.job_id)).generated_image)).ok()).toBeTruthy()
  await other.dispose()
})
test('invalid input and upstream failures return actionable terminal errors', async ({ request }) => {
  const { uid } = await post(request,'register',{})
  expect((await request.post('/api/get_result',{ data: { user_id: uid, template_image: 'http://127.0.0.1/private', request_id: randomUUID() } })).status()).toBe(400)
  for (const keyword of ['trigger-api-error','trigger-invalid-json']) {
    const response = await request.post('/api/recommend_scene_themes',{ data: { user_id: uid, keywords: [keyword] } })
    expect(response.status()).toBe(502)
    const result = await response.json()
    expect(result.success).toBe(false)
    expect(result.error).not.toContain('test-key')
  }
})
test('question choices retry oversized output and reject invalid mobile labels', async ({ request }) => {
  const { uid } = await post(request, 'register', {})
  await post(request, 'process_keywords', { user_id: uid, keywords: ['trigger-retry-options'] })
  const { ret } = await post(request, 'get_question', { user_id: uid })
  expect(ret.question.split(/\s+/).length).toBeLessThanOrEqual(20)
  expect(ret.option).toHaveLength(4)
  for (const option of ret.option) {
    expect(option.length).toBeLessThanOrEqual(16)
    expect(option).toMatch(/^[\x20-\x7E]+$/)
    expect(option.split(/\s+/).length).toBeLessThanOrEqual(3)
  }
  const calls = await (await request.get('http://127.0.0.1:3099/stats')).json()
  expect(calls.filter((call: { input: { keywords?: string[] } }) => call.input.keywords?.includes('trigger-retry-options'))).toHaveLength(2)
  for (const keyword of ['trigger-long-options', 'trigger-multiline-options', 'trigger-wordy-options', 'trigger-duplicate-options', 'trigger-long-question']) {
    await post(request, 'process_keywords', { user_id: uid, keywords: [keyword] })
    const response = await request.post('/api/get_question', { data: { user_id: uid } })
    expect(response.status()).toBe(502)
    expect((await response.json()).error).toContain('invalid response')
  }
})
test('caption retry identifies the region and exact character budget', async ({ request }) => {
  const { uid, image } = await setup(request, 'trigger-retry-captions')
  const job = await post(request, 'get_result', { user_id: uid, template_image: image, request_id: randomUUID() })
  await wait(request, uid, job.job_id)
  const calls = await (await request.get('http://127.0.0.1:3099/stats')).json()
  const attempts = calls.filter((call: { input: { regions?: unknown; user?: { keywords: string[] } } }) => call.input.regions && call.input.user?.keywords.includes('trigger-retry-captions'))
  expect(attempts).toHaveLength(2)
  expect(attempts[1].correctsPreviousOutput).toBe(true)
  const region = attempts[0].input.regions[0]
  expect(attempts[1].instruction).toContain(`Region ${region.id} allows at most ${region.maxCharacters} characters`)
  expect(attempts[1].instruction).toContain('captions.0.text')
})
test('20 independent sessions can generate concurrently', async ({ playwright }) => {
  const contexts = await Promise.all(Array.from({length:20},() => playwright.request.newContext({ baseURL:'http://127.0.0.1:3100' })))
  try {
    const users = await Promise.all(contexts.map(async (context,index) => {
      const {uid} = await post(context,'register',{})
      await post(context,'process_keywords',{ user_id:uid, keywords:[`concurrent-user-${index}`] })
      const {images} = await post(context,'get_base_images',{ user_id:uid })
      const job = await post(context,'get_result',{ user_id:uid, template_image:images[0], request_id:randomUUID() })
      return {uid,job}
    }))
    expect(new Set(users.map(u => u.uid)).size).toBe(20)
    const results = await Promise.all(users.map((user,index) => wait(contexts[index],user.uid,user.job.job_id)))
    expect(new Set(results.map(r => r.generated_image)).size).toBe(20)
  } finally { await Promise.all(contexts.map(c => c.dispose())) }
})

test('two code candidates share the existing variants, caption pipeline, modifications and session ownership', async ({ request, playwright }) => {
  const keyword = 'mixed-code-candidates'
  const { uid } = await setup(request, keyword)
  const { images } = await post(request, 'get_base_images', { user_id: uid })
  expect(images).toHaveLength(5)
  expect(images.slice(0,3).every((url: string) => !url.includes('/code_'))).toBe(true)
  expect(images.slice(3).every((url: string) => url.includes('/code_'))).toBe(true)
  const codeCalls = async () => (await (await request.get('http://127.0.0.1:3099/stats')).json()).filter((c: { input: { task?: string; user?: { keywords: string[] } } }) => c.input.task === 'code-template' && c.input.user?.keywords.includes(keyword)) as { instruction: string; input: { variant: number; artDirection: string } }[]
  const drawingCalls = await codeCalls()
  expect(drawingCalls).toHaveLength(2)
  expect(new Set(drawingCalls.map(call => call.input.artDirection)).size).toBe(2)
  expect(drawingCalls.map(call => call.input.variant).sort()).toEqual([0, 1])
  for (const call of drawingCalls) {
    const direction = codeTemplateDirections.find(item => item.id === call.input.artDirection)
    expect(direction).toBeDefined()
    expect(call.instruction).toContain(`Candidate art direction (${direction!.id}): ${direction!.prompt}`)
    expect(call.instruction).toContain(await readFile('prompts/legacy/generate_meme.txt', 'utf8'))
    expect(call.instruction).toContain(await readFile('prompts/code-template-requirements.txt', 'utf8'))
  }
  expect((await post(request, 'get_base_images', { user_id: uid })).images).toEqual(images)
  expect(await codeCalls()).toHaveLength(2)
  const variants: Buffer[] = []
  for (const variant of ['origin','drawn','inpainting']) {
    const response = await request.get(images[3].replace('/origin', `/${variant}`))
    expect(response.ok()).toBeTruthy()
    const buffer = await response.body(), meta = await sharp(buffer).metadata()
    expect([meta.width,meta.height]).toEqual([900,700])
    variants.push(buffer)
  }
  expect(variants[0].equals(variants[2])).toBe(false)
  expect(variants[1].equals(variants[2])).toBe(false)
  const other = await playwright.request.newContext({ baseURL: 'http://127.0.0.1:3100' })
  try {
    const otherUid = (await post(other,'register',{})).uid
    expect((await other.get(images[3])).status()).toBe(404)
    expect((await other.post('/api/get_result', { data: { user_id: otherUid, template_image: images[3], request_id: randomUUID() } })).status()).toBe(404)
  } finally { await other.dispose() }
  const job = await post(request,'get_result',{ user_id: uid, template_image: images[3], request_id: randomUUID() })
  const result = await wait(request, uid, job.job_id)
  const final = await (await request.get(result.generated_image)).body()
  // The existing caption compositor must preserve the generated illustration exactly.
  const center = { left: 0, top: 140, width: 900, height: 420 }
  expect(await sharp(final).extract(center).removeAlpha().raw().toBuffer()).toEqual(await sharp(variants[2]).extract(center).removeAlpha().raw().toBuffer())
  for (const kind of ['style','add','minus']) {
    const modified = await post(request,'regenerate',{ user_id: uid, request_id: randomUUID(), source_job_id: job.job_id, detail_modify: kind, element: 'coffee' })
    const finished = await wait(request, uid, modified.job_id)
    expect((await request.get(finished.generated_image)).ok()).toBeTruthy()
  }
})

test('code candidates have one shared 10-second deadline and fall back individually', async ({ request }) => {
  for (const [keyword, expectedCount] of [['trigger-code-one-slow', 1], ['trigger-code-both-slow', 0]] as const) {
    const { uid } = await post(request,'register',{})
    await post(request,'process_keywords',{ user_id: uid, keywords: [keyword] })
    const start = Date.now()
    const { images } = await post(request,'get_base_images',{ user_id: uid })
    const elapsed = Date.now() - start
    // HTTP time includes the original recommendation, development-server and persistence overhead.
    expect(elapsed).toBeLessThan(14000)
    expect(elapsed).toBeGreaterThan(9000)
    expect(images).toHaveLength(5)
    expect(images.filter((url: string) => url.includes('/code_'))).toHaveLength(expectedCount)
    expect(images[4]).not.toContain('/code_')
    const calls = await (await request.get('http://127.0.0.1:3099/stats')).json()
    const cancelled = calls.filter((c: { cancelled?: boolean; input: { task?: string; user?: { keywords: string[] } } }) => c.cancelled && c.input.task === 'code-template' && c.input.user?.keywords.includes(keyword))
    expect(cancelled).toHaveLength(2 - expectedCount)
    for (const call of cancelled) expect(call.closedAt - call.receivedAt).toBeLessThan(10500)
    expect((await post(request,'get_base_images',{ user_id: uid })).images).toEqual(images)
  }
})

test('invalid code drawing instructions preserve all five original template candidates', async ({ request }) => {
  const { uid } = await post(request,'register',{})
  await post(request,'process_keywords',{ user_id: uid, keywords: ['trigger-code-invalid'] })
  const { images } = await post(request,'get_base_images',{ user_id: uid })
  expect(images).toHaveLength(5)
  expect(images.every((url: string) => !url.includes('/code_'))).toBe(true)
})
