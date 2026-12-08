import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FastForward,
  Layers,
  Loader2,
  RotateCcw,
  Sparkles,
  Square,
  Volume2,
  X,
  Zap
} from "lucide-react";
import { DEFAULT_TRANSFORM } from "@sdk/core/transform.js";
import { getHostBridge } from "@ui/bridge/index";
import { VFX_THEME_CATEGORIES } from "@ui/config/studio-modules";
import { useStudioStore } from "@ui/store/studio-store";
import { findSmartNodePosition } from "@ui/utils/node-layout.js";
import type { VfxNode } from "@ui/types/studio";

const FIDELITY_STORAGE_KEY = "vfx_reference_fidelity_v1";

function loadSavedFidelity(): number {
  try {
    const raw = window.localStorage?.getItem(FIDELITY_STORAGE_KEY);
    if (raw !== null) {
      const n = Number(raw);
      if (Number.isFinite(n)) return Math.max(0, Math.min(100, Math.round(n)));
    }
  } catch {}
  return 70;
}

function describeFidelityTier(val: number): { tier: "creative" | "balanced" | "strict"; label: string; temp: string; hint: string } {
  const temp = (0.85 - (val / 100) * 0.7).toFixed(2);
  if (val >= 75) {
    return {
      tier: "strict",
      label: "严格复刻",
      temp,
      hint: `相关性 ${val}%（严格复刻 · temp=${temp}）：强锁定参考卡拓扑与完整源码原语，未写 @ 时也会积极自动匹配库内参考卡`
    };
  }
  if (val <= 34) {
    return {
      tier: "creative",
      label: "自由原创",
      temp,
      hint: `相关性 ${val}%（自由原创 · temp=${temp}）：关闭隐式自动拉卡，@参考卡仅作风格灵感，鼓励全新剪影与动态编排`
    };
  }
  return {
    tier: "balanced",
    label: "均衡贴合",
    temp,
    hint: `相关性 ${val}%（均衡贴合 · temp=${temp}）：继承参考卡核心像素原语，同时按提示词自由扩展节奏与细节`
  };
}

const THEME_LABEL_MAP: Record<string, string> = VFX_THEME_CATEGORIES.reduce((acc, item) => {
  acc[item.id] = item.shortLabel;
  return acc;
}, {} as Record<string, string>);

type CreateTargetKind = "body" | "trait" | "element";

interface PartProgressItem {
  partId: string;
  partName: string;
  zOrder: number;
  frameStart?: number;
  peakFrame?: number;
  frameEnd?: number;
  status: "queued" | "running" | "sandbox" | "retry" | "done" | "error";
  chars: number;
  attempt: number;
  reason?: string;
}

const CREATE_MODE_META: Array<{ id: CreateTargetKind; label: string; placeholder: string; icon: React.ReactNode }> = [
  {
    id: "body",
    label: "主体",
    placeholder: "描述要生成的复合特效主体，输入 @ 引用参考卡（例：@雷落 @气浪 紫色天雷劈地并激起环形冲击波，Shift+Enter 换行）",
    icon: <Layers size={11} />
  },
  {
    id: "trait",
    label: "特性",
    placeholder: "描述动态修饰特性（例：高速残影抖动叠加像素化故障撕裂，可调强度与拖影间隔）",
    icon: <Sparkles size={11} />
  },
  {
    id: "element",
    label: "元素",
    placeholder: "描述无色物理元素微粒（例：深渊星辉粒子，外溢彗尾火星与晶体回响，配色由色板节点控制）",
    icon: <Zap size={11} />
  }
];

function renderHighlightedPrompt(text: string, knownTriggers: Set<string>) {
  if (!text) return null;
  const parts = text.split(/(@[\u4e00-\u9fa5A-Za-z0-9_-]+)/g);
  return parts.map((seg, i) => {
    if (seg.startsWith("@") && seg.length > 1) {
      const token = seg.slice(1).toLowerCase();
      const matched = knownTriggers.size === 0 || knownTriggers.has(token);
      return (
        <mark key={i} className={`v2-mention-chip ${matched ? "matched" : "unknown"}`}>
          {seg}
        </mark>
      );
    }
    return <React.Fragment key={i}>{seg}</React.Fragment>;
  });
}

