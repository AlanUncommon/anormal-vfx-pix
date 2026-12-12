export function findFilePathInTree(entries, targetPath) {
  for (const entry of entries || []) {
    if (entry.type === "file" && entry.path === targetPath) return entry.path;
    if (entry.type === "folder") {
      const found = findFilePathInTree(entry.entries || entry.children || [], targetPath);
      if (found) return found;
    }
  }
  return null;
}

export function resolveAvailableEffectName(entries, folder, baseName) {
  const safeBase = String(baseName || "新建特效").replace(/[\\/:*?"<>|]/g, "_");
  for (let index = 1; index < 10000; index++) {
    const name = index === 1 ? safeBase : `${safeBase}_${index}`;
    const rel = folder ? `${folder}/${name}.vfx.json` : `${name}.vfx.json`;
    if (!findFilePathInTree(entries, rel)) return { name, rel };
  }
  throw new Error("No available project name");
}

export function clampDockMenuPosition({ clientX, clientY, rect, menuWidth = 196, menuHeight = 250, padding = 6 }) {
  const width = Math.max(0, Number(rect?.width) || 0);
  const height = Math.max(0, Number(rect?.height) || 0);
  const maxX = Math.max(padding, width - menuWidth - padding);
  const maxY = Math.max(padding, height - menuHeight - padding);
  const localX = Number(clientX) - Number(rect?.left || 0);
  const localY = Number(clientY) - Number(rect?.top || 0);
  return {
    x: Math.max(padding, Math.min(maxX, localX)),
    y: Math.max(padding, Math.min(maxY, localY))
  };
}
