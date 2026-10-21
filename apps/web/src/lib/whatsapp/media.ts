// Downloads a photo or voice note a WhatsApp user sent. The Cloud API gives a media id; its
// URL is fetched with the same token the sender uses, and expires after a few minutes.
// https://developers.facebook.com/docs/whatsapp/cloud-api/reference/media

/** Same limit as the photo buckets. */
const MAX_BYTES = 5 * 1024 * 1024;

export interface Media {
  data: Buffer;
  mimeType: string;
}

export async function downloadMedia(
  mediaId: string,
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<Media | null> {
  const token = env.WHATSAPP_TOKEN;
  if (!token) return null; // dry run: there's nothing to download from
  const auth = { Authorization: `Bearer ${token}` };
  const meta = await fetchImpl(`https://graph.facebook.com/${env.WHATSAPP_API_VERSION || "v24.0"}/${encodeURIComponent(mediaId)}`, {
    headers: auth,
    signal: AbortSignal.timeout(15_000),
  });
  if (!meta.ok) throw new Error(`media ${mediaId}: HTTP ${meta.status}`);
  const info = (await meta.json()) as { url?: string; mime_type?: string; file_size?: number };
  if (!info.url || (info.file_size ?? 0) > MAX_BYTES) return null;
  const file = await fetchImpl(info.url, { headers: auth, signal: AbortSignal.timeout(30_000) });
  if (!file.ok) throw new Error(`media ${mediaId}: HTTP ${file.status}`);
  const data = Buffer.from(await file.arrayBuffer());
  return data.byteLength > MAX_BYTES ? null : { data, mimeType: (info.mime_type ?? "application/octet-stream").split(";")[0]! };
}
