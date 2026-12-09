import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { z } from 'zod'

import { sceneSchema, sceneToSvg } from '../lib/drawing.mjs'
export { sceneSchema, sceneToSvg } from '../lib/drawing.mjs'

const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c])

async function completion(messages, search = false) {
  if (!process.env.DEEPSEEK_API_KEY) throw new Error('Set DEEPSEEK_API_KEY in .env.local')
  const start = Date.now()
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.OPENAI_MODEL || 'deepseek-flash', thinking: { type: 'disabled' }, max_tokens: search ? 3500 : 12000,
      messages, ...(search ? { tools: [{ type: 'deepseek_web_search' }, { type: 'deepseek_read_url' }] } : { response_format: { type: 'json_object' } }) }),
    signal: AbortSignal.timeout(120000),
  })
  if (!response.ok) throw new Error(`DeepSeek HTTP ${response.status}`)
  const data = await response.json()
  if (data.error) throw new Error(`DeepSeek response error: ${data.error.type || 'unknown'}`)
  if (data.choices?.[0]?.finish_reason !== 'stop') throw new Error('DeepSeek response did not finish normally')
  const message = data.choices[0].message
  return { elapsedMs: Date.now() - start, model: data.model, content: message.content, usage: data.usage, annotations: message.annotations,
    calls: message.server_tool_calls?.flatMap(step => step.calls.map(({ type, kind, status, action, sources, page, error }) => ({ type, kind, status, action, sources, page, error }))) }
}

async function readPublicUrl(input, kind) {
  const url = new URL(input)
  const allowed = kind === 'page' ? ['imgflip.com'] : ['i.imgflip.com', 'raw.githubusercontent.com']
  if (url.protocol !== 'https:' || url.username || url.password || !allowed.includes(url.hostname) || (url.port && url.port !== '443')) throw new Error('URL outside the experiment source allowlist')
  if (url.hostname === 'raw.githubusercontent.com' && !/^\/jacebrowning\/memegen\/b2c36bbbcbcdfcebe922f9c6c1705b7b23292eaf\/templates\/(db|ds)\/default\.jpg$/.test(url.pathname)) throw new Error('URL outside the configured template mirror')
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'GodsMeme-Experiment/1.0' } })
  if (!response.ok) throw new Error(`Source HTTP ${response.status}`)
  const limit = kind === 'page' ? 2000000 : 10000000
  if (Number(response.headers.get('content-length') || 0) > limit) throw new Error('Source exceeds size limit')
  let bytes = 0
  const chunks = []
  for await (const chunk of response.body) {
    bytes += chunk.length
    if (bytes > limit) throw new Error('Source exceeds size limit')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export async function templateFromSearch(research, pattern, mirrorId) {
  const source = research.calls?.flatMap(c => c.sources || []).find(s => s.url.startsWith('https://imgflip.com/memegenerator/') && pattern.test(s.url))
  if (!source) throw new Error('No matching template page in actual search results')
  const page = source.url.split('#')[0]
  let imageUrl, bytes, fallbackReason
  try {
    const html = (await readPublicUrl(page, 'page')).toString('utf8')
    const direct = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1]
    if (!direct) throw new Error('Template page has no Open Graph image')
    imageUrl = direct.replace(/&amp;/g, '&')
    bytes = await readPublicUrl(imageUrl, 'image')
  } catch {
    if (!['db', 'ds'].includes(mirrorId)) throw new Error('Template unavailable and no configured mirror')
    // Explicit demo fallbacks, verified against the repository's GitHub tree.
    fallbackReason = 'Imgflip was unavailable; used an explicitly configured memegen GitHub mirror.'
    imageUrl = `https://raw.githubusercontent.com/jacebrowning/memegen/b2c36bbbcbcdfcebe922f9c6c1705b7b23292eaf/templates/${mirrorId}/default.jpg`
    bytes = await readPublicUrl(imageUrl, 'image')
  }
  const image = await sharp(bytes, { limitInputPixels: 20000000 }).resize(900, 700, { fit: 'contain', background: '#ffffff' }).png().toBuffer()
  return { page, imageUrl, image, fallbackReason }
}

