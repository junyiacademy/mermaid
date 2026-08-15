const NOTES_BLOCK = /^%% @notes\s*\n([\s\S]*?)\n%% @end-notes\s*\n?/m
const ANNOTATION_LINE = /^%% @ann (\S+): (.+)$/gm

/**
 * @typedef {Object} DiagramSource
 * @property {string} diagramCode
 * @property {string | null} notes
 * @property {Map<string, string>} annotations
 */

/**
 * @param {string} source
 * @param {string} nodeId
 * @param {string} text
 * @returns {string}
 */
export function updateDiagramAnnotation(source, nodeId, text) {
  const annotations = extractAnnotations(source)
  const normalizedText = text.trim()

  if (normalizedText) {
    annotations.set(nodeId, normalizedText)
  } else {
    annotations.delete(nodeId)
  }

  const sourceWithoutAnnotations = transformOutsideNotes(
    source,
    segment => segment.replace(ANNOTATION_LINE, ''),
  )
    .replace(/^\n+/, '')
  if (annotations.size === 0) return sourceWithoutAnnotations

  const annotationLines = Array.from(
    annotations,
    ([id, annotation]) => `%% @ann ${id}: ${annotation}`,
  )
  return `${annotationLines.join('\n')}\n${sourceWithoutAnnotations}`
}

/**
 * @param {string} source
 * @returns {string}
 */
export function createGitHubMarkdown(source) {
  const { diagramCode, notes } = parseDiagramSource(source)
  return [notes, diagramCode && `\`\`\`mermaid\n${diagramCode}\n\`\`\``]
    .filter(Boolean)
    .join('\n\n')
}

/**
 * @param {string} source
 * @returns {DiagramSource}
 */
export function parseDiagramSource(source) {
  const notesMatch = source.match(NOTES_BLOCK)
  const notes = notesMatch
    ? notesMatch[1]
        .split('\n')
        .map(line => line.replace(/^%% ?/, ''))
        .join('\n')
        .trim()
    : null
  const sourceWithoutNotes = source.replace(NOTES_BLOCK, '').trim()
  const annotations = extractAnnotations(sourceWithoutNotes)

  return {
    diagramCode: sourceWithoutNotes
      .replace(ANNOTATION_LINE, '')
      .replace(/^\n+/, ''),
    notes,
    annotations,
  }
}

function extractAnnotations(source) {
  const sourceWithoutNotes = source.replace(NOTES_BLOCK, '')
  return new Map(
    Array.from(
      sourceWithoutNotes.matchAll(ANNOTATION_LINE),
      match => [match[1], match[2]],
    ),
  )
}

function transformOutsideNotes(source, transform) {
  const notesMatch = source.match(NOTES_BLOCK)
  if (!notesMatch) return transform(source)

  const notesStart = notesMatch.index
  const notesEnd = notesStart + notesMatch[0].length
  return transform(source.slice(0, notesStart))
    + notesMatch[0]
    + transform(source.slice(notesEnd))
}
