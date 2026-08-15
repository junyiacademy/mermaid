import { renderMermaidSVG, renderMermaidASCII, THEMES } from 'beautiful-mermaid'
import {
  createGitHubMarkdown,
  parseDiagramSource,
  updateDiagramAnnotation,
} from './diagram-source.js'
import { parseShareHash, serializeShareHash } from './share-state.js'
import { removeExternalFontImports } from './svg-output.js'

const editor = document.getElementById('editor')
const preview = document.getElementById('preview')
const errorEl = document.getElementById('error')
const themeSelect = document.getElementById('theme-select')
const shareBtn = document.getElementById('share-btn')
const copyGithubBtn = document.getElementById('copy-github-btn')
const renderModeBtn = document.getElementById('render-mode-btn')
const downloadSvgBtn = document.getElementById('download-svg-btn')
const copyAsciiBtn = document.getElementById('copy-ascii-btn')
const statusToast = document.getElementById('status-toast')
const themeColorMeta = document.getElementById('theme-color')
const notesPanel = document.getElementById('notes-panel')
const notesContent = document.getElementById('notes-content')
const annotationPopover = document.getElementById('annotation-popover')
const annotationInput = document.getElementById('annotation-input')
const annotationSaveBtn = document.getElementById('annotation-save')
const annotationDeleteBtn = document.getElementById('annotation-delete')
const annotationCancelBtn = document.getElementById('annotation-cancel')
const annotationTooltip = document.getElementById('annotation-tooltip')
const annotationHeader = annotationPopover.querySelector('.annotation-popover-header')
const zoomOutBtn = document.getElementById('zoom-out-btn')
const fitBtn = document.getElementById('fit-btn')
const zoomInBtn = document.getElementById('zoom-in-btn')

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
  root.colorScheme = isLight ? 'light' : 'dark'
  if (isLight) {
    root.setProperty('--bg', '#ffffff')
    root.setProperty('--fg', '#27272a')
    root.setProperty('--surface', '#f4f4f5')
    root.setProperty('--border', '#d4d4d8')
    root.setProperty('--accent', '#0969da')
    themeColorMeta.content = '#ffffff'
  } else {
    root.setProperty('--bg', '#1a1b26')
    root.setProperty('--fg', '#a9b1d6')
    root.setProperty('--surface', '#24283b')
    root.setProperty('--border', '#3d59a1')
    root.setProperty('--accent', '#7aa2f7')
    themeColorMeta.content = '#1a1b26'
  }
}

const DEFAULT_DIAGRAM = `graph TD
    A[Start] --> B{Decision}
    B -->|Yes| C[Process]
    B -->|No| D[End]
    C --> D`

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

// --- Shared URL state ---

const SHARE_STATE_DEFAULTS = {
  defaultCode: DEFAULT_DIAGRAM,
  defaultTheme: DEFAULT_THEME,
  supportedThemes: new Set(themeNames),
}

function readShareState() {
  return parseShareHash(window.location.hash, SHARE_STATE_DEFAULTS)
}

function updateShareUrl(code, themeName) {
  const hash = serializeShareHash(code, themeName, DEFAULT_THEME)
  window.history.replaceState(null, '', `#${hash}`)
}

function findDiagramNode(nodeId) {
  return Array.from(preview.querySelectorAll('.node, .subgraph'))
    .find(node => (node.getAttribute('data-id') || node.id) === nodeId)
}

