import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { createRegistry } from "../vfx-studio/sdk/assets/registry.js";
import { createVfxFile, compileVfxFile } from "../vfx-studio/sdk/core/vfx-file.js";
import { renderClip } from "../vfx-studio/sdk/core/pipeline.js";
import { compileMc3dScene } from "../vfx-studio/sdk/mc3d/compiler.js";
import {
  buildBedrockPolyMeshGeo,
  buildLayerPreviewMeshes,
  buildVolumetric3dMesh,
  buildVoxelSolidFromFrame,
  isVolumetricMeshMode
} from "../vfx-studio/sdk/mc3d/mesh-builder.js";
import { generateEntityFragment, generateEntityVertex } from "../vfx-studio/sdk/mc3d/glsl-templates.js";
import { exportVfxToMc3d } from "../vfx-studio/sdk/mc3d/exporter.js";
import { createStudioHostHandlers } from "../vfx-studio/host/core-handlers.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parsePngStats(filePath) {
  const buf = fs.readFileSync(filePath);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const idats = [];
  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString("ascii");
    if (type === "IDAT") idats.push(buf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
    if (type === "IEND") break;
  }
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const rowBytes = width * 4 + 1;
  let nonTransparentPixels = 0;
  for (let y = 0; y < height; y++) {
    const base = y * rowBytes;
    for (let x = 0; x < width; x++) {
      if (raw[base + 1 + x * 4 + 3] > 0) nonTransparentPixels++;
    }
  }
  return { width, height, nonTransparentPixels };
}

function measureMeshBounds(mesh) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const x = mesh.positions[i];
    const y = mesh.positions[i + 1];
    const z = mesh.positions[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { width: maxX - minX, height: maxY - minY, depth: maxZ - minZ };
}

test("compileMc3dScene handles mc3d templates, V2.9 composite contracts, and non-square WxH stage metrics", () => {
  const reg = createRegistry();
  const tplNames = [
    "mc3d_molten_slash.vfx.json",
    "mc3d_ink_gold_crescent.vfx.json",
    "mc3d_hex_aegis_beam.vfx.json"
  ];
  for (const name of tplNames) {
    const tpl = JSON.parse(fs.readFileSync(path.join(ROOT, "vfx-studio/sdk/templates", name), "utf8"));
    const scene = compileMc3dScene(tpl, reg);
    assert.ok(scene.layers.length >= 1, `${name} should compile >= 1 layer`);
    assert.deepEqual({ w: scene.stage.width, h: scene.stage.height }, { w: 128, h: 128 });
    assert.equal(scene.stage.aspect, 1);
  }

  const tallCompFile = createVfxFile("blank", {
    name: "复合天雷竖柱",
    pipeline: "mc3d",
    stage: { width: 128, height: 384 },
    playback: { mode: "oneshot", frames: 18, fps: 24 }
  });
  tallCompFile.graph.nodes.push({
    id: "n_comp",
    type: "composite",
    x: 200,
    y: 120,
    bypass: false,
    data: {
      name: "Composite Thunder",
      contract: { totalFrames: 30, fps: 24, beats: { anticipationFrame: 3, impactFrame: 11, dissipateFrame: 27 } },
      children: [
        { id: "c_body", type: "body", x: 0, y: 0, bypass: false, data: { assetId: "hit_burst", frameStart: 2, frameEnd: 24 } },
        { id: "c_beam", type: "beam", x: 0, y: 120, bypass: false, data: { frameStart: 4, chargeFrames: 4, holdFrames: 12, fadeFrames: 6 } }
      ]
    }
  });

  const compiledTall = compileMc3dScene(tallCompFile, reg);
  assert.equal(compiledTall.layers.length, 1);
  assert.equal(compiledTall.layers[0].kind, "composite");
  assert.equal(compiledTall.layers[0].childCount, 2);
  assert.equal(compiledTall.frameCount, 30);
  assert.ok(compiledTall.peakFrames.includes(11), "Expected composite contract beats.impactFrame in peakFrames");
  assert.equal(compiledTall.stage.width, 128);
  assert.equal(compiledTall.stage.height, 384);
  assert.ok(compiledTall.stage.aspectY > compiledTall.stage.aspectX);
  assert.ok(compiledTall.boundsBlocks.height > compiledTall.boundsBlocks.width);

  // Explicit renderRes overrides frameCount cleanly and wide stage expands width
  const wideFile = createVfxFile("blank", {
    name: "横幅裂空",
    pipeline: "mc3d",
    stage: { width: 384, height: 128 },
    playback: { mode: "oneshot", frames: 12, fps: 24 }
  });
  wideFile.graph.nodes.push({ id: "n_b", type: "body", x: 100, y: 100, bypass: false, data: { assetId: "hit_burst" } });
  const compiledWide = compileMc3dScene(wideFile, reg, { width: 384, height: 128, frameCount: 42, fps: 30 });
  assert.equal(compiledWide.stage.width, 384);
  assert.equal(compiledWide.stage.height, 128);
  assert.ok(compiledWide.stage.aspectX > compiledWide.stage.aspectY);
  assert.equal(compiledWide.fps, 30);
  assert.equal(compiledWide.frameCount, 42);
  assert.ok(compiledWide.boundsBlocks.width > compiledWide.boundsBlocks.height);
});

