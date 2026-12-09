import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import sharp from 'sharp'
import { publishCatalog } from '../scripts/publish-data.mjs'
import { checkDeployment } from '../scripts/check-deploy.mjs'
import { sampleTemplates, verifyAssets } from '../scripts/verify-data.mjs'
import { smokeDeployment } from '../scripts/smoke-deploy.mjs'
import { variants, readCatalog } from '../scripts/lib/deployment.mjs'
import { redisConfig } from '../lib/redis-config.mjs'

const quiet = () => {}
async function fixture(t, count = 2) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'meme-deployment-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const root = path.join(directory, 'images'), catalogPath = path.join(directory, 'templates.json'), reportDirectory = path.join(directory, 'reports')
  const image = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#37a' } }).jpeg().toBuffer()
  const catalog = { version: 1, templates: Array.from({ length: count }, (_, index) => ({ id: String(index), filename: `${index}.jpg`, width: 32, height: 32, boxes: [[1, 1, 31, 31]], assets: Object.fromEntries(variants.map(variant => [variant, `Eimages_${variant}/${index}.jpg`])) })) }
  for (const variant of variants) {
    await mkdir(path.join(root, `Eimages_${variant}`), { recursive: true })
    for (const item of catalog.templates) await writeFile(path.join(root, item.assets[variant]), image)
  }
  const raw = JSON.stringify(catalog)
  await writeFile(catalogPath, raw)
  return { directory, root, catalogPath, reportDirectory, catalog, raw, image }
}

function blobStore() {
  const objects = new Map(), uploads = []
  let failPath
  return {
    objects, uploads,
    failOn(pathname) { failPath = pathname },
    client: {
      async list({ cursor }) {
        const entries = [...objects].map(([pathname, url]) => ({ pathname, url }))
        const offset = Number(cursor || 0), end = offset + 2
        return { blobs: entries.slice(offset, end), hasMore: entries.length > end, cursor: String(end) }
      },
      async put(pathname, stream, options) {
        assert.equal(options.allowOverwrite, false)
        assert.equal(options.addRandomSuffix, false)
        for await (const _ of stream) { /* consume the real file stream */ }
        if (pathname === failPath) throw new Error('Simulated network failure')
        assert.equal(objects.has(pathname), false)
        const url = `https://test.public.blob.vercel-storage.com/${pathname}`
        objects.set(pathname, url); uploads.push(pathname)
        return { url }
      },
    },
  }
}

test('publish dry-run reads files and bytes without credentials, network, or writes', async t => {
  const files = await fixture(t)
  const never = () => { throw new Error('Dry-run must not contact Blob') }
  const report = await publishCatalog({ ...files, dryRun: true, token: '', client: { list: never, put: never }, log: quiet })
  assert.equal(report.localAssets, 6)
  assert.equal(report.localBytes, files.image.length * 6)
  assert.equal(await readFile(files.catalogPath, 'utf8'), files.raw)
  assert.equal((await readdir(files.directory)).includes('reports'), false)
})

test('missing source files prevent all Blob calls', async t => {
  const files = await fixture(t)
  await rm(path.join(files.root, files.catalog.templates[1].assets.inpainting))
  let calls = 0
  await assert.rejects(publishCatalog({ ...files, token: 'test-token', client: { list() { calls++; throw new Error('Unexpected network') } }, log: quiet }), /Missing local asset/)
  assert.equal(calls, 0)
  assert.equal(await readFile(files.catalogPath, 'utf8'), files.raw)
})

test('failed upload leaves index intact; resumption paginates, reuses objects, and backs up before replacing', async t => {
  const files = await fixture(t), store = blobStore()
  store.failOn('templates/v1/0/drawn.jpg')
  const options = { ...files, token: 'test-token', concurrency: 1, client: store.client, log: quiet }
  await assert.rejects(publishCatalog(options), /catalog is unchanged/)
  assert.equal(store.objects.size, 1)
  assert.equal(await readFile(files.catalogPath, 'utf8'), files.raw)
  store.failOn(undefined)
  const report = await publishCatalog(options)
  assert.equal(report.uploaded, 5)
  assert.equal(report.reused, 1)
  assert.equal(await readFile(report.backup, 'utf8'), files.raw)
  const { catalog } = await readCatalog(files.catalogPath)
  assert.equal(catalog.templates[0].assets.drawn, store.objects.get('templates/v1/0/drawn.jpg'))
  const before = await readFile(files.catalogPath, 'utf8')
  const repeat = await publishCatalog({ ...options, root: undefined })
  assert.equal(repeat.uploaded, 0)
  assert.equal(repeat.reused, 6)
  assert.equal(repeat.catalogChanged, false)
  assert.equal(await readFile(files.catalogPath, 'utf8'), before)
  const wrongStore = blobStore()
  await assert.rejects(publishCatalog({ ...options, client: wrongStore.client }), /missing from this Blob store/)
  assert.equal(wrongStore.uploads.length, 0)
})

