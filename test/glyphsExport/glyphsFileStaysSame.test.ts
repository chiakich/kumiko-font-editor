import 'fake-indexeddb/auto'

import { expect, it } from 'vitest'
import type { FontData, GlyphLayerData, PathNode } from '@/domain'
import { translateComponentRef } from '@/domain/componentTransform'
import {
  importGlyphsFile,
  importGlyphsPackage,
} from '@/lib/fontFormats/adapters/glyphs'
import {
  createCanonicalGlyphsPackageData,
  serializeCanonicalGlyphsProjectToBlob,
} from '@/lib/fontFormats/canonicalGlyphsExport'
import { parseOpenStep } from '@/lib/fontFormats/openstepParser'
import { listUndrawnShapes } from '@/lib/glyph/undrawnShapes'
import { saveProjectDraft } from '@/lib/project/projectRepository'

const lines = (...text: string[]) => `${text.join('\n')}\n`

// Laid out as Glyphs writes it, with much that Kumiko does not know.
const GLYPH_3 = {
  corner: `{
glyphname = a;
kernLeft = o;
lastChange = "2024-05-01 10:00:00 +0000";
layers = (
{
anchors = (
{
name = top;
pos = (250,700);
}
);
background = {
hints = (
{
name = _corner.x;
origin = (0,1);
type = Corner;
}
);
shapes = (
{
closed = 1;
nodes = (
(1,1,l),
(9,1,l),
(9,9,l)
);
}
);
};
guides = (
{
angle = 45;
pos = (10,20);
}
);
hints = (
{
name = _corner.x;
options = 1;
origin = (1,2);
scale = (-1,1);
type = Corner;
},
{
name = _cap.y;
origin = (1,0);
target = (1,1);
type = Cap;
},
{
horizontal = 1;
place = (0,80);
type = Stem;
}
);
layerId = m1;
shapes = (
{
alignment = -1;
angle = 350;
piece = {
Height = 580.62384;
Width = 170;
};
pos = (12.5,-7);
ref = _part.x;
scale = (0.9,1.1);
slant = (8,0);
},
{
closed = 1;
nodes = (
(10,0.25,l),
(100,0,l),
(100,100,cs),
(80,120,o),
(20,120,o),
(10,100,cs,{
name = note;
})
);
}
);
width = 500;
}
);
unicode = 97;
}`,
  part: `{
export = 0;
glyphname = _part.x;
layers = (
{
layerId = m1;
partSelection = {
Width = 2;
Height = 2;
};
shapes = (
{
closed = 1;
nodes = (
(0,0,l),
(200,0,l),
(200,650,l),
(0,650,l)
);
}
);
width = 600;
},
{
associatedMasterId = m1;
layerId = "7044D680-E4A7-43C8-BB5B-FCD77C702C9B";
name = wh;
partSelection = {
Width = 1;
Height = 1;
};
shapes = (
{
closed = 1;
nodes = (
(0,0,l),
(100,0,l),
(100,260,l),
(0,260,l)
);
}
);
width = 600;
}
);
partsSettings = (
{
bottomValue = 100;
name = Width;
topValue = 200;
},
{
bottomValue = 260;
name = Height;
topValue = 650;
}
);
}`,
  plain: `{
glyphname = b;
layers = (
{
layerId = m1;
shapes = (
{
piece = {
Height = 650;
Width = 200;
};
ref = _part.x;
}
);
width = 500;
}
);
unicode = 98;
}`,
}

const FONT_3 = `.appVersion = "3260";
.formatVersion = 3;
customParameters = (
{
name = "Unknown Thing";
value = <62706c69 7374>;
}
);
date = "2024-05-01 10:00:00 +0000";
familyName = "Test Sans";
featurePrefixes = (
{
code = "table BASE {
	HorizAxis.BaseTagList icfb;
} BASE;
";
name = "Made \\"here\\"";
}
);
fontMaster = (
{
axesValues = (
400
);
iconName = Regular;
id = m1;
metricValues = (
{
over = 16;
pos = 800;
},
{
pos = -200;
}
);
name = Regular;
}
);`
const REST_3 = `metrics = (
{
type = ascender;
},
{
type = descender;
}
);
unitsPerEm = 1000;
userData = {
com.example.tool = (
1,
two
);
};
versionMajor = 1;
versionMinor = 0;`

