/**
 * SlashFX Core Engine Utilities (Zero-Dependency Pure ES Module)
 * Adapted from KanghyuckMoon/slashfx & UnplannedPlayer/SlashFX-Studio (MIT License).
 * Provides 1440x960 side-view blade trajectory interpolation, easing, TOML compilation,
 * project validation, store-mode ZIP packing, optional pixel-art / 7-step palette
 * quantization, and 2D Workbench Ribbon node conversion.
 */

export const SLASH_STAGE_W = 1440;
export const SLASH_STAGE_H = 960;
export const SLASH_PPM = 240;
export const SLASH_PROJECT_FORMAT = "slashfx-path/1";

export const SLASH_ELEMENT_IDS = [
  "fire",
  "water",
  "lightning",
  "crystal",
  "light",
  "poison",
  "shadow"
];

export const SLASH_CUT_IDS = [
  "sweep",
  "spin",
  "rising",
  "falling",
  "overhead"
];

/** Trait keys and minimum allowed values (max is always 1). */
export const SLASH_TRAIT_MINS = {
  solidity: 0,
  fluidity: 0,
  energy: 0,
  weight: -1,
  sharpness: 0,
  glow: 0,
  turbulence: 0
};

/** Layer override value ranges (default is [0, 1.5] when unlisted). */
export const SLASH_LAYER_RANGES = {
  emission: [0, 2.5],
  opacity: [0, 1],
  gravity: [-3, 3],
  drag: [0, 6],
  spread: [0, 2.5],
  break_start: [0, 1],
  break_span: [0.05, 1]
};

export const SLASH_LAYER_KEYS = [
  "facets", "sheet", "lines", "burn", "bolts", "edges", "shards",
  "splash", "claws", "droplets", "sparks", "wisps", "glints", "haze",
  "star", "flash", "ring", "swirl", "pool", "dim", "aura", "crest",
  "emission", "opacity", "gravity", "drag", "spread", "curl", "jagged",
  "break_start", "break_span", "iridescence"
];

/** Mapping from SlashFX elements to Anormal VFX Studio element & 7-step palette IDs. */
export const SLASH_TO_STUDIO_MAPPING = {
  fire: { elementId: "fire", paletteId: "elem_fire" },
  water: { elementId: "ice", paletteId: "azure" },
  lightning: { elementId: "thunder", paletteId: "elem_thunder" },
  crystal: { elementId: "ice", paletteId: "elem_ice" },
  light: { elementId: "holy", paletteId: "elem_holy" },
  poison: { elementId: "venom", paletteId: "elem_venom" },
  shadow: { elementId: "void", paletteId: "elem_void" }
};

export function clampVal(x, a, b) {
  return Math.min(b, Math.max(a, x));
}

export function mixVal(a, b, t) {
  return a + (b - a) * t;
}

export function clampStageXY(x, y) {
  return [
    clampVal(Math.round(x), 0, SLASH_STAGE_W),
    clampVal(Math.round(y), 0, SLASH_STAGE_H)
  ];
}

