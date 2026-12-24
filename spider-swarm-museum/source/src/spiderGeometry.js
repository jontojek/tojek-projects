// ============================================================================
// src/spiderGeometry.js — Sculpted 3D Articulated Spider BufferGeometry
// Builds one compact, anatomically believable 3D spider mesh (cephalothorax,
// plump tapered abdomen, pedipalps/fangs, 8 tiny glossy eyes, and 8 jointed
// multi-segment legs arched realistically down to y = 0.0) with a per-vertex
// `aLegData` vec4 attribute so all 1,000–2,500 spiders animate every leg
// independently on the GPU in ONE InstancedMesh draw call!
// ============================================================================
import * as THREE from 'three';

function appendGeo(parts, geo, legIdx, reachTMin, reachTMax, sideSign, partType, origin) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const pos = g.attributes.position;
  const nrm = g.attributes.normal;
  const uv  = g.attributes.uv;
  const count = pos.count;

  const legData = new Float32Array(count * 4);
  const v = new THREE.Vector3();
  const maxDist = origin ? origin.maxDist : 1.0;

  for (let i = 0; i < count; i++) {
    let rt = reachTMin;
    if (origin) {
      v.set(pos.getX(i), pos.getY(i), pos.getZ(i));
      const d = v.distanceTo(origin.pt) / Math.max(maxDist, 1e-4);
      rt = THREE.MathUtils.clamp(THREE.MathUtils.lerp(reachTMin, reachTMax, d), 0, 1);
    }
    legData[i * 4 + 0] = legIdx;
    legData[i * 4 + 1] = rt;
    legData[i * 4 + 2] = sideSign;
    legData[i * 4 + 3] = partType;
  }

  parts.push({
    pos: pos.array,
    nrm: nrm.array,
    uv: uv ? uv.array : new Float32Array(count * 2),
    legData,
    count,
  });
}

// Build a tapered articulated 3-segment spider leg from hip -> knee (arched up) -> ankle -> tarsus tip (y = 0)
function buildJointedLegGeometry(pts, radii, radialSegs = 6) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const legData = []; // we'll fill exact reachT per ring!

  const rings = [];
  const ringT = [0.0, 0.36, 0.72, 1.0];

  for (let s = 0; s < pts.length; s++) {
    const p = pts[s];
    let tangent;
    if (s === 0) tangent = new THREE.Vector3().subVectors(pts[1], pts[0]).normalize();
    else if (s === pts.length - 1) tangent = new THREE.Vector3().subVectors(pts[s], pts[s - 1]).normalize();
    else tangent = new THREE.Vector3().subVectors(pts[s + 1], pts[s - 1]).normalize();

    const upRef = Math.abs(tangent.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(tangent, upRef).normalize();
    const binorm = new THREE.Vector3().crossVectors(right, tangent).normalize();

    const ring = [];
    const r = radii[s];
    for (let j = 0; j < radialSegs; j++) {
      const ang = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const n = new THREE.Vector3()
        .addScaledVector(right, ca)
        .addScaledVector(binorm, sa)
        .normalize();
      const v = p.clone().addScaledVector(n, r);
      ring.push({ v, n, t: ringT[s], u: j / radialSegs });
    }
    rings.push(ring);
  }

  // Connect consecutive rings into triangles (clean outward normals!)
  for (let s = 0; s < rings.length - 1; s++) {
    const r0 = rings[s];
    const r1 = rings[s + 1];
    for (let j = 0; j < radialSegs; j++) {
      const jn = (j + 1) % radialSegs;
      const a = r0[j], b = r0[jn], c = r1[jn], d = r1[j];
      const tris = [a, d, c, a, c, b];
      for (const k of tris) {
        positions.push(k.v.x, k.v.y, k.v.z);
        normals.push(k.n.x, k.n.y, k.n.z);
        uvs.push(k.u, k.t);
        legData.push(k.t);
      }
    }
  }

  // Small tapered claw cap at tarsus tip
  const tip = pts[pts.length - 1];
  const lastRing = rings[rings.length - 1];
  const tipNorm = new THREE.Vector3().subVectors(tip, pts[pts.length - 2]).normalize();
  for (let j = 0; j < radialSegs; j++) {
    const jn = (j + 1) % radialSegs;
    const a = lastRing[j], b = lastRing[jn];
    positions.push(a.v.x, a.v.y, a.v.z, tip.x, tip.y, tip.z, b.v.x, b.v.y, b.v.z);
    normals.push(a.n.x, a.n.y, a.n.z, tipNorm.x, tipNorm.y, tipNorm.z, b.n.x, b.n.y, b.n.z);
    uvs.push(a.u, 1, 0.5, 1, b.u, 1);
    legData.push(1.0, 1.0, 1.0);
  }

  return { positions, normals, uvs, legData };
}

