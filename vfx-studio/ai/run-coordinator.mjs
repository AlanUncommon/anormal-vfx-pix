import { createHash } from "node:crypto";

export const RATE_LIMIT_RE = /429|too many|rate.?limit|限流|频繁/i;

export function isRateLimitFailure(error) {
  return RATE_LIMIT_RE.test(String(error?.error || error?.message || error || ""));
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map(key => [key, canonicalize(value[key])])
    );
  }
  return value;
}

export function hashRunContract(value) {
  return createHash("sha256").update(JSON.stringify(canonicalize(value))).digest("hex").slice(0, 24);
}

function deepFreeze(value, seen = new WeakSet()) {
  if (!value || typeof value !== "object" || seen.has(value)) return value;
  seen.add(value);
  for (const child of Object.values(value)) deepFreeze(child, seen);
  return Object.freeze(value);
}

export function freezeRunContract(blueprint, { runId, designNotes = "" } = {}) {
  const cleanRunId = String(runId || `run_${Date.now().toString(36)}`);
  const contractHash = hashRunContract({ blueprint, designNotes });
  const contract = {
    ...blueprint,
    runId: cleanRunId,
    revision: Math.max(1, Number(blueprint?.revision) || 1),
    contractHash,
    designHash: designNotes ? hashRunContract(designNotes) : null
  };
  return deepFreeze(contract);
}

/** Adds a monotonic sequence and idempotency identity to every run event. */
export class RunEventBus {
  constructor({ runId, contractHash = null, sink = null }) {
    this.runId = runId;
    this.contractHash = contractHash;
    this.sink = sink;
    this.seq = 0;
  }

  emit(type, payload = {}) {
    const seq = ++this.seq;
    const event = {
      ...payload,
      type,
      runId: this.runId,
      contractHash: this.contractHash,
      seq,
      eventId: `${this.runId}:${seq}`
    };
    this.sink?.(event);
    return event;
  }
}

function laneFingerprint(provider, cfg) {
  const endpoint = provider === "anthropic"
    ? cfg.anthropicBaseUrl
    : provider === "openai"
      ? cfg.baseUrl
      : `${cfg.cliTool || "claude"}:${cfg.cliModel || "default"}`;
  const model = provider === "anthropic" ? cfg.anthropicModel : provider === "openai" ? cfg.model : cfg.cliModel;
  const credential = provider === "anthropic" ? cfg.anthropicApiKey : provider === "openai" ? cfg.apiKey : "";
  return hashRunContract([provider, endpoint, model, credential]);
}

/**
 * Builds one primary lane plus every other fully configured provider. Duplicate
 * credentials/endpoints are collapsed. Capacity is per lane, not global.
 */
export function buildChannelLanes(cfg, resolveClaudeDirect = null) {
  const candidates = [];
  const primaryProvider = ["cli", "openai", "anthropic"].includes(cfg?.provider) ? cfg.provider : "cli";
  const isolatedKimi = primaryProvider === "cli" && cfg?.cliTool === "kimi";
  let primary = { ...cfg, provider: primaryProvider };
  if (!isolatedKimi && primaryProvider === "cli" && typeof resolveClaudeDirect === "function") {
    const direct = resolveClaudeDirect(cfg, "fast");
    if (direct?.kind === "anthropic" || direct?.kind === "openai") {
      primary = { ...cfg, ...direct, provider: direct.kind };
    }
  }
  candidates.push({ provider: primaryProvider, config: primary, label: primary.label || "primary" });

  if (!isolatedKimi && primaryProvider !== "openai" && String(cfg?.apiKey || "").trim()) {
    candidates.push({ provider: "openai", config: { ...cfg, provider: "openai" }, label: cfg.model || "openai" });
  }
  if (!isolatedKimi && primaryProvider !== "anthropic" && String(cfg?.anthropicApiKey || "").trim()) {
    candidates.push({ provider: "anthropic", config: { ...cfg, provider: "anthropic" }, label: cfg.anthropicModel || "anthropic" });
  }
  if (primaryProvider !== "cli" && cfg?.cliTool) {
    let cliCfg = { ...cfg, provider: "cli" };
    let label = cfg.cliTool;
    const direct = typeof resolveClaudeDirect === "function" ? resolveClaudeDirect(cfg, "fast") : null;
    if (direct?.kind === "anthropic" || direct?.kind === "openai") {
      cliCfg = { ...cfg, ...direct, provider: direct.kind };
      label = direct.label || label;
    }
    candidates.push({ provider: "cli", config: cliCfg, label });
  }

  const perLane = isolatedKimi ? 1 : Math.max(1, Math.min(8, Math.round(Number(cfg?.partConcurrency) || 1)));
  const seen = new Set();
  const lanes = [];
  for (const candidate of candidates) {
    const fingerprint = laneFingerprint(candidate.config.provider, candidate.config);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    lanes.push({
      laneId: `lane_${lanes.length + 1}_${fingerprint.slice(0, 6)}`,
      label: candidate.label,
      config: candidate.config,
      maxInFlight: perLane,
      active: 0,
      cooldownUntil: 0
    });
  }
  return lanes;
}

/**
 * Coordinates immutable part tasks across isolated provider lanes. Only the
 * caller commits assets; this scheduler never writes shared project state.
 */
