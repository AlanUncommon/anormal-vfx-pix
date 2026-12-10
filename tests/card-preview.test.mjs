import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { hasVisiblePixels, renderBodySampleFrames, tryCompileUserDrawCode } from "../vfx-studio/ui/src/utils/card-preview.js";

const RGB = Array.from({ length: 7 }, (_, i) => [i * 20, i * 30, i * 40]);

test("saved body source compiles and renders real non-empty pixels", () => {
  const source = `
import { clamp } from "/sdk/core/math.js";
// @section helper:blade | 绘制斜斩
function blade(surf, u) { surf.quadRibbon([20, 20], [64, 64], [100, 108], 2, 12, 1, 2, 4, 6); }
export default { durationSec: 0.5, draw(surf, t) {
  // @section draw:strike | 斩击阶段
  blade(surf, clamp(t / 0.5));
  surf.addDarkRim(2);
} }`;
  const module = tryCompileUserDrawCode(source);
  assert.ok(module);
  const frames = renderBodySampleFrames(module, RGB, 12);
  assert.ok(frames.some(hasVisiblePixels));
});

test("the current user-saved slash card renders from its real source when present", t => {
  const sourcePath = path.resolve("vfx-studio/projects/.cards/card_mxgy55hw/src/reference.js");
  if (!fs.existsSync(sourcePath)) return t.skip("local user card is not present");
  const module = tryCompileUserDrawCode(fs.readFileSync(sourcePath, "utf8"));
  assert.ok(module, "saved slash source must compile instead of falling back to an unrelated archetype");
  const frames = renderBodySampleFrames(module, RGB, 16);
  assert.ok(frames.some(hasVisiblePixels));
});
