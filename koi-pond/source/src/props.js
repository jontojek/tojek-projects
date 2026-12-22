// ============================================================================
// src/props.js — Pure Three.js Procedural Hero Props, Rocks, ez-tree Maple & Koi
// Layout matched 1:1 to Jon's Nano Banana 3 Hero Reference Plate (reference_pond.jpg)
// ============================================================================

import * as THREE from 'three';
import { Tree, BarkType, LeafType, Billboard } from '@dgreenheck/ez-tree';

export function mulberry32(a) {
  return function() {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// ============================================================================
// 1. Pond Basin Elevation Function (shared across rocks, props, grass & leaves)
// ============================================================================
export function pondFloorHeight(x, z) {
  const ang = Math.atan2(z, x);
  const warp = 1.0 + 0.08 * Math.sin(ang * 3.0 + 0.4) + 0.05 * Math.cos(ang * 5.0 - 0.7);
  const rx = 2.52 * warp;
  const rz = 1.88 * warp;
  const r = Math.sqrt((x / rx) * (x / rx) + (z / rz) * (z / rz));
  let h;
  if (r < 1.0) {
    // Deep, natural clear bowl (-1.18 m center) rising cleanly to shoreline 0.0 at r = 1.0
    const bowl = 1.0 - Math.pow(r, 2.25);
    h = -1.18 * bowl;
  } else {
    // Gentle mossy dirt & grass bank rising to +0.36 m behind pond, gently sloping back into woods
    const bankT = Math.min((r - 1.0) / 1.15, 1.0);
    h = 0.34 * Math.pow(bankT, 0.72);
    if (z < -2.0) h += Math.min((-z - 2.0) * 0.06, 0.35);
  }
  h += 0.032 * Math.sin(x * 1.5 + z * 0.8) * Math.cos(z * 1.3 - x * 0.6);
  return h;
}

// ============================================================================
// 2. Organic Granite Boulders & Fractured Flat Slate Slabs (Welded Indexed Geo)
// ============================================================================
export function makeSculptedBoulderGeo(rx, ry, rz, seed, flatTop = false) {
  const g = new THREE.SphereGeometry(1.0, 36, 26);
  const pos = g.attributes.position;
  const r = mulberry32(seed);
  const p1 = r() * 6.28, p2 = r() * 6.28, p3 = r() * 6.28, p4 = r() * 6.28;

  for (let i = 0; i < pos.count; i++) {
    const ox = pos.getX(i), oy = pos.getY(i), oz = pos.getZ(i);
    const len = Math.max(Math.hypot(ox, oy, oz), 1e-5);
    const dx = ox / len, dy = oy / len, dz = oz / len;

    // Multi-frequency organic granite undulation + gentle angular cleavage planes
    let n = 1.0
      + 0.14 * Math.sin(dx * 2.5 + p1) * Math.cos(dz * 2.3 + p2)
      + 0.075 * Math.cos(dy * 3.8 + p3) * Math.sin((dx - dz) * 3.2)
      + 0.040 * Math.sin(dx * 6.8 + dz * 5.9 + p4);

    // Subtle planar granite flattening on random faces so stones look real, not balloons
    let x = ox * n * rx;
    let y = oy * n * ry;
    let z = oz * n * rz;
    if (flatTop && dy > 0.35) {
      const cap = ry * (0.68 + 0.08 * Math.sin(dx * 4.0 + p2));
      y = THREE.MathUtils.lerp(y, Math.min(y, cap), THREE.MathUtils.smoothstep(dy, 0.35, 0.85));
    }
    pos.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  // Add UV2 = UV for aoMap support
  g.setAttribute('uv2', g.attributes.uv.clone());
  return g;
}

export function makeFlatSlateSlabGeo(w, thick, d, seed) {
  const g = new THREE.BoxGeometry(w, thick, d, 18, 6, 18);
  const pos = g.attributes.position;
  const r = mulberry32(seed);
  const p1 = r() * 6.28, p2 = r() * 6.28;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    // Natural irregular rounded-chipped slate outline
    const nx = x / (w * 0.5), ny = y / (thick * 0.5), nz = z / (d * 0.5);
    const edgeR = Math.hypot(nx, nz);
    const ang = Math.atan2(nz, nx);
    const chip = 0.86 + 0.14 * Math.sin(ang * 3.0 + p1) + 0.08 * Math.cos(ang * 5.0 + p2);
    if (edgeR > 0.55) {
      const pull = THREE.MathUtils.smoothstep(edgeR, 0.55, 1.35);
      x *= (1.0 - pull * (1.0 - chip * 0.88));
      z *= (1.0 - pull * (1.0 - chip * 0.88));
      // Soft beveled rocky edge
      y *= (1.0 - pull * 0.28);
    }
    // Slight cleavage surface ripples
    y += 0.016 * Math.sin(x * 5.2 + p1) * Math.cos(z * 4.8 + p2);
    pos.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  g.setAttribute('uv2', g.attributes.uv.clone());
  return g;
}

// ============================================================================
// 3. Weathered Pilgrim Wooden Wagon Wheel (Poly Haven Oak + Rusted Iron PBR)
// ============================================================================
export function buildPilgrimWagonWheel(oakMat, rustIronMat) {
  const group = new THREE.Group();
  const R = 0.76;

  // Stepped chunky wooden felloe rim (slightly squared profile via LatheGeometry -> authentic carpentry!)
  const felloe = new THREE.Mesh(new THREE.TorusGeometry(R, 0.058, 16, 44), oakMat);
  felloe.scale.set(1.0, 1.0, 0.86);
  felloe.castShadow = true; felloe.receiveShadow = true;
  group.add(felloe);

  // Rusted forged-iron outer tire hoop wrapping the wooden felloe
  const ironTire = new THREE.Mesh(new THREE.TorusGeometry(R + 0.056, 0.016, 12, 44), rustIronMat);
  ironTire.scale.set(1.0, 1.0, 2.8);
  ironTire.castShadow = true; ironTire.receiveShadow = true;
  group.add(ironTire);

  // Forged iron rivets around the tire band
  const rivetGeo = new THREE.SphereGeometry(0.010, 8, 6);
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) / 12) * Math.PI * 2;
    const riv = new THREE.Mesh(rivetGeo, rustIronMat);
    riv.position.set(Math.cos(a) * (R + 0.068), Math.sin(a) * (R + 0.068), 0);
    group.add(riv);
  }

  // Chunky turned colonial oak hub (hollow bore, contoured shoulders, twin iron axle hoops!)
  const hubPts = [
    new THREE.Vector2(0.044, -0.17), new THREE.Vector2(0.100, -0.17),
    new THREE.Vector2(0.125, -0.09), new THREE.Vector2(0.142, -0.03),
    new THREE.Vector2(0.142,  0.03), new THREE.Vector2(0.125,  0.09),
    new THREE.Vector2(0.100,  0.17), new THREE.Vector2(0.044,  0.17),
    new THREE.Vector2(0.044, -0.17)
  ];
  const hubGeo = new THREE.LatheGeometry(hubPts, 28);
  hubGeo.rotateX(Math.PI / 2);
  hubGeo.setAttribute('uv2', hubGeo.attributes.uv.clone());
  const hub = new THREE.Mesh(hubGeo, oakMat);
  hub.castShadow = true; hub.receiveShadow = true;
  group.add(hub);

  for (const zOff of [-0.145, -0.075, 0.075, 0.145]) {
    const rad = Math.abs(zOff) > 0.1 ? 0.104 : 0.130;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, 0.024, 24, 1, true), rustIronMat);
    band.rotation.x = Math.PI / 2;
    band.position.z = zOff;
    band.castShadow = true;
    group.add(band);
  }

  // 12 hand-turned tapered oak spokes with mortise shoulder collars
  for (let s = 0; s < 12; s++) {
    const a = (s / 12) * Math.PI * 2.0 + 0.12;
    const len = R - 0.14;
    const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.026, len, 12), oakMat);
    const midR = 0.125 + len * 0.5;
    spoke.position.set(Math.cos(a) * midR, Math.sin(a) * midR, 0);
    spoke.rotation.z = a - Math.PI / 2;
    spoke.castShadow = true; spoke.receiveShadow = true;
    group.add(spoke);

    // Subtle mortise ferrule near the rim
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.020, 0.04, 10), oakMat);
    collar.position.set(Math.cos(a) * (R - 0.055), Math.sin(a) * (R - 0.055), 0);
    collar.rotation.z = a - Math.PI / 2;
    group.add(collar);
  }

  return group;
}

