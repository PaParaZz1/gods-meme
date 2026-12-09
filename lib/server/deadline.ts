/** Take only fully completed results before the deadline; late work cannot change the snapshot. */
export async function settleBeforeDeadline<T>(tasks: ((signal: AbortSignal) => Promise<T>)[], milliseconds: number, parent?: AbortSignal): Promise<(T | null)[]> {
  const controller = new AbortController()
  const results: (T | null)[] = tasks.map(() => null)
  const deadline = Date.now() + milliseconds
  let expire!: () => void
  const expired = new Promise<void>(resolve => { expire = () => { controller.abort(); resolve() } })
  const timer = setTimeout(expire, milliseconds)
  parent?.addEventListener('abort', expire, { once: true })
  if (parent?.aborted) expire()
  const pending = tasks.map(async (task, index) => {
    try {
      controller.signal.throwIfAborted()
      const value = await task(controller.signal)
      if (!controller.signal.aborted && Date.now() < deadline) results[index] = value
    } catch { /* An optional candidate failing must leave its original template in place. */ }
  })
  try { await Promise.race([Promise.all(pending), expired]) }
  finally {
    clearTimeout(timer)
    parent?.removeEventListener('abort', expire)
    controller.abort()
  }
  return results.slice()
}
