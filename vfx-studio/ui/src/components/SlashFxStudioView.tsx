import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Diamond,
  Download,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FolderOpen,
  Grid,
  HelpCircle,
  MousePointer2,
  Pause,
  PenTool,
  Play,
  Redo2,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Spline,
  Sword,
  Swords,
  Trash2,
  Undo2,
  Upload,
  X
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  SLASH_CUT_IDS,
  SLASH_ELEMENT_IDS,
  SLASH_LAYER_KEYS,
  SLASH_LAYER_RANGES,
  SLASH_PROJECT_FORMAT,
  SLASH_PPM,
  SLASH_STAGE_H,
  SLASH_STAGE_W,
  SLASH_TRAIT_MINS,
  applyPixelPostProcess,
  buildPresetPathToml,
  buildSlashElementToml,
  buildSlashPathToml,
  buildZipUint8Array,
  clampStageXY,
  clampVal,
  convertSlashToRibbonNodeData,
  createStockSlashState,
  elementOfPreset,
  keysFromPresetPattern,
  keysFromStroke,
  lerpSlashPose,
  mirrorSlashKeys,
  mixVal,
  pointGap,
  putSlashKey,
  serializeSlashProject,
  slashEase,
  slashFrameSeconds,
  slashLifeDuration,
  slashSwingDuration,
  slashTotalFrames,
  spreadSlashKeys,
  validateSlashProject
} from "@sdk/core/slashfx-motion.js";
import { getHostBridge } from "@ui/bridge/index";
import { useStudioStore } from "@ui/store/studio-store";
import { SpriteExportModal } from "@ui/components/SpriteExportModal";
import { slashFxPool, type SlashPresets, type SlashScenePayload } from "@ui/slashfx/slashfx-pool";
import "@ui/styles/slashfx.css";

interface SlashKey {
  f: number;
  base: [number, number];
  tip: [number, number];
}

interface SlashState {
  element: string;
  traits: Record<string, number>;
  colours: Record<string, any>;
  layers: Record<string, number>;
  start: number;
  impact: number;
  end: number;
  after: number;
  fps: number;
  ref: string;
  frames: number;
  green: boolean;
  keys: SlashKey[];
}

interface RefMedia {
  ref: string;
  title: string;
  length: number;
  empty?: boolean;
  missing?: boolean;
  video?: HTMLVideoElement;
  thumbVideo?: HTMLVideoElement;
  urls?: string[];
  cache: Map<number, HTMLCanvasElement>;
  pending: Set<number>;
  thumbs: Map<number, HTMLCanvasElement>;
  want?: number[];
  busy?: boolean;
  filling?: boolean;
}

interface ActiveBatch {
  scene: SlashScenePayload;
  box: [number, number, number];
  size: number;
  ready: Map<number, { canvas: HTMLCanvasElement; rgba: Uint8ClampedArray }>;
  waiting: Set<number>;
}

interface PixelConfig {
  enabled: boolean;
  size: number;
  paletteId: string; // "" means keep SlashFX original colours
  dither: boolean;
  alphaCut: number;
}

const W = SLASH_STAGE_W;
const H = SLASH_STAGE_H;
const JADE = "#75edce";
const HOT = "#ffae59";
const dec = new TextDecoder();
const enc = new TextEncoder();

const CUT_SVG_PATHS: Record<string, string> = {
  sweep: "M7 21 Q26 9 55 17 Q32 14 7 21Z",
  spin: "M9 21 C-6 3 63 3 53 20 Q47 29 18 24 Q60 24 45 16 Q24 8 9 21Z",
  rising: "M9 27Q24 3 56 6Q33 14 9 27Z",
  falling: "M8 4Q46 7 54 27Q34 13 8 4Z",
  overhead: "M29 3Q43 15 30 29Q34 15 29 3Z"
};

const PIXEL_SIZES = [64, 96, 128, 192, 256];

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function toImageData(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): ImageData {
  const arr = rgba instanceof Uint8ClampedArray && rgba.buffer instanceof ArrayBuffer
    ? new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength)
    : new Uint8ClampedArray(rgba);
  return new ImageData(arr, w, h);
}

function removeGreenScreen(c: HTMLCanvasElement) {
  const ctx = c.getContext("2d");
  if (!ctx) return;
  const im = ctx.getImageData(0, 0, c.width, c.height);
  const a = im.data;
  for (let i = 0; i < a.length; i += 4) {
    const dif = a[i + 1] - Math.max(a[i], a[i + 2]);
    const u = clampVal((dif - 6) / 44, 0, 1);
    a[i + 3] *= 1 - u * u * (3 - 2 * u);
    if (dif > 0) a[i + 1] = Math.min(a[i + 1], (a[i] + a[i + 2]) * 0.5 + 3);
  }
  ctx.putImageData(im, 0, 0);
}

function downloadBlob(blob: Blob, filename: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 45000);
}

async function blobToBase64(blob: Blob): Promise<string> {
  return await new Promise<string>(res => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result || "").split(",")[1] || "");
    fr.readAsDataURL(blob);
  });
}

function emptyRefMedia(title: string): RefMedia {
  return {
    ref: "demo",
    title,
    length: 24,
    empty: true,
    cache: new Map(),
    pending: new Set(),
    thumbs: new Map()
  };
}

