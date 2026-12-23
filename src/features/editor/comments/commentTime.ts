export const formatCommentTime = (
  value: string | undefined,
  language: string,
  now = new Date()
) => {
  const time = value === undefined ? NaN : Date.parse(value)
  if (Number.isNaN(time)) return null
  const date = new Date(time)
  return new Intl.DateTimeFormat(language, {
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}
