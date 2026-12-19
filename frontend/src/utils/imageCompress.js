/**
 * Client-side photograph optimization before upload.
 * Targets <= 560 KB JPEG so uploads fit cleanly inside Cloud Firestore's
 * 1 MiB document limit (with base64 overhead) when running on the Spark plan.
 */
export async function compressHazardImage(
  file,
  maxBytes = 560 * 1024,
  maxDimension = 1280
) {
  if (!file || !file.type.startsWith('image/')) {
    return file;
  }

  if (file.size <= maxBytes) {
    return file;
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Selected file is not a valid image.'));
      img.onload = async () => {
        const tryEncode = (dim, quality) =>
          new Promise((res) => {
            const ratio = Math.min(dim / img.width, dim / img.height, 1);
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.width * ratio));
            canvas.height = Math.max(1, Math.round(img.height * ratio));
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            canvas.toBlob((blob) => res(blob), 'image/jpeg', quality);
          });

        const dims = [maxDimension, 1024, 800, 640];
        const qualities = [0.82, 0.7, 0.58, 0.45];

        for (const dim of dims) {
          for (const q of qualities) {
            const blob = await tryEncode(dim, q);
            if (blob && blob.size <= maxBytes) {
              const cleanName = file.name.replace(/\.[^.]+$/, '') + '.jpg';
              resolve(new File([blob], cleanName, { type: 'image/jpeg', lastModified: Date.now() }));
              return;
            }
          }
        }

        // Fall back to smallest attempt; backend performs final strict check & compression
        const fallback = await tryEncode(640, 0.42);
        if (fallback) {
          const cleanName = file.name.replace(/\.[^.]+$/, '') + '.jpg';
          resolve(new File([fallback], cleanName, { type: 'image/jpeg', lastModified: Date.now() }));
        } else {
          resolve(file);
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
