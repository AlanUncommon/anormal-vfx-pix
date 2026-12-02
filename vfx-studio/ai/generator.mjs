/**
 * Dual-Channel Text-to-VFX Generator (OpenAI-compatible HTTP API + Local CLI fallback).
 * - Dynamically loads matching Sub-Skill SKILL.md + strict code/JSON skeleton template
 * - Runs static security scanner + isolated Node Worker 3-frame render verification
 * - Auto-retries up to 2 times with error feedback on compilation/sandbox failures
 * - Persists verified assets to vfx-studio/projects/.generated/ for 0-reload ESM hot-loading
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { indexModuleSections, formatOutline, extractFocusedContext, parseAndApplyPatches } from "./code-indexer.mjs";

const AI_DIR = path.dirname(fileURLToPath(import.meta.url));
const STUDIO_DIR = path.resolve(AI_DIR, "..");
const PROJECTS_DIR = path.join(STUDIO_DIR, "projects");
const GENERATED_DIR = path.join(PROJECTS_DIR, ".generated");
const HISTORY_DIR = path.join(GENERATED_DIR, ".history");
const MANIFEST_PATH = path.join(GENERATED_DIR, "manifest.json");
const CONFIG_PATH = path.join(PROJECTS_DIR, ".ai-config.json");
const SDK_CORE_DIR = path.join(STUDIO_DIR, "sdk", "core");
const SUBSKILLS_DIR = path.resolve(STUDIO_DIR, "../.agents/skills/craft-pixel-vfx-composable/subskills");

const ALLOWED_IMPORTS = new Set(["math.js", "bezier.js", "timeline.js", "ribbon.js", "index-surface.js"]);

const FORBIDDEN_PATTERNS = [
  [/\beval\s*\(/, "eval() is forbidden"],
  [/\bnew\s+Function\b/, "new Function is forbidden"],
  [/\bFunction\s*\(/, "Function() is forbidden"],
  [/\bfetch\s*\(/, "fetch() is forbidden"],
  [/\bXMLHttpRequest\b/, "XMLHttpRequest is forbidden"],
  [/\bWebSocket\b/, "WebSocket is forbidden"],
  [/\bimport\s*\(/, "dynamic import() inside generated asset is forbidden"],
  [/\b(window|document|globalThis|process|require)\b/, "host/DOM globals are forbidden"],
  [/\bchild_process\b|\bnode:fs\b/, "Node built-in modules are forbidden"],
  [/\bMath\.random\b/, "Math.random() is forbidden; use deterministic mulberry32 or hash2"]
];

export function detectLocalClis() {
  const found = [];
  for (const cmd of ["claude", "codex", "gemini"]) {
    try {
      const p = execFileSync("which", [cmd], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (p) found.push({ id: cmd, path: p });
    } catch {}
  }
  return found;
}

export function readAiConfig() {
  const clis = detectLocalClis();
  let saved = {};
  if (fs.existsSync(CONFIG_PATH)) {
    try { saved = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")); } catch {}
  }
  return {
    provider: saved.provider || (saved.apiKey ? "openai" : (clis[0] ? "cli" : "openai")),
    baseUrl: saved.baseUrl || "https://api.openai.com/v1",
    apiKey: saved.apiKey || "",
    model: saved.model || "gpt-4o-mini",
    cliTool: saved.cliTool || (clis[0]?.id || "claude"),
    cliModel: saved.cliModel || "sonnet",
    detectedClis: clis
  };
}

export function saveAiConfig(patch) {
  fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  const prev = readAiConfig();
  const next = {
    provider: patch.provider || prev.provider,
    baseUrl: (patch.baseUrl ?? prev.baseUrl).trim(),
    apiKey: patch.apiKey !== undefined ? patch.apiKey.trim() : prev.apiKey,
    model: (patch.model ?? prev.model).trim(),
    cliTool: patch.cliTool || prev.cliTool,
    cliModel: patch.cliModel || prev.cliModel || "sonnet"
  };
  const tmp = `${CONFIG_PATH}.tmp.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(tmp, CONFIG_PATH);
  return readAiConfig();
}

function backupPathFor(kind, id) {
  return path.join(HISTORY_DIR, kind, `${id}.prev.js`);
}

export function hasBackupSnapshot(kind, id) {
  if (!/^[a-z0-9_-]+$/i.test(kind) || !/^[a-z0-9_-]+$/i.test(id)) return false;
  return fs.existsSync(backupPathFor(kind, id));
}

function saveBackupSnapshot(kind, id, source) {
  const dir = path.join(HISTORY_DIR, kind);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(backupPathFor(kind, id), source, "utf8");
}

export function revertGeneratedAsset(kind, id) {
  if (!/^[a-z0-9_-]+$/i.test(kind) || !/^[a-z0-9_-]+$/i.test(id)) {
    throw new Error("Invalid asset kind or id");
  }
  const bak = backupPathFor(kind, id);
  if (!fs.existsSync(bak)) throw new Error("没有可撤销的历史版本快照");
  const curPath = path.join(GENERATED_DIR, kind, `${id}.js`);
  const prevSrc = fs.readFileSync(bak, "utf8");
  const curSrc = fs.existsSync(curPath) ? fs.readFileSync(curPath, "utf8") : "";
  fs.writeFileSync(curPath, prevSrc, "utf8");
  // Swap backup so user can even toggle back if desired
  if (curSrc) fs.writeFileSync(bak, curSrc, "utf8");
  else fs.unlinkSync(bak);

  const manifest = readGeneratedManifest();
  const existing = manifest.assets.find(a => a.kind === kind && a.id === id);
  const entry = {
    ...(existing || { kind, id, name: id, description: "" }),
    url: `/api/generated/module?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}&v=${Date.now()}`,
    hasBackup: hasBackupSnapshot(kind, id),
    revertedAt: new Date().toISOString()
  };
  manifest.assets = [entry, ...manifest.assets.filter(a => !(a.kind === kind && a.id === id))];
  writeGeneratedManifest(manifest);
  return { ok: true, entry };
}

export function readGeneratedManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) return { assets: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
    const list = Array.isArray(parsed?.assets) ? parsed.assets : [];
    return {
      assets: list.map(a => ({ ...a, hasBackup: hasBackupSnapshot(a.kind, a.id) }))
    };
  } catch {
    return { assets: [] };
  }
}

function writeGeneratedManifest(manifest) {
  fs.mkdirSync(GENERATED_DIR, { recursive: true });
  const tmp = `${MANIFEST_PATH}.tmp.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), "utf8");
  fs.renameSync(tmp, MANIFEST_PATH);
}

export function deleteGeneratedAsset(kind, id) {
  const manifest = readGeneratedManifest();
  manifest.assets = manifest.assets.filter(a => !(a.kind === kind && a.id === id));
  writeGeneratedManifest(manifest);
  const fp = path.join(GENERATED_DIR, kind, `${id}.js`);
  if (fs.existsSync(fp)) fs.unlinkSync(fp);
  return manifest;
}

export function getGeneratedModuleSource(kind, id) {
  if (!/^[a-z0-9_-]+$/i.test(kind) || !/^[a-z0-9_-]+$/i.test(id)) return null;
  const fp = path.join(GENERATED_DIR, kind, `${id}.js`);
  if (!fs.existsSync(fp)) return null;
  return fs.readFileSync(fp, "utf8");
}

export function staticSafetyCheck(code) {
  const issues = [];
  if (typeof code !== "string" || code.length < 40) {
    return { ok: false, issues: ["Generated code is empty or too short"] };
  }
  if (code.length > 32000) {
    return { ok: false, issues: ["Generated code exceeds 32KB safety limit"] };
  }
  for (const [rx, msg] of FORBIDDEN_PATTERNS) {
    if (rx.test(code)) issues.push(msg);
  }
  // Validate every import specifier
  const impRx = /\bimport\s+[^;]*?\s+from\s+["']([^"']+)["']/g;
  let m;
  while ((m = impRx.exec(code)) !== null) {
    const spec = m[1];
    const base = path.basename(spec);
    const validPrefix = spec.startsWith("/sdk/core/") || spec.startsWith("../../sdk/core/") || spec.startsWith("../../core/");
    if (!validPrefix || !ALLOWED_IMPORTS.has(base)) {
      issues.push(`Disallowed import "${spec}". Only /sdk/core/{math,bezier,timeline,ribbon,index-surface}.js are permitted.`);
    }
  }
  if (!/\bexport\s+default\b/.test(code)) {
    issues.push("Code must contain `export default { ... }`");
  }
  return { ok: issues.length === 0, issues };
}

export function runSandboxTest(code, kind, timeoutMs = 2500, customAudio = false) {
  return new Promise(resolve => {
    const worker = new Worker(path.join(AI_DIR, "sandbox-worker.mjs"), {
      workerData: { code, kind, sdkCoreDir: SDK_CORE_DIR, customAudio }
    });
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      worker.terminate();
      resolve({ ok: false, error: `Sandbox execution timed out after ${timeoutMs}ms (possible infinite loop)` });
    }, timeoutMs);

    worker.on("message", msg => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      resolve(msg);
    });
    worker.on("error", err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: err?.message || String(err) });
    });
  });
}

function readSubskill(name) {
  const p = path.join(SUBSKILLS_DIR, name, "SKILL.md");
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
}

function normalizeImportsToSdkWeb(code) {
  return code.replace(
    /(from\s+["'])(?:\.\.\/\.\.\/sdk\/core\/|\.\.\/\.\.\/core\/|\/sdk\/core\/)([a-zA-Z0-9_-]+\.js)(["'])/g,
    "$1/sdk/core/$2$3"
  );
}

function extractCodeBlock(text) {
  const s = String(text || "").trim();
  const blocks = [...s.matchAll(/```(?:js|javascript|mjs|json)?\s*\r?\n([\s\S]*?)```/gi)];
  if (blocks.length) {
    // Pick the longest fenced block (avoids matching tiny inline snippets)
    blocks.sort((a, b) => b[1].length - a[1].length);
    return blocks[0][1].trim();
  }
  // Handle unclosed opening fence (e.g., model hit length or omitted closing ```)
  const openOnly = s.match(/^```(?:js|javascript|mjs|json)?\s*\r?\n([\s\S]*)$/i);
  return (openOnly ? openOnly[1] : s).trim();
}

function formatSketchBlueprint(sketchContext) {
  if (!sketchContext || !Array.isArray(sketchContext.curves) || !sketchContext.curves.length) return "";
  const fps = sketchContext.fps || 24;
  const frameCount = sketchContext.frameCount || 24;
  const dur = Number((frameCount / Math.max(1, fps)).toFixed(3));
  const lines = [
    `MULTI-CURVE & REGION CHOREOGRAPHY BLUEPRINT (MUST FOLLOW STRICTLY):`,
    `- Subject Name: ${sketchContext.name || "自定义特效主体"}`,
    `- Timeline: ${frameCount} frames @ ${fps} fps -> set \`durationSec: ${dur}\` in export default`,
    ...(sketchContext.globalPrompt ? [`- Overall Direction / Style: ${sketchContext.globalPrompt}`] : []),
    `- Elements (128x128 stage coordinates, origin top-left):`
  ];
  for (const c of sketchContext.curves) {
    if (c.mode === "ellipse" || c.kind === "region") {
      const shapeTag = c.isCircle ? "circle region/contour" : "ellipse region/contour";
      lines.push(
        `  * Region #${c.index} [${shapeTag}, center=(${c.cx}, ${c.cy}), rx=${c.rx}, ry=${c.ry}, rotation=${c.rotationDeg ?? 0}deg, active t=${c.tStart}s..${c.tEnd}s (frames ${c.frameStart}-${c.frameEnd}), peak=${c.tPeak}s (frame ${c.peakFrame})]:`,
        `    intent: "${c.note || "在此椭圆/圆形区域内的主体范围或轮廓效果"}"`
      );
    } else {
      const ptsStr = JSON.stringify(c.points || []);
      const dirStr = Array.isArray(c.dir) ? `(${c.dir[0]}, ${c.dir[1]}), angle=${c.angleDeg ?? 0}deg` : "";
      lines.push(
        `  * Trajectory #${c.index} [${c.mode === "bezier" ? "cubic-bezier 4pts" : "smooth-spline"}, active t=${c.tStart}s..${c.tEnd}s (frames ${c.frameStart}-${c.frameEnd}), peak=${c.tPeak}s (frame ${c.peakFrame}), len=${c.lengthPx ?? 0}px, dir=${dirStr}]:`,
        `    points: ${ptsStr}`,
        `    intent: "${c.note || "沿此轨迹的主体视觉流"}"`
      );
    }
  }
  lines.push(
    `IMPLEMENTATION RULES FOR BLUEPRINT:`,
    `1. For Trajectories: import \`ArcCurve\` from "/sdk/core/bezier.js" for 4-point cubic-bezier curves (e.g. \`const c1 = new ArcCurve(pts); const p = c1.at(s); // {x, y, tx, ty}\`) or write a small smooth polyline sampler for smooth-spline curves.`,
    `2. For Regions (ellipse/circle contours): place the magic circle, shockwave ring, barrier dome, explosion zone, or ground impact EXACTLY at \`(cx, cy)\` with radii \`(rx, ry)\` and rotation \`rot = rotationDeg * Math.PI / 180\`. When rotation is 0 you can use \`surf.ring(cx, cy, rx, ry, ...)\` directly; when rotated, transform local points \`(rx*cos(a), ry*sin(a))\` by \`(cos(rot), sin(rot))\`.`,
    `3. Strictly obey each element's time window [tStart, tEnd] and peak time tPeak, and render the exact visual concept described in its \`intent\`.`,
    `4. Label each element's rendering block with \`// @section draw:elem1 | #1 ...\` so future surgical edits can target individual curves/regions cleanly.`,
    `5. Keep white-box lv 1..6 shading, volumetric surf.poly()/surf.quadRibbon()/surf.ring()/surf.glint(), and call surf.addDarkRim(2) at the very end of draw().`
  );
  return lines.join("\n");
}

function buildPromptForTarget(targetKind, userPrompt, uniqueId, { mode = "fast", existingCode = "", customAudio = false, sketchContext = null } = {}) {
  if (targetKind === "palette") {
    return {
      isJson: true,
      system: `You are a pixel-art VFX colorist. Return ONLY a valid JSON object (no prose) for a luminance-monotonic 7-step pixel VFX palette.
Format:
{
  "name": "简短中文名(2-5字)",
  "description": "一句话描述",
  "colors": ["#hex0", "#hex1", "#hex2", "#hex3", "#hex4", "#hex5", "#hex6"]
}
Rules:
- colors[0] is darkest halo/shadow (luminance 5-15%), colors[1] is 1px crisp dark rim, ..., colors[5] highlight, colors[6] near-white hot core.
- Luminance must strictly increase from index 0 to index 6.`,
      user: `请为以下特效描述设计 7 阶像素色板：${userPrompt}`
    };
  }

  if (targetKind === "projectile_cfg") {
    return {
      isJson: true,
      system: `You are a pixel VFX designer. Return ONLY a valid JSON object configuring a projectile node:
{
  "name": "简短中文名",
  "shape": "orb | arrow | bolt | shard",
  "path": "arc | linear | wave | curve",
  "easing": "linear | accel | easeOut | easeInOut",
  "arcHeight": 16,
  "waveAmp": 10,
  "waveCycles": 2,
  "frameStart": 1,
  "frameEnd": 15,
  "headRadius": 6,
  "trailLen": 0.45
}`,
      user: `请根据描述配置投射物参数：${userPrompt}`
    };
  }

  if (targetKind === "emitter_cfg") {
    return {
      isJson: true,
      system: `You are a pixel VFX designer. Return ONLY a valid JSON object configuring a seamless-loop status emitter node:
{
  "name": "简短中文名",
  "pattern": "shield | orbit | rise | frost | heal",
  "count": 14,
  "radius": 26,
  "squash": 0.45,
  "cycles": 1,
  "size": 2.4
}`,
      user: `请根据描述配置循环状态发射器参数：${userPrompt}`
    };
  }

  const INDEX_SURFACE_API = `IndexSurface API (128x128 white-box grid, lv 0=empty, 1=dark rim/core, 2..4=body volume, 5=bright, 6=hot white core):
- surf.w, surf.h (both 128)
- surf.put(x, y, lv, fx=0, fy=0): max-blend pixel write (only overwrites if lv is higher)
- surf.putBehind(x, y, lv): write only into empty pixels (behind existing foreground)
- surf.disk(cx, cy, r, lv, fx=0, fy=0): filled pixel disk
- surf.poly(pts, lvOrFn, fx=0, fy=0): scanline polygon fill! pts=[[x,y],...]; lvOrFn is constant 1..6 or (x,y)=>lv. PREFER THIS for sharp jaws, blades, crystals, runes, armor/skull silhouettes!
- surf.quadRibbon(p0, p1, p2, wStart, wMid, wEnd, lvEdge=2, lvMid=4, lvCore=6, fx=0, fy=0): auto-dense continuous tapered Bezier ribbon (zero comb gaps)! PREFER THIS for curved horns, crescent slashes, lightning arcs, vortex tails, flame tendrils!
- surf.ring(cx, cy, rx, ry, width=3, lvCore=6, lvMid=4, lvEdge=2, wobbleFn=null): auto-dense elliptical shockwave ring (zero comb gaps)! wobbleFn=(angle,cosA,sinA)=>offsetPx.
- surf.glint(cx, cy, ax, ay): crisp 4-point star impact flash!
- surf.line(x0, y0, x1, y1, lv): 1px line (use for thin wind streaks/sparks ONLY, NEVER main shapes)
- surf.addLight(x, y, r, amount): local Bayer pixel glow (4 args, amount ~0.2..0.8)
- surf.addDarkRim(minNeighborLv=2): adds crisp 1px lv=1 outline around all drawn pixels — MUST be called AT THE VERY END of draw() after all shapes are drawn!
- surf.level (Uint8Array), surf.edgeDist (Uint8Array, 0=inside, 1..10=distance outside), surf.flowX/Y (Float32Array)
Math imports from "/sdk/core/math.js": clamp, lerp, smoothstep (supports both 1-arg smoothstep(t) and 3-arg smoothstep(a,b,x)), easeOutCubic, easeInOutCubic, fbm2, hash2, mulberry32`;

  const GOLDEN_BODY_REF = `// GOLDEN REFERENCE (AAA pixel VFX quality — multi-phase timing, volumetric tapered arcs, FBM jagged rift, dark core + hot rim, @section anchors, addDarkRim at END):
import { clamp, lerp, smoothstep, fbm2 } from "/sdk/core/math.js";
const outExpo = t => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp(t)));
export default {
  id: "ref_dim_slash", type: "body", archetype: "detached", name: "次元斩击", durationSec: 1.2, audio: { material: "steel" },
  draw(surf, t) {
    const CX = surf.w * 0.5, CY = surf.h * 0.5;
    // @section draw:slash_arc | 主体斩弧（0.12-0.52s）：锥形体积剑弧与外刃高光
    if (t > 0.12 && t < 0.52) {
      const lt = t - 0.12, headU = outExpo(lt / 0.08), tailU = lt <= 0.14 ? 0 : smoothstep((lt - 0.14) / 0.26);
      for (let i = 0; i <= 56; i++) {
        const f = i / 56, u = lerp(tailU, headU, f), ang = lerp(-2.2, 0.85, u);
        const px0 = CX + Math.cos(ang) * 46, py0 = CY + Math.sin(ang) * 26;
        const nx = Math.cos(ang), ny = Math.sin(ang);
        const halfW = 9 * (1 - 0.6 * tailU) * Math.pow(Math.sin(f * Math.PI), 0.65);
        for (let j = 0; j <= Math.max(3, Math.ceil(halfW * 2)); j++) {
          const k = (j / Math.max(3, Math.ceil(halfW * 2))) * 2 - 1;
          const lv = (1 - k) * halfW <= 1.8 && f > 0.2 ? 6 : (k > 0 ? 5 : (k > -0.5 ? 4 : 2));
          surf.put(px0 + nx * k * halfW, py0 + ny * k * halfW, lv, nx, ny);
        }
      }
    }
    // @section draw:spatial_rift | 次元裂隙（0.48-1.15s）：FBM锯齿裂口、暗核与炽白裂边
    if (t >= 0.48 && t < 1.15) {
      const age = t - 0.48, openU = outExpo(age / 0.07), closeU = age < 0.28 ? 0 : smoothstep((age - 0.28) / 0.35);
      const halfLen = lerp(50, 8, closeU) * openU, maxHalfW = lerp(12, 0.6, closeU) * openU;
      for (let y = CY - 52; y <= CY + 52; y++) for (let x = CX - 52; x <= CX + 52; x++) {
        const dx = x - CX, dy = y - CY, u = dx * 0.96 - dy * 0.26, v = dx * 0.26 + dy * 0.96;
        if (Math.abs(u) > halfLen) continue;
        const uf = Math.abs(u) / Math.max(1, halfLen);
        const jag = (fbm2(u * 0.16 + 4.2, (v >= 0 ? 1.7 : 9.3) + age * 2.5, 9) - 0.48) * 5.8;
        const lw = Math.max(0, maxHalfW * Math.pow(1 - uf * uf, 0.78) + jag), av = Math.abs(v);
        if (av > lw + 2) continue;
        const lv = av < lw * 0.52 && closeU < 0.7 ? 1 : (av < lw * 0.78 ? 6 : (av < lw + 0.8 ? 4 : 2));
        surf.put(x, y, lv, 0.26 * Math.sign(v), 0.96 * Math.sign(v));
      }
      surf.addLight(CX, CY, 24 * (1 - closeU * 0.5), 0.65 * (1 - closeU));
    }
    // @section draw:telemetry | 末尾暗边收口与遥测返回
    surf.addDarkRim(3);
    const impact = t >= 0.48 && t < 0.62 ? 1 - (t - 0.48) / 0.14 : 0;
    return { impact, energy: clamp(0.6 + impact * 0.4), headX: CX, headY: CY, maxWidth: 22 };
  }
};`;

  const GOLDEN_TEXTURE_REF = `// GOLDEN REFERENCE (crisp tapered pixel blade brush with hot outer edge, FBM internal energy streaks, trailing breakup):
import { clamp, fbm2, hash2 } from "/sdk/core/math.js";
import { standardTimeline } from "/sdk/core/timeline.js";
export default {
  id: "ref_blade", type: "texture", name: "月牙剑气", darkRim: true, audio: { material: "steel" },
  timeline: (life, revealFrac) => standardTimeline(life, revealFrac, { headPow: 2.6, hold: 0.12, thinOut: 0.45 }),
  sample({ s, v, rel, cross, life, erode, seed }) {
    const n = fbm2(s * 7.5 + seed * 0.1, v * 4.5 - life * 2.2, seed);
    if (erode > 0 && n < erode * 0.85 * (1 - rel * 0.45)) return 0;
    if (v > 0.78 && rel > 0.22) return 6;
    if (v > 0.52) return n > 0.42 ? 5 : 4;
    if (v > 0.24) return n > 0.52 ? 4 : 3;
    return n > 0.48 && hash2(Math.floor(s * 36), Math.floor(v * 14), seed) > 0.35 ? 2 : 0;
  }
};`;

  const GOLDEN_TRAIT_REF = `// GOLDEN REFERENCE (reads surf.edgeDist & surf.flowX/Y, writes crisp tapered arcs/sparks via surf.put / putBehind):
import { clamp, fbm2 } from "/sdk/core/math.js";
export default {
  id: "ref_crackle", type: "trait", name: "边缘电弧", stage: "overlay",
  params: { intensity: { label: "强度", min: 0.3, max: 2.0, step: 0.1, value: 1.0 } },
  apply(surf, ctx, params) {
    const pts = surf.edgePoints || [];
    if (!pts.length) return;
    const count = Math.round(6 * (params.intensity ?? 1));
    for (let k = 0; k < count; k++) {
      const p = pts[Math.floor(ctx.rng() * pts.length)];
      let x = p[0], y = p[1], ang = ctx.rng() * Math.PI * 2;
      for (let s = 0; s < 10; s++) {
        ang += (ctx.rng() - 0.5) * 1.1;
        x += Math.cos(ang) * 1.8; y += Math.sin(ang) * 1.8;
        surf.put(x, y, s < 3 ? 6 : (s < 7 ? 5 : 3));
      }
    }
  }
};`;

  const GOLDEN_ELEMENT_REF = `// GOLDEN REFERENCE (cohesive distance-field advected FBM flowing pixel mantle using surf.edgeDist + putBehind so blade core stays crisp):
import { fbm2 } from "/sdk/core/math.js";
export default {
  id: "ref_fire", type: "element", name: "流火", audioKit: "fire",
  palette: ["#1e0502", "#5c1104", "#a82406", "#e8500a", "#ff9214", "#ffd94a", "#fffce0"],
  motion: { rise: -1.1, jitter: 1.2, breakup: 0.38, hollowCore: false },
  decorate(surf, pts, ctx) {
    const W = surf.w, H = surf.h, t = ctx.frame * 0.24, seed = (ctx.seed || 101) * 0.17;
    for (let y = 2; y < H - 2; y++) {
      const row = y * W;
      for (let x = 2; x < W - 2; x++) {
        const d = surf.edgeDist[row + x];
        if (d < 1 || d > 9) continue;
        const warp = (fbm2(x * 0.11 + seed, y * 0.11 + t * 0.9, 5) - 0.5) * 5.0;
        const n = fbm2((x + warp) * 0.14, (y + t * 2.4) * 0.14, 7);
        const reach = 2.0 + n * 7.2;
        if (d > reach) continue;
        const r = d / reach;
        const lv = r < 0.26 ? 5 : (r < 0.55 ? 4 : (r < 0.8 ? 3 : 2));
        surf.putBehind(x, y, lv);
      }
    }
  }
};`;

  const sketchDuration = sketchContext?.frameCount
    ? Number((sketchContext.frameCount / Math.max(1, sketchContext.fps || 24)).toFixed(3))
    : 1.0;

  const skillMap = {
    body: {
      subskill: "body-design",
      reference: GOLDEN_BODY_REF,
      skeleton: `import { clamp, lerp, smoothstep, easeOutCubic, fbm2, mulberry32 } from "/sdk/core/math.js";
${sketchContext?.curves?.length ? `import { ArcCurve } from "/sdk/core/bezier.js";\n` : ""}
export default {
  id: "${uniqueId}",
  type: "body",
  name: "${(sketchContext?.name || "中文名(2-6字)").replace(/"/g, "")}",
  archetype: "detached", // "detached" | "impact"
  durationSec: ${sketchDuration},
  description: "一句话视觉特征描述",
  audio: { material: "arc" }, // steel | air | arc | flame | glass | gravity | blast
  draw(surf, t) {
    const W = surf.w, H = surf.h, cx = W * 0.5, cy = H * 0.5;
    const p = clamp(t / this.durationSec, 0, 1);
    const rng = mulberry32(101 + Math.floor(t * 24) * 37);
    // Multi-phase volumetric shapes (anticipation -> burst/strike -> FBM dissolve), then surf.addDarkRim(2) at the END!
    return { impact: 0, energy: 0.5, headX: cx, headY: cy, maxWidth: 16 };
  }
};`
    },
    texture: {
      subskill: "texture-design",
      reference: GOLDEN_TEXTURE_REF,
      skeleton: `import { clamp, fbm2, hash2 } from "/sdk/core/math.js";
import { standardTimeline } from "/sdk/core/timeline.js";

export default {
  id: "${uniqueId}",
  type: "texture",
  name: "中文名(2-6字)",
  description: "一句话笔触描述",
  darkRim: true,
  audio: { material: "steel" }, // steel | air | arc | flame | glass
  timeline: (life, revealFrac) => standardTimeline(life, revealFrac, { headPow: 2.4, hold: 0.12, thinOut: 0.48 }),
  sample({ s, v, rel, cross, life, erode, reveal, seed }) {
    // Return 0..6 white-box level
    return 0;
  }
};`
    },
    trait: {
      subskill: "trait-design",
      reference: GOLDEN_TRAIT_REF,
      skeleton: `import { clamp, fbm2 } from "/sdk/core/math.js";

export default {
  id: "${uniqueId}",
  type: "trait",
  name: "中文名(2-6字)",
  stage: "overlay", // "trail" | "surface" | "deform" | "overlay"
  description: "一句话动态修饰描述",
  params: {
    intensity: { label: "强度", min: 0.2, max: 2.0, step: 0.1, value: 1.0 }
  },
  apply(surf, ctx, params) {
    // Mutate IndexSurface using surf.level, surf.edgeDist, surf.put, surf.putBehind, surf.addLight; use ctx.rng (never Math.random)
  }
};`
    },
    element: {
      subskill: "element-design",
      reference: GOLDEN_ELEMENT_REF,
      skeleton: `import { fbm2 } from "/sdk/core/math.js";

export default {
  id: "${uniqueId}",
  type: "element",
  name: "中文名(1-3字)",
  audioKit: "fire", // fire | ice | thunder | venom | void | holy
  description: "一句话物理微粒描述",
  palette: ["#100818", "#2a1640", "#4f2c78", "#834db8", "#b980e8", "#e3c4ff", "#ffffff"],
  motion: { rise: -0.8, jitter: 1.4, breakup: 0.4, hollowCore: false },
  decorate(surf, pts, ctx) {
    if (!pts.length) return;
    // Use surf.edgeDist, surf.flowX/Y, surf.putBehind / surf.put, ctx.rng (never Math.random)
  }
};`
    }
  };

  const spec = skillMap[targetKind];
  if (!spec) throw new Error(`Unsupported targetKind: ${targetKind}`);
  const subskillDoc = readSubskill(spec.subskill);

  const deepAddon = mode === "deep"
    ? `\nDEEP QUALITY MODE DIRECTIVE:
- Keep internal reasoning concise (under 1000 words) so full token budget goes to clean, complete JS code.
- Architect a dramatic 3-phase combat animation choreography (Phase 1 anticipation/implosion -> Phase 2 explosive iconic asymmetric silhouette with layered foreground/midground/background volume -> Phase 3 impact shockwave + FBM organic erosion & clean dissolve).
- Use surf.poly(), surf.quadRibbon(), surf.ring(), and surf.glint() heavily for razor-sharp, gap-free pixel silhouettes instead of crude ovals or 1px lines.
- Maximize dark-vs-bright contrast: pair lv=1 dark cavities/cores against lv=5..6 hot leading edges, and ALWAYS finish with surf.addDarkRim(2).`
    : "";

  const sketchBlueprint = formatSketchBlueprint(sketchContext);
  const sketchAudioHint = (customAudio && sketchContext?.curves?.length)
    ? `\n  5. CURVE TIMING SYNC: Align major audio transients/whooshes/impacts to the curve peak times: ${sketchContext.curves.map(c => `Curve #${c.index} @ t=${c.tPeak}s (${c.note || "burst"})`).join("; ")}.`
    : "";

  const audioAddon = customAudio
    ? `\n---\nAUDIO DESIGN SUB-SKILL (REQUIRED because customAudio is ON):\n${readSubskill("audio-design")}\n---
CUSTOM DSP CONTRACT — You MUST add an \`audioFx(L, R, ctx)\` method to the exported default object:
- Signature: \`audioFx(L, R, ctx)\` where \`L\` and \`R\` are Float32Array(Math.floor(ctx.sr * ctx.durationSec)) stereo buffers (add into them via \`L[i] += ...; R[i] += ...\`).
- \`ctx\` provides: \`{ sr: 44100, durationSec, impacts: [{ t, strength, pan }], peakSec, env, seed, rng, params }\`.
- Follow the Audio Design Sub-Skill strictly:
  1. NO raw harsh white-noise hiss (use 1-pole smoothed brown/pink noise or resonant modal sine clusters).
  2. Align main bursts/transients to \`ctx.impacts\` (or \`ctx.peakSec\`), NEVER hardcode fixed unrelated timestamps.
  3. 100% deterministic using \`ctx.rng()\` (NEVER Math.random()).
  4. Keep peak amplitude clean (~0.3..0.85), zero NaN/Infinity, smooth fade-in/fade-out envelopes (no clicks).${sketchAudioHint}`
    : "";

  const isEdit = Boolean(existingCode);
  const userMsg = isEdit
    ? `以下是当前已生成的像素特效完整代码（id="${uniqueId}"），请保留其优秀部分并根据用户的修改意见进行高质量改写升级：\n\`\`\`js\n${existingCode}\n\`\`\`\n\n${sketchBlueprint ? `${sketchBlueprint}\n\n` : ""}用户修改意见：${userPrompt}`
    : sketchBlueprint
      ? `请严格按照以下多曲线分镜蓝图与每条曲线的意图备注，设计并实现高质感像素特效主体（id="${uniqueId}"）：\n\n${sketchBlueprint}\n\n补充说明：${userPrompt}`
      : `请设计并实现以下高质感像素特效资产：${userPrompt}`;

  return {
    isJson: false,
    system: `You are an elite pixel-art game VFX engineer (Dead Cells / Hyper Light Drifter / Blasphemous caliber) writing a single zero-dependency ES Module plugin for VFX Studio.
Follow the Sub-Skill specification below strictly:
---
${subskillDoc}
---
${INDEX_SURFACE_API}
${spec.reference ? `\n---\n${spec.reference}\n---` : ""}${deepAddon}${audioAddon}
STRICT RULES:
1. Output ONLY raw JavaScript code inside a single \`\`\`js ... \`\`\` block. No explanation text.
2. Only import from "/sdk/core/math.js", "/sdk/core/bezier.js", or "/sdk/core/timeline.js".
3. NEVER use Math.random(), eval(), Function(), fetch(), window, document, or process. Use ctx.rng or mulberry32().
4. Write ONLY white-box semantic levels 1..6 (never hardcode RGB colors).
5. VISUAL QUALITY BAR: NEVER draw flat 1px stick lines or crude ovals! Use surf.poly(), surf.quadRibbon(), surf.ring(), and surf.glint() for dense, gap-free silhouettes, multi-phase timing, FBM organic breakup, and ALWAYS call surf.addDarkRim(2) AT THE VERY END of draw().
6. SELF-INDEXING SECTION ANCHORS (REQUIRED for fast surgical AI edits): Place a concise 1-line anchor comment above every top-level helper function AND every logical visual/audio phase inside draw()/sample()/apply()/decorate()/audioFx():
   \`// @section <id> | <8-20字简略中文描述，说明画什么/什么声音与时间段>\`
   Examples: \`// @section helper:drawArray | 底部旋转法阵（椭圆外环与符文）\`, \`// @section draw:charge | 蓄势阶段（0-0.18s）：暗核坍缩\`, \`// @section audio:impact | 落地重击（钢刃瞬态+胸腔低频）\`. Keep each anchor to ONE short line (no verbose multi-line comments).
7. Keep id strictly equal to "${uniqueId}".
8. Follow this exact export skeleton:
\`\`\`js
${spec.skeleton}
\`\`\``,
    user: userMsg
  };
}

async function callOpenAiCompatible(cfg, system, messages, { mode = "fast", maxTokensOverride = null } = {}) {
  if (!cfg.apiKey) throw new Error("未配置 API Key，请在 AI 设置中填写 API Key 或切换为本机 CLI 通道");
  const url = `${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const isReasoner = /reasoner|r1|o1|o3/i.test(cfg.model || "");
  const payload = {
    model: cfg.model || "gpt-4o-mini",
    max_tokens: maxTokensOverride || (isReasoner ? 32768 : 8192),
    messages: [{ role: "system", content: system }, ...messages]
  };
  if (!isReasoner) payload.temperature = 0.4;
  let res = null;
  let lastNetErr = null;
  for (let netTry = 1; netTry <= 3; netTry++) {
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`
        },
        body: JSON.stringify(payload)
      });
      lastNetErr = null;
      break;
    } catch (err) {
      lastNetErr = err;
      if (netTry < 3) await new Promise(r => setTimeout(r, 600 * netTry));
    }
  }
  if (lastNetErr || !res) {
    throw new Error(`网络请求失败 (${lastNetErr?.cause?.code || lastNetErr?.message || "fetch failed"})，请重试`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  const choice = data?.choices?.[0];
  const content = choice?.message?.content;
  if (!content) {
    if (choice?.finish_reason === "length") {
      throw new Error("思考过程耗尽了输出额度，正在切换重试");
    }
    throw new Error("模型返回为空");
  }
  if (choice?.finish_reason === "length") {
    throw new Error("模型输出超过长度被截断");
  }
  return content;
}

function readClaudeDirectFastChannel(mode = "fast") {
  try {
    const p = path.join(os.homedir(), ".claude", "settings.json");
    if (!fs.existsSync(p)) return null;
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    const base = String(j?.env?.ANTHROPIC_BASE_URL || "");
    const token = String(j?.env?.ANTHROPIC_AUTH_TOKEN || "");
    if (!token || !/deepseek\.com/i.test(base)) return null;
    return {
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: token,
      model: mode === "deep" ? "deepseek-reasoner" : "deepseek-chat"
    };
  } catch {
    return null;
  }
}

async function callLocalCli(cfg, system, messages, { mode = "fast" } = {}) {
  const cli = cfg.cliTool || "claude";
  // Fast/Deep direct HTTP path when local Claude CLI is backed by DeepSeek
  if (cli === "claude" && cfg.cliModel !== "default") {
    const direct = readClaudeDirectFastChannel(mode);
    if (direct) {
      try {
        return await callOpenAiCompatible(direct, system, messages, { mode });
      } catch (err) {
        // If deep reasoner exhausts reasoning budget and returns empty content, gracefully fallback to deepseek-chat with deep prompt
        if (mode === "deep" && /额度|为空|截断/.test(err.message)) {
          return callOpenAiCompatible({ ...direct, model: "deepseek-chat" }, system, messages, { mode });
        }
        throw err;
      }
    }
  }

  const combined = [
    `[SYSTEM]\n${system}`,
    ...messages.map(m => `[${m.role.toUpperCase()}]\n${m.content}`)
  ].join("\n\n");

  return new Promise((resolve, reject) => {
    const args = cli === "claude"
      ? [
          "-p",
          "--output-format", "text",
          "--tools", "",
          "--strict-mcp-config",
          "--no-session-persistence",
          "--disable-slash-commands",
          "--effort", mode === "deep" ? "high" : "low",
          ...(cfg.cliModel && cfg.cliModel !== "default" ? ["--model", cfg.cliModel] : [])
        ]
      : (cli === "codex" ? ["exec", "-"] : ["-p", combined]);
    const child = spawn(cli, args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`本机 ${cli} CLI 调用超时 (150s)`));
    }, 150000);

    child.stdout.on("data", d => { stdout += d.toString("utf8"); });
    child.stderr.on("data", d => { stderr += d.toString("utf8"); });
    child.on("error", err => { clearTimeout(timer); reject(new Error(`启动 ${cli} 失败: ${err.message}`)); });
    child.on("close", code => {
      clearTimeout(timer);
      const out = stdout.trim();
      if (code !== 0) reject(new Error(`${cli} 退出码 ${code}: ${stderr.trim() || out}`));
      else if (!out) reject(new Error(`${cli} 返回为空（请确认服务具备网络权限且 ${cli} 已登录）`));
      else resolve(out);
    });
    if (cli === "claude" || cli === "codex") {
      child.stdin.write(combined, "utf8");
      child.stdin.end();
    }
  });
}

async function invokeModel(cfg, system, messages, opts = {}) {
  if (cfg.provider === "cli") return callLocalCli(cfg, system, messages, opts);
  return callOpenAiCompatible(cfg, system, messages, opts);
}

async function locateEditSections(cfg, sections, userPrompt, { customAudio = false } = {}) {
  const outline = formatOutline(sections);
  const validIds = new Set(sections.map(s => s.id));
  const sys = `You are a code locator for a pixel VFX JS module.
Given the file's structural outline and the user's edit request, select ONLY the minimal section IDs that need to be read/modified.
Return ONLY valid JSON:
{"sectionIds":["id1","id2"],"needAudio":false}
Rules:
- Pick 1 to 5 section IDs from the outline that directly relate to the request.
- NEVER select audioFx sections unless the user mentions sound/audio OR customAudio is requested.
- If the request changes a visual element drawn by a helper function (e.g. fn:drawArray) AND its call site in draw(), include both.`;
  const usr = `customAudio=${customAudio}\nUser edit request: ${userPrompt}\n\nFile outline:\n${outline}`;
  try {
    const raw = await invokeModel(cfg, sys, [{ role: "user", content: usr }], { mode: "fast", maxTokensOverride: 512 });
    const parsed = JSON.parse(extractCodeBlock(raw));
    const picked = (Array.isArray(parsed?.sectionIds) ? parsed.sectionIds : []).filter(id => validIds.has(id));
    if (picked.length) {
      return { sectionIds: picked.slice(0, 6), needAudio: Boolean(parsed?.needAudio) || customAudio };
    }
  } catch {}
  // Safe fallback: pick all non-audioFx sections if visual, or audioFx if customAudio
  const fallback = sections
    .filter(s => (customAudio ? true : s.kind !== "audioFx"))
    .slice(0, 6)
    .map(s => s.id);
  return { sectionIds: fallback, needAudio: customAudio };
}

async function runSurgicalEdit({ cfg, kind, uniqueId, existingCode, prompt, mode = "fast", customAudio = false, sketchContext = null }) {
  const sections = indexModuleSections(existingCode);
  const lineCount = existingCode.split(/\r?\n/).length;

  let selectedIds = sections.map(s => s.id);
  let needAudio = customAudio;
  let focusedSource = existingCode;

  if (lineCount > 160 && sections.length > 3) {
    const loc = await locateEditSections(cfg, sections, prompt, { customAudio });
    selectedIds = loc.sectionIds;
    needAudio = loc.needAudio || selectedIds.some(id => id.startsWith("audioFx"));
    // If customAudio is requested on a file that doesn't have audioFx yet, include the tail of export default
    if (customAudio && !sections.some(s => s.kind === "audioFx")) {
      const lastSec = sections[sections.length - 1];
      if (lastSec && !selectedIds.includes(lastSec.id)) selectedIds.push(lastSec.id);
    }
    focusedSource = extractFocusedContext(existingCode, sections, selectedIds);
  } else {
    needAudio = customAudio || /音效|声音|audio/i.test(prompt);
  }

  const compactApi = `IndexSurface API (128x128 white-box lv 0..6, 1=dark rim/core, 2..4=volume, 5..6=hot):
- surf.put(x,y,lv,fx,fy), surf.putBehind(x,y,lv), surf.disk(cx,cy,r,lv,fx,fy), surf.line(x0,y0,x1,y1,lv)
- surf.poly(pts, lvOrFn, fx, fy): scanline polygon fill
- surf.quadRibbon(p0,p1,p2, w0,w1,w2, lvEdge,lvMid,lvCore, fx,fy): dense gap-free Bezier ribbon
- surf.ring(cx,cy,rx,ry, width, lvCore,lvMid,lvEdge, wobbleFn): dense gap-free elliptical shockwave ring
- surf.glint(cx,cy,ax,ay), surf.addLight(x,y,r,amount), surf.addDarkRim(minLv=2) (call at END of draw)
Math: clamp, lerp, smoothstep(t or a,b,x), easeOutCubic, easeInOutCubic, fbm2, hash2, mulberry32. NEVER use Math.random().`;

  const audioNote = needAudio
    ? `\nAUDIO DSP RULES (when editing/adding audioFx(L, R, ctx)):
- L, R are Float32Array(Math.floor(ctx.sr * ctx.durationSec)); ctx = { sr:44100, durationSec, impacts:[{t,strength,pan}], peakSec, env, seed, rng, params }.
- No raw white-noise hiss (use smoothed pink/brown noise or modal sine clusters), align bursts to ctx.impacts/ctx.peakSec, deterministic ctx.rng(), peak ~0.3..0.85, zero NaN.`
    : "";

  const deepNote = mode === "deep"
    ? "\nDEEP MODE: Think concisely (<800 words) to design crisp, dramatic pixel silhouettes using surf.poly/quadRibbon/ring/glint before outputting patches."
    : "";

  const system = `You are an elite pixel-art game VFX engineer performing a SURGICAL EDIT on an existing ES Module plugin (id="${uniqueId}", kind="${kind}").
${compactApi}${audioNote}${deepNote}

OUTPUT FORMAT (CRITICAL):
- Output ONLY one or more SEARCH/REPLACE patch blocks in this exact format (NO full-file rewrite, NO explanation text):
<<<SEARCH
exact lines from the existing file to replace
===
replacement lines
>>>
- Every SEARCH block MUST match verbatim lines present in the provided code excerpt (including indentation).
- Do NOT include omitted placeholder comments (\`// ... [L... omitted] ...\`) inside SEARCH or REPLACE.
- When adding any new helper function or logical phase, label it with a 1-line \`// @section <id> | <简略中文描述>\` anchor so future edits stay easy to locate.
- Keep id strictly equal to "${uniqueId}". Only import from "/sdk/core/{math,bezier,timeline,ribbon,index-surface}.js".`;

  const sketchRef = formatSketchBlueprint(sketchContext);
  const messages = [{
    role: "user",
    content: `以下是已精准定位的相关代码片段（总计 ${lineCount} 行，无关段落已折叠保留原样）：\n\`\`\`js\n${focusedSource}\n\`\`\`\n\n${sketchRef ? `当前画板多曲线参考蓝图：\n${sketchRef}\n\n` : ""}用户修改意见：${prompt}\n请输出精准的 <<<SEARCH ... === ... >>> 补丁块完成修改。`
  }];

  let lastError = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    const raw = await invokeModel(cfg, system, messages, { mode });
    const patchRes = parseAndApplyPatches(existingCode, raw);
    if (!patchRes.ok) {
      lastError = `Patch apply failed: ${patchRes.error}`;
      messages.push({ role: "assistant", content: raw });
      messages.push({ role: "user", content: `${lastError}\nPlease copy the exact lines from the provided excerpt into <<<SEARCH and output ONLY valid <<<SEARCH ... === ... >>> blocks.` });
      continue;
    }

    const normalized = normalizeImportsToSdkWeb(patchRes.code);
    const safety = staticSafetyCheck(normalized);
    if (!safety.ok) {
      lastError = `Static safety check failed: ${safety.issues.join("; ")}`;
      messages.push({ role: "assistant", content: raw });
      messages.push({ role: "user", content: `${lastError}\nPlease output corrected <<<SEARCH ... === ... >>> patch blocks.` });
      continue;
    }

    const sandbox = await runSandboxTest(normalized, kind, 2500, customAudio);
    if (!sandbox.ok) {
      lastError = `Sandbox render test failed: ${sandbox.error}`;
      messages.push({ role: "assistant", content: raw });
      messages.push({ role: "user", content: `${lastError}\nPlease fix the bug and output ONLY corrected <<<SEARCH ... === ... >>> patch blocks (against the ORIGINAL excerpt provided above).` });
      continue;
    }

    // Passed all gates -> save backup snapshot + overwrite file + update manifest
    saveBackupSnapshot(kind, uniqueId, existingCode);
    const kindDir = path.join(GENERATED_DIR, kind);
    fs.mkdirSync(kindDir, { recursive: true });
    fs.writeFileSync(path.join(kindDir, `${uniqueId}.js`), normalized, "utf8");

    const manifest = readGeneratedManifest();
    const prevEntry = manifest.assets.find(a => a.kind === kind && a.id === uniqueId);
    const sketchData = sketchContext?.rawSketch || prevEntry?.sketchData || null;
    const entry = {
      kind,
      id: uniqueId,
      name: sandbox.meta.name,
      description: sandbox.meta.description || prompt.slice(0, 48),
      prompt,
      mode,
      hasBackup: true,
      ...(sketchData ? { sketchData } : {}),
      url: `/api/generated/module?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(uniqueId)}&v=${Date.now()}`,
      createdAt: new Date().toISOString()
    };
    manifest.assets = [entry, ...manifest.assets.filter(a => !(a.kind === kind && a.id === uniqueId))];
    writeGeneratedManifest(manifest);

    return {
      ok: true,
      isJson: false,
      edited: true,
      surgical: true,
      locatedSections: selectedIds,
      appliedPatches: patchRes.appliedCount,
      hasBackup: true,
      mode,
      targetKind: kind,
      entry,
      meta: sandbox.meta,
      attempts: attempt
    };
  }

  return { ok: false, error: lastError || "Surgical edit failed after 3 attempts" };
}

/**
 * Full Text-to-VFX pipeline (create new or AI-edit existing asset) with fast/deep mode & curve blueprints.
 */
