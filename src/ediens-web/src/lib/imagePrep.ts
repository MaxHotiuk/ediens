/**
 * Client-side image resize & JPEG compression helper using Canvas API.
 * Keeps uploads small (<500 KB) for fast mobile transfers and lower Gemini Vision latency.
 */

export interface ImagePrepOptions {
  maxDimension: number;
  quality: number;
}

export interface PreparedImage {
  file: File;
  previewUrl: string;
}

function loadImageElement(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = objectUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
  });
}

export async function prepareImageForUpload(
  originalFile: File,
  options: ImagePrepOptions
): Promise<PreparedImage> {
  const objectUrl = URL.createObjectURL(originalFile);

  try {
    const img = await loadImageElement(objectUrl);
    const { naturalWidth: width, naturalHeight: height } = img;

    if (!width || !height) {
      return { file: originalFile, previewUrl: objectUrl };
    }

    const longestEdge = Math.max(width, height);
    const scale = longestEdge > options.maxDimension ? options.maxDimension / longestEdge : 1;
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { file: originalFile, previewUrl: objectUrl };
    }

    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    const blob = await canvasToBlob(canvas, options.quality);
    if (!blob) {
      return { file: originalFile, previewUrl: objectUrl };
    }

    const baseName = originalFile.name.replace(/\.[^.]+$/, '') || 'photo';
    const compressedFile = new File([blob], `${baseName}.jpg`, {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });

    URL.revokeObjectURL(objectUrl);
    const compressedPreviewUrl = URL.createObjectURL(compressedFile);
    return { file: compressedFile, previewUrl: compressedPreviewUrl };
  } catch {
    // Fallback for formats the browser cannot decode on Canvas (e.g. HEIC on non-Safari)
    return { file: originalFile, previewUrl: objectUrl };
  }
}