const FILE_2 = lines(
  '{',
  '.appVersion = "1361";',
  'date = "2015-06-08 08:53:00 +0000";',
  'familyName = "Test Sans";',
  'fontMaster = (\n{\nascender = 800;\ncapHeight = 700;\ndescender = -200;\nid = m1;\nxHeight = 500;\n}\n);',
  'glyphs = (',
  `{
glyphname = a;
layers = (
{
components = (
{
name = b;
transform = "{1, 0, 0, 1, 12.5, 3}";
}
);
hints = (
{
name = _corner.x;
origin = "{0, 2}";
type = Corner;
}
);
layerId = m1;
paths = (
{
closed = 1;
nodes = (
"10 0 LINE",
"100 0 LINE",
"100 100 CURVE SMOOTH",
"80 120 OFFCURVE",
"20 120 OFFCURVE",
"10 100 CURVE"
);
}
);
width = 500;
}
);
unicode = 0061;
},
{
glyphname = b;
layers = (
{
layerId = m1;
width = 500;
}
);
note = "one\\012two";
unicode = 0062;
}`,
  ');',
  'unitsPerEm = 1000;',
  'versionMajor = 1;',
  'versionMinor = 0;',
  '}'
)

const { corner, part, plain } = GLYPH_3
const FILE_3 = lines(
  '{',
  FONT_3,
  'glyphs = (',
  [corner, plain, part].join(',\n'),
  ');',
  REST_3,
  '}'
)

const GLYPH_4 = `{
axes = (
{
default = 100;
name = Width;
},
);
glyphname = a;
group = "Some group";
layers = (
{
attr = {
coordinates = (
"-",
100,
);
};
hints = (
{
name = _corner.x;
origin = (1,2);
type = Corner;
},
);
layerId = m1;
shapes = (
{
attr = {
hidden = 1;
};
groupId = g1;
},
{
attr = {
group = g1;
strokePos = -1;
strokeWidth = "stem * 2";
};
closed = 0;
nodes = (
(0,0,l),
(9,1,ltR),
(9,9,lsX),
(5,5,h),
);
},
{
imagePath = a.png;
pos = (4,5);
},
{
attr = {
mask = 1;
};
closed = 1;
nodes = (
(1,1,l),
(9,1,l),
(9,9,l),
);
},
);
width = 500;
},
{
associatedMasterId = m1;
attr = {
coordinates = (
"-",
200,
);
};
layerId = wide;
width = 600;
},
);
unicode = 97;
}`
const FONT_4 = FONT_3.replace('.formatVersion = 3', '.formatVersion = 4')
  .replaceAll('\n}\n)', '\n},\n)')
  .replace('400\n)', '400,\n)')
const REST_4 = REST_3.replace('}\n)', '},\n)').replace('two\n', 'two,\n')
const FILE_4 = lines('{', FONT_4, `glyphs = (\n${GLYPH_4},\n);`, REST_4, '}')

type Edit = (fontData: FontData) => void

let count = 0
const save = async (
  project: Awaited<ReturnType<typeof importGlyphsFile>>,
  edit?: Edit
) => {
  const id = `p${(count += 1)}`
  const fontData = structuredClone(project.fontData)
  edit?.(fontData)
  await saveProjectDraft({
    id,
    title: id,
    lastModified: 1,
    ...project,
    fontData,
  })
  return id
}

const rewrite = async (text: string, edit?: Edit) => {
  const project = await importGlyphsFile(new File([text], 'T.glyphs'))
  const { blob } = await serializeCanonicalGlyphsProjectToBlob({
    projectId: await save(project, edit),
    formatVersion: text.includes('.formatVersion') ? 3 : 2,
  })
  return blob.text()
}

it.each([
  ['Glyphs 2', FILE_2],
  ['Glyphs 3', FILE_3],
  ['Glyphs 4', FILE_4],
])('writes a file of %s back to the letter', async (_, text) => {
  expect(await rewrite(text)).toBe(text)
})

