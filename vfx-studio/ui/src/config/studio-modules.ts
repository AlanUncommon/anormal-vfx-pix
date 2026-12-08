/**
 * Curated Community PixelFX Presets and Human-Readable Chinese Labels for Audio Recipes.
 */

export type VfxLifecyclePhase = "anticipation" | "process" | "dissipation" | "composite";

export type VfxThemeCategory =
  | "melee"
  | "weapon_martial"
  | "fire"
  | "explosion_impact"
  | "lightning"
  | "ice"
  | "arcane"
  | "holy"
  | "shadow"
  | "water_nature_scifi";

export const VFX_THEME_CATEGORIES: Array<{
  id: VfxThemeCategory;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  { id: "melee", label: "近战斩击", shortLabel: "近战", description: "弯月斩、双刃交叉、重劈、旋风斩、利爪、突刺与镰斩" },
  { id: "weapon_martial", label: "剑阵拳劲", shortLabel: "武技", description: "太虚飞剑、破空重拳、泰坦重锤与三段绝杀复合范式" },
  { id: "fire", label: "火焰熔岩", shortLabel: "火焰", description: "幽冥鬼火、烈焰光柱、火球、火龙卷、地面火环与陨星" },
  { id: "explosion_impact", label: "爆裂冲击", shortLabel: "爆冲", description: "奇点聚气、护盾格挡、暴击星爆、震地气浪、蘑菇云与弹反" },
  { id: "lightning", label: "雷电风暴", shortLabel: "雷电", description: "雷核蓄势、天雷劈落、连锁闪电、球形雷球、雷鸣与电击" },
  { id: "ice", label: "寒冰冰霜", shortLabel: "寒冰", description: "冰环新星、分面冰枪、冰刺浪、暴雪旋涡、碎冰与雪花" },
  { id: "arcane", label: "奥术星辰", shortLabel: "奥术", description: "透视法阵、锁敌预警、奥术聚能、螺旋射线、星陨与裂隙" },
  { id: "holy", label: "圣光治愈", shortLabel: "圣光", description: "圣环祝圣、圣裁天罚、天穹圣阳光柱、治愈波纹与圣羽" },
  { id: "shadow", label: "暗影虚空", shortLabel: "暗影", description: "引力黑洞、虚空暗球、暗影触须、反色暗爆与黑日日蚀" },
  { id: "water_nature_scifi", label: "水自然科幻", shortLabel: "综合", description: "传送裂隙、贯星光束、螺旋水涡、岩突地刺、毒雾与电磁脉冲" }
];

export const VFX_LIFECYCLE_PHASES: Array<{
  id: VfxLifecyclePhase;
  label: string;
  shortLabel: string;
  subtitle: string;
  timingHint: string;
}> = [
  {
    id: "anticipation",
    label: "起势 · 蓄力预警",
    shortLabel: "起势",
    subtitle: "聚气内吸、法阵锁定、拔刀寒芒等爆发前摇动作",
    timingHint: "前段 f0–f8 · 能量压缩蓄势"
  },
  {
    id: "process",
    label: "过程 · 核心释放",
    shortLabel: "过程",
    subtitle: "高速斩弧、重拳突进、聚能光束、万剑雷霆等主体打击",
    timingHint: "中段 f4–f22 · 峰值高光张力"
  },
  {
    id: "dissipation",
    label: "消散 · 冲击余韵",
    shortLabel: "消散",
    subtitle: "地面气浪、十字受击、烟烬蚀刻、碎晶愈合等释压衰减",
    timingHint: "后段 f10–f30 · 蚀刻碎散收尾"
  },
  {
    id: "composite",
    label: "完整复合",
    shortLabel: "复合",
    subtitle: "贯通起势、过程、消散三段完整节奏的复合示范卡",
    timingHint: "全段 f0–f30 · 三段协同编排"
  }
];

/**
 * Curated ready-to-enable open-source PixelFX presets (zero manual code copy needed!).
 */
export const COMMUNITY_PIXELFX_PRESETS = [
  {
    id: "pfx_plasma_burst",
    name: "像素等离子爆冲",
    trigger: "等离子",
    phase: "dissipation" as VfxLifecyclePhase,
    paletteId: "elem_thunder",
    summary: "高对比亮核向外爆裂并附带锯齿脉冲电弧，适合科幻/能量炮命中消散。",
    tags: ["社区精选", "爆发", "科幻"],
    markdown: "# 像素等离子爆冲\n前 20% 极速膨胀并点亮 L6 亮核，中后期以极坐标旋转碎点与高频抖动消散。",
    code: "ctx.arc(64, 64, 24, 0, Math.PI * 2); // radial plasma burst with sin/cos easeOut"
  },
  {
    id: "pfx_arcade_fire_pillar",
    name: "复古街机烈焰柱",
    trigger: "火柱",
    phase: "process" as VfxLifecyclePhase,
    paletteId: "elem_fire",
    summary: "阶梯像素火焰升腾卷动，底部带灼热气浪底座与火星飞溅。",
    tags: ["社区精选", "火焰", "柱状"],
    markdown: "# 复古街机烈焰柱\n纵向分形噪声侵蚀边缘，底部保留宽厚热浪基座，顶部火星逐帧飘散。",
    code: "ctx.fillRect(48, 20, 32, 88); // vertical fire fbm noise particle rise"
  },
  {
    id: "pfx_geo_arc_ring",
    name: "极简几何聚能环",
    trigger: "聚能环",
    phase: "anticipation" as VfxLifecyclePhase,
    paletteId: "azure",
    summary: "利落的像素几何双圈向心收缩，配合脉冲锁点与交叉星芒起势。",
    tags: ["社区精选", "几何", "蓄力"],
    markdown: "# 极简几何聚能环\n外圈 L5 锐利细线向内坍缩，聚点瞬间叠加十字星芒预兆爆发。",
    code: "ctx.arc(64, 64, 34, 0, Math.PI * 2); // crisp geometric ring velocity trail"
  }
];

/**
 * Human-readable Chinese labels for physical audio presets (no raw English IDs in UI).
 */
export const AUDIO_RECIPE_LABELS_ZH: Record<string, string> = {
  steel_slash: "钢刃利斩",
  sword_swarm: "万剑鸣啸",
  lightning_strike: "天雷轰鸣",
  dielectric_spark: "电弧脆响",
  heavy_fist: "重拳破空",
  mach_whoosh: "高速风压",
  ground_shockwave: "震地气浪",
  arcane_rune: "奥术符文",
  fire_burst: "烈焰爆燃",
  ice_shatter: "寒冰碎裂",
  venom_fizz: "毒雾腐蚀",
  wind_gust: "疾风呼啸"
};
