/**
 * 3D Mesh Builder for both:
 *   1. Real-time WebGL1 preview meshes (`buildLayerPreviewMeshes`, `buildSparkShardsPreviewMesh`)
 *   2. NetEase Bedrock parametric `poly_mesh` geometry (`buildBedrockPolyMeshGeo`)
 */
import { clamp, lerp } from "../core/math.js";
import { ArcCurve } from "../core/bezier.js";
import { buildRibbon, edgesAt } from "../core/ribbon.js";
import { sampleCatmullRom, sampleEllipsePoints } from "../core/custom-shape.js";
import { evalProjectilePoint, PROJECTILE_DEFAULTS } from "../core/projectile.js";
import { BEAM_DEFAULTS } from "../core/beam.js";
import { EMITTER_DEFAULTS } from "../core/emitter.js";

function rotX(v, rad) {
  const c = Math.cos(rad), s = Math.sin(rad);
  return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c];
}

function rotZ(v, rad) {
  const c = Math.cos(rad), s = Math.sin(rad);
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]];
}

function applyLayerTransform(pt, params, anchorType) {
  const pitch = ((params.tiltPitch || 0) * Math.PI) / 180;
  const roll = ((params.tiltRoll || 0) * Math.PI) / 180;
  let v = [pt[0], pt[1], pt[2]];
  if (anchorType === "ground" && !params.tiltPitch) {
    // Keep ground layers grounded cleanly unless tilted explicitly
    v = rotZ(v, roll);
  } else {
    v = rotX(v, pitch);
    v = rotZ(v, roll);
  }
  v[1] += params.elevation ?? 1.0;
  return v;
}

function applyNormalTransform(nrm, params, anchorType) {
  const pitch = ((params.tiltPitch || 0) * Math.PI) / 180;
  const roll = ((params.tiltRoll || 0) * Math.PI) / 180;
  let v = [nrm[0], nrm[1], nrm[2]];
  if (anchorType === "ground" && !params.tiltPitch) {
    v = rotZ(v, roll);
  } else {
    v = rotX(v, pitch);
    v = rotZ(v, roll);
  }
  return normalize3(v[0], v[1], v[2]);
}

function normalize3(x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

const VOLUMETRIC_MESH_MODES = new Set([
  "sphere",
  "dome",
  "cylinder",
  "beam3d",
  "projectile3d",
  "ground_ring",
  "orbit3d"
]);

export function isVolumetricMeshMode(mode) {
  return VOLUMETRIC_MESH_MODES.has(mode);
}

function createMeshAccumulator() {
  const pos = [];
  const norm = [];
  const uv = [];
  const extra = [];
  const idx = [];
  return {
    addVertex(p, n, u, v, slot = 0, kind = 0, edge = 0.5, seed = 0) {
      const id = pos.length / 3;
      pos.push(p[0], p[1], p[2]);
      norm.push(n[0], n[1], n[2]);
      uv.push(u, v);
      extra.push(slot, kind, edge, seed);
      return id;
    },
    addTri(a, b, c) {
      idx.push(a, b, c);
    },
    addQuad(a, b, c, d) {
      idx.push(a, b, c, a, c, d);
    },
    accumulateQuadNormal(ia, ib, ic, id) {
      const ax = pos[ia * 3], ay = pos[ia * 3 + 1], az = pos[ia * 3 + 2];
      const bx = pos[ib * 3], by = pos[ib * 3 + 1], bz = pos[ib * 3 + 2];
      const cx = pos[ic * 3], cy = pos[ic * 3 + 1], cz = pos[ic * 3 + 2];
      const dx = pos[id * 3], dy = pos[id * 3 + 1], dz = pos[id * 3 + 2];
      const e1x = cx - ax, e1y = cy - ay, e1z = cz - az;
      const e2x = bx - dx, e2y = by - dy, e2z = bz - dz;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const nrm = normalize3(nx, ny, nz);
      for (const vid of [ia, ib, ic, id]) {
        norm[vid * 3] += nrm[0];
        norm[vid * 3 + 1] += nrm[1];
        norm[vid * 3 + 2] += nrm[2];
      }
    },
    computeQuadNormal(ia, ib, ic) {
      const ax = pos[ia * 3], ay = pos[ia * 3 + 1], az = pos[ia * 3 + 2];
      const bx = pos[ib * 3], by = pos[ib * 3 + 1], bz = pos[ib * 3 + 2];
      const cx = pos[ic * 3], cy = pos[ic * 3 + 1], cz = pos[ic * 3 + 2];
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      return normalize3(
        e1y * e2z - e1z * e2y,
        e1z * e2x - e1x * e2z,
        e1x * e2y - e1y * e2x
      );
    },
    getPos(vid) {
      const i = vid * 3;
      return [pos[i], pos[i + 1], pos[i + 2]];
    },
    normalizeRange(startVid, endVid) {
      for (let v = startVid; v < endVid; v++) {
        const i = v * 3;
        const l = Math.hypot(norm[i], norm[i + 1], norm[i + 2]);
        if (l > 1e-6) {
          norm[i] /= l;
          norm[i + 1] /= l;
          norm[i + 2] /= l;
        } else {
          norm[i] = 0;
          norm[i + 1] = 0;
          norm[i + 2] = 1;
        }
      }
    },
    getVertexCount() {
      return pos.length / 3;
    },
    finish(meta = {}) {
      return {
        positions: new Float32Array(pos),
        normals: new Float32Array(norm),
        uvs: new Float32Array(uv),
        extras: new Float32Array(extra),
        indices: new Uint16Array(idx),
        vertexCount: pos.length / 3,
        indexCount: idx.length,
        ...meta
      };
    }
  };
}

function stagePtToWorld(sx, sy, scale, depthZ = 0, isGround = false) {
  const nx = (sx - 64) / 64;
  const ny = (64 - sy) / 64;
  const half = scale * 0.55;
  if (isGround) {
    return [nx * half, depthZ, -ny * half];
  }
  return [nx * half, ny * half, depthZ];
}

function buildRibbon3dStrip(acc, geom, params, anchorType, slot = 0, zCurvature = 0.38) {
  const rb = buildRibbon(geom);
  const scale = params.scaleBlocks || 3.4;
  const isGround = anchorType === "ground" || params.meshMode === "ground_ring";
  const segs = 64;
  const baseV = acc.positionsLen ? acc.positionsLen() : 0;
  const rows = [];

  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    const e = edgesAt(rb, s, 1.0);
    // Add natural 3D crescent curvature along Z so slashes wrap around caster/target in 3D
    const arcDepth = Math.sin(s * Math.PI) * scale * zCurvature * (isGround ? 0.08 : 1.0);
    const pInRaw = stagePtToWorld(e.ix, e.iy, scale, arcDepth - 0.08 * scale, isGround);
    const pMidRaw = stagePtToWorld((e.ix + e.ox) * 0.5, (e.iy + e.oy) * 0.5, scale, arcDepth + 0.05 * scale, isGround);
    const pOutRaw = stagePtToWorld(e.ox, e.oy, scale, arcDepth, isGround);

    const pIn = applyLayerTransform(pInRaw, params, anchorType);
    const pMid = applyLayerTransform(pMidRaw, params, anchorType);
    const pOut = applyLayerTransform(pOutRaw, params, anchorType);
    const nrm = isGround ? [0, 1, 0] : normalize3(0, 0.25, 1);

    const v0 = acc.addVertex(pIn, nrm, s, 0.0, slot, 0, 0.0, 0.0);
    const v1 = acc.addVertex(pMid, nrm, s, 0.5, slot, 0, 0.5, 0.0);
    const v2 = acc.addVertex(pOut, nrm, s, 1.0, slot, 0, 1.0, 0.0);
    rows.push([v0, v1, v2]);
  }
  for (let i = 0; i < segs; i++) {
    acc.addQuad(rows[i][0], rows[i + 1][0], rows[i + 1][1], rows[i][1]);
    acc.addQuad(rows[i][1], rows[i + 1][1], rows[i + 1][2], rows[i][2]);
  }
  return baseV;
}