function buildCompositeNodeFromGenResult(res: any): VfxNode | null {
  const parts: any[] = Array.isArray(res?.parts) && res.parts.length
    ? [...res.parts].sort((a, b) => (a.zOrder ?? 30) - (b.zOrder ?? 30))
    : res?.entry?.id
      ? [
          {
            role: "hero_core",
            name: res.meta?.name || res.entry.name || "核心主体",
            zOrder: 30,
            zone: "hero_body",
            frameStart: 0,
            frameEnd: Math.max(15, Math.round((res.meta?.durationSec || 1.0) * 24) - 1),
            fitToWindow: true,
            transform: { ...DEFAULT_TRANSFORM },
            entry: res.entry,
            meta: res.meta
          }
        ]
      : [];

  if (!parts.length) return null;
  const contract = res.contract || res.blueprint || null;
  const ts = Date.now().toString(36);
  const compId = `comp_${ts}_${Math.random().toString(36).slice(2, 5)}`;

  const children: VfxNode[] = parts.map((part, idx) => ({
    id: `part_${ts}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
    type: "body",
    x: 0,
    y: 0,
    bypass: false,
    data: {
      name: part.name || part.entry?.name || `部件 ${idx + 1}`,
      role: part.role || `part_${idx + 1}`,
      zOrder: part.zOrder ?? 30,
      zone: part.zone || "hero_body",
      groupId: res.groupId || compId,
      assetId: part.entry?.id,
      frameStart: part.frameStart ?? 0,
      peakFrame: part.peakFrame,
      frameEnd: part.frameEnd,
      fitToWindow: part.fitToWindow !== false,
      anchorRef: part.anchorRef || "center",
      spatial: part.spatial || undefined,
      localBox: part.localBox || undefined,
      isPrimaryAudio: Boolean(part.isPrimaryAudio),
      ...(part.audioMaterial ? { audioRecipe: { material: part.audioMaterial } } : {}),
      transform: part.transform ? { ...DEFAULT_TRANSFORM, ...part.transform } : { ...DEFAULT_TRANSFORM }
    }
  }));

  return {
    id: compId,
    type: "composite",
    x: 380,
    y: 96,
    bypass: false,
    data: {
      name: contract?.name || res.meta?.name || res.entry?.name || `复合主体 (${children.length}部件)`,
      groupId: res.groupId || compId,
      contract,
      transform: { ...DEFAULT_TRANSFORM },
      children
    }
  };
}

export const PromptComposer: React.FC = () => {
  const tabs = useStudioStore(s => s.tabs);
  const activePath = useStudioStore(s => s.activePath);
  const leftDockOpen = useStudioStore(s => s.leftDockOpen);
  const composerOpen = useStudioStore(s => s.composerOpen);
  const setComposerOpen = useStudioStore(s => s.setComposerOpen);
  const cards = useStudioStore(s => s.cards);
  const registry = useStudioStore(s => s.registry);
  const mutateActiveFile = useStudioStore(s => s.mutateActiveFile);
  const reloadGeneratedManifest = useStudioStore(s => s.reloadGeneratedManifest);
  const setSelection = useStudioStore(s => s.setSelection);
  const showToast = useStudioStore(s => s.showToast);

  const [prompt, setPrompt] = useState("");
  const [createKind, setCreateKind] = useState<CreateTargetKind>("body");
  const [mode, setMode] = useState<"fast" | "deep">("fast");
  const [customAudio, setCustomAudio] = useState(true);
  const [referenceFidelity, setReferenceFidelity] = useState<number>(() => loadSavedFidelity());
  const [editTarget, setEditTarget] = useState<{
    nodeId?: string;
    asset: { kind: string; id: string; role?: string | null } | null;
    parentContract?: any;
    label: string;
  } | null>(null);

  const [running, setRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [jobId, setJobId] = useState<string | null>(null);
  const [stageText, setStageText] = useState("");
  const [modelLabel, setModelLabel] = useState("");
  const [thinkingText, setThinkingText] = useState("");
  const [partialCode, setPartialCode] = useState("");
  const [partStatuses, setPartStatuses] = useState<Record<string, PartProgressItem>>({});
  const [traceOpen, setTraceOpen] = useState(false);
  const [traceTab, setTraceTab] = useState<"thinking" | "code" | "logs">("thinking");
  const [logs, setLogs] = useState<string[]>([]);
  const [resumeDraft, setResumeDraft] = useState<any | null>(null);

  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const thinkingBoxRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const knownTriggers = useMemo(() => {
    const set = new Set<string>();
    for (const c of cards || []) {
      if (c.id) set.add(String(c.id).toLowerCase());
      for (const t of c.triggers || []) set.add(String(t).toLowerCase());
    }
    return set;
  }, [cards]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    const nextH = Math.max(36, Math.min(136, ta.scrollHeight));
    ta.style.height = `${nextH}px`;
    if (backdropRef.current) {
      backdropRef.current.style.height = `${nextH}px`;
      backdropRef.current.scrollTop = ta.scrollTop;
    }
  }, [prompt]);

  useEffect(() => {
    if (!running) return;
    const t0 = Date.now();
    setElapsedSec(0);
    const id = setInterval(() => {
      setElapsedSec(Math.max(1, Math.floor((Date.now() - t0) / 1000)));
    }, 1000);
    return () => clearInterval(id);
  }, [running]);

  useEffect(() => {
    const el = thinkingBoxRef.current;
    if (el && running && traceOpen && traceTab === "thinking") {
      el.scrollTop = el.scrollHeight;
    }
  }, [thinkingText, running, traceOpen, traceTab]);

  useEffect(() => {
    if (composerOpen) {
      requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
    }
  }, [composerOpen]);

  useEffect(() => {
    const onInsertMention = (e: Event) => {
      const trig = (e as CustomEvent).detail?.trigger;
      if (!trig) return;
      useStudioStore.getState().setComposerOpen(true);
      setPrompt(prev => (prev.trim() ? `${prev.trim()} @${trig} ` : `@${trig} `));
      requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
    };
    const onPrefillPrompt = (e: Event) => {
      const p = (e as CustomEvent).detail?.prompt;
      if (typeof p === "string") {
        useStudioStore.getState().setComposerOpen(true);
        setPrompt(p);
        requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
      }
    };
    const onOpenEdit = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (!d) return;
      useStudioStore.getState().setComposerOpen(true);
      if (d.createMode === "body" || d.createMode === "trait" || d.createMode === "element") {
        setCreateKind(d.createMode);
      }
      if (d.editAsset || d.editNodeId) {
        setEditTarget({
          nodeId: d.editNodeId,
          asset: d.editAsset ? { ...d.editAsset, role: d.role || d.editAsset.role || null } : null,
          parentContract: d.parentContract || null,
          label: d.label || "当前部件"
        });
      } else {
        setEditTarget(null);
      }
      requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
    };
    const onSpawnComposite = (e: Event) => {
      const res = (e as CustomEvent).detail?.result;
      if (!res) return;
      const compNode = buildCompositeNodeFromGenResult(res);
      if (!compNode) return;
      const st = useStudioStore.getState();
      const contract = res.contract || res.blueprint || null;
      const contractFrames = Number(contract?.totalFrames || 0);
      const impactFrame = Number(contract?.beats?.impactFrame);
      if (!st.playing && Number.isFinite(impactFrame) && impactFrame >= 0) {
        const targetF = Math.min(Math.max(0, Math.round(impactFrame)), Math.max(23, contractFrames - 1));
        useStudioStore.setState({ currentFrame: targetF });
      }
      st.mutateActiveFile(f => {
        const slot = findSmartNodePosition(f.graph.nodes, f.graph.wires, "composite", { workspaceMode: st.workspaceMode });
        compNode.x = slot.x;
        compNode.y = slot.y;
        f.graph.nodes.push(compNode);
        if (contractFrames > (f.playback?.frames || 0)) {
          f.playback = {
            ...(f.playback || { mode: "oneshot", fps: 24, frames: 24 }),
            frames: Math.min(60, Math.round(contractFrames))
          };
        }
      });
      st.setSelection([compNode.id]);
      window.dispatchEvent(new CustomEvent("vfx-focus-node", { detail: { id: compNode.id, x: compNode.x, y: compNode.y, center: true } }));
    };
    const onSplitNode = async (e: Event) => {
      const nid = (e as CustomEvent).detail?.nodeId;
      if (!nid) return;
      const st = useStudioStore.getState();
      const tab = st.tabs.find(t => t.path === st.activePath);
      const srcNode = tab?.file.graph.nodes.find(n => n.id === nid);
      if (!srcNode?.data?.assetId) {
        showToast("当前节点未绑定生成资产源码，无法拆件");
        return;
      }
      try {
        showToast("正在拆分独立可控子部件...");
        const splitRes = await getHostBridge().splitGeneratedAsset?.({
          assetId: srcNode.data.assetId,
          baseName: srcNode.data?.name || srcNode.data.assetId
        });
        if (!splitRes?.ok || !Array.isArray(splitRes.parts) || !splitRes.parts.length) {
          showToast("拆件未发现可拆分段落");
          return;
        }
        await st.reloadGeneratedManifest({ rebake: false });
        const spawnedIds: string[] = [];
        st.mutateActiveFile(f => {
          const orig = f.graph.nodes.find(x => x.id === nid);
          if (!orig) return;
          const incomingWires = f.graph.wires.filter(w => w.to === nid);
          const outgoingWires = f.graph.wires.filter(w => w.from === nid);
          orig.bypass = true;
          for (const part of splitRes.parts) {
            const newId = `part_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
            spawnedIds.push(newId);
            const slot = findSmartNodePosition(f.graph.nodes, f.graph.wires, "body", {
              workspaceMode: st.workspaceMode,
              preferredX: orig.x + 226,
              preferredY: orig.y
            });
            f.graph.nodes.push({
              id: newId,
              type: "body",
              x: slot.x,
              y: slot.y,
              bypass: false,
              data: {
                name: part.name,
                role: part.role,
                zOrder: part.zOrder ?? 30,
                groupId: splitRes.groupId,
                assetId: part.entry.id,
                frameStart: 0,
                transform: part.transform
              }
            });
            for (const w of incomingWires) {
              f.graph.wires.push({
                id: `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                from: w.from,
                to: newId,
                port: w.port
              });
            }
            for (const w of outgoingWires) {
              f.graph.wires.push({
                id: `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                from: newId,
                to: w.to,
                port: w.port
              });
            }
          }
        });
        if (spawnedIds.length) st.setSelection(spawnedIds);
        showToast(`已拆分为 ${splitRes.parts.length} 个独立可控子部件`);
      } catch (err: any) {
        showToast(`拆件失败: ${err.message}`);
      }
    };

    window.addEventListener("vfx-insert-mention", onInsertMention);
    window.addEventListener("vfx-prefill-prompt", onPrefillPrompt);
    window.addEventListener("vfx-open-composer", onOpenEdit);
    window.addEventListener("vfx-spawn-composite-result", onSpawnComposite);
    window.addEventListener("vfx-split-node", onSplitNode);
    return () => {
      window.removeEventListener("vfx-insert-mention", onInsertMention);
      window.removeEventListener("vfx-prefill-prompt", onPrefillPrompt);
      window.removeEventListener("vfx-open-composer", onOpenEdit);
      window.removeEventListener("vfx-spawn-composite-result", onSpawnComposite);
      window.removeEventListener("vfx-split-node", onSplitNode);
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage?.setItem(FIDELITY_STORAGE_KEY, String(referenceFidelity));
    } catch {}
  }, [referenceFidelity]);

  const hasMentionInPrompt = useMemo(() => /@[\u4e00-\u9fa5A-Za-z0-9_-]+/.test(prompt), [prompt]);
  const fidelityMeta = useMemo(() => describeFidelityTier(referenceFidelity), [referenceFidelity]);

  const mentionSuggestions = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return (cards || [])
      .filter(c => {
        if (!q) return true;
        const themeLabel = THEME_LABEL_MAP[c.themeCategory || ""] || "";
        return `${c.name} ${c.id} ${c.subCategory || ""} ${themeLabel} ${(c.triggers || []).join(" ")} ${(c.tags || []).join(" ")}`.toLowerCase().includes(q);
      })
      .slice(0, 12);
  }, [cards, mentionQuery]);

  const handlePromptChange = (val: string) => {
    setPrompt(val);
    const m = val.match(/(?:^|\s)@([^\s@]*)$/);
    setMentionQuery(m ? m[1] : null);
  };

  const applyMention = (trigger: string) => {
    setPrompt(prev => prev.replace(/(?:^|\s)@([^\s@]*)$/, match => `${match.startsWith(" ") ? " " : ""}@${trigger} `));
    setMentionQuery(null);
    textareaRef.current?.focus({ preventScroll: true });
  };

  const runGeneration = async (opts?: { resumeThinking?: string; resumeCode?: string }) => {
    const activeTab = tabs.find(t => t.path === activePath);
    if (!activeTab) {
      showToast("请先打开或新建一个特效工程");
      return;
    }
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) return;

    const ac = new AbortController();
    abortRef.current = ac;
    setRunning(true);
    setJobId(null);
    setResumeDraft(null);
    setPartStatuses({});
    if (!opts?.resumeThinking) setThinkingText("");
    if (!opts?.resumeCode) setPartialCode("");

    const effectiveTarget = (editTarget?.asset?.kind as CreateTargetKind) || createKind;
    setLogs([
      `开始生成 [${effectiveTarget} · ${mode === "deep" ? "深度思考" : "快速直出"} · 相关性 ${referenceFidelity}% (${fidelityMeta.label}, temp=${fidelityMeta.temp})]: ${cleanPrompt}`
    ]);
    setStageText(
      mode === "deep"
        ? `深度模式（相关性 ${referenceFidelity}%·${fidelityMeta.label}）：正在启动流式思考与时空契约规划...`
        : `快速模式（相关性 ${referenceFidelity}%·${fidelityMeta.label}）：正在极速规划时空契约与并发出码...`
    );

    if (mode === "deep") {
      setTraceOpen(true);
      setTraceTab("thinking");
    } else {
      setTraceTab("code");
    }

    try {
      const stActive = useStudioStore.getState();
      const activeFile = stActive.tabs.find(t => t.path === stActive.activePath)?.file || null;
      const stageSize = {
        width: Number(activeFile?.stage?.width) || 128,
        height: Number(activeFile?.stage?.height) || 128
      };
      const res = await getHostBridge().generateAssetStream(
        {
          targetKind: effectiveTarget,
          prompt: cleanPrompt,
          mode,
          customAudio: effectiveTarget === "body" ? customAudio : false,
          referenceFidelity,
          stageSize,
          confirmBlueprint: false,
          editAsset: editTarget?.asset || null,
          parentContract: editTarget?.parentContract || null,
          resumeThinking: opts?.resumeThinking || "",
          resumeCode: opts?.resumeCode || ""
        },
        ev => {
          if (ev.type === "meta") {
            if (ev.jobId) setJobId(ev.jobId);
            if (ev.model) setModelLabel(ev.model);
          } else if (ev.type === "blueprint" && ev.blueprint) {
            const bp: any = ev.blueprint;
            if (ev.text) {
              setStageText(ev.text);
              setLogs(prev => [...prev.slice(-40), ev.text!]);
            }
            if (Array.isArray(bp.parts)) {
              const initMap: Record<string, PartProgressItem> = {};
              for (const p of bp.parts) {
                initMap[p.role] = {
                  partId: p.role,
                  partName: p.name,
                  zOrder: p.zOrder ?? 30,
                  frameStart: p.frameStart,
                  peakFrame: p.peakFrame,
                  frameEnd: p.frameEnd,
                  status: "queued",
                  chars: 0,
                  attempt: 1
                };
              }
              setPartStatuses(initMap);
            }
          } else if (ev.type === "part_status" && ev.partId) {
            setPartStatuses(prev => {
              const old = prev[ev.partId!];
              return {
                ...prev,
                [ev.partId!]: {
                  partId: ev.partId!,
                  partName: ev.partName || old?.partName || ev.partId!,
                  zOrder: ev.zOrder ?? old?.zOrder ?? 30,
                  frameStart: ev.frameStart ?? old?.frameStart,
                  peakFrame: ev.peakFrame ?? old?.peakFrame,
                  frameEnd: ev.frameEnd ?? old?.frameEnd,
                  status: ev.status || old?.status || "running",
                  chars: ev.chars ?? old?.chars ?? 0,
                  attempt: ev.attempt ?? old?.attempt ?? 1,
                  reason: ev.reason
                }
              };
            });
          } else if (ev.type === "progress") {
            if (ev.text) {
              setStageText(ev.text);
              setLogs(prev => [...prev.slice(-40), ev.text!]);
            }
            if (ev.thinkingDelta && mode === "deep") {
              setThinkingText(prev => (prev + ev.thinkingDelta!).slice(-24000));
            }
            if (ev.codeDelta) {
              setPartialCode(prev => (prev + ev.codeDelta!).slice(-32000));
            }
          }
        },
        ac.signal
      );

      if (!res?.ok) {
        if (res?.resumeDraft) setResumeDraft(res.resumeDraft);
        setStageText(res?.error || "生成失败");
        showToast(res?.error || "生成失败");
        return;
      }

      const willMutateGraph = Boolean(!editTarget && (res.targetKind === "body" || Array.isArray(res.parts) || res.entry?.id));
      await reloadGeneratedManifest({ rebake: !willMutateGraph });
      const updatedReg = useStudioStore.getState().registry || registry;

      // Rule 1: Any newly generated AI `body` lands as a SINGLE `composite` node carrying its spatiotemporal contract!
      if (!editTarget && (res.targetKind === "body" || Array.isArray(res.parts))) {
        const compNode = buildCompositeNodeFromGenResult(res);
        if (compNode) {
          const stNow = useStudioStore.getState();
          const wsMode = stNow.workspaceMode;
          const contract = res.contract || res.blueprint || null;
          const rawPalId = String(contract?.paletteId || "").trim();
          const palDef = rawPalId && rawPalId !== "mono" ? updatedReg?.get("palette", rawPalId) : null;
          let linkedPalName = "";

          // Position stage playhead on the hero impact beat when paused so the newly generated VFX renders at full impact immediately
          const contractFrames = Number(contract?.totalFrames || 0);
          const impactBeat = Number(contract?.beats?.impactFrame);
          if (!stNow.playing) {
            const heroFrame = Number.isFinite(impactBeat) && impactBeat >= 0
              ? Math.round(impactBeat)
              : Math.round(Math.max(24, contractFrames) * 0.42);
            useStudioStore.setState({
              currentFrame: Math.max(0, Math.min(Math.max(23, contractFrames - 1), heroFrame))
            });
          }

          mutateActiveFile(f => {
            const slot = findSmartNodePosition(f.graph.nodes, f.graph.wires, "composite", { workspaceMode: wsMode });
            compNode.x = slot.x;
            compNode.y = slot.y;
            f.graph.nodes.push(compNode);

            // Auto-expand project frame budget when contract totalFrames exceeds current playback frames (prevents tail clipping)
            const contractFrames = Number(contract?.totalFrames || 0);
            if (contractFrames > (f.playback?.frames || 0)) {
              f.playback = {
                ...(f.playback || { mode: "oneshot", fps: 24, frames: 24 }),
                frames: Math.min(60, Math.round(contractFrames))
              };
            }

            // Smart auto-wire 7-step palette node (reuses existing same-palette node on canvas, never duplicates)
            if (palDef) {
              let palNode = f.graph.nodes.find(n => n.type === "palette" && n.data?.assetId === palDef.id);
              if (!palNode) {
                const palSlot = findSmartNodePosition(f.graph.nodes, f.graph.wires, "palette", { workspaceMode: wsMode });
                palNode = {
                  id: `pal_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                  type: "palette",
                  x: palSlot.x,
                  y: palSlot.y,
                  bypass: false,
                  data: {
                    name: palDef.name || palDef.id,
                    assetId: palDef.id
                  }
                };
                f.graph.nodes.push(palNode);
              }
              const alreadyWired = f.graph.wires.some(
                w => w.from === palNode!.id && w.to === compNode.id && w.port === "palette"
              );
              if (!alreadyWired) {
                f.graph.wires.push({
                  id: `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                  from: palNode.id,
                  to: compNode.id,
                  port: "palette"
                });
              }
              linkedPalName = palDef.name || palDef.id;
            }
          });
          setSelection([compNode.id]);
          window.dispatchEvent(new CustomEvent("vfx-focus-node", { detail: { id: compNode.id, x: compNode.x, y: compNode.y, center: true } }));
          const partCount = (compNode.data?.children || []).length;
          const partialWarn = Array.isArray(res.partialErrors) && res.partialErrors.length
            ? `（${res.partialErrors.length} 个辅助部件跳过，可在右侧检查器单独补绘）`
            : "";
          const palNote = linkedPalName ? ` · 已自动连线「${linkedPalName}」色板` : "";
          setStageText(`已生成复合主体「${compNode.data.name}」（共 ${partCount} 部件，按时空契约有序拼合${palNote}）${partialWarn}`);
          showToast(`已生成复合主体（${partCount} 部件${palNote}）`);
        }
      } else if (!editTarget && res.entry?.id) {
        const kind = res.targetKind || effectiveTarget;
        const def = updatedReg?.get(kind, res.entry.id);
        const params: Record<string, any> = {};
        if (kind === "trait" && def?.params) {
          for (const [k, sp] of Object.entries<any>(def.params)) params[k] = sp.value;
        }
        let spawnedId = "";
        let spawnedPos = { x: 36, y: 36 };
        const wsMode = useStudioStore.getState().workspaceMode;
        mutateActiveFile(f => {
          spawnedId = `gen_${Date.now().toString(36)}`;
          spawnedPos = findSmartNodePosition(f.graph.nodes, f.graph.wires, kind, { workspaceMode: wsMode });
          f.graph.nodes.push({
            id: spawnedId,
            type: kind,
            x: spawnedPos.x,
            y: spawnedPos.y,
            bypass: false,
            data: {
              name: res.entry.name,
              assetId: res.entry.id,
              ...(Object.keys(params).length ? { params } : {})
            }
          });
        });
        if (spawnedId) {
          setSelection([spawnedId]);
          window.dispatchEvent(new CustomEvent("vfx-focus-node", { detail: { id: spawnedId, ...spawnedPos, center: true } }));
        }
        setStageText(`生成完成 (${res.meta?.name || res.entry.name})`);
        showToast(`已生成${kind === "trait" ? "特性" : "元素"}「${res.entry.name}」`);
      } else {
        setStageText("局部修改已生效（已保持时空契约对齐，可一键撤销）");
        showToast("局部修改已生效");
      }
      setEditTarget(null);
    } catch (err: any) {
      if (err?.name === "AbortError") {
        setStageText("已停止生成（已思考内容保留，可微调后继续）");
      } else {
        setStageText(`失败: ${err.message}`);
      }
    } finally {
      setRunning(false);
      setJobId(null);
      abortRef.current = null;
    }
  };

  const orderedPartStatuses = useMemo(
    () => Object.values(partStatuses).sort((a, b) => (a.zOrder - b.zOrder)),
    [partStatuses]
  );

  const dynamicWidth = useMemo(() => {
    const lineCount = prompt.split("\n").length;
    const extra = Math.max(0, prompt.length - 30) * 4.5 + (lineCount > 1 ? 130 : 0);
    return Math.round(Math.min(860, Math.max(600, 600 + extra)));
  }, [prompt]);

  const activeKindMeta = CREATE_MODE_META.find(m => m.id === createKind) || CREATE_MODE_META[0];

  const formatPartStatusText = (p: PartProgressItem) => {
    if (p.status === "queued") return "排队中";
    if (p.status === "running") return p.chars > 0 ? `出码 ${(p.chars / 1000).toFixed(1)}k` : "生成中";
    if (p.status === "sandbox") return "沙盒校验";
    if (p.status === "retry") return `重试#${p.attempt}`;
    if (p.status === "done") return "已完成";
    return "失败";
  };

  if (!composerOpen) {
    return (
      <button
        type="button"
        className={`v2-composer-pill-closed ${leftDockOpen ? "with-left-dock" : ""}`}
        onClick={() => setComposerOpen(true)}
        onPointerDown={e => e.stopPropagation()}
        title="点击或右键空白画布呼出 AI 特效生成胶囊"
      >
        {running ? (
          <Loader2 size={12} color="var(--accent-lime)" className="v2-spin" />
        ) : (
          <Sparkles size={12} color="var(--accent-lime)" />
        )}
        <span>{running ? (stageText || "AI 正在后台生成...") : "AI 生成 · 右键空白画布呼出"}</span>
      </button>
    );
  }

  return (
    <div
      className={`v2-composer-float ${leftDockOpen ? "with-left-dock" : ""}`}
      style={{
        width: leftDockOpen
          ? `min(${dynamicWidth}px, calc(100% - 288px))`
          : `min(${dynamicWidth}px, calc(100% - 28px))`
      }}
      onPointerDown={e => e.stopPropagation()}
    >
      {/* @Card Autocomplete Popup */}
      {mentionSuggestions.length > 0 && (
        <div className="v2-mention-popup v2-scroll">
          {mentionSuggestions.map(c => {
            const phaseLabel =
              c.phase === "anticipation" ? "起势"
              : c.phase === "dissipation" ? "消散"
              : c.phase === "composite" ? "复合"
              : "过程";
            const themeShort = THEME_LABEL_MAP[c.themeCategory || ""] || "";
            return (
              <div key={c.id} className="v2-mention-item" onClick={() => applyMention(c.triggers?.[0] || c.id)}>
                <div>
                  <span style={{ fontWeight: 600, color: "var(--accent-lime)", marginRight: 8 }}>
                    @{c.triggers?.[0] || c.id}
                  </span>
                  <span style={{ fontSize: 11.5 }}>{c.name}</span>
                </div>
                <span className={`v2-gallery-phase-badge inline phase-${c.phase || "process"}`}>
                  {phaseLabel}{themeShort ? `·${themeShort}` : (c.subCategory ? `·${c.subCategory}` : "")}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Streaming Trace & Thinking Drawer */}
      {traceOpen && (
        <div className="v2-trace-drawer">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
            <div style={{ display: "flex", gap: 5 }}>
              {mode === "deep" && (
                <button
                  className={`v2-btn sm ${traceTab === "thinking" ? "active" : ""}`}
                  onClick={() => setTraceTab("thinking")}
                >
                  <Brain size={11} />
                  <span>流式思考 ({thinkingText.length}字)</span>
                </button>
              )}
              <button
                className={`v2-btn sm ${traceTab === "code" ? "active" : ""}`}
                onClick={() => setTraceTab("code")}
              >
                生成代码
              </button>
              <button
                className={`v2-btn sm ${traceTab === "logs" ? "active" : ""}`}
                onClick={() => setTraceTab("logs")}
              >
                阶段日志
              </button>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {modelLabel && <span className="mono" style={{ fontSize: 10, color: "var(--text-3)" }}>{modelLabel}</span>}
              <button className="v2-btn icon sm" style={{ width: 20, height: 20 }} onClick={() => setTraceOpen(false)}>
                <ChevronDown size={12} />
              </button>
            </div>
          </div>

          {traceTab === "thinking" && mode === "deep" && (
            <textarea
              ref={thinkingBoxRef}
              className="v2-textarea mono"
              style={{ width: "100%", height: 148, fontSize: 11, lineHeight: 1.55 }}
              value={thinkingText}
              readOnly={running}
              onChange={e => setThinkingText(e.target.value)}
              placeholder="深度思考内容将实时流式输出在这里；可随时点击「立即出代码」，或停止后编辑思路并点击「基于已思考继续」..."
            />
          )}
          {traceTab === "code" && (
            <pre
              className="mono v2-scroll"
              style={{ height: 148, background: "var(--bg-input)", padding: 8, borderRadius: 6, fontSize: 10.5, overflow: "auto" }}
            >
              {partialCode || "// 等待代码输出..."}
            </pre>
          )}
          {traceTab === "logs" && (
            <div
              className="mono v2-scroll"
              style={{ height: 148, background: "var(--bg-input)", padding: 8, borderRadius: 6, fontSize: 10.5, overflow: "auto" }}
            >
              {logs.map((ln, idx) => (
                <div key={idx} style={{ color: "var(--text-2)", marginBottom: 2 }}>
                  {ln}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main Frosted-Glass Capsule Prompt Bar */}
      <div className="v2-composer-body">
        {/* Row 1: 3-Mode Creation Switcher + Edit Target Chip + Thinking Mode Toggle + Collapse */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <div className="v2-create-seg" role="group" aria-label="生成对象类型">
              {CREATE_MODE_META.map(m => (
                <button
                  key={m.id}
                  type="button"
                  disabled={Boolean(editTarget)}
                  className={`v2-create-seg-btn ${createKind === m.id ? "active" : ""}`}
                  onClick={() => setCreateKind(m.id)}
                >
                  {m.icon}
                  <span>创建{m.label}</span>
                </button>
              ))}
            </div>

            {editTarget && (
              <span className="v2-edit-target-pill">
                <span>
                  正在修改：{editTarget.label}
                  {editTarget.parentContract ? "（已锁定父契约）" : ""}
                </span>
                <button type="button" onClick={() => setEditTarget(null)}>
                  ×
                </button>
              </span>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <div className="v2-create-seg" role="group" aria-label="推理模式">
              <button
                type="button"
                className={`v2-create-seg-btn ${mode === "fast" ? "active" : ""}`}
                onClick={() => setMode("fast")}
                title="快速直出：严格关闭模型思考，最高出图速度"
              >
                快速
              </button>
              <button
                type="button"
                className={`v2-create-seg-btn ${mode === "deep" ? "active" : ""}`}
                onClick={() => setMode("deep")}
                title="深度模式：开启流式思考记录，保留完整高画质指令后并发出码"
              >
                <Brain size={11} />
                <span>深度思考</span>
              </button>
            </div>

            {createKind === "body" && (
              <button
                className={`v2-btn icon sm ${customAudio ? "active" : ""}`}
                style={{ borderRadius: 999 }}
                onClick={() => setCustomAudio(a => !a)}
                title={customAudio ? "主核部件定制物理音效（已开启，辅助部件走物理配方）" : "定制音效（已关闭）"}
              >
                <Volume2 size={12} />
              </button>
            )}

            <button
              type="button"
              className="v2-btn icon sm"
              style={{ borderRadius: 999 }}
              onClick={() => setComposerOpen(false)}
              title="隐藏生成对话框（右键空白画布可随时弹出）"
            >
              <X size={12} />
            </button>
          </div>
        </div>

        {/* Row 1.5: Compact Frosted-Glass Creativity <-> Relevance Slider */}
        {!editTarget && (
          <div
            className={`v2-fidelity-bar tier-${fidelityMeta.tier} ${hasMentionInPrompt ? "has-mention" : ""}`}
            title={fidelityMeta.hint}
          >
            <button
              type="button"
              className="v2-fidelity-end"
              onClick={() => setReferenceFidelity(15)}
              title="切换至高创造性（15% · 自由原创）"
            >
              创造性
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={referenceFidelity}
              aria-label="创造性与参考相关性滑块"
              className="v2-fidelity-slider"
              style={{ ["--fid-pct" as any]: `${referenceFidelity}%` }}
              onChange={e => setReferenceFidelity(Number(e.target.value))}
            />
            <button
              type="button"
              className="v2-fidelity-end right"
              onClick={() => setReferenceFidelity(95)}
              title="切换至高相关性（95% · 严格复刻参考卡）"
            >
              相关性
            </button>
            <span className={`v2-fidelity-badge tier-${fidelityMeta.tier}`}>
              <span className="mono">{referenceFidelity}%</span>
              <span>{fidelityMeta.label}</span>
            </span>
          </div>
        )}

        {/* Row 2: Rich Multiline Highlighted @Mention Input + Capsule Submit */}
        <div style={{ display: "flex", alignItems: "flex-end", gap: 8 }}>
          <div className="v2-rich-input-wrap">
            <div ref={backdropRef} className="v2-rich-backdrop" aria-hidden="true">
              {renderHighlightedPrompt(prompt, knownTriggers)}
              {prompt.endsWith("\n") ? "\n " : ""}
            </div>
            <textarea
              ref={textareaRef}
              rows={1}
              className="v2-rich-textarea"
              placeholder={activeKindMeta.placeholder}
              value={prompt}
              onChange={e => handlePromptChange(e.target.value)}
              onScroll={e => {
                if (backdropRef.current) backdropRef.current.scrollTop = e.currentTarget.scrollTop;
              }}
              onKeyDown={e => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setComposerOpen(false);
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey && !running) {
                  e.preventDefault();
                  runGeneration();
                }
              }}
            />
          </div>

          {!running ? (
            <button
              className="v2-btn lime v2-composer-submit"
              onClick={() => runGeneration()}
              disabled={!prompt.trim()}
            >
              <Sparkles size={13} />
              <span>生成</span>
            </button>
          ) : (
            <button
              className="v2-btn danger v2-composer-submit"
              onClick={() => abortRef.current?.abort()}
            >
              <Square size={12} />
              <span>停止</span>
            </button>
          )}
        </div>

        {/* Concurrent Per-Part Progress Pills */}
        {orderedPartStatuses.length > 0 && (
          <div className="v2-part-pills">
            {orderedPartStatuses.map(p => (
              <div key={p.partId} className={`v2-part-pill ${p.status}`} title={p.reason || `${p.partName} (Z=${p.zOrder})`}>
                {p.status === "done" ? (
                  <CheckCircle2 size={11} />
                ) : p.status === "error" ? (
                  <AlertCircle size={11} />
                ) : (
                  <Loader2 size={11} className={p.status !== "queued" ? "v2-spin" : ""} />
                )}
                <span className="mono" style={{ opacity: 0.72 }}>Z{p.zOrder}</span>
                <span style={{ fontWeight: 600 }}>{p.partName}</span>
                {p.frameStart !== undefined && p.frameEnd !== undefined && (
                  <span className="mono" style={{ opacity: 0.65 }}>f{p.frameStart}-{p.frameEnd}</span>
                )}
                <span className="v2-part-pill-st">{formatPartStatusText(p)}</span>
              </div>
            ))}
          </div>
        )}

        {/* Row 3: Live Progress / Handoff / Trace Toggle */}
        {(stageText || thinkingText || resumeDraft) && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 11, color: "var(--text-3)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, overflow: "hidden" }}>
              {running && <Loader2 size={11} className="v2-spin" style={{ flexShrink: 0, color: "var(--accent-lime)" }} />}
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {stageText || "已就绪"}
              </span>
              {running && (
                <span className="mono" style={{ flexShrink: 0, fontSize: 10.5, color: "var(--text-2)" }}>
                  {elapsedSec}s{modelLabel ? ` · ${modelLabel}` : ""}
                </span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
              {running && mode === "deep" && jobId && !partialCode && (
                <button
                  className="v2-btn sm lime"
                  style={{ height: 22 }}
                  onClick={() => getHostBridge().handoffGenerateJob(jobId)}
                >
                  <FastForward size={11} />
                  <span>立即出代码</span>
                </button>
              )}
              {!running && mode === "deep" && (resumeDraft || thinkingText.trim()) && (
                <button
                  className="v2-btn sm"
                  style={{ height: 22, borderColor: "var(--accent-lime-border)", color: "var(--accent-lime)" }}
                  onClick={() => runGeneration({ resumeThinking: thinkingText || resumeDraft?.thinkingText })}
                >
                  <RotateCcw size={11} />
                  <span>基于已思考继续</span>
                </button>
              )}
              <button className="v2-btn sm" style={{ height: 22 }} onClick={() => setTraceOpen(o => !o)}>
                <span>{mode === "deep" ? "思考记录" : "详情"}</span>
                {traceOpen ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
