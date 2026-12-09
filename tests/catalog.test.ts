import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import sharp from 'sharp'
import { template, candidates } from '../lib/server/catalog'
import { imageAsset, recommendTemplates } from '../lib/server/service'
import * as store from '../lib/server/store'
import type { Template } from '../lib/server/types'

test('published demo catalog contains exactly the 100 allowed templates and all 300 cloud assets', async () => {
  const data = JSON.parse(await readFile(new URL('../data/templates.json', import.meta.url), 'utf8'))
  const manifest = JSON.parse(await readFile(new URL('../data/demo-subset.json', import.meta.url), 'utf8'))
  assert.equal(data.templates.length, 100)
  assert.equal(new Set(manifest.templateIds).size, 100)
  assert.deepEqual(new Set(data.templates.map((item: Template) => item.id)), new Set(manifest.templateIds))
  for (const item of data.templates as Template[]) {
    for (const variant of ['origin', 'drawn', 'inpainting'] as const) {
      const url = new URL(item.assets[variant])
      assert.equal(url.protocol, 'https:')
      assert.ok(url.hostname.endsWith('.public.blob.vercel-storage.com'))
      assert.equal(url.pathname, `/templates/v1/${item.id}/${variant}.jpg`)
    }
  }
})

test('active catalog controls recommendations, image reads, and previously stored jobs', async t => {
  const originalCwd = process.cwd()
  const keys = ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'VERCEL', 'MEME_DATA_DIR', 'OPENAI_BASE_URL', 'DEEPSEEK_API_KEY']
  const originalEnv = Object.fromEntries(keys.map(key => [key, process.env[key]]))
  const directory = await mkdtemp(path.join(os.tmpdir(), 'meme-catalog-'))
  t.after(async () => {
    process.chdir(originalCwd)
    for (const key of keys) {
      if (originalEnv[key] === undefined) delete process.env[key]
      else process.env[key] = originalEnv[key]
    }
    await rm(directory, { recursive: true, force: true })
  })
  for (const key of keys) delete process.env[key]
  process.chdir(directory)
  process.env.MEME_DATA_DIR = directory
  const bytes = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#37a' } }).jpeg().toBuffer()
  await mkdir('data')
  await writeFile('current.jpg', bytes)
  const templates: Template[] = Array.from({ length: 6 }, (_, index) => ({ id: String(index), filename: 'current.jpg', width: 32, height: 32, labels: {}, originalTexts: [], boxes: [[1, 1, 31, 31]], assets: { origin: 'current.jpg', drawn: 'current.jpg', inpainting: 'current.jpg' } }))
  await writeFile('data/templates.json', JSON.stringify({ version: 1, templates }))
  const profile = { keywords: ['coffee'], tags: {} }
  const removed = { ...templates[0], id: 'removed-template' }

  await t.test('removed IDs cannot be selected or read through old job snapshots', async () => {
    await assert.rejects(template(removed.id), /Template not found/)
    await assert.rejects(imageAsset(removed, 'origin'), /Template not found/)
    assert.deepEqual(new Set((await candidates(profile)).map(item => item.id)), new Set(templates.map(item => item.id)))
  })
  await t.test('retained IDs read current assets rather than stale stored paths', async () => {
    const snapshot = { ...templates[0], assets: { origin: 'old-missing.jpg', drawn: 'old-missing.jpg', inpainting: 'old-missing.jpg' } }
    assert.deepEqual(await imageAsset(snapshot, 'origin'), bytes)
  })
  await t.test('cached recommendations outside the subset are replaced with allowed IDs', async () => {
    let calls = 0
    const server = createServer(async (request, response) => {
      let raw = ''
      for await (const chunk of request) raw += chunk
      const body = JSON.parse(raw)
      const input = JSON.parse(body.messages[1].content[0].text)
      assert.equal(input.candidates.length, 6)
      calls++
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify({ ids: templates.slice(0, 5).map(item => item.id) }) } }] }))
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())))
    const address = server.address() as { port: number }
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${address.port}/v1`
    process.env.DEEPSEEK_API_KEY = 'local-test-key'
    const id = 'catalog-subset-test'
    const cached = { ...profile, templateIds: ['0', '1', '2', '3', removed.id] }
    await store.set(`profile:${id}`, cached)
    const expected = templates.slice(0, 5).map(item => `/api/templates/${item.id}/origin`)
    assert.deepEqual(await recommendTemplates(id, cached), expected)
    assert.equal(calls, 1)
    assert.deepEqual(await recommendTemplates(id, cached), expected)
    assert.equal(calls, 1, 'Valid cached recommendations should be reused')
  })
})