function buildSphereOrDome(acc, radius, rings, segs, params, anchorType, kind = 3, isDome = false, flattenY = 1.0) {
  const rows = [];
  const phiMax = isDome ? Math.PI * 0.5 : Math.PI;
  for (let r = 0; r <= rings; r++) {
    const v = r / rings;
    const phi = v * phiMax;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    const ringIdx = [];
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const theta = u * Math.PI * 2;
      const lx = sinP * Math.cos(theta) * radius;
      const ly = cosP * radius * flattenY;
      const lz = sinP * Math.sin(theta) * radius;
      const p = applyLayerTransform([lx, ly, lz], params, anchorType);
      const n = normalize3(lx, ly / Math.max(0.15, flattenY), lz);
      ringIdx.push(acc.addVertex(p, n, u, v, 0, kind, sinP, 0.0));
    }
    rows.push(ringIdx);
  }
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      acc.addQuad(rows[r][s], rows[r + 1][s], rows[r + 1][s + 1], rows[r][s + 1]);
    }
  }
}

function buildCylinderTube(acc, p0, p1, r0, r1, rings, segs, params, anchorType, kind = 0, twist = 0) {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
  const fwd = normalize3(dx, dy, dz);
  const ref = Math.abs(fwd[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const right = normalize3(
    fwd[1] * ref[2] - fwd[2] * ref[1],
    fwd[2] * ref[0] - fwd[0] * ref[2],
    fwd[0] * ref[1] - fwd[1] * ref[0]
  );
  const up = [
    right[1] * fwd[2] - right[2] * fwd[1],
    right[2] * fwd[0] - right[0] * fwd[2],
    right[0] * fwd[1] - right[1] * fwd[0]
  ];
  const rows = [];
  for (let i = 0; i <= rings; i++) {
    const s = i / rings;
    const rad = lerp(r0, r1, s);
    const cx = lerp(p0[0], p1[0], s);
    const cy = lerp(p0[1], p1[1], s);
    const cz = lerp(p0[2], p1[2], s);
    const ring = [];
    for (let j = 0; j <= segs; j++) {
      const w = j / segs;
      const ang = w * Math.PI * 2 + s * twist;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const nx = right[0] * ca + up[0] * sa;
      const ny = right[1] * ca + up[1] * sa;
      const nz = right[2] * ca + up[2] * sa;
      const p = applyLayerTransform([cx + nx * rad, cy + ny * rad, cz + nz * rad], params, anchorType);
      ring.push(acc.addVertex(p, [nx, ny, nz], s, w, 0, kind, 1.0, 0.0));
    }
    rows.push(ring);
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      acc.addQuad(rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]);
    }
  }
}

function buildGroundDisc(acc, rx, rz, rings, segs, params, anchorType, kind = 0) {
  const rows = [];
  for (let r = 0; r <= rings; r++) {
    const radFrac = r / rings;
    const ring = [];
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const a = u * Math.PI * 2;
      const p = applyLayerTransform([Math.cos(a) * rx * radFrac, 0.03, Math.sin(a) * rz * radFrac], params, anchorType);
      // Encode planar UV in [0..1] for radial SDF shaders (sigil / pool)
      const uvU = 0.5 + 0.5 * Math.cos(a) * radFrac;
      const uvV = 0.5 + 0.5 * Math.sin(a) * radFrac;
      ring.push(acc.addVertex(p, [0, 1, 0], uvU, uvV, 0, kind, radFrac, 0.0));
    }
    rows.push(ring);
  }
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      acc.addQuad(rows[r][s], rows[r + 1][s], rows[r + 1][s + 1], rows[r][s + 1]);
    }
  }
}

function evalSculptedSurface(u, v, offsetN, scale, params, anchorType, mode, stage = null) {
  const aspectX = clamp(stage?.aspectX ?? 1.0, 0.45, 2.2);
  const aspectY = clamp(stage?.aspectY ?? 1.0, 0.45, 2.2);
  const half = scale * 0.56;
  const halfX = half * aspectX;
  const halfY = half * aspectY;
  const nx = u * 2.0 - 1.0;
  const ny = 1.0 - 2.0 * v;
  const curv = clamp(params.curvature ?? 0.55, 0.0, 1.2);

  let basePt;
  let baseNorm;

  if (mode === "cone60") {
    const az = nx * (Math.PI / 6) * Math.max(0.45, curv);
    const dist = (0.18 + (1.0 - v) * 0.96) * scale * 0.65;
    const rCone = dist * 0.58 * aspectX;
    basePt = [Math.sin(az) * rCone, ny * halfY * (0.28 + 0.72 * (1.0 - v)), Math.cos(az) * dist - scale * 0.25];
    baseNorm = normalize3(Math.sin(az), 0.35, Math.cos(az));
  } else if (mode === "rupture") {
    const jag = Math.sin(nx * 14.0) * scale * 0.045 * curv;
    if (ny < 0.0) {
      basePt = [nx * halfX + jag, 0.05, -ny * halfY * 0.85 + jag];
      baseNorm = [0, 1, 0];
    } else {
      basePt = [nx * halfX + jag, ny * halfY * 1.15, jag];
      baseNorm = normalize3(Math.sin(nx * 6.0) * 0.2, 0.25, 1.0);
    }
  } else if (mode === "wave_crest") {
    const crest = Math.max(0, ny) * Math.max(0, ny);
    const curlZ = crest * scale * 0.48 * curv + Math.cos(nx * 1.1 * curv) * scale * 0.16 * curv;
    const curlY = ny * halfY - crest * scale * 0.14 * curv * aspectY;
    basePt = [nx * halfX * 1.05, curlY, curlZ];
    baseNorm = normalize3(nx * 0.2, 0.35 + crest * 0.4, 1.0);
  } else if (mode === "relief3d" || curv <= 0.02) {
    basePt = [nx * halfX, ny * halfY, 0.0];
    baseNorm = [0, 0, 1];
  } else {
    const maxAng = 1.28 * curv;
    const ang = nx * maxAng;
    const sinMax = Math.max(0.22, Math.sin(maxAng));
    const px = (Math.sin(ang) / sinMax) * halfX * 0.98;
    const pz = (Math.cos(ang) - 0.56) * halfX * 0.82 * curv;
    const py = ny * halfY + (1.0 - nx * nx) * scale * 0.06 * curv;
    basePt = [px, py, pz];
    baseNorm = normalize3(Math.sin(ang), ny * 0.14, Math.cos(ang));
  }

  const pt = [
    basePt[0] + baseNorm[0] * offsetN,
    basePt[1] + baseNorm[1] * offsetN,
    basePt[2] + baseNorm[2] * offsetN
  ];
  return {
    pos: applyLayerTransform(pt, params, anchorType),
    norm: applyNormalTransform(baseNorm, params, anchorType)
  };
}

/**
 * True Watertight 3D Sculpted Voxel Solid (kind = 5) built directly from a rendered RGBA pixel frame.
 * Eliminates floating/stacked slice gaps by constructing shared beveled Front/Back shells + 100% closed perimeter side-walls.
 */
