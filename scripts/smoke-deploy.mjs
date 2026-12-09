import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'
import sharp from 'sharp'
import { requireNode22, isMain, fail, atomicJson, variants } from './lib/deployment.mjs'

export function deploymentUrl(value) {
  let url
  try { url = new URL(value) } catch { throw new Error('Provide --url https://your-deployment.vercel.app (or a local HTTP origin).') }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Use the deployment origin only, without a path, query, or credentials.')
  return url
}

export async function smokeDeployment({ base, regenerate = false, output = '.data/deploy/smoke.png', bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET, fetchRequest = fetch, pollInterval = 1500, log = console.log } = {}) {
  const origin = deploymentUrl(base), started = Date.now()
  if (bypassSecret && origin.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) throw new Error('Use HTTPS when sending a Vercel protection bypass secret.')
  let cookie = ''
  async function request(source, options = {}) {
    const url = new URL(source, origin)
    const sameOrigin = url.origin === origin.origin
    if (!sameOrigin && url.protocol !== 'https:') throw new Error('The generated image URL must use HTTPS or the application origin.')
    const headers = new Headers(options.headers)
    if (sameOrigin) {
      if (cookie) headers.set('Cookie', cookie)
      if (bypassSecret) headers.set('x-vercel-protection-bypass', bypassSecret)
    }
    const response = await fetchRequest(url, { ...options, headers, redirect: 'error', signal: AbortSignal.timeout(290000) })
    if (!response.ok) throw new Error(`${sameOrigin ? url.pathname : 'Image download'} returned HTTP ${response.status}.${[401, 403].includes(response.status) ? ' Check Deployment Protection or the session; see docs/vercel-deployment.md.' : ' Check Vercel function logs.'}`)
    if (sameOrigin && response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
    return response
  }
  async function post(action, data) {
    const response = await request(`/api/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
    try { return await response.json() } catch { throw new Error(`${action} did not return JSON. Check the deployment URL and Deployment Protection.`) }
  }
  async function image(source) {
    const response = await request(source)
    if (!(response.headers.get('content-type') || '').startsWith('image/')) throw new Error('An image endpoint did not return an image.')
    const data = Buffer.from(await response.arrayBuffer())
    const meta = await sharp(data, { limitInputPixels: 20000000 }).metadata()
    return { data, width: meta.width, height: meta.height }
  }
  async function finish(job, uid) {
    const deadline = Date.now() + 280000
    while (job.status !== 'succeeded') {
      if (!['pending', 'running'].includes(job.status)) throw new Error('Generation reached an unexpected terminal status.')
      if (Date.now() >= deadline) throw new Error('Generation did not finish within 280 seconds.')
      await new Promise(resolve => setTimeout(resolve, pollInterval))
      job = await post('get_result', { user_id: uid, job_id: job.job_id })
    }
    if (!job.generated_image) throw new Error('The generation completed without an image URL.')
    return job
  }
  const health = await (await request('/api/health')).json()
  if (health.status !== 'ok') throw new Error('The health endpoint is not ready.')
  log('Health passed. Starting a real model workflow (billable when using DeepSeek).')
  const { uid } = await post('register', {})
  const keywords = ['Monday', 'office', 'coffee']
  await post('process_keywords', { user_id: uid, keywords, tags: { 'Style Preference': [{ content: 'funny', degree: 'very' }], 'Emotion Category': [{ content: 'sorrow', degree: 'moderate' }] } })
  const themes = await post('recommend_scene_themes', { user_id: uid, keywords, top_k: 18 })
  if (themes.ret?.length !== 18) throw new Error('Expected 18 theme recommendations.')
  const { ret: question } = await post('get_question', { user_id: uid, themes: [themes.ret[0]] })
  if (!question?.question || question.question.trim().split(/\s+/).length > 20 || question.option?.length !== 4 || question.option.some(text => typeof text !== 'string' || !/^[\x20-\x7E]{1,16}$/.test(text) || text.trim().split(/\s+/).length > 3) || new Set(question.option.map(text => text.toLowerCase())).size !== 4) throw new Error('Question/choices violate the mobile response contract.')
  await post('post_answer', { user_id: uid, answer_data: { question: question.question, answer: question.option[0] } })
  const { images } = await post('get_base_images', { user_id: uid })
  if (images?.length !== 5 || !/^\/api\/templates\/[a-zA-Z0-9_-]+\/origin$/.test(images[0])) throw new Error('Expected five recommended template URLs.')
  const references = await Promise.all(variants.map(variant => image(images[0].replace(/origin$/, variant))))
  if (references.some(meta => meta.width !== references[0].width || meta.height !== references[0].height)) throw new Error('Template variant dimensions differ.')
  log('Themes, question, recommendations, and three image variants passed. Generating captions...')
  const job = await finish(await post('get_result', { user_id: uid, template_image: images[0], request_id: randomUUID() }), uid)
  const generated = await image(job.generated_image)
  if (generated.width !== references[0].width || generated.height !== references[0].height) throw new Error('Generated image dimensions differ from the template.')
  await mkdir(path.dirname(output), { recursive: true })
  await writeFile(output, generated.data)
  if (regenerate) {
    for (const kind of ['style', 'add', 'minus']) {
      const revised = await finish(await post('regenerate', { user_id: uid, source_job_id: job.job_id, request_id: randomUUID(), detail_modify: kind, element: 'coffee' }), uid)
      const result = await image(revised.generated_image)
      if (result.width !== generated.width || result.height !== generated.height) throw new Error(`Regeneration ${kind} changed the template dimensions.`)
      await writeFile(`${output}.${kind}.png`, result.data)
      log(`Regeneration ${kind} passed.`)
    }
  }
  const report = { status: 'succeeded', deployment: origin.origin, checkedAt: new Date().toISOString(), elapsedSeconds: Math.round((Date.now() - started) / 1000), themes: themes.ret.length, templates: images.length, variants: variants.length, optionLengths: question.option.map(text => text.length), width: generated.width, height: generated.height, regenerated: regenerate, preview: output }
  await atomicJson(`${output}.json`, report)
  log(JSON.stringify(report))
  return report
}

async function main() {
  const { values } = parseArgs({ options: { url: { type: 'string' }, regenerate: { type: 'boolean' }, output: { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help) { console.log('Usage: pnpm deploy:smoke --url https://your-deployment.vercel.app [--regenerate] [--output .data/deploy/smoke.png]\nMakes real model requests and stores generated images. Optional VERCEL_AUTOMATION_BYPASS_SECRET is read only from the environment.'); return }
  requireNode22()
  await smokeDeployment({ base: values.url, regenerate: values.regenerate, output: values.output })
}
if (isMain(import.meta.url)) main().catch(fail)
