export const imageFilename = /^[a-f0-9]{64}\.(jpg|png|gif|webp)$/;
const privateArchive = /^https:\/\/[a-z0-9-]+\.private\.blob\.vercel-storage\.com\/catalog-images\/[a-f0-9]{64}\.zip$/;

export async function readImageRange({archive_url, byte_offset, byte_length}, token) {
  const start = Number(byte_offset);
  const length = Number(byte_length);
  const end = start + length - 1;
  if (!token || !privateArchive.test(archive_url) || !Number.isSafeInteger(start) || start < 0
      || !Number.isSafeInteger(length) || length <= 0 || !Number.isSafeInteger(end)) {
    throw new Error("Invalid image storage record");
  }
  const response = await fetch(archive_url, {
    headers: {Authorization: `Bearer ${token}`, Range: `bytes=${start}-${end}`},
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  const range = response.headers.get("Content-Range")?.split("/", 1)[0];
  if (response.status !== 206 || !response.body || range !== `bytes ${start}-${end}`) {
    await response.body?.cancel();
    throw new Error(`Unexpected image range response (${response.status})`);
  }
  return response;
}