export function pointGap(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function formatTomlNum(v) {
  const s = (+v).toFixed(4).replace(/\.?0+$/, "");
  return s.includes(".") ? s : `${s === "-0" ? "0" : s}.0`;
}

export function formatTomlList(v) {
  return `[${v.map(formatTomlNum).join(", ")}]`;
}

/** Extract a fresh editable element config from WASM presets. */
export function elementOfPreset(presets, name) {
  const e = presets.elements[name];
  if (!e) throw new Error(`Unknown SlashFX element: ${name}`);
  return {
    element: name,
    traits: { ...e.traits },
    colours: structuredClone(e.colours),
    layers: { ...(e.layers || {}) }
  };
}

/** Create the default starter SlashFX project state. */
export function createStockSlashState(presets) {
  return {
    ...elementOfPreset(presets, "fire"),
    start: 3,
    impact: 10,
    end: 13,
    after: 0.42,
    fps: 24,
    ref: "demo",
    frames: 24,
    green: false,
    keys: Array.from({ length: 11 }, (_, i) => {
      const a = ((-158 + i * 21) * Math.PI) / 180;
      return {
        f: i + 3,
        base: [700, 530],
        tip: clampStageXY(700 + 482 * Math.cos(a), 530 + 426 * Math.sin(a))
      };
    })
  };
}

/** Hermite/Catmull-Rom interpolation of blade base & tip at fractional frame. */
export function lerpSlashPose(keys, frame) {
  const i = keys.findIndex(k => k.f >= frame);
  if (i <= 0 || keys[i].f === frame) {
    return structuredClone(keys[i < 0 ? keys.length - 1 : i]);
  }
  const a = keys[i - 1];
  const b = keys[i];
  const c = keys[i - 2] || a;
  const d = keys[i + 1] || b;
  const u = (frame - a.f) / (b.f - a.f);
  const h = b.f - a.f;

  function curve(key) {
    return [0, 1].map(axis => {
      const x = a[key][axis];
      const y = b[key][axis];
      const v0 = (h * (y - c[key][axis])) / Math.max(1e-6, b.f - c.f);
      const v1 = (h * (d[key][axis] - x)) / Math.max(1e-6, d.f - a.f);
      return clampVal(
        mixVal(x, y, u * u * (3 - 2 * u)) + u * (1 - u) * (v0 * (1 - u) - v1 * u),
        0,
        axis ? SLASH_STAGE_H : SLASH_STAGE_W
      );
    });
  }

  return { f: frame, base: curve("base"), tip: curve("tip") };
}

/** Insert or replace a keyframe at `k.f`, keeping keys sorted by frame. */
export function putSlashKey(keys, k) {
  const next = keys.filter(p => p.f !== k.f);
  next.push({ f: k.f, base: clampStageXY(k.base[0], k.base[1]), tip: clampStageXY(k.tip[0], k.tip[1]) });
  next.sort((a, b) => a.f - b.f);
  return next;
}

/** Proportionally redistribute keyframes across a new `[start, end]` frame span. */
export function spreadSlashKeys(keys, start, end) {
  const a = keys[0].f;
  const b = keys[keys.length - 1].f;
  const spanSrc = Math.max(1, b - a);
  const spanDst = Math.max(1, end - start);
  const frames = new Set(keys.map(k => start + Math.round(((k.f - a) * spanDst) / spanSrc)));
  return Array.from(frames, f => {
    const pose = lerpSlashPose(keys, mixVal(a, b, (f - start) / spanDst));
    return {
      f,
      base: clampStageXY(pose.base[0], pose.base[1]),
      tip: clampStageXY(pose.tip[0], pose.tip[1])
    };
  });
}

/** Convert a freehand tip stroke into evenly arc-length-sampled keyframes, preserving base motion. */
export function keysFromStroke(points, currentKeys, start, end) {
  if (!points || points.length < 2) return null;
  const len = [0];
  for (let i = 1; i < points.length; i++) {
    len.push(len[len.length - 1] + pointGap(points[i - 1], points[i]));
  }
  const totalLen = len[len.length - 1];
  if (totalLen < 22) return null;

  const count = Math.min(17, Math.max(2, end - start + 1));
  return Array.from({ length: count }, (_, i) => {
    const f = start + Math.round(((end - start) * i) / (count - 1));
    const u = (f - start) / Math.max(1, end - start);
    const v = u * totalLen;
    const j = Math.max(1, len.findIndex(l => l >= v));
    const a = points[j - 1];
    const b = points[j];
    const r = (v - len[j - 1]) / Math.max(0.01, len[j] - len[j - 1]);
    const base = lerpSlashPose(currentKeys, f).base;
    return {
      f,
      base: clampStageXY(base[0], base[1]),
      tip: clampStageXY(mixVal(a[0], b[0], r), mixVal(a[1], b[1], r))
    };
  });
}

/** Project one of the bundled 3D slash presets onto the 1440x960 side-view stage. */
export function keysFromPresetPattern(presets, name, start, end) {
  const preset = presets.paths[name];
  if (!preset) throw new Error(`Unknown SlashFX path preset: ${name}`);
  const poses = preset.key.map((k, f) => {
    const project = ([x, y, z]) => [x, -y + z * 0.4];
    return { f, base: project(k.base), tip: project(k.tip) };
  });
  const points = poses.flatMap(k => [k.base, k.tip]);
  const xs = points.map(v => v[0]);
  const ys = points.map(v => v[1]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const dx = Math.max(1e-4, Math.max(...xs) - x0);
  const dy = Math.max(1e-4, Math.max(...ys) - y0);
  const scale = Math.min(1020 / dx, 720 / dy);
  for (const p of points) {
    p[0] = 720 + (p[0] - x0 - dx / 2) * scale;
    p[1] = 475 + (p[1] - y0 - dy / 2) * scale;
  }
  return spreadSlashKeys(poses, start, end);
}

/** Horizontally mirror all keyframes across the stage centerline. */
export function mirrorSlashKeys(keys) {
  return keys.map(k => ({
    f: k.f,
    base: clampStageXY(SLASH_STAGE_W - k.base[0], k.base[1]),
    tip: clampStageXY(SLASH_STAGE_W - k.tip[0], k.tip[1])
  }));
}

export function slashEase(x) {
  return x * (0.3 + 0.7 * x * (3 - 2 * x));
}

export function slashUnEase(u) {
  let a = 0;
  let b = 1;
  for (let i = 0; i < 20; i++) {
    const m = (a + b) / 2;
    if (slashEase(m) < u) a = m;
    else b = m;
  }
  return (a + b) / 2;
}

export function slashSwingDuration(s) {
  return (s.end - s.start) / s.fps;
}

export function slashLifeDuration(s) {
  return slashSwingDuration(s) + s.after;
}

export function slashFrameSeconds(s, f) {
  return (f - s.start) / s.fps;
}

export function slashTotalFrames(s) {
  return Math.max(s.frames, s.end + Math.ceil(s.fps * s.after));
}

/** Compile the trajectory state into SlashFX WASM `path.toml`. */
export function buildSlashPathToml(s) {
  const span = s.end - s.start;
  const hit = clampVal(slashEase((s.impact - s.start) / span), 0.05, 0.95);
  const toWorld = ([x, y]) => [(x - SLASH_STAGE_W / 2) / SLASH_PPM, (SLASH_STAGE_H - y) / SLASH_PPM, 0];
  const pos = u => lerpSlashPose(s.keys, s.start + slashUnEase(u) * span);
  const target = toWorld(pos(hit).tip);
  const path = [
    `swing = ${formatTomlNum(slashSwingDuration(s))}`,
    `life = ${formatTomlNum(slashLifeDuration(s))}`,
    `hit = ${formatTomlNum(hit)}`,
    "player = [0.0, 0.0, 0.0]",
    `target = ${formatTomlList([target[0], target[1] - 0.95, -0.32])}`,
    "[camera]",
    "eye = [0.0, 2.0, 9.0]",
    "look_at = [0.0, 2.0, 0.0]"
  ];
  const count = clampVal(span * 4, 40, 192);
  let travel = 0;
  let prev = null;
  for (let i = 0; i <= count; i++) {
    const k = pos(i / count);
    if (prev) travel += pointGap(prev, k.tip);
    prev = k.tip;
    path.push("[[key]]", `base = ${formatTomlList(toWorld(k.base))}`, `tip = ${formatTomlList(toWorld(k.tip))}`);
  }
  if (travel < 6) {
    throw new Error("剑尖几乎没动，请再画一条轨迹");
  }
  return `${path.join("\n")}\n`;
}

/** Compile the element traits, colours, and layer overrides into SlashFX WASM `element.toml`. */
export function buildSlashElementToml(s) {
  const lines = [
    `name = "${s.element}"`,
    "[traits]",
    ...Object.entries(s.traits).map(([k, v]) => `${k} = ${formatTomlNum(v)}`),
    "[colours]",
    ...Object.entries(s.colours).map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
  ];
  const layerEntries = Object.entries(s.layers || {});
  if (layerEntries.length) {
    lines.push("[layers]", ...layerEntries.map(([k, v]) => `${k} = ${formatTomlNum(v)}`));
  }
  lines.push("");
  return lines.join("\n");
}

/** Build a preset sweep path TOML string (used for material preview thumbnails). */
export function buildPresetPathToml(presetPath) {
  return [
    `swing = ${formatTomlNum(presetPath.swing)}`,
    `life = ${formatTomlNum(presetPath.life)}`,
    `hit = ${formatTomlNum(presetPath.hit)}`,
    `player = ${formatTomlList(presetPath.player)}`,
    `target = ${formatTomlList(presetPath.target)}`,
    ...presetPath.key.flatMap(v => [
      "[[key]]",
      `base = ${formatTomlList(v.base)}`,
      `tip = ${formatTomlList(v.tip)}`
    ])
  ].join("\n");
}

/** Validate an imported `slashfx-path/1` motion object against presets. */
export function validateSlashProject(s, presets) {
  if (
    !s ||
    !SLASH_ELEMENT_IDS.includes(s.element) ||
    !Array.isArray(s.keys) ||
    s.keys.length < 2 ||
    s.keys.length > 900
  ) {
    throw new Error("无效的轨迹工程");
  }
  const int = (x, a, b) => Number.isInteger(x) && a <= x && x <= b;
  const num = (x, a, b) => Number.isFinite(x) && a <= x && x <= b;

  if (
    !int(s.frames, 3, 3600) ||
    !int(s.fps, 1, 120) ||
    !int(s.start, 1, s.frames - 2) ||
    !int(s.end, s.start + 2, s.frames) ||
    !int(s.impact, s.start + 1, s.end - 1) ||
    !num(s.after, 0.05, 2) ||
    typeof s.ref !== "string" ||
    (s.ref === "demo" && s.frames !== 24)
  ) {
    throw new Error("时间轴参数不正确");
  }

  let last = s.start - 1;
  for (const k of s.keys) {
    if (
      !int(k.f, last + 1, s.end) ||
      ![k.base, k.tip].every(
        v => Array.isArray(v) && v.length === 2 && num(v[0], 0, SLASH_STAGE_W) && num(v[1], 0, SLASH_STAGE_H)
      )
    ) {
      throw new Error("控制点超出画布");
    }
    last = k.f;
  }
  if (s.keys[0].f !== s.start || last !== s.end) {
    throw new Error("缺少首尾关键帧");
  }

  for (const [key, min] of Object.entries(SLASH_TRAIT_MINS)) {
    if (!num(s.traits?.[key], min, 1)) {
      throw new Error("材质数据不正确");
    }
  }

  const expectedColors = presets?.elements?.[s.element]?.colours
    ? Object.keys(presets.elements[s.element].colours)
    : Object.keys(s.colours || {});

  if (
    !Array.isArray(s.colours?.body) ||
    !s.colours.body.length ||
    !expectedColors.every(k =>
      [s.colours[k]].flat().every(x => typeof x === "string" && /^#[0-9a-f]{6}$/i.test(x))
    )
  ) {
    throw new Error("配色无效");
  }

  const layers = s.layers || {};
  for (const [k, v] of Object.entries(layers)) {
    const [lo, hi] = SLASH_LAYER_RANGES[k] || [0, 1.5];
    if (!SLASH_LAYER_KEYS.includes(k) || !num(v, lo, hi)) {
      throw new Error("图层设置无效");
    }
  }

  return {
    ...s,
    green: Boolean(s.green),
    colours: Object.fromEntries(expectedColors.map(k => [k, structuredClone(s.colours[k])])),
    traits: Object.fromEntries(Object.keys(SLASH_TRAIT_MINS).map(k => [k, s.traits[k]])),
    layers: { ...layers }
  };
}

export function serializeSlashProject(s) {
  return JSON.stringify(
    {
      format: SLASH_PROJECT_FORMAT,
      stage: [SLASH_STAGE_W, SLASH_STAGE_H],
      motion: s
    },
    null,
    2
  );
}

/** Build an uncompressed (store-mode) ZIP archive as a Uint8Array. */
export function buildZipUint8Array(files) {
  const crc32 = bytes => {
    let c = ~0;
    for (let idx = 0; idx < bytes.length; idx++) {
      c ^= bytes[idx];
      for (let i = 0; i < 8; i++) {
        c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
      }
    }
    return ~c >>> 0;
  };
  const textEnc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;

  const packWords = (...entries) => {
    const total = entries.reduce((sum, [n]) => sum + n, 0);
    const view = new DataView(new ArrayBuffer(total));
    let pos = 0;
    for (const [n, val] of entries) {
      if (n === 4) view.setUint32(pos, val, true);
      else view.setUint16(pos, val, true);
      pos += n;
    }
    return new Uint8Array(view.buffer);
  };

  for (const [name, rawData] of files) {
    const data = rawData instanceof Uint8Array ? rawData : new Uint8Array(rawData);
    const nm = textEnc.encode(name);
    const common = [
      [2, 0],
      [2, 0],
      [2, 0],
      [2, 33],
      [4, crc32(data)],
      [4, data.length],
      [4, data.length],
      [2, nm.length],
      [2, 0]
    ];
    parts.push(packWords([4, 0x04034b50], [2, 20], ...common), nm, data);
    central.push(
      packWords([4, 0x02014b50], [2, 20], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]),
      nm
    );
    offset += 30 + nm.length + data.length;
  }

  const centralLen = central.reduce((sum, p) => sum + p.length, 0);
  const eocd = packWords(
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, files.length],
    [2, files.length],
    [4, centralLen],
    [4, offset],
    [2, 0]
  );

  const chunks = [...parts, ...central, eocd];
  const totalBytes = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}

const BAYER_4X4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5
];

