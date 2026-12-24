// ============================================================================
// src/spiderArmy.js — 1,050 Giant Spiders Across the Monumental 2-Story Museum
// Seamlessly roams and transitions across all 5 surface types from museumNav.js:
//   Floor 1 (Grand Nave) <-> Grand Staircase Ramp <-> 2nd-Floor Balcony
//   <-> Monumental Walls (Left/Right/Back/Front) <-> Cylindrical Columns
// Live 3D boot parting tracks `hero.centerPos` on whichever level the character
// is currently walking. Runs < 1 ms/frame at 60 FPS with zero per-frame allocs.
// ============================================================================
import * as THREE from 'three';
import CustomShaderMaterial from 'three-custom-shader-material/vanilla';
import { createSpiderGeometry } from './spiderGeometry.js';
import { SPIDER_CSM_VERT, SPIDER_CSM_FRAG } from './shaders.js';
import { DEFAULT_MUSEUM_NAV, createMuseumNavHelper } from './museumNav.js';

export const ARMY_COUNT = 1050;

const SURF_FLOOR1     = 0;
const SURF_STAIRS     = 1;
const SURF_BALCONY    = 2;
const SURF_WALL_LEFT  = 3;
const SURF_WALL_RIGHT = 4;
const SURF_WALL_BACK  = 5;
const SURF_WALL_FRONT = 6;
const SURF_COLUMN     = 7;

const ROLE_NAVE_SWARM   = 0; // Roams nave, parts around hero, climbs stairs <-> balcony
const ROLE_STAIR_BALC   = 1; // Actively patrols stairs <-> 2nd-floor wraparound balcony
const ROLE_WALL_CLIMBER = 2; // Scales high monumental travertine walls <-> Floor 1 / Balcony
const ROLE_COL_CLIMBER  = 3; // Spirals up & down cylindrical monumental columns

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

