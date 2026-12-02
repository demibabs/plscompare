import { Input, BlobSource, MP4, QTFF, MATROSKA, WEBM } from 'mediabunny';

export async function checkIsSupportedVideo(file: File): Promise<boolean> {
  // 1. Only include video containers the editor's <video> elements can play. MPEG-TS and HLS
  // demux fine in mediabunny, but browsers can't play a .ts/.m3u8 file directly, so the editor broke.
  const videoContainers = [MP4, QTFF, MATROSKA, WEBM];

  const input = new Input({
    source: new BlobSource(file),
    formats: videoContainers 
  });

  // 2. Verify if the container structure is readable
  const isReadableContainer = await input.canRead();
  if (!isReadableContainer) {
    return false;
  }

  // 3. Confirm that a video track actually exists inside the container
  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    return videoTrack !== null;
  } catch {
    // Fails if it's an audio-only file using a shared container (e.g., an .m4a file)
    return false;
  } finally {
    input.dispose()
  }
}
