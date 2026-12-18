import { lookup } from 'dns/promises'
import { isIP } from 'net'
import sharp from 'sharp'
import { McpToolError } from './access'

/** Largest image we'll accept, decoded. Requests are also bounded by the host's body limit. */
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024
const FETCH_TIMEOUT_MS = 15_000
const MAX_REDIRECTS = 3

// ── SSRF guard ──
// `image_url` makes the server fetch a URL the caller chose, so it must never
// reach loopback, private, link-local (cloud metadata) or otherwise internal
// addresses.

export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip)
  if (family === 4) {
    const [a, b] = ip.split('.').map(Number)
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // link-local / metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224 // multicast / reserved
    )
  }
  if (family === 6) {
    const lower = ip.toLowerCase()
    if (lower === '::' || lower === '::1') return true
    // IPv4-mapped (::ffff:a.b.c.d) — judge by the embedded v4 address
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isPrivateAddress(mapped[1])
    return (
      lower.startsWith('fc') ||
      lower.startsWith('fd') || // unique local
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb') || // link-local
      lower.startsWith('ff') // multicast
    )
  }
  return true // not an IP at all: refuse
}

/** Refuse URLs that would make the server reach a private or internal host. `field` names the argument in errors. */
export async function assertPublicUrl(raw: string, field = 'image_url'): Promise<URL> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new McpToolError(`${field} is not a valid URL`)
  }
  if (url.protocol !== 'https:') throw new McpToolError(`${field} must be an https:// URL`)
  if (url.username || url.password) throw new McpToolError(`${field} must not contain credentials`)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) {
    throw new McpToolError(`${field} must point to a public host`)
  }

  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => [])
  if (addresses.length === 0) throw new McpToolError(`${field} host could not be resolved`)
  if (addresses.some((a) => isPrivateAddress(a.address))) {
    throw new McpToolError(`${field} must point to a public host`)
  }
  return url
}

async function readCapped(res: Response): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') || 0)
  if (declared > MAX_IMAGE_BYTES) throw new McpToolError(`Image is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB`)
  if (!res.body) throw new McpToolError('image_url returned an empty response')

  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_IMAGE_BYTES) {
      await reader.cancel().catch(() => {})
      throw new McpToolError(`Image is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB`)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

async function fetchPublicImage(raw: string): Promise<Buffer> {
  let url = await assertPublicUrl(raw)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { Accept: 'image/*', 'User-Agent': 'NewsworthyMCP/1.0' },
    }).catch(() => {
      throw new McpToolError('Could not download image_url')
    })

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      if (!location) throw new McpToolError('image_url redirected without a location')
      url = await assertPublicUrl(new URL(location, url).toString()) // re-validate every hop
      continue
    }
    if (!res.ok) throw new McpToolError(`image_url responded with HTTP ${res.status}`)
    return readCapped(res)
  }
  throw new McpToolError('image_url redirected too many times')
}

// ── Public entry point ──

export interface ImageInput {
  image_base64?: string
  image_url?: string
}

/**
 * Turn the tool's image arguments into a validated image Buffer. Accepts either
 * base64 (raw or a data: URI) or a public https URL. The result is verified to
 * be a real raster image (or an SVG when `allowSvg`) rather than trusting the
 * caller's claimed type.
 */
export async function loadImageInput(
  input: ImageInput,
  { allowSvg = false }: { allowSvg?: boolean } = {},
): Promise<{ buffer: Buffer; mimeType: string }> {
  const hasB64 = !!input.image_base64?.trim()
  const hasUrl = !!input.image_url?.trim()
  if (hasB64 === hasUrl) {
    throw new McpToolError('Provide exactly one of image_base64 or image_url')
  }

  let buffer: Buffer
  if (hasB64) {
    const raw = input.image_base64!.trim().replace(/^data:[^;,]*(;[^,]*)?,/, '')
    // Base64 inflates ~4/3; reject before decoding something enormous.
    if (raw.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 8) {
      throw new McpToolError(`Image is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB`)
    }
    buffer = Buffer.from(raw, 'base64')
  } else {
    buffer = await fetchPublicImage(input.image_url!.trim())
  }

  if (buffer.length === 0) throw new McpToolError('Image is empty')
  if (buffer.length > MAX_IMAGE_BYTES) throw new McpToolError(`Image is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB`)

  const head = buffer.toString('utf8', 0, 1024).trim()
  if (allowSvg && /^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)?<svg\b/i.test(head)) {
    return { buffer, mimeType: 'image/svg+xml' }
  }

  try {
    const meta = await sharp(buffer).metadata()
    if (!meta.format || !meta.width || !meta.height) throw new Error('no dimensions')
    if (!['jpeg', 'png', 'webp', 'gif', 'avif', 'heif', 'tiff'].includes(meta.format)) {
      throw new Error(`unsupported ${meta.format}`)
    }
    return { buffer, mimeType: `image/${meta.format === 'jpeg' ? 'jpeg' : meta.format}` }
  } catch {
    throw new McpToolError(
      `That doesn't look like a supported image (JPEG, PNG, WebP, GIF, AVIF${allowSvg ? ', SVG' : ''}).`,
    )
  }
}
