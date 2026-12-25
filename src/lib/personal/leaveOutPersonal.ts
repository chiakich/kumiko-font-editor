import { keepMarkColorOf } from '@/lib/personal/glifMarkColor'
import { PERSONAL_DIR } from '@/lib/personal/personalFolder'

export const isPersonalPath = (path: string) =>
  `/${path}`.includes(`.ufo/${PERSONAL_DIR}/`)

// What a send may write at this path: every personal value as the branch has
// it. null where there is nothing, in the branch or here.
export const leaveOutPersonal = (
  path: string,
  ours: string | null,
  // Of a renamed glyph, the file under its old name.
  inBranch: string | null
): string | null => {
  if (isPersonalPath(path)) return inBranch
  return ours !== null && path.endsWith('.glif')
    ? keepMarkColorOf(ours, inBranch)
    : ours
}
