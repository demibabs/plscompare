const MAX_FRAME_TIME_EPSILON_SECONDS = 0.005;

/**
 * Small offset added to a frame's timestamp when seeking to it (or when cutting a clip right after it).
 * It has to stay well below one frame duration, otherwise high-frame-rate footage (120/240fps) lands on the next frame.
 */
export function getFrameTimeEpsilon(framerate: number) {
  if (!Number.isFinite(framerate) || framerate <= 0) return MAX_FRAME_TIME_EPSILON_SECONDS;
  return Math.min(MAX_FRAME_TIME_EPSILON_SECONDS, 0.25 / framerate);
}
