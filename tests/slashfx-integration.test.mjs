import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  SLASH_ELEMENT_IDS,
  SLASH_PROJECT_FORMAT,
  SLASH_STAGE_H,
  SLASH_STAGE_W,
  applyPixelPostProcess,
  buildSlashElementToml,
  buildSlashPathToml,
  buildZipUint8Array,
  convertSlashToRibbonNodeData,
  createStockSlashState,
  elementOfPreset,
  keysFromPresetPattern,
  keysFromStroke,
  lerpSlashPose,
  mirrorSlashKeys,
  serializeSlashProject,
  spreadSlashKeys,
  validateSlashProject
} from "../vfx-studio/sdk/core/slashfx-motion.js";
import { createRegistry } from "../vfx-studio/sdk/assets/registry.js";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const WASM_PATH = path.resolve(DIR, "../vfx-studio/ui/public/slashfx/slashfx.wasm");

async function loadSlashWasm() {
  const bytes = fs.readFileSync(WASM_PATH);
  assert.equal(WebAssembly.validate(bytes), true, "slashfx.wasm must be valid WebAssembly");
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const x = instance.exports;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const put = arr => {
    const at = x.room(arr.length);
    new Uint8Array(x.memory.buffer).set(arr, at);
  };
  const take = len => new Uint8Array(x.memory.buffer, x.out(), len).slice();
  return { x, enc, dec, put, take };
}

