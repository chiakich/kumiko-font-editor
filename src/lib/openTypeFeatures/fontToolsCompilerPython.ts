import { GLYPH_NAMES_TABLE } from '@/lib/openTypeFeatures/glyphNamesTable'

export const FONTTOOLS_COMPILER_PYTHON = `
import traceback
from fontTools.ttLib import TTFont
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString


def kumiko_compile_fea(input_path, fea_path, output_path, affected_tables=None, keep_outlines=False, *unused_args):
    try:
        font = TTFont(input_path, recalcBBoxes=not keep_outlines)
        for table_tag in affected_tables or []:
            if table_tag in font:
                del font[table_tag]

        names_table = "${GLYPH_NAMES_TABLE}"
        if names_table in font:
            names = font.getTableData(names_table).decode("utf-8")
            font.setGlyphOrder(names.split("\\n"))
            font.recalcBBoxes = False
            keep_outlines = True

        with open(fea_path, "r", encoding="utf-8") as feature_file:
            feature_text = feature_file.read()

        addOpenTypeFeaturesFromString(font, feature_text)
        # Reading the glyph order loads every outline, and a loaded table is
        # encoded again on save. Unloaded, it is copied as it was.
        if keep_outlines:
            font.tables.pop("CFF ", None)
        font.save(output_path)

        return {
            "ok": True,
            "message": "fontTools compiled OpenType features.",
            "rawCompilerOutput": "fontTools compiled OpenType features.",
        }
    except Exception as error:
        raw_output = traceback.format_exc()
        return {
            "ok": False,
            "message": str(error),
            "rawCompilerOutput": raw_output,
        }
`