/**
 * Optional Anormal VFX Studio pixel-art post-processor for SlashFX RGBA cells:
 * - Downsamples cleanly via box-area averaging to `targetSize` (crisp square pixel grid)
 * - Hard-quantizes alpha (alpha threshold) for authentic pixel silhouettes
 * - Optionally maps luminance onto a 7-step Anormal palette with 4x4 Bayer dithering
 */
export function applyPixelPostProcess(rgba, srcW, srcH, opts = {}) {
  const targetW = clampVal(Math.round(Number(opts.targetWidth || opts.targetSize) || srcW), 16, srcW);
  const targetH = clampVal(Math.round(Number(opts.targetHeight || opts.targetSize) || srcH), 16, srcH);
  const paletteRgb = Array.isArray(opts.paletteRgb) && opts.paletteRgb.length === 7 ? opts.paletteRgb : null;
  const dither = opts.dither !== false;
  const alphaCut = clampVal(Number(opts.alphaCut ?? 28), 1, 220);

  const out = new Uint8ClampedArray(targetW * targetH * 4);
  const scaleX = srcW / targetW;
  const scaleY = srcH / targetH;

  for (let ty = 0; ty < targetH; ty++) {
    const sy0 = Math.floor(ty * scaleY);
    const sy1 = Math.max(sy0 + 1, Math.min(srcH, Math.ceil((ty + 1) * scaleY)));
    for (let tx = 0; tx < targetW; tx++) {
      const sx0 = Math.floor(tx * scaleX);
      const sx1 = Math.max(sx0 + 1, Math.min(srcW, Math.ceil((tx + 1) * scaleX)));

      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      let wSum = 0;
      let count = 0;

      for (let sy = sy0; sy < sy1; sy++) {
        const row = sy * srcW;
        for (let sx = sx0; sx < sx1; sx++) {
          const i = (row + sx) * 4;
          const a = rgba[i + 3];
          count++;
          if (a > 0) {
            rSum += rgba[i] * a;
            gSum += rgba[i + 1] * a;
            bSum += rgba[i + 2] * a;
            wSum += a;
          }
          aSum += a;
        }
      }

      const avgA = count > 0 ? aSum / count : 0;
      const o = (ty * targetW + tx) * 4;
      if (avgA < alphaCut || wSum <= 0) {
        out[o] = 0;
        out[o + 1] = 0;
        out[o + 2] = 0;
        out[o + 3] = 0;
        continue;
      }

      const r = clampVal(Math.round(rSum / wSum), 0, 255);
      const g = clampVal(Math.round(gSum / wSum), 0, 255);
      const b = clampVal(Math.round(bSum / wSum), 0, 255);

      if (paletteRgb) {
        // Perceptual luminance weighted slightly by peak channel for glowing slashes
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        const peak = Math.max(r, g, b) / 255;
        const energy = clampVal(lum * 0.65 + peak * 0.35, 0, 1);
        const bayer = dither ? (BAYER_4X4[((ty & 3) << 2) | (tx & 3)] / 16 - 0.5) * 0.85 : 0;
        const level = clampVal(Math.round(energy * 6 + bayer), 0, 6);
        const col = paletteRgb[level];
        out[o] = col[0];
        out[o + 1] = col[1];
        out[o + 2] = col[2];
        out[o + 3] = avgA >= Math.min(255, alphaCut * 2.2) ? 255 : Math.round(clampVal(avgA * 1.4, 96, 255));
      } else {
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
        out[o + 3] = Math.round(clampVal(avgA, 0, 255));
      }
    }
  }

  return { rgba: out, width: targetW, height: targetH };
}

