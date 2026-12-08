import React, { useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookmarkPlus,
  Brush,
  ChevronDown,
  ChevronRight,
  Layers,
  Palette,
  RotateCcw,
  Scissors,
  Sliders,
  Sparkles,
  Spline,
  Trash2,
  Undo2,
  Ungroup,
  Volume2,
  Zap
} from "lucide-react";
import { DEFAULT_TRANSFORM, normalizeTransform } from "@sdk/core/transform.js";
import { MATERIALS } from "@sdk/audio/clip-audio.js";
import { PHYSICAL_RECIPES, previewSingleRecipeWav } from "@sdk/audio/recipe-forge.js";
import { AUDIO_RECIPE_LABELS_ZH } from "@ui/config/studio-modules";
import { playStereoBuffer, unlockAudioContext } from "@ui/utils/audio-player";
import { getHostBridge } from "@ui/bridge/index";
import { findNodeOrChild, useStudioStore } from "@ui/store/studio-store";
import type { VfxNode } from "@ui/types/studio";

const LAYER_TYPES = new Set(["body", "ribbon", "curve", "custom_shape", "projectile", "beam", "emitter", "composite"]);

const Accordion: React.FC<{
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ title, subtitle, defaultOpen = false, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="v2-sec" style={{ padding: 0 }}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        style={{
          width: "100%",
          padding: "9px 10px",
          background: "transparent",
          border: "none",
          color: "var(--text-2)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          cursor: "pointer",
          fontSize: 11.5,
          fontWeight: 600
        }}
      >
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span>{title}</span>
        </span>
        {subtitle && <span style={{ fontSize: 10.5, fontWeight: 400, color: "var(--text-3)" }}>{subtitle}</span>}
      </button>
      {open && <div style={{ padding: "0 10px 10px", display: "flex", flexDirection: "column", gap: 8 }}>{children}</div>}
    </div>
  );
};