// ============================================================================
// 4. Empty Black Charcoal Kettle Grill (Weber-Style — Matches Image 1!)
// ============================================================================
export function buildKettleGrill(rustIronMat) {
  const group = new THREE.Group();

  const blackEnamelMat = new THREE.MeshPhysicalMaterial({
    color: 0x16181c, roughness: 0.24, metalness: 0.22,
    clearcoat: 0.85, clearcoatRoughness: 0.18, envMapIntensity: 1.15
  });
  const aluminumMat = new THREE.MeshStandardMaterial({
    color: 0xc2c6ca, roughness: 0.34, metalness: 0.86, envMapIntensity: 0.95
  });
  const grateMat = new THREE.MeshStandardMaterial({
    color: 0x3b3835, roughness: 0.62, metalness: 0.78
  });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x141416, roughness: 0.88, metalness: 0.02 });
  const whiteCapMat = new THREE.MeshStandardMaterial({ color: 0xd8d6ce, roughness: 0.45, metalness: 0.05 });
  const woodHandleMat = new THREE.MeshStandardMaterial({ color: 0x7a5c3c, roughness: 0.78, metalness: 0.02 });

  const bowlY = 0.74;
  const bowlR = 0.34;

  // Lower black porcelain-enamel kettle bowl (hemisphere with rolled lip)
  const bowlPts = [];
  for (let i = 0; i <= 18; i++) {
    const t = i / 18;
    const ang = -Math.PI * 0.5 + t * (Math.PI * 0.5);
    bowlPts.push(new THREE.Vector2(Math.cos(ang) * bowlR, Math.sin(ang) * (bowlR * 0.82)));
  }
  bowlPts.push(new THREE.Vector2(bowlR + 0.015, 0.008));
  bowlPts.push(new THREE.Vector2(bowlR - 0.006, 0.008));
  for (let i = 17; i >= 0; i--) {
    const t = i / 18;
    const ang = -Math.PI * 0.5 + t * (Math.PI * 0.5);
    bowlPts.push(new THREE.Vector2(Math.cos(ang) * (bowlR - 0.008), Math.sin(ang) * (bowlR * 0.82 - 0.008)));
  }
  const bowl = new THREE.Mesh(new THREE.LatheGeometry(bowlPts, 36), blackEnamelMat);
  bowl.position.y = bowlY;
  bowl.castShadow = true; bowl.receiveShadow = true;
  group.add(bowl);

  // Side bowl handle (right side)
  const sideH = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.13, 10), woodHandleMat);
  sideH.rotation.x = Math.PI / 2;
  sideH.position.set(bowlR + 0.045, bowlY - 0.03, 0);
  group.add(sideH);
  for (const dz of [-0.045, 0.045]) {
    const br = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.014, 0.012), aluminumMat);
    br.position.set(bowlR + 0.02, bowlY - 0.03, dz);
    group.add(br);
  }

  // Empty metal cooking grate inside bowl (outer ring + parallel rods)
  const grateRing = new THREE.Mesh(new THREE.TorusGeometry(bowlR - 0.022, 0.006, 8, 32), grateMat);
  grateRing.rotation.x = Math.PI / 2;
  grateRing.position.y = bowlY - 0.018;
  group.add(grateRing);
  for (let x = -0.26; x <= 0.26; x += 0.038) {
    const halfLen = Math.sqrt(Math.max(0.001, (bowlR - 0.028) ** 2 - x * x)) * 2.0;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, halfLen, 6), grateMat);
    rod.rotation.x = Math.PI / 2;
    rod.position.set(x, bowlY - 0.018, 0);
    group.add(rod);
  }

  // Propped-open domed lid resting tilted back-left at ~54 deg (exact Image 1 silhouette!)
  const lidGroup = new THREE.Group();
  const lidPts = [];
  for (let i = 0; i <= 18; i++) {
    const t = i / 18;
    const ang = t * (Math.PI * 0.5);
    lidPts.push(new THREE.Vector2(Math.cos(ang) * (bowlR + 0.006), Math.sin(ang) * (bowlR * 0.68)));
  }
  const lidMesh = new THREE.Mesh(new THREE.LatheGeometry(lidPts, 36), blackEnamelMat);
  lidMesh.material.side = THREE.DoubleSide;
  lidMesh.castShadow = true; lidMesh.receiveShadow = true;
  lidGroup.add(lidMesh);

  // Top lid arched handle + aluminum damper disc
  const handleBar = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.14, 10), woodHandleMat);
  handleBar.rotation.z = Math.PI / 2;
  handleBar.position.set(0, bowlR * 0.68 + 0.045, 0);
  lidGroup.add(handleBar);
  for (const dx of [-0.055, 0.055]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.055, 8), aluminumMat);
    post.position.set(dx, bowlR * 0.68 + 0.02, 0);
    lidGroup.add(post);
  }
  const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.008, 16), aluminumMat);
  vent.position.set(0.11, bowlR * 0.62, 0.07);
  vent.rotation.z = -0.35;
  lidGroup.add(vent);

  lidGroup.position.set(-0.24, bowlY + 0.07, -0.02);
  lidGroup.rotation.set(0.10, 0.25, 0.88);
  group.add(lidGroup);

  // 3 Slim Aluminum Tripod Legs + Ash Catcher Pan + 2 Wheels
  const legSpecs = [
    { top: [-0.14, bowlY - 0.24,  0.10], bot: [-0.26, 0.08,  0.22], wheel: true },
    { top: [-0.14, bowlY - 0.24, -0.10], bot: [-0.26, 0.08, -0.22], wheel: true },
    { top: [ 0.16, bowlY - 0.24,  0.00], bot: [ 0.30, 0.00,  0.00], wheel: false }
  ];
  for (const ls of legSpecs) {
    const a = new THREE.Vector3(...ls.top);
    const b = new THREE.Vector3(...ls.bot);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const vec = b.clone().sub(a);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, vec.length(), 10), aluminumMat);
    leg.position.copy(mid);
    leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vec.clone().normalize());
    leg.castShadow = true;
    group.add(leg);
  }

  // Rear wheel axle bar + 2 classic black rubber wheels with white hubcaps!
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.50, 8), aluminumMat);
  axle.rotation.x = Math.PI / 2;
  axle.position.set(-0.26, 0.085, 0);
  group.add(axle);

  for (const wz of [-0.24, 0.24]) {
    const wGrp = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.028, 22), rubberMat);
    tire.rotation.x = Math.PI / 2;
    tire.castShadow = true;
    wGrp.add(tire);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.031, 20), whiteCapMat);
    cap.rotation.x = Math.PI / 2;
    wGrp.add(cap);
    const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.035, 10), aluminumMat);
    nut.rotation.x = Math.PI / 2;
    wGrp.add(nut);
    wGrp.position.set(-0.26, 0.085, wz);
    group.add(wGrp);
  }

  // Curved circular aluminum ash catcher pan suspended between the 3 tripod legs
  const ashPan = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.14, 0.025, 24), aluminumMat);
  ashPan.position.set(-0.04, 0.30, 0);
  ashPan.castShadow = true; ashPan.receiveShadow = true;
  group.add(ashPan);
  // Subtle dark grey ash dust sitting in the ash pan
  const ashPile = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 0.012, 16), rustIronMat);
  ashPile.position.set(-0.04, 0.312, 0);
  group.add(ashPile);

  return group;
}

