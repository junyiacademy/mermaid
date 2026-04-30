import { renderMermaidSVG, renderMermaidASCII, THEMES } from 'beautiful-mermaid'
import { deflate, inflate } from 'pako'
import { containsViewerMetadata, createGitHubMarkdown, getRenderableSource, injectAnnotations } from './source.js'

const editor = document.getElementById('editor')
const preview = document.getElementById('preview')
const errorEl = document.getElementById('error')
const themeSelect = document.getElementById('theme-select')
const shareBtn = document.getElementById('share-btn')
const copyGithubBtn = document.getElementById('copy-github-btn')
const renderModeBtn = document.getElementById('render-mode-btn')
const downloadSvgBtn = document.getElementById('download-svg-btn')
const copyAsciiBtn = document.getElementById('copy-ascii-btn')
const notesPanel = document.getElementById('notes-panel')
const notesContent = document.getElementById('notes-content')
const annotationPopover = document.getElementById('annotation-popover')
const annotationInput = document.getElementById('annotation-input')
const annotationSaveBtn = document.getElementById('annotation-save')
const annotationDeleteBtn = document.getElementById('annotation-delete')
const annotationTooltip = document.getElementById('annotation-tooltip')
const annotationHeader = annotationPopover.querySelector('.annotation-popover-header')

let renderMode = 'svg' // 'svg' or 'ascii'
let currentAnnotations = new Map()
let activePopoverNodeId = null

const DEFAULT_THEME = 'github-light'

const LIGHT_THEMES = new Set([
  'zinc-light', 'tokyo-night-light', 'catppuccin-latte',
  'nord-light', 'github-light', 'solarized-light',
])

function applyPageTheme(themeName) {
  const isLight = LIGHT_THEMES.has(themeName)
  const root = document.documentElement.style
  if (isLight) {
    root.setProperty('--bg', '#ffffff')
    root.setProperty('--fg', '#27272a')
    root.setProperty('--surface', '#f4f4f5')
    root.setProperty('--border', '#d4d4d8')
    root.setProperty('--accent', '#0969da')
  } else {
    root.setProperty('--bg', '#1a1b26')
    root.setProperty('--fg', '#a9b1d6')
    root.setProperty('--surface', '#24283b')
    root.setProperty('--border', '#3d59a1')
    root.setProperty('--accent', '#7aa2f7')
  }
}

const DEFAULT_DIAGRAM = `graph TD
    A[Start] --> B{Decision}
    B -->|Yes| C[Process]
    B -->|No| D[End]
    C --> D`

// --- URL encoding/decoding ---

function encode(text) {
  const compressed = deflate(new TextEncoder().encode(text))
  return btoa(String.fromCharCode(...compressed))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function decodeBase64Url(encoded) {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64)
  return Uint8Array.from(binary, c => c.charCodeAt(0))
}

function decode(encoded) {
  const bytes = decodeBase64Url(encoded)

  // Try pako inflate (zlib format — our default encoding)
  try {
    return new TextDecoder().decode(inflate(bytes))
  } catch { /* not zlib */ }

  // Try plain base64 (no compression)
  const text = new TextDecoder().decode(bytes)
  if (/^(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|xychart)/m.test(text)) {
    return text
  }

  // Try decoding as URI-encoded plain text
  try {
    const decoded = decodeURIComponent(text)
    if (/^(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|xychart)/m.test(decoded)) {
      return decoded
    }
  } catch { /* not URI-encoded */ }

  throw new Error('Unable to decode diagram from URL. The link may use an unsupported encoding format.')
}

function loadFromHash() {
  const hash = window.location.hash.slice(1)
  if (!hash) return { code: null, theme: null, error: null }
  try {
    const params = new URLSearchParams(hash)
    const theme = params.get('t') || null
    const encoded = params.get('c')
    if (!encoded) return { code: null, theme, error: null }
    return { code: decode(encoded), theme, error: null }
  } catch (err) {
    return { code: null, theme: null, error: err.message }
  }
}

