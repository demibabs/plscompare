const MAX_FRAME_TIME_EPSILON_SECONDS = 0.005;

/** Offset past a frame's timestamp for seeking; must stay well under one frame. */
export function getFrameTimeEpsilon(framerate: number) {
  if (!Number.isFinite(framerate) || framerate <= 0) return MAX_FRAME_TIME_EPSILON_SECONDS;
  return Math.min(MAX_FRAME_TIME_EPSILON_SECONDS, 0.25 / framerate);
}