it('writes only the edit where the rest stays', async () => {
  const saved = await rewrite(FILE_3, ({ glyphs }) => {
    glyphs.a.layers!.m1.paths[0].nodes[1].x = 111
  })
  expect(saved).toBe(FILE_3.replace('(100,0,l)', '(111,0,l)'))

  const carried = await rewrite(FILE_3, ({ glyphs }) => {
    for (const { layers } of Object.values(glyphs))
      for (const { componentRefs } of Object.values(layers ?? {}))
        for (const ref of componentRefs)
          if (ref.sourceData && ref.x === 12.5) translateComponentRef(ref, 10)
  })
  expect(carried).toBe(FILE_3.replace('pos = (12.5,-7)', 'pos = (23,-7)'))

  const moved = await rewrite(FILE_4, ({ glyphs }) => {
    glyphs.a.layers!.m1.metrics.width = 510
  })
  expect(moved).toBe(FILE_4.replace('width = 500', 'width = 510'))
})

const PACKAGE_4 = {
  'UIState.plist': '{\ndisplayStrings = (\nabc,\n);\n}\n',
  'features/@Upper.fea': 'A B',
  'features/_Made here.fea': 'table BASE {\n} BASE;\n',
  'features/calt.2.fea': "sub b' a by b;\n",
  'features/calt.fea': "sub a' b by b;\n",
  'fontinfo.plist': lines(
    '{',
    '.appVersion = "4001";',
    '.formatVersion = 4;',
    'classes = (\n{\nname = Upper;\n},\n);',
    'date = "2026-05-01 10:00:00 +0000";',
    'familyName = "Test Sans";',
    'featurePrefixes = (\n{\nname = "Made here";\n},\n);',
    'features = (\n{\ntag = calt;\n},\n{\ndisabled = 1;\ntag = calt;\n},\n);',
    'fontMaster = (\n{\nid = m1;\nname = Regular;\n},\n);',
    'unitsPerEm = 1000;',
    'versionMajor = 1;',
    'versionMinor = 0;',
    '}'
  ),
  'glyphs/a.glyph': `${GLYPH_4}\n`,
  'kerning.plist': '{\nkerningLTR = {\nm1 = {\na = {\na = -10;\n};\n};\n};\n}',
  'note.md': '# About\n\nThis font.\n',
  'order.plist': '(\na,\n)',
}

it('writes a package of Glyphs 4 back to the letter', async () => {
  const project = await importGlyphsPackage(
    Object.entries(PACKAGE_4).map(([path, text]) => {
      const file = new File([text], path.split('/').at(-1)!)
      return Object.defineProperty(file, 'webkitRelativePath', {
        value: `Test.glyphspackage/${path}`,
      })
    })
  )
  expect(project.fontData.kerningPairs).toHaveLength(1)
  const { files } = await createCanonicalGlyphsPackageData({
    projectId: await save(project),
  })
  expect(files).toEqual(PACKAGE_4)
})

const layerOf = ({ glyphs }: FontData) => glyphs.a.layers!.m1
const drop = (layer: GlyphLayerData, count: number) =>
  layer.paths[0].nodes.splice(0, count)
const added = (from: PathNode) =>
  ({ ...from, id: 'new', x: 55, sourceData: undefined }) as PathNode

// Where the corner and the cap of the first glyph are.
const listCorners = (text: string) => {
  const { glyphs } = parseOpenStep(text) as {
    glyphs: { layers: Record<string, never>[] }[]
  }
  const { hints, shapes } = glyphs[0].layers[0] as unknown as {
    hints?: { type: string; origin?: [number, number] }[]
    shapes: { nodes?: [number, number][] }[]
  }
  return (hints ?? []).flatMap(({ type, origin }) =>
    origin ? [[type, ...shapes[origin[0]].nodes![origin[1]].slice(0, 2)]] : []
  )
}

