#!/usr/bin/env node
/**
 * VFX Studio SDK Executable CLI (Zero External Dependencies · Node 20+/24+)
 * Commands:
 *   node vfx.mjs doctor [--fix] [--install-cli=claude|codex|gemini] [--json] — Check environment & auto-install adapters
 *   node vfx.mjs setup [--install-cli=claude|codex|gemini]                   — Alias for `doctor --fix`
 *   node vfx.mjs list                                       — List registered assets & 10 game VFX categories
 *   node vfx.mjs validate [file.vfx.json | --all]           — Verify SDK audio-visual parity & .vfx.json files
 *   node vfx.mjs render <file.vfx.json|proj.json> <outDir>  — Headless render to lossless PNG sheets + 16-bit WAV + meta.json
 *   node vfx.mjs preview [port]                             — Launch built-in zero-dependency live visual+audio preview server
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { createRegistry } from "../assets/registry.js";
import { PIXEL_NODE_TYPES } from "../core/categories.js";
import { validateVfxFile, VFX_FILE_FORMAT } from "../core/vfx-file.js";
import { renderClip } from "../core/pipeline.js";
import { bakeClipAudio, MATERIALS } from "../audio/clip-audio.js";
import { TRAIT_AUDIO_FX } from "../audio/trait_fx.js";
import { getElementKit } from "../audio/element_kits.js";
import { clamp } from "../core/math.js";
import { runDoctor } from "./doctor.mjs";

function encodePng(w, h, rgba) {
  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  }
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (1 + w * 4) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function encodeWav(L, R, sr = 44100) {
  const n = L.length, bytes = n * 4, buf = Buffer.alloc(44 + bytes);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + bytes, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(bytes, 40);
  for (let i = 0, o = 44; i < n; i++, o += 4) {
    const sl = clamp(L[i], -1, 1), sr0 = clamp(R[i], -1, 1);
    buf.writeInt16LE(Math.round(sl < 0 ? sl * 32768 : sl * 32767), o);
    buf.writeInt16LE(Math.round(sr0 < 0 ? sr0 * 32768 : sr0 * 32767), o + 2);
  }
  return buf;
}

function compileVfxFileForCli(fileObj, registry) {
  const graph = fileObj.graph || { nodes: [], wires: [] };
  const byId = new Map(graph.nodes.map(n => [n.id, n]));
  const layers = [];
  const fps = fileObj.playback?.fps || 24;
  let frameCount = fileObj.playback?.frames || 20;

  const LAYER_TYPES = new Set(["custom_shape", "ribbon", "curve", "body", "projectile", "beam", "emitter"]);
  for (const n of graph.nodes) {
    if (n.bypass) continue;
    if (!LAYER_TYPES.has(n.type)) continue;
    const incoming = graph.wires.filter(w => w.to === n.id);
    let textureId = (n.type === "ribbon" || n.type === "curve") ? "crescent_blade" : null;
    let paletteId = null, elementId = null, elementPaletteId = null;
    const resolveElPal = eid => {
      const pw = graph.wires.find(x => x.to === eid && x.port === "palette");
      const pn = pw ? byId.get(pw.from) : null;
      return (pn && !pn.bypass && pn.type === "palette") ? (pn.data?.assetId || null) : null;
    };
    const traits = [];
    for (const w of incoming) {
      const src = byId.get(w.from);
      if (!src || src.bypass) continue;
      if (w.port === "texture" && src.type === "texture") textureId = src.data?.assetId || textureId;
      else if (w.port === "palette" && src.type === "palette") paletteId = src.data?.assetId || null;
      else if (w.port === "element" && src.type === "element") {
        elementId = src.data?.assetId || null;
        elementPaletteId = resolveElPal(src.id);
      } else if (w.port === "trait" && src.type === "trait") {
        const ew = graph.wires.find(x => x.to === src.id && x.port === "element");
        const en = ew ? byId.get(ew.from) : null;
        const validEl = en && !en.bypass && en.type === "element";
        traits.push({
          instanceId: src.id,
          traitId: src.data?.assetId,
          elementId: validEl ? en.data?.assetId : null,
          paletteId: validEl ? resolveElPal(en.id) : null,
          params: { ...(src.data?.params || {}) }
        });
      }
    }
    if (n.type === "custom_shape") {
      const d = n.data || {};
      const curves = d.curves || [];
      for (const c of curves) frameCount = Math.max(frameCount, (c.frameEnd ?? 12) + 3);
      layers.push({
        id: n.id, kind: "custom_shape", name: d.name || "自定义形态", hidden: false,
        seed: d.seed || 501, paletteId, elementId, elementPaletteId,
        curves, traits
      });
    } else if (n.type === "ribbon" || n.type === "curve") {
      const d = n.data || {};
      frameCount = Math.max(frameCount, (d.frameEnd ?? 15) + 3);
      layers.push({
        id: n.id, kind: "ribbon", name: d.name || "条带容器", hidden: false,
        seed: d.seed || 101, textureId, paletteId, elementId, elementPaletteId,
        frameStart: d.frameStart ?? 5, frameEnd: d.frameEnd ?? 15, peakFrame: d.peakFrame ?? 10,
        zSplit: d.zSplit || { enabled: false, at: 0.42, backFirst: true },
        geometry: d.geometry, traits
      });
    } else if (n.type === "projectile") {
      const d = n.data || {};
      frameCount = Math.max(frameCount, (d.frameEnd ?? 15) + 4);
      layers.push({
        id: n.id, kind: "projectile", name: d.name || "弹道飞行", hidden: false,
        seed: d.seed || 203, textureId, paletteId, elementId, elementPaletteId,
        projectile: d, motion: d.motion || null, frameStart: d.frameStart ?? 1, frameEnd: d.frameEnd ?? 15, traits
      });
    } else if (n.type === "beam") {
      const d = n.data || {};
      const tot = (d.chargeFrames ?? 4) + (d.holdFrames ?? 8) + (d.fadeFrames ?? 5);
      frameCount = Math.max(frameCount, (d.frameStart ?? 1) + tot + 2);
      layers.push({
        id: n.id, kind: "beam", name: d.name || "激光射线", hidden: false,
        seed: d.seed || 307, textureId, paletteId, elementId, elementPaletteId,
        beam: d, frameStart: d.frameStart ?? 1,
        chargeFrames: d.chargeFrames ?? 4, holdFrames: d.holdFrames ?? 8, fadeFrames: d.fadeFrames ?? 5,
        traits
      });
    } else if (n.type === "emitter") {
      const d = n.data || {};
      layers.push({
        id: n.id, kind: "emitter", name: d.name || "循环状态", hidden: false,
        seed: d.seed || 409, paletteId, elementId, elementPaletteId,
        emitter: d, motion: d.motion || null, traits
      });
    } else {
      const bodyId = n.data?.assetId || "hit_burst";
      const def = registry.get("body", bodyId);
      const fStart = n.data?.frameStart ?? 0;
      frameCount = Math.max(frameCount, fStart + Math.max(12, Math.round((def?.durationSec || 0.8) * fps)));
      layers.push({
        id: n.id, kind: "body", name: def?.name || bodyId, hidden: false,
        seed: n.data?.seed || 109, bodyId, paletteId, elementId, elementPaletteId,
        frameStart: fStart, offsetX: n.data?.offsetX ?? 0, offsetY: n.data?.offsetY ?? 0,
        scale: n.data?.scale ?? 1, motion: n.data?.motion || null, traits
      });
    }
  }
  return { id: fileObj.id, name: fileObj.name, stage: { width: 128, height: 128 }, clip: { frameCount: Math.min(96, frameCount), fps }, layers };
}

function collectVfxFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith(".")) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) collectVfxFiles(full, out);
    else if (ent.isFile() && ent.name.endsWith(".vfx.json")) out.push(full);
  }
  return out;
}

const [, , cmd, arg1, arg2] = process.argv;
const reg = createRegistry();
const sdkRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

if (cmd === "doctor" || cmd === "setup") {
  const extra = process.argv.slice(3);
  await runDoctor(cmd === "setup" ? ["--fix", ...extra] : extra);
} else if (cmd === "list") {
  console.log(JSON.stringify({
    nodeTypes: [...PIXEL_NODE_TYPES],
    textures: reg.list("texture").map(x => ({ id: x.id, name: x.name, material: x.audio?.material })),
    bodies: reg.list("body").map(x => ({ id: x.id, name: x.name, archetype: x.archetype, durationSec: x.durationSec })),
    traits: reg.list("trait").map(x => ({ id: x.id, name: x.name, stage: x.stage })),
    elements: reg.list("element").map(x => ({ id: x.id, name: x.name, motion: x.motion })),
    palettes: reg.list("palette").map(x => ({ id: x.id, name: x.name }))
  }, null, 2));
} else if (cmd === "validate") {
  const issues = [];
  const bodyIds = reg.list("body").map(b => b.id);
  const texIds = reg.list("texture").map(t => t.id);
  const traitDir = path.join(sdkRoot, "assets/traits");
  for (const file of fs.readdirSync(traitDir).filter(f => f.endsWith(".js"))) {
    const src = fs.readFileSync(path.join(traitDir, file), "utf8");
    for (const bid of [...bodyIds, ...texIds]) {
      if (src.includes(`"${bid}"`) || src.includes(`'${bid}'`)) issues.push(`Trait ${file} references asset ID ${bid}`);
    }
    if (src.includes("Math.random")) issues.push(`Trait ${file} uses non-deterministic Math.random`);
  }
  const lum = hex => {
    const h = hex.replace("#", "");
    return 0.2126 * parseInt(h.slice(0, 2), 16) + 0.7152 * parseInt(h.slice(2, 4), 16) + 0.0722 * parseInt(h.slice(4, 6), 16);
  };
  for (const el of reg.list("element")) {
    const ls = el.palette.map(lum);
    for (let i = 1; i < ls.length; i++) if (ls[i] < ls[i - 1] - 2) issues.push(`Element ${el.id} ramp not monotonic at index ${i}`);
    const kit = getElementKit(el.audioKit || el.id);
    if (!kit || typeof kit.colorAudio !== "function" || !kit.loopL?.length || !kit.hits?.length) {
      issues.push(`Element ${el.id} missing complete acoustic kit in sdk/audio/element_kits.js`);
    }
  }
  for (const tr of reg.list("trait")) {
    const fx = TRAIT_AUDIO_FX[tr.id];
    if (!fx || typeof fx.apply !== "function") issues.push(`Trait ${tr.id} missing DSP processor in sdk/audio/trait_fx.js`);
  }
  for (const tex of reg.list("texture")) {
    const mat = tex.audio?.material;
    if (!mat || !MATERIALS[mat]) issues.push(`Texture ${tex.id} references unknown audio material "${mat}"`);
  }
  for (const bd of reg.list("body")) {
    const mat = bd.audio?.material;
    if (!mat || !MATERIALS[mat]) issues.push(`Body ${bd.id} references unknown audio material "${mat}"`);
  }

  let checkedFiles = 0;
  if (arg1 === "--all") {
    const targets = [
      ...collectVfxFiles(path.join(sdkRoot, "templates")),
      ...collectVfxFiles(path.resolve(sdkRoot, "../projects"))
    ];
    for (const fp of targets) {
      checkedFiles++;
      try {
        const obj = JSON.parse(fs.readFileSync(fp, "utf8"));
        const res = validateVfxFile(obj, reg);
        if (!res.ok) issues.push(`${fp}: ${res.errors.join("; ")}`);
      } catch (e) {
        issues.push(`${fp}: JSON parse error (${e.message})`);
      }
    }
  } else if (arg1 && arg1.endsWith(".vfx.json")) {
    checkedFiles = 1;
    const obj = JSON.parse(fs.readFileSync(arg1, "utf8"));
    const res = validateVfxFile(obj, reg);
    if (!res.ok) issues.push(`${arg1}: ${res.errors.join("; ")}`);
  }

  console.log(JSON.stringify({
    ok: issues.length === 0,
    checkedTextures: reg.list("texture").length,
    checkedBodies: reg.list("body").length,
    checkedTraits: reg.list("trait").length,
    checkedElements: reg.list("element").length,
    checkedVfxFiles: checkedFiles,
    audioParityChecked: true,
    issues
  }, null, 2));
  if (issues.length) process.exit(1);
} else if (cmd === "render") {
  if (!arg1 || !arg2) { console.error("Usage: node vfx.mjs render <file.vfx.json|project.json> <outDir>"); process.exit(1); }
  const raw = JSON.parse(fs.readFileSync(arg1, "utf8"));
  fs.mkdirSync(arg2, { recursive: true });

  const proj = raw.format === VFX_FILE_FORMAT ? compileVfxFileForCli(raw, reg) : raw;
  const r = createRegistry(proj.customPalettes || []);
  const res = renderClip(proj, r);
  const audio = bakeClipAudio(res, proj, r);
  const { width: W, height: H, frameCount: N } = res;
  const stitch = arr => {
    const out = new Uint8Array(W * N * H * 4);
    for (let f = 0; f < N; f++) {
      for (let y = 0; y < H; y++) {
        out.set(arr[f].subarray(y * W * 4, (y + 1) * W * 4), (y * W * N + f * W) * 4);
      }
    }
    return out;
  };
  const base = (proj.name || "vfx").replace(/[\\/:*?"<>|\s]+/g, "_");
  fs.writeFileSync(path.join(arg2, `${base}_front.png`), encodePng(W * N, H, stitch(res.frames.map(x => x.front))));
  fs.writeFileSync(path.join(arg2, `${base}_back.png`), encodePng(W * N, H, stitch(res.frames.map(x => x.back))));
  fs.writeFileSync(path.join(arg2, `${base}_sfx.wav`), encodeWav(audio.wetL, audio.wetR));
  fs.writeFileSync(path.join(arg2, `${base}_meta.json`), JSON.stringify({ frameWidth: W, frameHeight: H, frameCount: N, fps: res.fps, bakeMs: audio.bakeMs, telemetry: res.telemetry }, null, 2));
  console.log(JSON.stringify({ ok: true, pipeline: "pixel", outDir: arg2, frames: N, bakeMs: +audio.bakeMs.toFixed(1) }));
} else if (cmd === "preview") {
  const port = Math.max(1024, parseInt(arg1, 10) || 4190);
  const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".wav": "audio/wav"
  };
  const server = http.createServer((req, res) => {
    let clean = "/";
    try {
      clean = decodeURIComponent((req.url || "/").split("?")[0]);
    } catch {
      res.writeHead(400); res.end("Bad request"); return;
    }
    const rel = (clean === "/" ? "preview/viewer.html" : clean.replace(/^\/+/, ""));
    const fp = path.resolve(sdkRoot, rel);
    const relCheck = path.relative(sdkRoot, fp);
    if (!relCheck || relCheck.startsWith("..") || path.isAbsolute(relCheck) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
      res.writeHead(404); res.end("Not found"); return;
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(fp).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(fp).pipe(res);
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`VFX SDK Previewer running at: http://127.0.0.1:${port}/preview/viewer.html`);
  });
} else {
  console.log("VFX Studio SDK CLI — commands: doctor [--fix] | setup | list | validate [file.vfx.json|--all] | render <file.vfx.json|proj.json> <outDir> | preview [port]");
}