const examples = [
  { id: '01-shopping', title: 'One tiny purchase', mode: 'web-image', pattern: /Original-distracted-boyfriend/i, brief: 'Distracted boyfriend: person in red = ONE TINY PURCHASE; man = ME; girlfriend = MY SAVINGS PLAN. Put 2-3 short labels in rounded white boxes near their torsos without hiding faces. Adapt box placement to the attached image. Use at most 3 short lines in each box. This is an overlay on the attached 900x700 image: do not paint the whole canvas or draw characters.' },
  { id: '02-friday', title: 'Friday deployment', mode: 'web-image', pattern: /Two-buttons-Blank/i, brief: 'Two buttons dilemma: DEPLOY ON FRIDAY versus HAVE A QUIET WEEKEND. Add short black labels over the blank buttons in the attached image, using light opaque label backgrounds if necessary to preserve readability. Keep labels inside their respective button areas, leave the sweating character visible. This is an overlay on the attached 900x700 image: do not draw characters or paint the whole canvas.' },
  { id: '03-sleep', title: 'One more video', mode: 'code-only', brief: 'Draw an ORIGINAL funny two-panel stick-figure comic, cream background, heavy black hand-comic lines, warm yellow accent and blue phone glow. Left: person tucked in bed under a blanket, relaxed face, large wall clock says 10:00 PM, header TONIGHT I SLEEP EARLY. Right: same person sitting up, wide tired eyes, holding glowing phone, clock says 3:47 AM, header ONE MORE VIDEO. Strong visual time jump and expressive faces, bold readable English. Make the characters and bed recognizable, use enough geometric details. No outside images.' },
  { id: '04-bugs', title: 'A quick bug fix', mode: 'code-only', brief: 'Draw an ORIGINAL humorous dark developer dialog / fake operating-system window with rounded frame and traffic-light controls. Main headline FIXING ONE BUG. Show big mint green progress bar at 99%, small status ALMOST DONE..., then a large red bug counter 1 → 3 (use ASCII 1 -> 3 if necessary) with three cute original geometric bug creatures underneath, each with legs and eyes. Bottom punchline TASK FAILED SUCCESSFULLY. A clean strong visual hierarchy, excellent typography, readable on mobile, red/mint/yellow accents on midnight navy. No outside images.' },
]

const instructions = `You design meme illustrations as structured SVG drawing instructions. Reuse the creative reasoning of the provided legacy framework: visual analysis, emotional fit, concise setup/punchline, and spatial matching. The output contract below overrides legacy prose, fixed region counts, and example phrasing.
Return ONLY one JSON object {"title":"...","explanation":"short explanation of the joke","background":"#hex","elements":[{"tag":"rect|circle|ellipse|line|path|text","attrs":{...},"text":"only for text tags"}]}.
The viewport is exactly 900x700. Allowed attributes ONLY: x,y,width,height,cx,cy,r,rx,ry,x1,y1,x2,y2,d,fill,stroke,stroke-width,stroke-linecap,stroke-linejoin,font-size,font-weight,text-anchor,opacity. Coordinates/numeric attributes are numbers. Colors only #hex, none, white, black, transparent. font-weight is a STRING 400,600,700,900. text-anchor start|middle|end. No groups, transforms, images, CSS, scripts, gradients, filters, URLs or raw SVG. Flat list in painting order, at most 140 elements. All text needs x,y,font-size and is a single line; split text into separate elements to wrap. Use DejaVu Sans, ASCII English. Main headings 35-50px and body 24-32px. Keep ALL content inside the canvas with 24px outer margin. Text widths should fit; conservatively count each character as 0.65*font-size pixels and avoid overlap. Use path for custom contours and shapes. Provide every required shape coordinate. For pure drawings use enough actual visual storytelling, not just words or dashboard cards.`

