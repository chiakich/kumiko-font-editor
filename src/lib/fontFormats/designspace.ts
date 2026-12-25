import {
  childrenNamed,
  findDescendant,
  parseXmlTree,
  type XmlNode,
} from '@/lib/fontFormats/xmlTree'
import {
  parsePlistElement,
  serializePlistValue,
} from '@/lib/fontFormats/ufoPlist'
import type { FontAxes, FontExportInstance } from '@/domain'
import { locationsMatch } from '@/font/designspaceLocation'

const escapeXmlAttr = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

// Minimal .designspace (designspaceLib) parser: axes + sources. Instances and
// avar2 cross-axis rules are out of scope for the first multi-master import.
// Source/axis locations are keyed by axis NAME (the designspace dimension key);
// FontAxis carries both name and tag so the same key flows through interpolation.

export interface DesignspaceAxis {
  name: string
  tag: string
  minimum: number
  default: number
  maximum: number
  values?: number[]
  // avar 1 piecewise map, as [userValue, designValue] pairs.
  map?: Array<[number, number]>
}

export interface DesignspaceSource {
  filename: string
  name: string
  layer?: string
  styleName?: string
  location: Record<string, number>
}

export interface DesignspaceInstance {
  name?: string
  familyName?: string
  styleName?: string
  fileName?: string
  postScriptFontName?: string
  styleMapFamilyName?: string
  styleMapStyleName?: string
  location: Record<string, number>
}

export interface Designspace {
  axes: DesignspaceAxis[]
  sources: DesignspaceSource[]
  instances?: DesignspaceInstance[]
  rules?: DesignspaceRule[]
  // Older projects were read without it.
  lib?: Record<string, unknown>
}

export interface DesignspaceRule {
  name: string
  conditions: Record<string, { minimum?: number; maximum?: number }>
  substitutions: Array<{ name: string; with: string }>
}

