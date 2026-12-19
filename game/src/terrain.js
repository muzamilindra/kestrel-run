// Cinder Mesa terrain: height function, canyon carve, zone colours, and the drawing of the
// sky, sun, clouds, distant mesa silhouettes, terrain grid and the river ribbon.
// Everything is deterministic (hash noise), so the world is identical on every run.

import { PALETTE, clamp, lerp, MISSIONS } from './config.js';

// ---------------------------------------------------------------- noise helpers

function hash2(ix, iz) {
  let n = Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function valueNoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smoothstep(0, 1, x - ix);
  const fz = smoothstep(0, 1, z - iz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fz);
}

export function fbm(x, z, octaves) {
  let amp = 0.5;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, z * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

// ---------------------------------------------------------------- world shape

export const WATER_LEVEL = 100;

const RUNWAY = MISSIONS[2].runway;

// The river gorge follows a meandering line whose base direction is east-southeast.
const CANYON_HEADING_DEG = 104;
const CANYON_HEADING = (CANYON_HEADING_DEG * Math.PI) / 180;
const CDX = Math.sin(CANYON_HEADING);
const CDZ = Math.cos(CANYON_HEADING);
const CNX = Math.cos(CANYON_HEADING);
const CNZ = -Math.sin(CANYON_HEADING);

function canyonMeander(u) {
  return 70 * Math.sin(u * 0.0018) + 25 * Math.sin(u * 0.005 + 1.1);
}

function canyonMeanderSlope(u) {
  return 70 * 0.0018 * Math.cos(u * 0.0018) + 25 * 0.005 * Math.cos(u * 0.005 + 1.1);
}

/** Distance along the canyon axis and signed offset from its centre line. */
export function canyonCoords(x, z) {
  const u = x * CDX + z * CDZ;
  const v = x * CNX + z * CNZ;
  return { u, offset: v - canyonMeander(u) };
}

/** World point on the canyon centre line at axis coordinate u. */
export function canyonPoint(u) {
  const m = canyonMeander(u);
  return { x: CDX * u + CNX * m, z: CDZ * u + CNZ * m };
}

/** Heading (degrees) of the canyon at axis coordinate u. */
export function canyonHeading(u) {
  return CANYON_HEADING_DEG + (Math.atan(canyonMeanderSlope(u)) * 180) / Math.PI;
}

/** 0..1 how present the gorge is at axis coordinate u. */
export function canyonStrength(u) {
  const enter = smoothstep(-3400, -2500, u);
  const leave = 1 - smoothstep(5200, 6200, u);
  return Math.min(enter, leave);
}

/** Unit vector to the right of the canyon direction. */
export const CANYON_RIGHT = { x: CNX, z: CNZ };

function riverHalfWidth(u) {
  return 20 + 15 * valueNoise(u * 0.004, 7.7);
}

function mesaBase(x, z) {
  const plain = 305 + 40 * (fbm(x * 0.0011 + 11.3, z * 0.0011 + 4.7, 3) - 0.5) * 2;
  const mesaN = fbm(x * 0.00062 + 40.1, z * 0.00062 + 17.9, 4);
  const mesaMask = smoothstep(0.50, 0.565, mesaN);
  const mesaTop = 418 + 40 * (fbm(x * 0.0021 + 3.7, z * 0.0021 + 9.2, 2) - 0.5) * 2;
  const top = lerp(plain, mesaTop, mesaMask);
  // Bench terraces on the mesa tops for a layered sandstone feel.
  const benches = 4;
  const h = top;
  if (h > 370) {
    const b = (h - 370) / 45;
    const bi = Math.floor(b);
    const bf = b - bi;
    const stepped = 370 + (bi + smoothstep(0.15, 0.85, bf)) * 45;
    return lerp(h, stepped, 0.35);
  }
  return h;
}

export function terrainHeight(x, z) {
  let h = mesaBase(x, z);
  const cc = canyonCoords(x, z);
  const cs = canyonStrength(cc.u);
  if (cs > 0.001) {
    const d = Math.abs(cc.offset);
    const rimDist = 330;
    if (d < rimDist) {
      const floorHalf = 58;
      const riverHalf = riverHalfWidth(cc.u);
      let floorY;
      if (d < riverHalf) {
        floorY = 82 + (d / riverHalf) * 12; // river bed 82..94
      } else {
        floorY = 96 + clamp((d - riverHalf) / (floorHalf - riverHalf), 0, 1) * 12; // banks 96..108
      }
      const t = smoothstep(floorHalf, rimDist, d);
      // Stepped canyon walls: quantise the wall ramp into strata with steep risers.
      const bands = 5;
      const tb = t * bands;
      const ti = Math.floor(tb);
      const tf = tb - ti;
      const terraced = (ti + smoothstep(0.22, 0.86, tf)) / bands;
      const wall = lerp(t, terraced, 0.7);
      const target = lerp(floorY, h, wall);
      h = lerp(h, target, cs);
    }
  }
  // Flatten a playa around runway 27 so the final approach and landing are clean.
  const rd = Math.hypot(x - RUNWAY.x, z - RUNWAY.z);
  if (rd < 2500) {
    const flat = 1 - smoothstep(1250, 2450, rd);
    h = lerp(h, RUNWAY.altitude - 0.8, flat);
  }
  return h;
}

/** Water surface height at (x,z), or null when there is no water there. */
export function waterSurface(x, z) {
  const cc = canyonCoords(x, z);
  if (canyonStrength(cc.u) < 0.5) return null;
  if (terrainHeight(x, z) >= WATER_LEVEL) return null;
  return WATER_LEVEL;
}

// ---------------------------------------------------------------- colour

/** Base zone colour [r,g,b] for a point at height h (before lighting). */
export function zoneColour(x, z, h) {
  const n = valueNoise(x * 0.004 + 2.1, z * 0.004 + 5.3);
  const n2 = valueNoise(x * 0.017 + 9.4, z * 0.017 + 1.8);
  const cc = canyonCoords(x, z);
  const canyonActive = canyonStrength(cc.u) > 0.35 && Math.abs(cc.offset) < 360;

  if (canyonActive && h < WATER_LEVEL + 1) {
    // river bed, mostly hidden under the ribbon
    return [70, 128, 142];
  }

  if (canyonActive && h < 392) {
    // Banded canyon wall: strata alternate warm ochre, rust and shadowed red.
    const strata = [
      [176, 92, 54],
      [152, 73, 46],
      [199, 116, 68],
      [137, 59, 45],
      [208, 138, 84],
      [160, 80, 50],
      [120, 50, 44],
    ];
    const bandNoise = (n2 - 0.5) * 22;
    const band = Math.floor((h + bandNoise) / 24) % strata.length;
    const base = strata[(band + strata.length) % strata.length];
    const jitter = 0.86 + n * 0.28;
    return [base[0] * jitter, base[1] * jitter, base[2] * jitter];
  }

  if (h > 400) {
    // mesa tops: red-ochre with darker scrub patches and faint sandstone benching
    const scrub = smoothstep(0.58, 0.78, n);
    const sandPatch = smoothstep(0.62, 0.84, fbm(x * 0.006 + 4.4, z * 0.006 + 8.1, 2));
    let r = lerp(190, 132, scrub);
    let g = lerp(98, 74, scrub);
    let b = lerp(60, 58, scrub);
    r = lerp(r, 226, sandPatch * 0.5);
    g = lerp(g, 158, sandPatch * 0.5);
    b = lerp(b, 96, sandPatch * 0.5);
    const bench = ((Math.floor((h + (n - 0.5) * 14) / 16) % 2) + 2) % 2;
    const j = (0.86 + n * 0.26) * (bench === 0 ? 0.93 : 1.05);
    return [r * j, g * j, b * j];
  }

  if (h > 338) {
    // cliff faces and rocky slopes below the mesa rims: deeper banded red rock
    const rockBands = [[158, 76, 48], [134, 58, 42], [182, 96, 58], [118, 50, 44]];
    const band = Math.floor((h + (n2 - 0.5) * 18) / 19) % rockBands.length;
    const base = rockBands[(band + rockBands.length) % rockBands.length];
    const j = 0.85 + n * 0.3;
    return [base[0] * j, base[1] * j, base[2] * j];
  }

  // plains: pale sand with scrub speckles; pale alkali flat around the runway playa
  const scrub = smoothstep(0.64, 0.84, n2) * 0.72;
  const pale = smoothstep(0.55, 0.85, fbm(x * 0.0045 + 7.7, z * 0.0045 + 2.2, 2));
  const rd = Math.hypot(x - RUNWAY.x, z - RUNWAY.z);
  const playa = 1 - smoothstep(1150, 1700, rd);
  let r = lerp(214, 152, scrub);
  let g = lerp(162, 124, scrub);
  let b = lerp(94, 80, scrub);
  r = lerp(r, 232, pale * 0.22);
  g = lerp(g, 196, pale * 0.22);
  b = lerp(b, 132, pale * 0.22);
  r = lerp(r, 212, playa * 0.72);
  g = lerp(g, 180, playa * 0.72);
  b = lerp(b, 142, playa * 0.72);
  const j = 0.9 + n * 0.2;
  return [r * j, g * j, b * j];
}

// Direction of the low sun on the horizon (drawn), and a slightly higher key light used to
// shade the terrain so slopes read clearly at sunset.
const SUN_DIR = (() => {
  const azimuth = (98 * Math.PI) / 180;
  const elevation = (5.8 * Math.PI) / 180;
  const v = { x: Math.sin(azimuth) * Math.cos(elevation), y: Math.sin(elevation), z: Math.cos(azimuth) * Math.cos(elevation) };
  const len = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / len, y: v.y / len, z: v.z / len };
})();

