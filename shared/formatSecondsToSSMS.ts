export function formatSecondsToSSMS(totalSeconds: number) {
  const clampedSeconds = Math.max(0, totalSeconds);
  // Truncate to whole milliseconds. The tiny tolerance stops floating-point error (e.g. a
  // difference of timestamps landing on 2.96699999…) from showing a value 1ms too low.
  const totalMilliseconds = Math.floor(clampedSeconds * 1000 + 1e-6);
  const wholeSeconds = Math.floor(totalMilliseconds / 1000);
  const milliseconds = totalMilliseconds % 1000;

  const ss = String(wholeSeconds).padStart(2, "0");
  const ms = String(milliseconds).padStart(3, "0");

  return `${ss}.${ms}`;
}