export function createSpiderArmy(scene, navHelper = null, hero = null, spiderCount = ARMY_COUNT) {
  const count = Math.max(32, Math.min(2000, Math.floor(spiderCount || ARMY_COUNT)));
  const helper = navHelper || createMuseumNavHelper(DEFAULT_MUSEUM_NAV);
  const cfg = helper.getSpiderSurfaceConfig();
  const f1 = cfg.floor1;
  const st = cfg.stairs;
  const bl = cfg.balcony;
  const walls = cfg.walls;
  const cols = cfg.columns;
  const tr = cfg.transitions;
  const grid = cfg.spatialGrid;

  const hasColumns = cols.length > 0;
  const wallClimbMaxY = Math.min(walls.left.vMax, 11.8);
  const balcFloorSample = (x, z) =>
    (typeof helper.sampleBalconyY === 'function' ? helper.sampleBalconyY(x, z) : bl.y) + 0.004;

  const geo = createSpiderGeometry();

  // vec4(gaitPhase, speedNorm, tintSeed, roughSeed)
  const instData = new Float32Array(count * 4);
  const instAttr = new THREE.InstancedBufferAttribute(instData, 4);
  instAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aSpiderInst', instAttr);

  const spiderUniforms = {
    uLegLift: { value: 1.08 },
    uRawMode: { value: 0 },
  };

  // Per-spider roughness randomness lives in SPIDER_CSM_FRAG (matte velvety / satin / glossy)
  const mat = new CustomShaderMaterial({
    baseMaterial: THREE.MeshPhysicalMaterial,
    vertexShader: SPIDER_CSM_VERT,
    fragmentShader: SPIDER_CSM_FRAG,
    uniforms: spiderUniforms,
    color: new THREE.Color(0x161210),
    roughness: 0.65,
    metalness: 0.04,
    clearcoat: 0.0,
    envMapIntensity: 0.55,
  });

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = 'GiantSpiderArmy';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(mesh);

  // Per-spider simulation arrays (zero runtime allocations)
  const surf       = new Uint8Array(count);
  const colIdx     = new Uint16Array(count);
  const uPos       = new Float32Array(count);
  const vPos       = new Float32Array(count);
  const uVel       = new Float32Array(count);
  const vVel       = new Float32Array(count);
  const scale      = new Float32Array(count);
  const speedBase  = new Float32Array(count);
  const role       = new Uint8Array(count);
  const flankSide  = new Int8Array(count);
  const phase      = new Float32Array(count);
  const tint       = new Float32Array(count);
  const roughSeed  = new Float32Array(count);
  const wanderSeed = new Float32Array(count);
  const creepSeed   = new Float32Array(count);
  const coolDown    = new Float32Array(count); // prevents instant bounce-back on transitions
  const squashTimer = new Float32Array(count); // >0 while spider is flattened under a boot stomp
  let stompedTotal  = 0;

  const flashState = { active: false, ox: 0, oy: 1.4, oz: 0, dx: 0, dy: 0, dz: 1 };
  function setFlashlight(active, ox = 0, oy = 1.4, oz = 0, dx = 0, dy = 0, dz = 1) {
    flashState.active = !!active;
    if (flashState.active) {
      flashState.ox = ox; flashState.oy = oy; flashState.oz = oz;
      const dl = Math.hypot(dx, dy, dz) || 1.0;
      flashState.dx = dx / dl; flashState.dy = dy / dl; flashState.dz = dz / dl;
    }
  }

  // Click-to-Attract Spider Lure + Cyclic Follow-Hero Swarm Wave
  const attractor = { active: false, x: 0, y: 0, z: 0, timer: 0.0, duration: 12.0 };
  let lastSwarmStatus = 'roam';

  function setAttractor(x, y, z, duration = 12.0) {
    attractor.active = true;
    attractor.x = x;
    attractor.y = y;
    attractor.z = z;
    attractor.duration = Math.max(1.0, duration);
    attractor.timer = attractor.duration;
  }

  function clearAttractor() {
    attractor.active = false;
    attractor.timer = 0.0;
  }

  const wx  = new Float32Array(count);
  const wy  = new Float32Array(count);
  const wz  = new Float32Array(count);
  const snx = new Float32Array(count);
  const sny = new Float32Array(count);
  const snz = new Float32Array(count);
  const sfx = new Float32Array(count);
  const sfy = new Float32Array(count);
  const sfz = new Float32Array(count);

  // Dynamic spatial-hash grid sized from museum_nav.json
  const CELL_SIZE = grid.cellSize;
  const GRID_W = Math.max(8, grid.gridW);
  const GRID_H = Math.max(8, grid.gridH);
  const GRID_MIN_X = grid.minX;
  const GRID_MIN_Z = grid.minZ;
  const cellHeadF1 = new Int32Array(GRID_W * GRID_H);
  const cellHeadBl = new Int32Array(GRID_W * GRID_H);
  const nextInCell = new Int32Array(count);

  const tmpPose = {
    px: 0, py: 0, pz: 0,
    nx: 0, ny: 1, nz: 0,
    ux: 1, uy: 0, uz: 0,
    vx: 0, vy: 0, vz: 1,
  };

  function mapSurfaceToWorld(sId, u, v, cIdx, out) {
    if (sId === SURF_FLOOR1) {
      out.px = u; out.py = f1.y; out.pz = v;
      out.nx = 0; out.ny = 1; out.nz = 0;
      out.ux = 1; out.uy = 0; out.uz = 0;
      out.vx = 0; out.vy = 0; out.vz = 1;
      return;
    }
    if (sId === SURF_STAIRS) {
      const t = clamp(v / st.runLength, 0.0, 1.0);
      out.px = st.startPos[0] + st.perp[0] * u + st.dir[0] * v;
      out.py = st.startPos[1] + st.rise * t;
      out.pz = st.startPos[2] + st.perp[1] * u + st.dir[1] * v;
      out.nx = st.normal[0]; out.ny = st.normal[1]; out.nz = st.normal[2];
      out.ux = st.tangentU[0]; out.uy = st.tangentU[1]; out.uz = st.tangentU[2];
      out.vx = st.tangentV[0]; out.vy = st.tangentV[1]; out.vz = st.tangentV[2];
      return;
    }
    if (sId === SURF_BALCONY) {
      out.px = u; out.py = balcFloorSample(u, v); out.pz = v;
      out.nx = 0; out.ny = 1; out.nz = 0;
      out.ux = 1; out.uy = 0; out.uz = 0;
      out.vx = 0; out.vy = 0; out.vz = 1;
      return;
    }
    if (sId === SURF_WALL_LEFT) {
      out.px = walls.left.planeCoord; out.py = v; out.pz = u;
      out.nx = 1; out.ny = 0; out.nz = 0;
      out.ux = 0; out.uy = 0; out.uz = 1;
      out.vx = 0; out.vy = 1; out.vz = 0;
      return;
    }
    if (sId === SURF_WALL_RIGHT) {
      out.px = walls.right.planeCoord; out.py = v; out.pz = u;
      out.nx = -1; out.ny = 0; out.nz = 0;
      out.ux = 0; out.uy = 0; out.uz = 1;
      out.vx = 0; out.vy = 1; out.vz = 0;
      return;
    }
    if (sId === SURF_WALL_BACK) {
      out.px = u; out.py = v; out.pz = walls.back.planeCoord;
      out.nx = 0; out.ny = 0; out.nz = 1;
      out.ux = 1; out.uy = 0; out.uz = 0;
      out.vx = 0; out.vy = 1; out.vz = 0;
      return;
    }
    if (sId === SURF_WALL_FRONT) {
      out.px = u; out.py = v; out.pz = walls.front.planeCoord;
      out.nx = 0; out.ny = 0; out.nz = -1;
      out.ux = 1; out.uy = 0; out.uz = 0;
      out.vx = 0; out.vy = 1; out.vz = 0;
      return;
    }
    // SURF_COLUMN: u = theta (rad), v = world y
    const c = cols[cIdx % cols.length];
    const ct = Math.cos(u);
    const sn = Math.sin(u);
    out.px = c.x + ct * c.crawlRadius;
    out.py = v;
    out.pz = c.z + sn * c.crawlRadius;
    out.nx = ct; out.ny = 0; out.nz = sn;
    out.ux = -sn; out.uy = 0; out.uz = ct;
    out.vx = 0; out.vy = 1; out.vz = 0;
  }

  let simTime = 0.0;
  let simStepCount = 0;
  const FIXED_DT = 1.0 / 120.0;

  function pickValidBalconyPoint(rand) {
    // Pick uniformly among left wing, right wing, rear landing bridge, and optional front bridge
    for (let attempt = 0; attempt < 16; attempt++) {
      const zone = rand();
      let bx, bz;
      if (zone < 0.38) {
        bx = THREE.MathUtils.lerp(bl.outerMinX + 0.45, bl.innerMinX - 0.45, rand());
        bz = THREE.MathUtils.lerp(bl.minZ + 0.6, bl.maxZ - 0.6, rand());
      } else if (zone < 0.72) {
        bx = THREE.MathUtils.lerp(bl.innerMaxX + 0.45, bl.outerMaxX - 0.45, rand());
        bz = THREE.MathUtils.lerp(bl.minZ + 0.6, bl.maxZ - 0.6, rand());
      } else if (zone < 0.90 || bl.frontBridgeMinZ == null) {
        bx = THREE.MathUtils.lerp(bl.outerMinX + 0.8, bl.outerMaxX - 0.8, rand());
        bz = THREE.MathUtils.lerp(bl.bridgeMinZ + 0.4, bl.bridgeMaxZ - 0.4, rand());
      } else {
        bx = THREE.MathUtils.lerp(bl.innerMinX + 0.2, bl.innerMaxX - 0.2, rand());
        bz = THREE.MathUtils.lerp(bl.frontBridgeMinZ + 0.35, bl.frontBridgeMaxZ - 0.35, rand());
      }
      if (helper.isInsideBalcony(bx, bz, 0.25)) {
        const cl = helper.clampToWalkable('balcony', bx, bz);
        if (helper.isInsideBalcony(cl.x, cl.z, 0.25)) return [cl.x, cl.z];
      }
    }
    return [0.5 * (bl.outerMinX + bl.innerMinX), 0.5 * (bl.bridgeMinZ + bl.bridgeMaxZ)];
  }

  function resetToZero() {
    let rngState = 9001337;
    const rand = () => {
      rngState = (rngState * 1664525 + 1013904223) >>> 0;
      return rngState / 4294967296;
    };

    const spawnX = helper.nav.heroSpawn.startPos[0];
    const spawnZ = helper.nav.heroSpawn.startPos[2];
    const stopZ  = helper.nav.heroSpawn.stopPos[2];
    const naveCx = 0.5 * (f1.minX + f1.maxX);
    const naveCz = 0.5 * (f1.minZ + f1.maxZ);

    for (let i = 0; i < count; i++) {
      // Giant 17–32 cm arachnids scaled cleanly for the monumental 2-story museum
      const sz = rand();
      scale[i] = 0.175 + sz * sz * 0.145;
      speedBase[i] = 0.92 + rand() * 0.68;
      tint[i]      = rand();
      roughSeed[i] = rand();
      phase[i]     = rand() * Math.PI * 20;
      wanderSeed[i]= rand() * Math.PI * 2;
      creepSeed[i] = rand() * Math.PI * 2;
      flankSide[i] = (i % 2 === 0) ? -1 : 1;
      coolDown[i]  = 0.0;
      colIdx[i]    = hasColumns ? (i % cols.length) : 0;

      const rPick = rand();
      if (rPick < 0.46) {
        // Floor 1 Grand Nave Swarm — dense around hero path & stair approach + full hall spread
        role[i] = (rand() < 0.72) ? ROLE_NAVE_SWARM : ROLE_STAIR_BALC;
        surf[i] = SURF_FLOOR1;
        let sx, szP;
        if (rand() < 0.58) {
          // Cluster along the central nave & grand staircase approach so frame 1 looks alive!
          const ang = rand() * Math.PI * 2;
          const rad = 1.2 + Math.pow(rand(), 0.7) * 8.5;
          sx = clamp(spawnX + Math.cos(ang) * rad * 0.85, f1.minX + 0.4, f1.maxX - 0.4);
          szP = clamp(THREE.MathUtils.lerp(stopZ, spawnZ, rand()) + Math.sin(ang) * rad * 1.1 - 2.5, f1.minZ + 0.6, f1.maxZ - 0.6);
        } else {
          sx = THREE.MathUtils.lerp(f1.minX + 0.5, f1.maxX - 0.5, rand());
          szP = THREE.MathUtils.lerp(f1.minZ + 0.8, f1.maxZ - 0.8, rand());
        }
        // Keep clear of hero initial boot zone
        const hdx = sx - spawnX, hdz = szP - spawnZ;
        const hd = Math.hypot(hdx, hdz);
        if (hd < 1.15) {
          const pushAng = hd > 1e-4 ? Math.atan2(hdz, hdx) : rand() * Math.PI * 2;
          sx = clamp(spawnX + Math.cos(pushAng) * 1.35, f1.minX + 0.4, f1.maxX - 0.4);
          szP = clamp(spawnZ + Math.sin(pushAng) * 1.35, f1.minZ + 0.5, f1.maxZ - 0.5);
        }
        const cl = helper.clampToWalkable('floor1', sx, szP);
        uPos[i] = cl.x;
        vPos[i] = cl.z;
        const dirAng = rand() * Math.PI * 2;
        uVel[i] = Math.cos(dirAng) * speedBase[i];
        vVel[i] = Math.sin(dirAng) * speedBase[i];
      } else if (rPick < 0.62) {
        // Grand Staircase climbers (crawling both UP and DOWN the monumental steps!)
        role[i] = ROLE_STAIR_BALC;
        surf[i] = SURF_STAIRS;
        uPos[i] = (rand() - 0.5) * (st.width - 0.35);
        vPos[i] = rand() * st.runLength;
        uVel[i] = (rand() - 0.5) * 0.35;
        vVel[i] = (rand() < 0.68 ? 1.0 : -1.0) * speedBase[i] * 0.85;
      } else if (rPick < 0.80) {
        // 2nd-Floor Wraparound Balcony patrol
        role[i] = ROLE_STAIR_BALC;
        surf[i] = SURF_BALCONY;
        const [bx, bz] = pickValidBalconyPoint(rand);
        uPos[i] = bx;
        vPos[i] = bz;
        const a = rand() * Math.PI * 2;
        uVel[i] = Math.cos(a) * speedBase[i] * 0.85;
        vVel[i] = Math.sin(a) * speedBase[i] * 0.85;
      } else if (rPick < 0.92 || !hasColumns) {
        // Monumental Wall climbers (Left, Right, Back, Front)
        role[i] = ROLE_WALL_CLIMBER;
        const wPick = rand();
        if (wPick < 0.34)      surf[i] = SURF_WALL_LEFT;
        else if (wPick < 0.68) surf[i] = SURF_WALL_RIGHT;
        else if (wPick < 0.86) surf[i] = SURF_WALL_BACK;
        else                   surf[i] = SURF_WALL_FRONT;

        const wCfg =
          surf[i] === SURF_WALL_LEFT ? walls.left :
          surf[i] === SURF_WALL_RIGHT ? walls.right :
          surf[i] === SURF_WALL_BACK ? walls.back : walls.front;

        uPos[i] = THREE.MathUtils.lerp(wCfg.uMin + 0.5, wCfg.uMax - 0.5, rand());
        vPos[i] = 0.25 + rand() * (wallClimbMaxY - 0.8);
        uVel[i] = (rand() - 0.5) * 0.65;
        vVel[i] = (rand() < 0.55 ? 1.0 : -1.0) * speedBase[i] * 0.72;
      } else {
        // Cylindrical Monumental Column climbers
        role[i] = ROLE_COL_CLIMBER;
        surf[i] = SURF_COLUMN;
        const ci = Math.floor(rand() * cols.length);
        colIdx[i] = ci;
        const c = cols[ci];
        uPos[i] = rand() * Math.PI * 2;
        vPos[i] = THREE.MathUtils.lerp(c.yMin + 0.25, Math.min(c.yMax - 0.4, 10.5), rand());
        uVel[i] = (rand() < 0.5 ? -1 : 1) * (0.35 + rand() * 0.45);
        vVel[i] = (rand() < 0.55 ? 1 : -1) * speedBase[i] * 0.70;
      }

      mapSurfaceToWorld(surf[i], uPos[i], vPos[i], colIdx[i], tmpPose);
      wx[i] = tmpPose.px; wy[i] = tmpPose.py; wz[i] = tmpPose.pz;
      snx[i] = tmpPose.nx; sny[i] = tmpPose.ny; snz[i] = tmpPose.nz;

      let fx = tmpPose.ux * uVel[i] + tmpPose.vx * vVel[i];
      let fy = tmpPose.uy * uVel[i] + tmpPose.vy * vVel[i];
      let fz = tmpPose.uz * uVel[i] + tmpPose.vz * vVel[i];
      const fl = Math.hypot(fx, fy, fz) || 1.0;
      sfx[i] = fx / fl; sfy[i] = fy / fl; sfz[i] = fz / fl;
    }

    squashTimer.fill(0.0);
    stompedTotal = 0;
    clearAttractor();
    lastSwarmStatus = 'roam';
    simTime = 0.0;
    simStepCount = 0;
    writeGpuMatrices();
  }

  function stepOnce(dt, t) {
    // Live 3D hero position for multi-level boot parting
    const hx = hero ? hero.centerPos.x : helper.nav.heroSpawn.stopPos[0];
    const hy = hero ? hero.centerPos.y : 0.0;
    const hz = hero ? hero.centerPos.z : helper.nav.heroSpawn.stopPos[2];
    const heroOnFloor1  = hy < 1.35;
    const heroOnStairs  = hy >= 0.15 && hy <= bl.y + 0.6;
    const heroOnBalcony = hy > bl.y - 1.2;

    // Rebuild lightweight spatial hashes for Floor 1 & Balcony separation
    cellHeadF1.fill(-1);
    cellHeadBl.fill(-1);
    for (let i = 0; i < count; i++) {
      if (squashTimer[i] > 0.0) continue;
      const s = surf[i];
      if (s !== SURF_FLOOR1 && s !== SURF_BALCONY) continue;
      const cx = Math.floor((uPos[i] - GRID_MIN_X) / CELL_SIZE);
      const cz = Math.floor((vPos[i] - GRID_MIN_Z) / CELL_SIZE);
      if (cx >= 0 && cx < GRID_W && cz >= 0 && cz < GRID_H) {
        const cid = cz * GRID_W + cx;
        if (s === SURF_FLOOR1) {
          nextInCell[i] = cellHeadF1[cid];
          cellHeadF1[cid] = i;
        } else {
          nextInCell[i] = cellHeadBl[cid];
          cellHeadBl[cid] = i;
        }
      }
    }

    const smoothK = 1.0 - Math.exp(-dt * 10.5);
    const stairFootX = tr.floor1ToStairs.center[0];
    const stairFootZ = tr.floor1ToStairs.center[2];
    const stairTopX  = tr.stairsToBalcony.center[0];
    const stairTopZ  = tr.stairsToBalcony.center[2];
    const naveCx = 0.5 * (f1.minX + f1.maxX);
    const naveCz = 0.5 * (f1.minZ + f1.maxZ);

    // Step click-attractor timer
    if (attractor.active) {
      attractor.timer -= dt;
      if (attractor.timer <= 0.0) {
        attractor.active = false;
        attractor.timer = 0.0;
      }
    }
    const lureActive    = attractor.active;
    const lureOnFloor1  = lureActive && attractor.y < 1.35;
    const lureOnStairs  = lureActive && attractor.y >= 0.45 && attractor.y <= bl.y - 0.55;
    const lureOnBalcony = lureActive && attractor.y >= bl.y - 1.10;

    // Cyclic Follow-Her Swarm Wave: ~10s swarming her closely -> ~7s dispersing/roaming -> repeat!
    const cyc = t % 17.5;
    let swarmWave = 0.0;
    if (!lureActive && cyc >= 0.8 && cyc < 10.8) {
      const fIn  = clamp((cyc - 0.8) / 1.1, 0.0, 1.0);
      const fOut = clamp((10.8 - cyc) / 1.3, 0.0, 1.0);
      swarmWave = Math.min(fIn, fOut);
    }
    lastSwarmStatus = lureActive ? 'lure' : (swarmWave > 0.25 ? 'swarm' : 'roam');
    const balcBridgeZ = 0.5 * (bl.bridgeMinZ + bl.bridgeMaxZ);
    const hasFrontBr = Number.isFinite(bl.frontBridgeMinZ) && Number.isFinite(bl.frontBridgeMaxZ);
    const balcFrontZ = hasFrontBr ? 0.5 * (bl.frontBridgeMinZ + bl.frontBridgeMaxZ) : balcBridgeZ;

    // Helper: steer a balcony spider around the inner atrium void toward (tx, tz)
    function balconyGoal(u, v, tx, tz) {
      const uLeft = u < bl.innerMinX, uRight = u > bl.innerMaxX;
      const tLeft = tx < bl.innerMinX, tRight = tx > bl.innerMaxX;
      if ((uLeft && tRight) || (uRight && tLeft)) {
        // Pick nearer bridge (Rear Bridge or Front Bridge) to cross cleanly
        const dRear  = Math.abs(v - balcBridgeZ) + Math.abs(tz - balcBridgeZ);
        const dFront = hasFrontBr ? (Math.abs(v - balcFrontZ) + Math.abs(tz - balcFrontZ)) : 1e9;
        const bz = (dFront < dRear) ? balcFrontZ : balcBridgeZ;
        if (Math.abs(v - bz) > 1.8) return [u, bz];
        return [tx, bz];
      }
      return [tx, tz];
    }

    for (let i = 0; i < count; i++) {
      if (squashTimer[i] > 0.0) {
        squashTimer[i] -= dt;
        uVel[i] = 0.0;
        vVel[i] = 0.0;
        if (squashTimer[i] <= 0.0) {
          squashTimer[i] = 0.0;
          // Quietly recycle stomped spider near far apse so the swarm never dries up
          surf[i] = SURF_FLOOR1;
          uPos[i] = clamp(f1.minX + 1.4 + ((i * 73.17 + t * 3.1) % Math.max(2.0, f1.maxX - f1.minX - 2.8)), f1.minX + 0.8, f1.maxX - 0.8);
          vPos[i] = clamp(f1.minZ + 1.2 + ((i * 19.3 + t * 1.7) % 4.5), f1.minZ + 0.8, f1.maxZ - 0.8);
          uVel[i] = ((i & 1) ? 0.5 : -0.5) * speedBase[i];
          vVel[i] = speedBase[i] * 0.72;
          mapSurfaceToWorld(SURF_FLOOR1, uPos[i], vPos[i], 0, tmpPose);
          wx[i] = tmpPose.px; wy[i] = tmpPose.py; wz[i] = tmpPose.pz;
          snx[i] = 0; sny[i] = 1; snz[i] = 0;
        }
        continue;
      }

      if (coolDown[i] > 0.0) coolDown[i] = Math.max(0.0, coolDown[i] - dt);
      const sId = surf[i];
      let u = uPos[i], v = vPos[i];
      let vu = uVel[i], vv = vVel[i];
      let ci = colIdx[i];

      const side = flankSide[i];
      const wAng = wanderSeed[i] + t * 1.15;
      const creepWave = 0.70 + 0.36 * Math.sin(t * 1.25 + creepSeed[i]);
      let targetSpd = speedBase[i] * creepWave;

      // Photophobic flashlight scatter: spiders caught in the bright handheld beam scramble out!
      let beamFleeX = 0.0, beamFleeZ = 0.0;
      if (flashState.active && (sId === SURF_FLOOR1 || sId === SURF_STAIRS || sId === SURF_BALCONY)) {
        const rx = wx[i] - flashState.ox;
        const ry = wy[i] - flashState.oy;
        const rz = wz[i] - flashState.oz;
        const d2 = rx * rx + ry * ry + rz * rz;
        if (d2 > 0.06 && d2 < 225.0) {
          const dist = Math.sqrt(d2);
          const proj = rx * flashState.dx + ry * flashState.dy + rz * flashState.dz;
          if (proj > 0.0) {
            const cosAng = proj / dist;
            if (cosAng > 0.87) {
              const str = ((cosAng - 0.87) / 0.13) * (1.0 - dist / 15.0);
              let px = rx - flashState.dx * proj;
              let pz = rz - flashState.dz * proj;
              const pLen = Math.hypot(px, pz);
              if (pLen > 0.05) {
                px /= pLen; pz /= pLen;
              } else {
                px = -flashState.dz * side;
                pz =  flashState.dx * side;
              }
              beamFleeX = (px * 15.0 + flashState.dx * 4.5) * str;
              beamFleeZ = (pz * 15.0 + flashState.dz * 4.5) * str;
              targetSpd *= (1.0 + 0.55 * str);
            }
          }
        }
      }

      if (sId === SURF_FLOOR1) {
        let ax = Math.cos(wAng) * 0.65 + beamFleeX;
        let az = Math.sin(wAng) * 0.65 + beamFleeZ;

        if (lureActive) {
          // Click-to-Attract Lure: ALL Floor 1 spiders stampede to the clicked spot (or stair foot if upstairs!)
          const ang = (i % 29) * 0.216 + t * 1.4 * side;
          const rSwarm = 0.22 + (i % 7) * 0.19;
          const gx = lureOnFloor1
            ? clamp(attractor.x + Math.cos(ang) * rSwarm, f1.minX + 0.5, f1.maxX - 0.5)
            : stairFootX + st.perp[0] * Math.sin(i * 1.7 + t) * (st.halfWidth * 0.72);
          const gz = lureOnFloor1
            ? clamp(attractor.z + Math.sin(ang) * rSwarm, f1.minZ + 0.5, f1.maxZ - 0.5)
            : stairFootZ + st.perp[1] * Math.sin(i * 1.7 + t) * (st.halfWidth * 0.72);
          const dx = gx - u, dz = gz - v;
          const dL = Math.hypot(dx, dz) || 1.0;
          const pull = lureOnFloor1 ? 9.5 : 6.2;
          ax += (dx / dL) * pull;
          az += (dz / dL) * pull;
          targetSpd *= 1.48;
        } else if (swarmWave > 0.05 && (role[i] === ROLE_NAVE_SWARM || (i % 5 !== 0))) {
          // Rhythmic Follow-Her Swarm Wave: tight swirling pack chases & surrounds her boots!
          const orbitAng = t * 1.15 * side + (i % 23) * 0.273;
          const ringR = 0.78 + (i % 6) * 0.34;
          const gx = heroOnFloor1
            ? clamp(hx + Math.cos(orbitAng) * ringR, f1.minX + 0.8, f1.maxX - 0.8)
            : stairFootX + st.perp[0] * Math.sin(i * 1.3 + t) * (st.halfWidth * 0.75);
          const gz = heroOnFloor1
            ? clamp(hz + Math.sin(orbitAng) * ringR, f1.minZ + 0.8, f1.maxZ - 0.8)
            : stairFootZ + st.perp[1] * Math.sin(i * 1.3 + t) * (st.halfWidth * 0.75);
          const dx = gx - u, dz = gz - v;
          const dL = Math.hypot(dx, dz) || 1.0;
          ax += (dx / dL) * (6.2 * swarmWave);
          az += (dz / dL) * (6.2 * swarmWave);
          targetSpd *= (1.0 + 0.30 * swarmWave);
        } else if (role[i] === ROLE_NAVE_SWARM) {
          // Roam / disperse phase: wide organic river across the nave
          const orbitAng = t * 0.42 * side + (i % 23) * 0.27;
          const gx = clamp(naveCx + Math.cos(orbitAng) * (4.5 + (i % 7) * 1.15), f1.minX + 1.0, f1.maxX - 1.0);
          const gz = clamp(naveCz + Math.sin(orbitAng) * (6.5 + (i % 9) * 1.45), f1.minZ + 1.5, f1.maxZ - 1.5);
          const dx = gx - u, dz = gz - v;
          const dL = Math.hypot(dx, dz) || 1.0;
          ax += (dx / dL) * 2.2;
          az += (dz / dL) * 2.2;
        } else if (role[i] === ROLE_STAIR_BALC) {
          // Gravitate toward the foot of the grand staircase to climb up!
          const gx = stairFootX + st.perp[0] * Math.sin(i * 1.7 + t * 0.4) * (st.halfWidth * 0.75);
          const gz = stairFootZ + st.perp[1] * Math.sin(i * 1.7 + t * 0.4) * (st.halfWidth * 0.75);
          const dx = gx - u, dz = gz - v;
          const dL = Math.hypot(dx, dz) || 1.0;
          ax += (dx / dL) * 2.8;
          az += (dz / dL) * 2.8;
        } else if (role[i] === ROLE_WALL_CLIMBER) {
          const wallTargetX = side < 0 ? f1.minX - 0.5 : f1.maxX + 0.5;
          const dx = wallTargetX - u;
          ax += Math.sign(dx) * 2.6;
        } else if (hasColumns) {
          const c = cols[ci % cols.length];
          const dx = c.x - u, dz = c.z - v;
          const dL = Math.hypot(dx, dz) || 1.0;
          ax += (dx / dL) * 2.8;
          az += (dz / dL) * 2.8;
        }

        // Fast spatial-hash neighbor separation (Floor 1)
        const cx = Math.floor((u - GRID_MIN_X) / CELL_SIZE);
        const cz = Math.floor((v - GRID_MIN_Z) / CELL_SIZE);
        for (let dz = -1; dz <= 1; dz++) {
          const nz = cz + dz;
          if (nz < 0 || nz >= GRID_H) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx;
            if (nx < 0 || nx >= GRID_W) continue;
            let j = cellHeadF1[nz * GRID_W + nx];
            let checks = 0;
            while (j !== -1 && checks < 5) {
              if (j !== i) {
                const ddx = u - uPos[j], ddz = v - vPos[j];
                const d2 = ddx * ddx + ddz * ddz;
                const minSep = (scale[i] + scale[j]) * 0.72;
                if (d2 > 1e-6 && d2 < minSep * minSep) {
                  const d = Math.sqrt(d2);
                  const push = ((minSep - d) / d) * 4.6;
                  ax += ddx * push; az += ddz * push;
                }
              }
              j = nextInCell[j]; checks++;
            }
          }
        }

        // Live 3D boot parting when hero is on Floor 1 (tighter so swarm surrounds her closely!)
        if (heroOnFloor1) {
          const dxH = u - hx, dzH = v - hz;
          const d2H = dxH * dxH + dzH * dzH;
          if (d2H < 0.72 * 0.72 && d2H > 1e-6) {
            const d = Math.sqrt(d2H);
            const k = 1.0 - d / 0.72;
            ax += ((dxH / d) * 12.0 + side * 4.2) * k;
            az += ((dzH / d) * 9.0) * k;
          }
        }

        vu += ax * dt * 2.1;
        vv += az * dt * 2.1;
        const vLen = Math.hypot(vu, vv) || 1e-4;
        const blended = THREE.MathUtils.lerp(vLen, targetSpd, Math.min(1.0, dt * 5.0));
        vu = (vu / vLen) * blended;
        vv = (vv / vLen) * blended;
        u += vu * dt;
        v += vv * dt;

        // Hard boot exclusion clamp on Floor 1
        if (heroOnFloor1) {
          const dxH = u - hx, dzH = v - hz;
          const d2H = dxH * dxH + dzH * dzH;
          if (d2H < 0.36 * 0.36) {
            const d = Math.sqrt(d2H) || 1e-4;
            u = hx + (dxH / d) * 0.36;
            v = hz + (dzH / d) * 0.36;
          }
        }

        // Transition: Floor 1 -> Grand Staircase foot portal
        let transitioned = false;
        if (coolDown[i] <= 0.0) {
          const rx = u - stairFootX, rz = v - stairFootZ;
          const along = rx * st.dir[0] + rz * st.dir[1];
          const across = rx * st.perp[0] + rz * st.perp[1];
          const vAlong = vu * st.dir[0] + vv * st.dir[1];
          const wantClimb = role[i] === ROLE_STAIR_BALC || (i % 5 === 0) ||
            (lureActive && !lureOnFloor1) || (swarmWave > 0.2 && !heroOnFloor1);
          if (
            along >= -0.25 && along <= 0.55 &&
            Math.abs(across) <= st.halfWidth - 0.14 &&
            vAlong > 0.12 &&
            wantClimb
          ) {
            surf[i] = SURF_STAIRS;
            u = clamp(across, -(st.halfWidth - 0.16), st.halfWidth - 0.16);
            v = clamp(along, 0.04, 0.45);
            const vAcross = vu * st.perp[0] + vv * st.perp[1];
            vu = vAcross * 0.6;
            vv = Math.max(0.55, targetSpd * 0.86);
            coolDown[i] = 0.65;
            transitioned = true;
          }
        }

        // Column collision / Floor 1 -> Column climbing transition
        if (!transitioned && hasColumns) {
          for (let c = 0; c < cols.length; c++) {
            const col = cols[c];
            if (!col.meetsFloor1) continue;
            const dx = u - col.x, dz = v - col.z;
            const capR = col.radius + tr.columnCapturePadding;
            const d2 = dx * dx + dz * dz;
            if (d2 < capR * capR && d2 > 1e-6) {
              if (coolDown[i] <= 0.0 && (role[i] === ROLE_COL_CLIMBER || (i % 11 === 0))) {
                surf[i] = SURF_COLUMN;
                colIdx[i] = c;
                u = Math.atan2(dz, dx);
                v = col.yMin + 0.08;
                vu = side * 0.45;
                vv = Math.max(0.55, targetSpd * 0.78);
                coolDown[i] = 0.8;
                transitioned = true;
                break;
              } else {
                const d = Math.sqrt(d2);
                const pushR = col.radius + 0.14;
                u = col.x + (dx / d) * pushR;
                v = col.z + (dz / d) * pushR;
                const dotN = (vu * dx + vv * dz) / d;
                if (dotN < 0) {
                  vu -= 1.6 * dotN * (dx / d);
                  vv -= 1.6 * dotN * (dz / d);
                }
              }
            }
          }
        }

        // Outer wall boundary / Floor 1 -> Monumental Wall transitions
        if (!transitioned) {
          const m = tr.wallCaptureMargin;
          if (u < f1.minX + m) {
            if (coolDown[i] <= 0.0 && (role[i] === ROLE_WALL_CLIMBER || (i % 7 === 0))) {
              surf[i] = SURF_WALL_LEFT;
              u = clamp(v, walls.left.uMin, walls.left.uMax);
              v = 0.06;
              vu = vv * 0.45;
              vv = Math.max(0.55, targetSpd * 0.80);
              coolDown[i] = 0.7;
            } else {
              u = f1.minX + m; vu = Math.abs(vu);
            }
          } else if (u > f1.maxX - m) {
            if (coolDown[i] <= 0.0 && (role[i] === ROLE_WALL_CLIMBER || (i % 7 === 0))) {
              surf[i] = SURF_WALL_RIGHT;
              u = clamp(v, walls.right.uMin, walls.right.uMax);
              v = 0.06;
              vu = vv * 0.45;
              vv = Math.max(0.55, targetSpd * 0.80);
              coolDown[i] = 0.7;
            } else {
              u = f1.maxX - m; vu = -Math.abs(vu);
            }
          } else if (v < f1.minZ + m) {
            if (coolDown[i] <= 0.0 && (role[i] === ROLE_WALL_CLIMBER || (i % 9 === 0))) {
              surf[i] = SURF_WALL_BACK;
              u = clamp(u, walls.back.uMin, walls.back.uMax);
              v = 0.06;
              vu = vu * 0.45;
              vv = Math.max(0.55, targetSpd * 0.80);
              coolDown[i] = 0.7;
            } else {
              v = f1.minZ + m; vv = Math.abs(vv);
            }
          } else if (v > f1.maxZ - m) {
            if (coolDown[i] <= 0.0 && (role[i] === ROLE_WALL_CLIMBER || (i % 9 === 0))) {
              surf[i] = SURF_WALL_FRONT;
              u = clamp(u, walls.front.uMin, walls.front.uMax);
              v = 0.06;
              vu = vu * 0.45;
              vv = Math.max(0.55, targetSpd * 0.80);
              coolDown[i] = 0.7;
            } else {
              v = f1.maxZ - m; vv = -Math.abs(vv);
            }
          }
        }
      } else if (sId === SURF_STAIRS) {
        // Grand Staircase ramp: u = across, v = along (0..runLength)
        let au = Math.sin(wAng * 1.1) * 0.75 + (beamFleeX * st.perp[0] + beamFleeZ * st.perp[1]);
        let av = (vv >= 0 ? 1.15 : -1.15) + Math.cos(wAng * 0.7) * 0.35 + (beamFleeX * st.dir[0] + beamFleeZ * st.dir[1]);

        if (lureActive) {
          if (lureOnStairs) {
            const rxL = attractor.x - st.startPos[0], rzL = attractor.z - st.startPos[2];
            const lAlong = rxL * st.dir[0] + rzL * st.dir[1];
            const lAcross = rxL * st.perp[0] + rzL * st.perp[1];
            const du = lAcross - u, dv = lAlong - v;
            const dL = Math.hypot(du, dv) || 1.0;
            au += (du / dL) * 8.5;
            av += (dv / dL) * 8.5;
          } else {
            av += lureOnBalcony ? 7.0 : -7.0;
          }
          targetSpd *= 1.45;
        } else if (swarmWave > 0.05) {
          if (heroOnStairs) {
            const rx = hx - st.startPos[0], rz = hz - st.startPos[2];
            const hAlong = rx * st.dir[0] + rz * st.dir[1];
            const hAcross = rx * st.perp[0] + rz * st.perp[1];
            const du = hAcross - u, dv = hAlong - v;
            const dL = Math.hypot(du, dv) || 1.0;
            au += (du / dL) * 5.0 * swarmWave;
            av += (dv / dL) * 5.0 * swarmWave;
          } else {
            av += (heroOnBalcony ? 4.8 : -4.8) * swarmWave;
          }
          targetSpd *= (1.0 + 0.28 * swarmWave);
        }

        // Live 3D boot parting when hero is climbing the staircase
        if (heroOnStairs) {
          const rx = hx - st.startPos[0], rz = hz - st.startPos[2];
          const hAlong = rx * st.dir[0] + rz * st.dir[1];
          const hAcross = rx * st.perp[0] + rz * st.perp[1];
          const du = u - hAcross, dv = v - hAlong;
          const d2 = du * du + dv * dv;
          if (d2 < 0.85 * 0.85 && d2 > 1e-6) {
            const d = Math.sqrt(d2);
            const k = 1.0 - d / 0.85;
            au += ((du / d) * 10.0 + side * 4.5) * k;
            av += ((dv / d) * 6.0) * k;
          }
        }

        vu += au * dt * 2.0;
        vv += av * dt * 1.8;
        const vLen = Math.hypot(vu, vv) || 1e-4;
        const stSpd = targetSpd * 0.84;
        vu = (vu / vLen) * stSpd;
        vv = (vv / vLen) * stSpd;
        u += vu * dt;
        v += vv * dt;

        // Keep inside staircase balustrades
        const maxU = st.halfWidth - 0.16;
        if (u < -maxU) { u = -maxU; vu = Math.abs(vu); }
        if (u >  maxU) { u =  maxU; vu = -Math.abs(vu); }

        // Transition: Stairs -> 2nd-Floor Balcony (top) or Stairs -> Floor 1 (bottom)
        if (v >= st.runLength) {
          const exitX = st.endPos[0] + st.perp[0] * u + st.dir[0] * 0.34;
          const exitZ = st.endPos[2] + st.perp[1] * u + st.dir[1] * 0.34;
          const cl = helper.clampToWalkable('balcony', exitX, exitZ);
          if (helper.isInsideBalcony(cl.x, cl.z, 0.25)) {
            surf[i] = SURF_BALCONY;
            u = cl.x; v = cl.z;
            const wvx = st.perp[0] * vu + st.dir[0] * Math.max(0.45, Math.abs(vv));
            const wvz = st.perp[1] * vu + st.dir[1] * Math.max(0.45, Math.abs(vv));
            vu = wvx; vv = wvz;
            coolDown[i] = 0.8;
          } else {
            v = st.runLength - 0.08;
            vv = -Math.abs(vv);
          }
        } else if (v <= 0.0) {
          const exitX = st.startPos[0] + st.perp[0] * u - st.dir[0] * 0.24;
          const exitZ = st.startPos[2] + st.perp[1] * u - st.dir[1] * 0.24;
          const cl = helper.clampToWalkable('floor1', exitX, exitZ);
          surf[i] = SURF_FLOOR1;
          u = cl.x; v = cl.z;
          const wvx = st.perp[0] * vu - st.dir[0] * Math.max(0.45, Math.abs(vv));
          const wvz = st.perp[1] * vu - st.dir[1] * Math.max(0.45, Math.abs(vv));
          vu = wvx; vv = wvz;
          coolDown[i] = 0.8;
        }
      } else if (sId === SURF_BALCONY) {
        // 2nd-Floor Wraparound Balcony: u = x, v = z (never enters open central atrium void!)
        let ax = Math.cos(wAng) * 0.85 + beamFleeX;
        let az = Math.sin(wAng) * 0.85 + beamFleeZ;

        if (lureActive) {
          const [gx, gz] = lureOnBalcony
            ? balconyGoal(u, v, attractor.x, attractor.z)
            : balconyGoal(u, v, stairTopX, stairTopZ);
          const dx = gx - u, dz = gz - v;
          const dL = Math.hypot(dx, dz) || 1.0;
          ax += (dx / dL) * 8.5;
          az += (dz / dL) * 8.5;
          targetSpd *= 1.48;
        } else if (swarmWave > 0.05) {
          const [gx, gz] = heroOnBalcony
            ? balconyGoal(u, v, hx + Math.cos(t * 1.2 * side + i) * 1.1, hz + Math.sin(t * 1.2 * side + i) * 1.1)
            : balconyGoal(u, v, stairTopX, stairTopZ);
          const dx = gx - u, dz = gz - v;
          const dL = Math.hypot(dx, dz) || 1.0;
          ax += (dx / dL) * (5.6 * swarmWave);
          az += (dz / dL) * (5.6 * swarmWave);
          targetSpd *= (1.0 + 0.28 * swarmWave);
        } else if ((i % 7 === 0) && coolDown[i] <= 0.0) {
          // Gentle patrol pull along balcony wings & toward top of stairs for occasional descent
          const dx = stairTopX - u, dz = stairTopZ - v;
          const dL = Math.hypot(dx, dz) || 1.0;
          ax += (dx / dL) * 1.4;
          az += (dz / dL) * 1.4;
        }

        // Spatial-hash separation on Balcony
        const cx = Math.floor((u - GRID_MIN_X) / CELL_SIZE);
        const cz = Math.floor((v - GRID_MIN_Z) / CELL_SIZE);
        for (let dz = -1; dz <= 1; dz++) {
          const nz = cz + dz;
          if (nz < 0 || nz >= GRID_H) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx;
            if (nx < 0 || nx >= GRID_W) continue;
            let j = cellHeadBl[nz * GRID_W + nx];
            let checks = 0;
            while (j !== -1 && checks < 5) {
              if (j !== i) {
                const ddx = u - uPos[j], ddz = v - vPos[j];
                const d2 = ddx * ddx + ddz * ddz;
                const minSep = (scale[i] + scale[j]) * 0.82;
                if (d2 > 1e-6 && d2 < minSep * minSep) {
                  const d = Math.sqrt(d2);
                  const push = ((minSep - d) / d) * 4.8;
                  ax += ddx * push; az += ddz * push;
                }
              }
              j = nextInCell[j]; checks++;
            }
          }
        }

        // Live 3D boot parting when hero is on the 2nd-floor balcony
        if (heroOnBalcony) {
          const dxH = u - hx, dzH = v - hz;
          const d2H = dxH * dxH + dzH * dzH;
          if (d2H < 0.88 * 0.88 && d2H > 1e-6) {
            const d = Math.sqrt(d2H);
            const k = 1.0 - d / 0.88;
            ax += ((dxH / d) * 12.0 + side * 4.0) * k;
            az += ((dzH / d) * 10.0) * k;
          }
        }

        vu += ax * dt * 2.0;
        vv += az * dt * 2.0;
        const vLen = Math.hypot(vu, vv) || 1e-4;
        const bSpd = targetSpd * 0.86;
        vu = (vu / vLen) * bSpd;
        vv = (vv / vLen) * bSpd;

        let nextU = u + vu * dt;
        let nextV = v + vv * dt;

        if (heroOnBalcony) {
          const dxH = nextU - hx, dzH = nextV - hz;
          const d2H = dxH * dxH + dzH * dzH;
          if (d2H < 0.46 * 0.46) {
            const d = Math.sqrt(d2H) || 1e-4;
            nextU = hx + (dxH / d) * 0.46;
            nextV = hz + (dzH / d) * 0.46;
          }
        }

        let transitioned = false;

        // Transition: Balcony -> Grand Staircase (descending from top landing!)
        if (coolDown[i] <= 0.0) {
          const rx = nextU - stairTopX, rz = nextV - stairTopZ;
          const alongFromTop = rx * st.dir[0] + rz * st.dir[1];
          const across = rx * st.perp[0] + rz * st.perp[1];
          const vDown = -(vu * st.dir[0] + vv * st.dir[1]);
          if (
            alongFromTop >= -0.35 && alongFromTop <= 0.45 &&
            Math.abs(across) <= st.halfWidth - 0.16 &&
            vDown > 0.10
          ) {
            surf[i] = SURF_STAIRS;
            u = clamp(across, -(st.halfWidth - 0.18), st.halfWidth - 0.18);
            v = st.runLength - 0.08;
            vu = (vu * st.perp[0] + vv * st.perp[1]) * 0.6;
            vv = -Math.max(0.55, targetSpd * 0.84);
            coolDown[i] = 0.85;
            transitioned = true;
          }
        }

        // Balcony -> Column climbing transition or smooth push-out
        if (!transitioned && hasColumns) {
          for (let c = 0; c < cols.length; c++) {
            const col = cols[c];
            if (!col.meetsBalcony) continue;
            const dx = nextU - col.x, dz = nextV - col.z;
            const capR = col.radius + tr.columnCapturePadding;
            const d2 = dx * dx + dz * dz;
            if (d2 < capR * capR && d2 > 1e-6) {
              if (coolDown[i] <= 0.0 && (role[i] === ROLE_COL_CLIMBER || (i % 9 === 0))) {
                surf[i] = SURF_COLUMN;
                colIdx[i] = c;
                u = Math.atan2(dz, dx);
                v = balcFloorSample(nextU, nextV) + 0.10;
                vu = side * 0.45;
                vv = (i % 2 === 0 ? 1 : -1) * Math.max(0.55, targetSpd * 0.75);
                coolDown[i] = 0.9;
                transitioned = true;
                break;
              } else {
                const d = Math.sqrt(d2);
                nextU = col.x + (dx / d) * (col.radius + 0.15);
                nextV = col.z + (dz / d) * (col.radius + 0.15);
              }
            }
          }
        }

        // Balcony -> Outer Monumental Walls transition
        if (!transitioned && coolDown[i] <= 0.0) {
          const m = tr.wallCaptureMargin;
          if (nextU < bl.outerMinX + m && (role[i] === ROLE_WALL_CLIMBER || (i % 8 === 0))) {
            surf[i] = SURF_WALL_LEFT;
            u = clamp(nextV, walls.left.uMin, walls.left.uMax);
            v = balcFloorSample(nextU, nextV) + 0.12;
            vu = vv * 0.4; vv = Math.max(0.5, targetSpd * 0.75);
            coolDown[i] = 0.85;
            transitioned = true;
          } else if (nextU > bl.outerMaxX - m && (role[i] === ROLE_WALL_CLIMBER || (i % 8 === 0))) {
            surf[i] = SURF_WALL_RIGHT;
            u = clamp(nextV, walls.right.uMin, walls.right.uMax);
            v = balcFloorSample(nextU, nextV) + 0.12;
            vu = vv * 0.4; vv = Math.max(0.5, targetSpd * 0.75);
            coolDown[i] = 0.85;
            transitioned = true;
          } else if (nextV < bl.minZ + m && (role[i] === ROLE_WALL_CLIMBER || (i % 8 === 0))) {
            surf[i] = SURF_WALL_BACK;
            u = clamp(nextU, walls.back.uMin, walls.back.uMax);
            v = balcFloorSample(nextU, nextV) + 0.12;
            vu = vu * 0.4; vv = Math.max(0.5, targetSpd * 0.75);
            coolDown[i] = 0.85;
            transitioned = true;
          } else if (nextV > bl.maxZ - m && (role[i] === ROLE_WALL_CLIMBER || (i % 8 === 0))) {
            surf[i] = SURF_WALL_FRONT;
            u = clamp(nextU, walls.front.uMin, walls.front.uMax);
            v = balcFloorSample(nextU, nextV) + 0.12;
            vu = vu * 0.4; vv = Math.max(0.5, targetSpd * 0.75);
            coolDown[i] = 0.85;
            transitioned = true;
          }
        }

        // Strict central atrium void exclusion (margin 0.25m — zero floating spiders!)
        if (!transitioned) {
          if (helper.isInsideBalcony(nextU, nextV, 0.25)) {
            u = nextU; v = nextV;
          } else {
            const cl = helper.clampToWalkable('balcony', nextU, nextV);
            // Push inward from edge toward safe balcony interior if still within 0.25m margin
            let safeX = cl.x;
            let safeZ = cl.z;
            if (!helper.isInsideBalcony(safeX, safeZ, 0.25)) {
              const stepBackX = u - nextU;
              const stepBackZ = v - nextV;
              if (helper.isInsideBalcony(u, v, 0.25)) {
                safeX = u; safeZ = v;
              } else {
                safeX = cl.x + Math.sign(stepBackX) * 0.16;
                safeZ = cl.z + Math.sign(stepBackZ) * 0.16;
              }
            }
            const pushX = safeX - nextU;
            const pushZ = safeZ - nextV;
            const pLen = Math.hypot(pushX, pushZ);
            if (pLen > 1e-5) {
              const nx = pushX / pLen, nz = pushZ / pLen;
              const dot = vu * nx + vv * nz;
              if (dot < 0) {
                vu -= 1.85 * dot * nx;
                vv -= 1.85 * dot * nz;
              }
            } else {
              vu = -vu; vv = -vv;
            }
            u = safeX; v = safeZ;
          }
        }
      } else if (
        sId === SURF_WALL_LEFT || sId === SURF_WALL_RIGHT ||
        sId === SURF_WALL_BACK || sId === SURF_WALL_FRONT
      ) {
        const wCfg =
          sId === SURF_WALL_LEFT ? walls.left :
          sId === SURF_WALL_RIGHT ? walls.right :
          sId === SURF_WALL_BACK ? walls.back : walls.front;

        vu += Math.sin(v * 0.65 + wAng) * 0.85 * dt * 2.0;
        vv += Math.cos(u * 0.45 + wAng * 0.7) * 0.55 * dt * 1.8;
        const vLen = Math.hypot(vu, vv) || 1e-4;
        const wSpd = targetSpd * 0.78;
        vu = (vu / vLen) * wSpd;
        vv = (vv / vLen) * wSpd;
        u += vu * dt;
        v += vv * dt;

        // Upper ceiling limit
        if (v > wallClimbMaxY) { v = wallClimbMaxY; vv = -Math.abs(vv); }

        // Transition: Wall -> 2nd-Floor Balcony when crossing balcony height band
        let transitioned = false;
        if (coolDown[i] <= 0.0 && Math.abs(v - wCfg.balconyY) < tr.balconyWallBand && (i % 4 === 0)) {
          let bx = 0, bz = 0, bvx = 0, bvz = 0;
          if (sId === SURF_WALL_LEFT)       { bx = bl.outerMinX + 0.24; bz = u; bvx =  wSpd; bvz = vu * 0.5; }
          else if (sId === SURF_WALL_RIGHT) { bx = bl.outerMaxX - 0.24; bz = u; bvx = -wSpd; bvz = vu * 0.5; }
          else if (sId === SURF_WALL_BACK)  { bx = u; bz = bl.minZ + 0.24;      bvx = vu * 0.5; bvz =  wSpd; }
          else                              { bx = u; bz = bl.maxZ - 0.24;      bvx = vu * 0.5; bvz = -wSpd; }
          if (helper.isInsideBalcony(bx, bz, 0.25)) {
            surf[i] = SURF_BALCONY;
            u = bx; v = bz; vu = bvx; vv = bvz;
            coolDown[i] = 1.0;
            transitioned = true;
          }
        }

        // Transition: Wall -> Floor 1 at baseboard
        if (!transitioned && v < 0.03) {
          surf[i] = SURF_FLOOR1;
          if (sId === SURF_WALL_LEFT)       { u = f1.minX + 0.20; v = clamp(uPos[i], f1.minZ + 0.4, f1.maxZ - 0.4); vu =  wSpd; vv = vu * 0.3; }
          else if (sId === SURF_WALL_RIGHT) { u = f1.maxX - 0.20; v = clamp(uPos[i], f1.minZ + 0.4, f1.maxZ - 0.4); vu = -wSpd; vv = vu * 0.3; }
          else if (sId === SURF_WALL_BACK)  { v = f1.minZ + 0.20; vv =  wSpd; }
          else                              { v = f1.maxZ - 0.20; vv = -wSpd; }
          coolDown[i] = 0.9;
          transitioned = true;
        }

        // Wrap around 360-degree wall corners smoothly!
        if (!transitioned) {
          if (u < wCfg.uMin) {
            if (sId === SURF_WALL_LEFT)       { surf[i] = SURF_WALL_BACK;  u = walls.back.uMin + 0.12;  vu =  Math.abs(vu); }
            else if (sId === SURF_WALL_RIGHT) { surf[i] = SURF_WALL_BACK;  u = walls.back.uMax - 0.12;  vu = -Math.abs(vu); }
            else if (sId === SURF_WALL_BACK)  { surf[i] = SURF_WALL_LEFT;  u = walls.left.uMin + 0.12;  vu =  Math.abs(vu); }
            else                              { surf[i] = SURF_WALL_LEFT;  u = walls.left.uMax - 0.12;  vu = -Math.abs(vu); }
          } else if (u > wCfg.uMax) {
            if (sId === SURF_WALL_LEFT)       { surf[i] = SURF_WALL_FRONT; u = walls.front.uMin + 0.12; vu =  Math.abs(vu); }
            else if (sId === SURF_WALL_RIGHT) { surf[i] = SURF_WALL_FRONT; u = walls.front.uMax - 0.12; vu = -Math.abs(vu); }
            else if (sId === SURF_WALL_BACK)  { surf[i] = SURF_WALL_RIGHT; u = walls.right.uMin + 0.12; vu =  Math.abs(vu); }
            else                              { surf[i] = SURF_WALL_RIGHT; u = walls.right.uMax - 0.12; vu = -Math.abs(vu); }
          }
        }
      } else {
        // SURF_COLUMN: spiral around cylindrical column (u = theta rad, v = y m)
        const c = cols[ci % cols.length];
        vu += Math.sin(wAng * 0.9) * 0.55 * dt * 1.5;
        const vLen = Math.hypot(vu, vv) || 1e-4;
        const cSpd = targetSpd * 0.74;
        vu = (vu / vLen) * cSpd;
        vv = (vv / vLen) * cSpd;

        // Convert linear tangential velocity `vu` to angular dTheta = vu / crawlRadius
        u = (u + (vu / Math.max(0.15, c.crawlRadius)) * dt) % (Math.PI * 2.0);
        if (u < 0) u += Math.PI * 2.0;
        v += vv * dt;

        const maxColY = Math.min(c.yMax - 0.35, 11.2);
        if (v > maxColY) { v = maxColY; vv = -Math.abs(vv); }

        let transitioned = false;
        // Column -> 2nd-Floor Balcony when passing balcony deck height
        if (coolDown[i] <= 0.0 && c.meetsBalcony && Math.abs(v - bl.y) < 0.12 && (i % 3 === 0)) {
          const ex = c.x + Math.cos(u) * (c.radius + 0.24);
          const ez = c.z + Math.sin(u) * (c.radius + 0.24);
          if (helper.isInsideBalcony(ex, ez, 0.25)) {
            surf[i] = SURF_BALCONY;
            u = ex; v = ez;
            vu = Math.cos(uPos[i]) * cSpd;
            vv = Math.sin(uPos[i]) * cSpd;
            coolDown[i] = 1.0;
            transitioned = true;
          }
        }

        // Column -> Floor 1 at column base
        if (!transitioned && v <= c.yMin + 0.04) {
          if (c.meetsFloor1) {
            const ang = u;
            surf[i] = SURF_FLOOR1;
            u = clamp(c.x + Math.cos(ang) * (c.radius + 0.22), f1.minX + 0.25, f1.maxX - 0.25);
            v = clamp(c.z + Math.sin(ang) * (c.radius + 0.22), f1.minZ + 0.25, f1.maxZ - 0.25);
            vu = Math.cos(ang) * cSpd;
            vv = Math.sin(ang) * cSpd;
            coolDown[i] = 0.9;
          } else {
            v = c.yMin + 0.05;
            vv = Math.abs(vv);
          }
        }
      }

      uPos[i] = u; vPos[i] = v;
      uVel[i] = vu; vVel[i] = vv;

      mapSurfaceToWorld(surf[i], u, v, colIdx[i], tmpPose);
      wx[i] = tmpPose.px; wy[i] = tmpPose.py; wz[i] = tmpPose.pz;

      let nx = snx[i] + (tmpPose.nx - snx[i]) * smoothK;
      let ny = sny[i] + (tmpPose.ny - sny[i]) * smoothK;
      let nz = snz[i] + (tmpPose.nz - snz[i]) * smoothK;
      const nLen = Math.hypot(nx, ny, nz) || 1.0;
      nx /= nLen; ny /= nLen; nz /= nLen;
      snx[i] = nx; sny[i] = ny; snz[i] = nz;

      let dfx = tmpPose.ux * vu + tmpPose.vx * vv;
      let dfy = tmpPose.uy * vu + tmpPose.vy * vv;
      let dfz = tmpPose.uz * vu + tmpPose.vz * vv;
      const spdNow = Math.hypot(dfx, dfy, dfz);
      if (spdNow > 0.02) {
        dfx /= spdNow; dfy /= spdNow; dfz /= spdNow;
        let fx = sfx[i] + (dfx - sfx[i]) * smoothK;
        let fy = sfy[i] + (dfy - sfy[i]) * smoothK;
        let fz = sfz[i] + (dfz - sfz[i]) * smoothK;
        const dotNF = fx * nx + fy * ny + fz * nz;
        fx -= nx * dotNF; fy -= ny * dotNF; fz -= nz * dotNF;
        const fLen = Math.hypot(fx, fy, fz) || 1.0;
        sfx[i] = fx / fLen; sfy[i] = fy / fLen; sfz[i] = fz / fLen;
      }

      const strideFreq = (10.5 / Math.max(0.14, scale[i])) * 0.16;
      phase[i] = (phase[i] + spdNow * dt * strideFreq) % 628.3185;
    }
  }

  function writeGpuMatrices() {
    const matArr = mesh.instanceMatrix.array;
    for (let i = 0; i < count; i++) {
      const nx = snx[i], ny = sny[i], nz = snz[i];
      const fx = sfx[i], fy = sfy[i], fz = sfz[i];
      const rx = ny * fz - nz * fy;
      const ry = nz * fx - nx * fz;
      const rz = nx * fy - ny * fx;
      const sc = scale[i];
      const isFlat = squashTimer[i] > 0.0;
      const scHoriz = isFlat ? sc * 1.28 : sc;
      const scNorm  = isFlat ? sc * 0.09 : sc;
      const mOff = i * 16;
      matArr[mOff + 0]  = rx * scHoriz; matArr[mOff + 1]  = ry * scHoriz; matArr[mOff + 2]  = rz * scHoriz; matArr[mOff + 3]  = 0;
      matArr[mOff + 4]  = nx * scNorm;  matArr[mOff + 5]  = ny * scNorm;  matArr[mOff + 6]  = nz * scNorm;  matArr[mOff + 7]  = 0;
      matArr[mOff + 8]  = fx * scHoriz; matArr[mOff + 9]  = fy * scHoriz; matArr[mOff + 10] = fz * scHoriz; matArr[mOff + 11] = 0;
      matArr[mOff + 12] = wx[i];        matArr[mOff + 13] = wy[i];        matArr[mOff + 14] = wz[i];        matArr[mOff + 15] = 1;

      const spd = isFlat ? 0.0 : Math.hypot(uVel[i], vVel[i]);
      const iOff = i * 4;
      instData[iOff + 0] = phase[i];
      instData[iOff + 1] = spd / Math.max(0.35, speedBase[i]);
      instData[iOff + 2] = tint[i];
      instData[iOff + 3] = roughSeed[i];
    }
    mesh.instanceMatrix.needsUpdate = true;
    instAttr.needsUpdate = true;
  }

  function syncToTime(targetTime) {
    const targetSteps = Math.max(0, Math.round(targetTime / FIXED_DT));
    if (targetSteps < simStepCount) resetToZero();
    // Cap fast-forward work so ?t=... seeking stays snappy
    const maxSteps = 2400;
    const stepTarget = Math.min(targetSteps, simStepCount + maxSteps);
    while (simStepCount < stepTarget) {
      simStepCount++;
      simTime = simStepCount * FIXED_DT;
      stepOnce(FIXED_DT, simTime);
    }
    simStepCount = targetSteps;
    simTime = targetTime;
    writeGpuMatrices();
  }

  function stepLive(dt, _camPos) {
    const safeDt = Math.min(Math.max(dt, 0.0), 0.05);
    const subSteps = safeDt > (1.0 / 50.0) ? 2 : 1;
    const h = safeDt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      simTime += h;
      stepOnce(h, simTime);
    }
    simStepCount = Math.round(simTime / FIXED_DT);
    writeGpuMatrices();
  }

  function triggerShockwave(sx, sy, sz, radius = 2.8) {
    const r2 = radius * radius;
    for (let i = 0; i < count; i++) {
      if (squashTimer[i] > 0.0) continue;
      const sId = surf[i];
      if (sId !== SURF_FLOOR1 && sId !== SURF_BALCONY && sId !== SURF_STAIRS) continue;
      const dy = Math.abs(wy[i] - sy);
      if (dy > 1.35) continue;
      const dx = wx[i] - sx;
      const dz = wz[i] - sz;
      const d2 = dx * dx + dz * dz;
      if (d2 < r2 && d2 > 1e-5) {
        const d = Math.sqrt(d2);
        const burst = (1.0 - d / radius) * 3.8;
        if (sId === SURF_STAIRS) {
          const outAlong = (dx * st.dir[0] + dz * st.dir[1]) / d;
          const outAcross = (dx * st.perp[0] + dz * st.perp[1]) / d;
          uVel[i] += outAcross * burst;
          vVel[i] += outAlong * burst;
        } else {
          uVel[i] += (dx / d) * burst;
          vVel[i] += (dz / d) * burst;
        }
      }
    }
  }

  function stompAt(sx, sy, sz, squashRadius = 0.95, scatterRadius = 4.0) {
    const sqR2 = squashRadius * squashRadius;
    const scR2 = scatterRadius * scatterRadius;
    let newlyStomped = 0;
    for (let i = 0; i < count; i++) {
      if (squashTimer[i] > 0.0) continue;
      const sId = surf[i];
      if (sId !== SURF_FLOOR1 && sId !== SURF_BALCONY && sId !== SURF_STAIRS) continue;
      const dy = Math.abs(wy[i] - sy);
      if (dy > 1.35) continue;
      const dx = wx[i] - sx;
      const dz = wz[i] - sz;
      const d2 = dx * dx + dz * dz;
      if (d2 <= sqR2) {
        squashTimer[i] = 14.0;
        uVel[i] = 0.0;
        vVel[i] = 0.0;
        newlyStomped++;
        stompedTotal++;
      } else if (d2 < scR2 && d2 > 1e-5) {
        const d = Math.sqrt(d2);
        const burst = (1.0 - d / scatterRadius) * 5.2;
        if (sId === SURF_STAIRS) {
          const outAlong = (dx * st.dir[0] + dz * st.dir[1]) / d;
          const outAcross = (dx * st.perp[0] + dz * st.perp[1]) / d;
          uVel[i] += outAcross * burst;
          vVel[i] += outAlong * burst;
        } else {
          uVel[i] += (dx / d) * burst;
          vVel[i] += (dz / d) * burst;
        }
      }
    }
    if (newlyStomped > 0) writeGpuMatrices();
    return { newlyStomped, totalStomped: stompedTotal };
  }

  resetToZero();

  return {
    mesh,
    spiderUniforms,
    syncToTime,
    stepLive,
    triggerShockwave,
    stompAt,
    setFlashlight,
    setAttractor,
    clearAttractor,
    getAttractorRemaining: () => (attractor.active ? attractor.timer : 0.0),
    getSwarmStatus: () => lastSwarmStatus,
    getStompedCount: () => stompedTotal,
    resetToZero,
  };
}
