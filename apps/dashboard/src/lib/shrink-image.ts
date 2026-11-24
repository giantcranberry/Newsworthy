/**
 * Browser-side image shrinking before upload.
 *
 * Uploads through our API routes are capped by Vercel at ~4.5 MB, and the
 * server resizes news images to 1200px anyway (services/s3.ts uploadPRImage),
 * so there's no point sending a large original. Images that are big in bytes
 * or pixels are redrawn at most MAX_EDGE px on the long side and re-encoded as
 * JPEG, which brings a phone photo to a few hundred KB.
 */

/** Long-edge limit; twice the server's 1200px so its resize still has headroom. */
const MAX_EDGE = 2400
/** Files at or under this size and MAX_EDGE are uploaded unchanged. */
const KEEP_UNDER_BYTES = 3 * 1024 * 1024
/** Largest original we'll try to shrink in the browser. */
export const MAX_ORIGINAL_BYTES = 40 * 1024 * 1024

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      // Applies EXIF orientation so portrait phone photos stay upright.
      return await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch {
      // fall through to <img> decoding (older Safari)
    }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode image'))), 'image/jpeg', quality)
  })
}

/**
 * Returns the file unchanged when it's already small, otherwise a resized JPEG
 * File. Throws if the image can't be decoded.
 */
export async function shrinkImageForUpload(file: File): Promise<File> {
  const source = await decode(file)
  const width = 'naturalWidth' in source ? source.naturalWidth : source.width
  const height = 'naturalHeight' in source ? source.naturalHeight : source.height
  if (!width || !height) throw new Error('Could not read this image. Please try a different file.')

  const longEdge = Math.max(width, height)
  if (file.size <= KEEP_UNDER_BYTES && longEdge <= MAX_EDGE) {
    if ('close' in source) source.close()
    return file
  }

  const scale = Math.min(1, MAX_EDGE / longEdge)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not process this image in the browser.')
  // JPEG has no transparency; match the server, which flattens onto white.
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  if ('close' in source) source.close()

  let blob = await canvasToJpeg(canvas, 0.9)
  if (blob.size > KEEP_UNDER_BYTES) blob = await canvasToJpeg(canvas, 0.8)

  const name = file.name.replace(/\.[^.]+$/, '') + '.jpg'
  return new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() })
}