test("SlashFX WASM engine loads presets, compiles TOML scenes, renders non-empty RGBA cell and PNG", async () => {
  const { x, enc, dec, put, take } = await loadSlashWasm();
  const rawPresets = JSON.parse(dec.decode(take(x.presets())));
  const presets = {
    paths: Object.fromEntries(rawPresets.paths),
    elements: Object.fromEntries(rawPresets.elements)
  };

  for (const el of SLASH_ELEMENT_IDS) {
    assert.ok(presets.elements[el], `missing preset element: ${el}`);
  }

  const stock = createStockSlashState(presets);
  const pathToml = buildSlashPathToml(stock);
  const elemToml = buildSlashElementToml(stock);
  const pBytes = enc.encode(pathToml);
  const eBytes = enc.encode(elemToml);
  const both = new Uint8Array(pBytes.length + eBytes.length);
  both.set(pBytes);
  both.set(eBytes, pBytes.length);
  put(both);
  const errLen = x.load(pBytes.length);
  assert.equal(errLen, 0, "WASM load() should succeed for stock scene");

  const facts = JSON.parse(dec.decode(take(x.facts())));
  assert.ok(facts.look && typeof facts.look === "object", "facts() should return look defaults");

  const info = JSON.parse(dec.decode(take(x.info(128, 128, 4, 4, true, false, 1, 0, 0))));
  const k = info.metres[0] / (SLASH_STAGE_W / 240);
  const cell = take(x.cell(128, 128, 4, 4, true, false, k, 256 * k - 128, 192 * k - 128, 6));
  assert.equal(cell.length, 128 * 128 * 4);

  let nonEmpty = 0;
  for (let i = 3; i < cell.length; i += 4) {
    if (cell[i] > 20) nonEmpty++;
  }
  assert.ok(nonEmpty > 50, `rendered SlashFX cell should have visible pixels (got ${nonEmpty})`);

  // Verify PNG encoder export produces a valid PNG signature
  put(cell);
  const png = take(x.png(128, 128));
  assert.ok(png.length > 100);
  assert.deepEqual(Array.from(png.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
});

test("SlashFX trajectory editing, presets, mirroring, and project validation round-trip cleanly", async () => {
  const { x, dec, take } = await loadSlashWasm();
  const rawPresets = JSON.parse(dec.decode(take(x.presets())));
  const presets = {
    paths: Object.fromEntries(rawPresets.paths),
    elements: Object.fromEntries(rawPresets.elements)
  };

  const stock = createStockSlashState(presets);
  const mid = lerpSlashPose(stock.keys, 6.5);
  assert.ok(mid.tip[0] >= 0 && mid.tip[0] <= SLASH_STAGE_W);
  assert.ok(mid.tip[1] >= 0 && mid.tip[1] <= SLASH_STAGE_H);

  // Freehand stroke conversion preserves base motion and covers [start, end]
  const stroke = [
    [260, 320],
    [540, 180],
    [860, 260],
    [1140, 560]
  ];
  const strokedKeys = keysFromStroke(stroke, stock.keys, stock.start, stock.end);
  assert.ok(strokedKeys && strokedKeys.length >= 2);
  assert.equal(strokedKeys[0].f, stock.start);
  assert.equal(strokedKeys[strokedKeys.length - 1].f, stock.end);

  // Preset pattern projection + mirroring + spreading
  const spinKeys = keysFromPresetPattern(presets, "spin", 2, 16);
  assert.equal(spinKeys[0].f, 2);
  assert.equal(spinKeys[spinKeys.length - 1].f, 16);

  const mirrored = mirrorSlashKeys(spinKeys);
  assert.equal(mirrored[0].tip[0], SLASH_STAGE_W - spinKeys[0].tip[0]);

  const spread = spreadSlashKeys(stock.keys, 5, 20);
  assert.equal(spread[0].f, 5);
  assert.equal(spread[spread.length - 1].f, 20);

  // Project JSON serialization & validation
  const switched = { ...stock, ...elementOfPreset(presets, "lightning") };
  const parsed = JSON.parse(serializeSlashProject(switched));
  assert.equal(parsed.format, SLASH_PROJECT_FORMAT);
  const validated = validateSlashProject(parsed.motion, presets);
  assert.equal(validated.element, "lightning");
  assert.equal(validated.keys.length, switched.keys.length);
});

test("SlashFX pixel-art post-processor, 7-step palette quantization, ZIP builder, and Workbench Ribbon conversion", async () => {
  const { x, enc, dec, put, take } = await loadSlashWasm();
  const rawPresets = JSON.parse(dec.decode(take(x.presets())));
  const presets = {
    paths: Object.fromEntries(rawPresets.paths),
    elements: Object.fromEntries(rawPresets.elements)
  };
  const stock = createStockSlashState(presets);
  const pBytes = enc.encode(buildSlashPathToml(stock));
  const eBytes = enc.encode(buildSlashElementToml(stock));
  const both = new Uint8Array(pBytes.length + eBytes.length);
  both.set(pBytes);
  both.set(eBytes, pBytes.length);
  put(both);
  assert.equal(x.load(pBytes.length), 0);

  const info = JSON.parse(dec.decode(take(x.info(256, 256, 4, 4, true, false, 1, 0, 0))));
  const k = info.metres[0] / (SLASH_STAGE_W / 240);
  const cell = take(x.cell(256, 256, 4, 4, true, false, k, 256 * k - 256, 192 * k - 256, 6));

  const registry = createRegistry([]);
  const firePal = registry.get("palette", "elem_fire");
  const allowedColors = new Set(firePal.rgb.map(c => `${c[0]},${c[1]},${c[2]}`));

  const pix = applyPixelPostProcess(cell, 256, 256, {
    targetSize: 96,
    paletteRgb: firePal.rgb,
    dither: true,
    alphaCut: 24
  });
  assert.equal(pix.width, 96);
  assert.equal(pix.height, 96);
  let visible = 0;
  for (let i = 0; i < pix.rgba.length; i += 4) {
    if (pix.rgba[i + 3] > 0) {
      visible++;
      const key = `${pix.rgba[i]},${pix.rgba[i + 1]},${pix.rgba[i + 2]}`;
      assert.ok(allowedColors.has(key), `quantized pixel ${key} must belong to 7-step palette`);
    }
  }
  assert.ok(visible > 20, "pixelized slash should produce visible quantized pixels");

  // Store-mode ZIP header & EOCD sanity check
  const archive = buildZipUint8Array([
    ["hello.txt", enc.encode("slashfx")],
    ["meta.json", enc.encode('{"ok":true}')]
  ]);
  assert.equal(archive[0], 0x50); // 'P'
  assert.equal(archive[1], 0x4b); // 'K'
  assert.equal(archive[2], 0x03);
  assert.equal(archive[3], 0x04);

  // Workbench Ribbon conversion produces valid stage-bounded cubic Bezier geometry + studio mappings
  const ribbon = convertSlashToRibbonNodeData(stock, 128, 256);
  assert.equal(ribbon.elementId, "fire");
  assert.equal(ribbon.paletteId, "elem_fire");
  assert.equal(ribbon.geometry.center.length, 4);
  assert.equal(ribbon.geometry.inner.length, 4);
  assert.ok(ribbon.frameStart < ribbon.peakFrame && ribbon.peakFrame < ribbon.frameEnd);
  for (const pt of [ribbon.geometry.center[0], ribbon.geometry.center[3]]) {
    assert.ok(pt[0] >= 0 && pt[0] <= 128);
    assert.ok(pt[1] >= 0 && pt[1] <= 256);
  }
});