test("buildLayerPreviewMeshes and generateEntityVertex preserve WxH aspect ratio and skip composite procedural overlay", () => {
  const reg = createRegistry();
  const makeTestFile = (width, height) => {
    const f = createVfxFile("blank", { name: "比例测试", pipeline: "mc3d", stage: { width, height } });
    f.graph.nodes.push({
      id: "n_comp",
      type: "composite",
      x: 120,
      y: 120,
      bypass: false,
      data: {
        name: "Comp",
        children: [{ id: "c1", type: "body", x: 0, y: 0, bypass: false, data: { assetId: "hit_burst" } }]
      }
    });
    return f;
  };

  const sceneSq = compileMc3dScene(makeTestFile(128, 128), reg);
  const sceneTall = compileMc3dScene(makeTestFile(128, 384), reg);
  const meshSq = buildLayerPreviewMeshes(sceneSq.layers[0], sceneSq, { proceduralOnly: false });
  const meshTall = buildLayerPreviewMeshes(sceneTall.layers[0], sceneTall, { proceduralOnly: false });

  const bSq = measureMeshBounds(meshSq);
  const bTall = measureMeshBounds(meshTall);
  assert.ok(bTall.height > bSq.height * 1.4, `Expected tall mesh height (${bTall.height}) > 1.4x square height (${bSq.height})`);
  assert.ok(bTall.width < bSq.width * 0.85, `Expected tall mesh width (${bTall.width}) < 0.85x square width (${bSq.width})`);

  const procComposite = buildLayerPreviewMeshes(sceneTall.layers[0], sceneTall, { proceduralOnly: true });
  assert.equal(procComposite.indexCount, 0);

  const vertSrc = generateEntityVertex("pixvfx", "tall_pillar", sceneTall);
  assert.ok(vertSrc.includes("halfX") && vertSrc.includes("halfY"));
  assert.ok(vertSrc.includes("1.7321") || vertSrc.includes("aspectX = 0.5774"));
});

