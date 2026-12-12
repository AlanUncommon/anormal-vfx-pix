import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectLocalClis, findLocalCliPath, runSurgicalEdit, testAiConnection } from "../vfx-studio/ai/generator.mjs";

function fakeKimi(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-kimi-cli-"));
  const bin = path.join(dir, "kimi");
  const argsPath = path.join(dir, "args.json");
  fs.writeFileSync(bin, `#!/bin/sh\nnode -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))' ${JSON.stringify(argsPath)} "$@"\nprintf '• OK\\n'\n`, { mode: 0o755 });
  const oldPath = process.env.PATH;
  const oldOverride = process.env.VFX_KIMI_CLI_PATH;
  process.env.PATH = `${dir}:${oldPath}`;
  delete process.env.VFX_KIMI_CLI_PATH;
  t.after(() => {
    process.env.PATH = oldPath;
    if (oldOverride === undefined) delete process.env.VFX_KIMI_CLI_PATH;
    else process.env.VFX_KIMI_CLI_PATH = oldOverride;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { bin, argsPath };
}

test("Kimi Code CLI is detected alongside other local CLIs", t => {
  const { bin } = fakeKimi(t);
  assert.equal(findLocalCliPath("kimi"), bin);
  assert.equal(detectLocalClis().find(cli => cli.id === "kimi")?.path, bin);
});

test("Kimi connection probe uses portable prompt mode and never inherits Claude model names", async t => {
  const { argsPath } = fakeKimi(t);
  const result = await testAiConnection({ provider: "cli", cliTool: "kimi", cliModel: "sonnet" });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.model, "default");
  assert.equal(result.reply, "OK");
  const args = JSON.parse(fs.readFileSync(argsPath, "utf8"));
  assert.ok(args.includes("--output-format"));
  assert.ok(args.includes("text"));
  assert.ok(args.includes("-p"));
  assert.ok(!args.includes("-m"));
  assert.ok(!args.includes("sonnet"));
});

test("explicit Kimi path override works when the command is not on PATH", t => {
  const { bin } = fakeKimi(t);
  process.env.PATH = "/usr/bin:/bin";
  process.env.VFX_KIMI_CLI_PATH = bin;
  assert.equal(findLocalCliPath("kimi"), bin);
});


test("deep Kimi edits stream stderr thinking into progress events", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-kimi-thinking-"));
  const bin = path.join(dir, "kimi");
  const source = `export default {\n  id: "kimi_thinking",\n  draw(surf) {\n    // @section draw:main | 主体\n    surf.disk(64, 64, 40, 5);\n  }\n};`;
  const output = `• <<<SEARCH\n    surf.disk(64, 64, 40, 5);\n===\n    surf.disk(64, 64, 40, 5);\n>>>`;
  const script = `#!/usr/bin/env node\nprocess.stderr.write("kimi version 2.9.1\\n• 正在分析目标代码段\\n  保持其他视觉不变\\n");\nprocess.stdout.write(${JSON.stringify(output)});`;
  fs.writeFileSync(bin, script, { mode: 0o755 });
  const oldPath = process.env.PATH;
  const oldOverride = process.env.VFX_KIMI_CLI_PATH;
  process.env.PATH = `${dir}:${oldPath}`;
  process.env.VFX_KIMI_CLI_PATH = bin;
  t.after(() => {
    process.env.PATH = oldPath;
    if (oldOverride === undefined) delete process.env.VFX_KIMI_CLI_PATH;
    else process.env.VFX_KIMI_CLI_PATH = oldOverride;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const events = [];
  await runSurgicalEdit({
    cfg: { provider: "cli", cliTool: "kimi", cliModel: "default" },
    kind: "body",
    uniqueId: "kimi_thinking",
    existingCode: source,
    prompt: "优化主体",
    mode: "deep",
    editSpec: { targetVisual: "main", targetSections: ["draw:main"] },
    onProgress: event => events.push(event)
  });
  const thinking = events.filter(event => event.thinkingDelta).map(event => event.thinkingDelta).join("");
  assert.match(thinking, /正在分析目标代码段/);
  assert.match(thinking, /保持其他视觉不变/);
  assert.ok(!thinking.includes("kimi version"));
});


test("fast Kimi work emits visible activity without exposing a deep-thinking transcript", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-kimi-activity-"));
  const bin = path.join(dir, "kimi");
  fs.writeFileSync(bin, `#!/usr/bin/env node\nprocess.stderr.write("• 正在规划时空契约\\n");\nprocess.stdout.write("{}");`, { mode: 0o755 });
  const oldPath = process.env.PATH;
  const oldOverride = process.env.VFX_KIMI_CLI_PATH;
  process.env.PATH = `${dir}:${oldPath}`;
  process.env.VFX_KIMI_CLI_PATH = bin;
  t.after(() => {
    process.env.PATH = oldPath;
    if (oldOverride === undefined) delete process.env.VFX_KIMI_CLI_PATH;
    else process.env.VFX_KIMI_CLI_PATH = oldOverride;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { diagnoseSurgicalEdit } = await import("../vfx-studio/ai/generator.mjs");
  const events = [];
  await diagnoseSurgicalEdit({
    cfg: { provider: "cli", cliTool: "kimi", cliModel: "default" },
    existingCode: `export default { draw(surf) { surf.disk(64, 64, 20, 5); } };`,
    prompt: "把颜色改成紫色",
    onProgress: event => events.push(event)
  });
  const activity = events.find(event => event.stage === "thinking" && event.chars > 0);
  assert.ok(activity, "fast mode should report live Kimi activity");
  assert.equal(activity.thinkingDelta, undefined);
});


test("Kimi thinking budget is injected into the system prompt without forced truncation", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-kimi-budget-"));
  const bin = path.join(dir, "kimi");
  const promptPath = path.join(dir, "prompt");
  const output = `• <<<SEARCH\n    surf.disk(64, 64, 40, 5);\n===\n    surf.disk(64, 64, 40, 5);\n>>>`;
  const script = `#!/usr/bin/env node
const fs = require("fs");
const prompt = process.argv[process.argv.indexOf("-p") + 1] || "";
fs.writeFileSync(${JSON.stringify(promptPath)}, prompt);
process.stderr.write("• ${"x".repeat(500)}\\n");
process.stdout.write(${JSON.stringify(output)});`;
  fs.writeFileSync(bin, script, { mode: 0o755 });
  const oldPath = process.env.PATH;
  const oldOverride = process.env.VFX_KIMI_CLI_PATH;
  process.env.PATH = `${dir}:${oldPath}`;
  process.env.VFX_KIMI_CLI_PATH = bin;
  t.after(() => {
    process.env.PATH = oldPath;
    if (oldOverride === undefined) delete process.env.VFX_KIMI_CLI_PATH;
    else process.env.VFX_KIMI_CLI_PATH = oldOverride;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const source = `export default {\n  id: "kimi_budget",\n  draw(surf) {\n    // @section draw:main | 主体\n    surf.disk(64, 64, 40, 5);\n  }\n};`;
  const events = [];
  await runSurgicalEdit({
    cfg: { provider: "cli", cliTool: "kimi", cliModel: "default", maxThinkingChars: 100 },
    kind: "body", uniqueId: "kimi_budget", existingCode: source,
    prompt: "优化主体", mode: "deep",
    editSpec: { targetVisual: "main", targetSections: ["draw:main"] },
    onProgress: event => events.push(event)
  });
  const sentPrompt = fs.readFileSync(promptPath, "utf8");
  assert.match(sentPrompt, /\[REASONING BUDGET\]/);
  assert.match(sentPrompt, /at most 100 characters/);
  assert.equal(events.some(event => event.stage === "handoff" && event.handoffReason === "auto_budget"), false);
});