export async function generateVfxAsset({
  targetKind,
  prompt,
  mode = "fast",
  customAudio = false,
  editAsset = null,
  sketchContext = null,
  regenerateWithSketch = false,
  configOverride = null
}) {
  const cfg = { ...readAiConfig(), ...(configOverride || {}) };
  const isEdit = Boolean(editAsset?.kind && editAsset?.id);
  const resolvedKind = isEdit ? editAsset.kind : targetKind;
  const uniqueId = isEdit ? editAsset.id : `ai_${resolvedKind}_${Date.now().toString(36)}`;

  let prevSourceForBackup = "";
  if (isEdit) {
    const existingCode = getGeneratedModuleSource(editAsset.kind, editAsset.id) || "";
    if (!existingCode) throw new Error(`找不到要编辑的 AI 资产源码 (${editAsset.kind}/${editAsset.id})`);
    if (!regenerateWithSketch) {
      return runSurgicalEdit({ cfg, kind: resolvedKind, uniqueId, existingCode, prompt, mode, customAudio, sketchContext });
    }
    prevSourceForBackup = existingCode;
  }

  const built = buildPromptForTarget(resolvedKind, prompt, uniqueId, { mode, existingCode: "", customAudio, sketchContext });

  const messages = [{ role: "user", content: built.user }];
  let lastError = "";

  for (let attempt = 1; attempt <= 3; attempt++) {
    const raw = await invokeModel(cfg, built.system, messages, { mode });
    const extracted = extractCodeBlock(raw);

    if (built.isJson) {
      try {
        const obj = JSON.parse(extracted);
        if (resolvedKind === "palette") {
          if (!Array.isArray(obj.colors) || obj.colors.length !== 7) {
            throw new Error("colors must be an array of exactly 7 hex strings");
          }
          obj.id = uniqueId;
          obj.type = "palette";
          obj.custom = true;
          obj.aiGenerated = true;
        }
        return { ok: true, isJson: true, edited: isEdit, mode, targetKind: resolvedKind, data: obj, attempts: attempt };
      } catch (err) {
        lastError = `JSON parse/schema error: ${err.message}`;
        messages.push({ role: "assistant", content: raw });
        messages.push({ role: "user", content: `The output failed validation: ${lastError}. Please return ONLY valid JSON.` });
        continue;
      }
    }

    // JS ESM plugin path: static safety check -> Node Worker 3-frame sandbox
    const normalized = normalizeImportsToSdkWeb(extracted);
    const safety = staticSafetyCheck(normalized);
    if (!safety.ok) {
      lastError = `Static safety check failed: ${safety.issues.join("; ")}`;
      messages.push({ role: "assistant", content: raw });
      messages.push({ role: "user", content: `${lastError}\nPlease fix and output ONLY the corrected \`\`\`js code block.` });
      continue;
    }

    const sandbox = await runSandboxTest(normalized, resolvedKind, 2500, customAudio);
    if (!sandbox.ok) {
      lastError = `Sandbox render test failed: ${sandbox.error}`;
      messages.push({ role: "assistant", content: raw });
      messages.push({ role: "user", content: `${lastError}\nPlease fix the bug and output ONLY the corrected \`\`\`js code block.` });
      continue;
    }

    // Passed all gates -> persist to projects/.generated/<kind>/<id>.js & manifest
    const kindDir = path.join(GENERATED_DIR, resolvedKind);
    fs.mkdirSync(kindDir, { recursive: true });
    const assetId = isEdit ? uniqueId : (sandbox.meta.id || uniqueId);
    if (isEdit && prevSourceForBackup) {
      saveBackupSnapshot(resolvedKind, assetId, prevSourceForBackup);
    }
    const outPath = path.join(kindDir, `${assetId}.js`);
    fs.writeFileSync(outPath, normalized, "utf8");

    const manifest = readGeneratedManifest();
    const prevEntry = manifest.assets.find(a => a.kind === resolvedKind && a.id === assetId);
    const sketchData = sketchContext?.rawSketch || prevEntry?.sketchData || null;
    const entry = {
      kind: resolvedKind,
      id: assetId,
      name: sandbox.meta.name,
      description: sandbox.meta.description || prompt.slice(0, 48),
      prompt,
      mode,
      hasBackup: hasBackupSnapshot(resolvedKind, assetId),
      ...(sketchData ? { sketchData } : {}),
      url: `/api/generated/module?kind=${encodeURIComponent(resolvedKind)}&id=${encodeURIComponent(assetId)}&v=${Date.now()}`,
      createdAt: new Date().toISOString()
    };
    manifest.assets = [entry, ...manifest.assets.filter(a => !(a.kind === resolvedKind && a.id === assetId))];
    writeGeneratedManifest(manifest);

    return {
      ok: true,
      isJson: false,
      edited: isEdit,
      hasBackup: entry.hasBackup,
      mode,
      targetKind: resolvedKind,
      entry,
      meta: sandbox.meta,
      attempts: attempt
    };
  }

  return { ok: false, error: lastError || "Generation failed after 3 attempts" };
}