function updateHash(code, themeName) {
  const params = new URLSearchParams()
  params.set('c', encode(code))
  if (themeName !== DEFAULT_THEME) params.set('t', themeName)
  window.location.hash = params.toString()
}

// --- Theme setup ---

let currentThemeName = DEFAULT_THEME

const themeNames = Object.keys(THEMES).sort()
themeNames.forEach(name => {
  const opt = document.createElement('option')
  opt.value = name
  opt.textContent = name
  themeSelect.appendChild(opt)
})
themeSelect.value = currentThemeName

function applyAnnotationBadges(annotations) {
  const svg = preview.querySelector('svg')
  if (!svg) return
  const nodes = svg.querySelectorAll('.node, .subgraph')
  nodes.forEach(node => {
    const nodeId = node.getAttribute('data-id') || node.id
    if (!nodeId) return
    // Remove existing badges
    node.querySelectorAll('.annotation-badge').forEach(b => b.remove())
    node.removeAttribute('data-annotation')
    if (annotations.has(nodeId)) {
      node.setAttribute('data-annotation', annotations.get(nodeId))
      // Add circle badge at top-right of node bounding box
      const bbox = node.getBBox()
      const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
      circle.setAttribute('cx', bbox.x + bbox.width - 2)
      circle.setAttribute('cy', bbox.y + 4)
      circle.setAttribute('r', 5)
      circle.setAttribute('fill', 'var(--accent, #7aa2f7)')
      circle.setAttribute('stroke', 'white')
      circle.setAttribute('stroke-width', '1.5')
      circle.classList.add('annotation-badge')
      node.appendChild(circle)
    }
  })
}

function showPopover(nodeId, rect) {
  activePopoverNodeId = nodeId
  const text = currentAnnotations.get(nodeId) || ''
  annotationHeader.textContent = `Node: ${nodeId}`
  annotationInput.value = text
  annotationDeleteBtn.hidden = !text
  annotationPopover.hidden = false

  // Position popover above the node (desktop only — mobile uses fixed bottom sheet)
  if (window.innerWidth > 768) {
    const paneRect = previewPane.getBoundingClientRect()
    let left = rect.left + rect.width / 2 - paneRect.left - 130
    let top = rect.top - paneRect.top - 120
    // Keep within bounds
    left = Math.max(8, Math.min(paneRect.width - 268, left))
    if (top < 8) top = rect.bottom - paneRect.top + 8
    annotationPopover.style.left = left + 'px'
    annotationPopover.style.top = top + 'px'
  } else {
    annotationPopover.style.left = ''
    annotationPopover.style.top = ''
  }

  setTimeout(() => annotationInput.focus(), 0)
}

function hidePopover() {
  annotationPopover.hidden = true
  activePopoverNodeId = null
}

function saveAnnotation(nodeId, text) {
  text = text.trim()
  if (text) {
    currentAnnotations.set(nodeId, text)
  } else {
    currentAnnotations.delete(nodeId)
  }
  editor.value = injectAnnotations(editor.value, currentAnnotations)
  updateHash(editor.value, currentThemeName)
  render()
  hidePopover()
}

// --- Simple markdown to HTML ---
// Security: escapeHtml() runs on all raw text BEFORE any tag insertion.
// Only whitelisted tags (h2, p, ul, li, table, tr, th, td, strong, code, pre) are produced.

function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function renderInline(text) {
  let html = escapeHtml(text)
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>')
  return html
}

