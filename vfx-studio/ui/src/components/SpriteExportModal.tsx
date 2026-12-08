import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Download, Grid, Lock, Maximize2, Pause, Play, RotateCcw, Scissors, Unlock, X } from "lucide-react";
import {
  DEFAULT_SPRITE_EXPORT_CONFIG,
  buildExportPreviewFrameRgba,
  buildSpriteSheetRgba,
  computeClipUnionBounds,
  flattenFrameRgba,
  resolveSpriteExportPlan
} from "@sdk/core/sprite-export.js";
import { clamp } from "@sdk/core/math.js";

const PREFS_KEY = "vfx_sprite_export_prefs_v1";

export interface SpriteExportModalProps {
  open: boolean;
  fileName: string;
  renderClip: {
    width: number;
    height: number;
    frameCount: number;
    fps: number;
    frames: Array<{ front: Uint8ClampedArray; back: Uint8ClampedArray }>;
  } | null;
  initialFrame?: number;
  onClose: () => void;
  onExportBlob: (blob: Blob, filename: string, label: string) => Promise<void> | void;
}

type CropMode = "none" | "auto" | "manual";
type SizeMode = "frame" | "sheet";
type LayoutMode = "horizontal" | "vertical" | "grid";
type FitMode = "contain" | "stretch";
type ResampleMode = "nearest" | "bilinear";

interface ExportFormState {
  cropMode: CropMode;
  cropPadding: number;
  manualCrop: { x: number; y: number; w: number; h: number };
  sizeMode: SizeMode;
  frameW: number;
  frameH: number;
  sheetTargetW: number;
  sheetTargetH: number;
  lockAspect: boolean;
  fitMode: FitMode;
  layout: LayoutMode;
  gridCols: number;
  spacing: number;
  potAlign: boolean;
  resample: ResampleMode;
}

const FRAME_SIZE_PRESETS: Array<{ label: string; w: number; h: number }> = [
  { label: "64×64", w: 64, h: 64 },
  { label: "128×128", w: 128, h: 128 },
  { label: "256×256", w: 256, h: 256 },
  { label: "128×256", w: 128, h: 256 },
  { label: "256×128", w: 256, h: 128 },
  { label: "128×384", w: 128, h: 384 }
];

