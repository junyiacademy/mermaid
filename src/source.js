export function extractNotes(code) {
  const notesRegex = /^%% @notes\s*\n([\s\S]*?)\n%% @end-notes\s*\n?/m
  const match = code.match(notesRegex)
  if (!match) return { diagramCode: code, notes: null }
  const rawNotes = match[1]
    .split('\n')
    .map(line => line.replace(/^%% ?/, ''))
    .join('\n')
    .trim()
  const diagramCode = code.replace(notesRegex, '').trim()
  return { diagramCode, notes: rawNotes }
}

export function extractAnnotations(code) {
  const annotations = new Map()
  const regex = /^%% @ann (\S+): (.+)$/gm
  let match
  while ((match = regex.exec(code)) !== null) {
    annotations.set(match[1], match[2])
  }
  const cleanCode = code.replace(/^%% @ann \S+: .+\n?/gm, '').replace(/^\n+/, '')
  return { annotations, cleanCode }
}

export function getRenderableSource(code) {
  const { diagramCode, notes } = extractNotes(code)
  const { annotations, cleanCode } = extractAnnotations(diagramCode)
  return {
    originalCode: code,
    diagramCode: cleanCode.trim(),
    notes,
    annotations,
  }
}

export function containsViewerMetadata(code) {
  return /^%% @(notes|ann)\b/m.test(code)
}

export function createGitHubMarkdown(code) {
  const { diagramCode, notes } = getRenderableSource(code)
  const parts = []
  if (notes) parts.push(notes)
  if (diagramCode) {
    parts.push(['```mermaid', diagramCode, '```'].join('\n'))
  }
  return parts.join('\n\n')
}

export function injectAnnotations(code, annotations) {
  let cleaned = code.replace(/^%% @ann \S+: .+\n?/gm, '').replace(/^\n+/, '')
  if (annotations.size === 0) return cleaned
  const lines = []
  for (const [nodeId, text] of annotations) {
    lines.push(`%% @ann ${nodeId}: ${text}`)
  }
  return lines.join('\n') + '\n' + cleaned
}
