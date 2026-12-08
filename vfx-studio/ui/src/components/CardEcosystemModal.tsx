import React, { useEffect, useState } from "react";
import { Check, Copy, Download, FileInput, Plus, Save, Sparkles, Trash2, X } from "lucide-react";
import { COMMUNITY_PIXELFX_PRESETS, VFX_LIFECYCLE_PHASES, type VfxLifecyclePhase } from "@ui/config/studio-modules";
import { getHostBridge } from "@ui/bridge/index";
import { useStudioStore } from "@ui/store/studio-store";

type CardModalMode = "community" | "save" | "import" | "detail";

export const CardEcosystemModal: React.FC = () => {
  const tabs = useStudioStore(s => s.tabs);
  const activePath = useStudioStore(s => s.activePath);
  const selectedNodeIds = useStudioStore(s => s.selectedNodeIds);
  const cards = useStudioStore(s => s.cards);
  const refreshCards = useStudioStore(s => s.refreshCards);
  const showToast = useStudioStore(s => s.showToast);

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<CardModalMode>("community");
  const [busy, setBusy] = useState(false);

  // Save state
  const [cardName, setCardName] = useState("新风格卡");
  const [cardPhase, setCardPhase] = useState<VfxLifecyclePhase>("process");
  const [triggersStr, setTriggersStr] = useState("");
  const [notesOpen, setNotesOpen] = useState(false);
  const [designCot, setDesignCot] = useState("");
  const [sourceCode, setSourceCode] = useState("");

  // Smart paste import state
  const [pasteText, setPasteText] = useState("");

  // Detail state
  const [detailCard, setDetailCard] = useState<any | null>(null);

  useEffect(() => {
    const onOpen = async (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      const m: CardModalMode = d.mode === "pixelfx" ? "community" : (d.mode || "community");
      setMode(m);
      setOpen(true);

      if (m === "save") {
        const active = tabs.find(t => t.path === activePath);
        const selNodes = active?.file.graph.nodes.filter(n => selectedNodeIds.includes(n.id)) || [];
        const baseName = d.presetName || selNodes[0]?.data?.name || active?.file.name || "自定义风格";
        setCardName(baseName);
        setCardPhase(selNodes.some(n => n.type === "composite") ? "composite" : "process");
        setTriggersStr(baseName.replace(/\s+/g, "").slice(0, 10));
        setDesignCot(d.designCot || "");
        setSourceCode(d.sourceCode || "");
        setNotesOpen(false);
      } else if (m === "detail" && d.cardId) {
        try {
          const full = await getHostBridge().getCard?.(d.cardId);
          setDetailCard(full || null);
        } catch (err: any) {
          showToast(`读取风格卡失败: ${err.message}`);
        }
      }
    };
    window.addEventListener("vfx-open-card-modal", onOpen);
    return () => window.removeEventListener("vfx-open-card-modal", onOpen);
  }, [tabs, activePath, selectedNodeIds]);

  if (!open) return null;

  const isPresetInstalled = (trigger: string) =>
    (cards || []).some(c => (c.triggers || []).includes(trigger));

  const handleEnablePreset = async (preset: (typeof COMMUNITY_PIXELFX_PRESETS)[number]) => {
    setBusy(true);
    try {
      await getHostBridge().importPixelfxSample?.({
        name: preset.name,
        triggers: [preset.trigger],
        phase: preset.phase,
        paletteId: preset.paletteId,
        markdown: preset.markdown,
        code: preset.code
      });
      await refreshCards();
      showToast(`已启用「${preset.name}」，现在可在底部输入 @${preset.trigger} 引用`);
    } catch (err: any) {
      showToast(`启用失败: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCard = async () => {
    setBusy(true);
    try {
      const active = tabs.find(t => t.path === activePath);
      const selNodes = active?.file.graph.nodes.filter(n => selectedNodeIds.includes(n.id)) || [];
      const fallbackNodes =
        active?.file.graph.nodes.filter(n => ["body", "ribbon", "curve", "projectile", "beam", "emitter", "composite"].includes(n.type)) || [];
      const captureNodes = selNodes.length ? selNodes : fallbackNodes;
      const triggers = triggersStr
        .split(/[,，\s]+/)
        .map(s => s.replace(/^@/, "").trim())
        .filter(Boolean);

      // Automatically resolve AI body source code if user didn't pass sourceCode explicitly
      let resolvedSource = sourceCode;
      if (!resolvedSource) {
        const firstBody = captureNodes.find(n => n.type === "body" && n.data?.assetId)
          || captureNodes.find(n => n.type === "composite")?.data?.children?.find((c: any) => c.type === "body" && c.data?.assetId);
        if (firstBody?.data?.assetId && getHostBridge().fetchGeneratedSource) {
          resolvedSource = (await getHostBridge().fetchGeneratedSource!("body", firstBody.data.assetId).catch(() => "")) || "";
        }
      }

      await getHostBridge().saveCard?.({
        name: cardName.trim() || "自定义风格",
        phase: cardPhase,
        triggers,
        summary: `保存自「${active?.file.name || "当前工程"}」的复用风格`,
        designCot: designCot.trim() || `# ${cardName.trim() || "自定义风格"}\n`,
        selectionNodes: captureNodes,
        ...(resolvedSource ? { sourceFiles: { "reference.js": resolvedSource } } : {}),
        sourceType: "user"
      });
      await refreshCards();
      showToast(`已保存为 @${triggers[0] || cardName} 风格卡`);
      setOpen(false);
    } catch (err: any) {
      showToast(`保存失败: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSmartImport = async () => {
    if (!pasteText.trim()) {
      showToast("请粘贴分享包、笔记或开源特效代码");
      return;
    }
    setBusy(true);
    try {
      const res = await getHostBridge().importCardFromPackage?.(pasteText.trim());
      await refreshCards();
      const trig = res?.card?.triggers?.[0] || res?.card?.name || "新风格";
      const hint =
        res?.detectedKind === "pixelfx"
          ? `已自动识别外部特效代码并安全适配为 @${trig}`
          : `已导入风格卡 @${trig}`;
      showToast(hint);
      setPasteText("");
      setOpen(false);
    } catch (err: any) {
      showToast(`导入失败: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleExportDetail = async () => {
    if (!detailCard) return;
    try {
      const bundle = await getHostBridge().exportCardBundle?.(detailCard.id);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${detailCard.id}.vfxcard.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`已导出 ${detailCard.id}.vfxcard.json`);
    } catch (err: any) {
      showToast(`导出失败: ${err.message}`);
    }
  };

  const handleDeleteDetail = async () => {
    if (!detailCard) return;
    try {
      await getHostBridge().deleteCard?.(detailCard.id);
      await refreshCards();
      showToast(`已删除 ${detailCard.name}`);
      setOpen(false);
    } catch (err: any) {
      showToast(err.message);
    }
  };

  return (
    <div className="v2-modal-backdrop" onClick={() => setOpen(false)}>
      <div className="v2-modal" style={{ maxWidth: 560 }} onClick={e => e.stopPropagation()}>
        <div className="v2-modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Sparkles size={15} color="var(--accent-lime)" />
            <span style={{ fontWeight: 600 }}>
              {mode === "detail" ? `风格卡 · ${detailCard?.name || ""}` : "添加参考风格"}
            </span>
          </div>
          <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
            {mode !== "detail" && (
              <>
                <button
                  className={`v2-btn sm ${mode === "community" ? "active" : ""}`}
                  onClick={() => setMode("community")}
                >
                  社区精选
                </button>
                <button
                  className={`v2-btn sm ${mode === "save" ? "active" : ""}`}
                  onClick={() => setMode("save")}
                >
                  存当前特效
                </button>
                <button
                  className={`v2-btn sm ${mode === "import" ? "active" : ""}`}
                  onClick={() => setMode("import")}
                >
                  粘贴导入
                </button>
              </>
            )}
            <button className="v2-btn icon sm" onClick={() => setOpen(false)}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="v2-modal-body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {mode === "community" && (
            <>
              <div style={{ fontSize: 12, color: "var(--text-3)" }}>
                已内置精选开源像素特效范式（无需手动复制代码），一键启用后即可在底部输入框用 @关键词 引用。
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {COMMUNITY_PIXELFX_PRESETS.map(p => {
                  const installed = isPresetInstalled(p.trigger);
                  return (
                    <div
                      key={p.id}
                      style={{
                        padding: 12,
                        borderRadius: 8,
                        background: "var(--bg-surface-2)",
                        border: "1px solid var(--border-subtle)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 12
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                          <span style={{ fontWeight: 600, fontSize: 13 }}>{p.name}</span>
                          <span className="mono" style={{ fontSize: 11, color: "var(--accent-lime)" }}>
                            @{p.trigger}
                          </span>
                        </div>
                        <div style={{ fontSize: 11.5, color: "var(--text-3)" }}>{p.summary}</div>
                      </div>
                      <button
                        className={`v2-btn sm ${installed ? "" : "lime"}`}
                        disabled={busy || installed}
                        onClick={() => handleEnablePreset(p)}
                      >
                        {installed ? <Check size={12} /> : <Plus size={12} />}
                        <span>{installed ? "已启用" : "一键启用"}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {mode === "save" && (
            <>
              <div style={{ fontSize: 12, color: "var(--text-3)" }}>
                将当前画布选中的特效沉淀为可复用风格卡，之后在任何工程里 `@` 一下即可复用它的造型和节奏。
              </div>
              <div className="v2-grid-2">
                <div className="v2-field">
                  <label>风格名称</label>
                  <input className="v2-input" value={cardName} onChange={e => setCardName(e.target.value)} />
                </div>
                <div className="v2-field">
                  <label>生命周期分类</label>
                  <select
                    className="v2-select"
                    value={cardPhase}
                    onChange={e => setCardPhase(e.target.value as VfxLifecyclePhase)}
                  >
                    {VFX_LIFECYCLE_PHASES.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="v2-field">
                <label>@调用词</label>
                <input
                  className="v2-input mono"
                  value={triggersStr}
                  onChange={e => setTriggersStr(e.target.value)}
                  placeholder="如：烈焰斩"
                />
              </div>
              <button
                className="v2-btn sm"
                style={{ alignSelf: "flex-start" }}
                onClick={() => setNotesOpen(v => !v)}
              >
                {notesOpen ? "收起风格备注" : "+ 添加风格备注（选填）"}
              </button>
              {notesOpen && (
                <textarea
                  className="v2-textarea"
                  style={{ height: 96 }}
                  value={designCot}
                  onChange={e => setDesignCot(e.target.value)}
                  placeholder="可选：补充几句你希望 AI 记住的造型或节奏要点..."
                />
              )}
            </>
          )}

          {mode === "import" && (
            <>
              <div style={{ fontSize: 12, color: "var(--text-3)", display: "flex", alignItems: "center", gap: 6 }}>
                <FileInput size={14} color="var(--accent-lime)" />
                <span>直接粘贴 `.vfxcard` 分享包、AI 对话笔记，或任意开源特效代码（系统自动识别并转换）</span>
              </div>
              <textarea
                className="v2-textarea mono"
                style={{ height: 200 }}
                value={pasteText}
                onChange={e => setPasteText(e.target.value)}
                placeholder={'直接粘贴即可，例如：\n# 暗影撕裂爪 @暗爪\n- 起手半弧爪痕，高光拉亮...\n或粘贴一段别人分享的开源特效代码 / .vfxcard.json'}
              />
            </>
          )}

          {mode === "detail" && detailCard && (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                <span className="mono" style={{ color: "var(--accent-lime)" }}>
                  调用词：{(detailCard.triggers || []).map((t: string) => `@${t}`).join("  ")}
                </span>
                <span style={{ color: "var(--text-3)" }}>
                  {detailCard.builtin ? "内置风格" : "我的风格"}
                </span>
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text-2)" }}>{detailCard.summary}</div>
              {detailCard.designCot && (
                <pre
                  className="mono v2-scroll"
                  style={{
                    background: "var(--bg-input)",
                    padding: 10,
                    borderRadius: 6,
                    maxHeight: 180,
                    overflow: "auto",
                    fontSize: 11,
                    whiteSpace: "pre-wrap"
                  }}
                >
                  {detailCard.designCot}
                </pre>
              )}
            </>
          )}
        </div>

        <div className="v2-modal-foot">
          {mode === "detail" && detailCard && (
            <>
              {!detailCard.builtin && (
                <button className="v2-btn danger" onClick={handleDeleteDetail}>
                  <Trash2 size={13} />
                  <span>删除</span>
                </button>
              )}
              <button
                className="v2-btn"
                onClick={async () => {
                  const bundle = await getHostBridge().exportCardBundle?.(detailCard.id);
                  await navigator.clipboard?.writeText(JSON.stringify(bundle, null, 2)).catch(() => {});
                  showToast("已复制分享代码到剪贴板");
                }}
              >
                <Copy size={13} />
                <span>复制分享</span>
              </button>
              <button className="v2-btn lime" onClick={handleExportDetail}>
                <Download size={13} />
                <span>导出文件</span>
              </button>
            </>
          )}
          {mode === "save" && (
            <button className="v2-btn lime" onClick={handleSaveCard} disabled={busy}>
              <Save size={13} />
              <span>{busy ? "保存中..." : "保存风格卡"}</span>
            </button>
          )}
          {mode === "import" && (
            <button className="v2-btn lime" onClick={handleSmartImport} disabled={busy || !pasteText.trim()}>
              <FileInput size={13} />
              <span>{busy ? "识别导入中..." : "智能识别并导入"}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
