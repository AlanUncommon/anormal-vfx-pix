declare module "@sdk/*" {
  const anyExport: any;
  export default anyExport;
  export const createRegistry: any;
  export const compileVfxFile: any;
  export const createVfxFile: any;
  export const migrateFromVfxGraph: any;
  export const VFX_FILE_FORMAT: string;
  export const makeDefaultRibbonNode: any;
  export const makeDefaultProjectileNode: any;
  export const makeDefaultBeamNode: any;
  export const makeDefaultEmitterNode: any;
  export const makeDefaultMcShaderNode: any;
  export const makeDefaultMcPostFxNode: any;
  export const PIXEL_NODE_TYPES: Set<string>;
  export const MC_NODE_TYPES: Set<string>;
  export const compileMc3dScene: any;
  export const renderClip: any;
  export const renderSingleFramePreview: any;
  export const renderTexturePreview: any;
  export const bakeClipAudio: any;
  export const MATERIALS: Record<string, any>;
  export const SR: number;
  export const clamp: (v: number, lo?: number, hi?: number) => number;
  export const DEFAULT_TRANSFORM: any;
  export const normalizeTransform: any;
}

declare module "@sdk/core/slashfx-motion.js" {
  export const SLASH_STAGE_W: number;
  export const SLASH_STAGE_H: number;
  export const SLASH_PPM: number;
  export const SLASH_PROJECT_FORMAT: string;
  export const SLASH_ELEMENT_IDS: string[];
  export const SLASH_CUT_IDS: string[];
  export const SLASH_TRAIT_MINS: Record<string, number>;
  export const SLASH_LAYER_RANGES: Record<string, [number, number]>;
  export const SLASH_LAYER_KEYS: string[];
  export const SLASH_TO_STUDIO_MAPPING: Record<string, { elementId: string; paletteId: string }>;
  export function clampVal(x: number, a: number, b: number): number;
  export function mixVal(a: number, b: number, t: number): number;
  export function clampStageXY(x: number, y: number): [number, number];
  export function pointGap(a: number[], b: number[]): number;
  export function formatTomlNum(v: number): string;
  export function formatTomlList(v: number[]): string;
  export function elementOfPreset(presets: any, name: string): any;
  export function createStockSlashState(presets: any): any;
  export function lerpSlashPose(keys: any[], frame: number): any;
  export function putSlashKey(keys: any[], k: any): any[];
  export function spreadSlashKeys(keys: any[], start: number, end: number): any[];
  export function keysFromStroke(points: any[], currentKeys: any[], start: number, end: number): any[] | null;
  export function keysFromPresetPattern(presets: any, name: string, start: number, end: number): any[];
  export function mirrorSlashKeys(keys: any[]): any[];
  export function slashEase(x: number): number;
  export function slashUnEase(u: number): number;
  export function slashSwingDuration(s: any): number;
  export function slashLifeDuration(s: any): number;
  export function slashFrameSeconds(s: any, f: number): number;
  export function slashTotalFrames(s: any): number;
  export function buildSlashPathToml(s: any): string;
  export function buildSlashElementToml(s: any): string;
  export function buildPresetPathToml(presetPath: any): string;
  export function validateSlashProject(s: any, presets?: any): any;
  export function serializeSlashProject(s: any): string;
  export function buildZipUint8Array(files: Array<[string, Uint8Array]>): Uint8Array;
  export function applyPixelPostProcess(rgba: Uint8ClampedArray | Uint8Array, srcW: number, srcH: number, opts?: any): { rgba: Uint8ClampedArray; width: number; height: number };
  export function convertSlashToRibbonNodeData(slashState: any, stageW?: number, stageH?: number): any;
}

declare module "@sdk/mc3d/stage-3d.js" {
  export class Stage3D {
    canvas: HTMLCanvasElement;
    ok: boolean;
    constructor(canvas: HTMLCanvasElement);
    getCompileStatus(): { ok: boolean; errors: string[]; backend: string };
    setScene(scene: any): void;
    setOptions(opts: any): void;
    resetOrbit(): void;
    render(frame: number, timeSec: number, renderData: any): void;
    destroy(): void;
  }
}