test("exportVfxToMc3d preserves AI-generated bodies inside composites, respects WxH frames, and validates template batch", () => {
  const customTallBody = {
    id: "ai_tall_beam_test",
    type: "body",
    name: "AI竖柱体",
    stageWidth: 128,
    stageHeight: 384,
    durationSec: 0.5,
    draw(surf, t) {
      const yMax = Math.min(360, Math.round(80 + t * 400));
      surf.poly([[52, 20], [76, 20], [76, yMax], [52, yMax]], 5);
      surf.addDarkRim(2);
      return { impact: 0.9, energy: 0.9, headX: 64, headY: yMax };
    }
  };
  const customPalette = {
    id: "test_custom_cobalt",
    name: "测试钴蓝",
    colors: ["#081020", "#102848", "#1e4b7a", "#2e78b5", "#56a8e8", "#94d4ff", "#eef9ff"]
  };
  const reg = createRegistry([], [customTallBody]);

  const fComp = createVfxFile("blank", {
    name: "Composite Tall Test",
    pipeline: "mc3d",
    stage: { width: 128, height: 384 },
    playback: { mode: "oneshot", frames: 12, fps: 24 }
  });
  (fComp).customPalettes = [customPalette];
  fComp.graph.nodes.push(
    { id: "n_pal", type: "palette", x: 40, y: 120, data: { assetId: "test_custom_cobalt" } },
    {
      id: "n_comp",
      type: "composite",
      x: 280,
      y: 120,
      bypass: false,
      data: {
        name: "AI Composite Pillar",
        contract: { totalFrames: 16, fps: 24, beats: { anticipationFrame: 2, impactFrame: 8, dissipateFrame: 15 } },
        children: [{ id: "c1", type: "body", x: 0, y: 0, bypass: false, data: { assetId: "ai_tall_beam_test", frameStart: 0, frameEnd: 15 } }]
      }
    }
  );
  fComp.graph.wires.push({ id: "w1", from: "n_pal", to: "n_comp", port: "palette" });

  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "avfx-mc3d-comp-"));
  try {
    const resComp = exportVfxToMc3d([fComp], reg, { outDir: tmpOut, namespace: "pixvfx" });
    assert.equal(resComp.ok, true, JSON.stringify(resComp.validation.errors));
    const eff = resComp.effects[0];
    assert.equal(eff.stageWidth, 128);
    assert.equal(eff.stageHeight, 384);
    assert.equal(eff.frameCount, 16);

    const pngInfo = parsePngStats(eff.files.framesPng);
    assert.equal(pngInfo.width, 128 * 16);
    assert.equal(pngInfo.height, 384);
    assert.ok(pngInfo.nonTransparentPixels > 200, `Expected non-empty custom tall body flipbook, got ${pngInfo.nonTransparentPixels} pixels`);

    const fragSrc = fs.readFileSync(eff.files.fragment, "utf8");
    assert.ok(fragSrc.includes("const float VFX_FRAME_COUNT = 16.0;"), "Expected fragment shader VFX_FRAME_COUNT to match 16.0");

    // Batch export all 3 mc3d templates
    const mc3dTpls = [
      "mc3d_molten_slash.vfx.json",
      "mc3d_ink_gold_crescent.vfx.json",
      "mc3d_hex_aegis_beam.vfx.json"
    ].map(name => JSON.parse(fs.readFileSync(path.join(ROOT, "vfx-studio/sdk/templates", name), "utf8")));
    const batchOut = path.join(tmpOut, "batch");
    const resBatch = exportVfxToMc3d(mc3dTpls, reg, { outDir: batchOut, namespace: "pixvfx" });
    assert.equal(resBatch.ok, true, JSON.stringify(resBatch.validation.errors));
    assert.equal(resBatch.effects.length, 3);
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
});

test("host exportMc3d handler exports into _mc3d_exports and vfx.mjs mc preserves non-square 128x256 flipbooks", async () => {
  const tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), "avfx-host-mc3d-"));
  try {
    const projectsDir = path.join(tmpWork, "projects");
    const templatesDir = path.join(ROOT, "vfx-studio/sdk/templates");
    fs.mkdirSync(projectsDir, { recursive: true });
    const handlers = createStudioHostHandlers({
      studioDir: path.join(ROOT, "vfx-studio"),
      projectsDir,
      templatesDir
    });
    const slashTpl = JSON.parse(fs.readFileSync(path.join(templatesDir, "mc3d_molten_slash.vfx.json"), "utf8"));
    const res = await handlers.exportMc3d({ file: slashTpl, namespace: "pixvfx" });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.ok(res.outDir.includes("_mc3d_exports"), `Expected outDir in _mc3d_exports, got ${res.outDir}`);
    assert.equal(fs.existsSync(path.join(res.outDir, "mc3d-manifest.json")), true);

    // Non-square 128x256 2D CLI flipbook test
    const fTall2d = createVfxFile("blank", {
      name: "tall_pillar_2d",
      stage: { width: 128, height: 256 },
      playback: { mode: "oneshot", frames: 8, fps: 24 }
    });
    fTall2d.graph.nodes.push({ id: "n1", type: "body", x: 100, y: 100, data: { assetId: "hit_burst" } });
    const srcJson = path.join(tmpWork, "tall_pillar_2d.vfx.json");
    const outMc = path.join(tmpWork, "out_mc");
    fs.writeFileSync(srcJson, JSON.stringify(fTall2d, null, 2), "utf8");
    execFileSync("node", [
      path.join(ROOT, "vfx-studio/sdk/cli/vfx.mjs"),
      "mc",
      srcJson,
      outMc,
      "--ns", "testmc",
      "--frame", "64"
    ], { cwd: ROOT });

    const manifest = JSON.parse(fs.readFileSync(path.join(outMc, "mc-manifest.json"), "utf8"));
    assert.equal(manifest.converted.length, 1);
    assert.equal(manifest.converted[0].frameW, 32);
    assert.equal(manifest.converted[0].frameH, 64);

    const particle = JSON.parse(fs.readFileSync(path.join(outMc, manifest.converted[0].particleFile), "utf8"));
    const bb = particle.particle_effect.components["minecraft:particle_appearance_billboard"];
    assert.deepEqual(bb.size, [0.5, 1]);
    assert.equal(bb.uv.texture_width, 32);
    assert.deepEqual(bb.uv.flipbook.size_UV, [32, 64]);
    assert.deepEqual(bb.uv.flipbook.step_UV, [0, 64]);
  } finally {
    fs.rmSync(tmpWork, { recursive: true, force: true });
  }
});

