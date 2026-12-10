import test from "node:test";
import assert from "node:assert/strict";
import {
  buildConcisePartDirective,
  checkPartCodeCraft,
  PartCodeStreamBudget,
  resolvePartCodeBudget
} from "../vfx-studio/ai/code-budget.mjs";

const validCode = `
// @section helper:spark | 绘制命中火花
function spark(surf, x) { surf.dot(x, 20, 6); }
export default {
  draw(surf, t) {
    // @section draw:burst | 爆发阶段绘制火花
    spark(surf, 40);
  }
};`;

test("part code budget defaults, clamps and derives a compact soft target", () => {
  assert.deepEqual(resolvePartCodeBudget({}), { softChars: 4000, hardChars: 8000 });
  assert.deepEqual(resolvePartCodeBudget({ maxPartCodeChars: 3000 }), { softChars: 1800, hardChars: 3000 });
  assert.equal(resolvePartCodeBudget({ maxPartCodeChars: 1 }).hardChars, 2000);
  assert.equal(resolvePartCodeBudget({ maxPartCodeChars: 99999 }).hardChars, 24000);
});

test("concise directive binds responsibility, source caps and Chinese section comments", () => {
  const directive = buildConcisePartDirective({ name: "剑体", role: "blade" }, { softChars: 3200, hardChars: 8000 });
  assert.match(directive, /role=blade/);
  assert.match(directive, /3200 source characters/);
  assert.match(directive, /8000 characters is a hard ceiling/);
  assert.match(directive, /concise Chinese ONE-LINE comments/);
  assert.match(directive, /Preserve all comments during compression/);
});

test("stream budget abort callback fires exactly once at the hard cap", () => {
  let calls = 0;
  const budget = new PartCodeStreamBudget(10, () => calls++);
  assert.equal(budget.push("12345"), true);
  assert.equal(budget.push("67890"), true);
  assert.equal(budget.push("!"), false);
  assert.equal(budget.push("more"), false);
  assert.equal(calls, 1);
  assert.equal(budget.chars, 15);
});

test("well-commented compact part passes deterministic craft checks", () => {
  const result = checkPartCodeCraft(validCode, { hardChars: 1000 });
  assert.deepEqual(result, { ok: true, issues: [] });
});

test("missing helper/draw comments and unused helpers are rejected", () => {
  const result = checkPartCodeCraft(`
function unused(surf) {}
export default { draw(surf) { surf.dot(1, 1, 6); } };`, { hardChars: 1000 });
  assert.equal(result.ok, false);
  assert.ok(result.issues.some(x => x.startsWith("MISSING_HELPER_COMMENT: unused")));
  assert.ok(result.issues.some(x => x.startsWith("UNUSED_HELPER: unused")));
  assert.ok(result.issues.some(x => x.startsWith("MISSING_DRAW_PHASE_COMMENTS")));
});

test("duplicate section IDs, excess source and missing audio comments are rejected", () => {
  const result = checkPartCodeCraft(validCode.replace("draw:burst", "helper:spark") + "\n// padding", {
    hardChars: 50,
    requireAudio: true
  });
  assert.equal(result.ok, false);
  assert.ok(result.issues.some(x => x.startsWith("CODE_BUDGET_EXCEEDED")));
  assert.ok(result.issues.some(x => x.startsWith("DUPLICATE_SECTION_IDS")));
});

test("audio-enabled parts need a concise audio phase comment", () => {
  const withMethod = validCode.replace("};", "\n audioFx(L) {\n  L[0] += 0.1;\n }\n};");
  const missing = checkPartCodeCraft(withMethod, { hardChars: 2000, requireAudio: true });
  assert.ok(missing.issues.some(x => x.startsWith("MISSING_AUDIO_PHASE_COMMENT")));
  const commented = checkPartCodeCraft(withMethod.replace("L[0]", "// @section audio:impact | 合成命中瞬态\n  L[0]"), {
    hardChars: 2000,
    requireAudio: true
  });
  assert.equal(commented.ok, true);
});