export function buildVoxelSolidFromFrame(rgba, width, height, layer, scene) {
  if (!rgba || width <= 0 || height <= 0) return null;
  const alphaThr = 24;

  let occupiedPx = 0;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] >= alphaThr) occupiedPx++;
  }
  if (occupiedPx === 0) return null;

  let step = Math.max(1, Math.ceil(Math.max(width, height) / 128));
  while (occupiedPx / (step * step) > 3600) {
    step++;
  }

  const buildGrid = s => {
    const gw = Math.max(1, Math.ceil(width / s));
    const gh = Math.max(1, Math.ceil(height / s));
    const occ = new Uint8Array(gw * gh);
    const lum = new Float32Array(gw * gh);
    for (let cy = 0; cy < gh; cy++) {
      const y0 = cy * s;
      const y1 = Math.min(height, y0 + s);
      for (let cx = 0; cx < gw; cx++) {
        const x0 = cx * s;
        const x1 = Math.min(width, x0 + s);
        let bestA = -1;
        let bestL = 0;
        for (let py = y0; py < y1; py++) {
          for (let px = x0; px < x1; px++) {
            const off = (py * width + px) * 4;
            const a = rgba[off + 3];
            if (a > bestA) {
              bestA = a;
              bestL = (rgba[off] * 0.299 + rgba[off + 1] * 0.587 + rgba[off + 2] * 0.114) / 255;
            }
          }
        }
        const ci = cy * gw + cx;
        if (bestA >= alphaThr) {
          occ[ci] = 1;
          lum[ci] = bestL;
        }
      }
    }
    let sideEdges = 0;
    let occCount = 0;
    for (let cy = 0; cy < gh; cy++) {
      for (let cx = 0; cx < gw; cx++) {
        const ci = cy * gw + cx;
        if (!occ[ci]) continue;
        occCount++;
        if (cx === 0 || !occ[ci - 1]) sideEdges++;
        if (cx === gw - 1 || !occ[ci + 1]) sideEdges++;
        if (cy === 0 || !occ[ci - gw]) sideEdges++;
        if (cy === gh - 1 || !occ[ci + gw]) sideEdges++;
      }
    }
    return { gw, gh, occ, lum, occCount, sideEdges };
  };

  let grid = buildGrid(step);
  // Extra guard so worst-case noisy checkerboard frames never exceed WebGL1 Uint16 vertex limit (65,535)
  while (grid.occCount > 0 && grid.occCount * 8 + grid.sideEdges * 4 > 61000 && step < Math.max(width, height)) {
    step++;
    grid = buildGrid(step);
  }
  const { gw, gh, occ, lum } = grid;
  if (grid.occCount === 0) return null;

  // 2-pass Manhattan interior distance-to-edge transform
  const dist = new Uint16Array(gw * gh);
  const INF = 65535;
  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      const ci = cy * gw + cx;
      if (!occ[ci]) {
        dist[ci] = 0;
      } else {
        const left = cx > 0 ? dist[ci - 1] : 0;
        const up = cy > 0 ? dist[ci - gw] : 0;
        dist[ci] = Math.min(INF, Math.min(left, up) + 1);
      }
    }
  }
  let maxDist = 1;
  for (let cy = gh - 1; cy >= 0; cy--) {
    for (let cx = gw - 1; cx >= 0; cx--) {
      const ci = cy * gw + cx;
      if (!occ[ci]) continue;
      const right = cx < gw - 1 ? dist[ci + 1] : 0;
      const down = cy < gh - 1 ? dist[ci + gw] : 0;
      const d = Math.min(dist[ci], Math.min(right, down) + 1);
      dist[ci] = d;
      if (d > maxDist) maxDist = d;
    }
  }

  const params = layer?.mcShader?.params || {};
  const scale = params.scaleBlocks || 3.4;
  const anchorType = scene?.anchorType || "weapon";
  const mode = layer?.meshMode || "ribbon3d";
  const extrude = clamp(params.extrudeDepth ?? 0.05, 0.005, 0.30);
  const baseHalfThick = scale * extrude * 0.5;
  const normCap = clamp(maxDist, 2, 12);
  const isRelief = mode === "relief3d";
  const edgeFloor = isRelief ? 0.16 : 0.07;
  const coreBase = isRelief ? 0.18 : 0.09;
  const bevelExp = isRelief ? 0.65 : 0.85;
  const minEdgeHalf = Math.min(baseHalfThick * 0.45, Math.max(0.001, edgeFloor * baseHalfThick));

  const thickCell = new Float32Array(gw * gh);
  const dNormCell = new Float32Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) {
    if (!occ[i]) continue;
    const dNorm = clamp(dist[i] / normCap, 0.0, 1.0);
    dNormCell[i] = dNorm;
    thickCell[i] = baseHalfThick * (coreBase + (1.0 - coreBase) * Math.pow(dNorm, bevelExp) * (0.68 + 0.32 * lum[i]));
  }

  const vw = gw + 1;
  const vh = gh + 1;
  const frontVids = new Int32Array(vw * vh).fill(-1);
  const backVids = new Int32Array(vw * vh).fill(-1);
  const acc = createMeshAccumulator();

  for (let vy = 0; vy < vh; vy++) {
    const v = vy / gh;
    for (let vx = 0; vx < vw; vx++) {
      let occAdj = 0;
      let tSum = 0;
      let dSum = 0;
      const adjCoords = [
        [vx - 1, vy - 1],
        [vx, vy - 1],
        [vx - 1, vy],
        [vx, vy]
      ];
      for (let k = 0; k < 4; k++) {
        const acx = adjCoords[k][0];
        const acy = adjCoords[k][1];
        if (acx >= 0 && acx < gw && acy >= 0 && acy < gh) {
          const aci = acy * gw + acx;
          if (occ[aci]) {
            occAdj++;
            tSum += thickCell[aci];
            dSum += dNormCell[aci];
          }
        }
      }
      if (occAdj === 0) continue;

      const isInterior = occAdj === 4;
      const cThick = isInterior ? tSum / 4 : minEdgeHalf;
      const bevelNorm = isInterior ? dSum / 4 : 0.08;
      const u = vx / gw;
      const vi = vy * vw + vx;
      const evFront = evalSculptedSurface(u, v, cThick, scale, params, anchorType, mode, scene?.stage);
      const evBack = evalSculptedSurface(u, v, -cThick, scale, params, anchorType, mode, scene?.stage);
      frontVids[vi] = acc.addVertex(evFront.pos, [0, 0, 0], u, v, 0, 5, 0, bevelNorm);
      backVids[vi] = acc.addVertex(evBack.pos, [0, 0, 0], u, v, 0, 5, 0, bevelNorm);
    }
  }

  const shellVertCount = acc.getVertexCount();

  // Emit Front & Back quads with exact outward CCW winding + accumulate smooth sculpted bevel normals
  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      const ci = cy * gw + cx;
      if (!occ[ci]) continue;
      const v00 = cy * vw + cx;
      const v10 = cy * vw + (cx + 1);
      const v01 = (cy + 1) * vw + cx;
      const v11 = (cy + 1) * vw + (cx + 1);

      const f00 = frontVids[v00], f10 = frontVids[v10], f01 = frontVids[v01], f11 = frontVids[v11];
      const b00 = backVids[v00], b10 = backVids[v10], b01 = backVids[v01], b11 = backVids[v11];

      acc.addQuad(f00, f01, f11, f10);
      acc.accumulateQuadNormal(f00, f01, f11, f10);

      acc.addQuad(b00, b10, b11, b01);
      acc.accumulateQuadNormal(b00, b10, b11, b01);
    }
  }
  acc.normalizeRange(0, shellVertCount);

  // Emit 100% watertight Perimeter Side-Wall Quads with flat outward normals & exact pixel-center UV
  let sideWallQuads = 0;
  const emitSideWall = (ia, ib, ic, id, uMid, vMid) => {
    const nrm = acc.computeQuadNormal(ia, ib, ic);
    const w0 = acc.addVertex(acc.getPos(ia), nrm, uMid, vMid, 0, 5, 1, 0.15);
    const w1 = acc.addVertex(acc.getPos(ib), nrm, uMid, vMid, 0, 5, 1, 0.15);
    const w2 = acc.addVertex(acc.getPos(ic), nrm, uMid, vMid, 0, 5, 1, 0.15);
    const w3 = acc.addVertex(acc.getPos(id), nrm, uMid, vMid, 0, 5, 1, 0.15);
    acc.addQuad(w0, w1, w2, w3);
    sideWallQuads++;
  };

  for (let cy = 0; cy < gh; cy++) {
    const vMid = (cy + 0.5) / gh;
    for (let cx = 0; cx < gw; cx++) {
      const ci = cy * gw + cx;
      if (!occ[ci]) continue;
      const uMid = (cx + 0.5) / gw;
      const v00 = cy * vw + cx;
      const v10 = cy * vw + (cx + 1);
      const v01 = (cy + 1) * vw + cx;
      const v11 = (cy + 1) * vw + (cx + 1);

      const f00 = frontVids[v00], f10 = frontVids[v10], f01 = frontVids[v01], f11 = frontVids[v11];
      const b00 = backVids[v00], b10 = backVids[v10], b01 = backVids[v01], b11 = backVids[v11];

      if (cx === 0 || !occ[ci - 1]) emitSideWall(b00, b01, f01, f00, uMid, vMid);
      if (cx === gw - 1 || !occ[ci + 1]) emitSideWall(f10, f11, b11, b10, uMid, vMid);
      if (cy === 0 || !occ[ci - gw]) emitSideWall(b00, f00, f10, b10, uMid, vMid);
      if (cy === gh - 1 || !occ[ci + gw]) emitSideWall(f01, b01, b11, f11, uMid, vMid);
    }
  }

  return acc.finish({ mode, voxelSolid: true, sideWallQuads, step, gridW: gw, gridH: gh });
}

