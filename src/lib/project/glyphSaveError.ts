// The rest of the draft was stored; only these glyphs were not.
export class GlyphSaveError extends Error {
  readonly glyphIds: string[]

  constructor(glyphIds: string[], reason: string) {
    super(reason)
    this.name = 'GlyphSaveError'
    this.glyphIds = glyphIds
  }
}
