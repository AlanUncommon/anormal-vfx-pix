import test from "node:test";
import assert from "node:assert/strict";
import { generateVfxAsset } from "../vfx-studio/ai/generator.mjs";
import { normalizeCompositeContract } from "../vfx-studio/ai/part-splitter.mjs";
import { freezeRunContract } from "../vfx-studio/ai/run-coordinator.mjs";

function fixture() {
  const blueprint = freezeRunContract(normalizeCompositeContract({
    name: "续跑测试",
    parts: [
      { role: "a", name: "成功层", zOrder: 10 },
      { role: "b", name: "失败层", zOrder: 20 }
    ]
  }), { runId: "run-resume" });
  const existingParts = [{
    role: "a",
    name: "成功层",
    zOrder: 10,
    entry: { id: "asset-a", name: "成功层" },
    meta: { id: "asset-a", name: "成功层", durationSec: 1 },
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 }
  }];
  return { blueprint, existingParts };
}

test("awaiting-user result preserves successes and blocks assembly without model calls", async () => {
  const { blueprint, existingParts } = fixture();
  const events = [];
  const result = await generateVfxAsset({
    targetKind: "body",
    prompt: "resume without model",
    approvedBlueprint: blueprint,
    existingParts,
    pendingPartIds: ["b"],
    onProgress: event => events.push(event)
  });
  assert.equal(result.ok, true);
  assert.equal(result.awaitingUser, true);
  assert.deepEqual(result.pendingParts, ["b"]);
  assert.deepEqual(result.parts.map(p => p.role), ["a"]);
  assert.equal(result.groupId, "run-resume");
  assert.ok(events.some(e => e.type === "part_status" && e.status === "awaiting_user" && e.partId === "b"));
});

test("skipping the last failed part produces an explicit partial composite result without model calls", async () => {
  const { blueprint, existingParts } = fixture();
  const result = await generateVfxAsset({
    targetKind: "body",
    prompt: "skip without model",
    approvedBlueprint: blueprint,
    existingParts,
    pendingPartIds: ["b"],
    skipPartIds: ["b"]
  });
  assert.equal(result.ok, true);
  assert.equal(result.awaitingUser, false);
  assert.deepEqual(result.pendingParts, []);
  assert.deepEqual(result.skippedParts, ["b"]);
  assert.deepEqual(result.parts.map(p => p.role), ["a"]);
  assert.equal(result.partialErrors.length, 1);
});