const toNumber = (value: string | null | undefined, fallback = 0): number => {
  if (value == null) {
    return fallback
  }
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

const childText = (node: XmlNode, tag: string): string | undefined =>
  findDescendant(node, tag)?.text.trim() || undefined

const attrOrChildText = (node: XmlNode, name: string) =>
  node.attrs[name] ?? childText(node, name)

const descendantsNamed = (node: XmlNode, tag: string): XmlNode[] =>
  node.children.flatMap((child) => [
    ...(child.tag === tag ? [child] : []),
    ...descendantsNamed(child, tag),
  ])

const parseLocation = (node: XmlNode): Record<string, number> => {
  const location: Record<string, number> = {}
  for (const dimension of childrenNamed(node, 'location').flatMap((item) =>
    childrenNamed(item, 'dimension')
  )) {
    const { name, xvalue, uservalue, value } = dimension.attrs
    if (!name) {
      continue
    }
    location[name] = toNumber(xvalue ?? uservalue ?? value)
  }
  return location
}

const uniqueNumbers = (values: number[]) =>
  [...new Set(values.filter(Number.isFinite))].sort(
    (left, right) => left - right
  )

const parseAxisValues = (axis: XmlNode): number[] =>
  uniqueNumbers([
    // As designspaceLib writes them.
    ...(axis.attrs.values ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((value) => toNumber(value, Number.NaN)),
    ...[
      ...childrenNamed(axis, 'values').flatMap((item) =>
        childrenNamed(item, 'value')
      ),
      ...childrenNamed(axis, 'value'),
    ].map((node) =>
      toNumber(
        node.attrs.value ??
          node.attrs.uservalue ??
          node.attrs.xvalue ??
          node.text,
        Number.NaN
      )
    ),
  ])

export const parseDesignspace = (
  text: string,
  context = 'designspace'
): Designspace => {
  let root: XmlNode
  try {
    root = parseXmlTree(text, context)
  } catch {
    throw new Error(`Invalid designspace: ${context}`)
  }
  const listed = (group: string, tag: string) =>
    childrenNamed(root, group).flatMap((node) => childrenNamed(node, tag))

  const axes: DesignspaceAxis[] = listed('axes', 'axis').map((axis) => {
    const map = childrenNamed(axis, 'map').map(
      (entry) =>
        [toNumber(entry.attrs.input), toNumber(entry.attrs.output)] as [
          number,
          number,
        ]
    )
    const values = parseAxisValues(axis)
    return {
      name: axis.attrs.name ?? '',
      tag: axis.attrs.tag ?? '',
      minimum: toNumber(
        axis.attrs.minimum,
        values.length ? Math.min(...values) : 0
      ),
      default: toNumber(axis.attrs.default),
      maximum: toNumber(
        axis.attrs.maximum,
        values.length ? Math.max(...values) : 0
      ),
      ...(values.length ? { values } : {}),
      ...(map.length ? { map } : {}),
    }
  })

  const sources: DesignspaceSource[] = listed('sources', 'source').map(
    (source) => {
      const { filename = '', layer, name, stylename } = source.attrs
      return {
        filename,
        name: name ?? stylename ?? filename,
        ...(layer ? { layer } : {}),
        styleName: stylename,
        location: parseLocation(source),
      }
    }
  )

  const instances: DesignspaceInstance[] = listed('instances', 'instance').map(
    (instance) => ({
      name: instance.attrs.name,
      familyName: attrOrChildText(instance, 'familyname'),
      styleName: attrOrChildText(instance, 'stylename'),
      fileName: instance.attrs.filename,
      postScriptFontName: attrOrChildText(instance, 'postscriptfontname'),
      styleMapFamilyName: attrOrChildText(instance, 'stylemapfamilyname'),
      styleMapStyleName: attrOrChildText(instance, 'stylemapstylename'),
      location: parseLocation(instance),
    })
  )

  const rules: DesignspaceRule[] = listed('rules', 'rule').map((rule) => {
    const conditions: DesignspaceRule['conditions'] = {}
    for (const { attrs } of descendantsNamed(rule, 'condition')) {
      if (!attrs.name) {
        continue
      }
      conditions[attrs.name] = {
        ...(attrs.minimum !== undefined
          ? { minimum: toNumber(attrs.minimum) }
          : {}),
        ...(attrs.maximum !== undefined
          ? { maximum: toNumber(attrs.maximum) }
          : {}),
      }
    }
    return {
      name: rule.attrs.name ?? '',
      conditions,
      substitutions: descendantsNamed(rule, 'sub').map(({ attrs }) => ({
        name: attrs.name ?? '',
        with: attrs.with ?? '',
      })),
    }
  })

  const [libDict] = listed('lib', 'dict')
  const lib = libDict && (parsePlistElement(libDict) as Record<string, unknown>)

  return {
    axes,
    sources,
    ...(instances.length > 0 ? { instances } : {}),
    ...(rules.length > 0 ? { rules } : {}),
    ...(lib && Object.keys(lib).length > 0 ? { lib } : {}),
  }
}

export const designspaceToFontAxes = (designspace: Designspace): FontAxes => ({
  axes: designspace.axes.map((axis) => ({
    name: axis.name,
    label: axis.name,
    tag: axis.tag,
    minValue: axis.minimum,
    defaultValue: axis.default,
    maxValue: axis.maximum,
    ...(axis.values ? { values: axis.values } : {}),
    ...(axis.map ? { mapping: axis.map } : {}),
  })),
  mappings: [],
})

const instanceId = (instance: DesignspaceInstance, index: number) => {
  const label =
    instance.name ??
    [instance.familyName, instance.styleName].filter(Boolean).join(' ') ??
    ''
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug ? `instance-${slug}` : `instance-${index + 1}`
}

export const designspaceToExportInstances = (
  designspace: Designspace
): FontExportInstance[] =>
  (designspace.instances ?? []).map((instance, index) => {
    const styleName =
      instance.styleName || instance.name || `Instance ${index + 1}`
    const name =
      instance.name ??
      [instance.familyName, styleName].filter(Boolean).join(' ') ??
      styleName
    return {
      id: instanceId(instance, index),
      name,
      styleName,
      location: instance.location,
      export: true,
      ...(instance.fileName ? { fileName: instance.fileName } : {}),
      ...(instance.familyName ? { familyName: instance.familyName } : {}),
      ...(instance.postScriptFontName ||
      instance.styleMapFamilyName ||
      instance.styleMapStyleName
        ? {
            customData: {
              ...(instance.postScriptFontName
                ? { postScriptFontName: instance.postScriptFontName }
                : {}),
              ...(instance.styleMapFamilyName
                ? { styleMapFamilyName: instance.styleMapFamilyName }
                : {}),
              ...(instance.styleMapStyleName
                ? { styleMapStyleName: instance.styleMapStyleName }
                : {}),
            },
          }
        : {}),
    }
  })

// The design-space point where every axis is at its default — the default source
// sits here.
export const isAtDesignspaceDefault = (
  designspace: Designspace,
  location: Record<string, number>
) => locationsMatch(location, {}, designspaceToFontAxes(designspace).axes)

export interface DesignspaceSourceOut {
  filename: string
  name: string
  location: Record<string, number>
  layer?: string
  familyName?: string
  styleName?: string
}

export interface DesignspaceAxisLabelOut {
  name: string
  value: number
  elidable?: boolean
}

// Serialize FontData axes + sources back to a .designspace document. The source
// at the axis-defaults location is marked default via <info copy="1"/>.
export const serializeDesignspace = (
  axes: FontAxes | undefined,
  sources: DesignspaceSourceOut[],
  rules: DesignspaceRule[] = [],
  instances: FontExportInstance[] = [],
  // STAT axis value labels keyed by axis name (designspaceLib format 5). When
  // present the document is emitted as format 5.0 so varLib builds a STAT table.
  axisLabels: Record<string, DesignspaceAxisLabelOut[]> = {},
  lib: Record<string, unknown> | null = null
): string => {
  const axisEntries = axes?.axes ?? []
  // Older formats have neither labels nor discrete axes.
  const isFormat5 =
    Object.values(axisLabels).some((labels) => labels.length > 0) ||
    axisEntries.some(({ values }) => values?.length)

  const axesXml = axisEntries
    .map((axis) => {
      const maps = (axis.mapping ?? [])
        .map(
          ([input, output]) =>
            `      <map input="${input}" output="${output}"/>`
        )
        .join('\n')
      const values = (axis.values ?? [])
        .map((value) => `      <value value="${value}"/>`)
        .join('\n')
      const labels = (axisLabels[axis.name] ?? [])
        .map(
          (label) =>
            `        <label uservalue="${label.value}" name="${escapeXmlAttr(
              label.name
            )}"${label.elidable ? ' elidable="true"' : ''}/>`
        )
        .join('\n')
      const labelsBlock = labels
        ? `      <labels>\n${labels}\n      </labels>`
        : ''
      // designspaceLib (fontTools/varLib) recognizes a discrete axis by the
      // `values` attribute on <axis>; the <values> child below is this project's
      // own round-trip convention. Emit both so varLib treats the axis as
      // discrete while our parser and the GitHub sync keep working.
      const discreteAttr =
        axis.values && axis.values.length > 0
          ? ` values="${axis.values.join(' ')}"`
          : ''
      const open = `    <axis tag="${escapeXmlAttr(axis.tag)}" name="${escapeXmlAttr(axis.name)}" minimum="${axis.minValue}" maximum="${axis.maxValue}" default="${axis.defaultValue}"${discreteAttr}>`
      return maps || values || labelsBlock
        ? [
            open,
            values ? `      <values>\n${values}\n      </values>` : '',
            maps,
            labelsBlock,
            '    </axis>',
          ]
            .filter(Boolean)
            .join('\n')
        : `${open}\n    </axis>`
    })
    .join('\n')

  // Exactly one source may carry <info copy="1"/>; mark only the first source
  // at the default location even if several coincide there.
  const defaultSourceIndex = sources.findIndex((source) =>
    locationsMatch(source.location, {}, axisEntries)
  )
  const sourcesXml = sources
    .map((source, index) => {
      const dimensions = Object.entries(source.location)
        .map(
          ([name, value]) =>
            `      <dimension name="${escapeXmlAttr(name)}" xvalue="${value}"/>`
        )
        .join('\n')
      const isDefault = index === defaultSourceIndex
      const layerAttr = source.layer
        ? ` layer="${escapeXmlAttr(source.layer)}"`
        : ''
      return [
        `    <source filename="${escapeXmlAttr(source.filename)}" name="${escapeXmlAttr(source.name)}" stylename="${escapeXmlAttr(source.styleName ?? source.name)}"${layerAttr}>`,
        ...(source.familyName
          ? [
              `      <familyname>${escapeXmlAttr(source.familyName)}</familyname>`,
            ]
          : []),
        ...(isDefault ? ['      <info copy="1"/>'] : []),
        '      <location>',
        dimensions,
        '      </location>',
        '    </source>',
      ].join('\n')
    })
    .join('\n')

  const instancesXml = instances
    .filter((instance) => instance.export !== false)
    .map((instance) => {
      const dimensions = Object.entries(instance.location)
        .map(
          ([name, value]) =>
            `      <dimension name="${escapeXmlAttr(name)}" xvalue="${value}"/>`
        )
        .join('\n')
      const nameAttr = instance.name
        ? ` name="${escapeXmlAttr(instance.name)}"`
        : ''
      const familyAttr = instance.familyName
        ? ` familyname="${escapeXmlAttr(instance.familyName)}"`
        : ''
      const styleAttr = ` stylename="${escapeXmlAttr(
        instance.styleName || instance.name || instance.id
      )}"`
      const fileAttr = instance.fileName
        ? ` filename="${escapeXmlAttr(instance.fileName)}"`
        : ''
      return [
        `    <instance${nameAttr}${familyAttr}${styleAttr}${fileAttr}>`,
        '      <location>',
        dimensions,
        '      </location>',
        '    </instance>',
      ].join('\n')
    })
    .join('\n')

  const rulesXml = rules
    .map((rule) => {
      const conditions = Object.entries(rule.conditions)
        .map(([name, condition]) =>
          [
            `        <condition name="${escapeXmlAttr(name)}"`,
            condition.minimum !== undefined
              ? ` minimum="${condition.minimum}"`
              : '',
            condition.maximum !== undefined
              ? ` maximum="${condition.maximum}"`
              : '',
            '/>',
          ].join('')
        )
        .join('\n')
      const substitutions = rule.substitutions
        .map(
          (substitution) =>
            `      <sub name="${escapeXmlAttr(substitution.name)}" with="${escapeXmlAttr(substitution.with)}"/>`
        )
        .join('\n')
      return [
        `    <rule name="${escapeXmlAttr(rule.name)}">`,
        '      <conditionset>',
        conditions,
        '      </conditionset>',
        substitutions,
        '    </rule>',
      ].join('\n')
    })
    .join('\n')

  const libXml =
    lib && Object.keys(lib).length > 0
      ? `  <lib>\n${serializePlistValue(lib, 2)}\n  </lib>\n`
      : ''

  return `<?xml version="1.0" encoding="UTF-8"?>
<designspace format="${isFormat5 ? '5.0' : '4.1'}">
  <axes>
${axesXml}
  </axes>
  <sources>
${sourcesXml}
  </sources>
${instancesXml ? `  <instances>\n${instancesXml}\n  </instances>\n` : ''}
${rulesXml ? `  <rules processing="last">\n${rulesXml}\n  </rules>\n` : ''}${libXml}</designspace>
`
}