function drawPolyline(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
  color: string,
  w = 2,
  dashes: number[] = []
) {
  if (!pts.length) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.setLineDash(dashes);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawCircle(
  ctx: CanvasRenderingContext2D,
  p: [number, number],
  r: number,
  fill: string,
  stroke: string,
  w = 2
) {
  ctx.beginPath();
  ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = w;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

export interface SlashFxStudioViewProps {
  active: boolean;
}

export const SlashFxStudioView: React.FC<SlashFxStudioViewProps> = ({ active }) => {
  const { t } = useTranslation();
  const studioSettings = useStudioStore(s => s.studioSettings);
  const registry = useStudioStore(s => s.registry);
  const showToast = useStudioStore(s => s.showToast);
  const importSlashTrajectoryToWorkbench = useStudioStore(s => s.importSlashTrajectoryToWorkbench);

  const [ready, setReady] = useState(false);
  const [slashState, setSlashState] = useState<SlashState | null>(null);
  const [cursor, setCursor] = useState(10);
  const [mode, setMode] = useState<"edit" | "draw" | "pair">("edit");
  const [inspectorTab, setInspectorTab] = useState<"path" | "mat" | "look" | "pixel">("path");
  const [showFX, setShowFX] = useState(true);
  const [showGuide, setShowGuide] = useState(true);
  const [showRef, setShowRef] = useState(true);
  const [onion, setOnion] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(0.5);
  const [zoomPct, setZoomPct] = useState(100);
  const [statusMsg, setStatusMsg] = useState<string>(() => t("slashfx.statusBooting"));
  const [statusBusy, setStatusBusy] = useState(true);
  const [hintText, setHintText] = useState<string>(() => t("slashfx.hintLoading"));
  const [assetTitle, setAssetTitle] = useState<string>(() => t("slashfx.emptyRefTitle"));
  const [lookDefaults, setLookDefaults] = useState<Record<string, number>>({});
  const [historyCounts, setHistoryCounts] = useState({ past: 0, future: 0 });
  const [dropActive, setDropActive] = useState(false);
  const [pixelCfg, setPixelCfg] = useState<PixelConfig>({
    enabled: false,
    size: 128,
    paletteId: "",
    dither: true,
    alphaCut: 28
  });

  // Export dialogs
  const [atlasModalOpen, setAtlasModalOpen] = useState(false);
  const [atlasCell, setAtlasCell] = useState(256);
  const [atlasGrid, setAtlasGrid] = useState(8);
  const [atlasStraight, setAtlasStraight] = useState(true);
  const [atlasBaking, setAtlasBaking] = useState(false);
  const [atlasReport, setAtlasReport] = useState("");
  const [atlasReadyBlob, setAtlasReadyBlob] = useState<{ blob: Blob; filename: string } | null>(null);
  const [atlasPreviewVisible, setAtlasPreviewVisible] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  // Bridge to Anormal SpriteExportModal
  const [spriteExportOpen, setSpriteExportOpen] = useState(false);
  const [spriteExportClip, setSpriteExportClip] = useState<any | null>(null);
  const [bakingSpriteClip, setBakingSpriteClip] = useState(false);

  // DOM & Mutable Runtime Refs
  const stageRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<HTMLDivElement | null>(null);
  const artRef = useRef<HTMLCanvasElement | null>(null);
  const guideRef = useRef<HTMLCanvasElement | null>(null);
  const timelineRef = useRef<HTMLCanvasElement | null>(null);
  const sheetRef = useRef<HTMLCanvasElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const projInputRef = useRef<HTMLInputElement | null>(null);
  const matCanvasRefs = useRef<Record<string, HTMLCanvasElement | null>>({});

  const presetsRef = useRef<SlashPresets | null>(null);
  const stateRef = useRef<SlashState | null>(null);
  const cursorRef = useRef(10);
  const modeRef = useRef<"edit" | "draw" | "pair">("edit");
  const showFXRef = useRef(true);
  const showGuideRef = useRef(true);
  const showRefRef = useRef(true);
  const onionRef = useRef(false);
  const playingRef = useRef(false);
  const speedRef = useRef(0.5);
  const pixelCfgRef = useRef<PixelConfig>(pixelCfg);
  const registryRef = useRef<any>(registry);

  const pastRef = useRef<string[]>([]);
  const futureRef = useRef<string[]>([]);
  const sliderStartRef = useRef<string | null>(null);
  const lastSavedRef = useRef<string>("");

  const activeBatchRef = useRef<ActiveBatch | null>(null);
  const revisionRef = useRef(0);
  const launchTimerRef = useRef<number | null>(null);
  const playRafRef = useRef<number>(0);

  const referenceRef = useRef<RefMedia>(emptyRefMedia(t("slashfx.emptyRefTitle")));
  const refVersionRef = useRef(0);

  const gestureRef = useRef<any>(null);
  const firstPointRef = useRef<[number, number] | null>(null);
  const focusKeyRef = useRef<"base" | "tip">("tip");
  const magnifyRef = useRef(1);
  const panRef = useRef<[number, number]>([0, 0]);
  const panningRef = useRef<[number, number] | null>(null);

  // Keep refs synchronized with latest React state
  stateRef.current = slashState;
  cursorRef.current = cursor;
  modeRef.current = mode;
  showFXRef.current = showFX;
  showGuideRef.current = showGuide;
  showRefRef.current = showRef;
  onionRef.current = onion;
  playingRef.current = playing;
  speedRef.current = speed;
  pixelCfgRef.current = pixelCfg;
  registryRef.current = registry;

  const palettes = useMemo(() => {
    try {
      return registry?.list?.("palette") || [];
    } catch {
      return [];
    }
  }, [registry]);

  const deliverExport = useCallback(
    async (blob: Blob, filename: string, label: string) => {
      const exportDir = (studioSettings?.exportDir || "").trim();
      const alsoDownload = studioSettings?.alsoBrowserDownload !== false;
      let savedPath = "";
      if (exportDir && getHostBridge().saveExportToDisk) {
        try {
          const base64 = await blobToBase64(blob);
          const res = await getHostBridge().saveExportToDisk!({ filename, base64, exportDir });
          savedPath = res?.savedPath || "";
        } catch (err) {
          console.error("[slashfx] write to export dir failed", err);
          showToast(t("stage.toastWriteFailed"));
        }
      }
      if (!exportDir || alsoDownload) {
        downloadBlob(blob, filename);
      }
      if (savedPath) {
        showToast(t("stage.toastSavedTo", { label, path: savedPath }));
      } else {
        showToast(t("stage.toastExported", { label }));
      }
    },
    [studioSettings, showToast, t]
  );

  const getActivePaletteRgb = useCallback((cfg: PixelConfig): number[][] | null => {
    if (!cfg.paletteId) return null;
    const p = registryRef.current?.get?.("palette", cfg.paletteId);
    return p?.rgb || null;
  }, []);

  const syncHistoryUI = useCallback(() => {
    setHistoryCounts({ past: pastRef.current.length, future: futureRef.current.length });
  }, []);

  const checkpoint = useCallback(
    (beforeJson: string, currentState: SlashState) => {
      if (beforeJson === JSON.stringify(currentState)) return;
      pastRef.current.push(beforeJson);
      if (pastRef.current.length > 80) pastRef.current.shift();
      futureRef.current = [];
      syncHistoryUI();
    },
    [syncHistoryUI]
  );

  const stopPlayback = useCallback(() => {
    if (playingRef.current) {
      cancelAnimationFrame(playRafRef.current);
      playingRef.current = false;
      setPlaying(false);
    }
  }, []);

  // Reference media helpers
  const flushRef = useCallback(() => {
    refVersionRef.current++;
    const r = referenceRef.current;
    r.busy = false;
    r.filling = false;
    r.cache.clear();
    r.thumbs.clear();
    r.pending.clear();
  }, []);

  const replaceRef = useCallback((next: RefMedia) => {
    const prev = referenceRef.current;
    if (prev?.thumbVideo) {
      prev.thumbVideo.removeAttribute("src");
      prev.thumbVideo.load();
    }
    if (prev?.urls) prev.urls.forEach(u => URL.revokeObjectURL(u));
    if (prev?.video) {
      prev.video.pause();
      URL.revokeObjectURL(prev.video.src);
    }
    referenceRef.current = next;
    refVersionRef.current++;
    setAssetTitle(next.title);
  }, []);

  const frameIdxOf = (r: RefMedia, f: number) => Math.min(r.length - 1, Math.max(0, Math.round(f) - 1));

  // Forward declarations for mutual canvas repaint functions via refs
  const paintRef = useRef<() => void>(() => {});
  const drawTimelineRef = useRef<() => void>(() => {});

  const scheduleThumbs = useCallback((r: RefMedia) => {
    if (!r.video || r.filling || r !== referenceRef.current) return;
    const v = (r.thumbVideo ??= r.video.cloneNode(false) as HTMLVideoElement);
    const rev = refVersionRef.current;
    const next = () => {
      if (rev !== refVersionRef.current || r !== referenceRef.current) return;
      const id = r.want?.find(i => !r.thumbs.has(i));
      if (id === undefined) {
        r.filling = false;
        return;
      }
      v.onseeked = () => {
        if (rev !== refVersionRef.current || r !== referenceRef.current) return;
        const c = makeCanvas(100, 68);
        const scale = Math.min(92 / Math.max(1, v.videoWidth), 62 / Math.max(1, v.videoHeight));
        const cw = v.videoWidth * scale;
        const ch = v.videoHeight * scale;
        c.getContext("2d")?.drawImage(v, (100 - cw) / 2, (68 - ch) / 2, cw, ch);
        if (stateRef.current?.green) removeGreenScreen(c);
        r.thumbs.set(id, c);
        drawTimelineRef.current();
        next();
      };
      const fps = stateRef.current?.fps || 24;
      v.currentTime = Math.min(Math.max(0, v.duration - 0.0001), (id + 0.35) / fps);
    };
    r.filling = true;
    if (v.readyState >= 1) next();
    else v.onloadedmetadata = next;
  }, []);

  const prepareRefFrame = useCallback((r: RefMedia, idx: number, img: HTMLImageElement | HTMLVideoElement) => {
    const iw = img instanceof HTMLVideoElement ? img.videoWidth : img.naturalWidth;
    const ih = img instanceof HTMLVideoElement ? img.videoHeight : img.naturalHeight;
    if (!iw || !ih) return;
    const factor = Math.min(W / iw, H / ih) * 0.92;
    const w = Math.max(1, Math.round(iw * factor));
    const h = Math.max(1, Math.round(ih * factor));
    const c = makeCanvas(w, h);
    c.getContext("2d")?.drawImage(img, 0, 0, w, h);
    if (stateRef.current?.green) removeGreenScreen(c);
    r.cache.set(idx, c);
    r.pending.delete(idx);
    if (r.cache.size > 38) {
      const oldest = r.cache.keys().next().value;
      if (oldest !== undefined) r.cache.delete(oldest);
    }
    if (r.thumbs.size < 400 || r.thumbs.has(idx)) {
      const thumb = makeCanvas(100, 68);
      thumb.getContext("2d")?.drawImage(c, ((W - w) * 50) / W, ((H - h) * 34) / H, (w * 100) / W, (h * 68) / H);
      r.thumbs.set(idx, thumb);
    }
  }, []);

  const fetchRefFrame = useCallback(
    (f: number, low = false): HTMLCanvasElement | undefined => {
      const r = referenceRef.current;
      if (!r || r.empty || r.missing) return undefined;
      const idx = frameIdxOf(r, f);
      if (r.cache.has(idx)) return r.cache.get(idx);
      if (r.pending.has(idx)) return undefined;
      const v = refVersionRef.current;
      if (r.video) {
        if (r.busy || low) return undefined;
        r.busy = true;
        r.video.onseeked = () => {
          if (v !== refVersionRef.current) return;
          prepareRefFrame(r, idx, r.video!);
          r.busy = false;
          paintRef.current();
          drawTimelineRef.current();
        };
        const fps = stateRef.current?.fps || 24;
        r.video.currentTime = Math.min(Math.max(0, r.video.duration - 0.0001), (idx + 0.35) / fps);
      } else if (r.urls) {
        if (r.pending.size >= 8 && low) return undefined;
        r.pending.add(idx);
        const im = new Image();
        im.onload = () => {
          if (v !== refVersionRef.current) return;
          prepareRefFrame(r, idx, im);
          if (Math.abs(frameIdxOf(r, cursorRef.current) - idx) <= 1) paintRef.current();
          drawTimelineRef.current();
        };
        im.onerror = () => {
          if (v === refVersionRef.current) setHintText(t("slashfx.hintDecodeError"));
        };
        im.src = r.urls[idx];
      }
      return undefined;
    },
    [prepareRefFrame, t]
  );

  // WASM framing & frame cache
  const queryFraming = useCallback(async (scene: SlashScenePayload, size: number): Promise<[number, number, number]> => {
    const raw = await slashFxPool.ask("info", [size, size, 4, 4, true, false, 1, 0, 0], { scene, rank: 0 });
    const p = JSON.parse(dec.decode(raw));
    const k = p.metres[0] / (W / SLASH_PPM);
    return [k, 256 * k - size, 192 * k - size];
  }, []);

  const seekFrame = useCallback(
    (batch: ActiveBatch, f: number, warm = false): { canvas: HTMLCanvasElement; rgba: Uint8ClampedArray } | null => {
      const s = stateRef.current;
      if (!s) return null;
      const u = slashFrameSeconds(s, f) / slashLifeDuration(s);
      if (u <= 0 || u >= 1) return null;
      if (batch.ready.has(f)) return batch.ready.get(f)!;
      if (batch.waiting.has(f)) return null;
      batch.waiting.add(f);
      const { size, box, scene } = batch;
      const k = clampVal(Math.round(u * 399.5 - 0.5), 0, 398);
      slashFxPool
        .ask("cell", [size, size, 20, 20, true, false, ...box, k], {
          scene,
          rank: warm ? 3 : 0,
          group: warm ? "warm" : "seek"
        })
        .then(cell => {
          if (batch !== activeBatchRef.current) return;
          const rgba = new Uint8ClampedArray(cell.buffer);
          const bitmap = makeCanvas(size, size);
          bitmap.getContext("2d")?.putImageData(toImageData(rgba, size, size), 0, 0);
          batch.ready.set(f, { canvas: bitmap, rgba });
          batch.waiting.delete(f);
          if (batch.ready.size > 100) {
            const oldest = batch.ready.keys().next().value;
            if (oldest !== undefined) batch.ready.delete(oldest);
          }
          if (cursorRef.current === f) paintRef.current();
          if (cursorRef.current === f || !batch.waiting.size) {
            setStatusMsg(t("slashfx.statusReady"));
            setStatusBusy(false);
          }
        })
        .catch(err => {
          if (batch === activeBatchRef.current) setHintText(String(err?.message || err));
        });
      return null;
    },
    [t]
  );

  // Drawing Stage Controls & Art
  const drawControls = useCallback(() => {
    const guide = guideRef.current;
    const s = stateRef.current;
    if (!guide || !s) return;
    const ink = guide.getContext("2d");
    if (!ink) return;
    ink.clearRect(0, 0, W, H);
    const on = !playingRef.current && (showGuideRef.current || Boolean(gestureRef.current) || Boolean(firstPointRef.current));
    if (!on) return;

    const worldW = Math.max(1, worldRef.current?.clientWidth || 720);
    const scale = W / worldW / magnifyRef.current;
    const cur = cursorRef.current;
    const pose = lerpSlashPose(s.keys, cur);

    ink.save();
    ink.shadowColor = "#05080dc0";
    ink.shadowBlur = 4;
    ink.lineCap = "round";

    const samples = Array.from({ length: 121 }, (_, i) => lerpSlashPose(s.keys, mixVal(s.start, s.end, i / 120)));
    for (const key of ["base", "tip"] as const) {
      const col = key === "tip" ? HOT : JADE;
      drawPolyline(
        ink,
        samples.map(p => p[key] as [number, number]),
        `${col}ce`,
        scale * 1.35,
        key === "tip" ? [] : [7 * scale, 5 * scale]
      );
      for (const k of s.keys) {
        drawCircle(ink, k[key], 3.2 * scale, "#10151e", col, 1.45 * scale);
      }
    }
    if (cur >= s.start && cur <= s.end) {
      drawPolyline(ink, [pose.base as [number, number], pose.tip as [number, number]], "#fff8e4", 1.7 * scale);
    }
    const g = gestureRef.current;
    if (g?.type === "draw") drawPolyline(ink, g.points, "#ffefd2", 2.4 * scale);
    if (g?.type === "pair") drawPolyline(ink, [g.a, g.b], "#ffefd2", 2.0 * scale);
    if (firstPointRef.current) drawCircle(ink, firstPointRef.current, 5 * scale, JADE, "#ffffff", scale);
    ink.restore();
  }, []);

  const paintStage = useCallback(() => {
    const artCanvas = artRef.current;
    const s = stateRef.current;
    if (!artCanvas || !s) return;
    const art = artCanvas.getContext("2d");
    if (!art) return;

    art.setTransform(1, 0, 0, 1, 0, (W - H) / 2);
    art.clearRect(0, (H - W) / 2, W, W);

    const cur = cursorRef.current;
    const drawActor = (f: number, opacity = 1) => {
      const c = fetchRefFrame(f, opacity !== 1);
      if (!c) return;
      art.globalAlpha = opacity;
      art.imageSmoothingEnabled = true;
      art.drawImage(c, (W - c.width) / 2, (H - c.height) / 2);
      art.globalAlpha = 1;
    };

    if (showRefRef.current) {
      if (onionRef.current && !playingRef.current) {
        drawActor(cur - 1, 0.18);
        drawActor(cur + 1, 0.18);
      }
      drawActor(cur);
    }

    if (showFXRef.current && activeBatchRef.current) {
      const entry = seekFrame(activeBatchRef.current, cur);
      if (entry) {
        const pcfg = pixelCfgRef.current;
        if (pcfg.enabled) {
          const palRgb = getActivePaletteRgb(pcfg);
          const proc = applyPixelPostProcess(entry.rgba, activeBatchRef.current.size, activeBatchRef.current.size, {
            targetSize: pcfg.size,
            paletteRgb: palRgb,
            dither: pcfg.dither,
            alphaCut: pcfg.alphaCut
          });
          const pixCanvas = makeCanvas(proc.width, proc.height);
          pixCanvas.getContext("2d")?.putImageData(toImageData(proc.rgba, proc.width, proc.height), 0, 0);
          art.imageSmoothingEnabled = false;
          art.drawImage(pixCanvas, 0, (H - W) / 2, W, W);
        } else {
          art.imageSmoothingEnabled = true;
          art.imageSmoothingQuality = "high";
          art.drawImage(entry.canvas, 0, (H - W) / 2, W, W);
        }
      }
    }

    drawControls();
  }, [drawControls, fetchRefFrame, getActivePaletteRgb, seekFrame]);

  const drawTimeline = useCallback(() => {
    const canvas = timelineRef.current;
    const s = stateRef.current;
    if (!canvas || !s) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w < 2 || h < 2) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const c = canvas.getContext("2d");
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);

    const total = slashTotalFrames(s);
    const span = Math.max(1, total - 1);
    const xOf = (f: number) => 9 + ((w - 18) * (f - 1)) / span;
    const slots = Math.max(4, Math.floor(w / 73));
    const slotW = (w - 18) / slots;
    const r = referenceRef.current;
    if (r?.video) r.want = [];

    for (let i = 0; i < slots; i++) {
      const a = 9 + slotW * i;
      const f = 1 + Math.round(((i + 0.5) * (total - 1)) / slots);
      c.fillStyle = "rgba(128,140,160,0.12)";
      c.fillRect(a, 22, slotW - 2, h - 46);
      if (!r || r.empty || r.missing || f > s.frames) continue;
      const idx = frameIdxOf(r, f);
      const thumb = r.thumbs.get(idx);
      if (!thumb) {
        if (r.video) r.want?.push(idx);
        else fetchRefFrame(f, true);
      }
      if (thumb) {
        const sc = Math.min((slotW - 2) / 100, (h - 46) / 68);
        c.drawImage(thumb, a + slotW / 2 - sc * 50, (h - 4) / 2 - 34 * sc, 100 * sc, 68 * sc);
      }
    }
    if (r?.want?.length) scheduleThumbs(r);

    // Base bar & active swing range
    c.fillStyle = "rgba(128,145,165,0.22)";
    c.fillRect(9, h - 20, w - 18, 13);
    c.fillStyle = "rgba(158, 255, 0, 0.25)";
    c.fillRect(xOf(s.start), h - 20, Math.max(2, xOf(s.end) - xOf(s.start)), 13);

    // Frame ruler ticks
    const step = Math.max(1, Math.ceil(((total - 1) * 41) / Math.max(1, w - 18)));
    c.font = "10.5px Consolas, monospace";
    c.fillStyle = "#98989a";
    c.textAlign = "center";
    for (let f = 1; f <= total; f += step) c.fillText(String(f), xOf(f), 15);

    // Keyframe diamonds
    const cur = cursorRef.current;
    for (const k of s.keys) {
      c.save();
      c.translate(xOf(k.f), h - 13.5);
      c.rotate(Math.PI / 4);
      c.fillStyle = k.f === cur ? "#ffffff" : JADE;
      c.fillRect(-3.3, -3.3, 6.6, 6.6);
      c.restore();
    }

    // Impact marker
    drawPolyline(c, [[xOf(s.impact), 19], [xOf(s.impact), h - 5]], HOT, 2, [4, 3]);
    drawCircle(c, [xOf(s.impact), h - 13.5], 4, HOT, HOT, 1);

    // Playhead
    drawPolyline(c, [[xOf(cur), 2], [xOf(cur), h - 2]], "#f8fffe", 1.5);
    c.fillStyle = "#9eff00";
    c.fillRect(xOf(cur) - 4, 2, 8, 5);
  }, [fetchRefFrame, scheduleThumbs]);

  paintRef.current = paintStage;
  drawTimelineRef.current = drawTimeline;

  // Compile WASM Scene when trajectory or material changes
  const invalidateScene = useCallback(
    (targetState: SlashState, immediate = false) => {
      if (launchTimerRef.current !== null) {
        window.clearTimeout(launchTimerRef.current);
        launchTimerRef.current = null;
      }
      slashFxPool.drop("warm");
      slashFxPool.drop("seek");
      activeBatchRef.current = null;
      revisionRef.current++;
      const id = revisionRef.current;
      setStatusMsg(t("slashfx.statusRendering"));
      setStatusBusy(true);
      paintRef.current();

      const compile = async () => {
        try {
          const scene: SlashScenePayload = {
            key: id,
            files: [buildSlashPathToml(targetState), buildSlashElementToml(targetState)]
          };
          const size = 416;
          const [box, factsBytes] = await Promise.all([
            queryFraming(scene, size),
            slashFxPool.ask("facts", [], { scene, rank: 0 })
          ]);
          if (id !== revisionRef.current) return;
          const facts = JSON.parse(dec.decode(factsBytes));
          setLookDefaults(facts.look || {});

          const batch: ActiveBatch = {
            scene,
            box,
            size,
            ready: new Map(),
            waiting: new Set()
          };
          activeBatchRef.current = batch;

          const cur = cursorRef.current;
          seekFrame(batch, cur);
          const count = Math.min(64, Math.ceil(slashLifeDuration(targetState) * targetState.fps));
          const list = Array.from({ length: count }, (_, i) => targetState.start + i + 1);
          list.sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur));
          for (const f of list) seekFrame(batch, f, true);

          if (cur <= targetState.start || slashFrameSeconds(targetState, cur) >= slashLifeDuration(targetState) || !showFXRef.current) {
            setStatusMsg(t("slashfx.statusReady"));
            setStatusBusy(false);
          }
          const frac = slashEase((targetState.impact - targetState.start) / (targetState.end - targetState.start));
          if (frac < 0.05 || frac > 0.95) {
            setHintText(t("slashfx.hintHitBoundary"));
          } else if (referenceRef.current.missing) {
            setHintText(t("slashfx.hintRefMissing"));
          } else {
            setHintText("");
          }
        } catch (err: any) {
          if (id === revisionRef.current) {
            stopPlayback();
            setHintText(String(err?.message || err));
            setStatusMsg(t("slashfx.statusCheckPath"));
            setStatusBusy(false);
          }
        }
      };

      launchTimerRef.current = window.setTimeout(() => {
        void compile();
      }, immediate ? 0 : 100);
    },
    [queryFraming, seekFrame, stopPlayback, t]
  );

  // Helper to commit a state change with undo checkpoint + WASM rebuild
  const commitModify = useCallback(
    (mutator: (draft: SlashState) => void, opts?: { immediate?: boolean; nextCursor?: number; skipCheckpoint?: boolean }) => {
      const curState = stateRef.current;
      if (!curState) return;
      stopPlayback();
      const prevJson = JSON.stringify(curState);
      const next: SlashState = structuredClone(curState);
      mutator(next);
      if (!opts?.skipCheckpoint) checkpoint(prevJson, next);
      stateRef.current = next;
      setSlashState(next);
      const total = slashTotalFrames(next);
      const nextCur = clampVal(Math.round(opts?.nextCursor ?? cursorRef.current), 1, total);
      cursorRef.current = nextCur;
      setCursor(nextCur);
      invalidateScene(next, opts?.immediate);
    },
    [checkpoint, invalidateScene, stopPlayback]
  );

  const undo = useCallback(() => {
    if (!pastRef.current.length || gestureRef.current || !stateRef.current) return;
    stopPlayback();
    futureRef.current.push(JSON.stringify(stateRef.current));
    const prevGreen = stateRef.current.green;
    const next: SlashState = JSON.parse(pastRef.current.pop()!);
    if (referenceRef.current.video) referenceRef.current.length = next.frames;
    if (next.green !== prevGreen) flushRef();
    stateRef.current = next;
    setSlashState(next);
    const total = slashTotalFrames(next);
    const clamped = clampVal(cursorRef.current, 1, total);
    cursorRef.current = clamped;
    setCursor(clamped);
    syncHistoryUI();
    invalidateScene(next);
  }, [flushRef, invalidateScene, stopPlayback, syncHistoryUI]);

  const redo = useCallback(() => {
    if (!futureRef.current.length || gestureRef.current || !stateRef.current) return;
    stopPlayback();
    pastRef.current.push(JSON.stringify(stateRef.current));
    const prevGreen = stateRef.current.green;
    const next: SlashState = JSON.parse(futureRef.current.pop()!);
    if (referenceRef.current.video) referenceRef.current.length = next.frames;
    if (next.green !== prevGreen) flushRef();
    stateRef.current = next;
    setSlashState(next);
    const total = slashTotalFrames(next);
    const clamped = clampVal(cursorRef.current, 1, total);
    cursorRef.current = clamped;
    setCursor(clamped);
    syncHistoryUI();
    invalidateScene(next);
  }, [flushRef, invalidateScene, stopPlayback, syncHistoryUI]);

  // Zoom & Pan helpers
  const applyZoom = useCallback(
    (z: number, point: [number, number] = [0, 0]) => {
      const clampedZ = clampVal(z, 1, 5);
      const world = worldRef.current;
      if (world) {
        const bounds: [number, number] = [world.clientWidth, world.clientHeight];
        panRef.current = [
          clampVal(
            point[0] - ((point[0] - panRef.current[0]) * clampedZ) / magnifyRef.current,
            -(bounds[0] * (clampedZ - 1)) / 2,
            (bounds[0] * (clampedZ - 1)) / 2
          ),
          clampVal(
            point[1] - ((point[1] - panRef.current[1]) * clampedZ) / magnifyRef.current,
            -(bounds[1] * (clampedZ - 1)) / 2,
            (bounds[1] * (clampedZ - 1)) / 2
          )
        ];
        magnifyRef.current = clampedZ;
        world.style.transform = `translate(${panRef.current[0]}px, ${panRef.current[1]}px) scale(${clampedZ})`;
        world.style.setProperty("--inv", String(1 / clampedZ));
        setZoomPct(Math.round(clampedZ * 100));
        drawControls();
      }
    },
    [drawControls]
  );

  // Boot WASM engine once on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setStatusMsg(t("slashfx.statusBooting"));
        setStatusBusy(true);
        const presets = await slashFxPool.ensureReady();
        if (cancelled) return;
        presetsRef.current = presets;
        const initial = createStockSlashState(presets) as SlashState;
        stateRef.current = initial;
        lastSavedRef.current = serializeSlashProject(initial);
        setSlashState(initial);
        cursorRef.current = initial.impact;
        setCursor(initial.impact);
        setReady(true);
        setHintText("");
        invalidateScene(initial, true);

        // Render 7 material preview thumbnails asynchronously
        const sweepToml = buildPresetPathToml(presets.paths.sweep);
        SLASH_ELEMENT_IDS.forEach((elId, idx) => {
          const elemToml = buildSlashElementToml(elementOfPreset(presets, elId));
          slashFxPool
            .ask("shot", [0.35, 160, 90, 1], {
              scene: { key: 50000000 + idx, files: [sweepToml, elemToml] },
              rank: 2
            })
            .then(pix => {
              if (cancelled) return;
              const canvas = matCanvasRefs.current[elId];
              if (!canvas) return;
              canvas.getContext("2d")?.putImageData(toImageData(new Uint8ClampedArray(pix.buffer), 160, 90), 0, 0);
            })
            .catch(() => {});
        });
      } catch (err: any) {
        if (!cancelled) {
          console.error("[slashfx] boot failed:", err);
          setStatusMsg(t("slashfx.statusBootFailed"));
          setStatusBusy(false);
          setHintText(String(err?.message || err));
        }
      }
    })();
    return () => {
      cancelled = true;
      stopPlayback();
      if (launchTimerRef.current !== null) window.clearTimeout(launchTimerRef.current);
    };
  }, [invalidateScene, stopPlayback, t]);

  // Repaint stage & timeline whenever visual state changes
  useEffect(() => {
    if (!active || !slashState) return;
    paintStage();
    drawTimeline();
  }, [active, slashState, cursor, mode, showFX, showGuide, showRef, onion, playing, pixelCfg, paintStage, drawTimeline]);

  // Resize observer for stage world aspect ratio & timeline redraw
  useEffect(() => {
    const stage = stageRef.current;
    const world = worldRef.current;
    if (!stage || !world) return;
    const fitStage = () => {
      const rect = stage.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      const w = Math.min(rect.width - 24, (rect.height - 24) * 1.38);
      world.style.width = `${Math.max(120, w)}px`;
      world.style.height = `${Math.max(80, (Math.max(120, w) * H) / W)}px`;
      applyZoom(magnifyRef.current);
      paintRef.current();
      drawTimelineRef.current();
    };
    const ro = new ResizeObserver(fitStage);
    ro.observe(stage);
    fitStage();
    return () => ro.disconnect();
  }, [active, applyZoom]);

  // Playback RAF loop
  const togglePlay = useCallback(() => {
    if (gestureRef.current || !stateRef.current) return;
    if (playingRef.current) {
      stopPlayback();
      paintRef.current();
      return;
    }
    const total = slashTotalFrames(stateRef.current);
    if (cursorRef.current >= total) {
      cursorRef.current = 1;
      setCursor(1);
    }
    firstPointRef.current = null;
    setHintText("");
    playingRef.current = true;
    setPlaying(true);

    let prevMs = performance.now();
    let carry = 0;

    const tick = (now: number) => {
      if (!playingRef.current || !stateRef.current) return;
      const s = stateRef.current;
      const tot = slashTotalFrames(s);
      carry += Math.min(0.15, (now - prevMs) / 1000) * s.fps * speedRef.current;
      prevMs = now;
      if (carry >= 1) {
        const next = (cursorRef.current % tot) + 1;
        const r = referenceRef.current;
        const refOK = !showRefRef.current || r.empty || r.missing || Boolean(fetchRefFrame(next));
        const fxOK =
          !showFXRef.current ||
          next <= s.start ||
          slashFrameSeconds(s, next) >= slashLifeDuration(s) ||
          Boolean(activeBatchRef.current && seekFrame(activeBatchRef.current, next));
        if (refOK && fxOK) {
          cursorRef.current = next;
          carry = Math.min(0.99, carry - 1);
          setCursor(next);
          paintRef.current();
          drawTimelineRef.current();
        } else {
          carry = 1;
        }
      }
      playRafRef.current = requestAnimationFrame(tick);
    };
    playRafRef.current = requestAnimationFrame(tick);
  }, [fetchRefFrame, seekFrame, stopPlayback]);

  // Interval update helper (start / impact / end / fps)
  const applyIntervalChange = useCallback(
    (field: "start" | "impact" | "end" | "fps", value: number) => {
      if (!Number.isFinite(value)) return;
      let nextCur: number | undefined;
      commitModify(draft => {
        let start = draft.start;
        let end = draft.end;
        const width = end - start;
        if (field === "fps") {
          draft.fps = clampVal(Math.round(value), 1, 120);
          if (referenceRef.current.video) {
            const len = clampVal(Math.ceil(referenceRef.current.video.duration * draft.fps), 3, 3600);
            draft.frames = len;
            referenceRef.current.length = len;
            end = Math.min(draft.frames, end);
            start = Math.min(start, end - 2);
            flushRef();
          }
        } else if (field === "start") {
          start = clampVal(Math.round(value), 1, draft.frames - 2);
          if (start > end - 2) end = Math.min(draft.frames, start + width);
        } else if (field === "end") {
          end = clampVal(Math.round(value), 3, draft.frames);
          if (end < start + 2) start = Math.max(1, end - width);
        }
        if (start !== draft.start || end !== draft.end) {
          draft.keys = spreadSlashKeys(draft.keys, start, end) as SlashKey[];
          draft.impact = clampVal(
            start + Math.round(((end - start) * (draft.impact - draft.start)) / Math.max(1, draft.end - draft.start)),
            start + 1,
            end - 1
          );
          draft.start = start;
          draft.end = end;
          nextCur = clampVal(cursorRef.current, start, end);
        }
        if (field === "impact") {
          draft.impact = clampVal(Math.round(value), start + 1, end - 1);
          nextCur = draft.impact;
        }
      }, { nextCursor: nextCur });
    },
    [commitModify, flushRef]
  );

  // Keyboard shortcuts strictly scoped when SlashFX section is active
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (atlasModalOpen || helpOpen || spriteExportOpen || gestureRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) return;

      const s = stateRef.current;
      if (!s) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();

      if (mod) {
        if (k === "z") {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
        } else if (k === "y") {
          e.preventDefault();
          redo();
        } else if (k === "s") {
          e.preventDefault();
          const json = serializeSlashProject(s);
          lastSavedRef.current = json;
          void deliverExport(new Blob([json], { type: "application/json" }), `SlashFX_${s.element}.json`, t("slashfx.labelProject"));
        }
        return;
      }

      if (k === " ") {
        e.preventDefault();
        togglePlay();
      } else if (k === "arrowleft") {
        e.preventDefault();
        stopPlayback();
        firstPointRef.current = null;
        setCursor(c => clampVal(c - 1, 1, slashTotalFrames(s)));
      } else if (k === "arrowright") {
        e.preventDefault();
        stopPlayback();
        firstPointRef.current = null;
        setCursor(c => clampVal(c + 1, 1, slashTotalFrames(s)));
      } else if (k === "delete") {
        const cur = cursorRef.current;
        if (cur !== s.start && cur !== s.end && s.keys.some(item => item.f === cur)) {
          e.preventDefault();
          commitModify(d => {
            d.keys = d.keys.filter(item => item.f !== cur);
          });
        }
      } else if (k === "h") {
        e.preventDefault();
        if (modeRef.current !== "edit") setMode("edit");
        setShowGuide(v => !v);
      } else if (k === "g") {
        e.preventDefault();
        setShowFX(v => !v);
      } else if (k === "i") {
        e.preventDefault();
        applyIntervalChange("start", cursorRef.current);
      } else if (k === "o") {
        e.preventDefault();
        applyIntervalChange("end", cursorRef.current);
      } else if (k === "escape") {
        e.preventDefault();
        firstPointRef.current = null;
        setMode("edit");
      } else if (k === "p") {
        e.preventDefault();
        firstPointRef.current = null;
        setShowGuide(true);
        stopPlayback();
        setMode("draw");
      } else if (k === "v") {
        e.preventDefault();
        firstPointRef.current = null;
        setShowGuide(true);
        stopPlayback();
        setMode("edit");
      } else if (k === "k") {
        e.preventDefault();
        firstPointRef.current = null;
        setShowGuide(true);
        stopPlayback();
        setMode("pair");
      } else if (e.key === "?") {
        e.preventDefault();
        stopPlayback();
        setHelpOpen(true);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, applyIntervalChange, atlasModalOpen, commitModify, deliverExport, helpOpen, redo, spriteExportOpen, stopPlayback, t, togglePlay, undo]);

  // Pointer helpers for stage canvas and base/tip handles
  const localPoint = (e: React.PointerEvent): [number, number] => {
    const rect = guideRef.current!.getBoundingClientRect();
    return clampStageXY(((e.clientX - rect.left) * W) / rect.width, ((e.clientY - rect.top) * H) / rect.height) as [number, number];
  };

  const beginPointer = (e: React.PointerEvent, source: "guide" | "base" | "tip") => {
    const s = stateRef.current;
    if (!s || e.button !== 0 || gestureRef.current || !e.isPrimary) return;
    const p = localPoint(e);
    stopPlayback();
    setHintText("");
    setShowGuide(true);
    const type = source === "guide" ? modeRef.current : "handle";

    let cur = cursorRef.current;
    if (type === "edit") {
      const rectW = Math.max(1, guideRef.current!.clientWidth);
      let best = (16 * W) / rectW;
      let pick: [number, "tip" | "base"] | null = null;
      for (const k of s.keys) {
        for (const part of ["tip", "base"] as const) {
          const d = pointGap(p, k[part]);
          if (d < best) {
            best = d;
            pick = [k.f, part];
          }
        }
      }
      if (!pick) {
        paintRef.current();
        return;
      }
      cur = pick[0];
      cursorRef.current = cur;
      setCursor(cur);
      focusKeyRef.current = pick[1];
    }

    if (type === "pair" && (cur < s.start || cur > s.end)) {
      setHintText(t("slashfx.hintSelectRangeFrame"));
      return;
    }

    const pose = lerpSlashPose(s.keys, cur);
    const part: "base" | "tip" = source === "guide" ? focusKeyRef.current : source;
    gestureRef.current = {
      type,
      id: e.pointerId,
      before: JSON.stringify(s),
      points: [p] as Array<[number, number]>,
      a: firstPointRef.current || p,
      b: p,
      part,
      offset: [pose[part][0] - p[0], pose[part][1] - p[1]],
      oldCursor: cur
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    paintRef.current();
  };

  const movePointer = (e: React.PointerEvent) => {
    const g = gestureRef.current;
    const s = stateRef.current;
    if (!g || !s || g.id !== e.pointerId) return;
    const p = localPoint(e);
    g.b = p;
    if (g.type === "draw") {
      if (pointGap(g.points[g.points.length - 1], p) > 2) g.points.push(p);
    } else if (g.type !== "pair") {
      const pose = lerpSlashPose(s.keys, cursorRef.current);
      pose[g.part] = clampStageXY(p[0] + g.offset[0], p[1] + g.offset[1]);
      const next: SlashState = { ...s, keys: putSlashKey(s.keys, pose) as SlashKey[] };
      stateRef.current = next;
      setSlashState(next);
    }
    drawControls();
  };

  const finishPointer = (e: React.PointerEvent, cancel = false) => {
    const g = gestureRef.current;
    if (!g || e.pointerId !== g.id) return;
    if (!cancel) movePointer(e);
    gestureRef.current = null;

    if (cancel) {
      const restored: SlashState = JSON.parse(g.before);
      stateRef.current = restored;
      setSlashState(restored);
      cursorRef.current = g.oldCursor;
      setCursor(g.oldCursor);
      firstPointRef.current = null;
      paintRef.current();
      return;
    }

    const curState = stateRef.current;
    if (!curState) return;
    const next: SlashState = structuredClone(curState);
    let nextCur = cursorRef.current;

    if (g.type === "draw") {
      const keys = keysFromStroke(g.points, next.keys, next.start, next.end);
      if (!keys) {
        setHintText(t("slashfx.hintDrawFullArc"));
        paintRef.current();
        return;
      }
      next.keys = keys as SlashKey[];
      nextCur = next.impact;
    } else if (g.type === "pair") {
      if (pointGap(g.a, g.b) < 10) {
        firstPointRef.current = g.a;
        setHintText(t("slashfx.hintBaseSelected"));
        paintRef.current();
        return;
      }
      next.keys = putSlashKey(next.keys, { f: cursorRef.current, base: g.a, tip: g.b }) as SlashKey[];
      firstPointRef.current = null;
    }

    checkpoint(g.before, next);
    stateRef.current = next;
    setSlashState(next);
    cursorRef.current = nextCur;
    setCursor(nextCur);
    invalidateScene(next);
  };

  const handleNudge = (part: "base" | "tip", e: React.KeyboardEvent) => {
    if (!e.key.startsWith("Arrow") || !stateRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 10 : 1;
    const dx = step * ((e.key === "ArrowRight" ? 1 : 0) - (e.key === "ArrowLeft" ? 1 : 0));
    const dy = step * ((e.key === "ArrowDown" ? 1 : 0) - (e.key === "ArrowUp" ? 1 : 0));
    commitModify(draft => {
      const p = lerpSlashPose(draft.keys, cursorRef.current);
      p[part] = clampStageXY(p[part][0] + dx, p[part][1] + dy);
      draft.keys = putSlashKey(draft.keys, p) as SlashKey[];
    });
    const pose = lerpSlashPose(stateRef.current.keys, cursorRef.current);
    setHintText(`${part === "base" ? t("slashfx.base") : t("slashfx.tip")}  ${Math.round(pose[part][0])}, ${Math.round(pose[part][1])}`);
  };

  // Stage wheel zoom & middle-mouse pan
  const onStageWheel = (e: React.WheelEvent) => {
    if (gestureRef.current || !stageRef.current) return;
    e.preventDefault();
    const rect = stageRef.current.getBoundingClientRect();
    applyZoom(magnifyRef.current * (e.deltaY < 0 ? 1.2 : 1 / 1.2), [
      e.clientX - rect.left - rect.width / 2,
      e.clientY - rect.top - rect.height / 2
    ]);
  };

  const onStagePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 1 || gestureRef.current) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    panningRef.current = [e.clientX - panRef.current[0], e.clientY - panRef.current[1]];
  };

  const onStagePointerMove = (e: React.PointerEvent) => {
    if (!panningRef.current) return;
    panRef.current = [e.clientX - panningRef.current[0], e.clientY - panningRef.current[1]];
    applyZoom(magnifyRef.current);
  };

  const onStagePointerUp = () => {
    panningRef.current = null;
  };

  // Timeline scrub
  const scrubTimeline = (e: React.PointerEvent) => {
    const canvas = timelineRef.current;
    const s = stateRef.current;
    if (!canvas || !s) return;
    const rect = canvas.getBoundingClientRect();
    const span = Math.max(1, slashTotalFrames(s) - 1);
    const f = clampVal(1 + Math.round(((e.clientX - rect.left - 9) * span) / Math.max(1, rect.width - 18)), 1, slashTotalFrames(s));
    stopPlayback();
    firstPointRef.current = null;
    cursorRef.current = f;
    setCursor(f);
  };

  // Reference media import (single image / sequence / video)
  const importMediaFiles = useCallback(
    async (fileList: File[]) => {
      const s = stateRef.current;
      if (!s || !fileList.length) return;
      stopPlayback();
      try {
        const files = [...fileList].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        if (files.length > 900 || files.length === 2) {
          throw new Error(t("slashfx.errMediaCount"));
        }
        const id = `${files[0].name} · ${files.length} · ${files.reduce((n, f) => n + f.size, 0)}`;
        const isRelink = s.ref === id;
        const fps = isRelink ? s.fps : 24;
        let nextRef: RefMedia;

        if (files[0].type.startsWith("video/") && files.length === 1) {
          const v = document.createElement("video");
          v.muted = true;
          v.playsInline = true;
          v.preload = "auto";
          const url = URL.createObjectURL(files[0]);
          try {
            await new Promise<void>((ok, fail) => {
              v.onloadeddata = () => ok();
              v.onerror = () => fail(new Error(t("slashfx.errVideoDecode")));
              v.src = url;
            });
            if (!Number.isFinite(v.duration) || v.duration * fps < 2) {
              throw new Error(t("slashfx.errVideoShort"));
            }
          } catch (err) {
            URL.revokeObjectURL(url);
            throw err;
          }
          nextRef = {
            video: v,
            ref: id,
            length: Math.min(3600, Math.ceil(v.duration * fps)),
            title: files[0].name,
            cache: new Map(),
            pending: new Set(),
            thumbs: new Map()
          };
        } else {
          if (files.some(f => !f.type.startsWith("image/"))) {
            throw new Error(t("slashfx.errMediaType"));
          }
          const im = new Image();
          const probeUrl = URL.createObjectURL(files[0]);
          im.src = probeUrl;
          try {
            await im.decode();
          } finally {
            URL.revokeObjectURL(probeUrl);
          }
          nextRef = {
            urls: files.map(f => URL.createObjectURL(f)),
            ref: id,
            length: files.length,
            title: files[0].name + (files.length === 1 ? "" : ` · ${files.length} F`),
            cache: new Map(),
            pending: new Set(),
            thumbs: new Map()
          };
        }

        if (isRelink) {
          replaceRef(nextRef);
          setShowRef(true);
          invalidateScene(s, true);
          setHintText(t("slashfx.hintRefRelinked"));
          return;
        }

        const count = nextRef.length === 1 ? 24 : nextRef.length;
        const end = Math.min(13, count);
        const nextState: SlashState = {
          ...structuredClone(s),
          fps,
          green: false,
          frames: count,
          ref: id,
          start: 1,
          end,
          impact: 1 + Math.round((end - 1) * 0.65),
          keys: spreadSlashKeys(s.keys, 1, end) as SlashKey[]
        };
        pastRef.current = [];
        futureRef.current = [];
        syncHistoryUI();
        replaceRef(nextRef);
        setShowRef(true);
        setShowFX(true);
        setOnion(false);
        applyZoom(1);
        stateRef.current = nextState;
        setSlashState(nextState);
        cursorRef.current = nextState.impact;
        setCursor(nextState.impact);
        lastSavedRef.current = serializeSlashProject(nextState);
        invalidateScene(nextState, true);
        setHintText(nextRef.video ? t("slashfx.hintVideoImported") : t("slashfx.hintImageImported"));
      } catch (err: any) {
        setHintText(`${t("slashfx.hintImportFailed")} · ${String(err?.message || err)}`);
      }
    },
    [applyZoom, invalidateScene, replaceRef, stopPlayback, syncHistoryUI, t]
  );

  // Load saved SlashFX project JSON
  const handleLoadProjectFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !presetsRef.current) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.format !== SLASH_PROJECT_FORMAT) {
        throw new Error(t("slashfx.errInvalidProject"));
      }
      const next = validateSlashProject(data.motion, presetsRef.current) as SlashState;
      const curRef = referenceRef.current;
      const nextRef: RefMedia =
        next.ref === "demo"
          ? emptyRefMedia(t("slashfx.emptyRefTitle"))
          : curRef.ref === next.ref && !curRef.missing
            ? curRef
            : {
                ref: next.ref,
                title: `${t("slashfx.relinkPrefix")} · ${next.ref}`,
                missing: true,
                length: next.frames,
                cache: new Map<number, HTMLCanvasElement>(),
                pending: new Set<number>(),
                thumbs: new Map<number, HTMLCanvasElement>()
              };
      if (nextRef.video) nextRef.length = next.frames;
      pastRef.current = [];
      futureRef.current = [];
      syncHistoryUI();
      if (nextRef !== curRef) replaceRef(nextRef);
      else flushRef();
      setShowRef(true);
      setShowFX(true);
      setOnion(false);
      applyZoom(1);
      stateRef.current = next;
      setSlashState(next);
      cursorRef.current = next.impact;
      setCursor(next.impact);
      lastSavedRef.current = serializeSlashProject(next);
      invalidateScene(next, true);
      showToast(t("slashfx.toastProjectLoaded", { name: file.name }));
    } catch (err: any) {
      setHintText(`${t("slashfx.hintLoadFailed")} · ${String(err?.message || err)}`);
    }
  };

  // Original SlashFX Flipbook Atlas ZIP Bake
  const bakeAtlasZip = async () => {
    const s = stateRef.current;
    if (!s || atlasBaking) return;
    setAtlasBaking(true);
    setAtlasReadyBlob(null);
    setAtlasReport(t("slashfx.atlasRendering"));
    setAtlasPreviewVisible(true);

    try {
      const snap = structuredClone(s);
      const size = atlasCell;
      const grid = atlasGrid;
      const straight = atlasStraight;
      const count = grid * grid;
      const side = size * grid;
      const shape = [size, size, grid, grid];
      const rgba = new Uint8Array(side * side * 4);
      const scene: SlashScenePayload = {
        key: slashFxPool.nextSerial() + 100000000,
        files: [buildSlashPathToml(snap), buildSlashElementToml(snap)]
      };
      const box = await queryFraming(scene, size);
      const pcfg = pixelCfgRef.current;
      const palRgb = pcfg.enabled ? getActivePaletteRgb(pcfg) : null;

      let readyCount = 0;
      let litPixels = 0;
      const sheetCtx = sheetRef.current?.getContext("2d");
      sheetCtx?.clearRect(0, 0, 640, 640);

      await Promise.all(
        Array.from({ length: count }, async (_, i) => {
          const cell = await slashFxPool.ask("cell", [...shape, straight, false, ...box, i], { scene, rank: 1 });
          let finalCell = new Uint8ClampedArray(cell.buffer);

          if (pcfg.enabled) {
            const proc = applyPixelPostProcess(finalCell, size, size, {
              targetSize: Math.min(size, pcfg.size),
              paletteRgb: palRgb,
              dither: pcfg.dither,
              alphaCut: pcfg.alphaCut
            });
            // Nearest-neighbor upscale back to cell size so grid layout stays exact
            const tmp = makeCanvas(proc.width, proc.height);
            tmp.getContext("2d")?.putImageData(toImageData(proc.rgba, proc.width, proc.height), 0, 0);
            const up = makeCanvas(size, size);
            const upCtx = up.getContext("2d")!;
            upCtx.imageSmoothingEnabled = false;
            upCtx.drawImage(tmp, 0, 0, size, size);
            finalCell = upCtx.getImageData(0, 0, size, size).data;
          }

          const gx = i % grid;
          const gy = Math.floor(i / grid);
          for (let row = 0; row < size; row++) {
            rgba.set(finalCell.subarray(row * size * 4, (row + 1) * size * 4), ((gy * size + row) * side + gx * size) * 4);
          }

          const previewBytes = new Uint8ClampedArray(finalCell);
          for (let k = 0; k < previewBytes.length; k += 4) {
            if (previewBytes[k] + previewBytes[k + 1] + previewBytes[k + 2] > 20) litPixels++;
            if (!straight) previewBytes[k + 3] = 255;
          }

          if (sheetCtx) {
            const c = makeCanvas(size, size);
            c.getContext("2d")?.putImageData(new ImageData(previewBytes, size, size), 0, 0);
            sheetCtx.imageSmoothingEnabled = !pcfg.enabled;
            sheetCtx.drawImage(c, (gx * 640) / grid, (gy * 640) / grid, 640 / grid, 640 / grid);
          }
          readyCount++;
          setAtlasReport(`${t("slashfx.atlasRendering")}  ${readyCount} / ${count}`);
        })
      );

      if (!litPixels) throw new Error(t("slashfx.errEmptyAtlas"));
      setAtlasReport(t("slashfx.atlasPacking"));

      const [png, info] = await Promise.all([
        slashFxPool.ask("png", [side, side], { bytes: rgba }),
        slashFxPool.ask("info", [...shape, straight, false, ...box], { scene })
      ]);
      if (!png.length) throw new Error(t("slashfx.errPngEncode"));

      const meta = JSON.parse(dec.decode(info));
      meta.editor = {
        origin: "top-left",
        stage: [W, H],
        cell_rect_in_stage: [0, (H - W) / 2, W, W],
        start_frame: snap.start,
        requested_hit_frame: snap.impact,
        source_fps: snap.fps,
        frame_offset_seconds: 0.5 / meta.fps,
        pixelized: pcfg.enabled ? { size: pcfg.size, paletteId: pcfg.paletteId || null, dither: pcfg.dither } : false
      };

      const zipBytes = buildZipUint8Array([
        ["flipbook.png", png],
        ["flipbook.json", enc.encode(JSON.stringify(meta, null, 2))],
        ["motion.json", enc.encode(serializeSlashProject(snap))],
        ["path.toml", enc.encode(scene.files[0])],
        ["element.toml", enc.encode(scene.files[1])]
      ]);
      const archive = new Blob([zipBytes.slice().buffer], { type: "application/zip" });
      const filename = `SlashFX_${snap.element}_${pcfg.enabled ? `pix${pcfg.size}_` : ""}custom.zip`;
      setAtlasReadyBlob({ blob: archive, filename });
      setAtlasReport(`${side} × ${side}  /  ${count} F  /  ${(archive.size / 1048576).toFixed(2)} MB`);
    } catch (err: any) {
      setAtlasReport(String(err?.message || err));
    } finally {
      setAtlasBaking(false);
    }
  };

  // Bridge 1: Bake active SlashFX clip -> Open Anormal VFX Studio SpriteExportModal
  const handleOpenSpriteStudio = async () => {
    const s = stateRef.current;
    if (!s || bakingSpriteClip) return;
    stopPlayback();
    setBakingSpriteClip(true);
    setStatusMsg(t("slashfx.statusBakingSprite"));
    setStatusBusy(true);

    try {
      const pcfg = pixelCfgRef.current;
      const palRgb = pcfg.enabled ? getActivePaletteRgb(pcfg) : null;
      const renderSize = pcfg.enabled ? 256 : 256;
      const outSize = pcfg.enabled ? pcfg.size : renderSize;
      const scene: SlashScenePayload = {
        key: slashFxPool.nextSerial() + 200000000,
        files: [buildSlashPathToml(s), buildSlashElementToml(s)]
      };
      const box = await queryFraming(scene, renderSize);

      const totalLifeFrames = Math.max(4, Math.min(64, Math.ceil(slashLifeDuration(s) * s.fps)));
      const emptyBack = new Uint8ClampedArray(outSize * outSize * 4);

      const frames = await Promise.all(
        Array.from({ length: totalLifeFrames }, async (_, idx) => {
          const u = (idx + 0.5) / totalLifeFrames;
          const k = clampVal(Math.round(u * 399.5 - 0.5), 0, 398);
          const cell = await slashFxPool.ask("cell", [renderSize, renderSize, 20, 20, true, false, ...box, k], {
            scene,
            rank: 1
          });
          const rawRgba = new Uint8ClampedArray(cell.buffer);
          if (pcfg.enabled) {
            const proc = applyPixelPostProcess(rawRgba, renderSize, renderSize, {
              targetSize: outSize,
              paletteRgb: palRgb,
              dither: pcfg.dither,
              alphaCut: pcfg.alphaCut
            });
            return { front: proc.rgba, back: emptyBack };
          }
          return { front: rawRgba, back: emptyBack };
        })
      );

      setSpriteExportClip({
        width: outSize,
        height: outSize,
        frameCount: totalLifeFrames,
        fps: s.fps,
        frames
      });
      setSpriteExportOpen(true);
    } catch (err: any) {
      showToast(`${t("slashfx.toastBakeFailed")}: ${String(err?.message || err)}`);
    } finally {
      setBakingSpriteClip(false);
      setStatusMsg(t("slashfx.statusReady"));
      setStatusBusy(false);
    }
  };

  // Bridge 2: Send SlashFX trajectory to Anormal 2D Node Workbench as a pre-wired Ribbon node
  const handleSendToWorkbench = () => {
    const s = stateRef.current;
    if (!s) return;
    stopPlayback();
    const st = useStudioStore.getState();
    const activeTab = st.tabs.find(tb => tb.path === st.activePath);
    const stageW = activeTab?.file?.stage?.width || 128;
    const stageH = activeTab?.file?.stage?.height || 128;
    const ribbonSpec = convertSlashToRibbonNodeData(s, stageW, stageH);
    importSlashTrajectoryToWorkbench({
      ...ribbonSpec,
      label: `SlashFX ${t(`slashfx.elements.${s.element}`)}`
    });
  };

  const totalFrames = slashState ? slashTotalFrames(slashState) : 24;
  const currentPose = slashState ? lerpSlashPose(slashState.keys, cursor) : null;
  const inRange = Boolean(slashState && cursor >= slashState.start && cursor <= slashState.end);
  const currentKeyExists = Boolean(slashState && slashState.keys.some(k => k.f === cursor));
  const showHandles = Boolean(slashState && !playing && (showGuide || gestureRef.current || firstPointRef.current) && mode === "edit" && inRange);

  return (
    <div className="sfx-root">
      {/* Top Studio Header */}
      <header className="sfx-topbar">
        <div className="sfx-brand">
          <span className="sfx-brand-badge">
            <Swords size={14} />
          </span>
          <span>SlashFX</span>
          <span className="sfx-brand-sub">{t("slashfx.subtitle")}</span>
        </div>

        <div className="sfx-top-actions">
          <button
            type="button"
            className="v2-btn"
            onClick={() => {
              if (!presetsRef.current) return;
              const next = createStockSlashState(presetsRef.current) as SlashState;
              pastRef.current = [];
              futureRef.current = [];
              syncHistoryUI();
              replaceRef(emptyRefMedia(t("slashfx.emptyRefTitle")));
              setShowRef(true);
              setShowFX(true);
              setOnion(false);
              applyZoom(1);
              stateRef.current = next;
              setSlashState(next);
              cursorRef.current = next.impact;
              setCursor(next.impact);
              lastSavedRef.current = serializeSlashProject(next);
              invalidateScene(next, true);
            }}
          >
            <RotateCcw size={12} />
            <span>{t("slashfx.resetDemo")}</span>
          </button>

          <button type="button" className="v2-btn" onClick={() => projInputRef.current?.click()}>
            <FolderOpen size={12} />
            <span>{t("slashfx.loadProject")}</span>
          </button>

          <button
            type="button"
            className="v2-btn"
            disabled={!slashState}
            onClick={() => {
              if (!slashState) return;
              const json = serializeSlashProject(slashState);
              lastSavedRef.current = json;
              void deliverExport(new Blob([json], { type: "application/json" }), `SlashFX_${slashState.element}.json`, t("slashfx.labelProject"));
            }}
          >
            <Save size={12} />
            <span>{t("slashfx.saveProject")}</span>
          </button>

          <span className="sfx-sep" />

          <button
            type="button"
            className="v2-btn"
            disabled={!slashState}
            onClick={handleSendToWorkbench}
            title={t("slashfx.sendToWorkbenchHint")}
          >
            <Send size={12} />
            <span>{t("slashfx.sendToWorkbench")}</span>
          </button>

          <button
            type="button"
            className="v2-btn"
            disabled={!slashState || bakingSpriteClip}
            onClick={handleOpenSpriteStudio}
            title={t("slashfx.openSpriteExportHint")}
          >
            <Grid size={12} />
            <span>{bakingSpriteClip ? t("slashfx.baking") : t("slashfx.openSpriteExport")}</span>
          </button>

          <button
            type="button"
            className="v2-btn primary"
            disabled={!slashState}
            onClick={() => {
              stopPlayback();
              setAtlasReport(t("slashfx.atlasDefaultReport"));
              setAtlasPreviewVisible(false);
              setAtlasReadyBlob(null);
              setAtlasModalOpen(true);
            }}
          >
            <Download size={12} />
            <span>{t("slashfx.exportAtlas")}</span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="sfx-main">
        {/* Left: Toolbar + Stage + Transport + Filmstrip */}
        <section className="sfx-left">
          <div className="sfx-toolstrip">
            <div className="sfx-group">
              <div className="sfx-seg" role="group">
                <button
                  type="button"
                  className={`sfx-seg-btn ${mode === "edit" ? "active" : ""}`}
                  onClick={() => {
                    firstPointRef.current = null;
                    setShowGuide(true);
                    stopPlayback();
                    setMode("edit");
                  }}
                  title={t("slashfx.toolEditTitle")}
                >
                  <MousePointer2 size={12} />
                  <span>{t("slashfx.toolEdit")}</span>
                </button>
                <button
                  type="button"
                  className={`sfx-seg-btn ${mode === "draw" ? "active" : ""}`}
                  onClick={() => {
                    firstPointRef.current = null;
                    setShowGuide(true);
                    stopPlayback();
                    setMode("draw");
                  }}
                  title={t("slashfx.toolDrawTitle")}
                >
                  <PenTool size={12} />
                  <span>{t("slashfx.toolDraw")}</span>
                </button>
                <button
                  type="button"
                  className={`sfx-seg-btn ${mode === "pair" ? "active" : ""}`}
                  onClick={() => {
                    firstPointRef.current = null;
                    setShowGuide(true);
                    stopPlayback();
                    setMode("pair");
                  }}
                  title={t("slashfx.toolPairTitle")}
                >
                  <Sword size={12} />
                  <span>{t("slashfx.toolPair")}</span>
                </button>
              </div>
            </div>

            <div className="sfx-group">
              <button
                type="button"
                className={`v2-btn ${pixelCfg.enabled ? "active" : ""}`}
                onClick={() => setPixelCfg(p => ({ ...p, enabled: !p.enabled }))}
                title={t("slashfx.pixelToggleHint")}
              >
                <Grid size={12} />
                <span>{pixelCfg.enabled ? `${t("slashfx.pixelOn")} ${pixelCfg.size}px` : t("slashfx.pixelMode")}</span>
              </button>

              <span className="sfx-sep" />

              <button type="button" className="v2-btn icon" disabled={!historyCounts.past} onClick={undo} title={`${t("common.undo")} (Ctrl+Z)`}>
                <Undo2 size={13} />
              </button>
              <button type="button" className="v2-btn icon" disabled={!historyCounts.future} onClick={redo} title={`${t("common.redo")} (Ctrl+Y)`}>
                <Redo2 size={13} />
              </button>

              <span className="sfx-sep" />

              <button
                type="button"
                className={`v2-btn ${showGuide ? "active" : ""}`}
                onClick={() => {
                  if (mode !== "edit") setMode("edit");
                  setShowGuide(v => !v);
                }}
                title={t("slashfx.toggleGuideHint")}
              >
                <Spline size={12} />
                <span>{t("slashfx.toggleGuide")}</span>
              </button>
              <button
                type="button"
                className={`v2-btn ${showFX ? "active" : ""}`}
                onClick={() => setShowFX(v => !v)}
                title={t("slashfx.toggleFxHint")}
              >
                <Sparkles size={12} />
                <span>{t("slashfx.toggleFx")}</span>
              </button>
            </div>
          </div>

          {/* Interactive 1440x960 Side-View Stage */}
          <div
            ref={stageRef}
            className={`sfx-stage ${dropActive ? "drop" : ""}`}
            onWheel={onStageWheel}
            onPointerDown={onStagePointerDown}
            onPointerMove={onStagePointerMove}
            onPointerUp={onStagePointerUp}
            onLostPointerCapture={onStagePointerUp}
            onDragOver={e => {
              e.preventDefault();
              setDropActive(true);
            }}
            onDragLeave={e => {
              e.preventDefault();
              setDropActive(false);
            }}
            onDrop={e => {
              e.preventDefault();
              setDropActive(false);
              if (e.dataTransfer.files.length) void importMediaFiles([...e.dataTransfer.files]);
            }}
          >
            <div ref={worldRef} className="sfx-world">
              <canvas ref={artRef} className="sfx-art-canvas" width={W} height={W} />
              <canvas
                ref={guideRef}
                className={`sfx-guide-canvas ${mode === "edit" ? "edit-mode" : ""}`}
                width={W}
                height={H}
                tabIndex={0}
                onPointerDown={e => beginPointer(e, "guide")}
                onPointerMove={movePointer}
                onPointerUp={e => finishPointer(e, false)}
                onPointerCancel={e => finishPointer(e, true)}
                onLostPointerCapture={e => finishPointer(e, true)}
              />
              {showHandles && currentPose && (
                <>
                  <button
                    type="button"
                    className="sfx-handle base"
                    style={{ left: `${(currentPose.base[0] * 100) / W}%`, top: `${(currentPose.base[1] * 100) / H}%` }}
                    title={t("slashfx.baseHandleTitle")}
                    onPointerDown={e => beginPointer(e, "base")}
                    onPointerMove={movePointer}
                    onPointerUp={e => finishPointer(e, false)}
                    onPointerCancel={e => finishPointer(e, true)}
                    onLostPointerCapture={e => finishPointer(e, true)}
                    onKeyDown={e => handleNudge("base", e)}
                  />
                  <button
                    type="button"
                    className="sfx-handle tip"
                    style={{ left: `${(currentPose.tip[0] * 100) / W}%`, top: `${(currentPose.tip[1] * 100) / H}%` }}
                    title={t("slashfx.tipHandleTitle")}
                    onPointerDown={e => beginPointer(e, "tip")}
                    onPointerMove={movePointer}
                    onPointerUp={e => finishPointer(e, false)}
                    onPointerCancel={e => finishPointer(e, true)}
                    onLostPointerCapture={e => finishPointer(e, true)}
                    onKeyDown={e => handleNudge("tip", e)}
                  />
                </>
              )}
            </div>

            <div className="sfx-hud-top">
              <span className="sfx-pill">{assetTitle}</span>
              <span className="sfx-pill mono">
                {String(cursor).padStart(3, "0")} / {String(totalFrames).padStart(3, "0")} F
              </span>
            </div>

            <div className="sfx-hud-bottom-left">
              <span className="sfx-pill">
                <span className="sfx-dot-base" /> {t("slashfx.base")}
                <span className="sfx-dot-tip" style={{ marginLeft: 6 }} /> {t("slashfx.tip")}
                <span className="mono" style={{ marginLeft: 8, color: "var(--text-3)" }}>
                  {slashState ? t("slashfx.keyCount", { count: slashState.keys.length }) : ""}
                </span>
              </span>
            </div>

            {hintText && <div className="sfx-hint">{hintText}</div>}

            <div className="sfx-zoom-pill">
              <button type="button" onClick={() => applyZoom(magnifyRef.current / 1.25)} title={t("common.zoomOut")}>
                −
              </button>
              <button type="button" className="mono" onClick={() => applyZoom(1)} title={t("slashfx.zoomFit")}>
                {zoomPct}%
              </button>
              <button type="button" onClick={() => applyZoom(magnifyRef.current * 1.25)} title={t("common.zoomIn")}>
                +
              </button>
            </div>
          </div>

          {/* Transport Bar */}
          <div className="sfx-transport">
            <div className="sfx-group">
              <button
                type="button"
                className="v2-btn icon"
                onClick={() => {
                  stopPlayback();
                  setCursor(c => clampVal(c - 1, 1, totalFrames));
                }}
                title={t("slashfx.prevFrame")}
              >
                <ChevronLeft size={14} />
              </button>
              <button type="button" className="v2-btn primary icon" onClick={togglePlay} title={t("slashfx.playPause")}>
                {playing ? <Pause size={13} /> : <Play size={13} />}
              </button>
              <button
                type="button"
                className="v2-btn icon"
                onClick={() => {
                  stopPlayback();
                  setCursor(c => clampVal(c + 1, 1, totalFrames));
                }}
                title={t("slashfx.nextFrame")}
              >
                <ChevronRight size={14} />
              </button>
              <select
                className="sfx-select mono"
                value={speed}
                onChange={e => setSpeed(Number(e.target.value))}
                aria-label={t("slashfx.speed")}
              >
                <option value={0.25}>0.25×</option>
                <option value={0.5}>0.5×</option>
                <option value={1}>1×</option>
              </select>
            </div>

            <div className="sfx-group">
              <button
                type="button"
                className="v2-btn"
                disabled={!slashState || currentKeyExists || !inRange}
                onClick={() => {
                  if (!slashState) return;
                  commitModify(draft => {
                    draft.keys = putSlashKey(draft.keys, lerpSlashPose(draft.keys, cursorRef.current)) as SlashKey[];
                  });
                }}
              >
                <Diamond size={12} />
                <span>{t("slashfx.addKey")}</span>
              </button>
              <button
                type="button"
                className="v2-btn icon"
                disabled={!slashState || !currentKeyExists || cursor === slashState.start || cursor === slashState.end}
                onClick={() =>
                  commitModify(draft => {
                    draft.keys = draft.keys.filter(k => k.f !== cursorRef.current);
                  })
                }
                title={t("slashfx.removeKey")}
              >
                <Trash2 size={12} />
              </button>
              <button
                type="button"
                className="v2-btn"
                disabled={!slashState || cursor <= slashState.start || cursor >= slashState.end || cursor === slashState.impact}
                onClick={() =>
                  commitModify(draft => {
                    draft.impact = cursorRef.current;
                  })
                }
              >
                <Crosshair size={12} />
                <span>{t("slashfx.setImpact")}</span>
              </button>
            </div>
          </div>

          {/* Interactive Thumbnail Filmstrip Timeline */}
          <div className="sfx-track">
            <canvas
              ref={timelineRef}
              tabIndex={0}
              onPointerDown={e => {
                if (e.button === 0) {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  scrubTimeline(e);
                }
              }}
              onPointerMove={e => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) scrubTimeline(e);
              }}
            />
          </div>

          <footer className="sfx-footer">
            <span>{t(`slashfx.helpMode.${mode}`)}</span>
            <button type="button" className="v2-btn" style={{ height: 20, fontSize: 10.5 }} onClick={() => setHelpOpen(true)}>
              <HelpCircle size={11} />
              <span>{t("slashfx.helpTitle")}</span>
            </button>
          </footer>
        </section>

        {/* Right Inspector Sidebar */}
        <aside className="sfx-aside">
          <div className="sfx-ref-bar">
            <button type="button" className="v2-btn" onClick={() => refInputRef.current?.click()}>
              <Upload size={12} />
              <span>{t("slashfx.importRef")}</span>
            </button>
            <span className="sfx-ref-meta">{t("slashfx.importRefSub")}</span>
            <button
              type="button"
              className={`v2-btn icon ${showRef ? "active" : ""}`}
              onClick={() => setShowRef(v => !v)}
              title={t("slashfx.toggleRef")}
            >
              {showRef ? <Eye size={13} /> : <EyeOff size={13} />}
            </button>
          </div>

          {/* 7 Element Material Cards */}
          <div className="sfx-mat-box">
            <div className="sfx-sec-head">
              {t("slashfx.elementTitle")}
              <span className="mono">
                {slashState ? `${t(`slashfx.elements.${slashState.element}`)} / ${slashState.element.toUpperCase()}` : ""}
              </span>
            </div>
            <div className="sfx-mats-grid">
              {SLASH_ELEMENT_IDS.map(elId => (
                <button
                  key={elId}
                  type="button"
                  className={`sfx-mat-btn ${slashState?.element === elId ? "active" : ""}`}
                  disabled={!ready}
                  onClick={() => {
                    if (!presetsRef.current) return;
                    const preset = elementOfPreset(presetsRef.current, elId);
                    commitModify(draft => {
                      Object.assign(draft, preset);
                    });
                  }}
                >
                  <canvas
                    ref={el => {
                      matCanvasRefs.current[elId] = el;
                    }}
                    width={160}
                    height={90}
                  />
                  <span>{t(`slashfx.elements.${elId}`)}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Inspector Sub-Tabs */}
          <div className="sfx-tabs">
            {(["path", "mat", "look", "pixel"] as const).map(tb => (
              <button
                key={tb}
                type="button"
                className={`sfx-tab-btn ${inspectorTab === tb ? "active" : ""}`}
                onClick={() => setInspectorTab(tb)}
              >
                {t(`slashfx.tabs.${tb}`)}
              </button>
            ))}
          </div>

          {/* Scrollable Tab Body */}
          <div className="sfx-scroll">
            {slashState && inspectorTab === "path" && (
              <>
                <div className="sfx-card">
                  <div className="sfx-sec-head">
                    {t("slashfx.swingRange")}
                    <span className="mono">
                      {slashSwingDuration(slashState).toFixed(2)} s / {slashState.frames} F
                    </span>
                  </div>
                  <div className="sfx-nums">
                    <label>
                      {t("slashfx.startFrame")}
                      <input
                        type="number"
                        min={1}
                        max={slashState.frames - 2}
                        value={slashState.start}
                        onChange={e => applyIntervalChange("start", Number(e.target.value))}
                      />
                    </label>
                    <label>
                      {t("slashfx.impactFrame")}
                      <input
                        type="number"
                        min={slashState.start + 1}
                        max={slashState.end - 1}
                        value={slashState.impact}
                        onChange={e => applyIntervalChange("impact", Number(e.target.value))}
                      />
                    </label>
                    <label>
                      {t("slashfx.endFrame")}
                      <input
                        type="number"
                        min={slashState.start + 2}
                        max={slashState.frames}
                        value={slashState.end}
                        onChange={e => applyIntervalChange("end", Number(e.target.value))}
                      />
                    </label>
                    <label>
                      {t("slashfx.fps")}
                      <input
                        type="number"
                        min={1}
                        max={120}
                        value={slashState.fps}
                        onChange={e => applyIntervalChange("fps", Number(e.target.value))}
                      />
                    </label>
                  </div>
                  <div className="sfx-slider-row">
                    <label>
                      <span>{t("slashfx.afterglow")}</span>
                      <output>{slashState.after.toFixed(2)} s</output>
                    </label>
                    <input
                      type="range"
                      min={0.05}
                      max={2}
                      step={0.01}
                      value={slashState.after}
                      onPointerDown={() => {
                        if (sliderStartRef.current === null) sliderStartRef.current = JSON.stringify(slashState);
                      }}
                      onChange={e => {
                        const v = Number(e.target.value);
                        commitModify(
                          d => {
                            d.after = v;
                          },
                          { skipCheckpoint: true }
                        );
                      }}
                      onPointerUp={() => {
                        if (sliderStartRef.current && stateRef.current) {
                          checkpoint(sliderStartRef.current, stateRef.current);
                          sliderStartRef.current = null;
                        }
                      }}
                    />
                  </div>
                </div>

                <div className="sfx-card">
                  <div className="sfx-sec-head">
                    {t("slashfx.pathPresets")}
                    <button
                      type="button"
                      className="v2-btn"
                      style={{ height: 22, fontSize: 10.5 }}
                      onClick={() =>
                        commitModify(d => {
                          d.keys = mirrorSlashKeys(d.keys) as SlashKey[];
                        })
                      }
                    >
                      <FlipHorizontal2 size={11} />
                      <span>{t("slashfx.mirror")}</span>
                    </button>
                  </div>
                  <div className="sfx-patterns">
                    {SLASH_CUT_IDS.map(cutId => (
                      <button
                        key={cutId}
                        type="button"
                        className="sfx-pat-btn"
                        disabled={!presetsRef.current}
                        onClick={() => {
                          if (!presetsRef.current) return;
                          commitModify(
                            d => {
                              d.keys = keysFromPresetPattern(presetsRef.current, cutId, d.start, d.end) as SlashKey[];
                            },
                            { nextCursor: slashState.impact }
                          );
                        }}
                      >
                        <svg viewBox="0 0 64 32" aria-hidden="true">
                          <path fill="currentColor" d={CUT_SVG_PATHS[cutId]} />
                        </svg>
                        <span>{t(`slashfx.cuts.${cutId}`)}</span>
                      </button>
                    ))}
                  </div>
                  <div className="sfx-note">{t("slashfx.presetNote")}</div>
                </div>

                <div className="sfx-card">
                  <div className="sfx-sec-head">
                    {t("slashfx.currentCoords")}
                    <small className="mono">
                      {W} × {H}
                    </small>
                  </div>
                  <div className="sfx-nums">
                    {(["base", "tip"] as const).map(part =>
                      ([0, 1] as const).map(axis => (
                        <label key={`${part}-${axis}`}>
                          {part === "base" ? t("slashfx.base") : t("slashfx.tip")} {axis === 0 ? "X" : "Y"}
                          <input
                            type="number"
                            min={0}
                            max={axis === 0 ? W : H}
                            disabled={!inRange}
                            value={currentPose ? Math.round(currentPose[part][axis]) : 0}
                            onChange={e => {
                              const val = Number(e.target.value);
                              if (!Number.isFinite(val)) return;
                              commitModify(d => {
                                const p = lerpSlashPose(d.keys, cursorRef.current);
                                p[part][axis] = clampVal(Math.round(val), 0, axis === 0 ? W : H);
                                d.keys = putSlashKey(d.keys, p) as SlashKey[];
                              });
                            }}
                          />
                        </label>
                      ))
                    )}
                  </div>
                  <label className="sfx-check">
                    <input
                      type="checkbox"
                      checked={slashState.green}
                      onChange={e => {
                        const checked = e.target.checked;
                        commitModify(d => {
                          d.green = checked;
                        });
                        flushRef();
                      }}
                    />
                    <span>{t("slashfx.greenScreen")}</span>
                  </label>
                  <label className="sfx-check">
                    <input type="checkbox" checked={onion} onChange={e => setOnion(e.target.checked)} />
                    <span>{t("slashfx.onionSkin")}</span>
                  </label>
                </div>
              </>
            )}

            {slashState && inspectorTab === "mat" && (
              <>
                <div className="sfx-card">
                  <div className="sfx-sec-head">{t("slashfx.coloursTitle")}</div>
                  <div className="sfx-inks">
                    {Object.entries(slashState.colours).map(([key, value]) => {
                      const arr = Array.isArray(value) ? value : [value];
                      return arr.map((hex, i) => (
                        <label key={`${key}-${i}`} className="sfx-ink-item">
                          <span>
                            {t(`slashfx.colors.${key}`, { defaultValue: key })}
                            {Array.isArray(value) ? ` ${i + 1}` : ""}
                          </span>
                          <input
                            type="color"
                            value={String(hex)}
                            onChange={e => {
                              const nextHex = e.target.value;
                              commitModify(d => {
                                if (Array.isArray(d.colours[key])) {
                                  d.colours[key][i] = nextHex;
                                } else {
                                  d.colours[key] = nextHex;
                                }
                              });
                            }}
                          />
                        </label>
                      ));
                    })}
                  </div>
                </div>

                <div className="sfx-card">
                  <div className="sfx-sec-head">{t("slashfx.traitsTitle")}</div>
                  {Object.entries(SLASH_TRAIT_MINS).map(([traitKey, minVal]) => {
                    const val = Number(slashState.traits[traitKey] ?? 0);
                    return (
                      <div key={traitKey} className="sfx-slider-row">
                        <label>
                          <span>{t(`slashfx.traits.${traitKey}`, { defaultValue: traitKey })}</span>
                          <output>{val.toFixed(2)}</output>
                        </label>
                        <input
                          type="range"
                          min={minVal}
                          max={1}
                          step={0.01}
                          value={val}
                          onPointerDown={() => {
                            if (sliderStartRef.current === null) sliderStartRef.current = JSON.stringify(slashState);
                          }}
                          onChange={e => {
                            const v = Number(e.target.value);
                            commitModify(
                              d => {
                                d.traits[traitKey] = v;
                              },
                              { skipCheckpoint: true }
                            );
                          }}
                          onPointerUp={() => {
                            if (sliderStartRef.current && stateRef.current) {
                              checkpoint(sliderStartRef.current, stateRef.current);
                              sliderStartRef.current = null;
                            }
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {slashState && inspectorTab === "look" && (
              <div className="sfx-card">
                <div className="sfx-sec-head">
                  {t("slashfx.layersTitle")}
                  <button
                    type="button"
                    className="v2-btn"
                    style={{ height: 22, fontSize: 10.5 }}
                    onClick={() =>
                      commitModify(d => {
                        d.layers = {};
                      })
                    }
                  >
                    {t("slashfx.resetLayers")}
                  </button>
                </div>
                <div className="sfx-note">{t("slashfx.layersHint")}</div>
                {SLASH_LAYER_KEYS.filter(k => Object.prototype.hasOwnProperty.call(lookDefaults, k)).map(layerKey => {
                  const [lo, hi] = (SLASH_LAYER_RANGES as Record<string, [number, number]>)[layerKey] || [0, 1.5];
                  const overridden = layerKey in slashState.layers;
                  const val = Number(overridden ? slashState.layers[layerKey] : lookDefaults[layerKey]);
                  return (
                    <div key={layerKey} className={`sfx-slider-row ${overridden ? "overridden" : ""}`}>
                      <label
                        onDoubleClick={() =>
                          commitModify(d => {
                            delete d.layers[layerKey];
                          })
                        }
                        title={t("slashfx.layersHint")}
                      >
                        <span>{t(`slashfx.layers.${layerKey}`, { defaultValue: layerKey })}</span>
                        <output>{val.toFixed(2)}</output>
                      </label>
                      <input
                        type="range"
                        min={lo}
                        max={hi}
                        step={0.01}
                        value={val}
                        onPointerDown={() => {
                          if (sliderStartRef.current === null) sliderStartRef.current = JSON.stringify(slashState);
                        }}
                        onChange={e => {
                          const v = Number(e.target.value);
                          commitModify(
                            d => {
                              d.layers[layerKey] = v;
                            },
                            { skipCheckpoint: true }
                          );
                        }}
                        onPointerUp={() => {
                          if (sliderStartRef.current && stateRef.current) {
                            checkpoint(sliderStartRef.current, stateRef.current);
                            sliderStartRef.current = null;
                          }
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            {slashState && inspectorTab === "pixel" && (
              <div className="sfx-card">
                <div className="sfx-sec-head">{t("slashfx.pixelPanelTitle")}</div>
                <div className="sfx-note">{t("slashfx.pixelPanelDesc")}</div>

                <label className="sfx-check">
                  <input
                    type="checkbox"
                    checked={pixelCfg.enabled}
                    onChange={e => setPixelCfg(p => ({ ...p, enabled: e.target.checked }))}
                  />
                  <span>{t("slashfx.pixelEnable")}</span>
                </label>

                <div className="sfx-slider-row">
                  <label>
                    <span>{t("slashfx.pixelResolution")}</span>
                    <output>{pixelCfg.size} × {pixelCfg.size}</output>
                  </label>
                  <div className="sfx-patterns">
                    {PIXEL_SIZES.map(sz => (
                      <button
                        key={sz}
                        type="button"
                        className={`sfx-pat-btn ${pixelCfg.size === sz ? "active" : ""}`}
                        style={
                          pixelCfg.size === sz
                            ? { borderColor: "var(--accent-lime-border)", color: "var(--accent-lime)", background: "var(--accent-lime-soft)" }
                            : undefined
                        }
                        onClick={() => setPixelCfg(p => ({ ...p, enabled: true, size: sz }))}
                      >
                        <span className="mono">{sz}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="sfx-slider-row">
                  <label>
                    <span>{t("slashfx.pixelPalette")}</span>
                  </label>
                  <select
                    className="sfx-select"
                    value={pixelCfg.paletteId}
                    onChange={e => setPixelCfg(p => ({ ...p, enabled: true, paletteId: e.target.value }))}
                  >
                    <option value="">{t("slashfx.pixelPaletteOriginal")}</option>
                    {palettes.map((pal: any) => (
                      <option key={pal.id} value={pal.id}>
                        {pal.name} ({pal.id})
                      </option>
                    ))}
                  </select>
                </div>

                {pixelCfg.paletteId && (() => {
                  const p = palettes.find((x: any) => x.id === pixelCfg.paletteId);
                  if (!p?.colors?.length) return null;
                  return (
                    <div className="sfx-palette-swatches">
                      {p.colors.map((c: string, idx: number) => (
                        <span key={idx} style={{ background: c }} />
                      ))}
                    </div>
                  );
                })()}

                <label className="sfx-check">
                  <input
                    type="checkbox"
                    disabled={!pixelCfg.paletteId}
                    checked={pixelCfg.dither}
                    onChange={e => setPixelCfg(p => ({ ...p, dither: e.target.checked }))}
                  />
                  <span>{t("slashfx.pixelDither")}</span>
                </label>

                <div className="sfx-slider-row">
                  <label>
                    <span>{t("slashfx.pixelAlphaCut")}</span>
                    <output>{pixelCfg.alphaCut}</output>
                  </label>
                  <input
                    type="range"
                    min={4}
                    max={180}
                    step={2}
                    value={pixelCfg.alphaCut}
                    onChange={e => setPixelCfg(p => ({ ...p, enabled: true, alphaCut: Number(e.target.value) }))}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="sfx-status-bar">
            <span className={`sfx-lamp ${statusBusy ? "busy" : ""}`} />
            <span>{statusMsg}</span>
            <span className="sfx-status-push">WASM ×{slashFxPool.workerCount || 0}</span>
          </div>
        </aside>
      </div>

      {/* Hidden File Inputs */}
      <input
        ref={refInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/bmp,video/*"
        multiple
        hidden
        onChange={e => {
          if (e.target.files?.length) void importMediaFiles([...e.target.files]);
          e.target.value = "";
        }}
      />
      <input ref={projInputRef} type="file" accept=".json" hidden onChange={handleLoadProjectFile} />

      {/* SlashFX Atlas Export Modal */}
      {atlasModalOpen && slashState && (
        <div className="sfx-modal-backdrop" onClick={() => !atlasBaking && setAtlasModalOpen(false)}>
          <div className="sfx-modal" onClick={e => e.stopPropagation()}>
            <div className="sfx-modal-head">
              <h3>{t("slashfx.atlasModalTitle")}</h3>
              <button type="button" className="v2-btn icon" disabled={atlasBaking} onClick={() => setAtlasModalOpen(false)}>
                <X size={14} />
              </button>
            </div>
            <div className="sfx-note">{t("slashfx.atlasModalDesc")}</div>

            <div className="sfx-nums">
              <label>
                {t("slashfx.atlasCellSize")}
                <select className="sfx-select" value={atlasCell} onChange={e => setAtlasCell(Number(e.target.value))} disabled={atlasBaking}>
                  <option value={128}>128</option>
                  <option value={256}>256</option>
                  <option value={384}>384</option>
                  <option value={512}>512</option>
                </select>
              </label>
              <label>
                {t("slashfx.atlasGrid")}
                <select className="sfx-select" value={atlasGrid} onChange={e => setAtlasGrid(Number(e.target.value))} disabled={atlasBaking}>
                  <option value={4}>4 × 4</option>
                  <option value={6}>6 × 6</option>
                  <option value={8}>8 × 8</option>
                </select>
              </label>
            </div>

            <label className="sfx-check">
              <input type="checkbox" checked={atlasStraight} onChange={e => setAtlasStraight(e.target.checked)} disabled={atlasBaking} />
              <span>{t("slashfx.straightAlpha")}</span>
            </label>

            {pixelCfg.enabled && (
              <div className="sfx-note" style={{ color: "var(--accent-lime)" }}>
                {t("slashfx.atlasPixelActive", { size: pixelCfg.size })}
              </div>
            )}

            <canvas ref={sheetRef} className="sfx-sheet-preview" width={640} height={640} hidden={!atlasPreviewVisible} />

            <div className="sfx-note mono">{atlasReport}</div>

            <div className="sfx-group" style={{ justifyContent: "flex-end" }}>
              <button
                type="button"
                className="v2-btn"
                disabled={atlasBaking}
                onClick={() => {
                  try {
                    const toml = buildSlashPathToml(slashState);
                    void deliverExport(new Blob([toml], { type: "text/plain" }), "path.toml", "path.toml");
                  } catch (err: any) {
                    setAtlasReport(String(err?.message || err));
                  }
                }}
              >
                {t("slashfx.savePathToml")}
              </button>
              <button type="button" className="v2-btn primary" disabled={atlasBaking} onClick={bakeAtlasZip}>
                <Download size={12} />
                <span>{atlasBaking ? t("slashfx.baking") : t("slashfx.generateAtlas")}</span>
              </button>
              {atlasReadyBlob && (
                <button
                  type="button"
                  className="v2-btn primary"
                  onClick={() => void deliverExport(atlasReadyBlob.blob, atlasReadyBlob.filename, "SlashFX ZIP")}
                >
                  {t("slashfx.saveZip")}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Help Modal */}
      {helpOpen && (
        <div className="sfx-modal-backdrop" onClick={() => setHelpOpen(false)}>
          <div className="sfx-modal" onClick={e => e.stopPropagation()}>
            <div className="sfx-modal-head">
              <h3>{t("slashfx.helpTitle")}</h3>
              <button type="button" className="v2-btn icon" onClick={() => setHelpOpen(false)}>
                <X size={14} />
              </button>
            </div>
            <div className="sfx-help-list">
              <p>{t("slashfx.helpP1")}</p>
              <p>{t("slashfx.helpP2")}</p>
              <p>{t("slashfx.helpP3")}</p>
              <p>{t("slashfx.helpP4")}</p>
              <p>{t("slashfx.helpP5")}</p>
              <p>{t("slashfx.helpP6")}</p>
              <p className="sfx-note">{t("slashfx.helpLicense")}</p>
            </div>
          </div>
        </div>
      )}

      {/* Bridge to Anormal VFX Studio Professional Sprite Export Studio */}
      <SpriteExportModal
        open={spriteExportOpen}
        fileName={`SlashFX_${slashState?.element || "fire"}`}
        renderClip={spriteExportClip}
        initialFrame={0}
        onClose={() => setSpriteExportOpen(false)}
        onExportBlob={deliverExport}
      />
    </div>
  );
};
