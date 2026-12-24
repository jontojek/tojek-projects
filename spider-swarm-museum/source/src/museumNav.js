// ============================================================================
// src/museumNav.js — Multi-Level Monumental Museum Navigation & Surface Config
// Self-contained ES module providing:
//   - DEFAULT_MUSEUM_NAV: sensible 2-story monumental hall fallback
//   - loadMuseumNav(url): async fetch of Cycles-exported `museum_nav.json`
//     with schema normalization & graceful fallback
//   - createMuseumNavHelper(nav): fast, zero-allocation runtime queries for
//     hero C1 3D pathing (Floor 1 -> Grand Stairs -> 2nd-Floor Balcony),
//     exact stair ramp height/normal sampling, multi-level walkability
//     clamping, and structured spider crawl surfaces & transition portals.
// ============================================================================

export const DEFAULT_MUSEUM_NAV = Object.freeze({
  nave: Object.freeze({
    minX: -11.0,
    maxX: 11.0,
    minZ: -16.0,
    maxZ: 14.0,
    height: 14.5,
  }),
  stairs: Object.freeze({
    minX: -2.4,
    maxX: 2.4,
    startZ: -3.4,
    endZ: -10.8,
    startY: 0.0,
    endY: 4.6,
    climbAxis: 'z',
    startPos: Object.freeze([0.0, 0.0, -3.4]),
    endPos: Object.freeze([0.0, 4.6, -10.8]),
    halfWidth: 2.4,
  }),
  balcony: Object.freeze({
    y: 4.6,
    innerMinX: -6.8,
    innerMaxX: 6.8,
    outerMinX: -11.0,
    outerMaxX: 11.0,
    minZ: -16.0,
    maxZ: 14.0,
    bridgeMinZ: -16.0,
    bridgeMaxZ: -10.8,
  }),
  columns: Object.freeze([
    Object.freeze({ x: -6.8, z: -10.4, radius: 0.52, yMin: 0.0, yMax: 13.8 }),
    Object.freeze({ x:  6.8, z: -10.4, radius: 0.52, yMin: 0.0, yMax: 13.8 }),
    Object.freeze({ x: -6.8, z:  -5.2, radius: 0.52, yMin: 0.0, yMax: 13.8 }),
    Object.freeze({ x:  6.8, z:  -5.2, radius: 0.52, yMin: 0.0, yMax: 13.8 }),
    Object.freeze({ x: -6.8, z:   0.0, radius: 0.52, yMin: 0.0, yMax: 13.8 }),
    Object.freeze({ x:  6.8, z:   0.0, radius: 0.52, yMin: 0.0, yMax: 13.8 }),
    Object.freeze({ x: -6.8, z:   5.2, radius: 0.52, yMin: 0.0, yMax: 13.8 }),
    Object.freeze({ x:  6.8, z:   5.2, radius: 0.52, yMin: 0.0, yMax: 13.8 }),
    Object.freeze({ x: -6.8, z:  10.4, radius: 0.52, yMin: 0.0, yMax: 13.8 }),
    Object.freeze({ x:  6.8, z:  10.4, radius: 0.52, yMin: 0.0, yMax: 13.8 }),
  ]),
  heroSpawn: Object.freeze({
    startPos: Object.freeze([0.0, 0.0, 10.5]),
    stopPos: Object.freeze([0.0, 0.0, 1.2]),
  }),
  heroCam: Object.freeze({
    pos: Object.freeze([0.0, 2.1, 13.0]),
    target: Object.freeze([0.0, 1.6, -1.5]),
  }),
});

