import test from "node:test";
import assert from "node:assert/strict";
import {
  applyEditAnswers,
  buildVisualCodeMap,
  needsEditClarification,
  normalizeEditDiagnosis,
  validateEditScope
} from "../vfx-studio/ai/edit-intent.mjs";

const source = `// @visual needles | 边缘针芒
// @controls len=长度, spread=扩散角
// @section fn:drawNeedles | 绘制针芒
function drawNeedles(surf, len, spread) {
  surf.line(64, 64, 64 + len, 64 + spread, 5);
}
// @visual glow | 末端辉光
// @controls radius=半径
// @section fn:drawGlow | 绘制辉光
function drawGlow(surf, radius) {
  surf.disk(64, 64, radius, 3);
}
export default {
  id: "map_test",
  draw(surf) {
    // @section draw:main | 主绘制
    drawNeedles(surf, 12, 3);
    drawGlow(surf, 8);
  }
};`;

test("structured comments map visual labels to real source sections and controls", () => {
  const map = buildVisualCodeMap(source);
  const needles = map.find(item => item.visualId === "needles");
  assert.equal(needles.sectionId, "fn:drawNeedles");
  assert.equal(needles.functionName, "drawNeedles");
  assert.deepEqual(needles.controls.map(item => item.name), ["len", "spread"]);
});

test("vague edits ask questions while concrete color edits do not", () => {
  assert.equal(needsEditClarification("@次元斩 按这个优化"), true);
  assert.equal(needsEditClarification("把颜色改成紫色"), false);
});

test("answers turn AI location into a constrained edit spec", () => {
  const diagnosis = normalizeEditDiagnosis({
    summary: "当前针芒短于参考",
    candidates: [{ targetVisual: "needles", label: "边缘针芒", sectionIds: ["fn:drawNeedles", "invented"], controls: ["len"] }],
    questions: [{
      id: "target", question: "修改哪里？", options: [{ id: "needle", label: "针芒", targetVisual: "needles", sectionIds: ["fn:drawNeedles"] }]
    }],
    recommendedSpec: { targetVisual: "needles", targetSections: ["fn:drawNeedles"], requestedChange: "拉长针芒" }
  }, source, "按参考优化");
  assert.equal(diagnosis.candidates[0].sectionIds.length, 1);
  const spec = applyEditAnswers(diagnosis, { target: "needle" }, "保留辉光", source);
  assert.deepEqual(spec.targetSections, ["fn:drawNeedles"]);
  assert.match(spec.requestedChange, /保留辉光/);
  assert.equal(spec.allowReferenceHelper, false);
});

test("scope gate accepts target-only changes and rejects collateral visual edits", () => {
  const spec = { targetVisual: "needles", targetSections: ["fn:drawNeedles"], preserveSections: ["fn:drawGlow"] };
  const targetOnly = source.replace("64 + len", "64 + len * 2");
  assert.equal(validateEditScope(source, targetOnly, spec).ok, true);
  const collateral = targetOnly.replace("radius, 3", "radius * 2, 3");
  const result = validateEditScope(source, collateral, spec);
  assert.equal(result.ok, false);
  assert.match(result.error, /EDIT_SCOPE_VIOLATION/);
  assert.match(validateEditScope(source, source, spec).error, /EDIT_TARGET_UNCHANGED/);
});
