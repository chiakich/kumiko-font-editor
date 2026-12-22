export const isFourCharTag = (value: string) => value.length === 4

// Languages such as TRK may be written without the space that pads them.
export const isPaddedTag = (value: string) => /^\S{1,4} *$/.test(value)

export const isValidLookupName = (value: string) =>
  /^[A-Za-z_][A-Za-z0-9_.]*$/.test(value)

export const isValidGlyphClassName = (value: string) =>
  /^@[A-Za-z_][A-Za-z0-9_.]*$/.test(value)

export const isValidGlyphName = (value: string) =>
  /^[A-Za-z_.][A-Za-z0-9_.-]*$/.test(value)
