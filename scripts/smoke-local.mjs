import { writeFile, mkdir } from 'node:fs/promises'
import sharp from 'sharp'

const base = process.argv[2] || 'http://127.0.0.1:3000'
let cookie = ''
async function post(action, input) {
  const response = await fetch(`${base}/api/${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(input), signal: AbortSignal.timeout(290000),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(`${action}: ${result.error || result.error_msg || response.status}`)
  if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
  return result
}
const started = Date.now()
const { uid } = await post('register', {})
await post('process_keywords', { user_id: uid, keywords: ['Monday', 'office', 'coffee'], tags: { 'Style Preference': [{ content: 'funny', degree: 'very' }], 'Emotion Category': [{ content: 'sorrow', degree: 'moderate' }] } })
const themes = await post('recommend_scene_themes', { user_id: uid, keywords: ['Monday', 'office', 'coffee'], top_k: 18 })
const question = await post('get_question', { user_id: uid, themes: [themes.ret[0]] })
await post('post_answer', { user_id: uid, answer_data: { question: question.ret.question, answer: question.ret.option[0] } })
const templates = await post('get_base_images', { user_id: uid })
let result = await post('get_result', { user_id: uid, template_image: templates.images[0], request_id: crypto.randomUUID() })
const jobId = result.job_id
while (result.status !== 'succeeded') {
  if (Date.now() - started > 280000) throw new Error('Smoke test timed out')
  await new Promise(resolve => setTimeout(resolve, 1500))
  result = await post('get_result', { user_id: uid, job_id: jobId })
}
const response = await fetch(new URL(result.generated_image, base), { headers: { Cookie: cookie } })
if (!response.ok) throw new Error('Generated image cannot be downloaded')
const image = Buffer.from(await response.arrayBuffer()), meta = await sharp(image).metadata()
await mkdir('.data', { recursive: true })
await writeFile('.data/live-smoke.png', image)
console.log(JSON.stringify({ status: 'succeeded', elapsedSeconds: Math.round((Date.now() - started) / 1000), themes: themes.ret.length, templates: templates.images.length, width: meta.width, height: meta.height, preview: '.data/live-smoke.png' }))