function renderMarkdown(text) {
  const lines = text.split('\n')
  const parts = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    // Code block
    if (line.startsWith('```')) {
      const codeLines = []
      i++
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(escapeHtml(lines[i]))
        i++
      }
      i++ // skip closing ```
      parts.push(`<pre>${codeLines.join('\n')}</pre>`)
      continue
    }

    // Headers
    if (line.startsWith('## ')) {
      parts.push(`<h2>${renderInline(line.slice(3))}</h2>`)
      i++
      continue
    }

    // Table
    if (line.includes('|') && line.trim().startsWith('|')) {
      const tableRows = []
      while (i < lines.length && lines[i].includes('|') && lines[i].trim().startsWith('|')) {
        tableRows.push(lines[i])
        i++
      }
      const isSeparator = row => /^\|[\s\-:|]+\|$/.test(row.trim())
      const dataRows = tableRows.filter(r => !isSeparator(r))
      if (dataRows.length > 0) {
        let tableHtml = '<table>'
        dataRows.forEach((row, idx) => {
          const cells = row.split('|').filter(c => c !== '').map(c => c.trim())
          const tag = idx === 0 ? 'th' : 'td'
          tableHtml += '<tr>' + cells.map(c => `<${tag}>${renderInline(c)}</${tag}>`).join('') + '</tr>'
        })
        tableHtml += '</table>'
        parts.push(tableHtml)
      }
      continue
    }

    // Bullet list
    if (line.match(/^\s*- /)) {
      const items = []
      while (i < lines.length && lines[i].match(/^\s*- /)) {
        items.push(renderInline(lines[i].replace(/^\s*- /, '')))
        i++
      }
      parts.push('<ul>' + items.map(item => `<li>${item}</li>`).join('') + '</ul>')
      continue
    }

    // Empty line
    if (line.trim() === '') {
      i++
      continue
    }

    // Paragraph
    parts.push(`<p>${renderInline(line)}</p>`)
    i++
  }

  return parts.join('\n')
}

function displayNotes(notes) {
  if (!notes) {
    notesPanel.hidden = true
    return
  }
  notesPanel.hidden = false
  notesPanel.classList.remove('collapsed')
  notesPanel.style.maxHeight = ''
  notesPanel.style.height = ''
  // Safe: renderMarkdown escapes all HTML first via escapeHtml(),
  // then only adds whitelisted tags (h2, p, ul, li, table, strong, code, pre).
  notesContent.innerHTML = renderMarkdown(notes)
}

function setButtonCopied(button, label) {
  button.textContent = 'Copied!'
  button.classList.add('copied')
  setTimeout(() => {
    button.textContent = label
    button.classList.remove('copied')
  }, 2000)
}

function writeClipboard(text, button, label) {
  return navigator.clipboard.writeText(text).then(() => {
    setButtonCopied(button, label)
  })
}

function makeCopyButton(label, getText) {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = label
  button.addEventListener('click', () => {
    writeClipboard(getText(), button, label)
  })
  return button
}

function showError({ title, message, source, originalSource }) {
  const titleEl = document.createElement('div')
  titleEl.className = 'error-title'
  titleEl.textContent = title

  const messageEl = document.createElement('pre')
  messageEl.className = 'error-message'
  messageEl.textContent = message

  const actions = document.createElement('div')
  actions.className = 'error-actions'
  actions.append(
    makeCopyButton('Copy Source', () => originalSource ?? editor.value),
    makeCopyButton('Copy Diagram Source', () => source ?? ''),
    makeCopyButton('Copy GitHub Markdown', () => createGitHubMarkdown(originalSource ?? editor.value)),
  )

  errorEl.replaceChildren(titleEl, messageEl, actions)

  if (source != null) {
    const sourceEl = document.createElement('pre')
    sourceEl.className = 'error-source'
    sourceEl.textContent = source
    errorEl.appendChild(sourceEl)
  }

  errorEl.hidden = false
}

function clearError() {
  errorEl.replaceChildren()
  errorEl.hidden = true
}

function getRenderFailureMessage(err, hasViewerMetadata) {
  const details = err.message || String(err)
  const metadataContext = hasViewerMetadata
    ? 'Viewer notes/annotations were decoded and stripped before render. The diagram-only source that failed is shown below.'
    : 'The source decoded successfully, but Mermaid could not render it.'
  return `${metadataContext}\n\n${details}`
}

