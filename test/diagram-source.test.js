import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createGitHubMarkdown,
  parseDiagramSource,
  updateDiagramAnnotation,
} from '../src/diagram-source.js'

test('parses notes, annotations, and renderable Mermaid code through one interface', () => {
  const source = `%% @ann A: Entry point
%% @notes
%% ## Context
%% - Keep this comment
%% @end-notes

graph TD
  A[Start] --> B[End]`

  assert.deepEqual(parseDiagramSource(source), {
    diagramCode: 'graph TD\n  A[Start] --> B[End]',
    notes: '## Context\n- Keep this comment',
    annotations: new Map([['A', 'Entry point']]),
  })
})

test('updates one annotation while preserving source metadata and other annotations', () => {
  const source = `%% @ann A: Old text
%% @ann B: Keep me
%% owner: curriculum-team
%% @notes
%% ## Context
%% @end-notes
graph TD
  A --> B`

  assert.equal(
    updateDiagramAnnotation(source, 'A', ' Updated text '),
    `%% @ann A: Updated text
%% @ann B: Keep me
%% owner: curriculum-team
%% @notes
%% ## Context
%% @end-notes
graph TD
  A --> B`,
  )
})

test('empty annotation text deletes only the selected annotation', () => {
  const source = `%% @ann A: Remove me
%% @ann B: Keep me
graph TD
  A --> B`

  assert.equal(
    updateDiagramAnnotation(source, 'A', '  '),
    `%% @ann B: Keep me
graph TD
  A --> B`,
  )
})

test('annotation updates preserve annotation-like text inside notes', () => {
  const source = `%% @notes
%% ## Example
%% @ann Example: This is documentation, not metadata
%% @end-notes
graph TD
  A --> B`

  assert.equal(
    updateDiagramAnnotation(source, 'A', 'Real annotation'),
    `%% @ann A: Real annotation
%% @notes
%% ## Example
%% @ann Example: This is documentation, not metadata
%% @end-notes
graph TD
  A --> B`,
  )
})

test('creates GitHub Markdown from notes and metadata-free diagram code', () => {
  const source = `%% @ann A: Entry point
%% @notes
%% ## Context
%% - Keep this as Markdown
%% @end-notes

graph TD
  A[Start] --> B[End]`

  assert.equal(
    createGitHubMarkdown(source),
    `## Context
- Keep this as Markdown

\`\`\`mermaid
graph TD
  A[Start] --> B[End]
\`\`\``,
  )
})
