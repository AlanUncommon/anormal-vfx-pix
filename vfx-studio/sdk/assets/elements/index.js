/**
 * Elements (Layer 1): 7-step hue-shifted ramp + continuous physical motion parameters +
 * crisp pixel micro-physics `decorate()` + immutable audioKit ID.
 */
import { fbm2 } from "../../core/math.js";

const pick = (pts, rng) => pts[(rng() * pts.length) | 0];

export const fire = {
  id: "fire", type: "element", name: "火", audioKit: "fire",
  description: "像素流火 · 顺势平流翻涌的连绵焰浪、负空间火洞与剥离火片",
  palette: ["#1c0710", "#59131e", "#a8241d", "#e3561e", "#ff9524", "#ffe15e", "#fffbe0"],
  motion: { rise: -1.4, jitter: 2.2, breakup: 0.65, hollowCore: false },
  decorate(surf, pts, ctx) {
    if (!pts.length) return;
    const { w, h, edgeDist, level } = surf;
    const f = ctx.frame || 0;
    const seed = ctx.seed || 7;

    // Average motion flow across silhouette edge so the flame mantle streams cohesively
    let avgFx = 0, avgFy = 0;
    for (let i = 0; i < pts.length; i++) {
      const idx = surf.index(pts[i][0], pts[i][1]);
      if (idx >= 0) { avgFx += surf.flowX[idx]; avgFy += surf.flowY[idx]; }
    }
    const fl = Math.hypot(avgFx, avgFy);
    // Flame streams opposite to weapon velocity + upward heat buoyancy
    let streamX = fl > 0.2 ? -(avgFx / fl) * 0.85 : 0;
    let streamY = fl > 0.2 ? -(avgFy / fl) * 0.85 - 0.55 : -1.0;
    const sl = Math.hypot(streamX, streamY) || 1;
    streamX /= sl; streamY /= sl;

    // 1. Cohesive flowing flame mantle sculpted on the distance field via advected FBM turbulence
    const tShiftX = -streamX * f * 0.52;
    const tShiftY = -streamY * f * 0.52;
    const maxBand = 10;

    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        const d = edgeDist[i];
        if (d === 0 || d > maxBand) continue;

        // Domain-warped FBM for organic, sweeping pixel flame billows & cutouts
        const warpX = (fbm2(x * 0.08 + tShiftX * 0.7, y * 0.08 + tShiftY * 0.7, seed + 13, 2) - 0.5) * 6.5;
        const warpY = (fbm2(x * 0.08 + tShiftX * 0.7 + 19, y * 0.08 + tShiftY * 0.7, seed + 29, 2) - 0.5) * 6.5;

        // Directional stretch along stream vector makes flames flow cleanly
        const sx = (x + warpX) * 0.095 + tShiftX;
        const sy = (y + warpY) * 0.095 + tShiftY;
        const nBroad = fbm2(sx, sy, seed + 3, 3);
        const nDetail = fbm2(sx * 2.2 + 7, sy * 2.2 - f * 0.25, seed + 47, 2);

        // Strong contrast between deep troughs (0..1px) and surging flame crests (up to 10px)
        const rx = x - surf.cx, ry = y - surf.cy;
        const rl = Math.hypot(rx, ry) || 1;
        const align = (rx / rl) * streamX + (ry / rl) * streamY; // -1..1
        const crest = Math.max(0, (nBroad - 0.34) * 1.55);
        const reach = (1.5 + Math.max(0, align + 0.3) * 5.2) * (0.35 + crest * 1.35);

        // Natural pixel flame cutouts carved by detail turbulence
        const heat = (1 - d / Math.max(1.2, reach)) + (nDetail - 0.52) * 0.45;
        if (heat <= 0.08) continue;

        let lv;
        if (heat > 0.72 && d <= 2) lv = 5;
        else if (heat > 0.50) lv = 4;
        else if (heat > 0.30) lv = 3;
        else if (heat > 0.16) lv = 2;
        else lv = 1;

        surf.putBehind(x, y, lv);
      }
    }

    // 2. Crisp detached flame wisps & hot sparks carried downstream
    const sparkCount = Math.min(12, Math.max(4, Math.ceil(pts.length * 0.06)));
    for (let k = 0; k < sparkCount; k++) {
      const [bx, by] = pick(pts, ctx.rng);
      const dist = 6 + ctx.rng() * 12;
      const jitter = (fbm2(bx * 0.15, by * 0.15 + f * 0.4, seed + 83, 2) - 0.5) * 8;
      const ex = bx + streamX * dist - streamY * jitter;
      const ey = by + streamY * dist + streamX * jitter;
      const hot = dist < 12;
      surf.put(ex, ey, hot ? 6 : 5, streamX, streamY);
      if (k % 2 === 0) {
        surf.putBehind(ex - streamX, ey - streamY, hot ? 4 : 3);
        surf.putBehind(ex - streamX * 2, ey - streamY * 2, 2);
      }
      if (hot && k % 3 === 0) surf.addLight(ex, ey, 4.5, 0.28);
    }
  }
};