function validateShareSource(code) {
  const source = getRenderableSource(code)
  const theme = THEMES[currentThemeName]
  renderMermaidSVG(source.diagramCode, { ...theme, transparent: true })
  return source
}

// --- Rendering ---
// Note: renderMermaidSVG returns structured SVG from parsed Mermaid AST,
// not raw user input. The library handles sanitization internally.

function render() {
  const rawCode = editor.value
  const code = rawCode.trim()
  if (!code) {
    preview.replaceChildren()
    clearError()
    displayNotes(null)
    return
  }

  const source = getRenderableSource(code)
  displayNotes(source.notes)
  const { annotations, diagramCode } = source
  currentAnnotations = annotations

  try {
    if (renderMode === 'ascii') {
      const ascii = renderMermaidASCII(diagramCode, { colorMode: 'none' })
      const pre = document.createElement('pre')
      pre.className = 'ascii-output'
      pre.textContent = ascii
      preview.replaceChildren(pre)
      clearError()
      centerDiagram()
    } else {
      const theme = THEMES[currentThemeName]
      const svg = renderMermaidSVG(diagramCode, { ...theme, transparent: true })
      // Safe: renderMermaidSVG returns structured SVG from parsed Mermaid AST,
      // not raw user input. The library handles sanitization internally.
      const container = document.createElement('div')
      container.innerHTML = svg
      preview.replaceChildren(...container.childNodes)
      clearError()
      centerDiagram()
      applyAnnotationBadges(annotations)
    }
  } catch (err) {
    preview.replaceChildren()
    const message = renderMode === 'ascii'
      ? 'ASCII rendering failed — diagram may be too complex. Try SVG mode.'
      : getRenderFailureMessage(err, containsViewerMetadata(rawCode))
    showError({
      title: renderMode === 'ascii' ? 'ASCII render failed' : 'Mermaid render failed',
      message,
      source: diagramCode,
      originalSource: rawCode,
    })
  }
}

// --- Event handlers ---

let debounceTimer
editor.addEventListener('input', () => {
  clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    render()
    updateHash(editor.value, currentThemeName)
  }, 300)
})

function updateModeButtons() {
  downloadSvgBtn.hidden = renderMode !== 'svg'
  copyAsciiBtn.hidden = renderMode !== 'ascii'
}

renderModeBtn.addEventListener('click', () => {
  renderMode = renderMode === 'svg' ? 'ascii' : 'svg'
  renderModeBtn.textContent = renderMode.toUpperCase()
  updateModeButtons()
  // Defer render so button text updates before potentially heavy ASCII render
  setTimeout(render, 0)
})

