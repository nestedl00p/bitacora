const MAX_SIDE = 1600;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

/**
 * A phone photo scaled down to at most 1600 px as JPEG (a few hundred KB), so it fits in the
 * offline queue and uploads on a weak signal. Null when the browser can't read the image
 * and the original isn't a type the server accepts.
 */
export async function shrinkPhoto(file: File): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
    if (blob) return blob;
  } catch {
    // Fall through to the original file.
  }
  return ACCEPTED.includes(file.type) && file.size <= 5 * 1024 * 1024 ? file : null;
}