/**
 * Fit 4 cubic Bezier control points from a sampled polyline (exact endpoints + 1/3 & 2/3 least-squares).
 */
function fitCubicBezier(samples) {
  const n = samples.length;
  if (n < 2) return [[20, 64], [48, 32], [80, 32], [108, 64]];
  const p0 = samples[0];
  const p3 = samples[n - 1];
  if (n === 2) {
    return [
      [Math.round(p0[0]), Math.round(p0[1])],
      [Math.round(mixVal(p0[0], p3[0], 1 / 3)), Math.round(mixVal(p0[1], p3[1], 1 / 3))],
      [Math.round(mixVal(p0[0], p3[0], 2 / 3)), Math.round(mixVal(p0[1], p3[1], 2 / 3))],
      [Math.round(p3[0]), Math.round(p3[1])]
    ];
  }
  const q1 = samples[Math.max(1, Math.round((n - 1) / 3))];
  const q2 = samples[Math.min(n - 2, Math.round(((n - 1) * 2) / 3))];
  // Exact inverse of cubic Bezier evaluated at t = 1/3 and t = 2/3
  const solve = axis => {
    const a0 = p0[axis];
    const a3 = p3[axis];
    const b1 = q1[axis] - (8 / 27) * a0 - (1 / 27) * a3;
    const b2 = q2[axis] - (1 / 27) * a0 - (8 / 27) * a3;
    // (12/27) P1 + (6/27) P2 = b1 ; (6/27) P1 + (12/27) P2 = b2
    const p1 = (3 * (2 * b1 - b2)) / 2;
    const p2 = (3 * (2 * b2 - b1)) / 2;
    return [p1, p2];
  };
  const [x1, x2] = solve(0);
  const [y1, y2] = solve(1);
  return [
    [Math.round(p0[0]), Math.round(p0[1])],
    [Math.round(x1), Math.round(y1)],
    [Math.round(x2), Math.round(y2)],
    [Math.round(p3[0]), Math.round(p3[1])]
  ];
}