downloadSvgBtn.addEventListener('click', () => {
  const svg = preview.querySelector('svg')
  if (!svg) return
  const blob = new Blob([svg.outerHTML], { type: 'image/svg+xml' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'diagram.svg'
  a.click()
  URL.revokeObjectURL(url)
})

copyAsciiBtn.addEventListener('click', () => {
  const pre = preview.querySelector('.ascii-output')
  if (!pre) return
  writeClipboard(pre.textContent, copyAsciiBtn, 'Copy ASCII')
})

themeSelect.addEventListener('change', () => {
  currentThemeName = themeSelect.value
  applyPageTheme(currentThemeName)
  render()
  updateHash(editor.value, currentThemeName)
})

shareBtn.addEventListener('click', () => {
  try {
    validateShareSource(editor.value)
  } catch (err) {
    const source = getRenderableSource(editor.value)
    preview.replaceChildren()
    displayNotes(source.notes)
    currentAnnotations = source.annotations
    showError({
      title: 'Share link not copied',
      message: getRenderFailureMessage(err, containsViewerMetadata(editor.value)),
      source: source.diagramCode,
      originalSource: editor.value,
    })
    return
  }
  updateHash(editor.value, currentThemeName)
  writeClipboard(window.location.href, shareBtn, 'Copy Share Link')
})

copyGithubBtn.addEventListener('click', () => {
  writeClipboard(createGitHubMarkdown(editor.value), copyGithubBtn, 'Copy GitHub Markdown')
})

// Handle browser back/forward
window.addEventListener('hashchange', () => {
  const state = loadFromHash()
  if (state.error) {
    editor.value = ''
    preview.replaceChildren()
    displayNotes(null)
    currentAnnotations = new Map()
    showError({
      title: 'URL hash decode failed',
      message: state.error,
      source: null,
      originalSource: '',
    })
  } else if (state.code) {
    editor.value = state.code
    clearError()
    if (state.theme && THEMES[state.theme]) {
      currentThemeName = state.theme
      themeSelect.value = currentThemeName
    }
    applyPageTheme(currentThemeName)
    render()
  }
})

// --- Panel Toggle / Resize ---

const editorPanel = document.getElementById('editor-panel')
const editorMobileToggle = document.getElementById('editor-mobile-toggle')
const editorEdge = document.getElementById('editor-edge')

let editorCollapsed = false

function setEditorCollapsed(collapsed) {
  editorCollapsed = collapsed
  editorPanel.classList.toggle('collapsed', collapsed)
}

const notesMobileToggle = document.getElementById('notes-mobile-toggle')
const notesEdge = document.getElementById('notes-edge')

// Edge/header bar: drag to resize, click to toggle
// Supports both mouse and touch events

function setupEdgeDrag(edge, { onDragStart, onDragMove, onDragEnd, onToggle }) {
  function getXY(e) {
    if (e.touches) return { x: e.touches[0].clientX, y: e.touches[0].clientY }
    return { x: e.clientX, y: e.clientY }
  }

  function start(e) {
    e.preventDefault()
    let dragMoved = false
    const startPos = getXY(e)
    const dragState = onDragStart(startPos)
    const isTouch = !!e.touches

    const onMove = (e) => {
      const pos = isTouch ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : { x: e.clientX, y: e.clientY }
      if (!dragMoved && (Math.abs(pos.x - startPos.x) > 3 || Math.abs(pos.y - startPos.y) > 3)) {
        dragMoved = true
      }
      if (dragMoved) onDragMove(pos, dragState)
    }

    const onEnd = () => {
      if (!dragMoved) onToggle()
      if (onDragEnd) onDragEnd()
      document.removeEventListener(isTouch ? 'touchmove' : 'mousemove', onMove)
      document.removeEventListener(isTouch ? 'touchend' : 'mouseup', onEnd)
    }

    document.addEventListener(isTouch ? 'touchmove' : 'mousemove', onMove, { passive: false })
    document.addEventListener(isTouch ? 'touchend' : 'mouseup', onEnd)
  }

  edge.addEventListener('mousedown', start)
  edge.addEventListener('touchstart', start, { passive: false })
}

// Editor edge (desktop): drag to resize width, click to collapse
setupEdgeDrag(editorEdge, {
  onDragStart(pos) {
    if (editorCollapsed) return {}
    const startWidth = editorPanel.offsetWidth
    const mainWidth = editorPanel.parentElement.offsetWidth
    editorPanel.style.transition = 'none'
    return { startX: pos.x, startWidth, mainWidth }
  },
  onDragMove(pos, s) {
    if (editorCollapsed) return
    const delta = pos.x - s.startX
    const newWidth = Math.max(100, Math.min(s.mainWidth - 100, s.startWidth + delta))
    editorPanel.style.width = (newWidth / s.mainWidth * 100) + '%'
  },
  onDragEnd() {
    editorPanel.style.transition = ''
  },
  onToggle() {
    setEditorCollapsed(!editorCollapsed)
  },
})

// Editor mobile header: drag to resize height, click to collapse
setupEdgeDrag(editorMobileToggle.parentElement, {
  onDragStart(pos) {
    if (editorCollapsed) return {}
    const editorBody = document.getElementById('editor-body')
    const startHeight = editorBody.offsetHeight
    return { startY: pos.y, startHeight, editorBody }
  },
  onDragMove(pos, s) {
    if (editorCollapsed) return
    const delta = pos.y - s.startY
    const newHeight = Math.max(60, Math.min(window.innerHeight - 200, s.startHeight + delta))
    s.editorBody.style.height = newHeight + 'px'
  },
  onToggle() {
    setEditorCollapsed(!editorCollapsed)
  },
})

// Notes edge (desktop): drag to resize height, click to collapse
setupEdgeDrag(notesEdge, {
  onDragStart(pos) {
    const startHeight = notesPanel.offsetHeight
    const containerHeight = notesPanel.parentElement.offsetHeight
    return { startY: pos.y, startHeight, containerHeight }
  },
  onDragMove(pos, s) {
    const delta = s.startY - pos.y
    const newHeight = Math.max(40, Math.min(s.containerHeight - 100, s.startHeight + delta))
    notesPanel.style.maxHeight = newHeight + 'px'
    notesPanel.style.height = newHeight + 'px'
  },
  onToggle() {
    notesPanel.style.maxHeight = ''
    notesPanel.style.height = ''
    notesPanel.classList.toggle('collapsed')
  },
})

// Notes mobile header: drag to resize height, click to collapse
setupEdgeDrag(notesMobileToggle.parentElement, {
  onDragStart(pos) {
    const startHeight = notesPanel.offsetHeight
    const containerHeight = notesPanel.parentElement.offsetHeight
    return { startY: pos.y, startHeight, containerHeight }
  },
  onDragMove(pos, s) {
    const delta = s.startY - pos.y
    const newHeight = Math.max(40, Math.min(s.containerHeight - 100, s.startHeight + delta))
    notesPanel.style.maxHeight = newHeight + 'px'
    notesPanel.style.height = newHeight + 'px'
  },
  onToggle() {
    notesPanel.style.maxHeight = ''
    notesPanel.style.height = ''
    notesPanel.classList.toggle('collapsed')
  },
})

// --- Infinite canvas: drag to pan ---

const previewPane = document.getElementById('preview-pane')
let panX = 0, panY = 0, zoom = 1
let isDragging = false
let dragStartX, dragStartY, panStartX, panStartY

const MIN_ZOOM = 0.1
const MAX_ZOOM = 5
const ZOOM_SENSITIVITY = 0.002

function applyTransform() {
  preview.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`
}

function centerDiagram() {
  const content = preview.firstElementChild
  if (!content) return
  zoom = 1
  applyTransform()
  const paneRect = previewPane.getBoundingClientRect()
  const contentRect = content.getBoundingClientRect()
  panX = (paneRect.width - contentRect.width) / 2
  panY = (paneRect.height - contentRect.height) / 2
  applyTransform()
}

previewPane.addEventListener('mousedown', (e) => {
  if (e.target.closest('a, button, select, textarea, input, .annotation-popover')) return
  isDragging = true
  dragStartX = e.clientX
  dragStartY = e.clientY
  panStartX = panX
  panStartY = panY
  previewPane.style.cursor = 'grabbing'
  e.preventDefault()
})

document.addEventListener('mousemove', (e) => {
  if (!isDragging) return
  panX = panStartX + (e.clientX - dragStartX)
  panY = panStartY + (e.clientY - dragStartY)
  applyTransform()
})

document.addEventListener('mouseup', (e) => {
  if (!isDragging) return
  const totalMove = Math.abs(e.clientX - dragStartX) + Math.abs(e.clientY - dragStartY)
  isDragging = false
  previewPane.style.cursor = ''

  // Click (not pan): check if a node was clicked
  if (totalMove < 5) {
    const target = e.target.closest('.node, .subgraph')
    if (target) {
      const nodeId = target.getAttribute('data-id') || target.id
      if (nodeId) {
        const rect = target.getBoundingClientRect()
        showPopover(nodeId, rect)
        return
      }
    }
    // Clicked empty space — dismiss popover
    if (!e.target.closest('.annotation-popover')) {
      hidePopover()
    }
  } else {
    // Panning — dismiss popover
    hidePopover()
  }
})

// --- Scroll wheel zoom (anchored to cursor) ---

previewPane.addEventListener('wheel', (e) => {
  e.preventDefault()
  const rect = previewPane.getBoundingClientRect()
  const cursorX = e.clientX - rect.left
  const cursorY = e.clientY - rect.top

  const prevZoom = zoom
  zoom *= 1 - e.deltaY * ZOOM_SENSITIVITY
  zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))

  const ratio = zoom / prevZoom
  panX = cursorX - ratio * (cursorX - panX)
  panY = cursorY - ratio * (cursorY - panY)
  applyTransform()
}, { passive: false })

// --- Annotation popover actions ---

annotationSaveBtn.addEventListener('click', () => {
  if (activePopoverNodeId) saveAnnotation(activePopoverNodeId, annotationInput.value)
})

annotationDeleteBtn.addEventListener('click', () => {
  if (activePopoverNodeId) saveAnnotation(activePopoverNodeId, '')
})

annotationInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault()
    if (activePopoverNodeId) saveAnnotation(activePopoverNodeId, annotationInput.value)
  }
  if (e.key === 'Escape') {
    hidePopover()
  }
  e.stopPropagation()
})

// Prevent popover interactions from bubbling to pan handler
annotationPopover.addEventListener('mousedown', (e) => e.stopPropagation())

// Escape to dismiss popover
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !annotationPopover.hidden) hidePopover()
})

// --- Annotation tooltip on hover ---

previewPane.addEventListener('mousemove', (e) => {
  if (isDragging) {
    annotationTooltip.hidden = true
    return
  }
  const node = e.target.closest('.node[data-annotation], .subgraph[data-annotation]')
  if (node) {
    const text = node.getAttribute('data-annotation')
    annotationTooltip.textContent = text
    annotationTooltip.hidden = false
    const paneRect = previewPane.getBoundingClientRect()
    annotationTooltip.style.left = (e.clientX - paneRect.left + 12) + 'px'
    annotationTooltip.style.top = (e.clientY - paneRect.top - 30) + 'px'
  } else {
    annotationTooltip.hidden = true
  }
})

previewPane.addEventListener('mouseleave', () => {
  annotationTooltip.hidden = true
})

// --- Touch support for node click ---

let touchStartX, touchStartY
previewPane.addEventListener('touchstart', (e) => {
  if (e.target.closest('.annotation-popover')) return
  if (e.touches.length === 1) {
    touchStartX = e.touches[0].clientX
    touchStartY = e.touches[0].clientY
  }
}, { passive: true })

previewPane.addEventListener('touchend', (e) => {
  if (e.target.closest('.annotation-popover')) return
  if (touchStartX == null) return
  const touch = e.changedTouches[0]
  const totalMove = Math.abs(touch.clientX - touchStartX) + Math.abs(touch.clientY - touchStartY)
  touchStartX = null
  touchStartY = null
  if (totalMove < 10) {
    const target = document.elementFromPoint(touch.clientX, touch.clientY)
    const node = target && target.closest('.node, .subgraph')
    if (node) {
      const nodeId = node.getAttribute('data-id') || node.id
      if (nodeId) {
        showPopover(nodeId, node.getBoundingClientRect())
        return
      }
    }
    if (!target || !target.closest('.annotation-popover')) {
      hidePopover()
    }
  }
})

// --- Init ---

const state = loadFromHash()
if (state.error) {
  editor.value = ''
  displayNotes(null)
  currentAnnotations = new Map()
  showError({
    title: 'URL hash decode failed',
    message: state.error,
    source: null,
    originalSource: '',
  })
} else if (state.code) {
  editor.value = state.code
  if (state.theme && THEMES[state.theme]) {
    currentThemeName = state.theme
    themeSelect.value = currentThemeName
  }
} else {
  editor.value = DEFAULT_DIAGRAM
}

applyPageTheme(currentThemeName)
render()
