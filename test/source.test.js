import test from 'node:test'
import assert from 'node:assert/strict'

import { containsViewerMetadata, createGitHubMarkdown, getRenderableSource } from '../src/source.js'

test('getRenderableSource strips viewer metadata from renderable diagram', () => {
  const source = `%% @ann A: entry
%% @notes
%% ## Notes
%% - Keep this outside Mermaid.
%% @end-notes

flowchart TD
  A[Start] --> B[Done]`

  const result = getRenderableSource(source)

  assert.equal(result.notes, '## Notes\n- Keep this outside Mermaid.')
  assert.equal(result.annotations.get('A'), 'entry')
  assert.equal(result.diagramCode, 'flowchart TD\n  A[Start] --> B[Done]')
})

test('createGitHubMarkdown emits notes and diagram-only fenced block', () => {
  const source = `%% @ann A: entry
%% @notes
%% Some markdown notes
%% @end-notes

graph TD
  A[Start] --> B[Done]`

  assert.equal(createGitHubMarkdown(source), `Some markdown notes

\`\`\`mermaid
graph TD
  A[Start] --> B[Done]
\`\`\``)
})

test('containsViewerMetadata only matches viewer directives', () => {
  assert.equal(containsViewerMetadata('%% @notes\n%% hi\n%% @end-notes\ngraph TD'), true)
  assert.equal(containsViewerMetadata('%% regular Mermaid comment\ngraph TD'), false)
})