/**
 * Convert a SlashFX hand-drawn trajectory into Anormal VFX Studio 2D Workbench Ribbon geometry + timing + element/palette.
 */
export function convertSlashToRibbonNodeData(slashState, stageW = 128, stageH = 128) {
  const sampleCount = 19;
  const poses = Array.from({ length: sampleCount }, (_, i) =>
    lerpSlashPose(slashState.keys, mixVal(slashState.start, slashState.end, i / (sampleCount - 1)))
  );

  // Measure bounding box of blade sweep (tip + inner edge at 45% toward base)
  const tipPts = poses.map(p => p.tip);
  const innerPts = poses.map(p => [
    mixVal(p.tip[0], p.base[0], 0.36),
    mixVal(p.tip[1], p.base[1], 0.36)
  ]);
  const allPts = [...tipPts, ...innerPts];
  const minX = Math.min(...allPts.map(p => p[0]));
  const maxX = Math.max(...allPts.map(p => p[0]));
  const minY = Math.min(...allPts.map(p => p[1]));
  const maxY = Math.max(...allPts.map(p => p[1]));
  const bw = Math.max(24, maxX - minX);
  const bh = Math.max(24, maxY - minY);
  const padX = stageW * 0.12;
  const padY = stageH * 0.12;
  const scale = Math.min((stageW - padX * 2) / bw, (stageH - padY * 2) / bh);
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;

  const mapPt = ([x, y]) => [
    clampVal(stageW * 0.5 + (x - cx) * scale, 2, stageW - 2),
    clampVal(stageH * 0.5 + (y - cy) * scale, 2, stageH - 2)
  ];

  const mappedTip = tipPts.map(mapPt);
  const mappedInner = innerPts.map(mapPt);
  const centerCtrl = fitCubicBezier(mappedTip);
  const innerCtrl = fitCubicBezier(mappedInner);

  // Estimate ribbon peak width from average blade sweep thickness
  let sumBlade = 0;
  for (let i = 0; i < mappedTip.length; i++) {
    sumBlade += pointGap(mappedTip[i], mappedInner[i]);
  }
  const avgWidth = clampVal(Math.round((sumBlade / mappedTip.length) * 0.9), 6, Math.round(Math.min(stageW, stageH) * 0.32));

  const spanFrames = Math.max(4, slashState.end - slashState.start + 1);
  const peakRatio = clampVal((slashState.impact - slashState.start) / Math.max(1, slashState.end - slashState.start), 0.15, 0.85);
  const frameStart = 2;
  const frameEnd = Math.min(28, frameStart + Math.min(20, spanFrames + Math.round(slashState.after * 10)));
  const peakFrame = clampVal(Math.round(frameStart + (frameEnd - frameStart) * peakRatio), frameStart + 1, frameEnd - 1);

  const mapped = SLASH_TO_STUDIO_MAPPING[slashState.element] || SLASH_TO_STUDIO_MAPPING.fire;

  return {
    elementId: mapped.elementId,
    paletteId: mapped.paletteId,
    slashElement: slashState.element,
    frameStart,
    frameEnd,
    peakFrame,
    geometry: {
      mode: "dual",
      center: centerCtrl,
      inner: innerCtrl,
      width: { start: 0.08, peak: avgWidth, end: 0.12, peakAt: Number(peakRatio.toFixed(2)) },
      bias: 0.25,
      flip: false
    }
  };
}
