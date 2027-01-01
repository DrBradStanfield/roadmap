// Keep in the upload window's lazy chunk, not the entry.

/** Returns base64-encoded JPEG without the data:image/jpeg;base64, prefix. */
export async function resizeImage(file: File, maxDim: number): Promise<string> {
  const img = new Image();
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(`Failed to load image: ${file.name}`));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }

  let { width, height } = img;
  if (width > maxDim || height > maxDim) {
    const ratio = Math.min(maxDim / width, maxDim / height);
    width = Math.round(width * ratio);
    height = Math.round(height * ratio);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Failed to get canvas 2D context');
  ctx.drawImage(img, 0, 0, width, height);
  const base64 = canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
  if (!base64) throw new Error('Failed to encode image');
  return base64;
}

// Never allow `image/*`. An SVG can carry script and its original is archived.
export function isImage(file: File): boolean {
  return /\.(jpe?g|png|heic|heif)$/i.test(file.name) || ['image/jpeg', 'image/png', 'image/heic', 'image/heif'].includes(file.type);
}
