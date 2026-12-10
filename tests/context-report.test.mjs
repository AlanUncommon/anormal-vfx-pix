import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { generateVfxAsset } from "../vfx-studio/ai/generator.mjs";
import { compileGenerationContext } from "../vfx-studio/ai/context-engine.mjs";
import { normalizeCompositeContract } from "../vfx-studio/ai/part-splitter.mjs";
import { freezeRunContract } from "../vfx-studio/ai/run-coordinator.mjs";

test("JSON planner context can exclude the unsent SDK system prefix from its token budget", () => {
  const report = compileGenerationContext({ prompt: "plain test", includeStaticPrefix: false, budget: 2000 });
  assert.equal(report.staticSystemPrefix, "");
  assert.equal(report.tokenReport.prefixTokens, 0);
});

test("every part retry reports the exact system and messages sent over HTTP", async () => {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      requests.push(JSON.parse(body));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        choices: [{ message: { content: "```js\nexport default {}\n```" }, finish_reason: "stop" }],
        model: "context-test"
      }));
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}/v1`;
  const blueprint = freezeRunContract(normalizeCompositeContract({
    name: "上下文测试",
    parts: [{ role: "core", name: "核心", zOrder: 30 }]
  }), { runId: "run-context-report" });
  const events = [];
  try {
    const result = await generateVfxAsset({
      targetKind: "body",
      prompt: "context report integration",
      approvedBlueprint: blueprint,
      configOverride: {
        provider: "openai",
        baseUrl,
        apiKey: "not-a-secret",
        model: "context-test",
        anthropicApiKey: "",
        cliTool: "",
        maxPartCodeChars: 3000
      },
      onProgress: event => events.push(event)
    });
    assert.equal(result.awaitingUser, true);
    const reports = events.filter(event => event.type === "context_report" && event.phase === "part_attempt");
    assert.equal(reports.length, 3);
    assert.equal(requests.length, 3);
    for (let index = 0; index < reports.length; index++) {
      assert.equal(reports[index].systemPrompt, requests[index].messages[0].content);
      assert.deepEqual(reports[index].messages, requests[index].messages.slice(1));
      assert.match(reports[index].systemPrompt, /引擎契约/);
      assert.match(reports[index].systemPrompt, /SUB-PART CONCISION/);
      assert.equal(reports[index].parameters.maxPartCodeChars, 3000);
      assert.ok(!JSON.stringify(reports[index]).includes("not-a-secret"));
    }
    assert.match(reports[1].messages.at(-1).content, /failed|修正|correct/i);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