it('keeps corners on their nodes when others come and go', async () => {
  const where = async (edit: (layer: GlyphLayerData) => void) =>
    listCorners(await rewrite(FILE_3, (fontData) => edit(layerOf(fontData))))
  const corner = ['Corner', 100, 100]
  const cap = ['Cap', 10, 0.25]
  expect(await where(() => {})).toEqual([corner, cap])
  expect(
    await where(({ paths: [{ nodes }] }) => nodes.splice(1, 0, added(nodes[0])))
  ).toEqual([corner, cap])
  // Another node becomes the first one.
  expect(
    await where(({ paths: [{ nodes }] }) => nodes.push(nodes.shift()!))
  ).toEqual([corner, cap])
  expect(
    await where((layer) => {
      layer.paths.unshift({ id: 'new', closed: true, nodes: [] })
      layer.componentRefs = []
    })
  ).toEqual([corner, cap])
  // They go with their nodes.
  expect(await where((layer) => drop(layer, 1))).toEqual([corner])
  expect(await where((layer) => drop(layer, 3))).toEqual([])
  // An outline that was made anew has them where it still has the point.
  expect(
    await where((layer) => {
      layer.paths[0].nodes = layer.paths[0].nodes
        .slice(1)
        .map((node) => ({ ...node, id: `x${node.id}`, sourceData: undefined }))
    })
  ).toEqual([corner])
})

it('keeps them in a layer with two kinds of curves', async () => {
  const text = FILE_3.replace(
    '(20,120,o),\n(10,100,cs,',
    '(20,120,o),\n(10,100,cs),\n(0,60,o),\n(0,40,o),\n(5,20,q,'
  ).replace('origin = (1,2)', 'origin = (1,8)')
  const curved = text.replace('(5,20,q,', '(5,20,qs,')
  expect(await rewrite(curved)).toBe(curved)
})

it('does the same in a file of Glyphs 2', async () => {
  const saved = await rewrite(FILE_2, (fontData) => drop(layerOf(fontData), 1))
  expect(saved).toContain('origin = "{0, 1}";')
})

it('takes any edit, also one that rounding hides', async () => {
  const text = FILE_3.replace('width = 500', 'width = 660.73')
  expect(await rewrite(text)).toBe(text)
  const saved = await rewrite(text, (fontData) => {
    layerOf(fontData).metrics.width = 661
  })
  expect(saved).toBe(text.replace('660.73', '661'))
})

const GLYPHS_START = `{
.formatVersion = 3;
familyName = Test;
fontMaster = (
{
id = m1;
name = Regular;
}
);
glyphs = (
`
const BACKGROUND = `background = {
hints = (
{
name = _corner.x;
origin = (1,1);
type = Corner;
}
);
shapes = (
{
pos = (12.5,3);
ref = part;
},
{
closed = 1;
nodes = (
(0.5,0,l),
(80,0,l),
(80,70.25,l)
);
}
);
};
`
const withBackground = (layerText: string) =>
  `${GLYPHS_START}{
glyphname = a;
layers = (
{
${BACKGROUND}layerId = m1;
${layerText}
}
);
},
{
glyphname = part;
layers = (
{
layerId = m1;
width = 100;
}
);
}
);
unitsPerEm = 1000;
}
`

it('leaves the background as it is when its layer or a part changes', async () => {
  const text = withBackground('width = 500;')
  expect(await rewrite(text)).toBe(text)
  const wider = await rewrite(text, (fontData) => {
    layerOf(fontData).metrics.width = 510
  })
  expect(wider).toBe(text.replace('width = 500', 'width = 510'))
  const renamed = await rewrite(text, (fontData) => {
    layerOf(fontData).background!.componentRefs[0].glyphId = 'other'
  })
  expect(renamed).toBe(text.replace('ref = part', 'ref = other'))
})

// As they were stored before Kumiko kept the words of a file.
const forgetWords = (fontData: FontData) => {
  const forget = (value: unknown) => {
    if (!value || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value)) {
      const isNew = ['kept', 'hintNodes', 'shapeOrder', 'key'].includes(key)
      if (isNew) delete (value as Record<string, unknown>)[key]
      else forget(child)
    }
  }
  for (const { layers } of Object.values(fontData.glyphs)) {
    for (const layer of Object.values(layers ?? {})) {
      forget(layer)
      if (layer.type === 'master') continue
      Object.assign(layer, {
        type: 'backup',
        braceLocation: null,
        bracketAxisRules: null,
      })
    }
  }
}

