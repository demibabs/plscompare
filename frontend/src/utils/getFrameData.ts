import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from "mediabunny";

export type FrameData = {framerate: number, allFrameTimes: number[]}
export async function getFrameData(file: File, onProgress: (num: number) => void) {
  const allFrameTimes: number[] = [];
  let framerate = 0;
  // Initialize your media input
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const videoTrack = await input.getPrimaryVideoTrack();

  try {
    if (videoTrack) {
      const packetStats = await videoTrack.computePacketStats(200);
      framerate = packetStats.averagePacketRate;

      const sink = new VideoSampleSink(videoTrack);
      const duration = await videoTrack.getDurationFromMetadata()
      let lastEndTime = 0;
      for await (const sample of sink.samples()) {
        // Files cut with an edit list (e.g. trimmed in iPhone Photos or with `ffmpeg -c copy`) keep
        // decode-only frames before the cut, which mediabunny reports with negative timestamps.
        // Browsers never display them and the export rejects negative start times, so skip them.
        if (sample.timestamp >= 0) {
          allFrameTimes.push(sample.timestamp);
          lastEndTime = sample.timestamp + sample.duration;
        }
        onProgress(Math.min((sample.timestamp + sample.duration) / (duration ?? Infinity), 1))
        sample.close();
      }
      if (allFrameTimes.length > 0 && lastEndTime > allFrameTimes[allFrameTimes.length - 1]) {
        allFrameTimes.push(lastEndTime);
      }
    }
    onProgress(1)
    return { allFrameTimes, framerate };
  } finally {
    input.dispose();
  }
}
