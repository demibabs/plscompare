import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type VideoColorMetadata = {
  codec: string;
  colorSpace: string | null;
  colorRange: string | null;
  colorPrimaries: string | null;
  colorTransfer: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function stringOrNull(value: unknown) {
  return typeof value === "string" ? value : null;
}

export async function probeVideo(filePath: string, signal?: AbortSignal): Promise<VideoColorMetadata> {
  // Resolve lazily so FFPROBE_PATH also works on platforms without a bundled binary.
  const ffprobePath = process.env.FFPROBE_PATH ?? (await import("@ffprobe-installer/ffprobe")).default.path;
  const { stdout } = await execFileAsync(
    ffprobePath,
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=codec_name,color_space,color_range,color_primaries,color_transfer",
      "-of",
      "json",
      "-i",
      filePath,
    ],
    { encoding: "utf8", timeout: 30_000, maxBuffer: 1024 * 1024, killSignal: "SIGKILL", signal },
  );

  const result: unknown = JSON.parse(stdout);
  const stream: unknown = isRecord(result) && Array.isArray(result.streams) ? result.streams[0] : undefined;
  if (!isRecord(stream) || typeof stream.codec_name !== "string") {
    throw new Error("The upload does not contain a recognized video stream.");
  }

  return {
    codec: stream.codec_name,
    colorSpace: stringOrNull(stream.color_space),
    colorRange: stringOrNull(stream.color_range),
    colorPrimaries: stringOrNull(stream.color_primaries),
    colorTransfer: stringOrNull(stream.color_transfer),
  };
}

export function getColorSpaceBitstreamFilter(metadata: VideoColorMetadata): string | null {
  if (metadata.colorSpace !== "reserved") return null;
  if (metadata.codec !== "h264" && metadata.codec !== "hevc") return null;

  // FFmpeg 7 rejects the reserved matrix before frame filters can run. Mark it
  // unspecified (2) in the encoded stream, preserving all other color fields.
  return `${metadata.codec}_metadata=matrix_coefficients=2`;
}
