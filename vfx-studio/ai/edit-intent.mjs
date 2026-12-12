import { indexModuleSections, normalizeCodeForChangeCheck } from "./code-indexer.mjs";

const VISUAL_RX = /^\s*\/\/\s*@visual\s+([a-zA-Z0-9_.:-]+)\s*\|\s*(.+?)\s*$/;
const CONTROLS_RX = /^\s*\/\/\s*@controls\s+(.+?)\s*$/;
const PHASE_RX = /^\s*\/\/\s*@phase\s+(.+?)\s*$/;

function cleanText(value, max = 240) {
  return String(value || "").trim().slice(0, max);
}

function parseControls(raw) {
  return String(raw || "").split(/[,，]/).map(item => {
    const [name, description = ""] = item.split("=");
    return { name: cleanText(name, 48), description: cleanText(description, 80) };
  }).filter(item => item.name);
}

/** Build a deterministic visual-to-source index from structured comments and sections. */
export function buildVisualCodeMap(source) {
  const lines = String(source || "").split(/\r?\n/);
  const sections = indexModuleSections(source);
  return sections.filter(section => !["header", "meta"].includes(section.kind)).map(section => {
    const start = Math.max(0, section.startLine - 4);
    const end = Math.min(lines.length, section.startLine + 2);
    let visualId = "";
    let visualLabel = "";
    let controls = [];
    let phase = "";
    for (let i = start; i < end; i++) {
      const visual = lines[i].match(VISUAL_RX);
      const control = lines[i].match(CONTROLS_RX);
      const phaseMatch = lines[i].match(PHASE_RX);
      if (visual) { visualId = visual[1]; visualLabel = visual[2]; }
      if (control) controls = parseControls(control[1]);
      if (phaseMatch) phase = cleanText(phaseMatch[1], 60);
    }
    return {
      visualId: visualId || section.id,
      label: visualLabel || section.label,
      sectionId: section.id,
      functionName: section.kind === "helper" ? section.preview.match(/^function\s+([\w$]+)/)?.[1] || section.id.match(/^fn:([\w$]+)/)?.[1] || "" : section.kind,
      controls,
      phase,
      startLine: section.startLine,
      endLine: section.endLine
    };
  });
}

export function needsEditClarification(prompt) {
  const text = String(prompt || "").trim();
  if (!text) return false;
  // Concrete parameter/color/audio requests should not be slowed down by a questionnaire.
  if (/改成|设为|设置为|删除|去掉|关闭|开启|换成|颜色|配色|音效|声音|\d+(?:\.\d+)?\s*(?:px|像素|倍|%|秒|s\b)/i.test(text)) return false;
  return true;
}

export function fallbackEditDiagnosis(source, prompt = "") {
  const visuals = buildVisualCodeMap(source).filter(v => v.sectionId !== "draw:telemetry").slice(0, 6);
  const candidates = visuals.map(v => ({
    targetVisual: v.visualId,
    label: v.label,
    sectionIds: [v.sectionId],
    callSiteIds: [],
    controls: v.controls.map(c => c.name),
    referenceFeatures: [],
    confidence: 0.35
  }));
  const ask = needsEditClarification(prompt);
  return {
    summary: "已读取当前源码结构。请先确认要修改的视觉单元，避免误改其他部分。",
    currentVisuals: visuals,
    candidates,
    questions: ask ? [
      {
        id: "target",
        question: "这次主要修改哪个视觉结构？",
        multiSelect: false,
        options: candidates.slice(0, 4).map((candidate, index) => ({
          id: candidate.targetVisual,
          label: candidate.label,
          recommended: index === 0,
          sectionIds: candidate.sectionIds,
          targetVisual: candidate.targetVisual
        }))
      },
      {
        id: "magnitude",
        question: "希望变化到什么程度？",
        multiSelect: false,
        options: [
          { id: "subtle", label: "轻微调整", requestedChange: "保持当前结构，只做轻微调整" },
          { id: "clear", label: "明显接近参考", recommended: true, requestedChange: "产生清晰可见的变化，并接近所选参考特征" },
          { id: "replica", label: "复刻参考实现", requestedChange: "尽量复刻参考卡的对应实现", allowReferenceHelper: true }
        ]
      }
    ] : [],
    recommendedSpec: {
      targetVisual: candidates[0]?.targetVisual || "body",
      targetSections: candidates[0]?.sectionIds || [],
      callSiteIds: [],
      targetParameters: candidates[0]?.controls || [],
      requestedChange: cleanText(prompt),
      referenceFeatures: [],
      preserve: ["配色", "方向", "爆发帧", "持续时间", "其他视觉单元"],
      preserveSections: [],
      allowReferenceHelper: false,
      allowNewHelpers: false
    }
  };
}

