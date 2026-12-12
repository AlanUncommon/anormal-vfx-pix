import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createCardStore } from "../vfx-studio/ai/card-store.mjs";
import { normalizeCodeForChangeCheck } from "../vfx-studio/ai/code-indexer.mjs";
import { findMissingRequiredHelper, runSurgicalEdit } from "../vfx-studio/ai/generator.mjs";

const existingCode = `import { clamp } from "/sdk/core/math.js";
export default {
  id: "edit_target",
  type: "body",
  name: "待编辑部件",
  durationSec: 1,
  draw(surf, t) {
    // @section draw:strike | 绘制主体
    surf.disk(64, 64, 40, 5);
    surf.addDarkRim(2);
  }
};`;

function patch(search, replacement = search) {
  return `<<<SEARCH\n${search}\n===\n${replacement}\n>>>`;
}

test("comment-only and whitespace-only edits are semantic no-ops", () => {
  const before = "export default { draw(surf) { surf.disk(1, 1, 4, 5); } }";
  const after = "// 只改注释\nexport default {\n  draw(surf) {\n    // 无意义注释\n    surf.disk(1, 1, 4, 5);\n  }\n}";
  assert.equal(normalizeCodeForChangeCheck(before), normalizeCodeForChangeCheck(after));
  assert.notEqual(normalizeCodeForChangeCheck(before), normalizeCodeForChangeCheck(after.replace("4, 5", "6, 5")));
});

test("reference gate accepts arbitrary helper names instead of only sword/fist/bolt", () => {
  const meta = { helpers: ["drawSlashArc", "drawBladeGlintStar"] };
  const part = { role: "slash_a", name: "次元斜斩" };
  assert.equal(findMissingRequiredHelper("function drawSlashArc() {}", meta, part), null);
  assert.equal(findMissingRequiredHelper("surf.disk(64, 64, 20, 5)", meta, part), "drawSlashArc");
});

test("surgical edit injects only the explicit card at L2 and rejects no-op patches", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-surgical-card-"));
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      requests.push(JSON.parse(body));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        choices: [{ message: { content: patch("surf.disk(64, 64, 40, 5);") }, finish_reason: "stop" }],
        model: "edit-test"
      }));
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const store = createCardStore({ userCardsDir: dir });
    store.saveCard({
      id: "custom_slash",
      name: "自定义斜斩",
      scope: "part",
      partRole: "slash_a",
      triggers: ["次元斩"],
      srcFiles: { "reference.js": "function drawSlashArc() {}\nfunction drawBladeGlintStar() {}" }
    });
    const events = [];
    const result = await runSurgicalEdit({
      cfg: {
        provider: "openai",
        baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
        apiKey: "test-key",
        model: "edit-test"
      },
      kind: "body",
      uniqueId: "edit_target",
      existingCode,
      prompt: "@次元斩 按参考卡强化斜斩",
      referenceFidelity: 95,
      cardStore: store,
      editSpec: { targetVisual: "strike", targetSections: ["draw:strike"], requestedChange: "强化斜斩" },
      onProgress: event => events.push(event)
    });
    assert.equal(result.ok, false);
    assert.match(result.error, /NO_OP_EDIT/);
    assert.equal(requests.length, 3);
    const reports = events.filter(event => event.type === "context_report" && event.phase === "surgical_edit_attempt");
    assert.equal(reports.length, 3);
    for (let index = 0; index < reports.length; index++) {
      assert.equal(reports[index].matchedCards.length, 1);
      assert.equal(reports[index].matchedCards[0].level, "L2");
      assert.equal(reports[index].matchedCards[0].id, "custom_slash");
      assert.equal(reports[index].parameters.referenceFidelity, 95);
      assert.match(reports[index].messages[0].content, /drawSlashArc/);
      assert.equal(reports[index].systemPrompt, requests[index].messages[0].content);
      assert.deepEqual(reports[index].messages, requests[index].messages.slice(1));
      assert.ok(!JSON.stringify(reports[index]).includes("test-key"));
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test("ambiguous surgical edit returns visual questions without emitting code", async () => {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      requests.push(JSON.parse(body));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({
          summary: "当前主体由 draw:strike 绘制",
          candidates: [{ targetVisual: "strike", label: "斩击主体", sectionIds: ["draw:strike"], controls: [], confidence: 0.9 }],
          questions: [{ id: "magnitude", question: "希望变化多大？", options: [
            { id: "subtle", label: "轻微", requestedChange: "轻微强化" },
            { id: "clear", label: "明显", recommended: true, requestedChange: "明显强化" }
          ] }],
          recommendedSpec: { targetVisual: "strike", targetSections: ["draw:strike"], requestedChange: "强化主体" }
        }) }, finish_reason: "stop" }],
        model: "diagnosis-test"
      }));
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const result = await runSurgicalEdit({
      cfg: { provider: "openai", baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: "test", model: "diagnosis-test" },
      kind: "body",
      uniqueId: "edit_target",
      existingCode,
      prompt: "按参考优化一下"
    });
    assert.equal(result.ok, true);
    assert.equal(result.needsClarification, true);
    assert.equal(result.editDiagnosis.questions.length, 1);
    assert.equal(result.editDiagnosis.recommendedSpec.targetSections[0], "draw:strike");
    assert.equal(requests.length, 1);
    assert.match(requests[0].messages[0].content, /BEFORE any code edit/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