function applyAnnotationBadges(annotations) {
  const svg = preview.querySelector('svg')
  if (!svg) return
  const nodes = svg.querySelectorAll('.node, .subgraph')
  nodes.forEach(node => {
    const nodeId = node.getAttribute('data-id') || node.id
    if (!nodeId) return
    const label = node.textContent.replace(/\s+/g, ' ').trim() || nodeId
    const annotation = annotations.get(nodeId)
    node.classList.add('diagram-node-interactive')
    node.setAttribute('tabindex', '0')
    node.setAttribute('role', 'button')
    node.setAttribute('aria-haspopup', 'dialog')
    node.setAttribute(
      'aria-label',
      annotation
        ? `${label}. Annotation: ${annotation}. Press Enter to edit.`
        : `${label}. Press Enter to add an annotation.`,
    )
    // Remove existing badges
    node.querySelectorAll('.annotation-badge').forEach(b => b.remove())
    node.removeAttribute('data-annotation')
    if (annotation) {
      node.setAttribute('data-annotation', annotation)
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

function hidePopover({ restoreFocus = false } = {}) {
  const nodeId = activePopoverNodeId
  annotationPopover.hidden = true
  activePopoverNodeId = null
  if (restoreFocus && nodeId) {
    setTimeout(() => findDiagramNode(nodeId)?.focus(), 0)
  }
}

function saveAnnotation(nodeId, text) {
  editor.value = updateDiagramAnnotation(editor.value, nodeId, text)
  updateShareUrl(editor.value, currentThemeName)
  render()
  hidePopover({ restoreFocus: true })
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
    notesContent.replaceChildren()
    return
  }
  const wasHidden = notesPanel.hidden
  notesPanel.hidden = false
  if (wasHidden) setNotesCollapsed(false)
  // Safe: renderMarkdown escapes all HTML first via escapeHtml(),
  // then only adds whitelisted tags (h2, p, ul, li, table, strong, code, pre).
  notesContent.innerHTML = renderMarkdown(notes)
}

// --- Rendering ---
// Note: renderMermaidSVG returns structured SVG from parsed Mermaid AST,
// not raw user input. The library handles sanitization internally.

function renderSvg(diagramCode) {
  const theme = THEMES[currentThemeName]
  return removeExternalFontImports(
    renderMermaidSVG(diagramCode, { ...theme, transparent: true }),
  )
}

function createRenderedContent(diagramCode) {
  if (renderMode === 'ascii') {
    const pre = document.createElement('pre')
    pre.className = 'ascii-output'
    pre.textContent = renderMermaidASCII(diagramCode, { colorMode: 'none' })
    return pre
  }

  const template = document.createElement('template')
  template.innerHTML = renderSvg(diagramCode)
  const svg = template.content.querySelector('svg')
  if (!svg) throw new Error('The renderer did not return an SVG diagram.')
  return svg
}

function clearRenderError() {
  errorEl.textContent = ''
  errorEl.hidden = true
  previewPane.classList.remove('render-failed')
}

function showRenderError(error, context = '') {
  const detail = error instanceof Error ? error.message : String(error)
  const hasStalePreview = Boolean(preview.firstElementChild)
  const staleMessage = hasStalePreview
    ? 'Showing the last valid preview.'
    : ''
  errorEl.textContent = [context, detail, staleMessage].filter(Boolean).join('\n\n')
  errorEl.hidden = false
  previewPane.classList.toggle('render-failed', hasStalePreview)
  if (hasStalePreview) {
    hidePopover()
    preview.querySelectorAll('.diagram-node-interactive').forEach(node => {
      node.setAttribute('tabindex', '-1')
      node.setAttribute('aria-disabled', 'true')
    })
  }
}

function render({ fit = false } = {}) {
  const code = editor.value.trim()
  if (!code) {
    preview.replaceChildren()
    currentAnnotations = new Map()
    displayNotes(null)
    clearRenderError()
    return true
  }

  let source
  let content
  try {
    source = parseDiagramSource(code)
    if (!source.diagramCode) throw new Error('Enter Mermaid diagram code to render.')
    content = createRenderedContent(source.diagramCode)
  } catch (err) {
    const context = renderMode === 'ascii'
      ? 'ASCII rendering failed — diagram may be too complex. Try SVG mode.'
      : 'Mermaid rendering failed.'
    showRenderError(err, context)
    return false
  }

  const hadPreview = Boolean(preview.firstElementChild)
  preview.replaceChildren(content)
  currentAnnotations = source.annotations
  displayNotes(source.notes)
  clearRenderError()
  if (renderMode === 'svg') applyAnnotationBadges(source.annotations)
  if (fit || !hadPreview) fitDiagram()
  return true
}

// --- Event handlers ---

let debounceTimer
editor.addEventListener('input', () => {
  clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    render()
    updateShareUrl(editor.value, currentThemeName)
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
  setTimeout(() => render({ fit: true }), 0)
})

downloadSvgBtn.addEventListener('click', () => {
  const svg = preview.querySelector('svg')
  if (!svg) return
  const blob = new Blob([svg.outerHTML], { type: 'image/svg+xml' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'diagram.svg'
  a.hidden = true
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
})

copyAsciiBtn.addEventListener('click', () => {
  const pre = preview.querySelector('.ascii-output')
  if (!pre) return
  copyText(pre.textContent, 'ASCII copied')
})

themeSelect.addEventListener('change', () => {
  currentThemeName = themeSelect.value
  applyPageTheme(currentThemeName)
  render()
  updateShareUrl(editor.value, currentThemeName)
})

function validateShareSource() {
  const { diagramCode } = parseDiagramSource(editor.value.trim())
  if (!diagramCode) throw new Error('Enter Mermaid diagram code before copying a link.')
  renderSvg(diagramCode)
}

shareBtn.addEventListener('click', () => {
  try {
    validateShareSource()
  } catch (err) {
    showRenderError(err, 'Share link not copied.')
    showStatus('Share link not copied. Fix the diagram first.', true)
    return
  }
  updateShareUrl(editor.value, currentThemeName)
  copyText(window.location.href, 'Share link copied')
})

copyGithubBtn.addEventListener('click', () => {
  copyText(createGitHubMarkdown(editor.value), 'GitHub Markdown copied')
})

let statusTimer

function copyText(text, successMessage) {
  navigator.clipboard.writeText(text)
    .then(() => showStatus(successMessage))
    .catch(() => showStatus('Copy failed. Check browser permissions.', true))
}

function showStatus(message, isError = false) {
  clearTimeout(statusTimer)
  statusToast.textContent = message
  statusToast.classList.toggle('error-status', isError)
  statusToast.hidden = false
  statusTimer = setTimeout(() => {
    statusToast.hidden = true
  }, 2400)
}

function applyShareState(state) {
  currentThemeName = state.theme
  themeSelect.value = currentThemeName
  applyPageTheme(currentThemeName)

  if (state.error) {
    editor.value = ''
    preview.replaceChildren()
    displayNotes(null)
    currentAnnotations = new Map()
    showRenderError(state.error, 'Shared URL could not be opened.')
    return
  }

  editor.value = state.code
  render({ fit: true })
}

// Handle browser back/forward
window.addEventListener('hashchange', () => {
  applyShareState(readShareState())
})

// --- Panel Toggle / Resize ---

const editorPanel = document.getElementById('editor-panel')
const editorMobileToggle = document.getElementById('editor-mobile-toggle')
const editorEdge = document.getElementById('editor-edge')

let editorCollapsed = false

function setEditorCollapsed(collapsed) {
  editorCollapsed = collapsed
  editorPanel.classList.toggle('collapsed', collapsed)
  editorEdge.setAttribute('aria-expanded', String(!collapsed))
  editorEdge.setAttribute('aria-label', collapsed ? 'Expand code editor' : 'Collapse code editor')
  editorMobileToggle.setAttribute('aria-expanded', String(!collapsed))
}

const notesMobileToggle = document.getElementById('notes-mobile-toggle')
const notesEdge = document.getElementById('notes-edge')

function setNotesCollapsed(collapsed) {
  notesPanel.style.maxHeight = ''
  notesPanel.style.height = ''
  notesPanel.classList.toggle('collapsed', collapsed)
  notesEdge.setAttribute('aria-expanded', String(!collapsed))
  notesEdge.setAttribute('aria-label', collapsed ? 'Expand notes' : 'Collapse notes')
  notesMobileToggle.setAttribute('aria-expanded', String(!collapsed))
}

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
  edge.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    onToggle()
  })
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
    setNotesCollapsed(!notesPanel.classList.contains('collapsed'))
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
    setNotesCollapsed(!notesPanel.classList.contains('collapsed'))
  },
})