export function createSpiderGeometry() {
  // Base spider built in normalized local coordinates:
  // +Z = forward (head/fangs), -Z = rear (abdomen), +Y = surface normal up, foot tips touch y = 0.0
  // Nominal full legspan ~ 1.0 unit (scaled to 0.065–0.115 m per instance in the swarm!)
  const parts = [];
  const bodyY = 0.165;

  // 1. Cephalothorax (prosoma) — slightly flattened shield dome
  const cephalo = new THREE.SphereGeometry(0.135, 10, 8);
  cephalo.scale(0.88, 0.64, 1.08);
  cephalo.translate(0, bodyY, 0.105);
  appendGeo(parts, cephalo, 0, 0, 0, 0, 0.0, null);

  // 2. Plump tapered glossy abdomen (opisthosoma)
  const abdomen = new THREE.SphereGeometry(0.205, 12, 10);
  const abPos = abdomen.attributes.position;
  for (let i = 0; i < abPos.count; i++) {
    let x = abPos.getX(i), y = abPos.getY(i), z = abPos.getZ(i);
    // Taper slightly toward rear spinnerets & widen slightly in upper middle
    const rearT = THREE.MathUtils.clamp((-z) / 0.205, 0, 1);
    const taper = 1.0 - 0.30 * rearT * rearT;
    x *= 0.90 * taper;
    y *= 0.86 * (1.0 - 0.15 * rearT);
    z *= 1.28;
    abPos.setXYZ(i, x, y, z);
  }
  abdomen.computeVertexNormals();
  abdomen.translate(0, bodyY + 0.042, -0.22);
  appendGeo(parts, abdomen, 0, 0, 0, 0, 2.0, null);

  // 3. Pair of curved front pedipalps / chelicerae
  for (const side of [-1, 1]) {
    const palpPts = [
      new THREE.Vector3(side * 0.055, bodyY - 0.015, 0.205),
      new THREE.Vector3(side * 0.092, bodyY - 0.010, 0.295),
      new THREE.Vector3(side * 0.068, bodyY - 0.055, 0.345),
      new THREE.Vector3(side * 0.040, bodyY - 0.095, 0.335),
    ];
    const palp = buildJointedLegGeometry(palpPts, [0.022, 0.018, 0.013, 0.006], 5);
    const cnt = palp.positions.length / 3;
    const ld = new Float32Array(cnt * 4);
    for (let i = 0; i < cnt; i++) {
      ld[i * 4 + 0] = side > 0 ? 0 : 1;
      ld[i * 4 + 1] = palp.legData[i] * 0.45;
      ld[i * 4 + 2] = side;
      ld[i * 4 + 3] = 3.0; // pedipalp/eye
    }
    parts.push({
      pos: new Float32Array(palp.positions),
      nrm: new Float32Array(palp.normals),
      uv:  new Float32Array(palp.uvs),
      legData: ld,
      count: cnt,
    });

    // Tiny glossy front eyes (2 main + 2 secondary per side)
    for (const [ex, ey, ez, er] of [
      [side * 0.024, bodyY + 0.028, 0.236, 0.016],
      [side * 0.056, bodyY + 0.022, 0.222, 0.012],
    ]) {
      const eye = new THREE.SphereGeometry(er, 6, 5);
      eye.translate(ex, ey, ez);
      appendGeo(parts, eye, 0, 0, 0, side, 3.0, null);
    }
  }

  // 4. EIGHT JOINTED ARACHNID LEGS (4 per side, alternating tetrapod gait indices 0..7)
  // Layout: [hipZ, kneeX, kneeY, kneeZ, ankleX, ankleY, ankleZ, tipX, tipZ]
  const legSpecs = [
    // Leg pair 0 (Front — long, reaching forward-out)
    { hipZ: 0.165, kneeX: 0.25, kneeY: 0.36, kneeZ: 0.30, ankleX: 0.41, ankleY: 0.18, ankleZ: 0.44, tipX: 0.46, tipZ: 0.56 },
    // Leg pair 1 (Front-Mid — wide stance)
    { hipZ: 0.115, kneeX: 0.28, kneeY: 0.35, kneeZ: 0.14, ankleX: 0.47, ankleY: 0.16, ankleZ: 0.17, tipX: 0.56, tipZ: 0.21 },
    // Leg pair 2 (Rear-Mid — wide back-bracing)
    { hipZ: 0.065, kneeX: 0.27, kneeY: 0.34, kneeZ: -0.04, ankleX: 0.45, ankleY: 0.15, ankleZ: -0.14, tipX: 0.53, tipZ: -0.22 },
    // Leg pair 3 (Rear — long trailing propulsion legs)
    { hipZ: 0.020, kneeX: 0.24, kneeY: 0.37, kneeZ: -0.22, ankleX: 0.40, ankleY: 0.17, ankleZ: -0.42, tipX: 0.44, tipZ: -0.58 },
  ];

  for (let pair = 0; pair < 4; pair++) {
    const sp = legSpecs[pair];
    for (let sIdx = 0; sIdx < 2; sIdx++) {
      const side = sIdx === 0 ? -1 : 1; // -1 = Right, +1 = Left
      // Assign leg index so alternating tetrapod gait (L0, R1, L2, R3) vs (R0, L1, R2, L3)
      // has even/odd parity: (pair + sIdx) % 2!
      const legIndex = pair * 2 + sIdx;
      const pts = [
        new THREE.Vector3(side * 0.088, bodyY - 0.010, sp.hipZ),
        new THREE.Vector3(side * sp.kneeX, sp.kneeY, sp.kneeZ),
        new THREE.Vector3(side * sp.ankleX, sp.ankleY, sp.ankleZ),
        new THREE.Vector3(side * sp.tipX, 0.002, sp.tipZ),
      ];
      const leg = buildJointedLegGeometry(pts, [0.026, 0.020, 0.013, 0.0055], 6);
      const cnt = leg.positions.length / 3;
      const ld = new Float32Array(cnt * 4);
      for (let i = 0; i < cnt; i++) {
        ld[i * 4 + 0] = legIndex;
        ld[i * 4 + 1] = leg.legData[i]; // 0 at hip (welded!), 1 at tarsus tip
        ld[i * 4 + 2] = side;
        ld[i * 4 + 3] = 1.0; // leg vertex
      }
      parts.push({
        pos: new Float32Array(leg.positions),
        nrm: new Float32Array(leg.normals),
        uv:  new Float32Array(leg.uvs),
        legData: ld,
        count: cnt,
      });
    }
  }

  // Merge all parts into one flat BufferGeometry
  let totalVerts = 0;
  for (const p of parts) totalVerts += p.count;

  const mergedPos = new Float32Array(totalVerts * 3);
  const mergedNrm = new Float32Array(totalVerts * 3);
  const mergedUv  = new Float32Array(totalVerts * 2);
  const mergedLeg = new Float32Array(totalVerts * 4);

  let vOff = 0;
  for (const p of parts) {
    mergedPos.set(p.pos, vOff * 3);
    mergedNrm.set(p.nrm, vOff * 3);
    mergedUv.set(p.uv, vOff * 2);
    mergedLeg.set(p.legData, vOff * 4);
    vOff += p.count;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
  geometry.setAttribute('normal',   new THREE.BufferAttribute(mergedNrm, 3));
  geometry.setAttribute('uv',       new THREE.BufferAttribute(mergedUv, 2));
  geometry.setAttribute('aLegData', new THREE.BufferAttribute(mergedLeg, 4));
  geometry.computeBoundingSphere();
  return geometry;
}
