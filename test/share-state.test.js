import assert from 'node:assert/strict'
import test from 'node:test'
import { deflateSync } from 'node:zlib'

import { parseShareHash, serializeShareHash } from '../src/share-state.js'

const defaults = {
  defaultCode: 'graph TD\n  A --> B',
  defaultTheme: 'github-light',
  supportedThemes: new Set(['github-light', 'tokyo-night']),
}

test('empty hash restores the default diagram and theme', () => {
  assert.deepEqual(parseShareHash('', defaults), {
    code: defaults.defaultCode,
    theme: defaults.defaultTheme,
    error: null,
  })
})

test('theme-only hash applies a supported theme to the default diagram', () => {
  assert.deepEqual(parseShareHash('#t=tokyo-night', defaults), {
    code: defaults.defaultCode,
    theme: 'tokyo-night',
    error: null,
  })
})

test('zlib share hash restores Unicode diagram source', () => {
  const code = 'graph TD\n  學習者 --> 精熟'
  const encoded = deflateSync(code).toString('base64url')

  assert.deepEqual(parseShareHash(`#c=${encoded}`, defaults), {
    code,
    theme: defaults.defaultTheme,
    error: null,
  })
})

test('plain Base64 share hash remains compatible', () => {
  const code = 'flowchart LR\n  A --> B'
  const encoded = Buffer.from(code).toString('base64url')

  assert.equal(parseShareHash(`#c=${encoded}`, defaults).code, code)
})

test('URI-encoded Base64 share hash remains compatible', () => {
  const code = 'sequenceDiagram\n  學生->>老師: 提問'
  const encoded = Buffer.from(encodeURIComponent(code)).toString('base64url')

  assert.equal(parseShareHash(`#c=${encoded}`, defaults).code, code)
})

test('malformed share hash returns one stable user-facing error', () => {
  assert.deepEqual(parseShareHash('#c=***&t=tokyo-night', defaults), {
    code: null,
    theme: 'tokyo-night',
    error: 'Unable to decode diagram from URL. The link may use an unsupported encoding format.',
  })
})

test('serialized share hash round-trips diagram source and non-default theme', () => {
  const code = 'graph LR\n  A[開始] --> B[完成]'
  const hash = serializeShareHash(code, 'tokyo-night', defaults.defaultTheme)

  assert.deepEqual(parseShareHash(hash, defaults), {
    code,
    theme: 'tokyo-night',
    error: null,
  })
})
