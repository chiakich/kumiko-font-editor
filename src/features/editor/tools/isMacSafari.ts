// It sends the same pressure all along for a tablet. An iPad calls itself a Mac
// as well, but has touch points.
export const isMacSafari = ({
  userAgent,
  maxTouchPoints,
}: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>) =>
  /Macintosh.*Version\/.*Safari/.test(userAgent) &&
  !/Chrom|Firefox|Edg/.test(userAgent) &&
  maxTouchPoints === 0