test('publisher preserves a catalog edited by another process and rejects traversal', async t => {
  const files = await fixture(t), store = blobStore()
  const originalPut = store.client.put
  let changed
  store.client.put = async (...args) => {
    const response = await originalPut(...args)
    if (!changed) { changed = `${files.raw}\n`; await writeFile(files.catalogPath, changed) }
    return response
  }
  await assert.rejects(publishCatalog({ ...files, token: 'test-token', concurrency: 1, client: store.client, log: quiet }), /catalog changed during publication/)
  assert.equal(await readFile(files.catalogPath, 'utf8'), changed)
  files.catalog.templates[0].assets.origin = '../outside.jpg'
  await writeFile(files.catalogPath, JSON.stringify(files.catalog))
  await assert.rejects(readCatalog(files.catalogPath), /Invalid origin asset/)
})

test('cloud verification samples all variants and reports incorrect dimensions', async t => {
  const files = await fixture(t), store = blobStore()
  await publishCatalog({ ...files, token: 'test-token', client: store.client, log: quiet })
  const urls = []
  const fetchImage = async url => { urls.push(url); return new Response(files.image, { headers: { 'Content-Type': 'image/jpeg' } }) }
  const good = await verifyAssets({ catalogPath: files.catalogPath, sample: 1, reportPath: path.join(files.reportDirectory, 'verify.json'), fetchImage, log: quiet })
  assert.equal(good.assets, 3)
  assert.equal(good.failed, 0)
  assert.deepEqual(urls.map(url => path.basename(url)), ['origin.jpg', 'drawn.jpg', 'inpainting.jpg'])
  const wrong = await sharp(files.image).resize(16, 16).jpeg().toBuffer()
  const bad = await verifyAssets({ catalogPath: files.catalogPath, all: true, reportPath: path.join(files.reportDirectory, 'verify.json'), fetchImage: async url => new Response(url.endsWith('/drawn.jpg') ? wrong : files.image, { headers: { 'Content-Type': 'image/jpeg' } }), log: quiet })
  assert.equal(bad.failed, 2)
  assert.deepEqual(bad.failures.map(item => item.variant), ['drawn', 'drawn'])
  assert.deepEqual(sampleTemplates(Array.from({ length: 10 }, (_, index) => index), 3), [0, 4, 9])
})

test('deployment checks distinguish unpublished assets and omit secret values', async t => {
  const files = await fixture(t), messages = []
  const env = { DEEPSEEK_API_KEY: 'deepseek-test-secret', BLOB_READ_WRITE_TOKEN: 'blob-test-secret', UPSTASH_REDIS_REST_URL: 'https://test.upstash.io', UPSTASH_REDIS_REST_TOKEN: 'redis-test-secret', MEME_DATA_DIR: files.root }
  let calls = 0
  const connections = Object.fromEntries(['Blob', 'Redis', 'DeepSeek'].map(name => [name, async () => { calls++ }]))
  const options = { catalogPath: files.catalogPath, env, log: message => messages.push(message), connections }
  assert.equal(await checkDeployment({ ...options, beforePublish: true, online: true }), 0)
  assert.equal(calls, 3)
  assert.ok(await checkDeployment(options) > 0)
  assert.ok(await checkDeployment({ ...options, env: { MEME_DATA_DIR: files.root }, online: true, beforePublish: true }) > 0)
  assert.equal(calls, 3)
  for (const name of ['DEEPSEEK_API_KEY', 'BLOB_READ_WRITE_TOKEN', 'UPSTASH_REDIS_REST_TOKEN']) assert.equal(messages.join('\n').includes(env[name]), false)
})

test('Redis configuration selects complete credential pairs without mixing stores', () => {
  const kv = { KV_REST_API_URL: ' https://kv.upstash.io\n', KV_REST_API_TOKEN: ' kv-secret ' }
  assert.deepEqual(redisConfig(kv), { url: 'https://kv.upstash.io', token: 'kv-secret' })
  assert.deepEqual(redisConfig({ ...kv, UPSTASH_REDIS_REST_URL: 'https://other.upstash.io' }), { url: 'https://kv.upstash.io', token: 'kv-secret' })
  assert.deepEqual(redisConfig({ ...kv, UPSTASH_REDIS_REST_URL: 'https://other.upstash.io', UPSTASH_REDIS_REST_TOKEN: 'other-secret' }), { url: 'https://other.upstash.io', token: 'other-secret' })
  assert.equal(redisConfig({ UPSTASH_REDIS_REST_URL: 'https://other.upstash.io', KV_REST_API_TOKEN: 'kv-secret' }), undefined)
  assert.equal(redisConfig({ KV_REST_API_URL: 'https://kv.upstash.io', KV_REST_API_TOKEN: ' \n ' }), undefined)
  assert.equal(redisConfig({ KV_REST_API_URL: 'https://kv.upstash.io', KV_REST_API_READ_ONLY_TOKEN: 'readonly-secret', REDIS_URL: 'redis://example' }), undefined)
})

