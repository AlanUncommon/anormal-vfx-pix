import test from "node:test";
import assert from "node:assert/strict";
import {
  buildChannelLanes,
  freezeRunContract,
  PartRunCoordinator,
  resolvePartExecutionPlan,
  RunEventBus
} from "../vfx-studio/ai/run-coordinator.mjs";

const makeLanes = (count = 3) => Array.from({ length: count }, (_, index) => ({
  laneId: `lane-${index}`,
  label: `Lane ${index}`,
  config: { index },
  maxInFlight: 1,
  active: 0,
  cooldownUntil: 0
}));

const makeContract = () => freezeRunContract({
  name: "test",
  parts: [{ role: "a" }, { role: "b" }, { role: "c" }]
}, { runId: "run-test", designNotes: "shared notes" });

test("run contract is deterministic, frozen and events are monotonic", () => {
  const a = makeContract();
  const b = makeContract();
  assert.equal(a.contractHash, b.contractHash);
  assert.ok(Object.isFrozen(a));
  assert.ok(Object.isFrozen(a.parts));
  const events = [];
  const bus = new RunEventBus({ runId: "run-test", contractHash: a.contractHash, sink: e => events.push(e) });
  bus.emit("one", { partId: "a" });
  bus.emit("two", { partId: "b" });
  assert.deepEqual(events.map(e => e.seq), [1, 2]);
  assert.equal(new Set(events.map(e => e.eventId)).size, 2);
  assert.ok(events.every(e => e.contractHash === a.contractHash));
});

test("channel pool uses every configured provider and deduplicates identical lanes", () => {
  const cfg = {
    provider: "openai",
    baseUrl: "https://openai.example/v1",
    apiKey: "one",
    model: "model-a",
    anthropicBaseUrl: "https://anthropic.example",
    anthropicApiKey: "two",
    anthropicModel: "model-b",
    cliTool: "claude",
    cliModel: "sonnet",
    partConcurrency: 2
  };
  const lanes = buildChannelLanes(cfg, () => ({
    kind: "openai",
    baseUrl: cfg.baseUrl,
    apiKey: cfg.apiKey,
    model: cfg.model
  }));
  assert.equal(lanes.length, 2);
  assert.deepEqual(new Set(lanes.map(l => l.config.provider)), new Set(["openai", "anthropic"]));
  assert.ok(lanes.every(l => l.maxInFlight === 2));
});

test("coordinator executes three independent lanes concurrently and preserves input order", async () => {
  const contract = makeContract();
  let active = 0;
  let peak = 0;
  const coordinator = new PartRunCoordinator({
    runId: "run-test",
    contractHash: contract.contractHash,
    lanes: makeLanes(3)
  });
  const results = await coordinator.run(contract.parts, async (part, index, lane) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 12 - index * 3));
    active--;
    return { ok: true, entry: { id: part.role }, laneId: lane.laneId };
  });
  assert.equal(peak, 3);
  assert.deepEqual(results.map(r => r.entry.id), ["a", "b", "c"]);
});

test("429 fails over to another lane without waiting for three same-lane retries", async () => {
  const contract = makeContract();
  const lanes = makeLanes(2);
  const events = [];
  const bus = new RunEventBus({ runId: "run-test", contractHash: contract.contractHash, sink: e => events.push(e) });
  const coordinator = new PartRunCoordinator({
    runId: "run-test",
    contractHash: contract.contractHash,
    lanes,
    eventBus: bus,
    rateLimitCooldownMs: 1
  });
  const attempts = [];
  const results = await coordinator.run(contract.parts.slice(0, 1), async (_part, _index, lane) => {
    attempts.push(lane.laneId);
    if (lane.laneId === "lane-0") return { ok: false, error: "HTTP 429 too many requests" };
    return { ok: true, entry: { id: "a" } };
  });
  assert.equal(results[0].ok, true);
  assert.deepEqual(attempts, ["lane-0", "lane-1"]);
  assert.ok(events.some(e => e.type === "task_requeued"));
});

test("single-lane 429 is retried with cooldown and eventually succeeds", async () => {
  const contract = makeContract();
  let attempts = 0;
  const coordinator = new PartRunCoordinator({
    runId: "run-test",
    contractHash: contract.contractHash,
    lanes: makeLanes(1),
    rateLimitCooldownMs: 1
  });
  const results = await coordinator.run(contract.parts.slice(0, 1), async () => {
    attempts++;
    return attempts < 3 ? { ok: false, error: "429 rate limit" } : { ok: true };
  });
  assert.equal(results[0].ok, true);
  assert.equal(attempts, 3);
});

test("ordinary validation failure is settled without cross-lane duplication", async () => {
  const contract = makeContract();
  let calls = 0;
  const coordinator = new PartRunCoordinator({
    runId: "run-test",
    contractHash: contract.contractHash,
    lanes: makeLanes(3)
  });
  const results = await coordinator.run(contract.parts.slice(0, 1), async () => {
    calls++;
    return { ok: false, error: "Sandbox render failed" };
  });
  assert.equal(calls, 1);
  assert.equal(results[0].ok, false);
});