// ============================================================================
// 5. Empty Vintage Aluminum Beer Cans (Matte Red & Gold Labels — Image 1!)
// ============================================================================
function makeBeerCanLabelTex(style) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  const isRed = style === 'red';

  ctx.fillStyle = isRed ? '#9e2620' : '#c9a65e';
  ctx.fillRect(0, 0, 512, 512);

  // Cream/gold center medallion band
  ctx.fillStyle = isRed ? '#e5d8bc' : '#dfd4ba';
  ctx.fillRect(0, 148, 512, 210);

  // Decorative pin-stripes
  ctx.fillStyle = isRed ? '#c89e48' : '#8a261c';
  ctx.fillRect(0, 136, 512, 14);
  ctx.fillRect(0, 356, 512, 14);

  // Vintage crest ovals
  for (const cx of [128, 384]) {
    ctx.fillStyle = isRed ? '#8c221c' : '#2c3d28';
    ctx.beginPath();
    ctx.ellipse(cx, 252, 72, 48, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#d4aa4c';
    ctx.lineWidth = 5;
    ctx.stroke();

    ctx.fillStyle = '#f2e8d0';
    ctx.font = 'bold 28px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(isRed ? 'PILGRIM' : 'LAGER', cx, 248);
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('BREWING CO.', cx, 274);
  }

  // Subtle dirt & weathered scuffs
  const r = mulberry32(isRed ? 77 : 88);
  for (let i = 0; i < 240; i++) {
    ctx.fillStyle = r() > 0.5 ? 'rgba(42,32,20,0.16)' : 'rgba(255,250,235,0.10)';
    ctx.fillRect(r() * 512, r() * 512, 4 + r() * 24, 2 + r() * 8);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

export function buildBeerCan(style = 'red') {
  const g = new THREE.Group();
  const aluMat = new THREE.MeshStandardMaterial({
    color: 0xd0d4d8, roughness: 0.28, metalness: 0.90, envMapIntensity: 1.05
  });
  const bodyMat = new THREE.MeshStandardMaterial({
    map: makeBeerCanLabelTex(style), roughness: 0.36, metalness: 0.52, envMapIntensity: 0.85
  });

  // Main cylindrical label body (height ~0.125 m, radius ~0.034 m -> realistic 12oz can!)
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.115, 24, 1, true), bodyMat);
  body.castShadow = true; body.receiveShadow = true;
  g.add(body);

  // Tapered metallic top shoulder & rim + recessed lid + pull-tab
  const topNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.035, 0.015, 24), aluMat);
  topNeck.position.y = 0.065;
  topNeck.castShadow = true;
  g.add(topNeck);

  const rimTop = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.0028, 8, 24), aluMat);
  rimTop.rotation.x = Math.PI / 2;
  rimTop.position.y = 0.072;
  g.add(rimTop);

  const lidDisc = new THREE.Mesh(new THREE.CircleGeometry(0.027, 20), aluMat);
  lidDisc.rotation.x = -Math.PI / 2;
  lidDisc.position.y = 0.070;
  g.add(lidDisc);

  const tab = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.002, 0.010), aluMat);
  tab.position.set(0.005, 0.072, 0);
  g.add(tab);

  const botNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.028, 0.012, 24), aluMat);
  botNeck.position.y = -0.063;
  g.add(botNeck);

  return g;
}