test("buildVoxelSolidFromFrame generates watertight sculpted 3D solids with closed side walls for square & tall frames", () => {
  const reg = createRegistry();
  const slashTpl = JSON.parse(fs.readFileSync(path.join(ROOT, "vfx-studio/sdk/templates/mc3d_molten_slash.vfx.json"), "utf8"));
  const clipProj = compileVfxFile(slashTpl, reg);
  const clipRes = renderClip(clipProj, reg);
  const sceneSq = compileMc3dScene(slashTpl, reg, clipRes);
  assert.equal(sceneSq.layers[0].mcShader.params.extrudeDepth, 0.04);
  const midF = Math.floor(clipRes.frames.length * 0.45);
  const fr = clipRes.frames[midF];
  const merged = new Uint8Array(clipRes.width * clipRes.height * 4);
  for (let i = 0; i < merged.length; i += 4) {
    const fa = fr.front[i + 3] / 255;
    const ba = fr.back[i + 3] / 255;
    const a = fa + ba * (1 - fa);
    merged[i + 3] = Math.round(a * 255);
    if (a > 0) {
      merged[i] = Math.round((fr.front[i] * fa + fr.back[i] * ba * (1 - fa)) / a);
      merged[i + 1] = Math.round((fr.front[i + 1] * fa + fr.back[i + 1] * ba * (1 - fa)) / a);
      merged[i + 2] = Math.round((fr.front[i + 2] * fa + fr.back[i + 2] * ba * (1 - fa)) / a);
    }
  }

  const solidSq = buildVoxelSolidFromFrame(merged, clipRes.width, clipRes.height, sceneSq.layers[0], sceneSq);
  assert.ok(solidSq, "Expected watertight 3D solid from molten slash frame");
  assert.equal(solidSq.voxelSolid, true);
  assert.ok(solidSq.vertexCount > 50 && solidSq.vertexCount < 65535);
  assert.ok(solidSq.sideWallQuads > 20, `Expected closed perimeter side walls, got ${solidSq.sideWallQuads}`);
  assert.equal(solidSq.extras[1], 5);
  for (let i = 0; i < solidSq.normals.length; i += 3) {
    const nl = Math.hypot(solidSq.normals[i], solidSq.normals[i + 1], solidSq.normals[i + 2]);
    assert.ok(Number.isFinite(nl) && Math.abs(nl - 1) < 1e-3, `Expected finite unit normal, got ${nl}`);
  }
  const bSq = measureMeshBounds(solidSq);
  assert.ok(bSq.depth > 0.05, `Expected genuine 3D Z depth > 0.05, got ${bSq.depth}`);

  // Non-square 128x384 pillar solid + thickness comparison (0.04 vs 0.18)
  const W = 128, H = 384;
  const tallRgba = new Uint8Array(W * H * 4);
  for (let y = 24; y < 360; y++) {
    for (let x = 44; x < 84; x++) {
      const o = (y * W + x) * 4;
      tallRgba[o] = 255;
      tallRgba[o + 1] = 200;
      tallRgba[o + 2] = 60;
      tallRgba[o + 3] = 255;
    }
  }
  const fTall = createVfxFile("blank", { name: "Tall Solid", pipeline: "mc3d", stage: { width: W, height: H } });
  fTall.graph.nodes.push({ id: "n1", type: "body", x: 100, y: 100, data: { assetId: "hit_burst" } });
  const sceneTall = compileMc3dScene(fTall, reg, { width: W, height: H, frameCount: 12, fps: 24 });
  const solidTall = buildVoxelSolidFromFrame(tallRgba, W, H, sceneTall.layers[0], sceneTall);
  assert.ok(solidTall && solidTall.voxelSolid);
  assert.ok(solidTall.vertexCount < 65535);
  assert.ok(solidTall.sideWallQuads > 40);
  const bTall = measureMeshBounds(solidTall);
  assert.ok(bTall.height > bTall.width * 2.0, `Expected tall 3D solid ratio h > 2w, got ${bTall.width}x${bTall.height}`);

  const thinLayer = {
    ...sceneTall.layers[0],
    meshMode: "relief3d",
    mcShader: { ...sceneTall.layers[0].mcShader, params: { ...sceneTall.layers[0].mcShader.params, extrudeDepth: 0.04 } }
  };
  const thickLayer = {
    ...sceneTall.layers[0],
    meshMode: "relief3d",
    mcShader: { ...sceneTall.layers[0].mcShader, params: { ...sceneTall.layers[0].mcShader.params, extrudeDepth: 0.18 } }
  };
  const thinSolid = buildVoxelSolidFromFrame(tallRgba, W, H, thinLayer, sceneTall);
  const thickSolid = buildVoxelSolidFromFrame(tallRgba, W, H, thickLayer, sceneTall);
  const thinBounds = measureMeshBounds(thinSolid);
  const thickBounds = measureMeshBounds(thickSolid);
  assert.ok(thinSolid.sideWallQuads > 20 && thickSolid.sideWallQuads > 20);
  assert.ok(thinBounds.depth < thickBounds.depth * 0.35, `Expected 0.04 extrude depth (${thinBounds.depth}) < 0.35x 0.18 depth (${thickBounds.depth})`);
});

