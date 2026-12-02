/**
 * Isolated Node Worker Thread sandbox for validating AI-generated Pixel VFX ESM plugins.
 * Imports the candidate module from a base64 data URI, runs 3 real render frames on IndexSurface,
 * and verifies zero runtime errors, valid pixel output, and valid contract fields.
 */
import { parentPort, workerData } from "node:worker_threads";
import path from "node:path";
import { pathToFileURL } from "node:url";

const { code, kind, sdkCoreDir, customAudio = false } = workerData;

function rewriteImportsForSandbox(src) {
  const baseUrl = pathToFileURL(sdkCoreDir + path.sep).href;
  return src.replace(
    /(from\s+["'])(?:\/sdk\/core\/|\.\.\/\.\.\/sdk\/core\/|\.\.\/\.\.\/core\/)([a-zA-Z0-9_-]+\.js)(["'])/g,
    (_, pre, file, post) => `${pre}${baseUrl}${file}${post}`
  );
}

async function run() {
  const { IndexSurface } = await import(pathToFileURL(path.join(sdkCoreDir, "index-surface.js")).href);
  const { mulberry32 } = await import(pathToFileURL(path.join(sdkCoreDir, "math.js")).href);

  const rewritten = rewriteImportsForSandbox(code);
  const dataUrl = `data:text/javascript;base64,${Buffer.from(rewritten, "utf8").toString("base64")}`;
  const mod = await import(dataUrl);
  const asset = mod.default;

  if (!asset || typeof asset !== "object") {
    throw new Error("Module must `export default { ... }` an asset object");
  }
  if (!asset.id || typeof asset.id !== "string") throw new Error("Missing string `id`");
  if (!asset.name || typeof asset.name !== "string") throw new Error("Missing string `name`");

  const surf = new IndexSurface(128, 128);
  const countNonZero = () => {
    let n = 0;
    for (let i = 0; i < surf.level.length; i++) if (surf.level[i] > 0) n++;
    return n;
  };

  let maxPixels = 0;

  if (kind === "body") {
    if (typeof asset.draw !== "function") throw new Error("body asset must implement `draw(surf, t)`");
    const dur = Math.max(0.2, Number(asset.durationSec) || 0.8);
    const snapshots = [];
    for (const frac of [0.15, 0.45, 0.78]) {
      surf.clear();
      const tele = asset.draw(surf, dur * frac);
      const px = countNonZero();
      if (px > maxPixels) maxPixels = px;
      snapshots.push(surf.level.slice());
      if (tele && (Number.isNaN(tele.headX) || Number.isNaN(tele.headY))) {
        throw new Error("draw() returned NaN in telemetry");
      }
    }
    if (maxPixels < 24) throw new Error(`body draw() produced too few pixels (${maxPixels})`);
    let frameDiff = 0;
    for (let i = 0; i < snapshots[0].length; i++) {
      if (snapshots[0][i] !== snapshots[1][i] || snapshots[1][i] !== snapshots[2][i]) frameDiff++;
    }
    if (frameDiff < 12) throw new Error("body draw() is static across frames; must animate over time `t`");
  } else if (kind === "texture") {
    if (typeof asset.sample !== "function") throw new Error("texture asset must implement `sample(ctx)`");
    if (typeof asset.timeline !== "function") throw new Error("texture asset must implement `timeline(life, revealFrac)`");
    const tl = asset.timeline(0.45, 0.5);
    if (!tl || typeof tl !== "object") throw new Error("timeline() must return an object");
    let hits = 0;
    for (let si = 0; si <= 20; si++) {
      for (let vi = 0; vi <= 10; vi++) {
        const lv = asset.sample({
          s: si / 20, v: vi / 10, rel: si / 20, cross: vi / 10,
          life: 0.45, erode: 0.1, reveal: 1, seed: 101
        });
        if (lv > 0) hits++;
      }
    }
    maxPixels = hits;
    if (hits < 12) throw new Error(`texture sample() produced too few lit samples (${hits})`);
  } else if (kind === "trait") {
    if (typeof asset.apply !== "function") throw new Error("trait asset must implement `apply(surf, ctx, params)`");
    if (!["trail", "surface", "deform", "overlay"].includes(asset.stage)) {
      throw new Error(`trait stage must be trail|surface|deform|overlay, got "${asset.stage}"`);
    }
    const params = {};
    for (const [k, spec] of Object.entries(asset.params || {})) params[k] = spec?.value ?? 1;
    const state = {};
    let maxDiff = 0;
    for (let f = 0; f < 3; f++) {
      surf.clear();
      surf.disk(64, 64, 14, 5, 1, 0);
      surf.computeFields(10);
      const before = surf.level.slice();
      asset.apply(surf, {
        frame: f + 5, life: (f + 1) / 4, impact: f === 1 ? 1 : 0, seed: 101,
        tele: { headX: 74, headY: 64 }, stage: { width: 128, height: 128 },
        element: null, state, rng: mulberry32(101 + f * 79)
      }, params);
      let diff = 0;
      for (let i = 0; i < before.length; i++) if (surf.level[i] !== before[i]) diff++;
      if (diff > maxDiff) maxDiff = diff;
      maxPixels = Math.max(maxPixels, countNonZero());
    }
    if (maxPixels < 16) throw new Error("trait apply() cleared the entire surface");
    if (maxDiff < 12) throw new Error(`trait apply() had almost no visual effect (changed only ${maxDiff} pixels)`);
  } else if (kind === "element") {
    if (typeof asset.decorate !== "function") throw new Error("element asset must implement `decorate(surf, pts, ctx)`");
    let added = 0;
    for (let f = 0; f < 2; f++) {
      surf.clear();
      surf.disk(64, 64, 14, 5, 1, 0);
      surf.computeFields(10);
      const before = countNonZero();
      asset.decorate(surf, surf.edgePoints, {
        frame: f + 5, life: 0.5, impact: 0.5, seed: 101,
        tele: { headX: 74, headY: 64 }, stage: { width: 128, height: 128 },
        rng: mulberry32(31 + f * 97)
      });
      const after = countNonZero();
      added = Math.max(added, after - before);
      maxPixels = Math.max(maxPixels, after);
    }
    if (added < 4) throw new Error(`element decorate() added too few pixels (${added})`);
  } else {
    throw new Error(`Unsupported sandbox kind: ${kind}`);
  }

  let audioPeak = 0;
  if (customAudio && typeof asset.audioFx !== "function") {
    throw new Error("customAudio is enabled: asset must implement `audioFx(L, R, ctx)`");
  }
  if (typeof asset.audioFx === "function") {
    const sr = 44100;
    const durSec = 0.6;
    const n = Math.floor(sr * durSec);
    const L = new Float32Array(n), R = new Float32Array(n);
    const env = new Float32Array(60);
    for (let i = 0; i < env.length; i++) env[i] = Math.sin((i / env.length) * Math.PI);
    asset.audioFx(L, R, {
      sr,
      durationSec: durSec,
      impacts: [{ t: 0.25, strength: 0.9, pan: 0 }],
      peakSec: 0.25,
      env,
      seed: 9173,
      rng: mulberry32(9173),
      params: {}
    });
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(L[i]) || !Number.isFinite(R[i])) {
        throw new Error(`audioFx() produced NaN/Infinity at sample ${i}`);
      }
      const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      if (a > audioPeak) audioPeak = a;
    }
    if (audioPeak < 0.008) {
      throw new Error(`audioFx() produced silence (peak=${audioPeak.toFixed(5)})`);
    }
  }

  parentPort.postMessage({
    ok: true,
    meta: {
      id: asset.id,
      type: kind,
      name: asset.name,
      description: asset.description || "",
      archetype: asset.archetype || undefined,
      durationSec: asset.durationSec || undefined,
      stage: asset.stage || undefined,
      audioKit: asset.audioKit || undefined,
      audio: asset.audio || undefined,
      params: asset.params || undefined,
      hasCustomAudio: typeof asset.audioFx === "function",
      audioPeak: Number(audioPeak.toFixed(3)),
      maxPixels
    }
  });
}

run().catch(err => {
  const msg = err?.name && err?.message ? `${err.name}: ${err.message}` : String(err?.message || err);
  parentPort.postMessage({ ok: false, error: msg });
});
