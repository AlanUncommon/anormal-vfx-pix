/**
 * Atomically replaces only the current run's progressive nodes with its final
 * composite. Unrelated graph nodes and wires remain untouched.
 */
export function replaceProgressiveNodesWithComposite(file, progressiveNodeIds, compNode, locatePosition) {
  const ids = progressiveNodeIds instanceof Set ? progressiveNodeIds : new Set(progressiveNodeIds || []);
  file.graph.nodes = file.graph.nodes.filter(node => !ids.has(node.id));
  file.graph.wires = file.graph.wires.filter(wire => !ids.has(wire.from) && !ids.has(wire.to));
  const slot = locatePosition(file.graph.nodes, file.graph.wires);
  compNode.x = slot.x;
  compNode.y = slot.y;
  file.graph.nodes.push(compNode);
  return compNode;
}
