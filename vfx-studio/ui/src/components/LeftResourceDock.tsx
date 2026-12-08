import React, { useEffect, useMemo, useState } from "react";
import {
  Box,
  Brush,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  Folder,
  FolderPlus,
  Layers,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Wand2,
  Zap
} from "lucide-react";
import { getHostBridge } from "@ui/bridge/index";
import { useStudioStore } from "@ui/store/studio-store";
import type { FsEntry } from "@host/bridge-types";

interface FileCtxMenu {
  x: number;
  y: number;
  target: FsEntry | null;
}

const PARAMETRIC_SHAPES = [
  { kind: "ribbon", assetId: null, name: "条带斩击", desc: "可调轨迹与收尖的刀光弧线" },
  { kind: "projectile", assetId: null, name: "弹道飞行", desc: "发射器与拖尾飞弹" },
  { kind: "beam", assetId: null, name: "激光射线", desc: "蓄力-保持-消散三段光束" },
  { kind: "emitter", assetId: null, name: "循环状态", desc: "护盾/环绕/上升/霜晶/治愈" }
];

export const LeftResourceDock: React.FC = () => {
  const leftDockOpen = useStudioStore(s => s.leftDockOpen);
  const leftTab = useStudioStore(s => s.leftTab);
  const setLeftTab = useStudioStore(s => s.setLeftTab);
  const workspaceMode = useStudioStore(s => s.workspaceMode);
  const entries = useStudioStore(s => s.entries);
  const templates = useStudioStore(s => s.templates);
  const hiddenNodes = useStudioStore(s => s.hiddenNodes);
  const customShapes = useStudioStore(s => s.customShapes);
  const registry = useStudioStore(s => s.registry);
  const activePath = useStudioStore(s => s.activePath);

  const openFile = useStudioStore(s => s.openFile);
  const createNewEffect = useStudioStore(s => s.createNewEffect);
  const createFolder = useStudioStore(s => s.createFolder);
  const renameEntry = useStudioStore(s => s.renameEntry);
  const duplicateFile = useStudioStore(s => s.duplicateFile);
  const deleteEntry = useStudioStore(s => s.deleteEntry);
  const moveEntry = useStudioStore(s => s.moveEntry);
  const refreshTree = useStudioStore(s => s.refreshTree);

  const spawnNode = useStudioStore(s => s.spawnNode);
  const hideCatalogNode = useStudioStore(s => s.hideCatalogNode);
  const restoreCatalogNodes = useStudioStore(s => s.restoreCatalogNodes);
  const deleteGeneratedAsset = useStudioStore(s => s.deleteGeneratedAsset);
  const deleteCustomPalette = useStudioStore(s => s.deleteCustomPalette);
  const deleteCustomShape = useStudioStore(s => s.deleteCustomShape);
  const setSketchModalOpts = useStudioStore(s => s.setSketchModalOpts);
  const setPaletteModalOpen = useStudioStore(s => s.setPaletteModalOpen);
  const showToast = useStudioStore(s => s.showToast);

  const [fileFilter, setFileFilter] = useState("");
  const [nodeFilter, setNodeFilter] = useState("");
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set(["attack", "projectile", "status"]));
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    shapes: true,
    traits: true,
    elements: true,
    palettes: true,
    textures: false,
    mc3d: true
  });
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<FileCtxMenu | null>(null);
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close, true);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close, true);
    };
  }, [ctxMenu]);

  const hiddenSet = useMemo(() => new Set(hiddenNodes || []), [hiddenNodes]);

  const toggleFolder = (p: string) => {
    setExpandedFolders(prev => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  };

  const toggleGroup = (key: string) => {
    setOpenGroups(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const modeTemplates = useMemo(() => {
    return (templates || []).filter(t => {
      const pipe = t.pipeline || t.data?.pipeline || "pixel";
      return workspaceMode === "3d" ? pipe === "mc3d" : pipe !== "mc3d";
    });
  }, [templates, workspaceMode]);

  const qNode = nodeFilter.trim().toLowerCase();

  const matchesFilter = (text: string) => !qNode || text.toLowerCase().includes(qNode);

  const bodies = useMemo(
    () =>
      (registry?.list("body") || []).filter(
        (b: any) => !hiddenSet.has(`body:${b.id}`) && matchesFilter(`${b.name} ${b.id} ${b.description || ""}`)
      ),
    [registry, hiddenSet, qNode]
  );

  const traits = useMemo(
    () =>
      (registry?.list("trait") || []).filter(
        (t: any) => !hiddenSet.has(`trait:${t.id}`) && matchesFilter(`${t.name} ${t.id} ${t.description || ""}`)
      ),
    [registry, hiddenSet, qNode]
  );

  const elements = useMemo(
    () =>
      (registry?.list("element") || []).filter(
        (el: any) => !hiddenSet.has(`element:${el.id}`) && matchesFilter(`${el.name} ${el.id} ${el.description || ""}`)
      ),
    [registry, hiddenSet, qNode]
  );

  const palettes = useMemo(
    () =>
      (registry?.list("palette") || []).filter(
        (p: any) => !hiddenSet.has(`palette:${p.id}`) && matchesFilter(`${p.name} ${p.id} ${p.description || ""}`)
      ),
    [registry, hiddenSet, qNode]
  );

  const textures = useMemo(
    () =>
      (registry?.list("texture") || []).filter(
        (t: any) => !hiddenSet.has(`texture:${t.id}`) && matchesFilter(`${t.name} ${t.id} ${t.description || ""}`)
      ),
    [registry, hiddenSet, qNode]
  );

  const mcShaders = useMemo(
    () =>
      workspaceMode === "3d"
        ? (registry?.list("mc_shader") || []).filter(
            (s: any) => !hiddenSet.has(`mc_shader:${s.id}`) && matchesFilter(`${s.name} ${s.id}`)
          )
        : [],
    [registry, hiddenSet, qNode, workspaceMode]
  );

  const mcPostfx = useMemo(
    () =>
      workspaceMode === "3d"
        ? (registry?.list("mc_postfx") || []).filter(
            (s: any) => !hiddenSet.has(`mc_postfx:${s.id}`) && matchesFilter(`${s.name} ${s.id}`)
          )
        : [],
    [registry, hiddenSet, qNode, workspaceMode]
  );

  const filteredShapes = useMemo(
    () => (customShapes || []).filter((sh: any) => matchesFilter(`${sh.name} ${sh.id}`)),
    [customShapes, qNode]
  );

  const startAssetDrag = (e: React.DragEvent, kind: string, assetId: string | null) => {
    e.dataTransfer.setData("application/vfx-asset", JSON.stringify({ kind, assetId }));
    e.dataTransfer.effectAllowed = "copy";
  };

  const quickSpawn = (kind: string, assetId: string | null) => {
    const id = spawnNode(kind, assetId);
    if (id) showToast("已添加到画布");
  };

  const handleFileContextMenu = (e: React.MouseEvent, target: FsEntry | null) => {
    e.preventDefault();
    e.stopPropagation();
    const clampedX = Math.min(e.clientX, window.innerWidth - 210);
    const clampedY = Math.min(e.clientY, window.innerHeight - 250);
    setCtxMenu({ x: clampedX, y: clampedY, target });
  };

  const handleRenameEntry = async (entry: FsEntry) => {
    setCtxMenu(null);
    const next = window.prompt("输入新名称：", entry.name);
    if (!next?.trim() || next.trim() === entry.name) return;
    try {
      await renameEntry(entry.path, next.trim());
    } catch (err: any) {
      showToast(`重命名失败：${err.message}`);
    }
  };

  const handleDeleteEntry = async (entry: FsEntry) => {
    setCtxMenu(null);
    const ok = window.confirm(`确定要永久删除「${entry.name}」吗？此操作无法撤销。`);
    if (!ok) return;
    try {
      await deleteEntry(entry.path);
    } catch (err: any) {
      showToast(`删除失败：${err.message}`);
    }
  };

  const renderTreeNodes = (items: FsEntry[], depth = 0) => {
    const q = fileFilter.trim().toLowerCase();
    return items.map(item => {
      if (item.type === "folder") {
        const isOpen = q ? true : expandedFolders.has(item.path);
        const isDropTarget = dragOverFolder === item.path;
        return (
          <React.Fragment key={item.path}>
            <div
              className={`v2-tree-row ${isDropTarget ? "drop-target" : ""}`}
              style={{ paddingLeft: 8 + depth * 14 }}
              draggable
              onDragStart={e => {
                e.dataTransfer.setData("application/vfx-fs-path", item.path);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={e => {
                if (e.dataTransfer.types.includes("application/vfx-fs-path")) {
                  e.preventDefault();
                  setDragOverFolder(item.path);
                }
              }}
              onDragLeave={() => setDragOverFolder(cur => (cur === item.path ? null : cur))}
              onDrop={e => {
                e.preventDefault();
                setDragOverFolder(null);
                const from = e.dataTransfer.getData("application/vfx-fs-path");
                if (from) moveEntry(from, item.path);
              }}
              onClick={() => toggleFolder(item.path)}
              onContextMenu={e => handleFileContextMenu(e, item)}
              title={`${item.path}（右键管理 / 拖入文件以移动）`}
            >
              {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              <Folder size={13} color="var(--text-3)" />
              <span className="v2-tree-label">{item.name}</span>
            </div>
            {isOpen && item.children && renderTreeNodes(item.children, depth + 1)}
          </React.Fragment>
        );
      }

      if (q && !`${item.name} ${item.path}`.toLowerCase().includes(q)) return null;
      const isActive = item.path === activePath;
      return (
        <div
          key={item.path}
          className={`v2-tree-row ${isActive ? "active" : ""}`}
          style={{ paddingLeft: 20 + depth * 14 }}
          draggable
          onDragStart={e => {
            e.dataTransfer.setData("application/vfx-fs-path", item.path);
            e.dataTransfer.effectAllowed = "move";
          }}
          onClick={() => openFile(item.path)}
          onContextMenu={e => handleFileContextMenu(e, item)}
          title={`${item.path}（右键重命名/复制/删除）`}
        >
          <FileCode2 size={13} color={isActive ? "var(--accent-lime)" : "var(--text-3)"} />
          <span className="v2-tree-label">{item.name}</span>
        </div>
      );
    });
  };

  return (
    <aside className={`v2-left ${leftDockOpen ? "open" : "collapsed"}`} aria-hidden={!leftDockOpen}>
      {/* 2-Tab Workbench Sidebar: Project Files & V1 Orthogonal Node Library */}
      <div className="v2-dock-tabs two-col">
        <button
          className={`v2-dock-tab ${leftTab === "files" ? "active" : ""}`}
          onClick={() => setLeftTab("files")}
        >
          工程文件
        </button>
        <button
          className={`v2-dock-tab ${leftTab === "nodes" ? "active" : ""}`}
          onClick={() => setLeftTab("nodes")}
        >
          节点库
        </button>
      </div>

      {/* ==================== TAB 1: Project Files ==================== */}
      {leftTab === "files" && (
        <>
          <div className="v2-dock-toolbar" style={{ position: "relative" }}>
            <input
              className="v2-input"
              placeholder="搜索工程..."
              value={fileFilter}
              onChange={e => setFileFilter(e.target.value)}
            />
            <button
              className="v2-btn icon sm lime"
              title="新建特效或从模板创建"
              onClick={() => setNewMenuOpen(o => !o)}
            >
              <Plus size={13} />
            </button>
            <button className="v2-btn icon sm" title="新建文件夹" onClick={() => createFolder("")}>
              <FolderPlus size={13} />
            </button>
            <button className="v2-btn icon sm" title="刷新工程树" onClick={() => refreshTree()}>
              <RefreshCw size={12} />
            </button>

            {newMenuOpen && (
              <div className="v2-pop-menu" style={{ right: 8, width: 210, maxHeight: 360, overflowY: "auto" }}>
                <div style={{ fontSize: 10.5, color: "var(--text-3)", padding: "4px 8px" }}>快速新建</div>
                {(workspaceMode === "3d"
                  ? [
                      { preset: "mc3d_slash", label: "3D MC 斩击" },
                      { preset: "mc3d_beam", label: "3D MC 光束" }
                    ]
                  : [
                      { preset: "curve", label: "条带斩击" },
                      { preset: "body", label: "爆发主体" },
                      { preset: "projectile", label: "弹道飞行" },
                      { preset: "emitter", label: "循环状态" },
                      { preset: "blank", label: "空白画布" }
                    ]
                ).map(opt => (
                  <button
                    key={opt.preset}
                    className="v2-pop-item"
                    onClick={() => {
                      setNewMenuOpen(false);
                      createNewEffect(opt.preset, "", opt.label);
                    }}
                  >
                    + {opt.label}
                  </button>
                ))}

                {modeTemplates.length > 0 && (
                  <>
                    <div className="v2-pop-sep" />
                    <div style={{ fontSize: 10.5, color: "var(--text-3)", padding: "4px 8px" }}>从内置模板新建</div>
                    {modeTemplates.slice(0, 12).map(t => (
                      <button
                        key={t.id}
                        className="v2-pop-item"
                        onClick={async () => {
                          setNewMenuOpen(false);
                          const copy = structuredClone(t.data);
                          copy.id = `tpl_${Date.now().toString(36)}`;
                          const rel = `${(copy.name || t.id).replace(/[\\/:*?"<>|]/g, "_")}.vfx.json`;
                          await getHostBridge().writeFile(rel, copy);
                          await refreshTree();
                          await openFile(rel);
                        }}
                      >
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{t.name}</span>
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>

          <div
            className={`v2-scroll ${dragOverFolder === "__root__" ? "drop-root-active" : ""}`}
            style={{ padding: "4px 0" }}
            onContextMenu={e => handleFileContextMenu(e, null)}
            onDragOver={e => {
              if (e.dataTransfer.types.includes("application/vfx-fs-path")) {
                e.preventDefault();
                setDragOverFolder("__root__");
              }
            }}
            onDragLeave={() => setDragOverFolder(cur => (cur === "__root__" ? null : cur))}
            onDrop={e => {
              e.preventDefault();
              setDragOverFolder(null);
              const from = e.dataTransfer.getData("application/vfx-fs-path");
              if (from) moveEntry(from, "");
            }}
          >
            {renderTreeNodes(entries)}
            {entries.length === 0 && (
              <div style={{ padding: 14, color: "var(--text-3)", fontSize: 11.5 }}>
                暂无工程，点击右上角 + 创建或右键新建特效。
              </div>
            )}
          </div>
        </>
      )}

      {/* ==================== TAB 2: V1 Orthogonal Node Library ==================== */}
      {leftTab === "nodes" && (
        <>
          <div className="v2-dock-toolbar">
            <input
              className="v2-input"
              placeholder="搜索节点 / 特性 / 元素 / 色板..."
              value={nodeFilter}
              onChange={e => setNodeFilter(e.target.value)}
            />
          </div>

          <div className="v2-scroll">
            {/* Group 1: Shapes & Bodies */}
            <div className="v2-cat-group">
              <button type="button" className="v2-cat-head" onClick={() => toggleGroup("shapes")}>
                <span className="v2-badge-box">
                  <Layers size={14} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 12 }}>形态对象</div>
                  <div style={{ fontSize: 10, color: "var(--text-3)" }}>
                    {PARAMETRIC_SHAPES.length + bodies.length + filteredShapes.length} 项 · 拖入或双击添加
                  </div>
                </div>
                {openGroups.shapes ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>

              {openGroups.shapes && (
                <div className="v2-cat-items">
                  <button
                    className="v2-btn sm lime"
                    style={{ width: "100%" }}
                    onClick={() => setSketchModalOpts({ mode: "create" })}
                  >
                    <Brush size={12} />
                    <span>+ 自定义形态（多曲线画板）</span>
                  </button>

                  {PARAMETRIC_SHAPES.filter(p => matchesFilter(`${p.name} ${p.desc}`)).map(item => (
                    <div
                      key={item.kind}
                      className="v2-lib-card"
                      draggable
                      onDragStart={e => startAssetDrag(e, item.kind, item.assetId)}
                      onDoubleClick={() => quickSpawn(item.kind, item.assetId)}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                        <span style={{ fontWeight: 600, fontSize: 11.5 }}>{item.name}</span>
                        <button
                          className="v2-btn icon sm"
                          style={{ width: 20, height: 20 }}
                          title="添加到画布"
                          onClick={() => quickSpawn(item.kind, item.assetId)}
                        >
                          <Plus size={11} />
                        </button>
                      </div>
                      <span style={{ fontSize: 10.5, color: "var(--text-3)" }}>{item.desc}</span>
                    </div>
                  ))}

                  {filteredShapes.map((sh: any) => (
                    <div
                      key={sh.id}
                      className="v2-lib-card"
                      draggable
                      onDragStart={e => startAssetDrag(e, "custom_shape", sh.id)}
                      onDoubleClick={() => quickSpawn("custom_shape", sh.id)}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                        <span style={{ fontWeight: 600, fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {sh.name}
                        </span>
                        <div style={{ display: "flex", gap: 3 }}>
                          <button
                            className="v2-btn icon sm"
                            style={{ width: 20, height: 20 }}
                            title="添加到画布"
                            onClick={() => quickSpawn("custom_shape", sh.id)}
                          >
                            <Plus size={11} />
                          </button>
                          <button
                            className="v2-btn icon sm danger"
                            style={{ width: 20, height: 20 }}
                            title="删除自定义形态"
                            onClick={() => {
                              if (window.confirm(`删除自定义形态「${sh.name}」？`)) deleteCustomShape(sh.id);
                            }}
                          >
                            <Trash2 size={10} />
                          </button>
                        </div>
                      </div>
                      <span style={{ fontSize: 10, color: "var(--accent-lime)" }}>
                        自定义曲线 · {(sh.curves || []).length} 条路径
                      </span>
                    </div>
                  ))}

                  {bodies.map((b: any) => (
                    <div
                      key={b.id}
                      className="v2-lib-card"
                      draggable
                      onDragStart={e => startAssetDrag(e, "body", b.id)}
                      onDoubleClick={() => quickSpawn("body", b.id)}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                        <span style={{ fontWeight: 600, fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {b.name}
                        </span>
                        <div style={{ display: "flex", gap: 3, flexShrink: 0 }}>
                          {b.aiGenerated && (
                            <button
                              className="v2-btn icon sm"
                              style={{ width: 20, height: 20 }}
                              title="存为参考卡"
                              onClick={async e => {
                                e.stopPropagation();
                                const code = await getHostBridge().fetchGeneratedSource?.("body", b.id).catch(() => "");
                                window.dispatchEvent(
                                  new CustomEvent("vfx-open-card-modal", {
                                    detail: { mode: "save", presetName: b.name, sourceCode: code }
                                  })
                                );
                              }}
                            >
                              <Sparkles size={10} color="var(--accent-lime)" />
                            </button>
                          )}
                          <button
                            className="v2-btn icon sm"
                            style={{ width: 20, height: 20 }}
                            title="添加到画布"
                            onClick={() => quickSpawn("body", b.id)}
                          >
                            <Plus size={11} />
                          </button>
                          <button
                            className="v2-btn icon sm"
                            style={{ width: 20, height: 20 }}
                            title={b.aiGenerated ? "删除 AI 资产" : "从节点库隐藏"}
                            onClick={() => {
                              if (b.aiGenerated) {
                                if (window.confirm(`删除 AI 主体「${b.name}」？`)) deleteGeneratedAsset("body", b.id);
                              } else {
                                hideCatalogNode(`body:${b.id}`);
                              }
                            }}
                          >
                            <Trash2 size={10} />
                          </button>
                        </div>
                      </div>
                      <span style={{ fontSize: 10.5, color: b.aiGenerated ? "var(--accent-lime)" : "var(--text-3)" }}>
                        {b.aiGenerated ? "AI 生成主体" : b.description || b.id}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Group 2: Dynamic Traits */}
            <div className="v2-cat-group">
              <button type="button" className="v2-cat-head" onClick={() => toggleGroup("traits")}>
                <span className="v2-badge-box" style={{ color: "var(--port-trait)" }}>
                  <Sparkles size={14} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 12 }}>动态修饰（特性）</div>
                  <div style={{ fontSize: 10, color: "var(--text-3)" }}>{traits.length} 项 · 连线到主体生效</div>
                </div>
                {openGroups.traits ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>

              {openGroups.traits && (
                <div className="v2-cat-items">
                  <button
                    className="v2-btn sm"
                    style={{ width: "100%" }}
                    onClick={() =>
                      window.dispatchEvent(new CustomEvent("vfx-open-composer", { detail: { createMode: "trait" } }))
                    }
                  >
                    <Sparkles size={11} color="var(--port-trait)" />
                    <span>+ AI 新建特性修饰</span>
                  </button>
                  {traits.map((t: any) => (
                    <div
                      key={t.id}
                      className="v2-lib-card"
                      draggable
                      onDragStart={e => startAssetDrag(e, "trait", t.id)}
                      onDoubleClick={() => quickSpawn("trait", t.id)}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                        <span style={{ fontWeight: 600, fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {t.name}
                        </span>
                        <div style={{ display: "flex", gap: 3, flexShrink: 0 }}>
                          {t.aiGenerated && (
                            <button
                              className="v2-btn icon sm"
                              style={{ width: 20, height: 20 }}
                              title="AI 编辑此特性"
                              onClick={() =>
                                window.dispatchEvent(
                                  new CustomEvent("vfx-open-composer", {
                                    detail: { createMode: "trait", editAsset: { kind: "trait", id: t.id }, label: t.name }
                                  })
                                )
                              }
                            >
                              <Pencil size={10} />
                            </button>
                          )}
                          <button
                            className="v2-btn icon sm"
                            style={{ width: 20, height: 20 }}
                            title="添加到画布"
                            onClick={() => quickSpawn("trait", t.id)}
                          >
                            <Plus size={11} />
                          </button>
                          <button
                            className="v2-btn icon sm"
                            style={{ width: 20, height: 20 }}
                            title={t.aiGenerated ? "删除 AI 特性" : "隐藏"}
                            onClick={() => {
                              if (t.aiGenerated) {
                                if (window.confirm(`删除 AI 特性「${t.name}」？`)) deleteGeneratedAsset("trait", t.id);
                              } else {
                                hideCatalogNode(`trait:${t.id}`);
                              }
                            }}
                          >
                            <Trash2 size={10} />
                          </button>
                        </div>
                      </div>
                      <span style={{ fontSize: 10.5, color: t.aiGenerated ? "var(--port-trait)" : "var(--text-3)" }}>
                        {t.aiGenerated ? "AI 特性" : t.description || `阶段: ${t.stage || "post"}`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Group 3: Elements */}
            <div className="v2-cat-group">
              <button type="button" className="v2-cat-head" onClick={() => toggleGroup("elements")}>
                <span className="v2-badge-box" style={{ color: "var(--port-element)" }}>
                  <Zap size={14} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 12 }}>元素粒子</div>
                  <div style={{ fontSize: 10, color: "var(--text-3)" }}>{elements.length} 项 · 粒子与声学材质</div>
                </div>
                {openGroups.elements ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>

              {openGroups.elements && (
                <div className="v2-cat-items">
                  <button
                    className="v2-btn sm"
                    style={{ width: "100%" }}
                    onClick={() =>
                      window.dispatchEvent(new CustomEvent("vfx-open-composer", { detail: { createMode: "element" } }))
                    }
                  >
                    <Zap size={11} color="var(--port-element)" />
                    <span>+ AI 新建元素</span>
                  </button>
                  {elements.map((el: any) => (
                    <div
                      key={el.id}
                      className="v2-lib-card"
                      draggable
                      onDragStart={e => startAssetDrag(e, "element", el.id)}
                      onDoubleClick={() => quickSpawn("element", el.id)}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                        <span style={{ fontWeight: 600, fontSize: 11.5 }}>{el.name}</span>
                        <div style={{ display: "flex", gap: 3 }}>
                          {el.aiGenerated && (
                            <button
                              className="v2-btn icon sm"
                              style={{ width: 20, height: 20 }}
                              title="AI 编辑此元素"
                              onClick={() =>
                                window.dispatchEvent(
                                  new CustomEvent("vfx-open-composer", {
                                    detail: { createMode: "element", editAsset: { kind: "element", id: el.id }, label: el.name }
                                  })
                                )
                              }
                            >
                              <Pencil size={10} />
                            </button>
                          )}
                          <button
                            className="v2-btn icon sm"
                            style={{ width: 20, height: 20 }}
                            title="添加到画布"
                            onClick={() => quickSpawn("element", el.id)}
                          >
                            <Plus size={11} />
                          </button>
                          <button
                            className="v2-btn icon sm"
                            style={{ width: 20, height: 20 }}
                            title={el.aiGenerated ? "删除 AI 元素" : "隐藏"}
                            onClick={() => {
                              if (el.aiGenerated) {
                                if (window.confirm(`删除 AI 元素「${el.name}」？`)) deleteGeneratedAsset("element", el.id);
                              } else {
                                hideCatalogNode(`element:${el.id}`);
                              }
                            }}
                          >
                            <Trash2 size={10} />
                          </button>
                        </div>
                      </div>
                      <div style={{ fontSize: 10, color: "var(--text-3)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {el.description || `无色微粒 · 声学: ${el.audioKit || el.id}`}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Group 4: 7-Step Palettes */}
            <div className="v2-cat-group">
              <button type="button" className="v2-cat-head" onClick={() => toggleGroup("palettes")}>
                <span className="v2-badge-box" style={{ color: "var(--port-palette)" }}>
                  <Palette size={14} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 12 }}>7 阶色板</div>
                  <div style={{ fontSize: 10, color: "var(--text-3)" }}>{palettes.length} 项 · 白模无损换色</div>
                </div>
                {openGroups.palettes ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>

              {openGroups.palettes && (
                <div className="v2-cat-items">
                  <button
                    className="v2-btn sm"
                    style={{ width: "100%" }}
                    onClick={() => setPaletteModalOpen(true)}
                  >
                    <Palette size={11} color="var(--port-palette)" />
                    <span>+ 新建 7 阶色板</span>
                  </button>
                  {palettes.map((p: any) => (
                    <div
                      key={p.id}
                      className="v2-lib-card"
                      draggable
                      onDragStart={e => startAssetDrag(e, "palette", p.id)}
                      onDoubleClick={() => quickSpawn("palette", p.id)}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                        <span style={{ fontWeight: 600, fontSize: 11.5 }}>{p.name}</span>
                        <div style={{ display: "flex", gap: 3 }}>
                          <button
                            className="v2-btn icon sm"
                            style={{ width: 20, height: 20 }}
                            title="添加到画布"
                            onClick={() => quickSpawn("palette", p.id)}
                          >
                            <Plus size={11} />
                          </button>
                          <button
                            className="v2-btn icon sm"
                            style={{ width: 20, height: 20 }}
                            title={p.custom ? "删除自定义色板" : "隐藏"}
                            onClick={() => {
                              if (p.custom) {
                                if (window.confirm(`删除自定义色板「${p.name}」？`)) deleteCustomPalette(p.id);
                              } else {
                                hideCatalogNode(`palette:${p.id}`);
                              }
                            }}
                          >
                            <Trash2 size={10} />
                          </button>
                        </div>
                      </div>
                      {Array.isArray(p.colors) && (
                        <div style={{ display: "flex", height: 10, borderRadius: 3, overflow: "hidden", border: "1px solid var(--border-subtle)" }}>
                          {p.colors.map((hex: string, idx: number) => (
                            <span key={idx} style={{ flex: 1, background: hex }} />
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Optional Group: Brush Textures */}
            <div className="v2-cat-group">
              <button type="button" className="v2-cat-head" onClick={() => toggleGroup("textures")}>
                <span className="v2-badge-box" style={{ color: "var(--port-texture)" }}>
                  <Wand2 size={14} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 12 }}>条带笔触纹理</div>
                  <div style={{ fontSize: 10, color: "var(--text-3)" }}>{textures.length} 项</div>
                </div>
                {openGroups.textures ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>
              {openGroups.textures && (
                <div className="v2-cat-items">
                  {textures.map((tx: any) => (
                    <div
                      key={tx.id}
                      className="v2-lib-card"
                      draggable
                      onDragStart={e => startAssetDrag(e, "texture", tx.id)}
                      onDoubleClick={() => quickSpawn("texture", tx.id)}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                        <span style={{ fontWeight: 600, fontSize: 11.5 }}>{tx.name}</span>
                        <button
                          className="v2-btn icon sm"
                          style={{ width: 20, height: 20 }}
                          onClick={() => quickSpawn("texture", tx.id)}
                        >
                          <Plus size={11} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 3D Only Group */}
            {workspaceMode === "3d" && (
              <div className="v2-cat-group">
                <button type="button" className="v2-cat-head" onClick={() => toggleGroup("mc3d")}>
                  <span className="v2-badge-box" style={{ color: "var(--port-shader)" }}>
                    <Box size={14} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 12 }}>MC 3D 着色与后处理</div>
                    <div style={{ fontSize: 10, color: "var(--text-3)" }}>{mcShaders.length + mcPostfx.length} 项</div>
                  </div>
                  {openGroups.mc3d ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </button>
                {openGroups.mc3d && (
                  <div className="v2-cat-items">
                    {[...mcShaders.map((s: any) => ({ ...s, kind: "mc_shader" })), ...mcPostfx.map((s: any) => ({ ...s, kind: "mc_postfx" }))].map(
                      (item: any) => (
                        <div
                          key={`${item.kind}:${item.id}`}
                          className="v2-lib-card"
                          draggable
                          onDragStart={e => startAssetDrag(e, item.kind, item.id)}
                          onDoubleClick={() => quickSpawn(item.kind, item.id)}
                        >
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                            <span style={{ fontWeight: 600, fontSize: 11.5 }}>{item.name}</span>
                            <button
                              className="v2-btn icon sm"
                              style={{ width: 20, height: 20 }}
                              onClick={() => quickSpawn(item.kind, item.id)}
                            >
                              <Plus size={11} />
                            </button>
                          </div>
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>
            )}

            {hiddenNodes.length > 0 && (
              <div style={{ padding: 10 }}>
                <button className="v2-btn sm" style={{ width: "100%" }} onClick={() => restoreCatalogNodes()}>
                  <RotateCcw size={11} />
                  <span>恢复已隐藏节点 ({hiddenNodes.length})</span>
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {/* ==================== File Tree Right-Click Context Menu ==================== */}
      {ctxMenu && (
        <div
          className="v2-ctx-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onPointerDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
        >
          {ctxMenu.target === null && (
            <>
              <button
                className="v2-pop-item"
                onClick={() => {
                  setCtxMenu(null);
                  createNewEffect("blank", "", "空白特效");
                }}
              >
                <Plus size={12} />
                <span>新建空白特效</span>
              </button>
              <button
                className="v2-pop-item"
                onClick={() => {
                  setCtxMenu(null);
                  createFolder("");
                }}
              >
                <FolderPlus size={12} />
                <span>新建文件夹</span>
              </button>
              <div className="v2-pop-sep" />
              <button
                className="v2-pop-item"
                onClick={() => {
                  setCtxMenu(null);
                  refreshTree();
                }}
              >
                <RefreshCw size={12} />
                <span>刷新列表</span>
              </button>
            </>
          )}

          {ctxMenu.target?.type === "folder" && (
            <>
              <button
                className="v2-pop-item"
                onClick={() => {
                  const p = ctxMenu.target!.path;
                  setCtxMenu(null);
                  createNewEffect("blank", p, "新建特效");
                }}
              >
                <Plus size={12} />
                <span>在此新建特效</span>
              </button>
              <button
                className="v2-pop-item"
                onClick={() => {
                  const p = ctxMenu.target!.path;
                  setCtxMenu(null);
                  createFolder(p);
                }}
              >
                <FolderPlus size={12} />
                <span>在此新建子文件夹</span>
              </button>
              <div className="v2-pop-sep" />
              <button className="v2-pop-item" onClick={() => handleRenameEntry(ctxMenu.target!)}>
                <Pencil size={12} />
                <span>重命名文件夹</span>
              </button>
              <button className="v2-pop-item danger" onClick={() => handleDeleteEntry(ctxMenu.target!)}>
                <Trash2 size={12} />
                <span>删除文件夹</span>
              </button>
            </>
          )}

          {ctxMenu.target?.type === "file" && (
            <>
              <button
                className="v2-pop-item"
                onClick={() => {
                  const p = ctxMenu.target!.path;
                  setCtxMenu(null);
                  openFile(p);
                }}
              >
                <FileCode2 size={12} />
                <span>打开工程</span>
              </button>
              <button className="v2-pop-item" onClick={() => handleRenameEntry(ctxMenu.target!)}>
                <Pencil size={12} />
                <span>重命名</span>
              </button>
              <button
                className="v2-pop-item"
                onClick={() => {
                  const p = ctxMenu.target!.path;
                  setCtxMenu(null);
                  duplicateFile(p);
                }}
              >
                <Copy size={12} />
                <span>复制副本</span>
              </button>
              <button
                className="v2-pop-item"
                onClick={() => {
                  const p = ctxMenu.target!.path;
                  setCtxMenu(null);
                  navigator.clipboard?.writeText(p).catch(() => {});
                  showToast(`已复制路径：${p}`);
                }}
              >
                <Copy size={12} />
                <span>复制路径</span>
              </button>
              <div className="v2-pop-sep" />
              <button className="v2-pop-item danger" onClick={() => handleDeleteEntry(ctxMenu.target!)}>
                <Trash2 size={12} />
                <span>删除</span>
              </button>
            </>
          )}
        </div>
      )}
    </aside>
  );
};