const LIGHT_DIR = (() => {
  const azimuth = (98 * Math.PI) / 180;
  const elevation = (30 * Math.PI) / 180;
  const v = { x: Math.sin(azimuth) * Math.cos(elevation), y: Math.sin(elevation), z: Math.cos(azimuth) * Math.cos(elevation) };
  const len = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / len, y: v.y / len, z: v.z / len };
})();

function shadeColour(rgb, shade, tint) {
  const r = clamp(rgb[0] * shade + tint, 0, 255);
  const g = clamp(rgb[1] * shade * 0.985 + tint * 0.72, 0, 255);
  const b = clamp(rgb[2] * shade * 0.96 + tint * 0.45, 0, 255);
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

function mixHaze(rgb, amount) {
  const hz = [246, 166, 74];
  return [
    lerp(rgb[0], hz[0], amount),
    lerp(rgb[1], hz[1], amount),
    lerp(rgb[2], hz[2], amount),
  ];
}

// ---------------------------------------------------------------- sky, sun, clouds

export function drawSky(ctx, view, w, h) {
  const hy = view.horizonY;
  const tilt = view.horizonTilt;
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(tilt);
  ctx.translate(-w / 2, -h / 2);
  const top = -Math.max(w, h) * 1.15;
  const bottom = hy + h * 0.14;
  const hf = clamp((hy - top) / (bottom - top), 0.2, 0.995);
  const g = ctx.createLinearGradient(0, top, 0, bottom);
  g.addColorStop(0, '#070b24');
  g.addColorStop(hf * 0.45, '#111940');
  g.addColorStop(hf * 0.72, '#30255a');
  g.addColorStop(hf * 0.86, '#6a365a');
  g.addColorStop(hf * 0.93, '#b05048');
  g.addColorStop(hf * 0.97, '#e8843f');
  g.addColorStop(hf * 0.99, '#ffb65a');
  g.addColorStop(hf, '#ffd68e');
  g.addColorStop(1, '#ffeec8');
  ctx.fillStyle = g;
  ctx.fillRect(-w, top - 10, w * 3, bottom - top + 20);

  // Soft layered stratus bands hugging the horizon, lit from below by the sun.
  for (let i = 0; i < 16; i++) {
    const yFrac = 0.9 + 0.085 * hash2(i * 7 + 3, 11);
    const y = lerp(top, hy, yFrac);
    if (y > hy + 2) continue;
    const cx = ((hash2(i, 91) * 1.6 - 0.3) * w);
    const width = w * (0.16 + 0.3 * hash2(i * 3 + 1, 41));
    const thickness = Math.max(2.5, h * (0.004 + 0.01 * hash2(i + 8, 23)));
    const a = 0.16 + 0.26 * hash2(i + 5, 77);
    const cg = ctx.createLinearGradient(0, y - thickness, 0, y + thickness);
    cg.addColorStop(0, `rgba(74, 42, 96, ${a * 0.8})`);
    cg.addColorStop(0.5, `rgba(186, 90, 78, ${a})`);
    cg.addColorStop(1, `rgba(255, 186, 108, ${a * 0.9})`);
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.ellipse(cx, y, width, thickness, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // purple upper streaks
  for (let i = 0; i < 8; i++) {
    const yFrac = 0.5 + 0.3 * hash2(i * 5 + 13, 5);
    const y = lerp(top, hy, yFrac);
    const cx = hash2(i + 31, 3) * w * 1.3 - w * 0.15;
    const width = w * (0.14 + 0.28 * hash2(i + 17, 9));
    const thickness = Math.max(2, h * (0.005 + 0.01 * hash2(i + 2, 19)));
    const a = 0.06 + 0.1 * hash2(i + 1, 13);
    ctx.fillStyle = `rgba(110, 78, 146, ${a})`;
    ctx.beginPath();
    ctx.ellipse(cx, y, width, thickness, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Sun glow and disc, placed in world direction and projected.
  drawSun(ctx, view, w, h);
}

function drawSun(ctx, view, w, h) {
  const far = 90000;
  const p = view.project(view.cam.x + SUN_DIR.x * far, view.cam.y + SUN_DIR.y * far, view.cam.z + SUN_DIR.z * far);
  if (!p) return;
  const sx = p.x;
  const sy = p.y;
  const radius = h * 0.48;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, radius);
  glow.addColorStop(0, 'rgba(255, 236, 190, 0.95)');
  glow.addColorStop(0.06, 'rgba(255, 214, 140, 0.85)');
  glow.addColorStop(0.16, 'rgba(255, 168, 88, 0.5)');
  glow.addColorStop(0.42, 'rgba(226, 108, 70, 0.22)');
  glow.addColorStop(1, 'rgba(120, 60, 100, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(sx - radius, sy - radius, radius * 2, radius * 2);
  ctx.restore();

  const disc = h * 0.042;
  ctx.save();
  const dg = ctx.createRadialGradient(sx, sy, 0, sx, sy, disc);
  dg.addColorStop(0, '#fffdf2');
  dg.addColorStop(0.62, '#ffe9ab');
  dg.addColorStop(1, '#ffb559');
  ctx.fillStyle = dg;
  ctx.beginPath();
  ctx.arc(sx, sy, disc, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// World-space cloud clusters that wrap around the camera so the sky is endless.
const CLOUD_PERIOD = 13000;

export function drawClouds(ctx, view, w, h, time) {
  const cam = view.cam;
  const items = [];
  for (let i = 0; i < 22; i++) {
    const bx = hash2(i * 13 + 2, 57) * CLOUD_PERIOD;
    const bz = hash2(i * 29 + 5, 83) * CLOUD_PERIOD;
    let dx = (bx - cam.x) % CLOUD_PERIOD;
    if (dx > CLOUD_PERIOD / 2) dx -= CLOUD_PERIOD;
    if (dx < -CLOUD_PERIOD / 2) dx += CLOUD_PERIOD;
    let dz = ((bz - cam.z) % CLOUD_PERIOD + CLOUD_PERIOD) % CLOUD_PERIOD;
    if (dz > CLOUD_PERIOD / 2) dz -= CLOUD_PERIOD;
    if (dz < -CLOUD_PERIOD / 2) dz += CLOUD_PERIOD;
    const x = cam.x + dx + time * 2.2;
    const z = cam.z + dz;
    const y = 2400 + hash2(i * 17 + 9, 31) * 2200;
    const p = view.project(x, y, z);
    if (!p) continue;
    if (p.x < -w * 0.4 || p.x > w * 1.4) continue;
    items.push({ i, x, y, z, p, dist: Math.hypot(dx, dz) });
  }
  items.sort((a, b) => b.dist - a.dist);
  for (const c of items) {
    const size = 180 + hash2(c.i * 7 + 4, 61) * 260;
    const puffs = 4 + Math.floor(hash2(c.i + 3, 17) * 4);
    const fade = clamp(1.1 - c.dist / CLOUD_PERIOD, 0.2, 1) * 0.6;
    for (let k = 0; k < puffs; k++) {
      const ox = (hash2(c.i * 11 + k, 23) - 0.5) * size * 3.0;
      const oy = (hash2(c.i * 5 + k, 29) - 0.5) * size * 0.3;
      const oz = (hash2(c.i * 3 + k, 37) - 0.5) * size * 2.0;
      const pp = view.project(c.x + ox, c.y + oy, c.z + oz);
      if (!pp) continue;
      const r = size * (0.5 + 0.5 * hash2(c.i + k * 7, 43)) * pp.s;
      if (r < 3 || r > 700) continue;
      const g = ctx.createRadialGradient(pp.x, pp.y - r * 0.3, r * 0.05, pp.x, pp.y, r);
      g.addColorStop(0, `rgba(255, 196, 140, ${0.55 * fade})`);
      g.addColorStop(0.42, `rgba(186, 104, 108, ${0.4 * fade})`);
      g.addColorStop(0.78, `rgba(86, 54, 104, ${0.2 * fade})`);
      g.addColorStop(1, 'rgba(60, 40, 90, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(pp.x, pp.y, r * 1.8, r * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// ---------------------------------------------------------------- distant silhouettes

const FAR_MESAS = (() => {
  const list = [];
  for (let i = 0; i < 18; i++) {
    const angle = (i / 18) * Math.PI * 2 + hash2(i, 71) * 0.25;
    const dist = 10500 + hash2(i * 3 + 1, 53) * 6500;
    const width = 3200 + hash2(i * 5 + 2, 59) * 4800;
    const height = 460 + hash2(i * 7 + 4, 67) * 680;
    list.push({ angle, dist, width, height, seed: i });
  }
  return list;
})();

export function drawFarMesas(ctx, view, w, h) {
  const cam = view.cam;
  const items = [];
  for (const m of FAR_MESAS) {
    const x = cam.x + Math.sin(m.angle) * m.dist;
    const z = cam.z + Math.cos(m.angle) * m.dist;
    const top = view.project(x, m.height, z);
    if (!top || top.x < -w * 0.6 || top.x > w * 1.6) continue;
    items.push({ m, x, z, top });
  }
  items.sort((a, b) => b.m.dist - a.m.dist);
  for (const { m, x, z, top } of items) {
    const hw = m.width / 2;
    const base = view.project(x, 60, z);
    if (!base) continue;
    const shoulderL = view.project(x - hw * 0.62, m.height, z);
    const shoulderR = view.project(x + hw * 0.6, m.height * 0.98, z);
    const sideR = view.project(x + hw * 0.78, m.height * 0.74, z);
    const sideL = view.project(x - hw * 0.8, m.height * 0.76, z);
    const footL = view.project(x - hw, 60, z);
    const footR = view.project(x + hw, 60, z);
    if (!shoulderL || !shoulderR || !sideR || !sideL || !footL || !footR) continue;
    const pts = [footR, sideR, shoulderR, shoulderL, sideL, footL];
    const fog = clamp(1 - m.dist / 17000, 0, 0.75);
    const topC = mixHaze([70, 40, 86], fog * 0.4 + 0.05);
    const botC = mixHaze([196, 104, 74], fog * 0.3 + 0.18);
    const grad = ctx.createLinearGradient(0, top.y, 0, base.y);
    grad.addColorStop(0, `rgb(${topC[0] | 0},${topC[1] | 0},${topC[2] | 0})`);
    grad.addColorStop(0.72, `rgb(${(topC[0] * 0.6 + botC[0] * 0.4) | 0},${(topC[1] * 0.6 + botC[1] * 0.4) | 0},${(topC[2] * 0.6 + botC[2] * 0.4) | 0})`);
    grad.addColorStop(1, `rgb(${botC[0] | 0},${botC[1] | 0},${botC[2] | 0})`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
    ctx.closePath();
    ctx.fill();
  }
}

// ---------------------------------------------------------------- terrain grid

function buildLevel(cell, half, cam, yaw) {
  const cx = Math.round(cam.x / cell);
  const cz = Math.round(cam.z / cell);
  const n = Math.round(half / cell);
  const size = n * 2 + 1;
  const heights = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    const wz = (cz - n + j) * cell;
    for (let i = 0; i < size; i++) {
      const wx = (cx - n + i) * cell;
      heights[j * size + i] = terrainHeight(wx, wz);
    }
  }
  return { cell, cx, cz, n, size, heights, baseX: (cx - n) * cell, baseZ: (cz - n) * cell };
}

/** Clip a world-space convex polygon against the camera's near plane and project it to 2D. */
function clipProject(view, worldPts) {
  const { cam, fwd, right, up, focal, w, h, near } = view;
  const cs = [];
  for (const [x, y, z] of worldPts) {
    const dx = x - cam.x;
    const dy = y - cam.y;
    const dz = z - cam.z;
    cs.push([
      dx * right.x + dy * right.y + dz * right.z,
      dx * up.x + dy * up.y + dz * up.z,
      dx * fwd.x + dy * fwd.y + dz * fwd.z,
    ]);
  }
  const out = [];
  const n = cs.length;
  for (let i = 0; i < n; i++) {
    const a = cs[i];
    const b = cs[(i + 1) % n];
    const aIn = a[2] > near;
    const bIn = b[2] > near;
    if (aIn) out.push(a);
    if (aIn !== bIn) {
      const t = (near - a[2]) / (b[2] - a[2]);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, near]);
    }
  }
  if (out.length < 3) return null;
  const hx = w / 2;
  const hy = h / 2;
  return out.map((p) => [hx + (p[0] * focal) / p[2], hy - (p[1] * focal) / p[2]]);
}

function drawLevel(ctx, view, level, w, h, camYaw, farLevel) {
  const { cell, n, size, heights, baseX, baseZ } = level;
  const cells = [];
  const cosYaw = Math.cos(camYaw);
  const sinYaw = Math.sin(camYaw);
  const cam = view.cam;
  for (let j = 0; j < n * 2; j++) {
    const wz0 = baseZ + j * cell;
    const wz1 = wz0 + cell;
    for (let i = 0; i < n * 2; i++) {
      const wx0 = baseX + i * cell;
      const wx1 = wx0 + cell;
      const mx = (wx0 + wx1) * 0.5 - cam.x;
      const mz = (wz0 + wz1) * 0.5 - cam.z;
      const dist = Math.hypot(mx, mz);
      // Angular cull: keep a generous cone ahead of the camera.
      const fwdDot = (mx * sinYaw + mz * cosYaw) / (dist || 1);
      if (fwdDot < -0.32) continue;

      const h00 = heights[j * size + i];
      const h10 = heights[j * size + i + 1];
      const h01 = heights[(j + 1) * size + i];
      const h11 = heights[(j + 1) * size + i + 1];
      const avg = (h00 + h10 + h01 + h11) * 0.25;

      // Skip only the deepest river-bed cells; the water ribbon covers them. Cells elsewhere
      // (banks, the low playa by the runway) are kept so no gaps appear.
      if (avg < WATER_LEVEL - 2) {
        const cc = canyonCoords((wx0 + wx1) * 0.5, (wz0 + wz1) * 0.5);
        if (canyonStrength(cc.u) > 0.35 && Math.abs(cc.offset) < 42) continue;
      }

      const corners = [
        [wx0, h00, wz0], [wx1, h10, wz0], [wx1, h11, wz1], [wx0, h01, wz1],
      ];
      const p00 = view.project(corners[0][0], corners[0][1], corners[0][2]);
      const p10 = view.project(corners[1][0], corners[1][1], corners[1][2]);
      const p11 = view.project(corners[2][0], corners[2][1], corners[2][2]);
      const p01 = view.project(corners[3][0], corners[3][1], corners[3][2]);
      let poly;
      let avgDepth;
      if (p00 && p10 && p11 && p01) {
        poly = [[p00.x, p00.y], [p10.x, p10.y], [p11.x, p11.y], [p01.x, p01.y]];
        avgDepth = (p00.z + p10.z + p11.z + p01.z) * 0.25;
      } else {
        // Cell straddles the near plane: clip it so foreground terrain never drops out.
        poly = clipProject(view, corners);
        if (!poly) continue;
        avgDepth = Math.hypot(mx, avg - cam.y, mz);
      }
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of poly) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      }
      if (maxX < -40 || minX > w + 40 || maxY < -40 || minY > h + 40) continue;

      // Normal from the height corners, lit by the sunset sun.
      const nx = (h00 - h10 + h01 - h11) / (2 * cell);
      const nz = (h00 - h01 + h10 - h11) / (2 * cell);
      const ny = 1;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      const dot = (nx * LIGHT_DIR.x + ny * LIGHT_DIR.y + nz * LIGHT_DIR.z) * invLen;
      const shade = clamp(0.46 + 0.72 * dot + 0.22, 0.36, 1.32);
      const tint = clamp(dot * 52 - 10, -22, 42);
      const col = zoneColour((wx0 + wx1) * 0.5, (wz0 + wz1) * 0.5, avg);
      const fogAmt = clamp((avgDepth - 1800) / 14000, 0, 0.72);
      const lit = mixHaze([col[0] * shade + tint, col[1] * shade * 0.97 + tint * 0.7, col[2] * shade * 0.94 + tint * 0.4], fogAmt);
      cells.push({ depth: avgDepth, pts: poly, colour: `rgb(${clamp(lit[0], 0, 255) | 0},${clamp(lit[1], 0, 255) | 0},${clamp(lit[2], 0, 255) | 0})` });
    }
  }
  cells.sort((a, b) => b.depth - a.depth);
  for (const c of cells) {
    ctx.fillStyle = c.colour;
    ctx.beginPath();
    ctx.moveTo(c.pts[0][0], c.pts[0][1]);
    for (let k = 1; k < c.pts.length; k++) ctx.lineTo(c.pts[k][0], c.pts[k][1]);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = c.colour;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function drawRiverRibbon(ctx, view, w, h, time) {
  const cam = view.cam;
  const camU = canyonCoords(cam.x, cam.z).u;
  const uStart = Math.max(-3250, Math.floor((camU - 120) / 45) * 45);
  const uEnd = Math.min(6250, camU + 5400);
  const y = WATER_LEVEL + 0.4;
  const rows = [];
  for (let u = uStart; u <= uEnd; u += 45) {
    const cs = canyonStrength(u);
    if (cs < 0.35) continue;
    const p = canyonPoint(u);
    const hw = riverHalfWidth(u) + 24;
    rows.push({ u, x: p.x, z: p.z, hw, cs });
  }
  const segs = [];
  for (let k = 0; k < rows.length - 1; k++) {
    const a = rows[k];
    const b = rows[k + 1];
    if (b.u - a.u > 60) continue;
    const mx = (a.x + b.x) * 0.5 - cam.x;
    const mz = (a.z + b.z) * 0.5 - cam.z;
    const depth = mx * view.fwd.x + (y - cam.y) * view.fwd.y + mz * view.fwd.z;
    if (depth < -140) continue;
    segs.push({ a, b, depth });
  }
  // Painter's order: farthest segment first.
  segs.sort((s, t) => t.depth - s.depth);
  for (const { a, b, depth } of segs) {
    if (depth > 6300) continue;
    const quad = [
      [a.x - CNX * a.hw, y, a.z - CNZ * a.hw],
      [a.x + CNX * a.hw, y, a.z + CNZ * a.hw],
      [b.x + CNX * b.hw, y, b.z + CNZ * b.hw],
      [b.x - CNX * b.hw, y, b.z - CNZ * b.hw],
    ];
    const poly = clipProject(view, quad);
    if (!poly) continue;
    const fog = clamp((depth - 1400) / 9000, 0, 0.75);
    const fade = Math.min(a.cs, b.cs);
    const base = mixHaze([128 - 34 * (1 - fade), 196 - 20 * (1 - fade), 202 - 10 * (1 - fade)], fog);
    ctx.fillStyle = `rgb(${base[0] | 0},${base[1] | 0},${base[2] | 0})`;
    ctx.beginPath();
    ctx.moveTo(poly[0][0], poly[0][1]);
    for (let k = 1; k < poly.length; k++) ctx.lineTo(poly[k][0], poly[k][1]);
    ctx.closePath();
    ctx.fill();
    // Bright glint down the middle of the river.
    const pA = view.project(a.x, y, a.z);
    const pB = view.project(b.x, y, b.z);
    if (pA && pB) {
      const shimmer = 0.2 + 0.5 * Math.abs(Math.sin(a.u * 0.017 + time * 1.6));
      ctx.strokeStyle = `rgba(230, 252, 248, ${shimmer * (1 - fog) * 0.85})`;
      ctx.lineWidth = Math.max(0.8, pA.s * 1.4);
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.stroke();
    }
  }
}

export function drawTerrain(ctx, view, w, h, time) {
  const cam = view.cam;
  const yaw = view.cam.yaw;
  const far = buildLevel(1000, 15000, cam, yaw);
  const mid = buildLevel(190, 2660, cam, yaw);
  const fine = buildLevel(45, 780, cam, yaw);

  drawLevel(ctx, view, far, w, h, yaw, false);
  drawLevel(ctx, view, mid, w, h, yaw, false);
  drawRiverRibbon(ctx, view, w, h, time);
  drawLevel(ctx, view, fine, w, h, yaw, false);

  // Low warm haze over the far terrain edge to blend it into the horizon.
  const hy = view.horizonY;
  if (hy > -h && hy < h * 1.5) {
    const g = ctx.createLinearGradient(0, hy - h * 0.035, 0, hy + h * 0.1);
    g.addColorStop(0, 'rgba(255, 196, 120, 0)');
    g.addColorStop(0.35, 'rgba(244, 158, 92, 0.14)');
    g.addColorStop(1, 'rgba(244, 140, 78, 0)');
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(view.horizonTilt);
    ctx.translate(-w / 2, -h / 2);
    ctx.fillStyle = g;
    ctx.fillRect(-w, hy - h * 0.04, w * 3, h * 0.16);
    ctx.restore();
  }
}