test('deployment checks accept Vercel KV credentials and block missing or non-HTTPS pairs', async t => {
  const files = await fixture(t), messages = []
  const env = { DEEPSEEK_API_KEY: 'test-model-key', BLOB_READ_WRITE_TOKEN: 'test-blob-token', KV_REST_API_URL: 'https://kv.upstash.io', KV_REST_API_TOKEN: 'test-kv-secret', MEME_DATA_DIR: files.root }
  let calls = 0
  const options = { catalogPath: files.catalogPath, env, beforePublish: true, online: true, log: message => messages.push(message), connections: { Redis: async () => { calls++ } } }
  assert.equal(await checkDeployment(options), 0)
  assert.equal(calls, 1)
  assert.ok(await checkDeployment({ ...options, env: { ...env, KV_REST_API_URL: 'redis://kv.example' } }) > 0)
  assert.ok(await checkDeployment({ ...options, env: { ...env, KV_REST_API_TOKEN: '' } }) > 0)
  assert.equal(calls, 1, 'Invalid credentials must prevent online probes')
  assert.equal(messages.join('\n').includes(env.KV_REST_API_TOKEN), false)
})

test('smoke workflow checks mobile labels, variants, generation and modifications without leaking credentials to image hosts', async t => {
  const files = await fixture(t), app = 'https://app.example', secret = 'test-protection-secret'
  const calls = [], makeJson = (data, headers = {}) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', ...headers } })
  const fetchRequest = async (url, options) => {
    calls.push({ url: url.href, headers: options.headers })
    assert.equal(options.redirect, 'error')
    if (url.origin !== app || url.pathname.startsWith('/api/templates/')) return new Response(files.image, { headers: { 'Content-Type': 'image/jpeg' } })
    if (url.pathname === '/api/health') return makeJson({ status: 'ok' })
    const body = JSON.parse(options.body)
    switch (url.pathname) {
      case '/api/register': return makeJson({ uid: 'test-user' }, { 'set-cookie': 'meme_session=test-cookie; HttpOnly; Path=/' })
      case '/api/process_keywords': case '/api/post_answer': return makeJson({ ret: true })
      case '/api/recommend_scene_themes': return makeJson({ ret: Array.from({ length: 18 }, (_, index) => `Theme ${index}`) })
      case '/api/get_question': return makeJson({ ret: { question: 'Who is this about?', option: ['Me', 'My boss', 'My friends', 'Everyone'] } })
      case '/api/get_base_images': return makeJson({ images: Array.from({ length: 5 }, (_, index) => `/api/templates/${index}/origin`) })
      case '/api/get_result': return body.job_id ? makeJson({ status: 'succeeded', job_id: body.job_id, generated_image: 'https://images.example/result.png' }) : makeJson({ status: 'pending', job_id: 'test-job' })
      case '/api/regenerate': return makeJson({ status: 'succeeded', generated_image: 'https://images.example/revised.png' })
      default: throw new Error('Unexpected endpoint')
    }
  }
  const output = path.join(files.reportDirectory, 'smoke.png')
  const report = await smokeDeployment({ base: app, output, bypassSecret: secret, regenerate: true, fetchRequest, pollInterval: 0, log: quiet })
  assert.equal(report.status, 'succeeded')
  assert.equal(report.regenerated, true)
  const external = calls.filter(call => call.url.startsWith('https://images.example/'))
  assert.equal(external.length, 4)
  for (const call of external) {
    assert.equal(call.headers.has('cookie'), false)
    assert.equal(call.headers.has('x-vercel-protection-bypass'), false)
  }
  assert.ok(calls.some(call => call.url.includes('/api/get_result') && call.headers.get('cookie') === 'meme_session=test-cookie'))
  for (const suffix of ['', '.style.png', '.add.png', '.minus.png']) assert.ok((await readFile(output + suffix)).length)
  assert.equal((await readFile(output + '.json', 'utf8')).includes(secret), false)
  await assert.rejects(smokeDeployment({ base: app, fetchRequest: async () => new Response('Protected', { status: 403 }), log: quiet }), /Deployment Protection/)
})
