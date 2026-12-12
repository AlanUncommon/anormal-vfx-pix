export const DEFAULT_PART_CODE_CHARS = 8000;
export const MIN_PART_CODE_CHARS = 2000;
export const MAX_PART_CODE_CHARS = 24000;

export function resolvePartCodeBudget(cfg = {}) {
  const raw = Number(cfg.maxPartCodeChars);
  const hardChars = Number.isFinite(raw) && raw > 0
    ? Math.max(MIN_PART_CODE_CHARS, Math.min(MAX_PART_CODE_CHARS, Math.round(raw)))
    : DEFAULT_PART_CODE_CHARS;
  return {
    softChars: Math.min(4000, Math.floor(hardChars * 0.6)),
    hardChars
  };
}

export class PartCodeStreamBudget {
  constructor(hardChars, onExceeded) {
    this.hardChars = hardChars;
    this.onExceeded = onExceeded;
    this.chars = 0;
    this.exceeded = false;
  }

  push(delta) {
    this.chars += String(delta || "").length;
    if (this.chars > this.hardChars && !this.exceeded) {
      this.exceeded = true;
      this.onExceeded?.();
    }
    return !this.exceeded;
  }
}

export function buildConcisePartDirective(part, { softChars, hardChars }) {
  return `\nSUB-PART CONCISION & COMMENT CONTRACT (HARD REQUIREMENT):
- DESIGN IS FINAL: do not rethink the spacetime contract or design alternatives; directly implement the assigned part as code.
- Implement ONLY [${part.name}] role=${part.role}; never redraw sibling-part responsibilities.
- Target <= ${softChars} source characters; ${hardChars} characters is a hard ceiling. Do not continue after the module is complete.
- Prefer ONE clear main draw path and at most 3 small local helpers. Reuse SDK/pixelfx-kit primitives instead of rebuilding generic algorithms.
- No unused helpers, compatibility layers, repeated coordinate tables, duplicated drawing blocks, or decorative abstractions.
- Use compact loops/data where they improve clarity, but never sacrifice a recognizable silhouette merely to save characters.
- Add concise Chinese ONE-LINE comments above every named helper and each meaningful visual/audio phase: // @section helper:name | 作用 (8-20字), // @section draw:phase | 作用, // @section audio:phase | 作用.
- Comments must explain purpose, never narrate obvious syntax. Do not comment every line. Preserve all comments during compression.
- Output one complete closed module; do not emit explanations or a second implementation.`;
}

function lineBeforeIndex(code, index) {
  const before = code.slice(0, index);
  const lines = before.split(/\r?\n/);
  return lines.slice(-4).join("\n");
}

/** Deterministic, inexpensive craft checks. No AST dependency or model call. */
export function checkPartCodeCraft(code, { hardChars = DEFAULT_PART_CODE_CHARS, requireAudio = false } = {}) {
  const source = String(code || "");
  const issues = [];
  if (source.length > hardChars) {
    issues.push(`CODE_BUDGET_EXCEEDED: ${source.length} > ${hardChars} characters; compress this implementation while preserving its contract and comments`);
  }

  const sectionIds = [...source.matchAll(/\/\/\s*@section\s+([a-zA-Z0-9:_-]+)/g)].map(m => m[1]);
  const duplicates = [...new Set(sectionIds.filter((id, index) => sectionIds.indexOf(id) !== index))];
  if (duplicates.length) issues.push(`DUPLICATE_SECTION_IDS: ${duplicates.join(", ")}`);

  const namedFunctions = [...source.matchAll(/(?:export\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)];
  for (const match of namedFunctions) {
    const name = match[1];
    const before = lineBeforeIndex(source, match.index || 0);
    if (!/\/\/\s*@section\s+helper:/.test(before)) {
      issues.push(`MISSING_HELPER_COMMENT: ${name} needs a one-line // @section helper:${name} | 用途 comment`);
    }
    const occurrences = [...source.matchAll(new RegExp(`\\b${name.replace(/[$]/g, "\\$")}\\b`, "g"))].length;
    if (occurrences <= 1) issues.push(`UNUSED_HELPER: ${name} is declared but never called; remove it`);
  }

  if (/(?:^|[\n{;])\s*draw\s*\([^)]*\)\s*\{/.test(source) && !/\/\/\s*@section\s+draw:/.test(source)) {
    issues.push("MISSING_DRAW_PHASE_COMMENTS: add concise // @section draw:phase | 用途 comments inside draw()");
  }
  if (requireAudio && /audioFx\s*\(/.test(source) && !/\/\/\s*@section\s+audio:/.test(source)) {
    issues.push("MISSING_AUDIO_PHASE_COMMENT: add one concise // @section audio:phase | 用途 comment");
  }
  return { ok: issues.length === 0, issues };
}
