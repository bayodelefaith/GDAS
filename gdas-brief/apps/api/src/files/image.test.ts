import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { MAX_IMAGE_EDGE, THUMB_EDGE, processImage } from './image';

const photo = (w: number, h: number, orientation?: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 80, b: 30 } } })
    .jpeg()
    .withMetadata(orientation ? { orientation } : {})
    .toBuffer();

describe('processImage', () => {
  // Building and resizing a 12-megapixel image: allow far longer than vitest's 5 s default on a slow or busy machine.
  it('shrinks a big phone photo to 1600 px and makes a 320 px thumbnail', async () => {
    const out = await processImage(await photo(4000, 3000));
    expect(Math.max(out.width, out.height)).toBe(MAX_IMAGE_EDGE);
    const thumb = await sharp(out.thumb).metadata();
    expect(Math.max(thumb.width!, thumb.height!)).toBe(THUMB_EDGE);
    expect(out.mimeType).toBe('image/jpeg');
  }, 60_000);

  it('never enlarges a small image', async () => {
    const out = await processImage(await photo(400, 300));
    expect(out.width).toBe(400);
    expect(out.height).toBe(300);
  });

  it('applies camera rotation and strips metadata', async () => {
    const out = await processImage(await photo(600, 400, 6)); // 6 = rotated 90 degrees
    expect(out.width).toBe(400);
    expect(out.height).toBe(600);
    const meta = await sharp(out.main).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
  });

  it('accepts PNG and WebP input', async () => {
    const png = await sharp({
      create: { width: 50, height: 50, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } },
    })
      .png()
      .toBuffer();
    expect((await processImage(png)).width).toBe(50);
    const webp = await sharp(png).webp().toBuffer();
    expect((await processImage(webp)).width).toBe(50);
  });

  it('rejects bytes that are not an image', async () => {
    await expect(processImage(Buffer.from('%PDF-1.4 not an image'))).rejects.toThrow();
  });
});