/** Keep only source-backed section IDs and a small, UI-safe question schema. */
export function normalizeEditDiagnosis(raw, source, prompt = "") {
  const fallback = fallbackEditDiagnosis(source, prompt);
  const sections = indexModuleSections(source);
  const valid = new Set(sections.map(s => s.id));
  const candidates = (Array.isArray(raw?.candidates) ? raw.candidates : []).slice(0, 6).map((candidate, index) => ({
    targetVisual: cleanText(candidate.targetVisual || candidate.id || `visual_${index + 1}`, 64),
    label: cleanText(candidate.label || candidate.targetVisual || `视觉结构 ${index + 1}`, 100),
    sectionIds: (Array.isArray(candidate.sectionIds) ? candidate.sectionIds : []).filter(id => valid.has(id)).slice(0, 6),
    callSiteIds: (Array.isArray(candidate.callSiteIds) ? candidate.callSiteIds : []).filter(id => valid.has(id)).slice(0, 4),
    controls: (Array.isArray(candidate.controls) ? candidate.controls : []).map(v => cleanText(v, 48)).filter(Boolean).slice(0, 8),
    referenceFeatures: (Array.isArray(candidate.referenceFeatures) ? candidate.referenceFeatures : []).map(v => cleanText(v, 100)).filter(Boolean).slice(0, 6),
    confidence: Math.max(0, Math.min(1, Number(candidate.confidence) || 0))
  })).filter(candidate => candidate.sectionIds.length);
  const questions = (Array.isArray(raw?.questions) ? raw.questions : []).slice(0, 4).map((question, qIndex) => ({
    id: cleanText(question.id || `question_${qIndex + 1}`, 48),
    question: cleanText(question.question, 240),
    multiSelect: Boolean(question.multiSelect),
    options: (Array.isArray(question.options) ? question.options : []).slice(0, 6).map((option, oIndex) => ({
      id: cleanText(option.id || `option_${oIndex + 1}`, 64),
      label: cleanText(option.label, 160),
      recommended: Boolean(option.recommended),
      ...(option.targetVisual ? { targetVisual: cleanText(option.targetVisual, 64) } : {}),
      ...(option.requestedChange ? { requestedChange: cleanText(option.requestedChange, 240) } : {}),
      ...(Array.isArray(option.sectionIds) ? { sectionIds: option.sectionIds.filter(id => valid.has(id)).slice(0, 6) } : {}),
      ...(Array.isArray(option.preserve) ? { preserve: option.preserve.map(v => cleanText(v, 80)).slice(0, 8) } : {}),
      ...(option.allowReferenceHelper ? { allowReferenceHelper: true } : {})
    })).filter(option => option.label)
  })).filter(question => question.question && question.options.length);
  const rawSpec = raw?.recommendedSpec || {};
  const first = candidates[0] || fallback.candidates[0];
  const recommendedSpec = normalizeEditSpec({
    ...rawSpec,
    targetVisual: rawSpec.targetVisual || first?.targetVisual,
    targetSections: rawSpec.targetSections || first?.sectionIds,
    callSiteIds: rawSpec.callSiteIds || first?.callSiteIds,
    targetParameters: rawSpec.targetParameters || first?.controls,
    referenceFeatures: rawSpec.referenceFeatures || first?.referenceFeatures,
    requestedChange: rawSpec.requestedChange || prompt
  }, source);
  return {
    summary: cleanText(raw?.summary || fallback.summary, 600),
    currentVisuals: buildVisualCodeMap(source),
    candidates: candidates.length ? candidates : fallback.candidates,
    questions: needsEditClarification(prompt) && questions.length ? questions : [],
    recommendedSpec: recommendedSpec.targetSections.length ? recommendedSpec : fallback.recommendedSpec
  };
}