// --- Infinite canvas: drag to pan ---

const previewPane = document.getElementById('preview-pane')
let panX = 0, panY = 0, zoom = 1
let activePointerId = null
let pointerStartX, pointerStartY, panStartX, panStartY, pointerMoved

const MIN_ZOOM = 0.1
const MAX_ZOOM = 5
const ZOOM_SENSITIVITY = 0.002
const ZOOM_STEP = 1.25

function clampZoom(value) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value))
}

function applyTransform() {
  preview.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`
  zoomOutBtn.disabled = zoom <= MIN_ZOOM
  zoomInBtn.disabled = zoom >= MAX_ZOOM
}

function zoomAt(nextZoom, anchorX, anchorY) {
  const previousZoom = zoom
  zoom = clampZoom(nextZoom)
  if (zoom === previousZoom) return
  const ratio = zoom / previousZoom
  panX = anchorX - ratio * (anchorX - panX)
  panY = anchorY - ratio * (anchorY - panY)
  applyTransform()
}

function zoomFromCenter(nextZoom) {
  const rect = previewPane.getBoundingClientRect()
  zoomAt(nextZoom, rect.width / 2, rect.height / 2)
}

function fitDiagram() {
  const content = preview.firstElementChild
  if (!content) return
  panX = 0
  panY = 0
  zoom = 1
  applyTransform()
  const paneRect = previewPane.getBoundingClientRect()
  const contentRect = content.getBoundingClientRect()
  if (!contentRect.width || !contentRect.height) return
  const padding = 48
  const availableWidth = Math.max(1, paneRect.width - padding * 2)
  const availableHeight = Math.max(1, paneRect.height - padding * 2)
  zoom = clampZoom(Math.min(
    1,
    availableWidth / contentRect.width,
    availableHeight / contentRect.height,
  ))
  panX = (paneRect.width - contentRect.width * zoom) / 2
  panY = (paneRect.height - contentRect.height * zoom) / 2
  applyTransform()
}

previewPane.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary || activePointerId !== null) return
  if (e.pointerType === 'mouse' && e.button !== 0) return
  if (e.target.closest('a, button, select, textarea, input, .annotation-popover')) return
  activePointerId = e.pointerId
  pointerStartX = e.clientX
  pointerStartY = e.clientY
  panStartX = panX
  panStartY = panY
  pointerMoved = false
  previewPane.setPointerCapture(e.pointerId)
  previewPane.style.cursor = 'grabbing'
  e.preventDefault()
})

previewPane.addEventListener('pointermove', (e) => {
  if (e.pointerId !== activePointerId) return
  const deltaX = e.clientX - pointerStartX
  const deltaY = e.clientY - pointerStartY
  if (!pointerMoved && Math.abs(deltaX) + Math.abs(deltaY) >= 5) {
    pointerMoved = true
    hidePopover()
  }
  if (!pointerMoved) return
  panX = panStartX + deltaX
  panY = panStartY + deltaY
  applyTransform()
  annotationTooltip.hidden = true
  e.preventDefault()
})

function finishPointer(e, cancelled = false) {
  if (e.pointerId !== activePointerId) return
  const moved = pointerMoved
  activePointerId = null
  if (previewPane.hasPointerCapture(e.pointerId)) {
    previewPane.releasePointerCapture(e.pointerId)
  }
  previewPane.style.cursor = ''

  if (cancelled || moved) {
    hidePopover()
    return
  }
  if (previewPane.classList.contains('render-failed')) return

  const hitTarget = document.elementFromPoint(e.clientX, e.clientY)
  const node = hitTarget?.closest('.node, .subgraph')
  if (node && preview.contains(node)) {
    const nodeId = node.getAttribute('data-id') || node.id
    if (nodeId) {
      showPopover(nodeId, node.getBoundingClientRect())
      return
    }
  }
  if (!hitTarget?.closest('.annotation-popover, .canvas-controls')) {
    hidePopover()
  }
}

previewPane.addEventListener('pointerup', finishPointer)
previewPane.addEventListener('pointercancel', e => finishPointer(e, true))

// --- Scroll wheel zoom (anchored to cursor) ---

previewPane.addEventListener('wheel', (e) => {
  if (e.target.closest('.canvas-controls')) return
  e.preventDefault()
  const rect = previewPane.getBoundingClientRect()
  const cursorX = e.clientX - rect.left
  const cursorY = e.clientY - rect.top
  zoomAt(zoom * (1 - e.deltaY * ZOOM_SENSITIVITY), cursorX, cursorY)
}, { passive: false })

zoomOutBtn.addEventListener('click', () => zoomFromCenter(zoom / ZOOM_STEP))
fitBtn.addEventListener('click', fitDiagram)
zoomInBtn.addEventListener('click', () => zoomFromCenter(zoom * ZOOM_STEP))

preview.addEventListener('keydown', (e) => {
  if (previewPane.classList.contains('render-failed')) return
  if (e.key !== 'Enter' && e.key !== ' ') return
  const node = e.target.closest('.node, .subgraph')
  if (!node) return
  const nodeId = node.getAttribute('data-id') || node.id
  if (!nodeId) return
  e.preventDefault()
  showPopover(nodeId, node.getBoundingClientRect())
})

// --- Annotation popover actions ---

annotationSaveBtn.addEventListener('click', () => {
  if (activePopoverNodeId) saveAnnotation(activePopoverNodeId, annotationInput.value)
})

annotationDeleteBtn.addEventListener('click', () => {
  if (activePopoverNodeId) saveAnnotation(activePopoverNodeId, '')
})

annotationCancelBtn.addEventListener('click', () => {
  hidePopover({ restoreFocus: true })
})

annotationInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault()
    if (activePopoverNodeId) saveAnnotation(activePopoverNodeId, annotationInput.value)
  }
  if (e.key === 'Escape') {
    hidePopover({ restoreFocus: true })
  }
  e.stopPropagation()
})

// Prevent popover interactions from bubbling to pan handler
annotationPopover.addEventListener('pointerdown', (e) => e.stopPropagation())

// Escape to dismiss popover
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !annotationPopover.hidden) {
    hidePopover({ restoreFocus: true })
  }
})

// --- Annotation tooltip on hover ---

previewPane.addEventListener('pointermove', (e) => {
  if (activePointerId !== null || e.pointerType !== 'mouse') {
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

previewPane.addEventListener('pointerleave', () => {
  annotationTooltip.hidden = true
})

// --- Init ---

applyShareState(readShareState())
