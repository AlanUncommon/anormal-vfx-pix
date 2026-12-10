import { IndexSurface } from "../../../sdk/core/index-surface.js";
import { composeSurface } from "../../../sdk/core/compositor.js";
import {
  clamp,
  easeInOutCubic,
  easeOutCubic,
  fbm2,
  hash2,
  lerp,
  mulberry32,
  noise2,
  smoothstep
} from "../../../sdk/core/math.js";
import * as PIXELFX_KIT from "../../../sdk/core/pixelfx-kit.js";

export function hasVisiblePixels(rgba) {
  for (let i = 3; i < rgba.length; i += 16) if (rgba[i] > 10) return true;
  return false;
}

export function renderBodySampleFrames(sample, rgb, frameCount = 26) {
  const dur = Number(sample?.durationSec) > 0.12 ? Number(sample.durationSec) : 1.0;
  const raw = [];
  for (let f = 0; f < frameCount; f++) {
    const t = (0.02 + (f / Math.max(1, frameCount - 1)) * 0.94) * dur;
    const surf = new IndexSurface(128, 128);
    try { sample.draw(surf, t); } catch {}
    const front = new Uint8ClampedArray(128 * 128 * 4);
    const back = new Uint8ClampedArray(128 * 128 * 4);
    composeSurface(surf, [rgb], front, back, 0.92);
    for (let i = 0; i < back.length; i += 4) {
      if (front[i + 3] > 0) {
        back[i] = front[i];
        back[i + 1] = front[i + 1];
        back[i + 2] = front[i + 2];
        back[i + 3] = front[i + 3];
      }
    }
    raw.push(back);
  }
  const nonBlank = raw.filter(hasVisiblePixels);
  return nonBlank.length >= 4 ? nonBlank : raw;
}

export function tryCompileUserDrawCode(code, { throwOnError = false } = {}) {
  if (!code || !/draw\s*\(/.test(code)) return null;
  try {
    const exportedNames = [];
    const cleaned = code
      .replace(/^\s*import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
      .replace(/^\s*export\s*\{[^}]*\};?\s*$/gm, "")
      .replace(/export\s+default\s+/g, "const __default_export__ = ")
      .replace(/export\s+(?:const|let|var)\s+([A-Za-z0-9_$]+)/g, (_, name) => {
        exportedNames.push(name);
        return `const ${name}`;
      })
      .replace(/export\s+function\s+([A-Za-z0-9_$]+)/g, (_, name) => {
        exportedNames.push(name);
        return `function ${name}`;
      });
    const probeList = [
      "typeof __default_export__ !== 'undefined' ? __default_export__ : null",
      ...exportedNames.map(n => `typeof ${n} !== 'undefined' ? ${n} : null`),
      "typeof draw === 'function' ? { draw } : null"
    ];
    const body = `{\n${cleaned}\nconst __candidates__ = [${probeList.join(", ")}];\nfor (const c of __candidates__) { if (c && typeof c.draw === "function") return c; }\nreturn null;\n}`;
    const easeInOutQuad = t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
    const easeInCubic = t => Math.pow(clamp(t), 3);
    const easeOutQuad = t => 1 - (1 - clamp(t)) * (1 - clamp(t));
    const scope = {
      clamp, lerp, smoothstep, easeOutCubic, easeInCubic, easeInOutCubic,
      easeInOutQuad, easeOutQuad, mulberry32, hash2, noise2,
      valueNoise2: noise2, fbm2, ...PIXELFX_KIT
    };
    const fn = new Function(...Object.keys(scope), body);
    const obj = fn(...Object.values(scope));
    return obj && typeof obj.draw === "function" ? obj : null;
  } catch (error) {
    if (throwOnError) throw error;
    return null;
  }
}
