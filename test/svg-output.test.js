import assert from 'node:assert/strict'
import test from 'node:test'

import { removeExternalFontImports } from '../src/svg-output.js'

test('removes the Google Fonts import while preserving embedded SVG styles', () => {
  const svg = `<svg><style>
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&amp;display=swap');
  text { font-family: 'Inter', system-ui, sans-serif; }
</style><text>Start</text></svg>`

  assert.equal(
    removeExternalFontImports(svg),
    `<svg><style>
  text { font-family: 'Inter', system-ui, sans-serif; }
</style><text>Start</text></svg>`,
  )
})