test("fatal channel errors fail over while deterministic validation errors stay local", async () => {
  const contract = makeContract();
  const attempts = [];
  const coordinator = new PartRunCoordinator({
    runId: "run-test",
    contractHash: contract.contractHash,
    lanes: makeLanes(2),
    rateLimitCooldownMs: 1
  });
  const results = await coordinator.run(contract.parts.slice(0, 1), async (_part, _index, lane) => {
    attempts.push(lane.laneId);
    return lane.laneId === "lane-0"
      ? { ok: false, error: "authentication failed", channelError: true }
      : { ok: true };
  });
  assert.equal(results[0].ok, true);
  assert.deepEqual(attempts, ["lane-0", "lane-1"]);
});


test("resume plan retries only the requested failed part and preserves other pending failures", () => {
  const parts = [{ role: "a" }, { role: "b" }, { role: "c" }];
  const successful = { role: "a", entry: { id: "asset-a" } };
  const plan = resolvePartExecutionPlan(parts, {
    existingParts: [successful],
    retryPartIds: ["b"],
    pendingPartIds: ["b", "c"],
    resume: true
  });
  assert.deepEqual(plan.partsToGenerate.map(p => p.role), ["b"]);
  assert.deepEqual(plan.existingParts.map(p => p.role), ["a"]);
  assert.deepEqual(plan.remainingPending.map(p => p.role), ["c"]);
});

test("skip plans no model work, retains successes and leaves unrelated failures pending", () => {
  const parts = [{ role: "a" }, { role: "b" }, { role: "c" }];
  const plan = resolvePartExecutionPlan(parts, {
    existingParts: [{ role: "a", entry: { id: "asset-a" } }],
    skipPartIds: ["b"],
    pendingPartIds: ["b", "c"],
    resume: true
  });
  assert.equal(plan.partsToGenerate.length, 0);
  assert.deepEqual(plan.skippedParts.map(p => p.role), ["b"]);
  assert.deepEqual(plan.remainingPending.map(p => p.role), ["c"]);
});

test("skipping the last pending part clears the waiting set without duplicating successes", () => {
  const parts = [{ role: "a" }, { role: "b" }];
  const plan = resolvePartExecutionPlan(parts, {
    existingParts: [{ role: "a", entry: { id: "asset-a" } }, { role: "a", entry: { id: "duplicate-a" } }],
    skipPartIds: ["b"],
    pendingPartIds: ["b"],
    resume: true
  });
  assert.equal(plan.existingParts.length, 1);
  assert.equal(plan.remainingPending.length, 0);
  assert.equal(plan.partsToGenerate.length, 0);
});


test("exhausted local part validation fails over with the previous error attached", async () => {
  const contract = makeContract();
  const contexts = [];
  const coordinator = new PartRunCoordinator({
    runId: "run-test",
    contractHash: contract.contractHash,
    lanes: makeLanes(2),
    rateLimitCooldownMs: 1
  });
  const results = await coordinator.run(contract.parts.slice(0, 1), async (_part, _index, lane, context) => {
    contexts.push({ laneId: lane.laneId, previousError: context.previousError });
    return lane.laneId === "lane-0"
      ? { ok: false, error: "silhouette too tiny", retryablePartFailure: true }
      : { ok: true };
  });
  assert.equal(results[0].ok, true);
  assert.deepEqual(contexts, [
    { laneId: "lane-0", previousError: null },
    { laneId: "lane-1", previousError: "silhouette too tiny" }
  ]);
});

test("single-lane validation exhaustion waits for the user instead of looping", async () => {
  const contract = makeContract();
  let calls = 0;
  const coordinator = new PartRunCoordinator({
    runId: "run-test",
    contractHash: contract.contractHash,
    lanes: makeLanes(1)
  });
  const results = await coordinator.run(contract.parts.slice(0, 1), async () => {
    calls++;
    return { ok: false, error: "sandbox failed", retryablePartFailure: true };
  });
  assert.equal(calls, 1);
  assert.equal(results[0].ok, false);
});


test("Kimi CLI stays isolated from Claude direct and paid API fallbacks with serial capacity", () => {
  const lanes = buildChannelLanes({
    provider: "cli",
    cliTool: "kimi",
    cliModel: "default",
    partConcurrency: 6,
    apiKey: "paid-openai",
    model: "model-a",
    anthropicApiKey: "paid-anthropic",
    anthropicModel: "model-b"
  }, () => ({ kind: "anthropic", anthropicApiKey: "claude-direct", anthropicModel: "claude-direct" }));
  assert.equal(lanes.length, 1);
  assert.equal(lanes[0].config.provider, "cli");
  assert.equal(lanes[0].config.cliTool, "kimi");
  assert.equal(lanes[0].maxInFlight, 1);
  assert.equal(lanes[0].config.apiKey, "paid-openai");
  assert.equal(lanes[0].config.anthropicApiKey, "paid-anthropic");
});

test("one Kimi lane executes parts strictly one at a time in contract order", async () => {
  const contract = makeContract();
  const coordinator = new PartRunCoordinator({
    runId: "run-kimi-serial",
    contractHash: contract.contractHash,
    lanes: makeLanes(1)
  });
  let active = 0;
  let peak = 0;
  const completed = [];
  const results = await coordinator.run(contract.parts, async part => {
    active++;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    completed.push(part.role);
    active--;
    return { ok: true, entry: { id: part.role } };
  });
  assert.equal(peak, 1);
  assert.deepEqual(completed, ["a", "b", "c"]);
  assert.deepEqual(results.map(result => result.entry.id), ["a", "b", "c"]);
});