it('loses no place on the axes of a project from before they were read', async () => {
  const place = 'attr = {\ncoordinates = (\n150\n);\n};\n'
  const rules = 'attr = {\naxisRules = (\n{\nmin = 160;\n}\n);\n};\n'
  const layer = (id: string, attr: string) =>
    `{\nassociatedMasterId = m1;\n${attr}layerId = ${id};\nname = ${id}x;\nwidth = 500;\n}`
  const text = `{
.formatVersion = 3;
axes = (
{
name = Weight;
tag = wght;
}
);
familyName = Test;
fontMaster = (
{
axesValues = (
100
);
id = m1;
name = Light;
},
{
axesValues = (
200
);
id = m2;
name = Bold;
}
);
glyphs = (
{
glyphname = a;
layers = (
{
layerId = m1;
width = 500;
},
${layer('s1', place)},
${layer('s2', rules)}
);
}
);
unitsPerEm = 1000;
}
`
  const saved = await rewrite(text, forgetWords)
  const { glyphs } = parseOpenStep(saved) as {
    glyphs: { layers: { attr?: unknown }[] }[]
  }
  expect(glyphs[0].layers.map(({ attr }) => attr)).toEqual([
    undefined,
    { coordinates: [150] },
    { axisRules: [{ min: 160 }] },
  ])
})

it('keeps the place of anchors beside one that was moved', async () => {
  const text = withBackground(
    'anchors = (\n{\nname = top;\npos = (250.5,700);\n},\n{\nname = bottom;\npos = (250.5,0);\n}\n);\nwidth = 500;'
  ).replace(`${BACKGROUND}layerId = m1;\nanchors`, 'anchors')
  const ordered = text.replace(
    ');\nwidth = 500',
    ');\nlayerId = m1;\nwidth = 500'
  )
  expect(await rewrite(ordered)).toBe(ordered)
  const saved = await rewrite(ordered, (fontData) => {
    layerOf(fontData).anchors[0].y = 710
  })
  expect(saved).toBe(ordered.replace('(250.5,700)', '(251,710)'))
})

it('puts its own code of a feature in place of a file left in the package', async () => {
  const project = await importGlyphsPackage(
    Object.entries({
      ...PACKAGE_4,
      'features/Calt.fea': 'old code',
      'features/liga.fea': 'left over',
    }).map(([path, text]) =>
      Object.defineProperty(new File([text], 'f'), 'webkitRelativePath', {
        value: `Test.glyphspackage/${path}`,
      })
    )
  )
  const { files } = await createCanonicalGlyphsPackageData({
    projectId: await save(project),
  })
  expect(files).toEqual({ ...PACKAGE_4, 'features/liga.fea': 'left over' })
})

it('tells what is not drawn, and nothing where all is', async () => {
  const kindsIn = async (text: string) => {
    const { glyphs } = (await importGlyphsFile(new File([text], 'T.glyphs')))
      .fontData
    return Object.fromEntries(
      Object.values(glyphs).map((glyph) => [
        glyph.id,
        listUndrawnShapes(glyph, glyphs),
      ])
    )
  }
  expect(await kindsIn(FILE_3)).toEqual({
    a: ['smart', 'corner', 'cap'],
    // In the form in which the part itself is drawn.
    b: [],
    '_part.x': [],
  })
  expect(await kindsIn(FILE_2)).toEqual({ a: ['corner'], b: [] })
  expect(await kindsIn(FILE_4)).toEqual({
    a: ['corner', 'stroke', 'mask', 'hidden', 'picture', 'curve'],
  })
  // Not a corner whose node was deleted.
  const { glyphs } = (await importGlyphsFile(new File([FILE_3], 'T.glyphs')))
    .fontData
  const layer = layerOf({ glyphs } as FontData)
  const redrawn: PathNode[] = [300, 400].map((x) => ({
    id: `${x}`,
    x,
    y: 5,
    kind: 'oncurve',
  }))
  for (const nodes of [[], redrawn]) {
    const paths = [{ id: 'new', closed: true, nodes }]
    const edited = { ...layer, paths, componentRefs: [] }
    expect(
      listUndrawnShapes({ ...glyphs.a, layers: { m1: edited } }, glyphs)
    ).toEqual([])
  }
})
