import test from "node:test";
import assert from "node:assert/strict";
import { clampDockMenuPosition, findFilePathInTree, resolveAvailableEffectName } from "../vfx-studio/ui/src/utils/left-dock-interactions.mjs";

test("blank canvas lookup finds the canonical root project without confusing nested files", () => {
  const entries = [
    { type: "folder", path: "nested", entries: [{ type: "file", path: "nested/空白画布.vfx.json" }] },
    { type: "file", path: "空白画布.vfx.json" }
  ];
  assert.equal(findFilePathInTree(entries, "空白画布.vfx.json"), "空白画布.vfx.json");
  assert.equal(findFilePathInTree(entries.slice(0, 1), "空白画布.vfx.json"), null);
});

test("blank canvas lookup supports nested host tree children", () => {
  const entries = [{ type: "folder", path: "folder", children: [{ type: "file", path: "folder/blank.vfx.json" }] }];
  assert.equal(findFilePathInTree(entries, "folder/blank.vfx.json"), "folder/blank.vfx.json");
});

test("context menu stays inside the left dock at its right and bottom edges", () => {
  const rect = { left: 0, top: 0, width: 260, height: 700 };
  const position = clampDockMenuPosition({ clientX: 252, clientY: 680, rect });
  assert.deepEqual(position, { x: 58, y: 444 });
  assert.ok(position.x + 196 <= rect.width - 6);
  assert.ok(position.y + 250 <= rect.height - 6);
});

test("context menu preserves local pointer coordinates and clamps small docks", () => {
  const rect = { left: 20, top: 40, width: 260, height: 700 };
  assert.deepEqual(clampDockMenuPosition({ clientX: 70, clientY: 200, rect }), { x: 50, y: 160 });
  assert.deepEqual(clampDockMenuPosition({ clientX: 0, clientY: 0, rect: { ...rect, width: 150, height: 180 } }), { x: 6, y: 6 });
});


test("new blank effects receive sequential suffixes without overwriting existing projects", () => {
  const entries = [
    { type: "file", path: "空白画布.vfx.json" },
    { type: "file", path: "空白画布_2.vfx.json" },
    { type: "file", path: "空白画布_4.vfx.json" }
  ];
  assert.deepEqual(resolveAvailableEffectName([], "", "空白画布"), { name: "空白画布", rel: "空白画布.vfx.json" });
  assert.deepEqual(resolveAvailableEffectName(entries, "", "空白画布"), { name: "空白画布_3", rel: "空白画布_3.vfx.json" });
});

test("automatic effect suffixes are scoped to their destination folder", () => {
  const entries = [{ type: "folder", path: "attacks", entries: [{ type: "file", path: "attacks/空白画布.vfx.json" }] }];
  assert.deepEqual(resolveAvailableEffectName(entries, "attacks", "空白画布"), { name: "空白画布_2", rel: "attacks/空白画布_2.vfx.json" });
  assert.deepEqual(resolveAvailableEffectName(entries, "", "空白画布"), { name: "空白画布", rel: "空白画布.vfx.json" });
});