/**
 * True 360° Closed Volumetric 3D Surfaces (kind = 6) for sphere / dome / cylinder / beam3d / projectile3d / ground_ring / orbit3d.
 * Zero slice-stacking and zero crossed flat cards; seamlessly UV-mapped onto the animated pixel frame.
 */
export function buildVolumetric3dMesh(layer, scene) {
  const params = layer?.mcShader?.params || {};
  const scale = params.scaleBlocks || 3.4;
  const anchorType = scene?.anchorType || "weapon";
  const mode = layer?.meshMode || "sphere";
  const aspectX = clamp(scene?.stage?.aspectX ?? 1.0, 0.45, 2.2);
  const aspectY = clamp(scene?.stage?.aspectY ?? 1.0, 0.45, 2.2);
  const half = scale * 0.56;
  const halfX = half * aspectX;
  const halfY = half * aspectY;
  const acc = createMeshAccumulator();

  const emitVertex = (pt, nrm, u, v, edgeMask = 0.0, bevel = 0.5) => {
    const p = applyLayerTransform(pt, params, anchorType);
    const n = applyNormalTransform(nrm, params, anchorType);
    return acc.addVertex(p, n, u, v, 0, 6, edgeMask, bevel);
  };

  if (mode === "sphere") {
    const rings = 20, segs = 28;
    const rx = halfX * 0.85, ry = halfY * 0.85, rz = halfX * 0.85;
    const rows = [];
    for (let r = 0; r <= rings; r++) {
      const v = r / rings;
      const phi = v * Math.PI;
      const sinP = Math.sin(phi), cosP = Math.cos(phi);
      const ring = [];
      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const theta = u * Math.PI * 2;
        const lx = sinP * Math.cos(theta) * rx;
        const ly = cosP * ry;
        const lz = sinP * Math.sin(theta) * rz;
        ring.push(emitVertex([lx, ly, lz], normalize3(lx / rx, ly / ry, lz / rz), u, v, sinP, sinP));
      }
      rows.push(ring);
    }
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        acc.addQuad(rows[r][s], rows[r + 1][s], rows[r + 1][s + 1], rows[r][s + 1]);
      }
    }
    return acc.finish({ mode, volumetric3d: true });
  }

  if (mode === "dome") {
    const domeParams = params.elevation !== undefined ? params : { ...params, elevation: 0.05 };
    const domeElev = domeParams.elevation ?? 0.05;
    const pSave = { ...params, elevation: domeElev };
    const emitDomeV = (pt, nrm, u, v, edgeMask = 0.0, bevel = 0.5) =>
      acc.addVertex(applyLayerTransform(pt, pSave, anchorType), applyNormalTransform(nrm, pSave, anchorType), u, v, 0, 6, edgeMask, bevel);

    const rings = 16, segs = 32;
    const rx = halfX * 1.05, ry = halfY * 0.92, rz = halfX * 1.05;
    const rows = [];
    for (let r = 0; r <= rings; r++) {
      const rf = r / rings;
      const phi = rf * Math.PI * 0.5;
      const sinP = Math.sin(phi), cosP = Math.cos(phi);
      const ring = [];
      for (let s = 0; s <= segs; s++) {
        const sf = s / segs;
        const theta = sf * Math.PI * 2;
        const ct = Math.cos(theta), st = Math.sin(theta);
        const lx = sinP * ct * rx;
        const ly = cosP * ry;
        const lz = sinP * st * rz;
        const u = clamp(0.5 + 0.5 * sinP * ct, 0.002, 0.998);
        const v = clamp(0.5 + 0.5 * sinP * st, 0.002, 0.998);
        ring.push(emitDomeV([lx, ly, lz], normalize3(lx / rx, ly / ry, lz / rz), u, v, sinP, cosP));
      }
      rows.push(ring);
    }
    // Beveled base skirt for closed dome silhouette
    const skirtRow = [];
    for (let s = 0; s <= segs; s++) {
      const sf = s / segs;
      const theta = sf * Math.PI * 2;
      const ct = Math.cos(theta), st = Math.sin(theta);
      const u = clamp(0.5 + 0.5 * ct, 0.002, 0.998);
      const v = clamp(0.5 + 0.5 * st, 0.002, 0.998);
      skirtRow.push(emitDomeV([ct * rx * 0.98, -0.02, st * rz * 0.98], normalize3(ct, -0.4, st), u, v, 1.0, 0.1));
    }
    rows.push(skirtRow);
    for (let r = 0; r < rows.length - 1; r++) {
      for (let s = 0; s < segs; s++) {
        acc.addQuad(rows[r][s], rows[r + 1][s], rows[r + 1][s + 1], rows[r][s + 1]);
      }
    }
    return acc.finish({ mode, volumetric3d: true });
  }

  if (mode === "cylinder") {
    const rings = 16, segs = 32;
    const rad = scale * 0.42 * aspectX;
    const rows = [];
    for (let r = 0; r <= rings; r++) {
      const v = r / rings;
      const ny = 1.0 - 2.0 * v;
      const taper = 0.88 + 0.22 * (1.0 - v);
      const ring = [];
      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const theta = u * Math.PI * 2;
        const ct = Math.cos(theta), st = Math.sin(theta);
        ring.push(emitVertex([ct * rad * taper, ny * halfY, st * rad * taper], [ct, 0.08, st], u, v, 0.5, 1.0));
      }
      rows.push(ring);
    }
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        acc.addQuad(rows[r][s], rows[r + 1][s], rows[r + 1][s + 1], rows[r][s + 1]);
      }
    }
    return acc.finish({ mode, volumetric3d: true });
  }

  if (mode === "beam3d") {
    const cfg = { ...BEAM_DEFAULTS, ...(layer?.data || {}) };
    const reach = scale * 1.45 * aspectX;
    const rad = clamp((cfg.width || 14) / 28, 0.14, 0.75) * (scale / 3.4) * aspectY;
    const z0 = -reach * 0.45;
    const z1 = reach * 0.55;
    const emitBeamTube = (rStart, rEnd, rings, segs, edgeVal) => {
      const rows = [];
      for (let i = 0; i <= rings; i++) {
        const u = i / rings;
        const z = lerp(z0, z1, u);
        const radCur = lerp(rStart, rEnd, u);
        const ring = [];
        for (let j = 0; j <= segs; j++) {
          const theta = (j / segs) * Math.PI * 2;
          const ct = Math.cos(theta), st = Math.sin(theta);
          const vUv = clamp(0.5 + 0.42 * st, 0.01, 0.99);
          ring.push(emitVertex([ct * radCur, st * radCur, z], [ct, st, 0], u, vUv, edgeVal, 1.0));
        }
        rows.push(ring);
      }
      for (let i = 0; i < rings; i++) {
        for (let j = 0; j < segs; j++) {
          acc.addQuad(rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]);
        }
      }
    };
    emitBeamTube(rad * 0.95, rad * 1.08, 24, 20, 0.2);
    emitBeamTube(rad * 0.44, rad * 0.48, 16, 12, 0.9);
    // Muzzle gather sphere at z0
    const mRows = [];
    for (let r = 0; r <= 8; r++) {
      const phi = (r / 8) * Math.PI;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const ring = [];
      for (let s = 0; s <= 14; s++) {
        const th = (s / 14) * Math.PI * 2;
        const nx = sp * Math.cos(th), ny = cp, nz = sp * Math.sin(th);
        ring.push(emitVertex([nx * rad * 1.15, ny * rad * 1.15, z0 + nz * rad * 1.15], [nx, ny, nz], 0.12, 0.5 + 0.35 * ny, 0.85, 1.0));
      }
      mRows.push(ring);
    }
    for (let r = 0; r < 8; r++) {
      for (let s = 0; s < 14; s++) acc.addQuad(mRows[r][s], mRows[r + 1][s], mRows[r + 1][s + 1], mRows[r][s + 1]);
    }
    // Impact flare cone at z1
    const cRows = [];
    for (let r = 0; r <= 3; r++) {
      const f = r / 3;
      const cz = lerp(z1 - rad * 0.5, z1 + rad * 0.4, f);
      const cr = lerp(rad * 1.8, rad * 0.15, f);
      const ring = [];
      for (let s = 0; s <= 18; s++) {
        const th = (s / 18) * Math.PI * 2;
        const ct = Math.cos(th), st = Math.sin(th);
        ring.push(emitVertex([ct * cr, st * cr, cz], normalize3(ct, st, 0.6), 0.92, clamp(0.5 + 0.42 * st, 0.01, 0.99), 0.85, 1.0));
      }
      cRows.push(ring);
    }
    for (let r = 0; r < 3; r++) {
      for (let s = 0; s < 18; s++) acc.addQuad(cRows[r][s], cRows[r + 1][s], cRows[r + 1][s + 1], cRows[r][s + 1]);
    }
    return acc.finish({ mode, volumetric3d: true });
  }

  if (mode === "projectile3d") {
    const cfg = { ...PROJECTILE_DEFAULTS, ...(layer?.data || {}) };
    const reach = scale * 1.45 * aspectX;
    const z0 = -reach * 0.48;
    const z1 = reach * 0.45;
    const rHead = clamp((cfg.headRadius || 6) / 14, 0.14, 0.6) * (scale / 3.2) * aspectY;
    const rings = 24, segs = 18;
    const rows = [];
    for (let i = 0; i <= rings; i++) {
      const u = i / rings;
      const z = lerp(z0, z1, u);
      const radCur = Math.max(0.02, rHead * Math.pow(u, 0.65));
      const ring = [];
      for (let j = 0; j <= segs; j++) {
        const theta = (j / segs) * Math.PI * 2;
        const ct = Math.cos(theta), st = Math.sin(theta);
        const vUv = clamp(0.5 + 0.42 * st, 0.01, 0.99);
        ring.push(emitVertex([ct * radCur, st * radCur, z], normalize3(ct, st, -0.25), u, vUv, u, u));
      }
      rows.push(ring);
    }
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < segs; j++) acc.addQuad(rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]);
    }
    // Sculpted closed 3D warhead sphere at z1
    const hRows = [];
    for (let r = 0; r <= 14; r++) {
      const phi = (r / 14) * Math.PI;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const ring = [];
      for (let s = 0; s <= 18; s++) {
        const th = (s / 18) * Math.PI * 2;
        const nx = sp * Math.cos(th), ny = cp, nz = sp * Math.sin(th);
        ring.push(emitVertex([nx * rHead * 1.15, ny * rHead * 1.15, z1 + nz * rHead * 1.15], [nx, ny, nz], 0.88, clamp(0.5 + 0.42 * ny, 0.01, 0.99), 1.0, 1.0));
      }
      hRows.push(ring);
    }
    for (let r = 0; r < 14; r++) {
      for (let s = 0; s < 18; s++) acc.addQuad(hRows[r][s], hRows[r + 1][s], hRows[r + 1][s + 1], hRows[r][s + 1]);
    }
    return acc.finish({ mode, volumetric3d: true });
  }

  if (mode === "ground_ring") {
    const gParams = params.elevation !== undefined ? params : { ...params, elevation: 0.04 };
    const emitG = (pt, nrm, u, v, edgeMask, bevel) =>
      acc.addVertex(applyLayerTransform(pt, gParams, anchorType), applyNormalTransform(nrm, gParams, anchorType), u, v, 0, 6, edgeMask, bevel);
    const rings = 12, segs = 32;
    const rx = halfX * 1.08, rz = halfY * 1.08;
    const lipH = scale * 0.05;
    const rows = [];
    for (let r = 0; r <= rings; r++) {
      const rf = r / rings;
      const ring = [];
      for (let s = 0; s <= segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const lipBump = rf > 0.85 ? Math.sin(((rf - 0.85) / 0.15) * Math.PI) * lipH : 0;
        const uvU = clamp(0.5 + 0.5 * ca * rf, 0.002, 0.998);
        const uvV = clamp(0.5 + 0.5 * sa * rf, 0.002, 0.998);
        const nrm = rf > 0.9 ? normalize3(ca * 0.4, 1.0, sa * 0.4) : [0, 1, 0];
        ring.push(emitG([ca * rx * rf, 0.04 + lipBump, sa * rz * rf], nrm, uvU, uvV, rf, lipBump > 0 ? 1.0 : 0.4));
      }
      rows.push(ring);
    }
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) acc.addQuad(rows[r][s], rows[r + 1][s], rows[r + 1][s + 1], rows[r][s + 1]);
    }
    return acc.finish({ mode, volumetric3d: true });
  }

  // orbit3d: closed 360° tilted 3D orbital torus/band around caster
  const majSegs = 48, minSegs = 10;
  const R = halfX * 0.92;
  const rTube = scale * 0.14;
  const rows = [];
  for (let i = 0; i <= majSegs; i++) {
    const u = i / majSegs;
    const a = u * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const tiltY = Math.sin(a * 2.0) * scale * 0.12;
    const ring = [];
    for (let j = 0; j <= minSegs; j++) {
      const phi = (j / minSegs) * Math.PI * 2;
      const cp = Math.cos(phi), sp = Math.sin(phi);
      const rad = R + cp * rTube;
      const lx = ca * rad;
      const ly = tiltY + sp * rTube;
      const lz = sa * rad;
      const n = normalize3(ca * cp, sp, sa * cp);
      ring.push(emitVertex([lx, ly, lz], n, u, clamp(0.5 + 0.45 * sp, 0.01, 0.99), Math.abs(cp), 0.7));
    }
    rows.push(ring);
  }
  for (let i = 0; i < majSegs; i++) {
    for (let j = 0; j < minSegs; j++) acc.addQuad(rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]);
  }
  return acc.finish({ mode: "orbit3d", volumetric3d: true });
}

