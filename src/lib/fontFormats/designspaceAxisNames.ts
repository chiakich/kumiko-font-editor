import {
  describeAxes,
  findRenamedAxes,
  renameAxisKeys,
  type NamedAxis,
  type RenamedAxes,
} from '@/font/renameAxes'
import type {
  Designspace,
  DesignspaceAxis,
} from '@/lib/fontFormats/designspace'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'

export const describeDesignspaceAxes = (
  axes: DesignspaceAxis[] | undefined
): NamedAxis[] =>
  (axes ?? []).map(({ name, tag, minimum, default: usual, maximum }) => ({
    name,
    tag,
    range: [minimum, usual, maximum],
  }))

export const renameDesignspaceAxes = (
  designspace: Designspace,
  renamed: RenamedAxes
): Designspace =>
  Object.keys(renamed).length === 0
    ? designspace
    : {
        ...designspace,
        axes: designspace.axes.map((axis) => ({
          ...axis,
          name: renamed[axis.name] ?? axis.name,
        })),
        sources: designspace.sources.map((source) => ({
          ...source,
          location: renameAxisKeys(source.location, renamed),
        })),
        rules: designspace.rules?.map((rule) => ({
          ...rule,
          conditions: renameAxisKeys(rule.conditions, renamed),
        })),
      }

// The designspace as it was read, in the axis names used now.
export const withAxisNames = (
  designspace: Designspace,
  axes: NamedAxis[]
): Designspace =>
  renameDesignspaceAxes(
    designspace,
    findRenamedAxes(describeDesignspaceAxes(designspace.axes), axes)
  )

export const readProjectDesignspace = (
  project: Pick<KumikoProjectRecord, 'axes' | 'sourceData'>
) => {
  const designspace = project.sourceData?.ufo?.designspace
  return designspace && withAxisNames(designspace, describeAxes(project.axes))
}
