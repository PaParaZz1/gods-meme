let pending: Promise<{ uid: string }> | undefined

// Share registration across React Strict Mode mounts; the server's HttpOnly cookie owns the session.
export function registerSession() {
  return pending ??= fetch('/api/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  }).then(async response => {
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Registration failed')
    return data as { uid: string }
  }).finally(() => { pending = undefined })
}
