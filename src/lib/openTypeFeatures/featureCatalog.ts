// Registered feature tags by what they are used for, in the order they are shown.
const TAGS_BY_GROUP = {
  vertical:
    'vert vrt2 vrtr valt palt halt chws vpal vhal vchw fwid hwid pwid twid qwid pkna hkna vkna ruby trad smpl tnam nlck jp04 jp90 jp83 jp78 hojo expt',
  alternates: 'salt swsh cswh titl hist nalt ornm ital rand jalt falt aalt',
  ligatures: 'liga dlig clig rlig hlig',
  figures:
    'lnum onum tnum pnum zero frac afrc numr dnom sups subs sinf ordn mgrk',
  case: 'smcp c2sc pcap c2pc unic case cpsp',
  spacing: 'kern vkrn mark mkmk abvm blwm dist curs opbd lfbd rtbd',
  language:
    'locl ccmp calt rclt rvrn init medi med2 fina fin2 fin3 isol ljmo vjmo tjmo ltra ltrm rtla rtlm stch nukt akhn rphf rkrf pref blwf abvf half pstf vatu cjct cfar pres abvs blws psts haln',
} as const

export type FeatureGroup = keyof typeof TAGS_BY_GROUP | 'other'

export const FEATURE_GROUPS: readonly FeatureGroup[] = [
  ...(Object.keys(TAGS_BY_GROUP) as Array<keyof typeof TAGS_BY_GROUP>),
  'other',
]

const RANK_BY_TAG = new Map<string, { group: FeatureGroup; order: number }>(
  Object.entries(TAGS_BY_GROUP).flatMap(([group, tags]) =>
    tags
      .split(' ')
      .map(
        (tag, order) => [tag, { group: group as FeatureGroup, order }] as const
      )
  )
)

export const REGISTERED_FEATURE_TAGS = [...RANK_BY_TAG.keys()]

const NUMBERED_ALTERNATE = /^(ss|cv)(\d\d)$/

export const getNumberedAlternate = (tag: string) => {
  const match = NUMBERED_ALTERNATE.exec(tag)
  return match && Number(match[2]) > 0
    ? { kind: match[1] as 'ss' | 'cv', number: Number(match[2]) }
    : null
}

export const getFeatureGroup = (tag: string): FeatureGroup =>
  getNumberedAlternate(tag)
    ? 'alternates'
    : (RANK_BY_TAG.get(tag)?.group ?? 'other')

export const compareFeatureTags = (left: string, right: string) => {
  const order = (tag: string) => RANK_BY_TAG.get(tag)?.order ?? 1000
  const difference = order(left) - order(right)
  return difference || left.localeCompare(right)
}

export const groupByFeature = <T>(
  items: readonly T[],
  getTag: (item: T) => string
): Array<{ group: FeatureGroup; items: T[] }> =>
  FEATURE_GROUPS.map((group) => ({
    group,
    items: items
      .filter((item) => getFeatureGroup(getTag(item)) === group)
      .sort((left, right) => compareFeatureTags(getTag(left), getTag(right))),
  })).filter((entry) => entry.items.length > 0)

const VERTICAL_FEATURES = new Set(
  'vert vrt2 vrtr valt vpal vhal vchw vkna vkrn'.split(' ')
)

export const isVerticalFeature = (tag: string) => VERTICAL_FEATURES.has(tag)

const POSITIONING_FEATURES = new Set(
  'palt halt vpal vhal valt chws vchw cpsp'.split(' ')
)

// Whether name.tag is a drawn alternate that the feature swaps in.
export const isAlternateFormFeature = (tag: string) =>
  ['vertical', 'alternates', 'figures', 'case'].includes(
    getFeatureGroup(tag)
  ) && !POSITIONING_FEATURES.has(tag)