// ============================================================================
// 6. Dented Galvanized Metal Bucket (Back-Center Bank — Matches Image 1!)
// ============================================================================
export function buildGalvanizedBucket(roughMap) {
  const g = new THREE.Group();
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#8b9094'; ctx.fillRect(0, 0, 512, 512);
  const r = mulberry32(414);
  // Galvanized zinc spangle crystals + muddy lower weathering
  for (let i = 0; i < 900; i++) {
    const v = Math.floor(110 + r() * 68);
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 4},0.25)`;
    ctx.beginPath();
    ctx.moveTo(r() * 512, r() * 512);
    ctx.lineTo(r() * 512 + 18, r() * 512 + 14);
    ctx.lineTo(r() * 512 - 10, r() * 512 + 22);
    ctx.fill();
  }
  const grad = ctx.createLinearGradient(0, 340, 0, 512);
  grad.addColorStop(0, 'rgba(72,58,40,0)');
  grad.addColorStop(1, 'rgba(65,52,36,0.48)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 340, 512, 172);
  const spangleTex = new THREE.CanvasTexture(c);
  spangleTex.colorSpace = THREE.SRGBColorSpace;

  const zincMat = new THREE.MeshStandardMaterial({
    map: spangleTex, roughnessMap: roughMap,
    roughness: 0.46, metalness: 0.78, side: THREE.DoubleSide, envMapIntensity: 0.95
  });

  // Tapered galvanized wall with subtle strengthening ribs + rolled rim
  const pts = [
    new THREE.Vector2(0.001, 0.00), new THREE.Vector2(0.145, 0.00),
    new THREE.Vector2(0.155, 0.06), new THREE.Vector2(0.160, 0.07), new THREE.Vector2(0.158, 0.08),
    new THREE.Vector2(0.188, 0.28), new THREE.Vector2(0.194, 0.29), new THREE.Vector2(0.192, 0.30),
    new THREE.Vector2(0.205, 0.37), new THREE.Vector2(0.214, 0.382), new THREE.Vector2(0.202, 0.385)
  ];
  const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 32), zincMat);
  body.castShadow = true; body.receiveShadow = true;
  g.add(body);

  // Curved steel wire bail handle resting over side rim
  const wire = new THREE.Mesh(new THREE.TorusGeometry(0.215, 0.0045, 8, 28, Math.PI), zincMat);
  wire.position.y = 0.36;
  wire.rotation.x = 1.18;
  wire.castShadow = true;
  g.add(wire);

  return g;
}

// ============================================================================
// 7. Gnarled Overhanging Autumn Maple Tree via @dgreenheck/ez-tree + Mossy Roots!
// ============================================================================
function makeAutumnMapleSprigTexture() {
  // High-res realistic maple sprig with dark twigs directly holding 7 overlapping veined maple leaves!
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // Draw dark woody branching twig skeleton first so leaves physically attach to stems!
  ctx.strokeStyle = '#3b2416';
  ctx.lineCap = 'round';
  ctx.lineWidth = 9;
  ctx.beginPath(); ctx.moveTo(256, 502); ctx.quadraticCurveTo(252, 340, 256, 130); ctx.stroke();

  const twigs = [
    [255, 380, 145, 310], [255, 365, 370, 295],
    [255, 270, 128, 198], [255, 260, 384, 188],
    [256, 180, 175, 105], [256, 175, 338, 102],
    [256, 135, 256, 78]
  ];
  ctx.lineWidth = 5;
  for (const [x0, y0, x1, y1] of twigs) {
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  }

  function drawMapleLeaf(cx, cy, scale, rot, fillCol, edgeCol) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.scale(scale, scale);

    // Authentic serrated 5-lobe Japanese / New England sugar maple leaf silhouette!
    ctx.beginPath();
    ctx.moveTo(0, 48);
    ctx.lineTo(14, 34);
    ctx.lineTo(54, 42);  // lower-right lobe
    ctx.lineTo(40, 14);
    ctx.lineTo(78, -6);  // mid-right lobe
    ctx.lineTo(44, -22);
    ctx.lineTo(50, -56); // upper-right serration
    ctx.lineTo(22, -40);
    ctx.lineTo(0, -88);  // center apex lobe
    ctx.lineTo(-22, -40);
    ctx.lineTo(-50, -56);
    ctx.lineTo(-44, -22);
    ctx.lineTo(-78, -6);
    ctx.lineTo(-40, 14);
    ctx.lineTo(-54, 42);
    ctx.lineTo(-14, 34);
    ctx.closePath();

    const grad = ctx.createRadialGradient(0, -10, 6, 0, -10, 82);
    grad.addColorStop(0, fillCol);
    grad.addColorStop(1, edgeCol);
    ctx.fillStyle = grad;
    ctx.fill();

    // Crisp leaf veins radiating from stem base
    ctx.strokeStyle = 'rgba(72, 22, 10, 0.45)';
    ctx.lineWidth = 2.2;
    for (const [vx, vy] of [[0, -76], [62, -4], [-62, -4], [44, 34], [-44, 34]]) {
      ctx.beginPath(); ctx.moveTo(0, 36); ctx.lineTo(vx, vy); ctx.stroke();
    }
    ctx.restore();
  }

  // Rich Image-1 palette: crimson, burnt sienna, fiery orange, and backlit golden amber!
  drawMapleLeaf(132, 295, 1.08, -0.82, '#d85418', '#8e1c10');
  drawMapleLeaf(378, 282, 1.10,  0.78, '#e87c1c', '#a62a12');
  drawMapleLeaf(120, 185, 1.02, -0.68, '#f0a224', '#c44614');
  drawMapleLeaf(388, 178, 1.05,  0.65, '#c83014', '#7a160e');
  drawMapleLeaf(178, 102, 0.96, -0.35, '#e86618', '#982012');
  drawMapleLeaf(336,  98, 0.98,  0.38, '#f2ac28', '#bf4416');
  drawMapleLeaf(256,  86, 1.12,  0.04, '#dc4816', '#8a1a0e');
  drawMapleLeaf(256, 220, 1.06, -0.12, '#ea861e', '#a82c12');

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function buildEzTreeAutumnMaple(mossRockMat) {
  const treeWrapper = new THREE.Group();

  // Build real multi-level branching tree with @dgreenheck/ez-tree!
  const tree = new Tree();
  tree.options.seed = 44218;
  tree.options.bark.type = BarkType.Oak;
  tree.options.bark.tint = 0x7a6c5a;
  tree.options.bark.textured = true;
  tree.options.bark.textureScale = { x: 1.5, y: 6.0 };

  // Image 1 silhouette: open exposed gnarled trunk (~1.4m clear below canopy!) splitting high into
  // wide sweeping maple limbs arching across the upper-center & upper-right of the frame!
  tree.options.branch.levels = 3;
  tree.options.branch.children = { 0: 5, 1: 4, 2: 3 };
  tree.options.branch.angle = { 1: 60, 2: 52, 3: 44 };
  tree.options.branch.length = { 0: 21.0, 1: 18.0, 2: 11.0, 3: 5.5 };
  tree.options.branch.radius = { 0: 2.35, 1: 0.68, 2: 0.62, 3: 0.58 };
  tree.options.branch.sections = { 0: 12, 1: 9, 2: 6, 3: 4 };
  tree.options.branch.segments = { 0: 10, 1: 7, 2: 5, 3: 4 };
  tree.options.branch.start = { 1: 0.72, 2: 0.38, 3: 0.32 };
  tree.options.branch.taper = { 0: 0.62, 1: 0.62, 2: 0.66, 3: 0.70 };
  tree.options.branch.gnarliness = { 0: 0.20, 1: 0.22, 2: 0.26, 3: 0.14 };
  tree.options.branch.twist = { 0: 0.16, 1: -0.14, 2: 0.10, 3: 0.0 };
  // Gently lift upper boughs upward & outward so the pond, wagon wheel & bucket stay 100% open!
  tree.options.branch.force = { direction: { x: -0.18, y: 0.65, z: -0.05 }, strength: 0.018 };

  // Crisp airy maple leaf clusters ONLY on outer branch & twig tips so branches stay clearly visible!
  tree.options.leaves.type = LeafType.Oak;
  tree.options.leaves.billboard = Billboard.Double;
  tree.options.leaves.count = 10;
  tree.options.leaves.start = 0.48;
  tree.options.leaves.size = 3.0;
  tree.options.leaves.sizeVariance = 0.45;
  tree.options.leaves.angle = 32;
  tree.options.leaves.alphaTest = 0.42;
  tree.options.leaves.tint = 0xffffff;

  tree.generate();

  // Upgrade ez-tree leavesMesh material with our custom high-res veined crimson/amber maple sprig texture!
  const mapleSprigTex = makeAutumnMapleSprigTexture();
  if (tree.leavesMesh && tree.leavesMesh.material) {
    tree.leavesMesh.material.map = mapleSprigTex;
    tree.leavesMesh.material.color = new THREE.Color(0xffe4c4);
    tree.leavesMesh.material.roughness = 0.58;
    tree.leavesMesh.material.metalness = 0.0;
    tree.leavesMesh.material.alphaTest = 0.42;
    tree.leavesMesh.material.side = THREE.DoubleSide;
    tree.leavesMesh.material.needsUpdate = true;
    tree.leavesMesh.castShadow = true;
    tree.leavesMesh.receiveShadow = true;
  }
  if (tree.branchesMesh) {
    tree.branchesMesh.castShadow = true;
    tree.branchesMesh.receiveShadow = true;
    if (tree.branchesMesh.material) {
      tree.branchesMesh.material.roughness = 0.92;
    }
  }

  // Scale ez-tree cleanly (~3.6 m tall overhanging pond maple with open 1.45 m lower trunk!)
  tree.scale.setScalar(0.088);
  treeWrapper.add(tree);

  // Add gnarled mossy buttress surface roots gripping the back-right boulders down to the water!
  const barkMat = tree.branchesMesh ? tree.branchesMesh.material : mossRockMat;
  const rootPaths = [
    [[0.0, 0.32, 0.0], [-0.36, 0.08, 0.32], [-0.72, -0.18, 0.62]],
    [[0.0, 0.30, 0.0], [ 0.14, 0.04, 0.48], [ 0.28, -0.22, 0.85]],
    [[0.0, 0.28, 0.0], [-0.52, 0.06, -0.05], [-0.95, -0.08, -0.12]],
    [[0.0, 0.28, 0.0], [ 0.48, 0.08, 0.15], [ 0.88, -0.05, 0.28]],
    [[0.0, 0.26, 0.0], [-0.18, 0.06, -0.45], [-0.42, -0.05, -0.78]]
  ];
  for (const pts of rootPaths) {
    const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)));
    const geo = new THREE.TubeGeometry(curve, 16, 1.0, 10, false);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const ringIdx = Math.floor(i / 11);
      const t = Math.min(ringIdx / 16, 1.0);
      const rad = 0.14 * (1.0 - t * 0.78);
      const cPt = curve.getPointAt(t);
      pos.setXYZ(i, cPt.x + (pos.getX(i) - cPt.x) * rad, cPt.y + (pos.getY(i) - cPt.y) * rad, cPt.z + (pos.getZ(i) - cPt.z) * rad);
    }
    geo.computeVertexNormals();
    const rMesh = new THREE.Mesh(geo, barkMat);
    rMesh.castShadow = true; rMesh.receiveShadow = true;
    treeWrapper.add(rMesh);
  }

  return { treeWrapper, tree };
}

// ============================================================================
// 8. Radiant Luminous Nishikigoi Geometry & High-Detail Golden / Kohaku Patterns!
// ============================================================================
export function buildKoiGeometry() {
  const positions = [], normals = [], uvs = [], finMasks = [], indices = [];

  // Plump sculpted Nishikigoi carp body (snout z=+0.48 -> tail peduncle z=-0.38)
  const nLen = 38, nRad = 22;
  for (let iz = 0; iz <= nLen; iz++) {
    const u = iz / nLen;
    const z = 0.48 - u * 0.86;
    const profile = Math.sin(Math.pow(u, 0.56) * Math.PI);
    const halfW = (0.012 + 0.112 * profile) * (1.0 - 0.18 * u);
    const halfH = (0.014 + 0.128 * profile) * (1.0 - 0.10 * u);
    const yCenter = 0.018 * Math.sin(u * Math.PI);

    for (let ir = 0; ir <= nRad; ir++) {
      const v = ir / nRad;
      const ang = v * Math.PI * 2.0;
      const nx = Math.sin(ang), ny = Math.cos(ang);
      const yMod = ny < 0 ? 0.80 : 1.08;
      positions.push(nx * halfW, yCenter + ny * halfH * yMod, z);
      normals.push(nx / Math.max(halfW, 0.02), ny / Math.max(halfH, 0.02), 0.18 * (0.35 - u));
      uvs.push(u * 0.82, v);
      finMasks.push(0.0);
    }
  }
  for (let iz = 0; iz < nLen; iz++) {
    for (let ir = 0; ir < nRad; ir++) {
      const a = iz * (nRad + 1) + ir, b = a + 1, c = a + (nRad + 1), d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  function addFinRibbon(gridCols, gridRows, evalPt) {
    const baseIdx = positions.length / 3;
    for (let r = 0; r <= gridRows; r++) {
      for (let c = 0; c <= gridCols; c++) {
        const p = evalPt(c / gridCols, r / gridRows);
        positions.push(p.x, p.y, p.z);
        normals.push(p.nx, p.ny, p.nz);
        uvs.push(p.u, p.v);
        finMasks.push(p.mask);
      }
    }
    for (let r = 0; r < gridRows; r++) {
      for (let c = 0; c < gridCols; c++) {
        const a = baseIdx + r * (gridCols + 1) + c, b = a + 1, d = a + (gridCols + 1), e = d + 1;
        indices.push(a, b, d, b, e, d);
      }
    }
  }

  // Forked silky caudal tail fin
  addFinRibbon(12, 12, (uc, vr) => {
    const lobe = (vr - 0.5) * 2.0;
    const fork = 1.0 - 0.34 * Math.exp(-lobe * lobe * 5.0);
    return {
      x: Math.sin(uc * 2.2) * 0.008 * lobe,
      y: lobe * (0.032 + uc * 0.210),
      z: -0.35 - uc * 0.36 * fork,
      nx: 1, ny: 0, nz: 0, u: 0.84 + uc * 0.15, v: vr, mask: Math.pow(uc, 0.68)
    };
  });

  // Flowing dorsal fin
  addFinRibbon(10, 6, (uc, vr) => {
    const z = 0.16 - uc * 0.38;
    const arch = Math.sin(Math.pow(uc, 0.7) * Math.PI);
    const y = 0.118 * Math.sin((0.36 + uc * 0.44) * Math.PI) + vr * (0.02 + 0.120 * arch);
    return { x: 0.0, y, z, nx: 1, ny: 0, nz: 0, u: 0.35 + uc * 0.35, v: 0.02, mask: vr };
  });

  // Wide graceful swept pectoral fins (left & right!)
  for (const side of [-1, 1]) {
    addFinRibbon(8, 8, (uc, vr) => {
      const sweep = Math.sin(vr * Math.PI);
      const reach = (0.04 + 0.22 * Math.pow(sweep, 0.58)) * uc;
      return {
        x: side * (0.088 + reach),
        y: -0.052 - uc * 0.045 + 0.012 * Math.sin(vr * Math.PI),
        z: 0.24 - vr * 0.18 - uc * 0.15,
        nx: 0, ny: 1, nz: 0, u: 0.86 + uc * 0.12, v: 0.5, mask: Math.pow(uc, 0.62)
      };
    });
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal',   new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv',       new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aFinMask', new THREE.Float32BufferAttribute(finMasks, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function makeKoiPatternTexture(kind, seed) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const ctx = c.getContext('2d');
  const r = mulberry32(seed);

  if (kind === 'yamabuki' || kind === 'gold_bright') {
    // Rich, deep radiant sunlit metallic gold matching Jon's Nano Banana 3 glowing golden koi!
    const g = ctx.createLinearGradient(0, 0, 512, 0);
    g.addColorStop(0.00, '#ffcb14');
    g.addColorStop(0.38, '#ffa800');
    g.addColorStop(0.75, '#e88a00');
    g.addColorStop(1.00, '#ffde52');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);

    // Crisp overlapping golden carp scale mesh along dorsal ridge!
    ctx.strokeStyle = 'rgba(155, 68, 0, 0.34)';
    ctx.lineWidth = 1.8;
    for (let sx = 54; sx < 410; sx += 14) {
      for (let sy = 16; sy < 240; sy += 16) {
        const yOff = ((sx / 14) % 2) * 8;
        ctx.beginPath();
        ctx.arc(sx, sy + yOff, 8, -Math.PI * 0.45, Math.PI * 0.45);
        ctx.stroke();
      }
    }
    const fg = ctx.createLinearGradient(420, 0, 512, 0);
    fg.addColorStop(0, '#ffba1c'); fg.addColorStop(1, '#fff0b2');
    ctx.fillStyle = fg; ctx.fillRect(422, 0, 90, 256);
  } else if (kind === 'kohaku_hero' || kind === 'kohaku_2') {
    // Snow-white porcelain base with vivid luminous fiery-orange Hi-Kohaku saddle markings!
    ctx.fillStyle = '#fcfaf4';
    ctx.fillRect(0, 0, 512, 256);
    const blobs = kind === 'kohaku_hero'
      ? [[92, 128, 66, 86], [235, 128, 84, 98], [358, 128, 50, 70]]
      : [[108, 120, 74, 88], [268, 136, 78, 90], [372, 124, 42, 62]];
    for (const [bx, by, rx, ry] of blobs) {
      const rg = ctx.createRadialGradient(bx, by, 10, bx, by, Math.max(rx, ry));
      rg.addColorStop(0, '#ff5412');
      rg.addColorStop(1, '#e6320c');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.ellipse(bx, by, rx, ry, (r() - 0.5) * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fdfbf7'; ctx.fillRect(422, 0, 90, 256);
  } else {
    // Luminous fiery tangerine-gold Benigoi koi
    const g = ctx.createLinearGradient(0, 0, 512, 0);
    g.addColorStop(0, '#ff7218'); g.addColorStop(0.75, '#f04210'); g.addColorStop(1, '#ffc068');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 256);
  }

  // Glossy dark eyes with bright catchlight dot
  for (const ey of [54, 202]) {
    ctx.fillStyle = '#0e1014';
    ctx.beginPath(); ctx.arc(36, ey, 9.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff5dc';
    ctx.beginPath(); ctx.arc(33, ey - 3, 2.8, 0, Math.PI * 2); ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
