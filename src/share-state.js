import { deflate, inflate } from 'pako'

const DECODE_ERROR = 'Unable to decode diagram from URL. The link may use an unsupported encoding format.'

/**
 * @typedef {Object} ShareStateDefaults
 * @property {string} defaultCode
 * @property {string} defaultTheme
 * @property {ReadonlySet<string>} supportedThemes
 */

/**
 * @typedef {
 *   { code: string, theme: string, error: null }
 *   | { code: null, theme: string, error: string }
 * } ParsedShareState
 */

function decodeBase64Url(encoded) {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')
  const binary = atob(padded)
  return Uint8Array.from(binary, character => character.charCodeAt(0))
}

function decodeSharedCode(encoded) {
  const bytes = decodeBase64Url(encoded)

  try {
    return new TextDecoder().decode(inflate(bytes))
  } catch {
    // Older links may contain uncompressed Mermaid source.
  }

  const text = new TextDecoder().decode(bytes)
  try {
    const decoded = decodeURIComponent(text)
    if (decoded !== text && isMermaidSource(decoded)) return decoded
  } catch {
    // It was not URI-encoded source; try plain source next.
  }

  if (isMermaidSource(text)) return text

  throw new Error(DECODE_ERROR)
}

function isMermaidSource(text) {
  return /^(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|xychart)/m.test(text)
}

/**
 * @param {string} code
 * @param {string} theme
 * @param {string} defaultTheme
 * @returns {string}
 */
export function serializeShareHash(code, theme, defaultTheme) {
  const compressed = deflate(new TextEncoder().encode(code))
  const encoded = btoa(String.fromCharCode(...compressed))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  const params = new URLSearchParams()
  params.set('c', encoded)
  if (theme !== defaultTheme) params.set('t', theme)
  return params.toString()
}

/**
 * @param {string} hash
 * @param {ShareStateDefaults} defaults
 * @returns {ParsedShareState}
 */
export function parseShareHash(hash, {
  defaultCode,
  defaultTheme,
  supportedThemes,
}) {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const requestedTheme = params.get('t')
  const theme = requestedTheme && supportedThemes.has(requestedTheme)
    ? requestedTheme
    : defaultTheme
  const encoded = params.get('c')

  if (encoded) {
    try {
      return {
        code: decodeSharedCode(encoded),
        theme,
        error: null,
      }
    } catch {
      return {
        code: null,
        theme,
        error: DECODE_ERROR,
      }
    }
  }

  return {
    code: defaultCode,
    theme,
    error: null,
  }
}