export const InspectorPanel: React.FC = () => {
  const tabs = useStudioStore(s => s.tabs);
  const activePath = useStudioStore(s => s.activePath);
  const selectedNodeIds = useStudioStore(s => s.selectedNodeIds);
  const activeCompositeChildId = useStudioStore(s => s.activeCompositeChildId);
  const setActiveCompositeChildId = useStudioStore(s => s.setActiveCompositeChildId);
  const registry = useStudioStore(s => s.registry);
  const updateNodeTransform = useStudioStore(s => s.updateNodeTransform);
  const mutateActiveFile = useStudioStore(s => s.mutateActiveFile);
  const reloadGeneratedManifest = useStudioStore(s => s.reloadGeneratedManifest);
  const removeSelectedNodes = useStudioStore(s => s.removeSelectedNodes);
  const splitCompositeNode = useStudioStore(s => s.splitCompositeNode);
  const setCurveModalNodeId = useStudioStore(s => s.setCurveModalNodeId);
  const setPaletteModalOpen = useStudioStore(s => s.setPaletteModalOpen);
  const setSketchModalOpts = useStudioStore(s => s.setSketchModalOpts);
  const showToast = useStudioStore(s => s.showToast);

  const activeTab = tabs.find(t => t.path === activePath) || null;
  const topNode = activeTab?.file.graph.nodes.find(n => n.id === selectedNodeIds[0]) || null;
  const activeChild: VfxNode | null =
    topNode?.type === "composite" && activeCompositeChildId
      ? (topNode.data?.children || []).find((c: VfxNode) => c.id === activeCompositeChildId) || null
      : null;

  const node = activeChild || topNode;

  if (!activeTab || !node) {
    return (
      <div className="v2-inspector" style={{ padding: 14, color: "var(--text-3)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6, color: "var(--text-2)", fontWeight: 600 }}>
          <Sliders size={13} />
          <span>属性</span>
        </div>
        <p style={{ fontSize: 11.5 }}>
          点击画布中的任意节点，即可调整外观、参数、层级顺序、拖拽舞台绿框缩放旋转，或悬停节点右侧 `+` 拖线组合。
        </p>
      </div>
    );
  }

  const isLayer = LAYER_TYPES.has(node.type);
  const tf = isLayer ? normalizeTransform(node.data?.transform, node.data) : null;
  const assetDef = node.data?.assetId ? registry?.get(node.type, node.data.assetId) : null;

  const setNodeData = (patch: Record<string, any>, rebake: "full" | "preview" | "none" = "full") => {
    mutateActiveFile(
      f => {
        const found = findNodeOrChild(f.graph.nodes, node.id);
        if (found) found.node.data = { ...(found.node.data || {}), ...patch };
      },
      { pushUndo: true, rebake }
    );
  };

  const setTraitParam = (key: string, val: number) => {
    mutateActiveFile(
      f => {
        const found = findNodeOrChild(f.graph.nodes, node.id);
        if (!found) return;
        found.node.data = {
          ...(found.node.data || {}),
          params: { ...(found.node.data?.params || {}), [key]: val }
        };
      },
      { pushUndo: true, rebake: "full" }
    );
  };

  const reorderCompositeChildZ = (compositeId: string, childId: string, delta: -1 | 1) => {
    mutateActiveFile(
      f => {
        const comp = f.graph.nodes.find(x => x.id === compositeId && x.type === "composite");
        if (!comp || !Array.isArray(comp.data?.children)) return;
        const list = [...(comp.data.children as VfxNode[])].sort(
          (a, b) => (Number(a.data?.zOrder ?? 30) - Number(b.data?.zOrder ?? 30))
        );
        const idx = list.findIndex(c => c.id === childId);
        const swapIdx = idx + delta;
        if (idx < 0 || swapIdx < 0 || swapIdx >= list.length) return;
        const tmp = list[idx];
        list[idx] = list[swapIdx];
        list[swapIdx] = tmp;
        // Reassign clean ascending zOrder steps (10, 20, 30, ...)
        list.forEach((ch, i) => {
          ch.data = { ...(ch.data || {}), zOrder: (i + 1) * 10 };
        });
        comp.data = { ...comp.data, children: list };
      },
      { pushUndo: true, rebake: "full" }
    );
  };

  const triggerAiEdit = (kind: "body" | "trait" | "element") => {
    window.dispatchEvent(
      new CustomEvent("vfx-open-composer", {
        detail: {
          createMode: kind,
          editNodeId: node.id,
          editAsset: node.data?.assetId ? { kind, id: node.data.assetId, role: node.data?.role || null } : null,
          role: node.data?.role || null,
          parentContract: activeChild && topNode?.data?.contract ? topNode.data.contract : null,
          label: node.data?.name || assetDef?.name || node.type
        }
      })
    );
  };

  const handleRevertAiAsset = async () => {
    if (!node.data?.assetId || !["body", "trait", "element"].includes(node.type)) return;
    try {
      const res = await getHostBridge().revertGeneratedAsset(node.type, node.data.assetId);
      if (!res?.ok) {
        showToast(res?.error || "没有可恢复的历史版本");
        return;
      }
      await reloadGeneratedManifest();
      showToast(`已撤销上次 AI 修改：${node.data?.name || node.data.assetId}`);
    } catch (err: any) {
      showToast(`撤销失败：${err.message}`);
    }
  };

  const triggerSaveAsCard = async () => {
    let sourceCode = "";
    if (node.type === "body" && node.data?.assetId && assetDef?.aiGenerated) {
      sourceCode = (await getHostBridge().fetchGeneratedSource?.("body", node.data.assetId).catch(() => "")) || "";
    }
    window.dispatchEvent(
      new CustomEvent("vfx-open-card-modal", {
        detail: {
          mode: "save",
          presetName: node.data?.name || assetDef?.name || "自定义参考卡",
          sourceCode
        }
      })
    );
  };

  const triggerSplitPart = () => {
    window.dispatchEvent(new CustomEvent("vfx-split-node", { detail: { nodeId: node.id } }));
  };

  const sortedCompChildren: VfxNode[] =
    node.type === "composite" && Array.isArray(node.data?.children)
      ? [...(node.data.children as VfxNode[])].sort((a, b) => Number(a.data?.zOrder ?? 30) - Number(b.data?.zOrder ?? 30))
      : [];

  return (
    <div className="v2-inspector v2-scroll">
      {/* Sub-part breadcrumb when editing inside a Composite Node */}
      {activeChild && topNode && (
        <div
          className="v2-sec"
          style={{
            padding: "7px 10px",
            background: "var(--accent-lime-soft)",
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between"
          }}
        >
          <span style={{ fontSize: 11, color: "var(--accent-lime)", fontWeight: 600 }}>
            复合内部部件 · {topNode.data?.name || "复合节点"}
          </span>
          <button className="v2-btn sm" style={{ height: 22 }} onClick={() => setActiveCompositeChildId(null)}>
            <ArrowLeft size={11} />
            <span>返回整体</span>
          </button>
        </div>
      )}

      {/* Primary Section */}
      <div className="v2-sec">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <input
            className="v2-input"
            style={{ flex: 1, fontWeight: 600 }}
            value={node.data?.name ?? assetDef?.name ?? node.type}
            onChange={e => setNodeData({ name: e.target.value }, "none")}
          />
          <button
            className="v2-btn sm"
            onClick={() =>
              mutateActiveFile(f => {
                const found = findNodeOrChild(f.graph.nodes, node.id);
                if (found) found.node.bypass = !found.node.bypass;
              })
            }
          >
            {node.bypass ? "已隐藏" : "显示中"}
          </button>
          {!activeChild && (
            <button className="v2-btn icon sm danger" title="删除此节点" onClick={removeSelectedNodes}>
              <Trash2 size={12} />
            </button>
          )}
        </div>

        {/* Composite Node Controls + Spatiotemporal Contract Summary + Z-Order Children */}
        {node.type === "composite" && (
          <>
            <div style={{ display: "flex", gap: 6 }}>
              <button className="v2-btn sm lime" style={{ flex: 1 }} onClick={triggerSaveAsCard}>
                <BookmarkPlus size={12} />
                <span>存为参考卡</span>
              </button>
              <button className="v2-btn sm" style={{ flex: 1 }} onClick={() => splitCompositeNode(node.id)}>
                <Ungroup size={12} />
                <span>拆分为独立节点</span>
              </button>
            </div>

            {node.data?.contract && (
              <div className="v2-contract-summary">
                <div style={{ fontWeight: 600, color: "var(--accent-lime)", fontSize: 10.5 }}>
                  时空有序契约 · {node.data.contract.totalFrames || 24}帧 / {node.data.contract.fps || 24}fps
                </div>
                <div className="mono" style={{ fontSize: 10, color: "var(--text-3)" }}>
                  节拍: 蓄f{node.data.contract.beats?.anticipationFrame ?? 2} → 爆f{node.data.contract.beats?.impactFrame ?? 8} → 散f{node.data.contract.beats?.dissipateFrame ?? 22}
                  {" · "}落点 [{(node.data.contract.anchors?.impactPoint || [64, 72]).join(",")}]
                </div>
              </div>
            )}

            <div className="v2-field">
              <label>内部子部件（按 Z 层级由底到顶 · 点击编辑）</label>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {sortedCompChildren.map((ch: VfxNode, idx: number) => {
                  const chDef = ch.data?.assetId ? registry?.get(ch.type, ch.data.assetId) : null;
                  const zVal = ch.data?.zOrder ?? 30;
                  const fSpan =
                    ch.data?.frameStart !== undefined && ch.data?.frameEnd !== undefined
                      ? `f${ch.data.frameStart}-${ch.data.frameEnd}`
                      : "";
                  return (
                    <div key={ch.id || idx} className="v2-child-z-row">
                      <button
                        type="button"
                        className="v2-child-z-main"
                        onClick={() => setActiveCompositeChildId(ch.id)}
                        title="点击单独编辑位置、帧窗或 AI 局部修改"
                      >
                        <Layers size={11} color="var(--accent-lime)" style={{ flexShrink: 0 }} />
                        <span className="mono v2-z-badge">Z{zVal}</span>
                        <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left" }}>
                          {ch.data?.name || chDef?.name || ch.type}
                        </span>
                        {fSpan && (
                          <span className="mono" style={{ fontSize: 9.5, color: "var(--text-3)" }}>
                            {fSpan}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        className="v2-btn icon sm"
                        style={{ width: 20, height: 22 }}
                        disabled={idx === 0}
                        title="下移到更底层（Z 减小）"
                        onClick={() => reorderCompositeChildZ(node.id, ch.id, -1)}
                      >
                        <ArrowDown size={10} />
                      </button>
                      <button
                        type="button"
                        className="v2-btn icon sm"
                        style={{ width: 20, height: 22 }}
                        disabled={idx === sortedCompChildren.length - 1}
                        title="上移到更顶层（Z 增大）"
                        onClick={() => reorderCompositeChildZ(node.id, ch.id, 1)}
                      >
                        <ArrowUp size={10} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* Body primary actions */}
        {node.type === "body" && (
          <>
            <div className="v2-field">
              <label>特效主体</label>
              <select
                className="v2-select"
                value={node.data?.assetId || "hit_burst"}
                onChange={e => setNodeData({ assetId: e.target.value })}
              >
                {(registry?.list("body") || []).map((b: any) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button className="v2-btn sm lime" style={{ flex: 1 }} onClick={() => triggerAiEdit("body")}>
                <Sparkles size={12} />
                <span>AI 修改</span>
              </button>
              {assetDef?.hasBackup && (
                <button className="v2-btn sm" onClick={handleRevertAiAsset} title="恢复上次 AI 修改前的源码版本">
                  <Undo2 size={12} />
                  <span>撤销修改</span>
                </button>
              )}
              <button className="v2-btn sm" onClick={triggerSaveAsCard} title="保存到参考卡画廊复用">
                <BookmarkPlus size={12} />
                <span>存参考卡</span>
              </button>
              <button className="v2-btn sm" onClick={() => setSketchModalOpts({ boundNodeId: node.id })} title="手绘多曲线草图或 AI 沿曲线生成">
                <Brush size={12} />
                <span>画板</span>
              </button>
              {assetDef?.aiGenerated && !activeChild && (
                <button className="v2-btn sm" onClick={triggerSplitPart} title="拆分为独立可控子部件">
                  <Scissors size={12} />
                  <span>拆件</span>
                </button>
              )}
            </div>

            {/* Child temporal/depth controls inside composite */}
            {activeChild && (
              <div className="v2-grid-2" style={{ marginTop: 2 }}>
                <div className="v2-field">
                  <label>渲染层级 Z</label>
                  <input
                    type="number"
                    className="v2-input mono"
                    value={node.data?.zOrder ?? 30}
                    onChange={e => setNodeData({ zOrder: Number(e.target.value) || 30 })}
                  />
                </div>
                <div className="v2-field">
                  <label>帧窗同步</label>
                  <button
                    type="button"
                    className={`v2-btn sm ${node.data?.fitToWindow ? "active" : ""}`}
                    onClick={() => setNodeData({ fitToWindow: !node.data?.fitToWindow })}
                  >
                    {node.data?.fitToWindow ? "按契约帧窗锁定" : "跟随脚本时长"}
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* Ribbon / Curve primary action */}
        {(node.type === "ribbon" || node.type === "curve") && (
          <div style={{ display: "flex", gap: 6 }}>
            <button className="v2-btn sm lime" style={{ flex: 1 }} onClick={() => setCurveModalNodeId(node.id)}>
              <Spline size={12} />
              <span>编辑斩击曲线</span>
            </button>
            <button className="v2-btn sm" onClick={triggerSaveAsCard}>
              <BookmarkPlus size={12} />
              <span>存卡</span>
            </button>
          </div>
        )}

        {/* Emitter primary selector */}
        {node.type === "emitter" && (
          <div className="v2-grid-2">
            <div className="v2-field">
              <label>循环样式</label>
              <select className="v2-select" value={node.data?.pattern || "shield"} onChange={e => setNodeData({ pattern: e.target.value })}>
                <option value="shield">护盾</option>
                <option value="orbit">环绕</option>
                <option value="rise">上升</option>
                <option value="frost">霜晶</option>
                <option value="heal">治愈</option>
              </select>
            </div>
            <div className="v2-field">
              <label>范围半径</label>
              <input
                type="number"
                className="v2-input mono"
                value={node.data?.radius ?? 26}
                onChange={e => setNodeData({ radius: Number(e.target.value) || 26 })}
              />
            </div>
          </div>
        )}

        {/* Palette / Texture / Element picker + AI Edit + Revert */}
        {(node.type === "palette" || node.type === "texture" || node.type === "element") && (
          <>
            <div className="v2-field">
              <label>{node.type === "palette" ? "7 阶色板预设" : node.type === "element" ? "元素预设" : "笔触纹理"}</label>
              <select className="v2-select" value={node.data?.assetId || ""} onChange={e => setNodeData({ assetId: e.target.value })}>
                {(registry?.list(node.type) || []).map((a: any) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            {node.type === "palette" && assetDef?.colors && (
              <div style={{ display: "flex", height: 12, borderRadius: 4, overflow: "hidden", border: "1px solid var(--border-subtle)" }}>
                {assetDef.colors.map((hex: string, i: number) => (
                  <span key={i} style={{ flex: 1, background: hex }} title={hex} />
                ))}
              </div>
            )}
            {node.type === "element" && (
              <div className="v2-element-meta">
                <div style={{ fontSize: 11, color: "var(--text-2)" }}>
                  无色白模微粒物理（颜色由连入的 7 阶色板决定）
                </div>
                <div style={{ fontSize: 10.5, color: "var(--text-3)", display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <span>声学套件: {assetDef?.audioKit || node.data?.assetId}</span>
                  {assetDef?.motion && (
                    <span>
                      上升 {assetDef.motion.rise ?? 0} · 抖动 {assetDef.motion.jitter ?? 0} · 破碎 {assetDef.motion.breakup ?? 0}
                    </span>
                  )}
                </div>
              </div>
            )}
            {node.type === "palette" && (
              <button className="v2-btn sm" style={{ width: "100%" }} onClick={() => setPaletteModalOpen(true)}>
                <Palette size={12} />
                <span>自定义 7 阶色板</span>
              </button>
            )}
            {node.type === "element" && (
              <div style={{ display: "flex", gap: 6 }}>
                <button className="v2-btn sm lime" style={{ flex: 1 }} onClick={() => triggerAiEdit("element")}>
                  <Zap size={12} />
                  <span>AI 修改 / 定制此元素</span>
                </button>
                {assetDef?.hasBackup && (
                  <button className="v2-btn sm" onClick={handleRevertAiAsset} title="撤销上次 AI 修改">
                    <Undo2 size={12} />
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {/* Trait Preset Selector + Parameter Sliders + AI Edit + Revert */}
        {node.type === "trait" && (
          <>
            <div className="v2-field">
              <label>预设特性选择</label>
              <select
                className="v2-select"
                value={node.data?.assetId || ""}
                onChange={e => {
                  const nextDef = registry?.get("trait", e.target.value);
                  const nextParams: Record<string, any> = {};
                  if (nextDef?.params) {
                    for (const [k, sp] of Object.entries<any>(nextDef.params)) nextParams[k] = sp.value;
                  }
                  setNodeData({ assetId: e.target.value, name: nextDef?.name || e.target.value, params: nextParams });
                }}
              >
                {(registry?.list("trait") || []).map((t: any) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            {assetDef?.params && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {Object.entries<any>(assetDef.params).map(([k, spec]) => {
                  const val = node.data?.params?.[k] ?? spec.value;
                  return (
                    <div className="v2-field" key={k}>
                      <label>
                        <span>{spec.label || k}</span>
                        <span className="mono">{val}</span>
                      </label>
                      <input
                        type="range"
                        min={spec.min}
                        max={spec.max}
                        step={spec.step}
                        value={val}
                        onChange={e => setTraitParam(k, Number(e.target.value))}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            <div style={{ display: "flex", gap: 6 }}>
              <button className="v2-btn sm lime" style={{ flex: 1 }} onClick={() => triggerAiEdit("trait")}>
                <Sparkles size={12} />
                <span>AI 修改此特性</span>
              </button>
              {assetDef?.hasBackup && (
                <button className="v2-btn sm" onClick={handleRevertAiAsset} title="撤销上次 AI 修改">
                  <Undo2 size={12} />
                </button>
              )}
              {assetDef?.params && (
                <button
                  className="v2-btn sm"
                  onClick={() => {
                    const defaults: Record<string, any> = {};
                    for (const [k, sp] of Object.entries<any>(assetDef.params)) defaults[k] = sp.value;
                    setNodeData({ params: defaults });
                  }}
                >
                  <RotateCcw size={11} />
                  <span>重置</span>
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {/* Collapsible Accordion 1: Transform */}
      {isLayer && tf && (
        <Accordion title="位置、缩放与旋转" subtitle="可直接拖舞台绿框">
          <div className="v2-grid-2">
            <div className="v2-field">
              <label>横向位置 X</label>
              <input
                type="number"
                className="v2-input mono"
                value={tf.x}
                onChange={e => updateNodeTransform(node.id, { x: Number(e.target.value) || 0 }, true)}
              />
            </div>
            <div className="v2-field">
              <label>纵向位置 Y</label>
              <input
                type="number"
                className="v2-input mono"
                value={tf.y}
                onChange={e => updateNodeTransform(node.id, { y: Number(e.target.value) || 0 }, true)}
              />
            </div>
            <div className="v2-field">
              <label>宽度缩放</label>
              <input
                type="number"
                step="0.05"
                className="v2-input mono"
                value={tf.scaleX}
                onChange={e => updateNodeTransform(node.id, { scaleX: Number(e.target.value) || 1 }, true)}
              />
            </div>
            <div className="v2-field">
              <label>高度缩放（压扁）</label>
              <input
                type="number"
                step="0.05"
                className="v2-input mono"
                value={tf.scaleY}
                onChange={e => updateNodeTransform(node.id, { scaleY: Number(e.target.value) || 1 }, true)}
              />
            </div>
            <div className="v2-field">
              <label>旋转角度</label>
              <input
                type="number"
                step="1"
                className="v2-input mono"
                value={tf.rotationDeg}
                onChange={e => updateNodeTransform(node.id, { rotationDeg: Number(e.target.value) || 0 }, true)}
              />
            </div>
            <div className="v2-field">
              <label>镜像翻转</label>
              <div style={{ display: "flex", gap: 4 }}>
                <button
                  className={`v2-btn sm ${tf.flipX ? "active" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() => updateNodeTransform(node.id, { flipX: !tf.flipX }, true)}
                >
                  水平
                </button>
                <button
                  className={`v2-btn sm ${tf.flipY ? "active" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() => updateNodeTransform(node.id, { flipY: !tf.flipY }, true)}
                >
                  垂直
                </button>
              </div>
            </div>
          </div>
          <button
            className="v2-btn sm"
            style={{ alignSelf: "flex-start" }}
            onClick={() => updateNodeTransform(node.id, { ...DEFAULT_TRANSFORM }, true)}
          >
            <RotateCcw size={11} />
            <span>恢复默认大小与角度</span>
          </button>
        </Accordion>
      )}

      {/* Collapsible Accordion 2: Physical Sound Style */}
      {isLayer && node.type !== "composite" && (
        <Accordion
          title="音效风格"
          subtitle={
            node.data?.audioRecipe?.recipeId
              ? AUDIO_RECIPE_LABELS_ZH[node.data.audioRecipe.recipeId] || "自定义"
              : "跟随默认"
          }
        >
          <div className="v2-field">
            <label>选择物理音效预设</label>
            <select
              className="v2-select"
              value={node.data?.audioRecipe?.recipeId || ""}
              onChange={e => {
                const rid = e.target.value;
                const rec = rid ? (PHYSICAL_RECIPES as Record<string, any>)[rid] : null;
                setNodeData({
                  audioRecipe: rec ? { ...rec, recipeId: rid } : null
                });
                if (rid) {
                  unlockAudioContext();
                  const audition = previewSingleRecipeWav(rid, 0.95);
                  playStereoBuffer(audition.L, audition.R, false);
                }
                showToast(rid ? `已切换并试听：${AUDIO_RECIPE_LABELS_ZH[rid] || rid}` : "已恢复默认音效");
              }}
            >
              <option value="">跟随特效默认音效</option>
              {Object.keys(PHYSICAL_RECIPES).map(id => (
                <option key={id} value={id}>
                  {AUDIO_RECIPE_LABELS_ZH[id] || id}
                </option>
              ))}
            </select>
          </div>
          <div className="v2-field">
            <label>或按材质微调</label>
            <select
              className="v2-select"
              value={node.data?.audioRecipe?.material || ""}
              onChange={e => {
                const mat = e.target.value;
                setNodeData({
                  audioRecipe: mat ? { ...(node.data?.audioRecipe || {}), material: mat } : null
                });
              }}
            >
              <option value="">默认材质</option>
              {Object.entries<any>(MATERIALS).map(([id, m]) => (
                <option key={id} value={id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              className="v2-btn sm lime"
              style={{ flex: 1 }}
              onClick={() => {
                unlockAudioContext();
                const rid = node.data?.audioRecipe?.recipeId || node.data?.audioRecipe?.material || "steel_slash";
                const audition = previewSingleRecipeWav(rid, 1.0);
                playStereoBuffer(audition.L, audition.R, false);
              }}
            >
              <Volume2 size={12} />
              <span>试听当前风格</span>
            </button>
            <button
              className="v2-btn sm"
              style={{ flex: 1 }}
              onClick={async () => {
                try {
                  const res = await getHostBridge().fitAudioSample?.({
                    materialHint: node.data?.audioRecipe?.material || "impact",
                    recipeIdHint: node.data?.audioRecipe?.recipeId || ""
                  });
                  if (res?.ok && res.recipe) {
                    setNodeData({ audioRecipe: res.recipe });
                    unlockAudioContext();
                    const audition = previewSingleRecipeWav(res.recipe, 1.0);
                    playStereoBuffer(audition.L, audition.R, false);
                    showToast("已自动匹配并试听物理音效");
                  }
                } catch (err: any) {
                  showToast(`匹配失败: ${err.message}`);
                }
              }}
            >
              <span>一键优化</span>
            </button>
          </div>
        </Accordion>
      )}
    </div>
  );
};