function loadSavedPrefs(): Partial<ExportFormState> {
  try {
    const raw = window.localStorage?.getItem(PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function makeInitialState(srcW: number, srcH: number, frameCount: number): ExportFormState {
  const saved = loadSavedPrefs();
  const defaultCols = clamp(Math.ceil(Math.sqrt(Math.max(1, frameCount))), 1, Math.max(1, frameCount));
  return {
    cropMode: saved.cropMode === "auto" || saved.cropMode === "manual" ? saved.cropMode : "none",
    cropPadding: Number.isFinite(Number(saved.cropPadding)) ? clamp(Math.round(Number(saved.cropPadding)), 0, 64) : 4,
    manualCrop: { x: 0, y: 0, w: srcW, h: srcH },
    sizeMode: saved.sizeMode === "sheet" ? "sheet" : "frame",
    frameW: srcW,
    frameH: srcH,
    sheetTargetW: Math.min(4096, srcW * Math.min(frameCount, saved.layout === "grid" ? (Number(saved.gridCols) || defaultCols) : frameCount)),
    sheetTargetH: Math.min(4096, srcH * (saved.layout === "vertical" ? frameCount : saved.layout === "grid" ? Math.ceil(frameCount / Math.max(1, Number(saved.gridCols) || defaultCols)) : 1)),
    lockAspect: saved.lockAspect !== false,
    fitMode: saved.fitMode === "stretch" ? "stretch" : "contain",
    layout: saved.layout === "vertical" || saved.layout === "grid" ? saved.layout : "horizontal",
    gridCols: clamp(Number(saved.gridCols) || defaultCols, 1, Math.max(1, frameCount)),
    spacing: clamp(Number(saved.spacing) || 0, 0, 16),
    potAlign: Boolean(saved.potAlign),
    resample: saved.resample === "bilinear" ? "bilinear" : "nearest"
  };
}

export const SpriteExportModal: React.FC<SpriteExportModalProps> = ({
  open,
  fileName,
  renderClip,
  initialFrame = 0,
  onClose,
  onExportBlob
}) => {
  const srcW = renderClip?.width || 128;
  const srcH = renderClip?.height || 128;
  const frameCount = renderClip?.frameCount || 1;
  const fps = renderClip?.fps || 24;

  const [cfg, setCfg] = useState<ExportFormState>(() => makeInitialState(srcW, srcH, frameCount));
  const [previewTab, setPreviewTab] = useState<"frame" | "sheet">("frame");
  const [frameIdx, setFrameIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [exporting, setExporting] = useState(false);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Re-initialize geometry cleanly each time modal opens for current project stage dimensions
  useEffect(() => {
    if (!open || !renderClip) return;
    setCfg(makeInitialState(renderClip.width, renderClip.height, renderClip.frameCount));
    setFrameIdx(clamp(initialFrame, 0, Math.max(0, renderClip.frameCount - 1)));
    setPlaying(false);
    setPreviewTab("frame");
  }, [open, renderClip?.width, renderClip?.height, renderClip?.frameCount]);

  // Persist user preferences (excluding per-project raw dimensions)
  useEffect(() => {
    if (!open) return;
    try {
      window.localStorage?.setItem(
        PREFS_KEY,
        JSON.stringify({
          cropMode: cfg.cropMode,
          cropPadding: cfg.cropPadding,
          sizeMode: cfg.sizeMode,
          lockAspect: cfg.lockAspect,
          fitMode: cfg.fitMode,
          layout: cfg.layout,
          gridCols: cfg.gridCols,
          spacing: cfg.spacing,
          potAlign: cfg.potAlign,
          resample: cfg.resample
        })
      );
    } catch {}
  }, [open, cfg]);

  // Precompute all-frame union bounding box once per opened clip
  const unionBounds = useMemo(() => {
    if (!open || !renderClip?.frames?.length) {
      return { empty: true, minX: 0, minY: 0, maxX: srcW - 1, maxY: srcH - 1, width: srcW, height: srcH };
    }
    return computeClipUnionBounds(renderClip.frames, srcW, srcH);
  }, [open, renderClip, srcW, srcH]);

  const plan = useMemo(
    () =>
      resolveSpriteExportPlan(cfg, {
        srcWidth: srcW,
        srcHeight: srcH,
        frameCount,
        unionBounds
      }),
    [cfg, srcW, srcH, frameCount, unionBounds]
  );

  // Optional live frame playback inside preview
  useEffect(() => {
    if (!open || !playing || previewTab !== "frame" || frameCount <= 1) return;
    const ms = Math.max(20, Math.round(1000 / Math.max(1, fps)));
    const id = window.setInterval(() => {
      setFrameIdx(prev => (prev + 1) % frameCount);
    }, ms);
    return () => window.clearInterval(id);
  }, [open, playing, previewTab, frameCount, fps]);

  // Paint live single-frame or full-spritesheet preview canvas
  useEffect(() => {
    if (!open || !renderClip?.frames?.length) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const BOX = 320;
    canvas.width = BOX;
    canvas.height = BOX;
    ctx.clearRect(0, 0, BOX, BOX);
    ctx.imageSmoothingEnabled = false;

    const sc = document.createElement("canvas");
    const sctx = sc.getContext("2d");
    if (!sctx) return;

    if (previewTab === "frame") {
      const f = clamp(frameIdx, 0, renderClip.frames.length - 1);
      const fr = renderClip.frames[f];
      if (cfg.cropMode !== "none") {
        // Draw full source frame with highlighted crop rectangle overlay so user sees exact cut boundary
        const flat = flattenFrameRgba(fr.front, fr.back, srcW, srcH);
        sc.width = srcW;
        sc.height = srcH;
        sctx.putImageData(new ImageData(new Uint8ClampedArray(flat), srcW, srcH), 0, 0);
        const scale = Math.min((BOX - 28) / srcW, (BOX - 28) / srcH);
        const dw = Math.max(16, Math.round(srcW * scale));
        const dh = Math.max(16, Math.round(srcH * scale));
        const dx = Math.round((BOX - dw) * 0.5);
        const dy = Math.round((BOX - dh) * 0.5);
        ctx.drawImage(sc, dx, dy, dw, dh);

        // Dim excluded region outside cropRect
        const rx = dx + (plan.cropRect.x / srcW) * dw;
        const ry = dy + (plan.cropRect.y / srcH) * dh;
        const rw = (plan.cropRect.w / srcW) * dw;
        const rh = (plan.cropRect.h / srcH) * dh;
        ctx.fillStyle = "rgba(8, 10, 14, 0.58)";
        ctx.fillRect(dx, dy, dw, Math.max(0, ry - dy));
        ctx.fillRect(dx, ry + rh, dw, Math.max(0, dy + dh - (ry + rh)));
        ctx.fillRect(dx, ry, Math.max(0, rx - dx), rh);
        ctx.fillRect(rx + rw, ry, Math.max(0, dx + dw - (rx + rw)), rh);

        // Crisp source border + lime crop border
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.lineWidth = 1;
        ctx.strokeRect(dx + 0.5, dy + 0.5, dw - 1, dh - 1);

        ctx.strokeStyle = "#9EFF00";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(2, rw - 1), Math.max(2, rh - 1));
        ctx.setLineDash([]);
      } else {
        // Show exact resampled output single frame
        const outRgba = buildExportPreviewFrameRgba(fr, srcW, srcH, plan);
        sc.width = plan.frameW;
        sc.height = plan.frameH;
        sctx.putImageData(new ImageData(new Uint8ClampedArray(outRgba), plan.frameW, plan.frameH), 0, 0);
        const scale = Math.min((BOX - 28) / plan.frameW, (BOX - 28) / plan.frameH);
        const dw = Math.max(16, Math.round(plan.frameW * scale));
        const dh = Math.max(16, Math.round(plan.frameH * scale));
        const dx = Math.round((BOX - dw) * 0.5);
        const dy = Math.round((BOX - dh) * 0.5);
        ctx.imageSmoothingEnabled = plan.resample === "bilinear" && scale < 1;
        ctx.drawImage(sc, dx, dy, dw, dh);
        ctx.strokeStyle = "rgba(158, 255, 0, 0.55)";
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(dx + 0.5, dy + 0.5, dw - 1, dh - 1);
        ctx.setLineDash([]);
      }
    } else {
      // Full spritesheet grid overview (downscale preview cleanly if sheet is huge)
      const previewScale = Math.min((BOX - 20) / plan.sheetW, (BOX - 20) / plan.sheetH);
      const dw = Math.max(16, Math.round(plan.sheetW * previewScale));
      const dh = Math.max(16, Math.round(plan.sheetH * previewScale));
      const dx = Math.round((BOX - dw) * 0.5);
      const dy = Math.round((BOX - dh) * 0.5);

      // Build lightweight sheet preview (cap preview cell to <= 128px so live sliders stay 60fps smooth!)
      const maxPrevCell = 96;
      const cellScale = Math.min(1, maxPrevCell / Math.max(plan.frameW, plan.frameH));
      const prevPlan = cellScale < 1
        ? {
            ...plan,
            frameW: Math.max(4, Math.round(plan.frameW * cellScale)),
            frameH: Math.max(4, Math.round(plan.frameH * cellScale)),
            drawRect: {
              x: Math.round(plan.drawRect.x * cellScale),
              y: Math.round(plan.drawRect.y * cellScale),
              w: Math.max(2, Math.round(plan.drawRect.w * cellScale)),
              h: Math.max(2, Math.round(plan.drawRect.h * cellScale))
            },
            spacing: Math.round(plan.spacing * cellScale),
            sheetW: Math.max(8, Math.round(plan.sheetW * cellScale)),
            sheetH: Math.max(8, Math.round(plan.sheetH * cellScale))
          }
        : plan;

      const sheetRgba = buildSpriteSheetRgba(renderClip.frames, srcW, srcH, prevPlan);
      sc.width = prevPlan.sheetW;
      sc.height = prevPlan.sheetH;
      sctx.putImageData(new ImageData(new Uint8ClampedArray(sheetRgba), prevPlan.sheetW, prevPlan.sheetH), 0, 0);

      ctx.fillStyle = "rgba(10, 12, 18, 0.5)";
      ctx.fillRect(dx, dy, dw, dh);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sc, dx, dy, dw, dh);

      // Draw crisp cell slicing guides
      ctx.strokeStyle = "rgba(158, 255, 0, 0.45)";
      ctx.lineWidth = 1;
      for (let r = 0; r < plan.rows; r++) {
        for (let c = 0; c < plan.cols; c++) {
          const idx = r * plan.cols + c;
          if (idx >= frameCount) break;
          const cx = dx + ((c * (plan.frameW + plan.spacing)) / plan.sheetW) * dw;
          const cy = dy + ((r * (plan.frameH + plan.spacing)) / plan.sheetH) * dh;
          const cw = (plan.frameW / plan.sheetW) * dw;
          const ch = (plan.frameH / plan.sheetH) * dh;
          ctx.strokeRect(cx + 0.5, cy + 0.5, Math.max(1, cw - 1), Math.max(1, ch - 1));
        }
      }
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.strokeRect(dx + 0.5, dy + 0.5, dw - 1, dh - 1);
    }
  }, [open, renderClip, previewTab, frameIdx, cfg.cropMode, plan, srcW, srcH, frameCount]);

  if (!open || !renderClip) return null;

  const cropAspect = Math.max(0.05, plan.cropRect.w / Math.max(1, plan.cropRect.h));

  const setFrameWidth = (val: number) => {
    const w = clamp(Math.round(val) || 8, 8, 2048);
    setCfg(prev => ({
      ...prev,
      sizeMode: "frame",
      frameW: w,
      frameH: prev.lockAspect ? clamp(Math.round(w / cropAspect), 8, 2048) : prev.frameH
    }));
  };

  const setFrameHeight = (val: number) => {
    const h = clamp(Math.round(val) || 8, 8, 2048);
    setCfg(prev => ({
      ...prev,
      sizeMode: "frame",
      frameH: h,
      frameW: prev.lockAspect ? clamp(Math.round(h * cropAspect), 8, 2048) : prev.frameW
    }));
  };

  const applyScaleMultiplier = (mult: number) => {
    setCfg(prev => ({
      ...prev,
      sizeMode: "frame",
      frameW: clamp(Math.round(plan.cropRect.w * mult), 8, 2048),
      frameH: clamp(Math.round(plan.cropRect.h * mult), 8, 2048)
    }));
  };

  const handleCropModeChange = (mode: CropMode) => {
    setCfg(prev => {
      const next: ExportFormState = { ...prev, cropMode: mode };
      if (mode === "manual" && prev.cropMode !== "manual" && !unionBounds.empty) {
        next.manualCrop = {
          x: unionBounds.minX,
          y: unionBounds.minY,
          w: unionBounds.width,
          h: unionBounds.height
        };
      }
      // Keep 1x frame resolution synced to crop bounds when lockAspect is enabled
      const tempPlan = resolveSpriteExportPlan(next, { srcWidth: srcW, srcHeight: srcH, frameCount, unionBounds });
      if (prev.sizeMode === "frame" && prev.frameW === plan.cropRect.w && prev.frameH === plan.cropRect.h) {
        next.frameW = tempPlan.cropRect.w;
        next.frameH = tempPlan.cropRect.h;
      }
      return next;
    });
  };

  const handleReset = () => {
    setCfg({
      ...DEFAULT_SPRITE_EXPORT_CONFIG,
      manualCrop: { x: 0, y: 0, w: srcW, h: srcH },
      frameW: srcW,
      frameH: srcH,
      sheetTargetW: Math.min(4096, srcW * frameCount),
      sheetTargetH: srcH,
      gridCols: clamp(Math.ceil(Math.sqrt(frameCount)), 1, frameCount)
    });
  };

  const handleDoExport = async () => {
    if (exporting || !renderClip?.frames?.length) return;
    setExporting(true);
    try {
      const rgba = buildSpriteSheetRgba(renderClip.frames, srcW, srcH, plan);
      const canvas = document.createElement("canvas");
      canvas.width = plan.sheetW;
      canvas.height = plan.sheetH;
      const ctx = canvas.getContext("2d")!;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), plan.sheetW, plan.sheetH), 0, 0);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("PNG 编码失败");
      const base = (fileName || "vfx").replace(/[\\/:*?"<>|\s]+/g, "_");
      const gridTag = plan.rows > 1 ? `${plan.cols}x${plan.rows}` : `${plan.cols}x1`;
      const fname = `${base}_${plan.frameW}x${plan.frameH}_${gridTag}_${frameCount}f.png`;
      await onExportBlob(blob, fname, `PNG 精灵图 ${plan.sheetW}×${plan.sheetH} (${plan.frameW}×${plan.frameH}/帧 · ${frameCount}帧)`);
      onClose();
    } finally {
      setExporting(false);
    }
  };

  const aspectMismatch = Math.abs(plan.frameW / Math.max(1, plan.frameH) - cropAspect) > 0.02;
  const isHugeSheet = plan.sheetW > 8192 || plan.sheetH > 8192;

  return (
    <div className="v2-modal-backdrop" onClick={onClose}>
      <div className="v2-modal v2-export-modal" onClick={e => e.stopPropagation()}>
        <div className="v2-modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Download size={15} color="var(--accent-lime)" />
            <span style={{ fontWeight: 600 }}>PNG 精灵序列图导出工坊</span>
            <span className="v2-export-meta-pill mono">
              源画布 {srcW}×{srcH} · {frameCount}帧 · {fps}fps
            </span>
          </div>
          <button type="button" className="v2-btn icon sm" onClick={onClose} title="关闭">
            <X size={14} />
          </button>
        </div>

        <div className="v2-export-body">
          {/* Left Column: Live Interactive Preview */}
          <div className="v2-export-preview-col">
            <div className="v2-export-seg" style={{ width: "100%" }}>
              <button
                type="button"
                className={`v2-export-seg-btn ${previewTab === "frame" ? "active" : ""}`}
                onClick={() => setPreviewTab("frame")}
              >
                <Maximize2 size={11} />
                <span>{cfg.cropMode === "none" ? "单帧输出预览" : "单帧裁边预览"}</span>
              </button>
              <button
                type="button"
                className={`v2-export-seg-btn ${previewTab === "sheet" ? "active" : ""}`}
                onClick={() => {
                  setPlaying(false);
                  setPreviewTab("sheet");
                }}
              >
                <Grid size={11} />
                <span>精灵图网格总览</span>
              </button>
            </div>

            <div className="v2-export-canvas-wrap">
              <canvas ref={previewCanvasRef} className="v2-export-preview-canvas" width={320} height={320} />
            </div>

            {previewTab === "frame" && (
              <div className="v2-export-frame-bar">
                <button
                  type="button"
                  className={`v2-btn icon sm ${playing ? "lime" : ""}`}
                  onClick={() => setPlaying(p => !p)}
                  title={playing ? "暂停预览" : "播放预览"}
                >
                  {playing ? <Pause size={11} /> : <Play size={11} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, frameCount - 1)}
                  value={frameIdx}
                  onChange={e => {
                    setPlaying(false);
                    setFrameIdx(Number(e.target.value));
                  }}
                  style={{ flex: 1 }}
                />
                <span className="mono" style={{ fontSize: 10.5, color: "var(--accent-lime)", minWidth: 42, textAlign: "right" }}>
                  {String(frameIdx + 1).padStart(2, "0")}/{frameCount}
                </span>
              </div>
            )}

            <div className="v2-export-summary-card">
              <div className="v2-export-stat">
                <span>裁切区域</span>
                <strong className="mono">{plan.cropRect.w} × {plan.cropRect.h}</strong>
              </div>
              <div className="v2-export-stat">
                <span>单帧输出</span>
                <strong className="mono">{plan.frameW} × {plan.frameH}</strong>
              </div>
              <div className="v2-export-stat">
                <span>排布矩阵</span>
                <strong className="mono">{plan.cols}列 × {plan.rows}行</strong>
              </div>
              <div className="v2-export-stat highlight">
                <span>精灵图总尺寸</span>
                <strong className="mono">{plan.sheetW} × {plan.sheetH} px</strong>
              </div>
            </div>

            {isHugeSheet && (
              <div className="v2-export-warn">
                当前总图超过 8192px，建议切换为「自定义网格」排布或降低单帧分辨率以兼容主流游戏引擎显存上限。
              </div>
            )}
          </div>

          {/* Right Column: Controls */}
          <div className="v2-export-ctrl-col">
            {/* Section 1: Crop Mode (default = NONE, user decides!) */}
            <div className="v2-export-group">
              <div className="v2-export-group-head">
                <Scissors size={12} color="var(--accent-lime)" />
                <span>裁边策略</span>
                {!unionBounds.empty && (
                  <span className="mono" style={{ marginLeft: "auto", fontSize: 10, color: "var(--text-3)" }}>
                    全帧有效区 {unionBounds.width}×{unionBounds.height}
                  </span>
                )}
              </div>
              <div className="v2-export-seg">
                <button
                  type="button"
                  className={`v2-export-seg-btn ${cfg.cropMode === "none" ? "active" : ""}`}
                  onClick={() => handleCropModeChange("none")}
                >
                  不裁边 (保留整画布)
                </button>
                <button
                  type="button"
                  className={`v2-export-seg-btn ${cfg.cropMode === "auto" ? "active" : ""}`}
                  onClick={() => handleCropModeChange("auto")}
                >
                  全帧自动裁边
                </button>
                <button
                  type="button"
                  className={`v2-export-seg-btn ${cfg.cropMode === "manual" ? "active" : ""}`}
                  onClick={() => handleCropModeChange("manual")}
                >
                  手动裁边
                </button>
              </div>

              {cfg.cropMode === "auto" && (
                <div className="v2-export-inline-row">
                  <label>四边留白 (px)</label>
                  <input
                    type="range"
                    min={0}
                    max={32}
                    value={cfg.cropPadding}
                    onChange={e => setCfg(prev => ({ ...prev, cropPadding: Number(e.target.value) }))}
                    style={{ flex: 1 }}
                  />
                  <span className="mono" style={{ fontSize: 11, minWidth: 32, textAlign: "right" }}>{cfg.cropPadding}px</span>
                </div>
              )}

              {cfg.cropMode === "manual" && (
                <div className="v2-export-crop-grid">
                  {(["x", "y", "w", "h"] as const).map(k => (
                    <label key={k} className="v2-export-num-box">
                      <span>{k.toUpperCase()}</span>
                      <input
                        type="number"
                        className="v2-input sm mono"
                        min={k === "w" || k === "h" ? 1 : 0}
                        max={k === "x" || k === "w" ? srcW : srcH}
                        value={cfg.manualCrop[k]}
                        onChange={e => {
                          const val = Math.round(Number(e.target.value) || 0);
                          setCfg(prev => ({
                            ...prev,
                            manualCrop: { ...prev.manualCrop, [k]: val }
                          }));
                        }}
                      />
                    </label>
                  ))}
                  {!unionBounds.empty && (
                    <button
                      type="button"
                      className="v2-btn sm"
                      style={{ gridColumn: "1 / -1" }}
                      onClick={() =>
                        setCfg(prev => ({
                          ...prev,
                          manualCrop: {
                            x: unionBounds.minX,
                            y: unionBounds.minY,
                            w: unionBounds.width,
                            h: unionBounds.height
                          }
                        }))
                      }
                    >
                      填入全帧有效像素包围盒 ({unionBounds.minX},{unionBounds.minY} · {unionBounds.width}×{unionBounds.height})
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Section 2: Target Frame or Total Sheet Resolution */}
            <div className="v2-export-group">
              <div className="v2-export-group-head">
                <Maximize2 size={12} color="var(--accent-lime)" />
                <span>输出分辨率尺寸</span>
                <div className="v2-export-mini-tabs">
                  <button
                    type="button"
                    className={cfg.sizeMode === "frame" ? "active" : ""}
                    onClick={() => setCfg(prev => ({ ...prev, sizeMode: "frame", frameW: plan.frameW, frameH: plan.frameH }))}
                  >
                    按单帧
                  </button>
                  <button
                    type="button"
                    className={cfg.sizeMode === "sheet" ? "active" : ""}
                    onClick={() => setCfg(prev => ({ ...prev, sizeMode: "sheet", sheetTargetW: plan.sheetW, sheetTargetH: plan.sheetH }))}
                  >
                    按总图
                  </button>
                </div>
              </div>

              {cfg.sizeMode === "frame" ? (
                <>
                  <div className="v2-export-dim-row">
                    <label className="v2-export-num-box" style={{ flex: 1 }}>
                      <span>单帧宽 W</span>
                      <input
                        type="number"
                        className="v2-input sm mono"
                        min={8}
                        max={2048}
                        value={cfg.frameW}
                        onChange={e => setFrameWidth(Number(e.target.value))}
                      />
                    </label>
                    <button
                      type="button"
                      className={`v2-btn icon sm ${cfg.lockAspect ? "active" : ""}`}
                      title={cfg.lockAspect ? "已锁定宽高比（点击解锁自由拉伸）" : "已解锁宽高比（点击锁定）"}
                      onClick={() => setCfg(prev => ({ ...prev, lockAspect: !prev.lockAspect }))}
                    >
                      {cfg.lockAspect ? <Lock size={12} /> : <Unlock size={12} />}
                    </button>
                    <label className="v2-export-num-box" style={{ flex: 1 }}>
                      <span>单帧高 H</span>
                      <input
                        type="number"
                        className="v2-input sm mono"
                        min={8}
                        max={2048}
                        value={cfg.frameH}
                        onChange={e => setFrameHeight(Number(e.target.value))}
                      />
                    </label>
                    <button
                      type="button"
                      className="v2-btn icon sm"
                      title="互换宽高 (W ↔ H)"
                      onClick={() => setCfg(prev => ({ ...prev, lockAspect: false, frameW: prev.frameH, frameH: prev.frameW }))}
                    >
                      <ArrowLeftRight size={12} />
                    </button>
                  </div>

                  <div className="v2-export-chip-row">
                    {[0.5, 1, 2, 3, 4].map(m => (
                      <button
                        key={m}
                        type="button"
                        className={`v2-export-chip ${cfg.frameW === Math.round(plan.cropRect.w * m) && cfg.frameH === Math.round(plan.cropRect.h * m) ? "active" : ""}`}
                        onClick={() => applyScaleMultiplier(m)}
                      >
                        {m}×
                      </button>
                    ))}
                    <span className="v2-export-chip-sep" />
                    {FRAME_SIZE_PRESETS.map(p => (
                      <button
                        key={p.label}
                        type="button"
                        className={`v2-export-chip ${cfg.frameW === p.w && cfg.frameH === p.h ? "active" : ""}`}
                        onClick={() => setCfg(prev => ({ ...prev, sizeMode: "frame", lockAspect: false, frameW: p.w, frameH: p.h }))}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div className="v2-export-dim-row">
                    <label className="v2-export-num-box" style={{ flex: 1 }}>
                      <span>总图目标宽</span>
                      <input
                        type="number"
                        className="v2-input sm mono"
                        min={16}
                        max={16384}
                        value={cfg.sheetTargetW}
                        onChange={e => setCfg(prev => ({ ...prev, sheetTargetW: clamp(Math.round(Number(e.target.value) || 64), 16, 16384) }))}
                      />
                    </label>
                    <button
                      type="button"
                      className={`v2-btn icon sm ${cfg.lockAspect ? "active" : ""}`}
                      title={cfg.lockAspect ? "保持单帧原始比例" : "按总图自由拉满每格"}
                      onClick={() => setCfg(prev => ({ ...prev, lockAspect: !prev.lockAspect }))}
                    >
                      {cfg.lockAspect ? <Lock size={12} /> : <Unlock size={12} />}
                    </button>
                    <label className="v2-export-num-box" style={{ flex: 1 }}>
                      <span>总图目标高</span>
                      <input
                        type="number"
                        className="v2-input sm mono"
                        min={16}
                        max={16384}
                        value={cfg.sheetTargetH}
                        onChange={e => setCfg(prev => ({ ...prev, sheetTargetH: clamp(Math.round(Number(e.target.value) || 64), 16, 16384) }))}
                      />
                    </label>
                  </div>
                  <div className="v2-export-chip-row">
                    {[512, 1024, 2048, 4096].map(sz => (
                      <button
                        key={sz}
                        type="button"
                        className={`v2-export-chip ${cfg.sheetTargetW === sz && cfg.sheetTargetH === sz ? "active" : ""}`}
                        onClick={() => setCfg(prev => ({ ...prev, sizeMode: "sheet", sheetTargetW: sz, sheetTargetH: sz }))}
                      >
                        {sz}×{sz}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {aspectMismatch && (
                <div className="v2-export-inline-row">
                  <label>比例不同适配</label>
                  <div className="v2-export-seg" style={{ flex: 1 }}>
                    <button
                      type="button"
                      className={`v2-export-seg-btn ${cfg.fitMode === "contain" ? "active" : ""}`}
                      onClick={() => setCfg(prev => ({ ...prev, fitMode: "contain" }))}
                    >
                      等比居中留白
                    </button>
                    <button
                      type="button"
                      className={`v2-export-seg-btn ${cfg.fitMode === "stretch" ? "active" : ""}`}
                      onClick={() => setCfg(prev => ({ ...prev, fitMode: "stretch" }))}
                    >
                      拉伸填满单帧
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Section 3: Spritesheet Layout & Resampling */}
            <div className="v2-export-group">
              <div className="v2-export-group-head">
                <Grid size={12} color="var(--accent-lime)" />
                <span>精灵图排布与采样</span>
              </div>
              <div className="v2-export-seg">
                <button
                  type="button"
                  className={`v2-export-seg-btn ${cfg.layout === "horizontal" ? "active" : ""}`}
                  onClick={() => setCfg(prev => ({ ...prev, layout: "horizontal" }))}
                >
                  单行横排 ({frameCount}×1)
                </button>
                <button
                  type="button"
                  className={`v2-export-seg-btn ${cfg.layout === "vertical" ? "active" : ""}`}
                  onClick={() => setCfg(prev => ({ ...prev, layout: "vertical" }))}
                >
                  单列竖排 (1×{frameCount})
                </button>
                <button
                  type="button"
                  className={`v2-export-seg-btn ${cfg.layout === "grid" ? "active" : ""}`}
                  onClick={() => setCfg(prev => ({ ...prev, layout: "grid" }))}
                >
                  自定义网格
                </button>
              </div>

              {cfg.layout === "grid" && (
                <div className="v2-export-inline-row">
                  <label>每行列数</label>
                  <input
                    type="number"
                    className="v2-input sm mono"
                    min={1}
                    max={frameCount}
                    value={cfg.gridCols}
                    onChange={e => setCfg(prev => ({ ...prev, gridCols: clamp(Math.round(Number(e.target.value) || 1), 1, frameCount) }))}
                    style={{ width: 64 }}
                  />
                  <div className="v2-export-chip-row" style={{ flex: 1 }}>
                    {[4, 5, 6, 8].filter(c => c <= frameCount).map(c => (
                      <button
                        key={c}
                        type="button"
                        className={`v2-export-chip ${cfg.gridCols === c ? "active" : ""}`}
                        onClick={() => setCfg(prev => ({ ...prev, gridCols: c }))}
                      >
                        {c}列
                      </button>
                    ))}
                  </div>
                  <span className="mono" style={{ fontSize: 10.5, color: "var(--text-3)" }}>
                    → {plan.rows}行
                  </span>
                </div>
              )}

              <div className="v2-export-inline-row">
                <label>帧间距</label>
                <input
                  type="number"
                  className="v2-input sm mono"
                  min={0}
                  max={16}
                  value={cfg.spacing}
                  onChange={e => setCfg(prev => ({ ...prev, spacing: clamp(Math.round(Number(e.target.value) || 0), 0, 16) }))}
                  style={{ width: 58 }}
                />
                <label className="v2-export-check" style={{ marginLeft: "auto" }}>
                  <input
                    type="checkbox"
                    checked={cfg.potAlign}
                    onChange={e => setCfg(prev => ({ ...prev, potAlign: e.target.checked }))}
                  />
                  <span>2 的幂次贴图对齐 (POT)</span>
                </label>
              </div>

              <div className="v2-export-inline-row">
                <label>缩放算法</label>
                <div className="v2-export-seg" style={{ flex: 1 }}>
                  <button
                    type="button"
                    className={`v2-export-seg-btn ${cfg.resample === "nearest" ? "active" : ""}`}
                    onClick={() => setCfg(prev => ({ ...prev, resample: "nearest" }))}
                  >
                    像素锐利 (Nearest)
                  </button>
                  <button
                    type="button"
                    className={`v2-export-seg-btn ${cfg.resample === "bilinear" ? "active" : ""}`}
                    onClick={() => setCfg(prev => ({ ...prev, resample: "bilinear" }))}
                  >
                    平滑缩放 (Bilinear)
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="v2-export-footer">
          <button type="button" className="v2-btn sm" onClick={handleReset}>
            <RotateCcw size={12} />
            <span>重置为 {srcW}×{srcH} 不裁边</span>
          </button>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="v2-btn sm" onClick={onClose}>
              取消
            </button>
            <button type="button" className="v2-btn sm lime" disabled={exporting} onClick={handleDoExport}>
              <Download size={12} />
              <span>{exporting ? "正在编码 PNG..." : `导出 PNG 精灵图 (${plan.sheetW}×${plan.sheetH})`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
