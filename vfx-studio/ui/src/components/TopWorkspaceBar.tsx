import React, { useState } from "react";
import {
  Box,
  ChevronDown,
  Cpu,
  Download,
  Layers,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  Redo2,
  Save,
  Undo2,
  Upload
} from "lucide-react";
import { getHostBridge } from "@ui/bridge/index";
import { useStudioStore } from "@ui/store/studio-store";
import { migrateFromVfxGraph, VFX_FILE_FORMAT } from "@sdk/core/vfx-file.js";

export const TopWorkspaceBar: React.FC = () => {
  const workspaceMode = useStudioStore(s => s.workspaceMode);
  const setWorkspaceMode = useStudioStore(s => s.setWorkspaceMode);
  const setActiveSection = useStudioStore(s => s.setActiveSection);
  const leftDockOpen = useStudioStore(s => s.leftDockOpen);
  const rightDockOpen = useStudioStore(s => s.rightDockOpen);
  const toggleLeftDock = useStudioStore(s => s.toggleLeftDock);
  const toggleRightDock = useStudioStore(s => s.toggleRightDock);
  const tabs = useStudioStore(s => s.tabs);
  const activePath = useStudioStore(s => s.activePath);
  const switchTab = useStudioStore(s => s.switchTab);
  const closeTab = useStudioStore(s => s.closeTab);
  const saveActiveNow = useStudioStore(s => s.saveActiveNow);
  const undo = useStudioStore(s => s.undo);
  const redo = useStudioStore(s => s.redo);
  const whitebox = useStudioStore(s => s.whitebox);
  const toggleWhitebox = useStudioStore(s => s.toggleWhitebox);
  const autoLayoutNodes = useStudioStore(s => s.autoLayoutNodes);
  const aiConfig = useStudioStore(s => s.aiConfig);
  const refreshTree = useStudioStore(s => s.refreshTree);
  const openFile = useStudioStore(s => s.openFile);
  const showToast = useStudioStore(s => s.showToast);

  const [moreOpen, setMoreOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const activeTab = tabs.find(t => t.path === activePath) || null;
  const canUndo = Boolean(activeTab?.undoStack.length);
  const canRedo = Boolean(activeTab?.redoStack.length);

  const aiReady = Boolean(
    aiConfig?.provider === "openai"
      ? aiConfig?.hasApiKey || aiConfig?.apiKey
      : aiConfig?.provider === "anthropic"
        ? aiConfig?.hasAnthropicApiKey || aiConfig?.anthropicApiKey
        : aiConfig?.detectedClis?.length || aiConfig?.claudeDirect
  );

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMoreOpen(false);
    try {
      const raw = JSON.parse(await file.text());
      const vfxObj = raw.format === VFX_FILE_FORMAT ? raw : migrateFromVfxGraph(raw);
      const safe = (vfxObj.name || "导入特效").replace(/[\\/:*?"<>|]/g, "_");
      const rel = `${safe}.vfx.json`;
      await getHostBridge().writeFile(rel, vfxObj);
      await refreshTree();
      await openFile(rel);
      showToast(`已导入 ${rel}`);
    } catch (err: any) {
      showToast(`导入失败：${err.message}`);
    }
    e.target.value = "";
  };

  const triggerExport = (format: "png" | "wav" | "mp4" | "mc3d") => {
    setExportOpen(false);
    window.dispatchEvent(new CustomEvent("vfx-trigger-export", { detail: { format } }));
  };

  return (
    <header className="v2-topbar">
      {/* Zone 1: Dock Toggle + Dimension Mode Switch */}
      <div className="v2-tb-left">
        <button
          className={`v2-btn icon ${leftDockOpen ? "active" : ""}`}
          title="展开/收起左侧工程与节点库"
          onClick={toggleLeftDock}
        >
          <PanelLeft size={14} />
        </button>

        <div className="v2-mode-seg" role="group" aria-label="创作维度切换">
          <button
            type="button"
            className={`v2-mode-btn ${workspaceMode === "2d" ? "active" : ""}`}
            onClick={() => setWorkspaceMode("2d")}
          >
            <Layers size={12} />
            <span>2D 像素</span>
          </button>
          <button
            type="button"
            className={`v2-mode-btn ${workspaceMode === "3d" ? "active" : ""}`}
            onClick={() => setWorkspaceMode("3d")}
          >
            <Box size={12} />
            <span>3D MC</span>
          </button>
        </div>
      </div>

      {/* Zone 2: Clean File Tabs */}
      <div className="v2-tabs">
        {tabs.map(t => {
          const active = t.path === activePath;
          return (
            <div
              key={t.path}
              className={`v2-tab ${active ? "active" : ""}`}
              onClick={() => switchTab(t.path)}
              title={t.path}
            >
              <span className="v2-tab-name">{t.file.name || t.path}</span>
              {t.dirty && <span className="v2-tab-dirty" title="未保存更改" />}
              <button
                type="button"
                className="v2-tab-close"
                onClick={e => {
                  e.stopPropagation();
                  closeTab(t.path);
                }}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>

      {/* Zone 3: Status + More + AI Status Chip + Export + Right Dock */}
      <div className="v2-tb-actions">
        {activeTab && (
          <span style={{ fontSize: 11, color: "var(--text-3)", marginRight: 4 }}>
            {activeTab.saveState === "saving" ? "保存中..." : activeTab.dirty ? "未保存" : "已保存"}
          </span>
        )}

        <div style={{ position: "relative" }}>
          <button
            className={`v2-btn icon ${moreOpen ? "active" : ""}`}
            title="更多画布操作"
            onClick={() => {
              setExportOpen(false);
              setMoreOpen(o => !o);
            }}
          >
            <MoreHorizontal size={15} />
          </button>
          {moreOpen && (
            <div className="v2-pop-menu" style={{ right: 0, width: 170 }}>
              <button className="v2-pop-item" disabled={!canUndo} onClick={() => { undo(); setMoreOpen(false); }}>
                <Undo2 size={13} />
                <span>撤销</span>
              </button>
              <button className="v2-pop-item" disabled={!canRedo} onClick={() => { redo(); setMoreOpen(false); }}>
                <Redo2 size={13} />
                <span>重做</span>
              </button>
              <button className="v2-pop-item" disabled={!activeTab} onClick={() => { saveActiveNow(); setMoreOpen(false); }}>
                <Save size={13} />
                <span>立即保存</span>
              </button>
              <div className="v2-pop-sep" />
              <button className="v2-pop-item" disabled={!activeTab} onClick={() => { autoLayoutNodes(); setMoreOpen(false); }}>
                <span>自动整理节点</span>
              </button>
              <button className="v2-pop-item" onClick={() => { toggleWhitebox(); setMoreOpen(false); }}>
                <span>{whitebox ? "关闭白模审视" : "开启白模审视"}</span>
              </button>
              <label className="v2-pop-item" style={{ cursor: "pointer" }}>
                <Upload size={13} />
                <span>导入 .vfx.json</span>
                <input type="file" accept=".json" hidden onChange={handleImportJson} />
              </label>
            </div>
          )}
        </div>

        <button
          className="v2-btn"
          title="前往设置页配置 AI 通道、主题与导出目录"
          onClick={() => setActiveSection("settings")}
        >
          <span className={`v2-dot ${aiReady ? "ok" : ""}`} />
          <Cpu size={13} />
          <span>{aiReady ? "AI 就绪" : "配置 AI"}</span>
        </button>

        <div style={{ position: "relative" }}>
          <button
            className="v2-btn lime"
            disabled={!activeTab}
            onClick={() => {
              setMoreOpen(false);
              setExportOpen(o => !o);
            }}
          >
            <Download size={13} />
            <span>导出</span>
            <ChevronDown size={12} />
          </button>
          {exportOpen && (
            <div className="v2-pop-menu" style={{ right: 0, width: 256 }}>
              <button className="v2-pop-item" onClick={() => triggerExport("png")}>
                <span>导出 PNG 精灵序列图（自定义尺寸/裁边）...</span>
              </button>
              <button className="v2-pop-item" onClick={() => triggerExport("wav")}>
                <span>导出 WAV 音效</span>
              </button>
              <button className="v2-pop-item" onClick={() => triggerExport("mp4")}>
                <span>导出高清透明 MP4</span>
              </button>
              {workspaceMode === "3d" && (
                <>
                  <div className="v2-pop-sep" />
                  <button className="v2-pop-item accent" onClick={() => triggerExport("mc3d")}>
                    <span>导出 MC 3D (RP+BP)</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <button
          className={`v2-btn icon ${rightDockOpen ? "active" : ""}`}
          title="展开/收起右侧舞台与检查器"
          onClick={toggleRightDock}
        >
          <PanelRight size={14} />
        </button>
      </div>
    </header>
  );
};
