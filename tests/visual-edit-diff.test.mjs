import test from "node:test";
import assert from "node:assert/strict";
import { runSandboxTest } from "../vfx-studio/ai/generator.mjs";

function body(radius) {
  return `export default {
    id: "visual_diff", type: "body", name: "视觉差异", durationSec: 1,
    draw(surf, t) {
      // @section draw:main | 绘制动态明暗主体
      const pulse = 0.7 + 0.3 * Math.sin(t * 6.28318);
      surf.disk(64, 64, ${radius} * pulse, 2);
      surf.disk(64, 64, ${Math.max(2, radius * 0.45)} * pulse, 5);
      surf.addDarkRim(2);
      return { impact: 1, energy: 1 };
    }
  }`;
}

test("sub-3% visual edits are rejected instead of being reported as meaningful changes", async () => {
  const result = await runSandboxTest(body(40.1), "body", 2500, false, null, {
    requireVisualDiff: true,
    minVisualDiffRatio: 0.03
  }, body(40));
  assert.equal(result.ok, false);
  assert.match(result.error, /VISUAL_NO_CHANGE/);
});

test("substantial visual edits pass the same frame-diff gate", async () => {
  const result = await runSandboxTest(body(20), "body", 2500, false, null, {
    requireVisualDiff: true,
    minVisualDiffRatio: 0.03
  }, body(40));
  assert.equal(result.ok, true, result.error);
});

