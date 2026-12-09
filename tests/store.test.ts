import { test } from 'node:test'
import assert from 'node:assert/strict'
import { get, set } from '../lib/server/store'
import { AppError } from '../lib/server/types'

test('Vercel requires Redis and supports reads and writes with KV REST credentials alone', async t => {
  const names = ['VERCEL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN']
  const original = names.map(name => process.env[name])
  t.after(() => names.forEach((name, index) => {
    if (original[index] === undefined) delete process.env[name]
    else process.env[name] = original[index]
  }))
  for (const name of names) delete process.env[name]
  process.env.VERCEL = '1'
  await assert.rejects(set('test-session', {}), (error: unknown) => error instanceof AppError && error.status === 503 && error.message.includes('KV_REST_API_TOKEN'))

  process.env.KV_REST_API_URL = 'https://test.upstash.io'
  process.env.KV_REST_API_TOKEN = 'test-write-token'
  const commands: unknown[][] = []
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(new URL(url).origin, 'https://test.upstash.io')
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer test-write-token')
    const body = JSON.parse(String(options.body))
    const pipeline = Array.isArray(body[0])
    const batch = pipeline ? body : [body]
    const results = batch.map((command: unknown[]) => {
      commands.push(command)
      return { result: String(command[0]).toLowerCase() === 'get' ? JSON.stringify({ registered: true }) : 'OK' }
    })
    return Response.json(pipeline ? results : results[0])
  })
  await set('test-session', { registered: true })
  assert.deepEqual(await get('test-session'), { registered: true })
  assert.deepEqual(commands.map(command => String(command[0]).toLowerCase()), ['set', 'get'])
})
