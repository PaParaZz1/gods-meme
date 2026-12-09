// Kept in memory across client navigation; a reload falls back to the server's
// session-scoped candidate cache. Never reuse another user's prepared list.
let prepared: { uid: string; images: string[] } | undefined

export function clearPreparedTemplates() {
  prepared = undefined
}

export function getPreparedTemplates(uid: string) {
  return prepared?.uid === uid ? prepared.images : undefined
}

export async function prepareTemplates(uid: string) {
  clearPreparedTemplates()
  const response = await fetch('/api/get_base_images', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_id: uid }),
  })
  const data = await response.json()
  if (!response.ok || !data.success) {
    throw new Error(data.error || data.error_msg || 'Failed to prepare templates. Please try again.')
  }
  if (!Array.isArray(data.images) || data.images.length !== 5 ||
      !data.images.every((image: unknown) => typeof image === 'string' && image.length > 0)) {
    throw new Error('Could not prepare all five templates. Please try again.')
  }
  prepared = { uid, images: data.images }
  return prepared.images
}
