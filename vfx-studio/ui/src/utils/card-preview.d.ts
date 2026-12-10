export declare function hasVisiblePixels(rgba: Uint8ClampedArray): boolean;
export declare function renderBodySampleFrames(
  sample: { draw: (surface: any, t: number) => any; durationSec?: number },
  rgb: number[][],
  frameCount?: number
): Uint8ClampedArray[];
export declare function tryCompileUserDrawCode(
  code: string,
  options?: { throwOnError?: boolean }
): { draw: (surface: any, t: number) => any; durationSec?: number } | null;
