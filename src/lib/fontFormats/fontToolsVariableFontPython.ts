export const FONTTOOLS_VARIABLE_FONT_PYTHON = `
import gc
import traceback
from fontTools.designspaceLib import DesignSpaceDocument
from fontTools.designspaceLib.split import splitInterpolable
from fontTools.varLib import build
from fontTools.varLib.stat import buildVFStatTable


def kumiko_name_axis_values(font, designspace_path):
    # A feature file can hold its own.
    if getattr(font["STAT"].table, "AxisValueArray", None):
        return
    doc = DesignSpaceDocument.fromfile(designspace_path)
    labels = [label for axis in doc.axes for label in axis.axisLabels]
    if not labels:
        return
    # What a style is called when each of its names is left out.
    doc.elidedFallbackName = next(
        (label.name for label in labels if label.elidable), "Regular"
    )
    buildVFStatTable(font, doc, doc.getVariableFonts()[0].name)


def kumiko_drop_discrete_axes(designspace_path):
    doc = DesignSpaceDocument.fromfile(designspace_path)
    if not any(hasattr(axis, "values") for axis in doc.axes):
        return designspace_path
    # Each has one value here, so nothing else is split off.
    [(_, part)] = splitInterpolable(doc)
    if len(part.sources) != len(doc.sources):
        raise ValueError("A master is outside the range of its axes.")
    return part


def kumiko_build_variable_font(designspace_path, output_path):
    # Collecting this many objects overflows the stack. The worker ends anyway.
    gc.disable()
    try:
        font, _, _ = build(kumiko_drop_discrete_axes(designspace_path))
        kumiko_name_axis_values(font, designspace_path)
        font.save(output_path)

        return {
            "ok": True,
            "message": "fontTools built a variable font.",
            "tables": sorted(font.keys()),
        }
    except Exception as error:
        return {
            "ok": False,
            "message": str(error),
            "rawCompilerOutput": traceback.format_exc(),
        }
`
