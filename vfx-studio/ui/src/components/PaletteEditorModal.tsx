import React, { useEffect, useState } from "react";
import { Palette, X } from "lucide-react";
import { generateMonotonicPalette } from "@sdk/assets/palettes/index.js";
import { getHostBridge } from "@ui/bridge/index";
import { useStudioStore } from "@ui/store/studio-store";

const LEVEL_LABELS = ["L0 暗底", "L1 暗边", "L2 阴影", "L3 中调", "L4 主色", "L5 高光", "L6 热核"];

export const PaletteEditorModal: React.FC = () => {
  const open = useStudioStore(s => s.paletteModalOpen);
  const setOpen = useStudioStore(s => s.setPaletteModalOpen);
  const tabs = useStudioStore(s => s.tabs);
  const activePath = useStudioStore(s => s.activePath);
  const selectedNodeIds = useStudioStore(s => s.selectedNodeIds);
  const customPalettes = useStudioStore(s => s.customPalettes);
  const hiddenNodes = useStudioStore(s => s.hiddenNodes);
  const reloadGeneratedManifest = useStudioStore(s => s.reloadGeneratedManifest);
  const mutateActiveFile = useStudioStore(s => s.mutateActiveFile);
  const showToast = useStudioStore(s => s.showToast);

  const [name, setName] = useState("自定义 7 阶色板");
  const [baseHex, setBaseHex] = useState("#9eff00");
  const [colors, setColors] = useState<string[]>(() => generateMonotonicPalette("#9eff00"));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const tab = tabs.find(t => t.path === activePath);
    const node = tab?.file.graph.nodes.find(n => n.id === selectedNodeIds[0]);
    if (node?.type === "palette") {
      const existing = customPalettes.find((p: any) => p.id === node.data?.assetId);
      if (existing) {
        setName(existing.name || "自定义色板");
        setColors([...existing.colors]);
        return;
      }
    }
    setName("新霓虹色板");
    setColors(generateMonotonicPalette(baseHex));
  }, [open]);

  if (!open) return null;

  const regenerateFromBase = (hex: string) => {
    setBaseHex(hex);
    setColors(generateMonotonicPalette(hex));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const cleanName = name.trim() || "自定义色板";
      const id = `cpal_${Date.now().toString(36)}`;
      const newPal = {
        id,
        type: "palette",
        custom: true,
        name: cleanName,
        description: "自定义 7 阶像素色板",
        colors: [...colors]
      };
      const nextCustom = [...customPalettes, newPal];
      await getHostBridge().saveCatalog({ hidden: hiddenNodes, customPalettes: nextCustom });
      useStudioStore.setState({ customPalettes: nextCustom });
      const tab = tabs.find(t => t.path === activePath);
      const selNode = tab?.file.graph.nodes.find(n => n.id === selectedNodeIds[0]);
      await reloadGeneratedManifest({ rebake: selNode?.type !== "palette" });

      // Apply automatically to selected palette node if one is active
      if (selNode?.type === "palette") {
        mutateActiveFile(
          f => {
            const tgt = f.graph.nodes.find(x => x.id === selNode.id);
            if (tgt) tgt.data = { ...(tgt.data || {}), assetId: id };
          },
          { pushUndo: true, rebake: "full" }
        );
      }
      showToast(`已保存 7 阶色板「${cleanName}」`);
      setOpen(false);
    } catch (err: any) {
      showToast(`保存色板失败: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="v2-modal-backdrop" onClick={() => setOpen(false)}>
      <div className="v2-modal" style={{ maxWidth: 460 }} onClick={e => e.stopPropagation()}>
        <div className="v2-modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Palette size={15} color="var(--accent-lime)" />
            <span style={{ fontWeight: 600 }}>自定义 7 阶像素色板</span>
          </div>
          <button className="v2-icon-btn" onClick={() => setOpen(false)}>
            <X size={14} />
          </button>
        </div>

        <div className="v2-modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="v2-field">
            <label>色板名称</label>
            <input className="v2-input" value={name} onChange={e => setName(e.target.value)} />
          </div>

          <div className="v2-field">
            <label>主色快选（自动推导亮度单调 L0~L6）</label>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                type="color"
                value={baseHex}
                onChange={e => regenerateFromBase(e.target.value)}
                style={{ width: 42, height: 30, background: "transparent", border: "1px solid var(--border-subtle)", borderRadius: 6 }}
              />
              <input
                className="v2-input mono"
                value={baseHex}
                onChange={e => regenerateFromBase(e.target.value)}
                style={{ flex: 1 }}
              />
              <button className="v2-btn sm" onClick={() => regenerateFromBase(baseHex)}>
                重算 7 阶
              </button>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 6 }}>
            {colors.map((hex, i) => (
              <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                <input
                  type="color"
                  value={hex}
                  onChange={e => {
                    const next = [...colors];
                    next[i] = e.target.value;
                    setColors(next);
                  }}
                  style={{ width: "100%", height: 34, border: "1px solid var(--border-subtle)", borderRadius: 4, background: "transparent", cursor: "pointer" }}
                />
                <span style={{ fontSize: 10, color: "var(--text-3)" }}>{LEVEL_LABELS[i]}</span>
              </div>
            ))}
          </div>

          <div style={{ display: "flex", height: 18, borderRadius: 4, overflow: "hidden", border: "1px solid var(--border-subtle)" }}>
            {colors.map((hex, i) => (
              <div key={i} style={{ flex: 1, background: hex }} title={`${LEVEL_LABELS[i]} ${hex}`} />
            ))}
          </div>
        </div>

        <div className="v2-modal-foot">
          <button className="v2-btn" onClick={() => setOpen(false)}>取消</button>
          <button className="v2-btn lime" onClick={handleSave} disabled={saving}>
            {saving ? "保存中..." : "保存并应用色板"}
          </button>
        </div>
      </div>
    </div>
  );
};