function buildClosedLenticularFallbackMesh(acc, scale, params, anchorType, mode, stage = null) {
  const segsU = 16, segsV = 16;
  const extrude = clamp(params.extrudeDepth ?? 0.05, 0.005, 0.30);
  const halfThick = scale * extrude * 0.5;
  const vw = segsU + 1, vh = segsV + 1;
  const frontVids = new Int32Array(vw * vh);
  const backVids = new Int32Array(vw * vh);

  for (let r = 0; r <= segsV; r++) {
    const v = r / segsV;
    const sv = Math.sin(v * Math.PI);
    for (let c = 0; c <= segsU; c++) {
      const u = c / segsU;
      const bevel = 0.08 + 0.92 * Math.sin(u * Math.PI) * sv;
      const off = halfThick * bevel;
      const vi = r * vw + c;
      const evF = evalSculptedSurface(u, v, off, scale, params, anchorType, mode, stage);
      const evB = evalSculptedSurface(u, v, -off, scale, params, anchorType, mode, stage);
      frontVids[vi] = acc.addVertex(evF.pos, evF.norm, u, v, 0, 5, 0, bevel);
      backVids[vi] = acc.addVertex(evB.pos, [-evB.norm[0], -evB.norm[1], -evB.norm[2]], u, v, 0, 5, 0, bevel);
    }
  }
  for (let r = 0; r < segsV; r++) {
    for (let c = 0; c < segsU; c++) {
      const v00 = r * vw + c, v10 = v00 + 1, v01 = v00 + vw, v11 = v01 + 1;
      acc.addQuad(frontVids[v00], frontVids[v01], frontVids[v11], frontVids[v10]);
      acc.addQuad(backVids[v00], backVids[v10], backVids[v11], backVids[v01]);
    }
  }
  const seal = (ia, ib, ic, id, u, v) => {
    const nrm = acc.computeQuadNormal(ia, ib, ic);
    const w0 = acc.addVertex(acc.getPos(ia), nrm, u, v, 0, 5, 1, 0.2);
    const w1 = acc.addVertex(acc.getPos(ib), nrm, u, v, 0, 5, 1, 0.2);
    const w2 = acc.addVertex(acc.getPos(ic), nrm, u, v, 0, 5, 1, 0.2);
    const w3 = acc.addVertex(acc.getPos(id), nrm, u, v, 0, 5, 1, 0.2);
    acc.addQuad(w0, w1, w2, w3);
  };
  for (let c = 0; c < segsU; c++) {
    const uMid = (c + 0.5) / segsU;
    // Top row (r = 0) & bottom row (r = segsV)
    seal(backVids[c], frontVids[c], frontVids[c + 1], backVids[c + 1], uMid, 0.02);
    const bRow = segsV * vw;
    seal(frontVids[bRow + c], backVids[bRow + c], backVids[bRow + c + 1], frontVids[bRow + c + 1], uMid, 0.98);
  }
  for (let r = 0; r < segsV; r++) {
    const vMid = (r + 0.5) / segsV;
    const r0 = r * vw, r1 = (r + 1) * vw;
    seal(backVids[r0], backVids[r1], frontVids[r1], frontVids[r0], 0.02, vMid);
    seal(frontVids[r0 + segsU], frontVids[r1 + segsU], backVids[r1 + segsU], backVids[r0 + segsU], 0.98, vMid);
  }
  return acc.finish({ mode, voxelSolid: true });
}