export function normalizeEditSpec(raw, source) {
  const valid = new Set(indexModuleSections(source).map(s => s.id));
  return {
    targetVisual: cleanText(raw?.targetVisual || "body", 64),
    targetSections: (Array.isArray(raw?.targetSections) ? raw.targetSections : []).filter(id => valid.has(id)).slice(0, 6),
    callSiteIds: (Array.isArray(raw?.callSiteIds) ? raw.callSiteIds : []).filter(id => valid.has(id)).slice(0, 4),
    targetParameters: (Array.isArray(raw?.targetParameters) ? raw.targetParameters : []).map(v => cleanText(v, 48)).filter(Boolean).slice(0, 8),
    requestedChange: cleanText(raw?.requestedChange, 500),
    referenceFeatures: (Array.isArray(raw?.referenceFeatures) ? raw.referenceFeatures : []).map(v => cleanText(v, 100)).filter(Boolean).slice(0, 6),
    preserve: (Array.isArray(raw?.preserve) ? raw.preserve : ["配色", "方向", "爆发帧", "持续时间", "其他视觉单元"]).map(v => cleanText(v, 80)).filter(Boolean).slice(0, 10),
    preserveSections: (Array.isArray(raw?.preserveSections) ? raw.preserveSections : []).filter(id => valid.has(id)).slice(0, 12),
    allowReferenceHelper: Boolean(raw?.allowReferenceHelper),
    allowNewHelpers: Boolean(raw?.allowNewHelpers)
  };
}

export function applyEditAnswers(diagnosis, answers, note, source) {
  const spec = normalizeEditSpec(diagnosis?.recommendedSpec, source);
  for (const question of diagnosis?.questions || []) {
    const answer = answers?.[question.id];
    const selected = new Set(Array.isArray(answer) ? answer : [answer]);
    for (const option of question.options || []) {
      if (!selected.has(option.id)) continue;
      if (option.targetVisual) spec.targetVisual = option.targetVisual;
      if (option.sectionIds?.length) spec.targetSections = option.sectionIds.filter(id => indexModuleSections(source).some(s => s.id === id));
      if (option.requestedChange) spec.requestedChange = option.requestedChange;
      if (option.preserve) spec.preserve = option.preserve;
      if (option.allowReferenceHelper) spec.allowReferenceHelper = true;
    }
  }
  if (cleanText(note, 500)) spec.requestedChange = `${spec.requestedChange}\n用户补充：${cleanText(note, 500)}`.trim();
  return spec;
}

/** Verify that the patch touches its declared target and does not alter preserved sections. */
export function validateEditScope(before, after, rawSpec) {
  const spec = normalizeEditSpec(rawSpec, before);
  if (!spec.targetSections.length) return { ok: false, error: "EDIT_TARGET_MISSING: 未确定有效的目标代码段" };
  const beforeSections = new Map(indexModuleSections(before).map(s => [s.id, s]));
  const afterSections = new Map(indexModuleSections(after).map(s => [s.id, s]));
  const lines = String(before).split(/\r?\n/);
  const afterLines = String(after).split(/\r?\n/);
  const changed = [];
  for (const [id, section] of beforeSections) {
    const next = afterSections.get(id);
    if (!next) { changed.push(id); continue; }
    const a = lines.slice(section.startLine - 1, section.endLine).join("\n");
    const b = afterLines.slice(next.startLine - 1, next.endLine).join("\n");
    if (normalizeCodeForChangeCheck(a) !== normalizeCodeForChangeCheck(b)) changed.push(id);
  }
  for (const id of afterSections.keys()) if (!beforeSections.has(id)) changed.push(id);
  const targets = spec.targetSections.filter(id => changed.includes(id));
  if (!targets.length) return { ok: false, error: `EDIT_TARGET_UNCHANGED: 补丁未实际修改目标 ${spec.targetVisual}`, changed };
  const allowed = new Set([...spec.targetSections, ...spec.callSiteIds, "imports_and_header"]);
  const forbidden = changed.filter(id => !allowed.has(id) && !(spec.allowNewHelpers && !beforeSections.has(id)));
  if (forbidden.length) return { ok: false, error: `EDIT_SCOPE_VIOLATION: 补丁越出目标范围：${forbidden.join(", ")}`, changed, forbidden };
  const preserved = spec.preserveSections.filter(id => changed.includes(id));
  if (preserved.length) return { ok: false, error: `EDIT_PRESERVE_VIOLATION: 修改了要求保留的代码段：${preserved.join(", ")}`, changed, preserved };
  return { ok: true, changed, targets };
}
