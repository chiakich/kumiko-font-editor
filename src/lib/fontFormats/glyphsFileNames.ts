// Most disks take two names that differ in case for one file.
export const toDiskName = (fileName: string) =>
  fileName.normalize().toLowerCase()

// `A` and `a` would be one file, so Glyphs writes `A_` for `A`.
const stemOf = (glyphName: string) =>
  glyphName
    .replace(/[A-Z]/g, '$&_')
    .replace(/^\./, '_')
    .replace(/[\\/:*?"<>|\s]+/g, '_') || 'untitled'

export const makeGlyphFileNamer = (known: Record<string, string> = {}) => {
  const used = new Set(Object.values(known).map(toDiskName))
  return (glyphName: string) => {
    if (Object.hasOwn(known, glyphName)) return known[glyphName]
    const stem = stemOf(glyphName)
    let fileName = `${stem}.glyph`
    for (let index = 2; used.has(toDiskName(fileName)); index += 1) {
      fileName = `${stem}_${index}.glyph`
    }
    used.add(toDiskName(fileName))
    return fileName
  }
}

// `fileNames` by the name of the glyph.
export const listOwnFileNames = (fileNames: Map<string, string>) => {
  const used = new Set<string>()
  const own = [...fileNames].filter(([glyphName, fileName]) => {
    const isFree = !used.has(toDiskName(fileName))
    used.add(toDiskName(fileName))
    return isFree && fileName !== `${stemOf(glyphName)}.glyph`
  })
  return own.length > 0 ? Object.fromEntries(own) : undefined
}