export function buildLayerPreviewMeshes(layer, scene, opts = {}) {
  const params = layer.mcShader.params;
  const scale = params.scaleBlocks || 3.4;
  const anchorType = scene.anchorType || "weapon";
  const mode = layer.meshMode;
  const acc = createMeshAccumulator();

  if (!opts.proceduralOnly) {
    if (isVolumetricMeshMode(mode)) {
      return buildVolumetric3dMesh(layer, scene);
    }
    return buildClosedLenticularFallbackMesh(acc, scale, params, anchorType, mode, scene?.stage);
  }

  if (mode === "relief3d") {
    return buildClosedLenticularFallbackMesh(acc, scale, params, anchorType, "relief3d", scene?.stage);
  }

  if (layer.kind === "composite") {
    return acc.finish({ mode });
  }

  if (layer.kind === "ribbon") {
    const geom = layer.data?.geometry || {
      mode: "center",
      center: [[108, 108], [104, 24], [24, 16], [16, 86]],
      width: { start: 0.08, peak: 15, end: 0.12, peakAt: 0.56 },
      bias: 0.25,
      flip: true
    };
    buildRibbon3dStrip(acc, geom, params, anchorType, 0, 0.36);
    if (mode === "cylinder") {
      buildCylinderTube(acc, [0, -0.2, 0], [0, scale * 0.9, 0], scale * 0.24, scale * 0.14, 16, 20, params, anchorType, 3);
    }
    return acc.finish({ mode });
  }

  if (layer.kind === "custom_shape") {
    const curves = layer.data?.curves || [];
    for (let i = 0; i < curves.length; i++) {
      const c = curves[i];
      if (c.mode === "ellipse") {
        const r = clamp(((c.rx || 24) + (c.ry || 14)) * 0.5 / 64 * scale * 0.65, 0.4, scale);
        buildGroundDisc(acc, r, r * clamp((c.ry || 14) / Math.max(1, c.rx || 24), 0.3, 1.5), 10, 40, params, anchorType, 0);
      } else if (c.mode === "bezier" && c.points?.length === 4) {
        buildRibbon3dStrip(acc, {
          mode: "center",
          center: c.points,
          width: { start: 0.1, peak: c.widthPeak ?? 13, end: 0.12, peakAt: 0.55 },
          bias: 0.28,
          flip: true
        }, params, anchorType, i, 0.28);
      } else if (c.points?.length >= 2) {
        const dense = c.points.length >= 3 ? sampleCatmullRom(c.points, 4) : c.points;
        const p0 = dense[0];
        const p1 = dense[Math.floor(dense.length * 0.33)];
        const p2 = dense[Math.floor(dense.length * 0.66)];
        const p3 = dense[dense.length - 1];
        // Direct multi-segment 3D ribbon preserving full polyline detail
        const hw = clamp(((c.widthPeak ?? 12) / 64) * scale * 0.35, 0.08, 0.8);
        const rows = [];
        for (let k = 0; k < dense.length; k++) {
          const s = k / Math.max(1, dense.length - 1);
          const prev = dense[Math.max(0, k - 1)];
          const next = dense[Math.min(dense.length - 1, k + 1)];
          const tx = next[0] - prev[0], ty = next[1] - prev[1];
          const tl = Math.hypot(tx, ty) || 1;
          const nx = -ty / tl, ny = tx / tl;
          const prof = Math.sin(s * Math.PI) * 0.8 + 0.2;
          const zArc = Math.sin(s * Math.PI) * scale * 0.25;
          const a = applyLayerTransform(stagePtToWorld(dense[k][0] - nx * hw * 28 * prof, dense[k][1] - ny * hw * 28 * prof, scale, zArc, anchorType === "ground"), params, anchorType);
          const b = applyLayerTransform(stagePtToWorld(dense[k][0] + nx * hw * 28 * prof, dense[k][1] + ny * hw * 28 * prof, scale, zArc + 0.06 * scale, anchorType === "ground"), params, anchorType);
          const n = anchorType === "ground" ? [0, 1, 0] : [0, 0.25, 1];
          rows.push([acc.addVertex(a, n, s, 0, i, 0, 0), acc.addVertex(b, n, s, 1, i, 0, 1)]);
        }
        for (let k = 0; k < rows.length - 1; k++) {
          acc.addQuad(rows[k][0], rows[k + 1][0], rows[k + 1][1], rows[k][1]);
        }
        void p0; void p1; void p2; void p3;
      }
    }
    if (!acc.indexCount) buildGroundDisc(acc, scale * 0.6, scale * 0.6, 8, 32, params, anchorType, 0);
    return acc.finish({ mode });
  }

  if (layer.kind === "beam") {
    const cfg = { ...BEAM_DEFAULTS, ...(layer.data || {}) };
    const reach = scale * 1.45;
    const rad = clamp((cfg.width || 14) / 28, 0.14, 0.75) * (scale / 3.4);
    const z0 = -reach * 0.45;
    const z1 = reach * 0.55;
    // Outer volumetric beam tube + inner core tube + helical energy band
    buildCylinderTube(acc, [0, 0, z0], [0, 0, z1], rad * 0.92, rad * 1.05, 24, 16, params, anchorType, 0, 0);
    buildCylinderTube(acc, [0, 0, z0], [0, 0, z1], rad * 0.42, rad * 0.46, 20, 12, params, anchorType, 3, Math.PI * 3.0);
    // Muzzle gather sphere + impact flare disc
    const mp = applyLayerTransform([0, 0, z0], params, anchorType);
    void mp;
    buildCylinderTube(acc, [0, 0, z1 - 0.05], [0, 0, z1 + 0.05], rad * 1.9, rad * 0.2, 4, 24, params, anchorType, 2, 0);
    return acc.finish({ mode: "beam3d" });
  }

  if (layer.kind === "projectile") {
    const cfg = { ...PROJECTILE_DEFAULTS, ...(layer.data || {}) };
    const reach = scale * 1.45;
    const samples = 40;
    const rows = [];
    const rHead = clamp((cfg.headRadius || 6) / 14, 0.14, 0.6) * (scale / 3.2);
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      const [sx, sy] = evalProjectilePoint(cfg, u);
      const z = lerp(-reach * 0.48, reach * 0.52, u);
      const y = ((64 - sy) / 64) * scale * 0.45;
      const x = ((sx - 64) / 64) * scale * 0.25;
      const w = rHead * Math.pow(u, 0.55);
      const a = applyLayerTransform([x - w, y, z], params, anchorType);
      const b = applyLayerTransform([x + w, y, z], params, anchorType);
      const c = applyLayerTransform([x, y + w, z], params, anchorType);
      rows.push([
        acc.addVertex(a, [-1, 0, 0], u, 0.0, 0, 0, 0),
        acc.addVertex(c, [0, 1, 0], u, 0.5, 0, 0, 0.5),
        acc.addVertex(b, [1, 0, 0], u, 1.0, 0, 0, 1.0)
      ]);
    }
    for (let i = 0; i < samples; i++) {
      acc.addQuad(rows[i][0], rows[i + 1][0], rows[i + 1][1], rows[i][1]);
      acc.addQuad(rows[i][1], rows[i + 1][1], rows[i + 1][2], rows[i][2]);
    }
    // 3D Warhead orb/crystal at end (animated via uniform u_HeadU in shader)
    buildSphereOrDome(acc, rHead * 1.15, 10, 16, params, anchorType, 3, false, 1.0);
    return acc.finish({ mode: "projectile3d" });
  }

  if (layer.kind === "emitter") {
    const cfg = { ...EMITTER_DEFAULTS, ...(layer.data || {}) };
    const rad = clamp((cfg.radius || 26) / 26, 0.4, 2.2) * (scale * 0.42);
    if (mode === "sphere" || cfg.pattern === "shield") {
      buildSphereOrDome(acc, rad, 18, 32, params, anchorType, 3, false, clamp(cfg.squash || 0.94, 0.5, 1.2));
    } else if (mode === "cylinder" || cfg.pattern === "rise") {
      buildCylinderTube(acc, [0, -rad * 0.4, 0], [0, rad * 1.6, 0], rad * 0.85, rad * 1.1, 16, 28, params, anchorType, 0, 1.2);
    } else if (mode === "ground_ring" || cfg.pattern === "heal") {
      buildGroundDisc(acc, rad * 1.15, rad * 1.15, 10, 40, { ...params, elevation: 0.05 }, anchorType, 0);
      buildCylinderTube(acc, [0, 0.05, 0], [0, rad * 1.5, 0], rad * 0.65, rad * 0.72, 12, 24, { ...params, elevation: 0.05 }, anchorType, 0, 0.8);
    } else {
      // Orbit / Frost: 3D tilted orbital torus band + inner halo
      const segs = 56;
      const rows = [];
      for (let i = 0; i <= segs; i++) {
        const s = i / segs;
        const a = s * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const h = Math.sin(a * 2) * rad * 0.14;
        const inner = applyLayerTransform([ca * rad * 0.82, h - 0.08, sa * rad * 0.82], params, anchorType);
        const outer = applyLayerTransform([ca * rad * 1.16, h + 0.08, sa * rad * 1.16], params, anchorType);
        rows.push([
          acc.addVertex(inner, [0, 1, 0], s, 0, 0, 0, 0),
          acc.addVertex(outer, [0, 1, 0], s, 1, 0, 0, 1)
        ]);
      }
      for (let i = 0; i < segs; i++) {
        acc.addQuad(rows[i][0], rows[i + 1][0], rows[i + 1][1], rows[i][1]);
      }
      buildGroundDisc(acc, rad * 0.9, rad * 0.9, 6, 32, { ...params, elevation: 0.04 }, anchorType, 3);
    }
    return acc.finish({ mode });
  }

  // Body archetypes -> true 3D volume geometry
  const bid = layer.data?.assetId || "hit_burst";
  if (bid === "black_hole" || mode === "sphere") {
    buildSphereOrDome(acc, scale * 0.34, 16, 28, params, anchorType, 3, false, 1.0);
    // Tilted accretion ring
    const rows = [];
    const segs = 64;
    for (let i = 0; i <= segs; i++) {
      const s = i / segs;
      const a = s * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const p0 = applyLayerTransform([ca * scale * 0.38, sa * scale * 0.1, sa * scale * 0.38], params, anchorType);
      const p1 = applyLayerTransform([ca * scale * 0.92, sa * scale * 0.25, sa * scale * 0.92], params, anchorType);
      rows.push([acc.addVertex(p0, [0, 1, 0], s, 0, 0, 0, 0), acc.addVertex(p1, [0, 1, 0], s, 1, 0, 0, 1)]);
    }
    for (let i = 0; i < segs; i++) acc.addQuad(rows[i][0], rows[i + 1][0], rows[i + 1][1], rows[i][1]);
    return acc.finish({ mode: "sphere" });
  }

  if (bid === "nuclear_plume" || mode === "dome") {
    const gParams = { ...params, elevation: 0.04 };
    buildSphereOrDome(acc, scale * 0.72, 16, 32, gParams, anchorType, 3, true, 0.85);
    buildCylinderTube(acc, [0, 0, 0], [0, scale * 1.15, 0], scale * 0.22, scale * 0.42, 14, 24, gParams, anchorType, 0, 0.6);
    buildGroundDisc(acc, scale * 0.98, scale * 0.98, 10, 40, gParams, anchorType, 0);
    return acc.finish({ mode: "dome" });
  }

  if (bid === "dimensional_slash" || mode === "ribbon3d") {
    const slashCurves = [
      [[108, 104], [92, 26], [28, 20], [18, 90]],
      [[20, 102], [44, 28], [96, 32], [112, 92]],
      [[16, 68], [46, 34], [84, 34], [114, 62]]
    ];
    slashCurves.forEach((pts, idx) => {
      buildRibbon3dStrip(acc, {
        mode: "center",
        center: pts,
        width: { start: 0.08, peak: 14, end: 0.1, peakAt: 0.55 },
        bias: 0.25,
        flip: true
      }, { ...params, tiltPitch: (params.tiltPitch || 0) + (idx - 1) * 24 }, anchorType, idx, 0.34);
    });
    return acc.finish({ mode: "ribbon3d" });
  }

  if (mode === "ground_ring") {
    buildGroundDisc(acc, scale * 0.75, scale * 0.75, 10, 48, { ...params, elevation: 0.04 }, anchorType, 0);
    return acc.finish({ mode: "ground_ring" });
  }

  // hit_burst / burst3d: radial 3D spikes + central core shell
  buildSphereOrDome(acc, scale * 0.24, 12, 20, params, anchorType, 3, false, 1.0);
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    const elev = ((k % 3) - 1) * 0.35;
    const dir = normalize3(Math.cos(a), elev, Math.sin(a));
    const len = scale * (k % 2 === 0 ? 0.78 : 0.52);
    buildCylinderTube(acc, [dir[0] * 0.15, dir[1] * 0.15, dir[2] * 0.15], [dir[0] * len, dir[1] * len, dir[2] * len], 0.12, 0.01, 4, 6, params, anchorType, 0, 0);
  }
  return acc.finish({ mode: "burst3d" });
}

