import { ALL_FORMATS, BlobSource, Input } from "mediabunny";

const CODEC_LOOKUP_TIMEOUT_MS = 3000;

/**
 * Best-effort description of a file's video codec for error reports, e.g. "avc1.64002a" or
 * "hvc1.2.4.L153.B0". Returns null if the file can't be read or the lookup takes too long.
 */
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
