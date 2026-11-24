/**
 * Client helpers for calling our API routes.
 *
 * Vercel rejects request bodies over ~4.5 MB before they reach our code and
 * answers with plain text ("Request Entity Too Large"); timeouts and crashes
 * return HTML. readApiJson turns those into specific, readable errors instead
 * of a JSON parse failure.
 */

/** Largest file we accept for uploads that go through our API routes (Vercel's limit is 4.5 MB). */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024

export function formatBytes(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/** Message for a file over MAX_UPLOAD_BYTES, or null if it's small enough. */
export function uploadTooLargeMessage(file: { size: number }, kind = 'File') {
  if (file.size <= MAX_UPLOAD_BYTES) return null
  return `${kind} is ${formatBytes(file.size)}; the limit is ${formatBytes(MAX_UPLOAD_BYTES)}. ` +
    'Please resize or compress it and try again.'
}

function statusMessage(response: Response, body: string) {
  if (response.status === 413) {
    return `The upload is too large (the server limit is about 4.5 MB). Please use a file under ${formatBytes(MAX_UPLOAD_BYTES)}.`
  }
  if (response.status === 504) return 'The server took too long to respond. Please try again.'
  if (response.redirected || response.status === 401 || response.status === 403) {
    return 'Your session has expired. Please sign in again.'
  }
  if (response.status === 404) return 'The requested service was not found (404).'
  const snippet = body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
  return `Server error (${response.status})${snippet ? `: ${snippet}` : ''}. Please try again.`
}

/** Parse a JSON API response; non-JSON replies throw a specific Error. */
export async function readApiJson<T = any>(response: Response): Promise<T> {
  const text = await response.text()
  if (!text) return {} as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error(statusMessage(response, text))
  }
}
