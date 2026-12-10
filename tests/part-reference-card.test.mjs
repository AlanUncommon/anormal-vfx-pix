import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCardStore } from "../vfx-studio/ai/card-store.mjs";
import { compileGenerationContext } from "../vfx-studio/ai/context-engine.mjs";
import { bindCardsToContractParts } from "../vfx-studio/ai/part-splitter.mjs";

const bladeNode = {
  type: "body",
  data: {
    role: "blade",
    name: "剑刃主体",
    zOrder: 40,
    zone: "hero_body",
    frameStart: 2,
    peakFrame: 7,
    frameEnd: 14,
    fitToWindow: true,
    anchorRef: "impactPoint",
    spatial: { mode: "span", from: [64, 12], to: [64, 96] },
    localBox: { x: 50, y: 10, w: 28, h: 90 },
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
    isPrimaryAudio: true,
    audioRecipe: { material: "steel" },
    assetId: "asset-blade"
  }
};

function saveBlade(store) {
  return store.saveCard({
    id: "user_blade_part",
    name: "剑刃主体",
    scope: "part",
    partRole: "blade",
    phase: "process",
    triggers: ["剑刃"],
    selectionNodes: [bladeNode],
    srcFiles: { "reference.js": "export default { id: 'asset-blade', draw() {} };" },
    audioRecipe: { material: "steel", gain: 0.6 },
    designCot: "# 剑刃\n\n中央亮脊与双层暗轮廓。",
    sourceType: "user"
  });
}

test("single-part card persists exact source, full spatial contract and audio recipe", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-part-card-save-"));
  try {
    const store = createCardStore({ userCardsDir: dir });
    const card = saveBlade(store);
    assert.equal(card.scope, "part");
    assert.equal(card.partRole, "blade");
    assert.match(card.srcFiles["reference.js"], /asset-blade/);
    assert.equal(card.audioRecipe.material, "steel");
    const part = card.topology.parts[0];
    assert.equal(part.role, "blade");
    assert.equal(part.zOrder, 40);
    assert.equal(part.peakFrame, 7);
    assert.deepEqual(part.spatial.from, [64, 12]);
    assert.deepEqual(part.localBox, { x: 50, y: 10, w: 28, h: 90 });
    assert.equal(part.isPrimaryAudio, true);
    assert.ok(fs.existsSync(path.join(dir, "user_blade_part", "src", "reference.js")));
    const ctx = compileGenerationContext({ prompt: "@剑刃", boundCardId: card.id, cardStore: store, referenceFidelity: 90 });
    assert.match(ctx.cardKnowledgeBlock, /asset-blade/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("part scope, role, source and audio survive bundle export/import", () => {
  const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-part-card-source-"));
  const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-part-card-target-"));
  try {
    const source = createCardStore({ userCardsDir: sourceDir });
    const target = createCardStore({ userCardsDir: targetDir });
    saveBlade(source);
    const bundle = source.exportCardBundle("user_blade_part");
    const imported = target.importCardFromPackage(bundle);
    assert.equal(imported.scope, "part");
    assert.equal(imported.partRole, "blade");
    assert.match(imported.srcFiles["reference.js"], /asset-blade/);
    assert.equal(imported.audioRecipe.gain, 0.6);
  } finally {
    fs.rmSync(sourceDir, { recursive: true, force: true });
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
});

test("single part card binds only its exact role and never broadcasts to siblings", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-part-card-bind-"));
  try {
    const store = createCardStore({ userCardsDir: dir });
    saveBlade(store);
    const parts = [
      { role: "blade", name: "剑体", frameStart: 2, peakFrame: 7, frameEnd: 12 },
      { role: "sparks", name: "碎芒", frameStart: 2, peakFrame: 7, frameEnd: 12 },
      { role: "ground", name: "波纹", frameStart: 8, peakFrame: 10, frameEnd: 16 }
    ];
    const bound = bindCardsToContractParts(parts, { impactFrame: 7, dissipateFrame: 14 }, [{ id: "user_blade_part", explicit: true }], id => store.getCard(id));
    assert.equal(bound[0].sourceCardId, "user_blade_part");
    assert.equal(bound[1].sourceCardId || null, null);
    assert.equal(bound[2].sourceCardId || null, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("part card falls back to one lifecycle match and stays unbound when no phase matches", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-part-card-phase-"));
  try {
    const store = createCardStore({ userCardsDir: dir });
    store.saveCard({
      id: "user_ripple_part",
      name: "地面波纹",
      scope: "part",
      partRole: "custom_ripple",
      phase: "dissipation",
      topology: { parts: [{ role: "custom_ripple", name: "地面波纹" }] }
    });
    const parts = [
      { role: "hero", name: "主体", frameStart: 0, peakFrame: 5, frameEnd: 8 },
      { role: "aftermath", name: "余韵", frameStart: 9, peakFrame: 11, frameEnd: 16 }
    ];
    const bound = bindCardsToContractParts(parts, { impactFrame: 5, dissipateFrame: 14 }, [{ id: "user_ripple_part", explicit: true }], id => store.getCard(id));
    assert.equal(bound[0].sourceCardId || null, null);
    assert.equal(bound[1].sourceCardId, "user_ripple_part");
    const noMatch = bindCardsToContractParts(parts.slice(0, 1), { impactFrame: 5, dissipateFrame: 14 }, [{ id: "user_ripple_part", explicit: true }], id => store.getCard(id));
    assert.equal(noMatch[0].sourceCardId || null, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("legacy composite cards keep whole-group binding behavior", () => {
  const card = { id: "legacy", scope: "composite", phase: "composite", topology: { parts: [] } };
  const parts = [{ role: "a" }, { role: "b" }];
  const bound = bindCardsToContractParts(parts, null, [{ id: "legacy", explicit: true }], () => card);
  assert.deepEqual(bound.map(p => p.sourceCardId), ["legacy", "legacy"]);
});


test("composite capture stores every child and the parent contract for faithful preview", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-composite-card-capture-"));
  try {
    const store = createCardStore({ userCardsDir: dir });
    const childA = { ...bladeNode, id: "child-a" };
    const childB = {
      ...bladeNode,
      id: "child-b",
      data: { ...bladeNode.data, role: "ground_ripple", name: "地面波纹", zOrder: 10, isPrimaryAudio: false }
    };
    const contract = { totalFrames: 24, fps: 24, anchors: { impactPoint: [64, 96] } };
    const card = store.saveCard({
      id: "composite_capture",
      name: "完整斩击",
      scope: "composite",
      selectionNodes: [{ type: "composite", data: { contract, children: [childA, childB] } }],
      srcFiles: { "blade.js": "export default { draw() {} }", "ground_ripple.js": "export default { draw() {} }" }
    });
    assert.equal(card.topology.parts.length, 2);
    assert.deepEqual(card.topology.parts.map(p => p.role), ["blade", "ground_ripple"]);
    assert.deepEqual(card.topology.contract.anchors.impactPoint, [64, 96]);
    assert.deepEqual(Object.keys(card.srcFiles).sort(), ["blade.js", "ground_ripple.js"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
