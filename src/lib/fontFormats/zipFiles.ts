import { deflateSync, Zip, ZipPassThrough } from 'fflate'

const encoder = new TextEncoder()

const DEFLATE = 8
const UNIX = 3
const READABLE_FILE = 0o100644 << 16

// ZipDeflate keeps its tables, up to 2 MB a file, until the ZIP ends.
class DeflatedFile extends ZipPassThrough {
  compression = DEFLATE
  // unzip reads other names as DOS ones.
  os = UNIX
  attrs = READABLE_FILE

  protected process(chunk: Uint8Array, isFinal: boolean) {
    this.ondata(null, deflateSync(chunk), isFinal)
  }
}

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
    const entry = new DeflatedFile(file.path)
    zip.add(entry)
    entry.push(encoder.encode(file.text), true)
    if (failure) throw failure
    onFile?.(file)
  }
  zip.end()
  if (failure) throw failure
  return new Blob(chunks, { type: 'application/zip' })
}