// ----------------------------------------------------------------------------
// Internal math & schema normalization helpers
// ----------------------------------------------------------------------------

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function pickNum(...candidates) {
  for (let i = 0; i < candidates.length; i++) {
    if (isFiniteNum(candidates[i])) return candidates[i];
  }
  return 0.0;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep01(t) {
  const u = clamp(t, 0.0, 1.0);
  return u * u * (3.0 - 2.0 * u);
}

function wrapAngleDiff(fromAngle, toAngle) {
  let d = toAngle - fromAngle;
  while (d > Math.PI) d -= Math.PI * 2.0;
  while (d < -Math.PI) d += Math.PI * 2.0;
  return d;
}

function parseVec3(raw, fallback) {
  if (Array.isArray(raw) && raw.length >= 3) {
    return [
      pickNum(raw[0], fallback[0]),
      pickNum(raw[1], fallback[1]),
      pickNum(raw[2], fallback[2]),
    ];
  }
  if (raw && typeof raw === 'object') {
    return [
      pickNum(raw.x, fallback[0]),
      pickNum(raw.y, fallback[1]),
      pickNum(raw.z, fallback[2]),
    ];
  }
  return [fallback[0], fallback[1], fallback[2]];
}

function parseClimbAxis(rawAxis) {
  if (typeof rawAxis !== 'string') return '';
  const cleaned = rawAxis.trim().toLowerCase().replace(/^[+-]/, '');
  return (cleaned === 'x' || cleaned === 'z') ? cleaned : '';
}

function normalizeStairs(rawStairs, balconyY, defStairs) {
  const rs = (rawStairs && typeof rawStairs === 'object') ? rawStairs : {};

  let sx, sy, sz, ex, ey, ez, halfWidth, climbAxis;

  const hasStartEndPos =
    (Array.isArray(rs.startPos) || (rs.startPos && typeof rs.startPos === 'object')) &&
    (Array.isArray(rs.endPos) || (rs.endPos && typeof rs.endPos === 'object'));

  if (hasStartEndPos) {
    const sp = parseVec3(rs.startPos, defStairs.startPos);
    const ep = parseVec3(rs.endPos, defStairs.endPos);
    sx = sp[0]; sy = sp[1]; sz = sp[2];
    ex = ep[0]; ey = ep[1]; ez = ep[2];

    const dxRaw = ex - sx;
    const dzRaw = ez - sz;
    const parsedAxis = parseClimbAxis(rs.climbAxis);
    climbAxis = parsedAxis || (Math.abs(dxRaw) > Math.abs(dzRaw) ? 'x' : 'z');

    if (isFiniteNum(rs.halfWidth)) {
      halfWidth = Math.max(0.2, Math.abs(rs.halfWidth));
    } else if (isFiniteNum(rs.width)) {
      halfWidth = Math.max(0.2, Math.abs(rs.width) * 0.5);
    } else if (climbAxis === 'z' && isFiniteNum(rs.minX) && isFiniteNum(rs.maxX)) {
      halfWidth = Math.max(0.2, Math.abs(rs.maxX - rs.minX) * 0.5);
    } else if (climbAxis === 'x' && isFiniteNum(rs.minZ) && isFiniteNum(rs.maxZ)) {
      halfWidth = Math.max(0.2, Math.abs(rs.maxZ - rs.minZ) * 0.5);
    } else {
      halfWidth = defStairs.halfWidth;
    }
  } else {
    const parsedAxis = parseClimbAxis(rs.climbAxis);
    const inferredX = isFiniteNum(rs.startX) && isFiniteNum(rs.endX) && !isFiniteNum(rs.startZ);
    climbAxis = parsedAxis || (inferredX ? 'x' : 'z');

    sy = pickNum(rs.startY, defStairs.startY, 0.0);
    ey = pickNum(rs.endY, balconyY, defStairs.endY);

    if (climbAxis === 'x') {
      sx = pickNum(rs.startX, rs.minX, defStairs.startPos[0]);
      ex = pickNum(rs.endX, rs.maxX, defStairs.endPos[0]);
      const zLo = pickNum(rs.minZ, -defStairs.halfWidth);
      const zHi = pickNum(rs.maxZ,  defStairs.halfWidth);
      sz = 0.5 * (zLo + zHi);
      ez = sz;
      halfWidth = isFiniteNum(rs.halfWidth)
        ? Math.max(0.2, Math.abs(rs.halfWidth))
        : (isFiniteNum(rs.width)
            ? Math.max(0.2, Math.abs(rs.width) * 0.5)
            : Math.max(0.2, Math.abs(zHi - zLo) * 0.5));
    } else {
      sz = pickNum(rs.startZ, rs.minZ, defStairs.startZ);
      ez = pickNum(rs.endZ, rs.maxZ, defStairs.endZ);
      const xLo = pickNum(rs.minX, defStairs.minX);
      const xHi = pickNum(rs.maxX, defStairs.maxX);
      sx = 0.5 * (xLo + xHi);
      ex = sx;
      halfWidth = isFiniteNum(rs.halfWidth)
        ? Math.max(0.2, Math.abs(rs.halfWidth))
        : (isFiniteNum(rs.width)
            ? Math.max(0.2, Math.abs(rs.width) * 0.5)
            : Math.max(0.2, Math.abs(xHi - xLo) * 0.5));
    }
  }

  const runX = ex - sx;
  const runZ = ez - sz;
  const runLength = Math.max(1e-4, Math.hypot(runX, runZ));
  const dirX = runX / runLength;
  const dirZ = runZ / runLength;
  const perpX = -dirZ;
  const perpZ = dirX;

  const rise = ey - sy;
  const slopeLength = Math.hypot(runLength, rise);
  const slopeAngle = Math.atan2(rise, runLength);
  const cosSlope = runLength / slopeLength;
  const sinSlope = rise / slopeLength;

  // Exact upward-facing ramp unit normal (orthogonal to uphill tangent and across-width vector)
  const nx = -dirX * sinSlope;
  const ny = cosSlope;
  const nz = -dirZ * sinSlope;

  // Exact world AABB covering all 4 stair footprint corners
  const c0x = sx + perpX * halfWidth, c0z = sz + perpZ * halfWidth;
  const c1x = sx - perpX * halfWidth, c1z = sz - perpZ * halfWidth;
  const c2x = ex + perpX * halfWidth, c2z = ez + perpZ * halfWidth;
  const c3x = ex - perpX * halfWidth, c3z = ez - perpZ * halfWidth;
  const minX = Math.min(c0x, c1x, c2x, c3x);
  const maxX = Math.max(c0x, c1x, c2x, c3x);
  const minZ = Math.min(c0z, c1z, c2z, c3z);
  const maxZ = Math.max(c0z, c1z, c2z, c3z);

  return {
    climbAxis,
    startPos: [sx, sy, sz],
    endPos: [ex, ey, ez],
    halfWidth,
    width: halfWidth * 2.0,
    minX,
    maxX,
    minZ,
    maxZ,
    startX: sx,
    endX: ex,
    startZ: sz,
    endZ: ez,
    startY: sy,
    endY: ey,
    runLength,
    rise,
    slopeLength,
    slopeAngle,
    cosSlope,
    sinSlope,
    dirX,
    dirZ,
    perpX,
    perpZ,
    nx,
    ny,
    nz,
  };
}

export function normalizeMuseumNav(rawNav) {
  const raw = (rawNav && typeof rawNav === 'object') ? rawNav : {};
  const d = DEFAULT_MUSEUM_NAV;

  // 1. Nave bounds
  const rn = (raw.nave && typeof raw.nave === 'object') ? raw.nave : {};
  const naveMinX = pickNum(rn.minX, d.nave.minX);
  const naveMaxX = pickNum(rn.maxX, d.nave.maxX);
  const naveMinZ = pickNum(rn.minZ, d.nave.minZ);
  const naveMaxZ = pickNum(rn.maxZ, d.nave.maxZ);
  const nave = {
    minX: Math.min(naveMinX, naveMaxX),
    maxX: Math.max(naveMinX, naveMaxX),
    minZ: Math.min(naveMinZ, naveMaxZ),
    maxZ: Math.max(naveMinZ, naveMaxZ),
    height: Math.max(2.5, pickNum(rn.height, d.nave.height)),
  };

  // 2. Balcony bounds
  const rb = (raw.balcony && typeof raw.balcony === 'object') ? raw.balcony : {};
  const bOuterMinX = pickNum(rb.outerMinX, nave.minX, d.balcony.outerMinX);
  const bOuterMaxX = pickNum(rb.outerMaxX, nave.maxX, d.balcony.outerMaxX);
  const oMinX = Math.min(bOuterMinX, bOuterMaxX);
  const oMaxX = Math.max(bOuterMinX, bOuterMaxX);

  const bInnerMinX = pickNum(rb.innerMinX, d.balcony.innerMinX);
  const bInnerMaxX = pickNum(rb.innerMaxX, d.balcony.innerMaxX);
  const iMinX = clamp(Math.min(bInnerMinX, bInnerMaxX), oMinX, oMaxX);
  const iMaxX = clamp(Math.max(bInnerMinX, bInnerMaxX), iMinX, oMaxX);

  const bMinZ = pickNum(rb.minZ, nave.minZ, d.balcony.minZ);
  const bMaxZ = pickNum(rb.maxZ, nave.maxZ, d.balcony.maxZ);
  const zMin = Math.min(bMinZ, bMaxZ);
  const zMax = Math.max(bMinZ, bMaxZ);

  const bBrMinZ = pickNum(rb.bridgeMinZ, d.balcony.bridgeMinZ);
  const bBrMaxZ = pickNum(rb.bridgeMaxZ, d.balcony.bridgeMaxZ);
  const bridgeMinZ = clamp(Math.min(bBrMinZ, bBrMaxZ), zMin, zMax);
  const bridgeMaxZ = clamp(Math.max(bBrMinZ, bBrMaxZ), bridgeMinZ, zMax);

  const extraBridges = [];
  if (isFiniteNum(rb.frontBridgeMinZ) && isFiniteNum(rb.frontBridgeMaxZ)) {
    const flo = clamp(Math.min(rb.frontBridgeMinZ, rb.frontBridgeMaxZ), zMin, zMax);
    const fhi = clamp(Math.max(rb.frontBridgeMinZ, rb.frontBridgeMaxZ), flo, zMax);
    extraBridges.push({ minZ: flo, maxZ: fhi });
  }
  if (Array.isArray(rb.bridges)) {
    for (let i = 0; i < rb.bridges.length; i++) {
      const br = rb.bridges[i];
      if (!br || typeof br !== 'object') continue;
      const lo = pickNum(br.minZ, NaN);
      const hi = pickNum(br.maxZ, NaN);
      if (isFiniteNum(lo) && isFiniteNum(hi)) {
        extraBridges.push({ minZ: Math.min(lo, hi), maxZ: Math.max(lo, hi) });
      }
    }
  }

  const baseBalcY = pickNum(rb.y, d.balcony.y);
  const rightDeckY = pickNum(rb.rightDeckY, baseBalcY);
  let connectorFlight = null;
  if (rb.connectorFlight && typeof rb.connectorFlight === 'object') {
    const cf = rb.connectorFlight;
    connectorFlight = {
      startX: pickNum(cf.startX, 0.0),
      endX: pickNum(cf.endX, iMaxX),
      minZ: pickNum(cf.minZ, bridgeMinZ),
      maxZ: pickNum(cf.maxZ, bridgeMaxZ),
      startY: pickNum(cf.startY, baseBalcY),
      endY: pickNum(cf.endY, rightDeckY),
    };
  }

  const balcony = {
    y: baseBalcY,
    rightDeckY,
    innerMinX: iMinX,
    innerMaxX: iMaxX,
    outerMinX: oMinX,
    outerMaxX: oMaxX,
    minZ: zMin,
    maxZ: zMax,
    bridgeMinZ,
    bridgeMaxZ,
    frontBridgeMinZ: isFiniteNum(rb.frontBridgeMinZ) ? rb.frontBridgeMinZ : null,
    frontBridgeMaxZ: isFiniteNum(rb.frontBridgeMaxZ) ? rb.frontBridgeMaxZ : null,
    connectorFlight,
    extraBridges,
  };

  // 3. Stairs (+ optional 3rd-Floor Upper Stairs & Round Dome Observatory)
  const stairs = normalizeStairs(raw.stairs, balcony.y, d.stairs);

  let domeDeck = null;
  if (raw.domeDeck && typeof raw.domeDeck === 'object') {
    domeDeck = {
      cx: pickNum(raw.domeDeck.cx, 0.0),
      cz: pickNum(raw.domeDeck.cz, -33.4),
      radius: Math.max(1.5, pickNum(raw.domeDeck.radius, 5.6)),
      y: pickNum(raw.domeDeck.y, 10.6),
    };
  }
  let upperStairs = null;
  if (raw.upperStairs && typeof raw.upperStairs === 'object') {
    upperStairs = normalizeStairs(
      raw.upperStairs,
      domeDeck ? domeDeck.y : (balcony.y + 6.0),
      d.stairs
    );
  }

  // 4. Columns
  const rawCols = Array.isArray(raw.columns) ? raw.columns : d.columns;
  const columns = [];
  for (let i = 0; i < rawCols.length; i++) {
    const c = rawCols[i];
    if (Array.isArray(c) && c.length >= 2) {
      columns.push({
        x: pickNum(c[0], 0.0),
        z: pickNum(c[1], 0.0),
        radius: Math.max(0.08, pickNum(c[2], 0.50)),
        yMin: pickNum(c[3], 0.0),
        yMax: pickNum(c[4], nave.height),
      });
    } else if (c && typeof c === 'object') {
      const yMin = pickNum(c.yMin, 0.0);
      const yMax = pickNum(c.yMax, nave.height);
      columns.push({
        x: pickNum(c.x, 0.0),
        z: pickNum(c.z, 0.0),
        radius: Math.max(0.08, pickNum(c.radius, c.r, 0.50)),
        yMin: Math.min(yMin, yMax),
        yMax: Math.max(yMin, yMax),
      });
    }
  }

  // 5. Hero spawn & camera (supports both startPos/stopPos arrays and startX/Y/Z + stopX/Y/Z fields)
  const rhs = (raw.heroSpawn && typeof raw.heroSpawn === 'object') ? raw.heroSpawn : {};
  const startPosFallback = isFiniteNum(rhs.startX) || isFiniteNum(rhs.startZ)
    ? [pickNum(rhs.startX, d.heroSpawn.startPos[0]), pickNum(rhs.startY, 0.0), pickNum(rhs.startZ, d.heroSpawn.startPos[2])]
    : d.heroSpawn.startPos;
  const stopPosFallback = isFiniteNum(rhs.stopX) || isFiniteNum(rhs.stopZ)
    ? [pickNum(rhs.stopX, d.heroSpawn.stopPos[0]), pickNum(rhs.stopY, 0.0), pickNum(rhs.stopZ, d.heroSpawn.stopPos[2])]
    : d.heroSpawn.stopPos;
  const heroSpawn = {
    startPos: parseVec3(rhs.startPos, startPosFallback),
    stopPos: parseVec3(rhs.stopPos, stopPosFallback),
  };

  const rhc = (raw.heroCam && typeof raw.heroCam === 'object') ? raw.heroCam : {};
  const heroCam = {
    pos: parseVec3(rhc.pos, d.heroCam.pos),
    target: parseVec3(rhc.target, d.heroCam.target),
  };

  return { nave, stairs, balcony, upperStairs, domeDeck, columns, heroSpawn, heroCam };
}

// ----------------------------------------------------------------------------
// Async loader
// ----------------------------------------------------------------------------

export async function loadMuseumNav(url = './assets/baked/museum_nav.json') {
  try {
    if (typeof fetch !== 'function') {
      return normalizeMuseumNav(DEFAULT_MUSEUM_NAV);
    }
    const resp = await fetch(url, { cache: 'no-cache' });
    if (!resp.ok) {
      return normalizeMuseumNav(DEFAULT_MUSEUM_NAV);
    }
    const json = await resp.json();
    return normalizeMuseumNav(json);
  } catch (_err) {
    return normalizeMuseumNav(DEFAULT_MUSEUM_NAV);
  }
}

// ----------------------------------------------------------------------------
// Runtime helper factory (zero-allocation hot query functions)
// ----------------------------------------------------------------------------

export function createMuseumNavHelper(rawNav) {
  const nav = normalizeMuseumNav(rawNav);
  const { nave, stairs, balcony, upperStairs, domeDeck, columns, heroSpawn } = nav;

  // Reusable scratch objects for zero-allocation queries
  const _stairSample = {
    onStair: false,
    y: 0.0,
    slopeAngle: 0.0,
    nx: 0.0,
    ny: 1.0,
    nz: 0.0,
    t: 0.0,
  };

  const _clampResult = {
    x: 0.0,
    y: 0.0,
    z: 0.0,
    level: 'floor1',
    clamped: false,
  };

  // --------------------------------------------------------------------------
  // 1. sampleStairY(x, z, out)
  // --------------------------------------------------------------------------
  function sampleStairY(x, z, out = _stairSample) {
    const rx = x - stairs.startPos[0];
    const rz = z - stairs.startPos[2];
    const along = rx * stairs.dirX + rz * stairs.dirZ;
    const across = rx * stairs.perpX + rz * stairs.perpZ;
    const tRaw = along / stairs.runLength;
    const tClamped = clamp(tRaw, 0.0, 1.0);

    const onStair =
      tRaw >= -1e-4 &&
      tRaw <= 1.0001 &&
      Math.abs(across) <= stairs.halfWidth + 1e-4;

    out.onStair = onStair;
    out.t = tClamped;
    if (onStair) {
      out.y = stairs.startY + stairs.rise * tClamped;
      out.slopeAngle = stairs.slopeAngle;
      out.nx = stairs.nx;
      out.ny = stairs.ny;
      out.nz = stairs.nz;
    } else {
      out.y = stairs.startY;
      out.slopeAngle = 0.0;
      out.nx = 0.0;
      out.ny = 1.0;
      out.nz = 0.0;
    }
    return out;
  }

  // --------------------------------------------------------------------------
  // 2. isInsideBalcony(x, z, margin)
  // --------------------------------------------------------------------------
  function isInsideBalcony(x, z, margin = 0.0) {
    if (
      x < balcony.outerMinX + margin ||
      x > balcony.outerMaxX - margin ||
      z < balcony.minZ + margin ||
      z > balcony.maxZ - margin
    ) {
      return false;
    }
    if (x <= balcony.innerMinX - margin) return true;
    if (x >= balcony.innerMaxX + margin) return true;
    if (z >= balcony.bridgeMinZ + margin && z <= balcony.bridgeMaxZ - margin) return true;

    const extras = balcony.extraBridges;
    for (let i = 0; i < extras.length; i++) {
      if (z >= extras[i].minZ + margin && z <= extras[i].maxZ - margin) return true;
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // 2b. sampleBalconyY(x, z) — handles dual-height right mezzanine & connector
  // --------------------------------------------------------------------------
  function sampleBalconyY(x, z) {
    if (balcony.connectorFlight) {
      const cf = balcony.connectorFlight;
      if (z >= cf.minZ - 0.15 && z <= cf.maxZ + 0.15) {
        const spanX = cf.endX - cf.startX;
        if (Math.abs(spanX) > 1e-4) {
          const t = clamp((x - cf.startX) / spanX, 0.0, 1.0);
          if (x >= Math.min(cf.startX, cf.endX) && x <= Math.max(cf.startX, cf.endX)) {
            return lerp(cf.startY, cf.endY, t);
          }
        }
      }
    }
    if (balcony.rightDeckY !== balcony.y && x >= balcony.innerMaxX - 0.05) {
      return balcony.rightDeckY;
    }
    return balcony.y;
  }

  // --------------------------------------------------------------------------
  // 3. clampToWalkable(level, x, z, out)
  // --------------------------------------------------------------------------
  function pushOutOfColumns(x, z, yLevel, pad) {
    let cx = x;
    let cz = z;
    let pushed = false;
    for (let i = 0; i < columns.length; i++) {
      const c = columns[i];
      if (yLevel < c.yMin - 0.1 || yLevel > c.yMax + 0.1) continue;
      const dx = cx - c.x;
      const dz = cz - c.z;
      const minR = c.radius + pad;
      const d2 = dx * dx + dz * dz;
      if (d2 < minR * minR) {
        if (d2 > 1e-8) {
          const invD = minR / Math.sqrt(d2);
          cx = c.x + dx * invD;
          cz = c.z + dz * invD;
        } else {
          cx = c.x + minR;
        }
        pushed = true;
      }
    }
    _colScratchX = cx;
    _colScratchZ = cz;
    return pushed;
  }
  let _colScratchX = 0.0;
  let _colScratchZ = 0.0;

  function resolveLevelKey(level, x, z) {
    if (level === 2 || level === 'balcony' || level === 'floor2') return 'balcony';
    if (level === 'stairs' || level === 'stair' || level === 'staircase' || level === 'ramp') return 'stairs';
    if (level === 1 || level === 0 || level === 'floor1' || level === 'floor' || level === 'nave') return 'floor1';
    // Auto-detect fallback
    const rx = x - stairs.startPos[0];
    const rz = z - stairs.startPos[2];
    const along = rx * stairs.dirX + rz * stairs.dirZ;
    const across = rx * stairs.perpX + rz * stairs.perpZ;
    if (along >= 0.0 && along <= stairs.runLength && Math.abs(across) <= stairs.halfWidth) {
      return 'stairs';
    }
    return 'floor1';
  }

  function clampToWalkable(level, x, z, out = _clampResult) {
    const key = resolveLevelKey(level, x, z);
    const pad = 0.12;
    let cx = x;
    let cz = z;
    let cy = 0.0;
    let clamped = false;

    if (key === 'stairs') {
      const rx = cx - stairs.startPos[0];
      const rz = cz - stairs.startPos[2];
      const alongRaw = rx * stairs.dirX + rz * stairs.dirZ;
      const acrossRaw = rx * stairs.perpX + rz * stairs.perpZ;
      const maxAcross = Math.max(0.05, stairs.halfWidth - 0.08);
      const along = clamp(alongRaw, 0.0, stairs.runLength);
      const across = clamp(acrossRaw, -maxAcross, maxAcross);
      if (along !== alongRaw || across !== acrossRaw) clamped = true;

      cx = stairs.startPos[0] + stairs.dirX * along + stairs.perpX * across;
      cz = stairs.startPos[2] + stairs.dirZ * along + stairs.perpZ * across;
      cy = stairs.startY + stairs.rise * (along / stairs.runLength);
    } else if (key === 'balcony') {
      const oMinX = balcony.outerMinX + pad;
      const oMaxX = balcony.outerMaxX - pad;
      const zMin = balcony.minZ + pad;
      const zMax = balcony.maxZ - pad;

      const nx0 = clamp(cx, oMinX, oMaxX);
      const nz0 = clamp(cz, zMin, zMax);
      if (nx0 !== cx || nz0 !== cz) clamped = true;
      cx = nx0;
      cz = nz0;

      if (!isInsideBalcony(cx, cz, pad)) {
        // Project onto nearest valid walkable edge of the 360-degree wraparound balcony
        const leftEdgeX = Math.max(oMinX, balcony.innerMinX - pad);
        const rightEdgeX = Math.min(oMaxX, balcony.innerMaxX + pad);
        const dLeft = Math.abs(cx - leftEdgeX);
        const dRight = Math.abs(rightEdgeX - cx);

        const brLo = Math.max(zMin, balcony.bridgeMinZ + pad);
        const brHi = Math.min(zMax, balcony.bridgeMaxZ - pad);
        let bestBridgeZ = cz < brLo ? brLo : (cz > brHi ? brHi : cz);
        let dBridge = Math.abs(cz - bestBridgeZ);

        const extras = balcony.extraBridges;
        for (let i = 0; i < extras.length; i++) {
          const eLo = Math.max(zMin, extras[i].minZ + pad);
          const eHi = Math.min(zMax, extras[i].maxZ - pad);
          if (eHi >= eLo) {
            const eZ = cz < eLo ? eLo : (cz > eHi ? eHi : cz);
            const dE = Math.abs(cz - eZ);
            if (dE < dBridge) {
              dBridge = dE;
              bestBridgeZ = eZ;
            }
          }
        }

        if (dLeft <= dRight && dLeft <= dBridge) {
          cx = leftEdgeX;
        } else if (dRight <= dLeft && dRight <= dBridge) {
          cx = rightEdgeX;
        } else {
          cz = bestBridgeZ;
        }
        clamped = true;
      }

      if (pushOutOfColumns(cx, cz, sampleBalconyY(cx, cz), pad)) {
        cx = clamp(_colScratchX, oMinX, oMaxX);
        cz = clamp(_colScratchZ, zMin, zMax);
        clamped = true;
      }
      cy = sampleBalconyY(cx, cz);
    } else {
      // Floor 1 (nave)
      const nMinX = nave.minX + pad;
      const nMaxX = nave.maxX - pad;
      const nMinZ = nave.minZ + pad;
      const nMaxZ = nave.maxZ - pad;

      const nx0 = clamp(cx, nMinX, nMaxX);
      const nz0 = clamp(cz, nMinZ, nMaxZ);
      if (nx0 !== cx || nz0 !== cz) clamped = true;
      cx = nx0;
      cz = nz0;

      if (pushOutOfColumns(cx, cz, 0.0, pad)) {
        cx = clamp(_colScratchX, nMinX, nMaxX);
        cz = clamp(_colScratchZ, nMinZ, nMaxZ);
        clamped = true;
      }
      cy = 0.0;
    }

    out.x = cx;
    out.y = cy;
    out.z = cz;
    out.level = key;
    out.clamped = clamped;
    return out;
  }

  // --------------------------------------------------------------------------
  // 3b. Direct Player Multi-Level Navigation: resolvePlayerSurface & stepPlayerMove
  // --------------------------------------------------------------------------
  const _playerSurfOut = {
    x: 0.0,
    y: 0.0,
    z: 0.0,
    level: 'floor1',
    onStair: false,
    clamped: false,
  };

  function clampBalconyPoint(x, z, margin, colPad) {
    const oMinX = balcony.outerMinX + margin;
    const oMaxX = balcony.outerMaxX - margin;
    const zMin = balcony.minZ + margin;
    const zMax = balcony.maxZ - margin;
    let cx = clamp(x, oMinX, oMaxX);
    let cz = clamp(z, zMin, zMax);
    let clamped = (cx !== x || cz !== z);

    if (!isInsideBalcony(cx, cz, margin)) {
      const leftEdgeX = Math.max(oMinX, balcony.innerMinX - margin);
      const rightEdgeX = Math.min(oMaxX, balcony.innerMaxX + margin);
      const dLeft = Math.abs(cx - leftEdgeX);
      const dRight = Math.abs(rightEdgeX - cx);

      const brLo = Math.max(zMin, balcony.bridgeMinZ + margin);
      const brHi = Math.min(zMax, balcony.bridgeMaxZ - margin);
      let bestBrZ = (brHi >= brLo) ? clamp(cz, brLo, brHi) : 0.5 * (balcony.bridgeMinZ + balcony.bridgeMaxZ);
      let dBridge = Math.abs(cz - bestBrZ);

      const extras = balcony.extraBridges;
      for (let i = 0; i < extras.length; i++) {
        const eLo = Math.max(zMin, extras[i].minZ + margin);
        const eHi = Math.min(zMax, extras[i].maxZ - margin);
        if (eHi >= eLo) {
          const eZ = clamp(cz, eLo, eHi);
          const dE = Math.abs(cz - eZ);
          if (dE < dBridge) {
            dBridge = dE;
            bestBrZ = eZ;
          }
        }
      }

      if (dLeft <= dRight && dLeft <= dBridge) {
        cx = leftEdgeX;
      } else if (dRight <= dLeft && dRight <= dBridge) {
        cx = rightEdgeX;
      } else {
        cz = bestBrZ;
      }
      clamped = true;
    }

    const by = sampleBalconyY(cx, cz);
    if (pushOutOfColumns(cx, cz, by, colPad)) {
      cx = clamp(_colScratchX, oMinX, oMaxX);
      cz = clamp(_colScratchZ, zMin, zMax);
      clamped = true;
    }
    _balcClampX = cx;
    _balcClampZ = cz;
    _balcClampY = sampleBalconyY(cx, cz);
    return clamped;
  }
  let _balcClampX = 0.0;
  let _balcClampZ = 0.0;
  let _balcClampY = 0.0;

  function clampFloor1Point(x, z, wallMargin, colPad) {
    const nMinX = nave.minX + wallMargin;
    const nMaxX = nave.maxX - wallMargin;
    const nMinZ = nave.minZ + wallMargin;
    const nMaxZ = nave.maxZ - wallMargin;
    let nx = clamp(x, nMinX, nMaxX);
    let nz = z;
    let clamped = (nx !== x);

    // Allow exploring through the wide open Rear Apse Arch (|x| <= 6.45) into the Geodesic Dome Rotunda!
    const inApseThroat = Math.abs(nx) <= 6.45;
    if (nz < nMinZ && inApseThroat) {
      const apseCz = nave.minZ - 2.85; // ~ -35.0 m rotunda center
      const apseR = 6.55;
      const dxA = nx;
      const dzA = nz - apseCz;
      const dA = Math.hypot(dxA, dzA);
      if (dA > apseR) {
        nx = (dxA / dA) * apseR;
        nz = apseCz + (dzA / dA) * apseR;
        clamped = true;
      }
      if (Math.abs(nx) > 6.45) {
        nx = clamp(nx, -6.45, 6.45);
        clamped = true;
      }
    } else {
      const cz0 = clamp(nz, nMinZ, nMaxZ);
      if (cz0 !== nz) clamped = true;
      nz = cz0;
    }

    if (pushOutOfColumns(nx, nz, 0.0, colPad)) {
      nx = clamp(_colScratchX, nMinX, nMaxX);
      nz = Math.min(_colScratchZ, nMaxZ);
      clamped = true;
    }
    _f1ClampX = nx;
    _f1ClampZ = nz;
    return clamped;
  }
  let _f1ClampX = 0.0;
  let _f1ClampZ = 0.0;

  function resolvePlayerSurface(x, z, currentLevel = 'floor1', out = _playerSurfOut, allowDrop = false) {
    const WALL_MARGIN = 0.50;
    const BALC_MARGIN = 0.34;
    const COL_PAD = 0.28;
    const PORTAL_HALF_W = Math.max(0.32, stairs.halfWidth - 0.16);
    const RAIL_HALF_W = Math.max(0.28, stairs.halfWidth - 0.26);

    const sx = stairs.startPos[0], sz = stairs.startPos[2];
    const rx = x - sx;
    const rz = z - sz;
    const along = rx * stairs.dirX + rz * stairs.dirZ;
    const across = rx * stairs.perpX + rz * stairs.perpZ;

    let level = (
      currentLevel === 'stairs' ||
      currentLevel === 'balcony' ||
      currentLevel === 'upperStairs' ||
      currentLevel === 'dome'
    ) ? currentLevel : 'floor1';
    let nx = x;
    let ny = 0.0;
    let nz = z;
    let clamped = false;

    // Precompute Upper Stairs local coordinates when present
    let uAlong = -999, uAcross = 999, uPortalHW = 0.9, uRailHW = 0.85;
    if (upperStairs) {
      const urx = x - upperStairs.startPos[0];
      const urz = z - upperStairs.startPos[2];
      uAlong = urx * upperStairs.dirX + urz * upperStairs.dirZ;
      uAcross = urx * upperStairs.perpX + urz * upperStairs.perpZ;
      uPortalHW = Math.max(0.28, upperStairs.halfWidth - 0.12);
      uRailHW   = Math.max(0.24, upperStairs.halfWidth - 0.18);
    }

    if (level === 'floor1') {
      // Seamless Floor 1 -> Grand Staircase foot entry
      if (Math.abs(across) <= PORTAL_HALF_W && along >= -0.14 && along <= 1.35) {
        level = 'stairs';
        const cAlong = clamp(along, 0.0, stairs.runLength);
        const cAcross = clamp(across, -RAIL_HALF_W, RAIL_HALF_W);
        if (cAcross !== across) clamped = true;
        nx = sx + stairs.dirX * cAlong + stairs.perpX * cAcross;
        nz = sz + stairs.dirZ * cAlong + stairs.perpZ * cAcross;
        ny = stairs.startY + stairs.rise * (cAlong / stairs.runLength);
      } else {
        // Prevent walking sideways into the low solid stair cheek mass on Floor 1
        // (tall underside past 45% stays wide open to run underneath and behind the stairs!)
        const lowCheekMax = stairs.runLength * 0.45;
        const cheekHalfW = stairs.halfWidth + 0.30;
        if (along > 0.35 && along < lowCheekMax && Math.abs(across) < cheekHalfW) {
          const pushSign = across >= 0 ? 1.0 : -1.0;
          const pAcross = pushSign * cheekHalfW;
          nx = sx + stairs.dirX * along + stairs.perpX * pAcross;
          nz = sz + stairs.dirZ * along + stairs.perpZ * pAcross;
          clamped = true;
        }

        if (clampFloor1Point(nx, nz, WALL_MARGIN, COL_PAD)) clamped = true;
        nx = _f1ClampX;
        nz = _f1ClampZ;
        ny = 0.0;
      }
    } else if (level === 'stairs') {
      if (along < -0.04) {
        // Exited past stair foot -> Floor 1
        level = 'floor1';
        clampFloor1Point(nx, nz, WALL_MARGIN, COL_PAD);
        nx = _f1ClampX;
        nz = _f1ClampZ;
        ny = 0.0;
      } else if (along > stairs.runLength + 0.02) {
        // Exited past stair top -> 2nd-Floor Balcony (stay smooth inside open stair mouth!)
        level = 'balcony';
        const inOpenMouth =
          Math.abs(across) <= PORTAL_HALF_W &&
          along <= stairs.runLength + BALC_MARGIN + 0.40;
        if (inOpenMouth) {
          ny = sampleBalconyY(nx, nz);
        } else {
          clamped = clampBalconyPoint(nx, nz, BALC_MARGIN, COL_PAD);
          nx = _balcClampX;
          ny = _balcClampY;
          nz = _balcClampZ;
        }
      } else if (allowDrop && Math.abs(across) > stairs.halfWidth - 0.12) {
        // Jumped sideways over the staircase handrail -> drop cleanly onto Floor 1!
        level = 'floor1';
        clampFloor1Point(nx, nz, WALL_MARGIN, COL_PAD);
        nx = _f1ClampX;
        nz = _f1ClampZ;
        ny = 0.0;
      } else {
        // Stay cleanly between stair handrails
        const cAlong = clamp(along, 0.0, stairs.runLength);
        const cAcross = clamp(across, -RAIL_HALF_W, RAIL_HALF_W);
        if (cAcross !== across) clamped = true;
        nx = sx + stairs.dirX * cAlong + stairs.perpX * cAcross;
        nz = sz + stairs.dirZ * cAlong + stairs.perpZ * cAcross;
        ny = stairs.startY + stairs.rise * (cAlong / stairs.runLength);
      }
    } else if (level === 'balcony') {
      // 1) Stepped into the top opening of the main grand staircase -> descend smoothly!
      if (
        Math.abs(across) <= PORTAL_HALF_W &&
        along >= stairs.runLength - 1.45 &&
        along <= stairs.runLength
      ) {
        level = 'stairs';
        const cAlong = clamp(along, 0.0, stairs.runLength);
        const cAcross = clamp(across, -RAIL_HALF_W, RAIL_HALF_W);
        if (cAcross !== across) clamped = true;
        nx = sx + stairs.dirX * cAlong + stairs.perpX * cAcross;
        nz = sz + stairs.dirZ * cAlong + stairs.perpZ * cAcross;
        ny = stairs.startY + stairs.rise * (cAlong / stairs.runLength);
      } else if (
        // 1b) Stepped into the foot opening of the 3rd-Floor Upper Staircase -> climb to Dome!
        upperStairs &&
        Math.abs(uAcross) <= uPortalHW &&
        uAlong >= -0.18 &&
        uAlong <= 1.45
      ) {
        level = 'upperStairs';
        const cAlong = clamp(uAlong, 0.0, upperStairs.runLength);
        const cAcross = clamp(uAcross, -uRailHW, uRailHW);
        if (cAcross !== uAcross) clamped = true;
        nx = upperStairs.startPos[0] + upperStairs.dirX * cAlong + upperStairs.perpX * cAcross;
        nz = upperStairs.startPos[2] + upperStairs.dirZ * cAlong + upperStairs.perpZ * cAcross;
        ny = upperStairs.startY + upperStairs.rise * (cAlong / upperStairs.runLength);
      } else if (allowDrop) {
        // Jumping on the 2nd-floor balcony releases the inner parapet barricade so she can
        // vault right over the railing and drop down into the Grand Hall (or onto the stairs)!
        const oMinX = balcony.outerMinX + WALL_MARGIN;
        const oMaxX = balcony.outerMaxX - WALL_MARGIN;
        const zMin  = balcony.minZ + WALL_MARGIN;
        const zMax  = balcony.maxZ - WALL_MARGIN;
        nx = clamp(nx, oMinX, oMaxX);
        nz = clamp(nz, zMin, zMax);
        if (pushOutOfColumns(nx, nz, sampleBalconyY(nx, nz), COL_PAD)) {
          nx = clamp(_colScratchX, oMinX, oMaxX);
          nz = clamp(_colScratchZ, zMin, zMax);
        }

        if (!isInsideBalcony(nx, nz, 0.0)) {
          // Crossed past the inner balcony edge into the open atrium void -> drop down!
          const dRx = nx - sx;
          const dRz = nz - sz;
          const dAlong = dRx * stairs.dirX + dRz * stairs.dirZ;
          const dAcross = dRx * stairs.perpX + dRz * stairs.perpZ;
          if (dAlong >= 0.0 && dAlong <= stairs.runLength && Math.abs(dAcross) <= stairs.halfWidth) {
            level = 'stairs';
            ny = stairs.startY + stairs.rise * (dAlong / stairs.runLength);
          } else {
            level = 'floor1';
            clampFloor1Point(nx, nz, WALL_MARGIN, COL_PAD);
            nx = _f1ClampX;
            nz = _f1ClampZ;
            ny = 0.0;
          }
        } else {
          ny = sampleBalconyY(nx, nz);
        }
      } else if (
        // 2) Open threshold immediately in front of the main stair top or upper stair foot
        (Math.abs(across) <= PORTAL_HALF_W &&
          along > stairs.runLength &&
          along <= stairs.runLength + BALC_MARGIN + 0.40 &&
          isInsideBalcony(nx, nz, 0.0)) ||
        (upperStairs &&
          Math.abs(uAcross) <= uPortalHW &&
          uAlong >= -(BALC_MARGIN + 0.45) &&
          uAlong < 0.0 &&
          isInsideBalcony(nx, nz, 0.0))
      ) {
        ny = sampleBalconyY(nx, nz);
      } else {
        clamped = clampBalconyPoint(nx, nz, BALC_MARGIN, COL_PAD);
        nx = _balcClampX;
        ny = _balcClampY;
        nz = _balcClampZ;
      }
    } else if (level === 'upperStairs' && upperStairs) {
      if (uAlong < -0.04) {
        // Exited past upper stair foot -> 2nd-Floor Balcony
        level = 'balcony';
        ny = sampleBalconyY(nx, nz);
      } else if (uAlong > upperStairs.runLength + 0.02 && domeDeck) {
        // Exited past upper stair top -> 3rd-Floor Round Dome Observatory!
        level = 'dome';
        ny = domeDeck.y;
      } else if (allowDrop && Math.abs(uAcross) > upperStairs.halfWidth - 0.08) {
        // Jumped sideways over upper stair railing -> drop down to Floor 1!
        level = 'floor1';
        clampFloor1Point(nx, nz, WALL_MARGIN, COL_PAD);
        nx = _f1ClampX;
        nz = _f1ClampZ;
        ny = 0.0;
      } else {
        const cAlong = clamp(uAlong, 0.0, upperStairs.runLength);
        const cAcross = clamp(uAcross, -uRailHW, uRailHW);
        if (cAcross !== uAcross) clamped = true;
        nx = upperStairs.startPos[0] + upperStairs.dirX * cAlong + upperStairs.perpX * cAcross;
        nz = upperStairs.startPos[2] + upperStairs.dirZ * cAlong + upperStairs.perpZ * cAcross;
        ny = upperStairs.startY + upperStairs.rise * (cAlong / upperStairs.runLength);
      }
    } else if (level === 'dome' && domeDeck) {
      // 3rd-Floor Round Dome Observatory!
      // 1) Stepped back into the top mouth of Upper Stairs -> descend to 2nd Floor
      if (
        upperStairs &&
        Math.abs(uAcross) <= uPortalHW &&
        uAlong >= upperStairs.runLength - 1.35 &&
        uAlong <= upperStairs.runLength + 0.25
      ) {
        level = 'upperStairs';
        const cAlong = clamp(uAlong, 0.0, upperStairs.runLength);
        const cAcross = clamp(uAcross, -uRailHW, uRailHW);
        nx = upperStairs.startPos[0] + upperStairs.dirX * cAlong + upperStairs.perpX * cAcross;
        nz = upperStairs.startPos[2] + upperStairs.dirZ * cAlong + upperStairs.perpZ * cAcross;
        ny = upperStairs.startY + upperStairs.rise * (cAlong / upperStairs.runLength);
      } else {
        const dxD = nx - domeDeck.cx;
        const dzD = nz - domeDeck.cz;
        const rD = Math.hypot(dxD, dzD);
        const maxR = Math.max(0.8, domeDeck.radius - 0.42);
        const inUpperMouth = upperStairs && Math.abs(uAcross) <= uPortalHW && uAlong <= upperStairs.runLength + 0.75 && uAlong >= upperStairs.runLength - 0.10;

        if (allowDrop) {
          // Jumping off the 3rd-floor Dome railing -> epic 10.6 m sky-dive to Balcony or Floor 1!
          if (rD > domeDeck.radius) {
            if (isInsideBalcony(nx, nz, 0.1)) {
              level = 'balcony';
              ny = sampleBalconyY(nx, nz);
            } else {
              level = 'floor1';
              clampFloor1Point(nx, nz, WALL_MARGIN, COL_PAD);
              nx = _f1ClampX;
              nz = _f1ClampZ;
              ny = 0.0;
            }
          } else {
            ny = domeDeck.y;
          }
        } else if (rD > maxR && !inUpperMouth) {
          const inv = maxR / (rD || 1.0);
          nx = domeDeck.cx + dxD * inv;
          nz = domeDeck.cz + dzD * inv;
          ny = domeDeck.y;
          clamped = true;
        } else {
          ny = domeDeck.y;
        }
      }
    } else {
      // Fallback
      level = 'floor1';
      clampFloor1Point(nx, nz, WALL_MARGIN, COL_PAD);
      nx = _f1ClampX;
      nz = _f1ClampZ;
      ny = 0.0;
    }

    out.x = nx;
    out.y = ny;
    out.z = nz;
    out.level = level;
    out.onStair = (level === 'stairs' || level === 'upperStairs');
    out.clamped = clamped;
    return out;
  }

  function stepPlayerMove(state, moveX, moveZ) {
    const prevLevel = state.level || 'floor1';
    const prevY = state.y || 0.0;
    const prevWorldY = prevY + (state.jumpY || 0.0);
    const allowDrop = !!state.isJumping;

    const nextX = state.x + moveX;
    const nextZ = state.z + moveZ;
    const res = resolvePlayerSurface(nextX, nextZ, prevLevel, _playerSurfOut, allowDrop);

    state.x = res.x;
    state.z = res.z;
    state.level = res.level;

    if (res.level !== prevLevel && res.y < prevY - 0.35) {
      // Dropped from 2nd-floor balcony or stairs to a lower level -> keep exact world altitude for smooth gravity fall!
      state.y = res.y;
      state.jumpY = Math.max(0.0, prevWorldY - res.y);
      state.isJumping = true;
      state.dropHeight = Math.max(state.dropHeight || 0.0, state.jumpY);
    } else if (state.isJumping && res.y !== prevY) {
      // Keep world altitude continuous if jumping onto/along stair treads
      state.y = res.y;
      state.jumpY = Math.max(0.0, prevWorldY - res.y);
    } else {
      state.y = res.y;
    }
    return state;
  }

  // --------------------------------------------------------------------------
  // 4. buildHeroRoute(mode) — Piecewise C1 Quadratic-Fillet 3D Path & Evaluator
  // --------------------------------------------------------------------------
  function safeWaypoint(x, y, z, phaseLabel, level, isStair = false) {
    let wx = x;
    let wy = y;
    let wz = z;
    if (!isStair) {
      // Keep human shoulders clear of columns (radius + 0.52m)
      if (pushOutOfColumns(wx, wz, wy, 0.52)) {
        wx = _colScratchX;
        wz = _colScratchZ;
      }
      if (level === 'balcony' && !isInsideBalcony(wx, wz, 0.32)) {
        const tmp = { x: 0, y: 0, z: 0, level: 'balcony', clamped: false };
        clampToWalkable('balcony', wx, wz, tmp);
        wx = tmp.x;
        wy = balcony.y;
        wz = tmp.z;
      }
    }
    return { x: wx, y: wy, z: wz, phaseLabel, level, isStair };
  }

  function buildControlWaypoints(mode) {
    const naveCx = 0.5 * (nave.minX + nave.maxX);
    const naveCz = 0.5 * (nave.minZ + nave.maxZ);
    const startP = heroSpawn.startPos;
    const stopP = heroSpawn.stopPos;

    if (mode === 'grand_hall') {
      const wps = [
        safeWaypoint(startP[0], startP[1], startP[2], 'Entering Grand Hall', 'floor1'),
        safeWaypoint(stopP[0], stopP[1], stopP[2], 'Entering Grand Hall', 'floor1'),
      ];
      // Look forward along travel direction at the center nave stop
      const dx = wps[1].x - wps[0].x;
      const dz = wps[1].z - wps[0].z;
      const endYaw = (Math.hypot(dx, dz) > 1e-4) ? Math.atan2(dx, dz) : 0.0;
      return {
        waypoints: wps,
        idleLabel: 'Standing in Nave',
        overlookYaw: endYaw,
      };
    }

    // Mode: 'hall_to_balcony'
    // 1) Floor 1 entrance -> center nave -> aligned approach to grand staircase foot
    const sx = stairs.startPos[0], sy = stairs.startPos[1], sz = stairs.startPos[2];
    const ex = stairs.endPos[0], ey = stairs.endPos[1], ez = stairs.endPos[2];

    const approachDist = 1.05;
    const appX = clamp(sx - stairs.dirX * approachDist, nave.minX + 0.6, nave.maxX - 0.6);
    const appZ = clamp(sz - stairs.dirZ * approachDist, nave.minZ + 0.6, nave.maxZ - 0.6);

    const wps = [];
    wps.push(safeWaypoint(startP[0], startP[1], startP[2], 'Entering Grand Hall', 'floor1'));

    // Include heroSpawn.stopPos if it sits meaningfully between start and stair approach
    const dStartStop = Math.hypot(stopP[0] - startP[0], stopP[2] - startP[2]);
    const dStopApp = Math.hypot(appX - stopP[0], appZ - stopP[2]);
    if (dStartStop > 1.2 && dStopApp > 1.0) {
      wps.push(safeWaypoint(stopP[0], stopP[1], stopP[2], 'Entering Grand Hall', 'floor1'));
    }

    if (Math.hypot(appX - wps[wps.length - 1].x, appZ - wps[wps.length - 1].z) > 0.75) {
      wps.push(safeWaypoint(appX, sy, appZ, 'Approaching Grand Staircase', 'floor1'));
    }

    // 2) Straight climb up the Grand Staircase
    wps.push(safeWaypoint(sx, sy, sz, 'Climbing Grand Staircase', 'stairs', true));
    wps.push(safeWaypoint(ex, ey, ez, 'Climbing Grand Staircase', 'stairs', true));

    // 3) Full 360-degree continuous grand loop:
    //    Climb Grand Stairs -> Rear Bridge -> Right Balcony Wing -> Front Entrance Bridge
    //    -> Left Balcony Wing -> Rear Bridge -> Descend Grand Stairs -> Grand Hall & Apse Rotunda -> Loop!
    const leftWingX  = 0.5 * (balcony.outerMinX + balcony.innerMinX) - 0.1;  // ~ -9.9 m (clear of left columns)
    const rightWingX = 0.5 * (balcony.innerMaxX + balcony.outerMaxX) + 0.05; // ~ +9.6 m (clear of right columns)
    const bridgeZ = clamp(0.5 * (balcony.bridgeMinZ + balcony.bridgeMaxZ), balcony.bridgeMinZ + 0.9, balcony.bridgeMaxZ - 0.9);
    const hasFrontBridge = Number.isFinite(balcony.frontBridgeMinZ) && Number.isFinite(balcony.frontBridgeMaxZ);
    const frontBridgeZ = hasFrontBridge
      ? clamp(0.5 * (balcony.frontBridgeMinZ + balcony.frontBridgeMaxZ) + 0.2, balcony.frontBridgeMinZ + 0.9, balcony.frontBridgeMaxZ - 0.9)
      : null;

    if (stairs.climbAxis === 'z' && hasFrontBridge) {
      // Step onto Rear Landing Bridge -> climb up to 3rd-Floor Dome Observatory -> circle Dome -> descend -> sweep 2nd-floor loop!
      wps.push(safeWaypoint(ex, balcony.y, bridgeZ, '2nd-Floor Balcony', 'balcony'));

      if (upperStairs && domeDeck) {
        const usx = upperStairs.startPos[0], usy = upperStairs.startPos[1], usz = upperStairs.startPos[2];
        const uex = upperStairs.endPos[0],   uey = upperStairs.endPos[1],   uez = upperStairs.endPos[2];
        const dcX = domeDeck.cx, dcZ = domeDeck.cz, dcY = domeDeck.y, dcR = Math.max(1.8, domeDeck.radius - 1.6);
        wps.push(safeWaypoint(usx, balcony.y, bridgeZ, '2nd-Floor Balcony', 'balcony'));
        wps.push(safeWaypoint(usx, usy, usz, 'Climbing to Dome', 'upperStairs', true));
        wps.push(safeWaypoint(uex, uey, uez, 'Climbing to Dome', 'upperStairs', true));
        // Scenic panoramic arc around the 3rd-Floor Round Dome Observatory
        wps.push(safeWaypoint(dcX + dcR * 0.65, dcY, dcZ - dcR * 0.55, '3rd-Floor Dome', 'dome'));
        wps.push(safeWaypoint(dcX - dcR * 0.72, dcY, dcZ - dcR * 0.35, '3rd-Floor Dome', 'dome'));
        wps.push(safeWaypoint(dcX - dcR * 0.35, dcY, dcZ + dcR * 0.72, '3rd-Floor Dome', 'dome'));
        // Descend back down Upper Stairs to 2nd-Floor Rear Bridge
        wps.push(safeWaypoint(uex, uey, uez, 'Descending from Dome', 'upperStairs', true));
        wps.push(safeWaypoint(usx, usy, usz, 'Descending from Dome', 'upperStairs', true));
        wps.push(safeWaypoint(usx, balcony.y, bridgeZ, '2nd-Floor Balcony', 'balcony'));
      }

      wps.push(safeWaypoint(rightWingX, balcony.y, bridgeZ, '2nd-Floor Balcony', 'balcony'));
      wps.push(safeWaypoint(rightWingX, balcony.y, frontBridgeZ, '2nd-Floor Balcony', 'balcony'));
      wps.push(safeWaypoint(leftWingX,  balcony.y, frontBridgeZ, '2nd-Floor Balcony', 'balcony'));
      wps.push(safeWaypoint(leftWingX,  balcony.y, bridgeZ, '2nd-Floor Balcony', 'balcony'));
      wps.push(safeWaypoint(ex, balcony.y, bridgeZ, '2nd-Floor Balcony', 'balcony'));

      // Descend Grand Staircase back down to Floor 1
      wps.push(safeWaypoint(ex, ey, ez, 'Descending Grand Staircase', 'stairs', true));
      wps.push(safeWaypoint(sx, sy, sz, 'Descending Grand Staircase', 'stairs', true));
      wps.push(safeWaypoint(appX, sy, appZ, 'Grand Hall', 'floor1'));

      // Sweep through the open Right Nave -> Apse Dome Rotunda -> Left Colonnade Aisle -> back to entrance!
      const rightNaveX = clamp(balcony.innerMaxX - 2.3, 1.5, balcony.innerMaxX - 1.5); // ~ +4.2 m
      const apseMouthZ = Math.max(nave.minZ + 3.5, -28.0);
      wps.push(safeWaypoint(rightNaveX, 0.0, Math.min(startP[2], nave.maxZ - 2.0), 'Grand Hall', 'floor1'));
      wps.push(safeWaypoint(rightNaveX, 0.0, apseMouthZ, 'Grand Hall', 'floor1'));
      wps.push(safeWaypoint(0.0, 0.0, nave.minZ - 2.5, 'Apse Rotunda', 'floor1'));
      wps.push(safeWaypoint(-4.4, 0.0, -21.0, 'Grand Hall', 'floor1'));
      wps.push(safeWaypoint(leftWingX, 0.0, -21.0, 'Grand Hall', 'floor1'));
      wps.push(safeWaypoint(leftWingX, 0.0, startP[2], 'Grand Hall', 'floor1'));
      wps.push(safeWaypoint(startP[0], startP[1], startP[2], 'Entering Grand Hall', 'floor1'));

      return {
        waypoints: wps,
        idleLabel: 'Exploring Grand Museum',
        overlookYaw: 0.0,
        loopRoute: true,
      };
    }

    // Fallback non-looping overlook if a custom nav has no front bridge
    const useLeftWing = (balcony.innerMinX - balcony.outerMinX) >= (balcony.outerMaxX - balcony.innerMaxX) - 0.05;
    const wingCenterX = useLeftWing ? leftWingX : rightWingX;
    const overlookX = useLeftWing
      ? clamp(balcony.innerMinX - 0.85, balcony.outerMinX + 0.6, balcony.innerMinX - 0.45)
      : clamp(balcony.innerMaxX + 0.85, balcony.innerMaxX + 0.45, balcony.outerMaxX - 0.6);

    const landingRawX = ex + stairs.dirX * 1.45;
    const landingRawZ = ez + stairs.dirZ * 1.45;
    const landZ = clamp(landingRawZ, balcony.bridgeMinZ + 0.75, balcony.bridgeMaxZ - 0.75);
    wps.push(safeWaypoint(ex, balcony.y, landZ, 'Strolling onto Balcony', 'balcony'));
    wps.push(safeWaypoint(wingCenterX, balcony.y, bridgeZ, 'Strolling onto Balcony', 'balcony'));
    const toHallSign = (naveCz >= bridgeZ) ? 1.0 : -1.0;
    const wingEndZ = clamp(bridgeZ + toHallSign * 8.0, balcony.minZ + 1.2, balcony.maxZ - 1.2);
    wps.push(safeWaypoint(overlookX, balcony.y, wingEndZ, 'Strolling onto Balcony', 'balcony'));

    const finalWp = wps[wps.length - 1];
    const overlookYaw = Math.atan2(naveCx - finalWp.x, naveCz - finalWp.z);
    return {
      waypoints: wps,
      idleLabel: 'Overlooking Grand Hall',
      overlookYaw,
      loopRoute: false,
    };
  }

  // Build & compile control waypoints into a C1 quadratic-fillet path LUT for O(log N), zero-alloc eval
  function buildHeroRoute(mode) {
    const routeMode = (mode === 'grand_hall') ? 'grand_hall' : 'hall_to_balcony';
    const { waypoints, idleLabel, overlookYaw, loopRoute } = buildControlWaypoints(routeMode);

    // Phase label table (small string array indexed by Uint8Array in LUT)
    const phaseLabels = [];
    const getPhaseIdx = (label) => {
      let idx = phaseLabels.indexOf(label);
      if (idx < 0) {
        idx = phaseLabels.length;
        phaseLabels.push(label);
      }
      return idx;
    };
    const levelNames = ['floor1', 'stairs', 'balcony', 'upperStairs', 'dome'];
    const getLevelIdx = (lvl) => (
      lvl === 'stairs' ? 1 :
      lvl === 'balcony' ? 2 :
      lvl === 'upperStairs' ? 3 :
      lvl === 'dome' ? 4 : 0
    );

    // Build piecewise C1 primitives: line segments & quadratic Bezier corner fillets
    const primitives = [];
    const nW = waypoints.length;

    if (nW === 2) {
      primitives.push({
        type: 'line',
        ax: waypoints[0].x, ay: waypoints[0].y, az: waypoints[0].z,
        bx: waypoints[1].x, by: waypoints[1].y, bz: waypoints[1].z,
        phaseIdx: getPhaseIdx(waypoints[1].phaseLabel),
        levelIdx: getLevelIdx(waypoints[1].level),
        isStair: waypoints[0].isStair && waypoints[1].isStair,
      });
    } else {
      // Compute fillet entry/exit points for every interior corner i = 1..nW-2
      const cornerIn = new Array(nW);
      const cornerOut = new Array(nW);
      const hasFillet = new Array(nW).fill(false);

      for (let i = 1; i < nW - 1; i++) {
        const prev = waypoints[i - 1];
        const curr = waypoints[i];
        const next = waypoints[i + 1];

        const d1x = curr.x - prev.x, d1y = curr.y - prev.y, d1z = curr.z - prev.z;
        const d2x = next.x - curr.x, d2y = next.y - curr.y, d2z = next.z - curr.z;
        const len1 = Math.hypot(d1x, d1y, d1z);
        const len2 = Math.hypot(d2x, d2y, d2z);
        if (len1 < 1e-4 || len2 < 1e-4) continue;

        const dot = (d1x * d2x + d1y * d2y + d1z * d2z) / (len1 * len2);
        // Smaller, tighter fillet when transitioning onto/off stairs so the ramp stays crisp
        const baseRad = (curr.isStair || prev.isStair || next.isStair) ? 0.55 : 1.35;
        const r = Math.min(baseRad, len1 * 0.42, len2 * 0.42);
        if (r > 0.05 && dot < 0.9995) {
          hasFillet[i] = true;
          cornerIn[i] = {
            x: curr.x - (d1x / len1) * r,
            y: curr.y - (d1y / len1) * r,
            z: curr.z - (d1z / len1) * r,
          };
          cornerOut[i] = {
            x: curr.x + (d2x / len2) * r,
            y: curr.y + (d2y / len2) * r,
            z: curr.z + (d2z / len2) * r,
          };
        }
      }

      for (let i = 0; i < nW - 1; i++) {
        const pStart = hasFillet[i] ? cornerOut[i] : waypoints[i];
        const pEnd = hasFillet[i + 1] ? cornerIn[i + 1] : waypoints[i + 1];
        const segLen = Math.hypot(pEnd.x - pStart.x, pEnd.y - pStart.y, pEnd.z - pStart.z);
        const segIsStair = waypoints[i].isStair && waypoints[i + 1].isStair;
        const segPhase = getPhaseIdx(segIsStair ? 'Climbing Grand Staircase' : waypoints[i + 1].phaseLabel);
        const segLevel = getLevelIdx(segIsStair ? 'stairs' : waypoints[i + 1].level);

        if (segLen > 1e-4) {
          primitives.push({
            type: 'line',
            ax: pStart.x, ay: pStart.y, az: pStart.z,
            bx: pEnd.x, by: pEnd.y, bz: pEnd.z,
            phaseIdx: segPhase,
            levelIdx: segLevel,
            isStair: segIsStair,
          });
        }

        if (hasFillet[i + 1]) {
          const c = waypoints[i + 1];
          const cin = cornerIn[i + 1];
          const cout = cornerOut[i + 1];
          primitives.push({
            type: 'quad',
            ax: cin.x, ay: cin.y, az: cin.z,
            cx: c.x,   cy: c.y,   cz: c.z,
            bx: cout.x, by: cout.y, bz: cout.z,
            phaseIdx: getPhaseIdx(c.phaseLabel),
            levelIdx: getLevelIdx(c.level),
            isStair: c.isStair,
          });
        }
      }
    }

    // Sample all primitives into a dense LUT
    const samples = [];
    for (let p = 0; p < primitives.length; p++) {
      const pr = primitives[p];
      const approxLen = pr.type === 'line'
        ? Math.hypot(pr.bx - pr.ax, pr.by - pr.ay, pr.bz - pr.az)
        : (Math.hypot(pr.cx - pr.ax, pr.cy - pr.ay, pr.cz - pr.az) +
           Math.hypot(pr.bx - pr.cx, pr.by - pr.cy, pr.bz - pr.cz));
      const steps = pr.type === 'quad'
        ? Math.max(10, Math.ceil(approxLen / 0.12))
        : Math.max(4, Math.ceil(approxLen / 0.22));

      const startStep = (p === 0) ? 0 : 1;
      for (let k = startStep; k <= steps; k++) {
        const u = k / steps;
        let x, y, z, tx, ty, tz;
        if (pr.type === 'line') {
          x = lerp(pr.ax, pr.bx, u);
          y = lerp(pr.ay, pr.by, u);
          z = lerp(pr.az, pr.bz, u);
          tx = pr.bx - pr.ax;
          ty = pr.by - pr.ay;
          tz = pr.bz - pr.az;
        } else {
          const iu = 1.0 - u;
          x = iu * iu * pr.ax + 2.0 * iu * u * pr.cx + u * u * pr.bx;
          y = iu * iu * pr.ay + 2.0 * iu * u * pr.cy + u * u * pr.by;
          z = iu * iu * pr.az + 2.0 * iu * u * pr.cz + u * u * pr.bz;
          tx = 2.0 * iu * (pr.cx - pr.ax) + 2.0 * u * (pr.bx - pr.cx);
          ty = 2.0 * iu * (pr.cy - pr.ay) + 2.0 * u * (pr.by - pr.cy);
          tz = 2.0 * iu * (pr.cz - pr.az) + 2.0 * u * (pr.bz - pr.cz);
        }

        const tLen = Math.hypot(tx, ty, tz) || 1.0;
        tx /= tLen; ty /= tLen; tz /= tLen;

        // Keep straight stair segments locked strictly to exact ramp height; let fillets ease C1 smoothly
        const st = sampleStairY(x, z, _stairSample);
        let levelIdx = pr.levelIdx;
        if (pr.type === 'line' && pr.isStair && st.onStair && levelIdx === 1) {
          y = st.y;
          levelIdx = 1;
        } else if (levelIdx === 3 && upperStairs) {
          // Exact height along 3rd-Floor Upper Staircase
          const urx = x - upperStairs.startPos[0], urz = z - upperStairs.startPos[2];
          const uT = clamp((urx * upperStairs.dirX + urz * upperStairs.dirZ) / upperStairs.runLength, 0.0, 1.0);
          y = upperStairs.startY + upperStairs.rise * uT;
        } else if (levelIdx === 4 && domeDeck) {
          y = domeDeck.y;
        } else if (st.onStair && pr.isStair) {
          levelIdx = 1;
        } else if (levelIdx === 2) {
          y = sampleBalconyY(x, z);
        }

        samples.push({ x, y, z, tx, ty, tz, phaseIdx: pr.phaseIdx, levelIdx, isStair: levelIdx === 1 || levelIdx === 3 });
      }
    }

    const N = samples.length;
    const lutS = new Float32Array(N);
    const lutT = new Float32Array(N);
    const lutX = new Float32Array(N);
    const lutY = new Float32Array(N);
    const lutZ = new Float32Array(N);
    const lutTx = new Float32Array(N);
    const lutTz = new Float32Array(N);
    const lutPitch = new Float32Array(N);
    const lutSpeed = new Float32Array(N);
    const lutPhase = new Uint8Array(N);
    const lutLevel = new Uint8Array(N);

    let accumS = 0.0;
    for (let i = 0; i < N; i++) {
      const sp = samples[i];
      if (i > 0) {
        const prev = samples[i - 1];
        accumS += Math.hypot(sp.x - prev.x, sp.y - prev.y, sp.z - prev.z);
      }
      lutS[i] = accumS;
      lutX[i] = sp.x;
      lutY[i] = sp.y;
      lutZ[i] = sp.z;

      const hLen = Math.hypot(sp.tx, sp.tz);
      if (hLen > 1e-5) {
        lutTx[i] = sp.tx / hLen;
        lutTz[i] = sp.tz / hLen;
        lutPitch[i] = Math.atan2(sp.ty, hLen);
      } else {
        lutTx[i] = i > 0 ? lutTx[i - 1] : 0.0;
        lutTz[i] = i > 0 ? lutTz[i - 1] : 1.0;
        lutPitch[i] = 0.0;
      }
      lutPhase[i] = sp.phaseIdx;
      lutLevel[i] = sp.levelIdx;
    }

    const totalDistance = accumS;

    // Assign C1 speed profile along arclength:
    //   - Natural museum stroll on flat floor/balcony (~1.25 m/s)
    //   - Deliberate climb pace on grand staircase (~0.92 m/s)
    //   - Smooth deceleration into final stop over last 1.55 m
    const CRUISE_FLAT = 2.60;
    const CRUISE_STAIR = 1.95;
    const STOP_DECEL_DIST = loopRoute ? 0.0 : Math.min(1.55, totalDistance * 0.35);

    for (let i = 0; i < N; i++) {
      // Smooth local stair factor over ±2 neighbor samples to avoid step speed jumps
      let stairSum = 0.0;
      let count = 0;
      for (let j = Math.max(0, i - 3); j <= Math.min(N - 1, i + 3); j++) {
        stairSum += (lutLevel[j] === 1 || lutLevel[j] === 3) ? 1.0 : 0.0;
        count++;
      }
      const stairFrac = stairSum / count;
      let v = lerp(CRUISE_FLAT, CRUISE_STAIR, stairFrac);

      // Smooth C1 deceleration to halt (v ~ sqrt(remDist) gives constant deceleration, clamped softly)
      const rem = totalDistance - lutS[i];
      if (STOP_DECEL_DIST > 1e-4 && rem < STOP_DECEL_DIST) {
        const uRem = clamp(rem / STOP_DECEL_DIST, 0.0, 1.0);
        // Velocity curve for C1 quadratic-ease halt: v(u) = v_cruise * sqrt(u)
        // Guarantees finite stopping time T_stop = 2 * STOP_DECEL_DIST / v_cruise and v(end) = 0!
        v *= Math.sqrt(uRem);
      }
      lutSpeed[i] = v;
    }

    // Integrate exact arrival times along LUT segments
    lutT[0] = 0.0;
    for (let i = 1; i < N; i++) {
      const ds = lutS[i] - lutS[i - 1];
      const v0 = lutSpeed[i - 1];
      const v1 = lutSpeed[i];
      const vAvg = Math.max(0.06, 0.5 * (v0 + v1));
      lutT[i] = lutT[i - 1] + (ds / vAvg);
    }

    const totalDuration = lutT[N - 1];
    const finalTravelYaw = Math.atan2(lutTx[N - 1], lutTz[N - 1]);
    const finalYawDelta = wrapAngleDiff(finalTravelYaw, overlookYaw);
    const TURN_SETTLE_SEC = 0.85;

    // Reusable zero-allocation output record for evalHeroPath(t)
    const _evalOut = {
      x: lutX[0],
      y: lutY[0],
      z: lutZ[0],
      yaw: Math.atan2(lutTx[0], lutTz[0]),
      speed: lutSpeed[0],
      slopePitch: lutPitch[0],
      isWalking: true,
      phaseLabel: phaseLabels[lutPhase[0]] || 'Entering Grand Hall',
      distWalked: 0.0,
      progress: 0.0,
      level: levelNames[lutLevel[0]] || 'floor1',
    };

    function evalHeroPath(t, out = _evalOut) {
      const rawTime = Math.max(0.0, Number.isFinite(t) ? t : 0.0);

      if (N === 0) {
        out.x = 0; out.y = 0; out.z = 0;
        out.yaw = 0; out.speed = 0; out.slopePitch = 0;
        out.isWalking = false; out.phaseLabel = idleLabel;
        out.distWalked = 0; out.progress = 1; out.level = 'floor1';
        return out;
      }

      let time = rawTime;
      let lapDist = 0.0;
      if (loopRoute && totalDuration > 1e-4) {
        const laps = Math.floor(rawTime / totalDuration);
        time = rawTime - laps * totalDuration;
        lapDist = laps * totalDistance;
      } else if (time >= totalDuration) {
        const settleT = smoothstep01((time - totalDuration) / TURN_SETTLE_SEC);
        out.x = lutX[N - 1];
        out.y = lutY[N - 1];
        out.z = lutZ[N - 1];
        out.yaw = finalTravelYaw + finalYawDelta * settleT;
        out.speed = 0.0;
        out.slopePitch = 0.0;
        out.isWalking = false;
        out.phaseLabel = idleLabel;
        out.distWalked = totalDistance;
        out.progress = 1.0;
        out.level = levelNames[lutLevel[N - 1]];
        return out;
      }

      // Binary search lutT for segment [lo, lo + 1] containing `time`
      let lo = 0;
      let hi = N - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (lutT[mid] <= time) lo = mid;
        else hi = mid;
      }

      const t0 = lutT[lo];
      const t1 = lutT[hi];
      const alpha = (t1 > t0 + 1e-6) ? clamp((time - t0) / (t1 - t0), 0.0, 1.0) : 0.0;

      const x = lerp(lutX[lo], lutX[hi], alpha);
      const y = lerp(lutY[lo], lutY[hi], alpha);
      const z = lerp(lutZ[lo], lutZ[hi], alpha);
      const tx = lerp(lutTx[lo], lutTx[hi], alpha);
      const tz = lerp(lutTz[lo], lutTz[hi], alpha);
      const spd = lerp(lutSpeed[lo], lutSpeed[hi], alpha);
      const pitch = lerp(lutPitch[lo], lutPitch[hi], alpha);
      const dist = lapDist + lerp(lutS[lo], lutS[hi], alpha);

      // Gentle pre-blend into final overlook yaw only on non-looping routes
      let yaw = (tx * tx + tz * tz > 1e-8) ? Math.atan2(tx, tz) : finalTravelYaw;
      if (!loopRoute && totalDuration - time < 0.45) {
        const preBlend = smoothstep01(1.0 - (totalDuration - time) / 0.45) * 0.25;
        yaw = yaw + wrapAngleDiff(yaw, overlookYaw) * preBlend;
      }

      const idx = alpha < 0.5 ? lo : hi;
      out.x = x;
      out.y = y;
      out.z = z;
      out.yaw = yaw;
      out.speed = spd;
      out.slopePitch = pitch;
      out.isWalking = spd > 0.04;
      out.phaseLabel = phaseLabels[lutPhase[idx]];
      out.distWalked = dist;
      out.progress = totalDuration > 1e-5 ? (time / totalDuration) : 1.0;
      out.level = levelNames[lutLevel[idx]];
      return out;
    }

    // Attach metadata directly onto the callable function so both:
    //   const evalHeroPath = helper.buildHeroRoute('hall_to_balcony'); evalHeroPath(t);
    // and:
    //   const route = helper.buildHeroRoute('hall_to_balcony'); route.evalHeroPath(t);
    // work seamlessly!
    evalHeroPath.evalHeroPath = evalHeroPath;
    evalHeroPath.mode = routeMode;
    evalHeroPath.waypoints = waypoints;
    evalHeroPath.duration = totalDuration;
    evalHeroPath.totalDistance = totalDistance;
    evalHeroPath.idleLabel = idleLabel;

    return evalHeroPath;
  }

  // --------------------------------------------------------------------------
  // 5. getSpiderSurfaceConfig() — Precomputed Multi-Level Spider Surface Graph
  // --------------------------------------------------------------------------
  const spiderSurfaceConfig = (() => {
    const surfaceOffset = 0.006;

    // Determine central atrium void Z span opposite the bridge
    const bridgeNearMinZ = Math.abs(balcony.bridgeMinZ - balcony.minZ) <= Math.abs(balcony.maxZ - balcony.bridgeMaxZ);
    const voidMinZ = bridgeNearMinZ ? balcony.bridgeMaxZ : balcony.minZ;
    const voidMaxZ = bridgeNearMinZ ? balcony.maxZ : balcony.bridgeMinZ;

    const floor1 = {
      id: 'floor1',
      y: 0.002,
      minX: nave.minX,
      maxX: nave.maxX,
      minZ: nave.minZ,
      maxZ: nave.maxZ,
      width: nave.maxX - nave.minX,
      depth: nave.maxZ - nave.minZ,
      normal: [0.0, 1.0, 0.0],
      tangentU: [1.0, 0.0, 0.0],
      tangentV: [0.0, 0.0, 1.0],
    };

    const stairSurface = {
      id: 'stairs',
      climbAxis: stairs.climbAxis,
      startPos: [stairs.startPos[0], stairs.startPos[1] + 0.004, stairs.startPos[2]],
      endPos: [stairs.endPos[0], stairs.endPos[1] + 0.004, stairs.endPos[2]],
      halfWidth: stairs.halfWidth,
      width: stairs.width,
      minX: stairs.minX,
      maxX: stairs.maxX,
      minZ: stairs.minZ,
      maxZ: stairs.maxZ,
      startY: stairs.startY,
      endY: stairs.endY,
      runLength: stairs.runLength,
      rise: stairs.rise,
      slopeLength: stairs.slopeLength,
      slopeAngle: stairs.slopeAngle,
      dir: [stairs.dirX, stairs.dirZ],
      perp: [stairs.perpX, stairs.perpZ],
      normal: [stairs.nx, stairs.ny, stairs.nz],
      tangentU: [stairs.perpX, 0.0, stairs.perpZ],
      tangentV: [stairs.dirX * stairs.cosSlope, stairs.sinSlope, stairs.dirZ * stairs.cosSlope],
    };

    const balconySurface = {
      id: 'balcony',
      y: balcony.y,
      rightDeckY: balcony.rightDeckY,
      floorY: balcony.y + 0.002,
      outerMinX: balcony.outerMinX,
      outerMaxX: balcony.outerMaxX,
      innerMinX: balcony.innerMinX,
      innerMaxX: balcony.innerMaxX,
      minZ: balcony.minZ,
      maxZ: balcony.maxZ,
      bridgeMinZ: balcony.bridgeMinZ,
      bridgeMaxZ: balcony.bridgeMaxZ,
      frontBridgeMinZ: balcony.frontBridgeMinZ,
      frontBridgeMaxZ: balcony.frontBridgeMaxZ,
      connectorFlight: balcony.connectorFlight,
      normal: [0.0, 1.0, 0.0],
      tangentU: [1.0, 0.0, 0.0],
      tangentV: [0.0, 0.0, 1.0],
      regions: {
        leftWing: {
          minX: balcony.outerMinX,
          maxX: balcony.innerMinX,
          minZ: balcony.minZ,
          maxZ: balcony.maxZ,
        },
        rightWing: {
          minX: balcony.innerMaxX,
          maxX: balcony.outerMaxX,
          minZ: balcony.minZ,
          maxZ: balcony.maxZ,
        },
        bridge: {
          minX: balcony.outerMinX,
          maxX: balcony.outerMaxX,
          minZ: balcony.bridgeMinZ,
          maxZ: balcony.bridgeMaxZ,
        },
      },
      voidRect: {
        minX: balcony.innerMinX,
        maxX: balcony.innerMaxX,
        minZ: voidMinZ,
        maxZ: voidMaxZ,
      },
    };

    const wallMaxY = Math.max(2.0, nave.height - 0.35);
    const walls = {
      left: {
        id: 'left',
        axis: 'x',
        planeCoord: nave.minX + surfaceOffset,
        uMin: nave.minZ + 0.30,
        uMax: nave.maxZ - 0.30,
        vMin: 0.0,
        vMax: wallMaxY,
        balconyY: balcony.y,
        normal: [1.0, 0.0, 0.0],
        tangentU: [0.0, 0.0, 1.0],
        tangentV: [0.0, 1.0, 0.0],
      },
      right: {
        id: 'right',
        axis: 'x',
        planeCoord: nave.maxX - surfaceOffset,
        uMin: nave.minZ + 0.30,
        uMax: nave.maxZ - 0.30,
        vMin: 0.0,
        vMax: wallMaxY,
        balconyY: balcony.y,
        normal: [-1.0, 0.0, 0.0],
        tangentU: [0.0, 0.0, 1.0],
        tangentV: [0.0, 1.0, 0.0],
      },
      back: {
        id: 'back',
        axis: 'z',
        planeCoord: nave.minZ + surfaceOffset,
        uMin: nave.minX + 0.30,
        uMax: nave.maxX - 0.30,
        vMin: 0.0,
        vMax: wallMaxY,
        balconyY: balcony.y,
        normal: [0.0, 0.0, 1.0],
        tangentU: [1.0, 0.0, 0.0],
        tangentV: [0.0, 1.0, 0.0],
      },
      front: {
        id: 'front',
        axis: 'z',
        planeCoord: nave.maxZ - surfaceOffset,
        uMin: nave.minX + 0.30,
        uMax: nave.maxX - 0.30,
        vMin: 0.0,
        vMax: wallMaxY,
        balconyY: balcony.y,
        normal: [0.0, 0.0, -1.0],
        tangentU: [1.0, 0.0, 0.0],
        tangentV: [0.0, 1.0, 0.0],
      },
    };

    const columnSurfaces = columns.map((c, index) => {
      const crawlRadius = c.radius + surfaceOffset;
      return {
        index,
        x: c.x,
        z: c.z,
        radius: c.radius,
        crawlRadius,
        circumference: Math.PI * 2.0 * crawlRadius,
        yMin: c.yMin,
        yMax: c.yMax,
        meetsFloor1: c.yMin <= 0.15,
        meetsBalcony: c.yMin <= balcony.y + 0.15 && c.yMax >= balcony.y - 0.15,
      };
    });

    const cellSize = 0.55;
    const padGrid = 2.0;
    const gridMinX = nave.minX - padGrid;
    const gridMinZ = nave.minZ - padGrid;
    const gridW = Math.ceil((nave.maxX - nave.minX + padGrid * 2.0) / cellSize);
    const gridH = Math.ceil((nave.maxZ - nave.minZ + padGrid * 2.0) / cellSize);

    return {
      nave: { ...nave },
      floor1,
      stairs: stairSurface,
      balcony: balconySurface,
      walls,
      columns: columnSurfaces,
      transitions: {
        floor1ToStairs: {
          center: [stairs.startPos[0], stairs.startPos[1], stairs.startPos[2]],
          dir: [stairs.dirX, stairs.dirZ],
          perp: [stairs.perpX, stairs.perpZ],
          halfWidth: stairs.halfWidth,
          captureDepth: 0.35,
        },
        stairsToBalcony: {
          center: [stairs.endPos[0], stairs.endPos[1], stairs.endPos[2]],
          dir: [stairs.dirX, stairs.dirZ],
          perp: [stairs.perpX, stairs.perpZ],
          halfWidth: stairs.halfWidth,
          balconyY: balcony.y,
          captureDepth: 0.35,
        },
        wallCaptureMargin: 0.14,
        columnCapturePadding: 0.10,
        balconyWallBand: 0.14,
      },
      spatialGrid: {
        cellSize,
        minX: gridMinX,
        minZ: gridMinZ,
        gridW,
        gridH,
      },
    };
  })();

  function getSpiderSurfaceConfig() {
    return spiderSurfaceConfig;
  }

  return {
    nav,
    sampleStairY,
    sampleBalconyY,
    buildHeroRoute,
    isInsideBalcony,
    clampToWalkable,
    resolvePlayerSurface,
    stepPlayerMove,
    getSpiderSurfaceConfig,
  };
}
