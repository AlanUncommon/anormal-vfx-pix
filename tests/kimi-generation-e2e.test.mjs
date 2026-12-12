import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateVfxAsset } from "../vfx-studio/ai/generator.mjs";

const blueprint = {
  name: "Kimi接收测试", durationSec: 0.8, totalFrames: 20, fps: 24,
  stage: { width: 128, height: 128 }, beats: { impactFrame: 10 },
  parts: [{
    role: "test_ball", name: "测试魔法球", description: "极简魔法球", zOrder: 30,
    frameStart: 0, peakFrame: 10, frameEnd: 19, durationSec: 0.8, peakU: 0.5,
    isPrimaryAudio: false, audioMaterial: "magic",
    spatial: { mode: "plane", center: [64, 64], bounds: [44, 40, 84, 88], aspectRatio: 1, facingDeg: 0, contactNote: "中心" }
  }]
};

test("Kimi long reasoning and bulleted code pass the complete part acceptance pipeline", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-kimi-e2e-"));
  const bin = path.join(dir, "kimi");
  const promptPath = path.join(dir, "prompt");
  const code = `export default {
  id: "kimi_acceptance", type: "body", name: "魔法球", durationSec: 0.8,
  draw(surf, t) {
    // @section draw:main | 魔法球主体与呼吸高光
    const pulse = 0.85 + 0.15 * Math.sin(t * 8);
    surf.disk(64, 64, 26 * pulse, 3);
    surf.disk(60, 60, 14 * pulse, 5);
    surf.glint(58, 56, 4, 2);
    surf.addDarkRim(2);
    return { impact: 1, energy: 1 };
  }
};`;
  const script = `#!/usr/bin/env node\nrequire("fs").writeFileSync(${JSON.stringify(promptPath)}, (process.argv[process.argv.indexOf("-p") + 1] || "") + "\\nEFFORT=" + process.env.KIMI_MODEL_THINKING_EFFORT + "\\nSTEPS=" + process.env.KIMI_LOOP_MAX_STEPS_PER_TURN);\nprocess.stderr.write(${JSON.stringify("思考中\n".repeat(3000))});\nprocess.stdout.write(${JSON.stringify(`• \`\`\`js\n${code}\n\`\`\``)});`;
  fs.writeFileSync(bin, script, { mode: 0o755 });
  const oldOverride = process.env.VFX_KIMI_CLI_PATH;
  process.env.VFX_KIMI_CLI_PATH = bin;
  const saved = [];
  t.after(() => {
    if (oldOverride === undefined) delete process.env.VFX_KIMI_CLI_PATH;
    else process.env.VFX_KIMI_CLI_PATH = oldOverride;
    fs.rmSync(dir, { recursive: true, force: true });
    if (saved.length) {
      const manifestPath = "vfx-studio/projects/.generated/manifest.json";
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      manifest.assets = manifest.assets.filter(asset => !saved.includes(asset.id));
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
      for (const id of saved) {
        try { fs.unlinkSync(`vfx-studio/projects/.generated/body/${id}.js`); } catch {}
      }
    }
  });
  const result = await generateVfxAsset({
    targetKind: "body", prompt: "单个极简魔法球", mode: "fast", customAudio: false,
    referenceFidelity: 15, multiPart: true, approvedBlueprint: blueprint,
    configOverride: { provider: "cli", cliTool: "kimi", cliModel: "default", maxPartCodeChars: 8000 }
  });
  saved.push(...(result.parts || []).map(part => part.entry?.id).filter(Boolean));
  assert.equal(result.awaitingUser, false, JSON.stringify(result.partialErrors));
  assert.equal(saved.length, 1, JSON.stringify({ ok: result.ok, cancelled: result.cancelled, error: result.error, errors: result.partialErrors, pending: result.pendingParts, parts: result.parts }));
  const accepted = fs.readFileSync(`vfx-studio/projects/.generated/body/${saved[0]}.js`, "utf8");
  assert.match(accepted, /surf\.disk/);
  assert.ok(!accepted.startsWith("•"));
  const sentPrompt = fs.readFileSync(promptPath, "utf8");
  assert.match(sentPrompt, /\[FROZEN CONTRACT IMPLEMENTATION\]/);
  assert.match(sentPrompt, /Internal reasoning budget is ZERO/);
  assert.match(sentPrompt, /EFFORT=low/);
  assert.match(sentPrompt, /STEPS=1/);
});