export function buildSparkShardsPreviewMesh(count = 48) {
  const acc = createMeshAccumulator();
  for (let slot = 0; slot < count; slot++) {
    const v0 = acc.addVertex([0, 0, 0], [0, 1, 0], 0, 0, slot, 1, 0, slot / count);
    const v1 = acc.addVertex([0, 0, 0], [0, 1, 0], 1, 0, slot, 1, 0, slot / count);
    const v2 = acc.addVertex([0, 0, 0], [0, 1, 0], 1, 1, slot, 1, 1, slot / count);
    const v3 = acc.addVertex([0, 0, 0], [0, 1, 0], 0, 1, slot, 1, 1, slot / count);
    acc.addQuad(v0, v1, v2, v3);
  }
  return acc.finish({ mode: "sparks" });
}

/**
 * Generate a valid NetEase Bedrock 1.12.0 parametric `poly_mesh` `.geo.json`.
 * Mirrors `daozhan_fx` encoding:
 *   POSITION.x / 16 = s (0..1), POSITION.z / 16 = w (0..1), POSITION.y = slot index
 *   TEXCOORD_0.x = kind / 64.0 + 0.004  (kind 0 = 64-seg ribbon/tube, 1 = 48 sparks, 2 = flare quad, 3 = 3D shell)
 */
