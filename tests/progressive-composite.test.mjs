import test from "node:test";
import assert from "node:assert/strict";
import { replaceProgressiveNodesWithComposite } from "../vfx-studio/ui/src/utils/progressive-composite.js";

test("progressive nodes are replaced atomically while unrelated graph content survives", () => {
  const file = {
    graph: {
      nodes: [
        { id: "palette", type: "palette", x: 0, y: 0 },
        { id: "tmp-a", type: "body", x: 10, y: 10 },
        { id: "tmp-b", type: "body", x: 20, y: 20 },
        { id: "other", type: "body", x: 30, y: 30 }
      ],
      wires: [
        { id: "keep", from: "palette", to: "other", port: "palette" },
        { id: "drop-a", from: "palette", to: "tmp-a", port: "palette" },
        { id: "drop-b", from: "tmp-a", to: "tmp-b", port: "auto" }
      ]
    }
  };
  const composite = { id: "composite", type: "composite", x: 0, y: 0, data: { children: [] } };
  replaceProgressiveNodesWithComposite(file, new Set(["tmp-a", "tmp-b"]), composite, () => ({ x: 400, y: 120 }));
  assert.deepEqual(file.graph.nodes.map(n => n.id), ["palette", "other", "composite"]);
  assert.deepEqual(file.graph.wires.map(w => w.id), ["keep"]);
  assert.equal(composite.x, 400);
  assert.equal(composite.y, 120);
});

test("an empty or already committed progressive set never removes existing composite nodes", () => {
  const existing = { id: "existing-composite", type: "composite", x: 1, y: 2 };
  const next = { id: "next-composite", type: "composite", x: 0, y: 0 };
  const file = { graph: { nodes: [existing], wires: [] } };
  replaceProgressiveNodesWithComposite(file, [], next, () => ({ x: 8, y: 9 }));
  assert.deepEqual(file.graph.nodes, [existing, next]);
});
