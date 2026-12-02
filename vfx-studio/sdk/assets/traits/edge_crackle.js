/** 轮廓电弧 — short arcs jumping between boundary points. */
export default {
  id: "edge_crackle",
  type: "trait",
  stage: "surface",
  name: "轮廓电弧",
  description: "沿形体边界跳跃的短弧，接入元素后替换为对应微粒",
  params: {
    bolts: { label: "数量", min: 2, max: 12, step: 1, value: 6 },
    reach: { label: "跨度", min: 6, max: 22, step: 1, value: 13 }
  },
  apply(surf, ctx, p) {
    const pts = surf.edgePoints;
    if (pts.length < 6) return;
    const rng = ctx.rng;
    const el = ctx.element;
    const bias = el ? el.motion.rise * 2.5 : 0;
    const n = Math.min(Math.round(p.bolts), Math.floor(pts.length / 4));
    const reach = p.reach * 0.6;
    for (let b = 0; b < n; b++) {
      const a = pts[(rng() * pts.length) | 0];
      let best = null, bestDiff = Infinity;
      for (let k = 0; k < 12; k++) {
        const c = pts[(rng() * pts.length) | 0];
        const d = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (d >= 3 && Math.abs(d - reach) < bestDiff) { bestDiff = Math.abs(d - reach); best = c; }
      }
      if (!best) continue;
      const mx = (a[0] + best[0]) / 2 + (rng() - 0.5) * reach * 0.9;
      const my = (a[1] + best[1]) / 2 + (rng() - 0.5) * reach * 0.9 + bias;
      surf.line(a[0], a[1], mx, my, 5);
      surf.line(mx, my, best[0], best[1], 5);
      surf.put(mx, my, 6);
      surf.addLight(mx, my, 4, 0.35);
      if (el) el.decorate(surf, [[Math.round(mx), Math.round(my)]], ctx);
    }
  }
};