export const ice = {
  id: "ice", type: "element", name: "冰", audioKit: "ice",
  description: "寒霜色阶 · 凝滞冻结 · 尖锐菱形冰晶棱刺与寒芒",
  palette: ["#061126", "#102b59", "#1a5596", "#2c93d4", "#68e1ff", "#ccf9ff", "#ffffff"],
  motion: { rise: 0, jitter: 0, breakup: 0.18, hollowCore: false },
  decorate(surf, pts, ctx) {
    if (!pts.length) return;
    const n = Math.min(10, Math.ceil(pts.length * 0.08));
    for (let k = 0; k < n; k++) {
      const [x, y] = pick(pts, ctx.rng);
      const dx = ctx.rng() < 0.5 ? -1 : 1, dy = ctx.rng() < 0.5 ? -1 : 1;
      const len = 2 + ((ctx.rng() * 4) | 0);
      for (let s = 1; s <= len; s++) {
        surf.put(x + dx * s, y + dy * s, s === len ? 6 : (s > 1 ? 5 : 3));
      }
      if (k % 2 === 0) {
        surf.put(x, y - 1, 6); surf.put(x, y + 1, 4);
        surf.put(x - 1, y, 4); surf.put(x + 1, y, 4);
      }
    }
  }
};

export const thunder = {
  id: "thunder", type: "element", name: "雷", audioKit: "thunder",
  description: "高压雷紫色阶 · 锯齿瞬闪 · 击穿静电短弧",
  palette: ["#11072e", "#2b1670", "#4d32cc", "#4c7cf5", "#7be8ff", "#e2fcff", "#fffff0"],
  motion: { rise: 0, jitter: 2.6, breakup: 0.30, hollowCore: false },
  decorate(surf, pts, ctx) {
    if (!pts.length) return;
    const n = Math.min(8, Math.ceil(pts.length * 0.07));
    for (let k = 0; k < n; k++) {
      const [x, y] = pick(pts, ctx.rng);
      const mx = x + Math.round((ctx.rng() - 0.5) * 9), my = y + Math.round((ctx.rng() - 0.5) * 9);
      const ex = mx + Math.round((ctx.rng() - 0.5) * 8), ey = my + Math.round((ctx.rng() - 0.5) * 8);
      surf.line(x, y, mx, my, 5);
      surf.line(mx, my, ex, ey, 6);
      if (k % 2 === 0) surf.addLight(mx, my, 4, 0.35);
    }
  }
};

export const venom = {
  id: "venom", type: "element", name: "毒", audioKit: "venom",
  description: "酸腐毒绿色阶 · 重力粘稠下滴 · 腐蚀气泡毒珠",
  palette: ["#130a21", "#1d3823", "#2d6e28", "#5bb828", "#a8ee36", "#e4ff82", "#fbffe0"],
  motion: { rise: 1.5, jitter: 0.9, breakup: 0.52, hollowCore: false },
  decorate(surf, pts, ctx) {
    if (!pts.length) return;
    const n = Math.min(12, Math.ceil(pts.length * 0.09));
    for (let k = 0; k < n; k++) {
      const [x, y] = pick(pts, ctx.rng);
      const drop = 2 + ((ctx.rng() * 7) | 0);
      surf.put(x, y + 1, 2);
      surf.put(x, y + drop - 1, 4);
      surf.put(x, y + drop, 5);
      surf.putBehind(x, y + drop + 1, 1);
    }
  }
};

export const voidElement = {
  id: "void", type: "element", name: "虚空", audioKit: "void",
  description: "深渊暗紫色阶 · 黑曜空洞暗核 · 玫红空间折射缘",
  palette: ["#05010d", "#1d073b", "#4f127a", "#9924a8", "#e64292", "#ff99cc", "#fff0fa"],
  motion: { rise: -0.25, jitter: 0.5, breakup: 0.36, hollowCore: true },
  decorate(surf, pts, ctx) {
    if (!pts.length) return;
    const n = Math.min(10, Math.ceil(pts.length * 0.08));
    for (let k = 0; k < n; k++) {
      const [x, y] = pick(pts, ctx.rng);
      const i = surf.index(x, y);
      if (i >= 0) { surf.level[i] = 1; surf.tint[i] = surf.activeTint; }
      surf.put(x + 1, y, 5);
      surf.put(x - 1, y, 4);
      if (k % 3 === 0) surf.put(x, y - 2, 6);
    }
  }
};

export const holy = {
  id: "holy", type: "element", name: "圣辉", audioKit: "holy",
  description: "帝王圣金色阶 · 轻盈上升神辉 · 十字星芒微粒",
  palette: ["#1c1205", "#4a300c", "#8f5f16", "#d49a24", "#ffd24d", "#fff0a6", "#ffffff"],
  motion: { rise: -0.85, jitter: 0.2, breakup: 0.24, hollowCore: false },
  decorate(surf, pts, ctx) {
    if (!pts.length) return;
    const n = Math.min(10, Math.ceil(pts.length * 0.07));
    for (let k = 0; k < n; k++) {
      const [x, y0] = pick(pts, ctx.rng);
      const y = y0 - (2 + ((ctx.rng() * 5) | 0));
      surf.put(x, y, 6);
      surf.put(x + 1, y, 4); surf.put(x - 1, y, 4);
      surf.put(x, y + 1, 4); surf.put(x, y - 1, 4);
      surf.addLight(x, y, 4, 0.28);
    }
  }
};

export default [fire, ice, thunder, venom, voidElement, holy];
