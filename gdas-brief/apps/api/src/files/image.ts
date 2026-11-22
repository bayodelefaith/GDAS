import sharp from 'sharp';

export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_IMAGE_EDGE = 1600;
export const THUMB_EDGE = 320;

export interface ProcessedImage {
  main: Buffer;
  thumb: Buffer;
  mimeType: 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
}

/**
 * Resizes an uploaded photo (phone photos are 4-12 MB) to at most 1600 px on the long edge, applies the camera's
 * rotation, strips EXIF/GPS metadata, and makes a 320 px thumbnail. Throws if the bytes are not a decodable image,
 * which also rejects files whose declared type lies.
 */
export async function processImage(input: Buffer): Promise<ProcessedImage> {
  const base = sharp(input, { failOn: 'error', limitInputPixels: 80_000_000 }).rotate(); // rotate() applies EXIF orientation
  const main = await base
    .clone()
    .resize({
      width: MAX_IMAGE_EDGE,
      height: MAX_IMAGE_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  const thumb = await base
    .clone()
    .resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 70 })
    .toBuffer();
  return {
    main: main.data,
    thumb,
    mimeType: 'image/jpeg',
    width: main.info.width,
    height: main.info.height,
  };
}