export function buildBedrockPolyMeshGeo(identifier, bounds = { width: 10, height: 10 }) {
  const positions = [];
  const normals = [[0.0, 1.0, 0.0]];
  const uvs = [];
  const polys = [];

  function pushQuad(p0, p1, p2, p3, kind) {
    const base = positions.length;
    const u = +((kind + 0.25) / 64.0).toFixed(6);
    positions.push(p0, p1, p2, p3);
    uvs.push([u, 0.0], [u, 0.0], [u, 1.0], [u, 1.0]);
    polys.push([
      [base, 0, base],
      [base + 1, 0, base + 1],
      [base + 2, 0, base + 2],
      [base + 3, 0, base + 3]
    ]);
  }

  // Kind 0: Watertight closed 20x20 curved lenticular 3D shell (Front y=+1, Back y=-1 + 4 closed border skirts)
  const u0 = +(0.25 / 64.0).toFixed(6);
  const gridU = 20, gridV = 20;
  const stride0 = gridU + 1;
  const frontBase = positions.length;
  for (let r = 0; r <= gridV; r++) {
    const vz = +((r / gridV) * 16.0).toFixed(5);
    for (let c = 0; c <= gridU; c++) {
      const ux = +((c / gridU) * 16.0).toFixed(5);
      positions.push([ux, 1.0, vz]);
      uvs.push([u0, +(r / gridV).toFixed(5)]);
    }
  }
  const backBase = positions.length;
  for (let r = 0; r <= gridV; r++) {
    const vz = +((r / gridV) * 16.0).toFixed(5);
    for (let c = 0; c <= gridU; c++) {
      const ux = +((c / gridU) * 16.0).toFixed(5);
      positions.push([ux, -1.0, vz]);
      uvs.push([u0, +(r / gridV).toFixed(5)]);
    }
  }
  const pushIndexedQuad = (ia, ib, ic, id) => {
    polys.push([[ia, 0, ia], [ib, 0, ib], [ic, 0, ic], [id, 0, id]]);
  };
  for (let r = 0; r < gridV; r++) {
    for (let c = 0; c < gridU; c++) {
      const f00 = frontBase + r * stride0 + c;
      const f10 = f00 + 1;
      const f01 = f00 + stride0;
      const f11 = f01 + 1;
      pushIndexedQuad(f00, f01, f11, f10);

      const b00 = backBase + r * stride0 + c;
      const b10 = b00 + 1;
      const b01 = b00 + stride0;
      const b11 = b01 + 1;
      pushIndexedQuad(b00, b10, b11, b01);
    }
  }
  // 4 watertight border skirts closing Front (y=+1) directly to Back (y=-1)
  for (let c = 0; c < gridU; c++) {
    pushIndexedQuad(backBase + c, frontBase + c, frontBase + c + 1, backBase + c + 1);
    const bot = gridV * stride0 + c;
    pushIndexedQuad(frontBase + bot, backBase + bot, backBase + bot + 1, frontBase + bot + 1);
  }
  for (let r = 0; r < gridV; r++) {
    const r0 = r * stride0;
    const r1 = (r + 1) * stride0;
    pushIndexedQuad(backBase + r0, backBase + r1, frontBase + r1, frontBase + r0);
    pushIndexedQuad(frontBase + r0 + gridU, frontBase + r1 + gridU, backBase + r1 + gridU, backBase + r0 + gridU);
  }

  // Kind 1: 48 independent spark/shard quads (POSITION.y = slot 0..47)
  for (let slot = 0; slot < 48; slot++) {
    pushQuad(
      [0.0, slot, 0.0],
      [16.0, slot, 0.0],
      [16.0, slot, 16.0],
      [0.0, slot, 16.0],
      1
    );
  }

  // Kind 2: 1 localized flare/star billboard quad
  pushQuad([0.0, 0.0, 0.0], [16.0, 0.0, 0.0], [16.0, 0.0, 16.0], [0.0, 0.0, 16.0], 2);

  // Kind 3: 32x16 continuous closed parametric 3D surface grid (s: 0..16, w: 0..16)
  const u3 = +(3.25 / 64.0).toFixed(6);
  const r3 = 16, s3 = 32;
  const base3 = positions.length;
  for (let r = 0; r <= r3; r++) {
    const wz = +((r / r3) * 16.0).toFixed(5);
    for (let s = 0; s <= s3; s++) {
      const sx = +((s / s3) * 16.0).toFixed(5);
      positions.push([sx, 0.0, wz]);
      uvs.push([u3, +(r / r3).toFixed(5)]);
    }
  }
  const stride3 = s3 + 1;
  for (let r = 0; r < r3; r++) {
    for (let s = 0; s < s3; s++) {
      const a = base3 + r * stride3 + s;
      const b = a + 1;
      const c = a + stride3 + 1;
      const d = a + stride3;
      polys.push([[a, 0, a], [b, 0, b], [c, 0, c], [d, 0, d]]);
    }
  }

  return {
    format_version: "1.12.0",
    "minecraft:geometry": [
      {
        description: {
          identifier,
          texture_width: 16,
          texture_height: 16,
          visible_bounds_width: Math.max(6, Math.ceil(bounds.width || 10)),
          visible_bounds_height: Math.max(6, Math.ceil(bounds.height || 10)),
          visible_bounds_offset: [0, 1.5, 0]
        },
        bones: [
          {
            name: "root",
            pivot: [0, 0, 0],
            poly_mesh: {
              normalized_uvs: true,
              positions,
              normals,
              uvs,
              polys
            }
          }
        ]
      }
    ]
  };
}