test("buildVolumetric3dMesh produces closed 360-degree 3D geometry across all volumetric modes", () => {
  const reg = createRegistry();
  const baseFile = createVfxFile("blank", { name: "Vol Test", pipeline: "mc3d" });
  baseFile.graph.nodes.push({ id: "n1", type: "body", x: 100, y: 100, data: { assetId: "hit_burst" } });
  const scene = compileMc3dScene(baseFile, reg);
  const modes = ["sphere", "dome", "cylinder", "beam3d", "projectile3d", "ground_ring", "orbit3d"];
  for (const mode of modes) {
    assert.equal(isVolumetricMeshMode(mode), true);
    const layer = { ...scene.layers[0], meshMode: mode };
    const mesh = buildVolumetric3dMesh(layer, scene);
    assert.equal(mesh.volumetric3d, true);
    assert.equal(mesh.extras[1], 6, `Expected kind=6 for volumetric mode ${mode}`);
    assert.ok(mesh.indexCount > 100, `Expected rich 3D triangles for ${mode}`);
    const bounds = measureMeshBounds(mesh);
    assert.ok(bounds.width > 0.5 && bounds.depth > 0.5, `Expected full 3D X/Z extents for ${mode}, got ${JSON.stringify(bounds)}`);
    if (mode !== "ground_ring") {
      assert.ok(bounds.height > 0.2, `Expected positive Y height for ${mode}`);
    }
  }
});

test("buildBedrockPolyMeshGeo and GLSL templates emit closed lenticular shell + 32x16 volumetric surface and validate all templates", () => {
  const reg = createRegistry();
  const geo = buildBedrockPolyMeshGeo("geometry.test_solid", { width: 10, height: 10 });
  const polyMesh = geo["minecraft:geometry"][0].bones[0].poly_mesh;
  const kind0Y = new Set();
  for (let i = 0; i < polyMesh.positions.length; i++) {
    const k = Math.floor(polyMesh.uvs[i][0] * 64);
    if (k === 0) kind0Y.add(polyMesh.positions[i][1]);
  }
  assert.deepEqual([...kind0Y].sort((a, b) => a - b), [-1, 1], "Kind 0 must contain only Front (+1) and Back (-1) closed shells (no floating mid slices)");

  const kind3Verts = polyMesh.positions.filter((_, i) => Math.floor(polyMesh.uvs[i][0] * 64) === 3).length;
  assert.equal(kind3Verts, 33 * 17, "Kind 3 must match 32x16 grid vertex count");

  const tpl = JSON.parse(fs.readFileSync(path.join(ROOT, "vfx-studio/sdk/templates/mc3d_molten_slash.vfx.json"), "utf8"));
  const scene = compileMc3dScene(tpl, reg);
  const vSrc = generateEntityVertex("pixvfx", "slash", scene);
  const fSrc = generateEntityFragment("pixvfx", "slash", scene);
  assert.ok(vSrc.includes("varying vec3 vLocalRay;"));
  assert.ok(fSrc.includes("hitFound"));
});
