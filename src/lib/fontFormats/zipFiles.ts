import { Zip, ZipDeflate } from 'fflate'

const encoder = new TextEncoder()

export const zipTextFiles = async <T extends { path: string; text: string }>(
  files: AsyncIterable<T>,
  onFile?: (file: T) => void
): Promise<Blob> => {
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let failure: Error | null = null
  const zip = new Zip((error, chunk) => {
    if (error) failure = error
    else chunks.push(new Uint8Array(chunk))
  })
  for await (const file of files) {
    const entry = new ZipDeflate(file.path)
    zip.add(entry)
    entry.push(encoder.encode(file.text), true)
    if (failure) throw failure
    onFile?.(file)
  }
  zip.end()
  if (failure) throw failure
  return new Blob(chunks, { type: 'application/zip' })
}
