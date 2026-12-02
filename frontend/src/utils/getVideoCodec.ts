import { ALL_FORMATS, BlobSource, Input } from "mediabunny";

const CODEC_LOOKUP_TIMEOUT_MS = 3000;

/** Codec string for error reports, or null if unavailable. */
export async function getVideoCodec(file: File): Promise<string | null> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const lookup = (async () => {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    return (await track.getCodecParameterString()) ?? (await track.getCodec());
  })();
  const timeout = new Promise<null>((resolve) => {
    setTimeout(() => {
      resolve(null);
    }, CODEC_LOOKUP_TIMEOUT_MS);
  });
  try {
    return await Promise.race([lookup, timeout]);
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}
