/** 星芒 — anamorphic cross flares emitted from hot-core pixels. */
export default {
  id: "cross_flare",
  type: "trait",
  stage: "overlay",
  name: "星芒",
  description: "从最亮核心像素发射横向耀斑与十字星芒",
  params: {
    flareLen: { label: "长度", min: 12, max: 52, step: 2, value: 32 },
    count: { label: "个数", min: 1, max: 6, step: 1, value: 3 }
  },
  apply(surf, ctx, p) {
    const pts = surf.hotPoints;
    if (!pts.length) return;
    const count = Math.min(Math.round(p.count), pts.length);
    const len = Math.round(p.flareLen * 0.35 * (0.7 + ctx.impact * 0.6));
    const step = Math.max(1, Math.floor(pts.length / count));
    for (let k = 0; k < count; k++) {
      const [cx, cy] = pts[(k * step + ctx.frame * 3) % pts.length];
      const L = k === 0 ? len : Math.round(len * 0.6);
      for (let d = 1; d <= L; d++) {
        const lv = d < L * 0.35 ? 6 : d < L * 0.7 ? 5 : 4;
        surf.put(cx + d, cy, lv);
        surf.put(cx - d, cy, lv);
      }
      const V = Math.round(L * 0.45);
      for (let d = 1; d <= V; d++) {
        const lv = d < V * 0.4 ? 6 : 5;
        surf.put(cx, cy + d, lv);
        surf.put(cx, cy - d, lv);
      }
      surf.put(cx, cy, 6);
      surf.addLight(cx, cy, L * 0.5, 0.5);
    }
  }
};
