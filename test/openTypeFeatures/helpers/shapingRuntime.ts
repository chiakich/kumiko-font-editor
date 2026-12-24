import { loadPyodide } from 'pyodide'
import opentype from 'opentype.js'
import { expect } from 'vitest'
import { FONTTOOLS_COMPILER_PYTHON } from '@/lib/openTypeFeatures/fontToolsCompilerPython'
import { shapeTextWithHarfBuzz } from '@/lib/openTypeFeatures/shapeTextWithHarfBuzz'

export interface ShapingOptions {
  language?: string
  direction?: 'ltr' | 'ttb'
  features?: string[]
}

// Compiles features with fontTools into a font of the given glyphs.
export const loadShapingRuntime = async (
  names: string[],
  codePoints: Record<string, number>
) => {
  const pyodide = await loadPyodide()
  await pyodide.loadPackage('fonttools')
  pyodide.runPython(FONTTOOLS_COMPILER_PYTHON)
  const font = new opentype.Font({
    familyName: 'KumikoShapingTest',
    styleName: 'Regular',
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    glyphs: ['.notdef', ...names].map((name) => {
      const path = new opentype.Path()
      path.moveTo(0, 0)
      path.lineTo(500, 0)
      path.lineTo(500, 700)
      path.close()
      return new opentype.Glyph({
        name,
        unicode: codePoints[name],
        advanceWidth: 600,
        path,
      })
    }),
  })
  pyodide.FS.writeFile('/tmp/in.otf', new Uint8Array(font.toArrayBuffer()))

  return async (fea: string, text: string, options: ShapingOptions = {}) => {
    pyodide.FS.writeFile('/tmp/feat.fea', fea)
    const proxy = pyodide.runPython(
      `kumiko_compile_fea('/tmp/in.otf', '/tmp/feat.fea', '/tmp/out.otf', None, None)`
    ) as {
      toJs: (o: { dict_converter: typeof Object.fromEntries }) => unknown
    }
    const compiled = proxy.toJs({ dict_converter: Object.fromEntries }) as {
      ok: boolean
      message: string
    }
    expect(compiled.ok, compiled.message).toBe(true)
    const bytes = pyodide.FS.readFile('/tmp/out.otf') as Uint8Array
    const result = await shapeTextWithHarfBuzz(
      bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      ) as ArrayBuffer,
      text,
      { script: 'Latn', ...options }
    )
    expect(result.ok).toBe(true)
    return (result.ok ? result.glyphs : []).map((glyph) => ({
      ...glyph,
      name: names[glyph.glyphId - 1],
    }))
  }
}