function gallery(items, research) {
  const cards = items.map(item => `<article><div class="meta">${item.mode === 'web-image' ? '网络素材 + 代码合成' : '纯代码绘制'} · ${(item.elapsedMs / 1000).toFixed(1)}s</div><h2>${escape(item.title)}</h2><img src="${item.id}.png" alt="${escape(item.scene.title)}" width="900" height="700"><p>${escape(item.scene.explanation)}</p>${item.source ? `<p class="source">实际素材：<a href="${escape(item.source.page)}" target="_blank" rel="noreferrer">搜索命中的模板网页</a> · <a href="${escape(item.source.imageUrl)}" target="_blank" rel="noreferrer">原图</a>${item.source.fallbackReason ? `<br>下载回退：${escape(item.source.fallbackReason)}` : ''}</p>` : '<p class="source">图片全部由绘图指令生成，无外部图片。</p>'}<nav><a download href="${item.id}.png">下载 PNG</a><a download href="${item.id}.svg">${item.source ? '下载叠字 SVG' : '下载完整 SVG'}</a><a download href="${item.id}.json">绘图 JSON</a></nav><details><summary>英文需求与生成说明</summary><p>${escape(item.brief)}</p><pre>${escape(JSON.stringify({ model: item.model, generationSeconds: item.elapsedMs / 1000, modelRequests: item.attempts, reviewFeedback: item.reviewFeedback, usage: item.usage }, null, 2))}</pre></details></article>`).join('')
  const sources = [...new Map((research.calls || []).flatMap(c => c.sources || []).map(s => [s.url, s])).values()]
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>God's Meme · B 方案实验</title><style>*{box-sizing:border-box}body{margin:0;background:#f4f1e9;color:#202922;font-family:system-ui,sans-serif;line-height:1.65}main{max-width:1240px;margin:auto;padding:44px 24px}header{max-width:940px;margin-bottom:32px}h1{font-size:clamp(30px,5vw,54px);line-height:1.15;margin:10px 0 20px}h2{margin:6px 0 18px;font-size:24px}a{color:#226347;text-underline-offset:3px}header p{font-size:18px}.eyebrow,.meta{font-size:13px;letter-spacing:.06em;color:#53715d}.flow{background:#e0eadf;padding:16px 22px;border-radius:14px}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px}article{background:#fff;border:1px solid #d8ded4;border-radius:20px;padding:24px;overflow:hidden}article img{display:block;width:100%;height:auto;border:1px solid #e4e7e2;border-radius:10px}article p{margin:16px 0}.source{font-size:13px;color:#56625a}nav{display:flex;gap:10px;flex-wrap:wrap}nav a{padding:7px 12px;background:#edf3eb;border-radius:8px;text-decoration:none;font-size:14px}details{margin-top:18px;font-size:13px}summary{cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f6f2;padding:12px;border-radius:8px}.notes{margin-top:32px;padding:24px;background:#e8ece3;border-radius:16px}.notes li{margin:8px 0}.sources{font-size:13px;overflow-wrap:anywhere}@media(max-width:700px){main{padding:24px 14px}.grid{grid-template-columns:1fr}article{padding:18px}header p{font-size:16px}}</style><main><header><div class="eyebrow">GOD'S MEME / DEEPSEEK-FLASH / EXPERIMENT B</div><h1>搜索找梗，代码画图。</h1><p>4 个真实 API 生成例子，比较「网页素材合成」与「从零绘制」。没有读取现有 Eimages 模板库。</p><p class="flow">英文需求 → DeepSeek 内置联网搜索 → 素材网页解析（可选） → DeepSeek 生成绘图 JSON → SVG → Sharp 渲染 PNG</p><p>研究耗时 ${(research.elapsedMs / 1000).toFixed(1)} 秒；实际搜索 ${(research.usage?.server_tool_use?.tool_search || 0)} 次。各卡片耗时为模型绘图请求累计时间（含修正），素材下载另计。结果经人工视觉检查与定向修改。生成时间 ${escape(new Date().toISOString())}。</p></header><section class="grid">${cards}</section><section class="notes"><h2>这次实验说明了什么</h2><ul><li>DeepSeek 内置搜索可以找到梗图知识和模板网页。文字搜索没有保证可下载的图片；本次 Imgflip 下载超时，前两个例子使用了代码中配置并固定版本的 GitHub 素材镜像；它们不是搜索工具自动找到的图片直链。</li><li>后两个例子不需要图片库或外部图片，适合简笔画、漫画、对话框、图表梗。搜索研究了经典格式；这两个原创例子本身没有额外搜索。</li><li>模型生成结构化绘图指令。受控代码将它转换为 SVG 和 PNG，没有在后端运行模型任意生成的 JavaScript/Python。SVG 只允许基本几何图形与文字。</li><li>绘图与搜索分两轮：内置搜索请求不支持 JSON response_format。搜索阶段保留原始来源，绘图阶段使用 JSON 并校验。</li><li>这是一组离线实验，尚未接入现有应用的生成入口。示例不证明任意输入的搜图、布局和风格质量都稳定。</li><li>网络图片保留来源链接；实际产品仍要管理图片授权、下载失败和缓存。纯代码方案可减少图片存储需求，但不能替代照片级图片生成模型。</li></ul><p><a href="https://api-docs.deepseek.com/guides/web_tools">官方内置搜索文档</a> · <a href="https://api-docs.deepseek.com/guides/search/">独立 Search & Fetch 文档</a> · <a href="research.json">本次搜索结果与用量</a></p><details class="sources"><summary>本次搜索实际返回的来源</summary><ul>${sources.map(s => `<li><a href="${escape(s.url)}" target="_blank" rel="noreferrer">${escape(s.title || s.url)}</a></li>`).join('')}</ul></details></section></main></html>`
}

async function main() {
  if (process.argv.includes('--help')) { console.log('Usage: pnpm experiment:b [--reuse-search] [--reuse-scenes] [--only-code] [--revise=ID --feedback=TEXT]\nWrites an offline gallery to .data/b-plan/. Uses real, billable DeepSeek calls.\n--reuse-search reuses saved research; --reuse-scenes also reuses generated drawings.'); return }
  const out = path.resolve('.data/b-plan')
  await mkdir(out, { recursive: true })
  let research
  if (process.argv.includes('--reuse-search')) research = JSON.parse(await readFile(path.join(out, 'research.json'), 'utf8'))
  else {
    console.log('Researching meme formats with DeepSeek built-in search...')
    research = await completion([{ role: 'system', content: 'Research meme formats using actual web searches. Return concise English format mechanics and verified source pages. Never invent source URLs.' }, { role: 'user', content: 'Search for original blank Distracted Boyfriend and Two buttons Blank template pages on imgflip.com/memegenerator, plus Know Your Meme format explanations. We want shopping temptation, Friday deployment dilemmas, and inspiration for original sleep procrastination / bug fixing comics. Actually search now.' }], true)
    await writeFile(path.join(out, 'research.json'), JSON.stringify(research, null, 2))
  }
  if (!research.calls?.some(c => c.type === 'deepseek_web_search' && c.status === 'completed')) throw new Error('Provider did not complete an actual web search')
  const legacy = await readFile('prompts/legacy/generate_meme.txt', 'utf8')
  const items = []
  for (const example of examples.filter(e => !process.argv.includes('--only-code') || e.mode === 'code-only')) {
    const file = path.join(out, `${example.id}.json`)
    let previous
    if (process.argv.includes('--reuse-scenes')) {
      try {
        const item = JSON.parse(await readFile(file, 'utf8')); sceneSchema.parse(item.scene)
        if (process.argv.includes(`--revise=${example.id}`)) previous = item
        else { items.push(item); console.log(`Reused ${example.id}`); continue }
      } catch (e) { if (e.code !== 'ENOENT') throw e }
    }
    let source, base
    if (example.mode === 'web-image') {
      console.log(`Downloading a template from search results for ${example.id}...`)
      if (previous?.source && !process.argv.includes('--refresh-source')) {
        source = previous.source
        base = await readFile(path.join(out, `${example.id}-source.png`))
      } else {
        const fetched = await templateFromSearch(research, example.pattern, example.id === '01-shopping' ? 'db' : 'ds')
        source = { page: fetched.page, imageUrl: fetched.imageUrl, fallbackReason: fetched.fallbackReason }
        base = fetched.image
      }
      await writeFile(path.join(out, `${example.id}-source.png`), base)
    }
    console.log(`Generating drawing instructions for ${example.id}...`)
    const content = [{ type: 'text', text: JSON.stringify({ brief: example.brief, research: research.content }) }]
    if (base) content.push({ type: 'image_url', image_url: { url: `data:image/png;base64,${base.toString('base64')}` } })
    const messages = [{ role: 'system', content: `${legacy}\n\nEXPERIMENT B OUTPUT CONTRACT:\n${instructions}\nRequired attributes per tag: rect=x,y,width,height; circle=cx,cy,r; ellipse=cx,cy,rx,ry; line=x1,y1,x2,y2; path=d; text=x,y,font-size plus nonempty text. Supply all of them even if zero. No implicit defaults.` }, { role: 'user', content }]
    const feedback = process.argv.find(arg => arg.startsWith('--feedback='))?.slice('--feedback='.length)
    if (previous) {
      if (!feedback) throw new Error('A revision needs --feedback=...')
      messages.push({ role: 'assistant', content: JSON.stringify(previous.scene) }, { role: 'user', content: [{ type: 'text', text: `Review feedback: ${feedback}. Return the complete corrected scene JSON.` }, { type: 'image_url', image_url: { url: `data:image/png;base64,${(await readFile(path.join(out, `${example.id}.png`))).toString('base64')}` } }] })
    }
    let generated, scene, elapsedMs = previous?.elapsedMs || 0
    const attempts = []
    for (let attempt = 0; attempt < 2; attempt++) {
      generated = await completion(messages)
      elapsedMs += generated.elapsedMs
      attempts.push(generated)
      await writeFile(path.join(out, `${example.id}-attempts.json`), JSON.stringify(attempts, null, 2))
      try { scene = sceneSchema.parse(JSON.parse(generated.content)); break } catch (error) {
        if (attempt === 1) throw error
        messages.push({ role: 'assistant', content: generated.content }, { role: 'user', content: `Fix the complete JSON. Validation errors: ${error instanceof z.ZodError ? JSON.stringify(error.issues) : 'Invalid JSON'}. Return the corrected full scene.` })
      }
    }
    const svg = sceneToSvg(scene, Boolean(base))
    const png = base ? await sharp(base).composite([{ input: Buffer.from(svg) }]).png().toBuffer() : await sharp(Buffer.from(svg)).png().toBuffer()
    await writeFile(path.join(out, `${example.id}.svg`), svg)
    await writeFile(path.join(out, `${example.id}.png`), png)
    const { pattern, ...spec } = example
    const item = { ...spec, scene, source, model: generated.model, elapsedMs, usage: [...(previous?.usage || []), ...attempts.map(a => a.usage)], attempts: (previous?.attempts || 0) + attempts.length, ...(previous ? { reviewFeedback: feedback } : {}) }
    await writeFile(file, JSON.stringify(item, null, 2))
    items.push(item)
    console.log(`Saved ${example.id}.png (${(generated.elapsedMs / 1000).toFixed(1)}s, ${scene.elements.length} shapes)`)
  }
  await writeFile(path.join(out, 'report.html'), gallery(items, research))
  console.log(`Gallery: ${path.join(out, 'report.html')}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error instanceof z.ZodError ? error.issues : error.message); process.exitCode = 1 })
