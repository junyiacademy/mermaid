const GOOGLE_FONT_IMPORT = /^[ \t]*@import\s+url\((['"])https:\/\/fonts\.googleapis\.com\/[^'"]+\1\);[ \t]*\r?\n?/gm

export function removeExternalFontImports(svg) {
  return svg.replace(GOOGLE_FONT_IMPORT, '')
}
