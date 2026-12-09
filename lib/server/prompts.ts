import 'server-only'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const sources = {
  question: ['legacy/generate_qa.txt', 'question-requirements.txt'],
  meme: ['legacy/generate_meme.txt', 'meme-requirements.txt'],
  codeTemplate: ['legacy/generate_meme.txt', 'code-template-requirements.txt'],
} as const

const cache = new Map<keyof typeof sources, Promise<string>>()

/** Keep the original creative instructions verbatim; append API/UI requirements. */
export function promptFor(stage: keyof typeof sources): Promise<string> {
  let prompt = cache.get(stage)
  if (!prompt) {
    prompt = Promise.all(sources[stage].map(file => readFile(path.join(process.cwd(), 'prompts', file), 'utf8')))
      .then(parts => parts.join('\n\n'))
      .catch(error => { cache.delete(stage); throw error })
    cache.set(stage, prompt)
  }
  return prompt
}
