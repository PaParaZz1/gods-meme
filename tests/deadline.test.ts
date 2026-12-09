import test from 'node:test'
import assert from 'node:assert/strict'
import { settleBeforeDeadline } from '../lib/server/deadline'

test('keeps fast candidates at their original positions and aborts unfinished work at the shared deadline', async () => {
  let aborted = false
  const result = await settleBeforeDeadline([
    async () => 'finished',
    signal => new Promise<string>(() => { signal.addEventListener('abort', () => { aborted = true }) }),
  ], 40)
  assert.deepEqual(result, ['finished', null])
  assert.equal(aborted, true)
})

test('late completions cannot alter returned candidates, even when a task ignores cancellation', async () => {
  let complete!: (value: string) => void
  const result = await settleBeforeDeadline([() => new Promise<string>(resolve => { complete = resolve })], 20)
  assert.deepEqual(result, [null])
  complete('too late')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(result, [null])
})

test('one failed candidate preserves the successful one and parent cancellation ends pending work', async () => {
  assert.deepEqual(await settleBeforeDeadline([async () => { throw new Error('invalid scene') }, async () => 'good'], 100), [null, 'good'])
  const parent = new AbortController()
  const pending = settleBeforeDeadline([() => new Promise<string>(() => {})], 10000, parent.signal)
  parent.abort()
  assert.deepEqual(await pending, [null])
})
