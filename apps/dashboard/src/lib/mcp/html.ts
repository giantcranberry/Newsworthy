import { sanitizeReleaseBody } from '@/lib/sanitize-body'

/**
 * Defense-in-depth cleanup for HTML supplied by an AI agent before it is
 * stored and later rendered on public pages. Removes active content (script,
 * style, iframes, embeds, forms), inline event handlers and javascript:/data:
 * URLs. Ordinary formatting tags (p, h3, ul, a, strong, ...) pass through.
 */
export function stripActiveHtml(html: string): string {
  let s = html
  // Whole elements that must never be stored
  s = s.replace(/<(script|style|iframe|object|embed|form|link|meta|base|svg|math)\b[\s\S]*?<\/\1\s*>/gi, '')
  // Unclosed/self-closing variants
  s = s.replace(/<\/?(script|style|iframe|object|embed|form|link|meta|base|svg|math)\b[^>]*>/gi, '')
  // Inline event handlers: onclick="…", onerror='…', onload=…
  s = s.replace(/\s+on[a-z]+\s*=\s*"[^"]*"/gi, '')
  s = s.replace(/\s+on[a-z]+\s*=\s*'[^']*'/gi, '')
  s = s.replace(/\s+on[a-z]+\s*=\s*[^\s>]+/gi, '')
  // Script-bearing URLs in href/src/action/formaction
  s = s.replace(
    /(\s(?:href|src|action|formaction|xlink:href)\s*=\s*)(["']?)\s*(?:javascript|vbscript|data)\s*:[^"'\s>]*\2/gi,
    '$1"#"',
  )
  return s
}

/** Press release body: strip active content, then apply the standard release cleanup. */
export function cleanReleaseHtml(html: string): string {
  return sanitizeReleaseBody(stripActiveHtml(html))
}

/** Plain text of an HTML snippet (for "is this empty?" checks). */
export function htmlToText(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
}
