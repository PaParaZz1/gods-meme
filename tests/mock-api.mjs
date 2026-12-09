import { createServer } from 'node:http'

let calls = []
createServer(async (request, response) => {
  if (request.url === '/stats') { response.setHeader('Content-Type','application/json'); response.end(JSON.stringify(calls)); return }
  if (request.method !== 'POST' || request.url !== '/chat/completions') { response.end('ok'); return }
  let raw = ''
  for await (const part of request) raw += part
  const body = JSON.parse(raw), system = body.messages[0].content
  const parts = body.messages[1].content
  const input = JSON.parse(parts[0].text)
  const call = { input, instruction: system, correctsPreviousOutput: body.messages.some(message => message.role === 'assistant'), images: parts.filter(p => p.type === 'image_url').map(p => p.image_url.url), model: body.model, receivedAt: Date.now() }
  calls.push(call)
  response.once('close', () => { call.closedAt = Date.now(); call.cancelled = !response.writableFinished })
  response.setHeader('Content-Type','application/json')
  if (JSON.stringify(input).includes('trigger-api-error')) { response.statusCode = 503; response.end(JSON.stringify({ error: { message: 'Test upstream error' } })); return }
  let result
  if (input.task === 'code-template') {
    const keywords = input.user.keywords
    if (keywords.includes('trigger-code-both-slow') || (keywords.includes('trigger-code-one-slow') && input.variant === 1)) await new Promise(resolve => setTimeout(resolve, 12000))
    result = { scene: { title: `Original scene ${input.variant}`, explanation: 'A visual contrast tailored to the user.', background: '#f7f3e8', elements: [
      { tag: 'circle', attrs: { cx: input.variant ? 600 : 300, cy: 300, r: 70, fill: '#ffcc66', stroke: '#222222', 'stroke-width': 5 } },
      { tag: 'line', attrs: { x1: 300, y1: 400, x2: 600, y2: 500, stroke: '#222222', 'stroke-width': 5 } },
    ] }, previewCaptions: ['My perfect plan', 'Reality has other ideas'] }
    if (keywords.includes('trigger-code-invalid')) result.scene.elements[0] = { tag: 'script', attrs: {}, text: 'invalid' }
  }
  else if (input.count) result = { themes: ['Work','Daily Life','Gaming','School','Friendship','Pets','Food','Technology','Family','Travel','Health','Sports','Music','Art','Nature','Science','Movies','Life'].slice(0, input.count) }
  else if (input.candidates) result = { ids: input.candidates.slice(0,5).map(item => item.id) }
  else if (input.regions) result = { captions: input.regions.map(region => ({ region: region.id, text: (input.modification?.kind === 'add' ? input.modification.element : input.modification?.kind === 'minus' ? 'All clear' : input.modification?.kind === 'style' ? 'Plot twist' : 'Monday again').slice(0,region.maxCharacters) })) }
  else result = { question: 'Who is this meme about?', options: ['Myself','My boss','My friends','Everyone'] }
  if (input.regions && input.user.keywords.includes('trigger-retry-captions')) {
    const attempts = calls.filter(call => call.input.regions && call.input.user.keywords.includes('trigger-retry-captions')).length
    if (attempts === 1) result.captions[0].text = 'x'.repeat(input.regions[0].maxCharacters + 1)
  }
  if (result.options) {
    const keywords = input.keywords || []
    const retryCalls = calls.filter(call => call.input.keywords?.includes('trigger-retry-options')).length
    if (keywords.includes('trigger-long-options') || (keywords.includes('trigger-retry-options') && retryCalls === 1)) result.options[0] = 'My entire department at the office'
    if (keywords.includes('trigger-multiline-options')) result.options[0] = 'My\nboss'
    if (keywords.includes('trigger-wordy-options')) result.options[0] = 'Me at my desk'
    if (keywords.includes('trigger-duplicate-options')) result.options[0] = 'MY BOSS'
    if (keywords.includes('trigger-long-question')) result.question = 'Which of the many different people that you interact with every single day would you like this particular meme to be about?'
  }
  const content = JSON.stringify(input).includes('trigger-invalid-json') ? 'not json' : JSON.stringify(result)
  // Keep the task running briefly to exercise concurrent duplicate submissions and polling.
  if (input.regions) await new Promise(resolve => setTimeout(resolve, 250))
  response.end(JSON.stringify({ id: 'test', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }))
}).listen(3099,'127.0.0.1')