export class PartRunCoordinator {
  constructor({ runId, contractHash, lanes, eventBus, signal = null, rateLimitCooldownMs = 250 }) {
    this.runId = runId;
    this.contractHash = contractHash;
    this.lanes = lanes;
    this.eventBus = eventBus;
    this.signal = signal;
    this.rateLimitCooldownMs = rateLimitCooldownMs;
  }

  async run(parts, execute) {
    if (!this.lanes.length) throw new Error("No generation lanes configured");
    const tasks = parts.map((part, index) => ({
      part,
      index,
      taskId: `${this.runId}:${part.role || index}`,
      idempotencyKey: `${this.runId}:${part.role || index}:${this.contractHash}`,
      redirects: 0,
      failedLanes: new Set(),
      done: false,
      result: null
    }));
    const running = new Set();
    const maxRedirects = Math.max(3, this.lanes.length * 2);

    const schedule = (task, lane) => {
      task.failedLanes.delete(lane.laneId);
      lane.active++;
      this.eventBus?.emit("task_leased", {
        taskId: task.taskId,
        idempotencyKey: task.idempotencyKey,
        partId: task.part.role,
        laneId: lane.laneId,
        laneLabel: lane.label,
        redirect: task.redirects
      });
      const promise = (async () => {
        try {
          return await execute(task.part, task.index, lane, {
            taskId: task.taskId,
            idempotencyKey: task.idempotencyKey,
            contractHash: this.contractHash,
            laneId: lane.laneId,
            laneLabel: lane.label,
            previousError: task.lastError || null
          });
        } catch (error) {
          return { ok: false, error: error?.message || String(error) };
        }
      })();
      const tracked = { task, lane, promise };
      running.add(tracked);
      promise.then(result => {
        lane.active = Math.max(0, lane.active - 1);
        running.delete(tracked);
        const retryableFailure = Boolean(
          result?.channelError || result?.rateLimited ||
          (this.lanes.length > 1 && result?.retryablePartFailure) ||
          isRateLimitFailure(result)
        );
        if (result?.ok || result?.cancelled || !retryableFailure || task.redirects >= maxRedirects || this.signal?.aborted) {
          task.done = true;
          task.result = result;
          return;
        }
        task.redirects++;
        task.lastError = result?.error || "generation failed";
        task.failedLanes.add(lane.laneId);
        lane.cooldownUntil = Date.now() + Math.min(2000, this.rateLimitCooldownMs * task.redirects);
        this.eventBus?.emit("task_requeued", {
          taskId: task.taskId,
          partId: task.part.role,
          laneId: lane.laneId,
          status: "retry",
          reason: result?.error || "rate limited",
          redirect: task.redirects
        });
      });
    };

    while (tasks.some(task => !task.done)) {
      if (this.signal?.aborted) {
        await Promise.allSettled([...running].map(item => item.promise));
        break;
      }
      const now = Date.now();
      let scheduled = false;
      for (const lane of this.lanes) {
        if (lane.active >= lane.maxInFlight || lane.cooldownUntil > now) continue;
        const task = tasks.find(item =>
          !item.done &&
          ![...running].some(entry => entry.task === item) &&
          (!item.failedLanes.has(lane.laneId) || item.failedLanes.size >= this.lanes.length)
        );
        if (!task) continue;
        schedule(task, lane);
        scheduled = true;
      }
      if (tasks.every(task => task.done)) break;
      if (running.size) {
        await Promise.race([...running].map(item => item.promise));
      } else if (!scheduled) {
        const waitMs = Math.max(1, Math.min(...this.lanes.map(lane => Math.max(1, lane.cooldownUntil - Date.now()))));
        await new Promise(resolve => setTimeout(resolve, waitMs));
      }
    }
    return tasks.map(task => task.result || { ok: false, cancelled: true, error: "已取消生成" });
  }
}


/** Pure resume planner: successful parts are reused, retries are explicit, and
 * pending failures remain pending unless the user retries or skips them. */
export function resolvePartExecutionPlan(parts, {
  existingParts = [],
  retryPartIds = [],
  skipPartIds = [],
  pendingPartIds = [],
  resume = false
} = {}) {
  const byRole = new Map(parts.map(part => [part.role, part]));
  const existing = new Map();
  for (const part of existingParts) {
    if (part?.entry?.id && byRole.has(part.role)) existing.set(part.role, part);
  }
  const retry = new Set(retryPartIds.filter(id => byRole.has(id) && !existing.has(id)));
  const skipped = new Set(skipPartIds.filter(id => byRole.has(id)));
  const pending = new Set(pendingPartIds.filter(id => byRole.has(id)));
  const partsToGenerate = resume
    ? parts.filter(part => retry.has(part.role) && !skipped.has(part.role))
    : parts.filter(part => !existing.has(part.role) && !skipped.has(part.role));
  const remainingPending = resume
    ? parts.filter(part => pending.has(part.role) && !retry.has(part.role) && !skipped.has(part.role) && !existing.has(part.role))
    : [];
  return {
    partsToGenerate,
    existingParts: [...existing.values()],
    remainingPending,
    skippedParts: parts.filter(part => skipped.has(part.role))
  };
}
