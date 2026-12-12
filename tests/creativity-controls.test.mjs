import test from "node:test";
import assert from "node:assert/strict";
import { compileGenerationContext, resolveFidelityProfile } from "../vfx-studio/ai/context-engine.mjs";

test("legacy single-slider calls preserve the original inverse temperature mapping", () => {
  assert.equal(resolveFidelityProfile(0).temperature, 0.85);
  assert.equal(resolveFidelityProfile(0).stage1Temp, 0.65);
  assert.equal(resolveFidelityProfile(70).temperature, 0.36);
  assert.equal(resolveFidelityProfile(100).temperature, 0.15);
  assert.equal(resolveFidelityProfile(70).creativity, 30);
});

test("reference strength changes injection behavior without changing independent creativity", () => {
  const weak = resolveFidelityProfile(10, 80);
  const strong = resolveFidelityProfile(90, 80);
  assert.equal(weak.creativity, 80);
  assert.equal(strong.creativity, 80);
  assert.equal(weak.temperature, strong.temperature);
  assert.equal(weak.stage1Temp, strong.stage1Temp);
  assert.equal(weak.explicitCardLevel, "L2");
  assert.equal(weak.autoMatchLimit, 0);
  assert.equal(weak.lockTopology, false);
  assert.equal(strong.explicitCardLevel, "L2");
  assert.equal(strong.autoMatchLevel, "L2");
  assert.equal(strong.lockTopology, true);
});

test("creativity changes only temperatures when reference strength is fixed", () => {
  const stable = resolveFidelityProfile(85, 10);
  const creative = resolveFidelityProfile(85, 90);
  assert.equal(stable.temperature, 0.22);
  assert.equal(creative.temperature, 0.78);
  assert.equal(stable.stage1Temp, 0.2);
  assert.equal(creative.stage1Temp, 0.6);
  for (const key of ["value", "tier", "explicitCardLevel", "autoMatchLimit", "autoMatchLevel", "lockTopology", "enforceHelperGate"]) {
    assert.equal(stable[key], creative[key], key);
  }
});

test("compiled task header reports independent creativity and reference behavior", () => {
  const compiled = compileGenerationContext({ prompt: "independent controls", referenceFidelity: 85, creativity: 75 });
  assert.equal(compiled.fidelityProfile.value, 85);
  assert.equal(compiled.fidelityProfile.creativity, 75);
  assert.equal(compiled.fidelityProfile.temperature, 0.67);
  assert.match(compiled.taskHeader, /相关性 85%/);
  assert.match(compiled.taskHeader, /独立创造度 75%/);
});
