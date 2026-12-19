// Camera projection and all world rendering: terrain/sky composite, glowing ring gates,
// runway 27, the vector-built jet, wingtip vortices, exhaust flame, dust and particles.
// World axes: x east, y up, z north. The view is a simple pinhole perspective camera.

import { CAMERA, PALETTE, PHYSICS, clamp, lerp, wrapAngle } from './config.js';
import { drawSky, drawClouds, drawFarMesas, drawTerrain, WATER_LEVEL } from './terrain.js';

const DEG = Math.PI / 180;

// ---------------------------------------------------------------- camera & projection

/** Orthonormal basis (fwd, right, up) for a yaw/pitch/roll orientation. */
export function makeBasis(yaw, pitch, roll) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const fwd = { x: sy * cp, y: sp, z: cy * cp };
  const r0 = { x: cy, y: 0, z: -sy };
  const u0 = { x: -sy * sp, y: cp, z: -cy * sp };
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  return {
    fwd,
    right: { x: r0.x * cr - u0.x * sr, y: r0.y * cr - u0.y * sr, z: r0.z * cr - u0.z * sr },
    up: { x: u0.x * cr + r0.x * sr, y: u0.y * cr + r0.y * sr, z: u0.z * cr + r0.z * sr },
  };
}

/**
 * Chase camera: sits behind and above the jet, follows yaw/pitch/roll with smoothing so the
 * pitch and yaw can never flip. `snap` places it instantly (used by screenshots and restarts).
 */
export function updateChaseCamera(cam, plane, dt, opts = {}) {
  const snap = Boolean(opts.snap);
  const back = opts.back ?? 26 + ((plane.speed - 60) / 200) * 5 + (plane.boosting ? 2.5 : 0);
  const upOff = opts.up ?? 6.3;
  const side = opts.side ?? 0;
  const rollFactor = opts.rollFactor ?? 0.42;
  const pitchFactor = opts.pitchFactor ?? 0.55;
  const pitchBias = opts.pitchBias ?? 0;

  if (snap) {
    cam.yaw = plane.yaw;
    cam.pitch = plane.pitch * pitchFactor + pitchBias;
    cam.roll = plane.roll * rollFactor;
  } else {
    const ky = 1 - Math.exp(-dt * 5.0);
    const kp = 1 - Math.exp(-dt * 4.0);
    const kr = 1 - Math.exp(-dt * 5.5);
    cam.yaw += wrapAngle(plane.yaw - cam.yaw) * ky;
    cam.pitch += (plane.pitch * pitchFactor + pitchBias - cam.pitch) * kp;
    cam.roll += (plane.roll * rollFactor - cam.roll) * kr;
  }
  cam.yaw = plane.yaw - wrapAngle(plane.yaw - cam.yaw);
  cam.pitch = clamp(cam.pitch, -0.6, 0.6);
  cam.roll = clamp(cam.roll, -0.7, 0.7);

  const basis = makeBasis(cam.yaw, cam.pitch, cam.roll);
  cam.x = plane.x - basis.fwd.x * back + basis.up.x * upOff + basis.right.x * side;
  cam.y = plane.y - basis.fwd.y * back + basis.up.y * upOff + basis.right.y * side;
  cam.z = plane.z - basis.fwd.z * back + basis.up.z * upOff + basis.right.z * side;
  cam.basis = basis;
  cam.back = back;
  return cam;
}

export function createCamera() {
  return { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, basis: makeBasis(0, 0, 0) };
}

/** Pinhole perspective view for a camera state. project() returns null behind the near plane. */
export function createView(w, h, cam, fovDeg = CAMERA.fovDeg) {
  const focal = h / 2 / Math.tan((fovDeg * DEG) / 2);
  const { fwd, right, up } = makeBasis(cam.yaw, cam.pitch, cam.roll);
  const cx = w / 2;
  const cy = h / 2;
  const near = CAMERA.near;
  const view = {
    w,
    h,
    focal,
    near,
    cam,
    fwd,
    right,
    up,
    project(x, y, z) {
      const dx = x - cam.x;
      const dy = y - cam.y;
      const dz = z - cam.z;
      const vz = dx * fwd.x + dy * fwd.y + dz * fwd.z;
      if (vz <= near) return null;
      const vx = dx * right.x + dy * right.y + dz * right.z;
      const vy = dx * up.x + dy * up.y + dz * up.z;
      const s = focal / vz;
      return { x: cx + vx * s, y: cy - vy * s, z: vz, s };
    },
    /** Project without the near-plane rejection (returns depth for sorting). */
    projectRaw(x, y, z) {
      const dx = x - cam.x;
      const dy = y - cam.y;
      const dz = z - cam.z;
      const vz = dx * fwd.x + dy * fwd.y + dz * fwd.z;
      const vx = dx * right.x + dy * right.y + dz * right.z;
      const vy = dx * up.x + dy * up.y + dz * up.z;
      const s = focal / Math.max(vz, 0.05);
      return { x: cx + vx * s, y: cy - vy * s, z: vz, s };
    },
  };

  // Horizon line on screen: direction and tilt, used by the sky gradient and haze.
  const fhx = Math.sin(cam.yaw);
  const fhz = Math.cos(cam.yaw);
  const rx = Math.cos(cam.yaw);
  const rz = -Math.sin(cam.yaw);
  const farP = view.projectRaw(cam.x + fhx * 1e6, cam.y, cam.z + fhz * 1e6);
  const leftP = view.projectRaw(cam.x - rx * 1e6, cam.y, cam.z - rz * 1e6);
  const rightP = view.projectRaw(cam.x + rx * 1e6, cam.y, cam.z + rz * 1e6);
  view.horizonY = farP.y;
  view.horizonTilt = Math.atan2(rightP.y - leftP.y, rightP.x - leftP.x);
  return view;
}

// ---------------------------------------------------------------- ring gates

const RING_SEGMENTS = 40;

function ringPoint(ring, angle) {
  const rx = Math.cos(ring.yaw);
  const rz = -Math.sin(ring.yaw);
  return {
    x: ring.x + rx * Math.cos(angle) * ring.radius,
    y: ring.y + Math.sin(angle) * ring.radius,
    z: ring.z + rz * Math.cos(angle) * ring.radius,
  };
}

export function drawRings(ctx, view, frame) {
  const rings = frame.course.rings;
  const gateIndex = frame.gateIndex;
  const time = frame.timeSec || 0;
  const order = [];
  for (const ring of rings) {
    if (ring.passed && frame.hidePassed) continue;
    const c = view.project(ring.x, ring.y, ring.z);
    if (!c) continue;
    const dist = Math.hypot(ring.x - view.cam.x, ring.y - view.cam.y, ring.z - view.cam.z);
    if (dist > 6500) continue;
    order.push({ ring, c, dist });
  }
  order.sort((a, b) => b.dist - a.dist);

  for (const item of order) {
    const { ring, c, dist } = item;
    const isNext = ring.index === gateIndex;
    const isPassed = ring.passed;
    const radiusPx = ring.radius * c.s;
    if (radiusPx < 1.5) continue;

    // Project the circle once.
    const pts = [];
    let ok = true;
    for (let i = 0; i < RING_SEGMENTS; i++) {
      const a = (i / RING_SEGMENTS) * Math.PI * 2;
      const wp = ringPoint(ring, a);
      const p = view.project(wp.x, wp.y, wp.z);
      if (!p) {
        ok = false;
        break;
      }
      pts.push(p);
    }
    if (!ok) continue;

    const thickness = Math.max(1.1, ring.radius * 0.115 * c.s);
    const pulse = isNext ? 1 + 0.06 * Math.sin(time * 4.2) : 1;
    const path = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath();
    };

    // Translucent portal membrane so the gate reads as an opening in the air.
    if (isNext || dist < 1400) {
      const mid = pts[Math.floor(pts.length * 0.25)];
      const grad = ctx.createRadialGradient(c.x, c.y, radiusPx * 0.1, c.x, c.y, radiusPx * 1.05);
      if (isPassed) {
        grad.addColorStop(0, 'rgba(110, 230, 160, 0.05)');
        grad.addColorStop(1, 'rgba(110, 230, 160, 0.0)');
      } else {
        grad.addColorStop(0, 'rgba(120, 240, 255, 0.02)');
        grad.addColorStop(0.75, `rgba(89, 232, 255, ${isNext ? 0.13 : 0.07})`);
        grad.addColorStop(1, 'rgba(89, 232, 255, 0.02)');
      }
      ctx.fillStyle = grad;
      path();
      ctx.fill();
      void mid;
    }

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (isPassed) {
      ctx.shadowColor = 'rgba(110, 230, 160, 0.55)';
      ctx.shadowBlur = 14;
      ctx.strokeStyle = 'rgba(120, 236, 168, 0.62)';
      ctx.lineWidth = thickness * 0.72;
      path();
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(220, 255, 236, 0.55)';
      ctx.lineWidth = Math.max(0.7, thickness * 0.2);
      path();
      ctx.stroke();
    } else {
      // Outer glow, then the tube body, then a bright inner highlight.
      ctx.shadowColor = isNext ? 'rgba(89, 232, 255, 0.95)' : 'rgba(70, 190, 230, 0.7)';
      ctx.shadowBlur = isNext ? 30 : 16;
      ctx.strokeStyle = isNext ? '#4fd8ff' : 'rgba(64, 172, 214, 0.75)';
      ctx.lineWidth = thickness * pulse;
      path();
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = isNext ? 'rgba(216, 251, 255, 0.95)' : 'rgba(170, 235, 250, 0.6)';
      ctx.lineWidth = Math.max(0.8, thickness * 0.34);
      path();
      ctx.stroke();
    }

    // Chevron markers around the ring, pointing inwards.
    if (!isPassed && (isNext || dist < 1600)) {
      const count = isNext ? 8 : 4;
      const chevSize = clamp(radiusPx * 0.1, 4, 22);
      ctx.strokeStyle = isNext ? 'rgba(226, 252, 255, 0.95)' : 'rgba(160, 230, 248, 0.6)';
      ctx.lineWidth = Math.max(1, chevSize * 0.22);
      for (let k = 0; k < count; k++) {
        const a = (k / count) * Math.PI * 2 + (isNext ? time * 0.35 : 0);
        const wp = ringPoint(ring, a);
        const p = view.project(wp.x, wp.y, wp.z);
        if (!p) continue;
        const dx = c.x - p.x;
        const dy = c.y - p.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const px = -uy;
        const py = ux;
        // Tip slightly towards the ring centre.
        const tip = { x: p.x + ux * chevSize * 0.9, y: p.y + uy * chevSize * 0.9 };
        const baseX = p.x - ux * chevSize * 0.2;
        const baseY = p.y - uy * chevSize * 0.2;
        ctx.beginPath();
        ctx.moveTo(baseX + px * chevSize * 0.75, baseY + py * chevSize * 0.75);
        ctx.lineTo(tip.x, tip.y);
        ctx.lineTo(baseX - px * chevSize * 0.75, baseY - py * chevSize * 0.75);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

// ---------------------------------------------------------------- runway 27

function runwayPoint(runway, along, cross, lift) {
  const fx = Math.sin(runway.yaw);
  const fz = Math.cos(runway.yaw);
  const rx = Math.cos(runway.yaw);
  const rz = -Math.sin(runway.yaw);
  return {
    x: runway.x + fx * along + rx * cross,
    y: runway.altitude + (lift ?? 0.25),
    z: runway.z + fz * along + rz * cross,
  };
}

function quad(ctx, view, a, b, c, d, fill) {
  const pa = view.project(a.x, a.y, a.z);
  const pb = view.project(b.x, b.y, b.z);
  const pc = view.project(c.x, c.y, c.z);
  const pd = view.project(d.x, d.y, d.z);
  if (!pa || !pb || !pc || !pd) return false;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(pa.x, pa.y);
  ctx.lineTo(pb.x, pb.y);
  ctx.lineTo(pc.x, pc.y);
  ctx.lineTo(pd.x, pd.y);
  ctx.closePath();
  ctx.fill();
  return true;
}

function runwayRect(ctx, view, runway, along0, along1, cross0, cross1, fill, lift) {
  quad(
    ctx, view,
    runwayPoint(runway, along0, cross0, lift),
    runwayPoint(runway, along0, cross1, lift),
    runwayPoint(runway, along1, cross1, lift),
    runwayPoint(runway, along1, cross0, lift),
    fill,
  );
}

/** Draw runway asphalt, shoulders, markings, "27" numbers, lights and PAPI. */
export function drawRunway(ctx, view, runway, frame) {
  if (!runway) return;
  const center = view.project(runway.x, runway.altitude + 0.3, runway.z);
  if (!center) return;
  const dist = Math.hypot(runway.x - view.cam.x, runway.z - view.cam.z);
  if (dist > 9000) return;

  const L = runway.length / 2;
  const W = runway.width / 2;

  // Sand apron / graded shoulder under the strip.
  runwayRect(ctx, view, runway, -L - 14, L + 14, -W - 9, W + 9, 'rgba(196, 150, 96, 0.85)', 0.12);
  // Asphalt with a subtle wear gradient from the near end to the far end.
  let asphalt = '#3b3d47';
  {
    const a0 = runwayPoint(runway, -L, 0, 0.2);
    const a1 = runwayPoint(runway, L, 0, 0.2);
    const p0 = view.project(a0.x, a0.y, a0.z);
    const p1 = view.project(a1.x, a1.y, a1.z);
    if (p0 && p1) {
      const g = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
      g.addColorStop(0, '#474a57');
      g.addColorStop(0.5, '#3a3c47');
      g.addColorStop(1, '#33353f');
      asphalt = g;
    }
  }
  runwayRect(ctx, view, runway, -L, L, -W, W, asphalt, 0.22);

  // Slightly darker tire wear strips either side of the centreline.
  runwayRect(ctx, view, runway, -L + 60, L - 40, -W * 0.42, -W * 0.18, 'rgba(24, 25, 32, 0.35)', 0.26);
  runwayRect(ctx, view, runway, -L + 60, L - 40, W * 0.18, W * 0.42, 'rgba(24, 25, 32, 0.35)', 0.26);

  // White edge lines.
  runwayRect(ctx, view, runway, -L + 4, L - 4, -W + 1.2, -W + 2.6, 'rgba(236, 240, 244, 0.9)', 0.3);
  runwayRect(ctx, view, runway, -L + 4, L - 4, W - 2.6, W - 1.2, 'rgba(236, 240, 244, 0.9)', 0.3);

  // Threshold stripes ("piano keys") at the approach end (along = -L).
  const stripeCount = 8;
  const stripeW = 2.3;
  const gap = (runway.width - stripeCount * stripeW) / (stripeCount + 1);
  for (let i = 0; i < stripeCount; i++) {
    const c0 = -W + gap + i * (stripeW + gap);
    runwayRect(ctx, view, runway, -L + 22, -L + 62, c0, c0 + stripeW, 'rgba(244, 246, 248, 0.95)', 0.34);
  }
  // Aiming point bars and touchdown zone markers.
  runwayRect(ctx, view, runway, -L + 300, -L + 345, -7, -4, '#eef2f5', 0.34);
  runwayRect(ctx, view, runway, -L + 300, -L + 345, 4, 7, '#eef2f5', 0.34);
  for (const off of [130, 190, 250]) {
    runwayRect(ctx, view, runway, -L + off, -L + off + 26, -9, -7, 'rgba(230,234,240,0.8)', 0.34);
    runwayRect(ctx, view, runway, -L + off, -L + off + 26, 7, 9, 'rgba(230,234,240,0.8)', 0.34);
  }
  // Centreline dashes.
  for (let a = -L + 90; a < L - 60; a += 60) {
    runwayRect(ctx, view, runway, a, a + 30, -0.75, 0.75, 'rgba(240, 243, 246, 0.92)', 0.34);
  }

  // Big "27" painted just past the threshold, perspective-mapped text.
  drawRunwayNumber(ctx, view, runway, -L + 135, '27');

  // Approach light bars leading to the threshold.
  for (let k = 1; k <= 6; k++) {
    const a = -L - k * 55;
    const alpha = 0.85 - k * 0.08;
    runwayRect(ctx, view, runway, a - 2, a + 2, -2.6, 2.6, `rgba(255, 246, 214, ${alpha})`, 0.4);
  }
  // Edge lights.
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let a = -L + 15; a <= L - 10; a += 55) {
    for (const side of [-1, 1]) {
      const wp = runwayPoint(runway, a, side * (W + 3.5), 0.8);
      const p = view.project(wp.x, wp.y, wp.z);
      if (!p) continue;
      const r = clamp(1.7 * p.s, 0.8, 5);
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 2.6);
      g.addColorStop(0, 'rgba(255, 250, 226, 0.95)');
      g.addColorStop(0.35, 'rgba(255, 214, 140, 0.55)');
      g.addColorStop(1, 'rgba(255, 190, 90, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // PAPI lights to the left of the aim point: two white, two red.
  const papiCols = ['#ff5a4a', '#ff5a4a', '#fff6e0', '#fff6e0'];
  for (let i = 0; i < 4; i++) {
    const wp = runwayPoint(runway, -L + 250, -(W + 12), 0.6);
    wp.x += Math.cos(runway.yaw) * 0 + i * 3.0 * Math.sin(runway.yaw + Math.PI / 2);
    wp.z += i * 3.0 * Math.cos(runway.yaw + Math.PI / 2);
    const p = view.project(wp.x, wp.y, wp.z);
    if (!p) continue;
    const r = clamp(2.0 * p.s, 1, 6);
    ctx.fillStyle = papiCols[i];
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // A gentle beacon glow at the far end so the runway is findable from far away.
  if (frame && frame.runwayBeacon) {
    const fw = runwayPoint(runway, L, 0, 3);
    const p = view.project(fw.x, fw.y, fw.z);
    if (p) {
      const r = clamp(14 * p.s, 3, 40);
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      g.addColorStop(0, 'rgba(140, 240, 255, 0.65)');
      g.addColorStop(1, 'rgba(80, 200, 255, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawRunwayNumber(ctx, view, runway, alongCenter, text) {
  const halfH = 56; // metres of runway length covered by the number block
  const halfW = 20; // lateral half-width of the glyph block
  // Texture space: 240 x 200 units. u = right (lateral), v = towards the threshold so the top
  // of the digits points away from the approaching pilot.
  const fx = Math.sin(runway.yaw);
  const fz = Math.cos(runway.yaw);
  const rx = Math.cos(runway.yaw);
  const rz = -Math.sin(runway.yaw);
  const y = runway.altitude + 0.36;
  const origin = { x: runway.x + fx * (alongCenter + halfH) - rx * halfW, y, z: runway.z + fz * (alongCenter + halfH) - rz * halfW };
  const p0 = view.project(origin.x, origin.y, origin.z);
  const pu = view.project(origin.x + rx * halfW * 2, origin.y, origin.z + rz * halfW * 2);
  const pv = view.project(origin.x - fx * halfH * 2, origin.y, origin.z - fz * halfH * 2);
  if (!p0 || !pu || !pv) return;
  const TW = 240;
  const TH = 200;
  ctx.save();
  ctx.transform((pu.x - p0.x) / TW, (pu.y - p0.y) / TW, (pv.x - p0.x) / TH, (pv.y - p0.y) / TH, p0.x, p0.y);
  ctx.font = 'bold 190px ui-monospace, "DejaVu Sans Mono", Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  // Slight shadow for paint depth, then the white glyphs.
  ctx.fillStyle = 'rgba(20, 22, 28, 0.45)';
  ctx.fillText(text, TW / 2 + 5, TH * 0.84 + 6);
  ctx.fillStyle = '#f6f8fa';
  ctx.fillText(text, TW / 2, TH * 0.84);
  ctx.restore();
}

// ---------------------------------------------------------------- particles & dust

export function createParticles() {
  return { list: [], dust: [], dustAcc: 0 };
}

export function spawnExplosion(ps, x, y, z) {
  const rand = Math.random;
  for (let i = 0; i < 90; i++) {
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    const sp = 8 + rand() * 72;
    ps.list.push({
      x, y, z,
      vx: Math.sin(phi) * Math.cos(theta) * sp,
      vy: Math.cos(phi) * sp * 0.85 + 6,
      vz: Math.sin(phi) * Math.sin(theta) * sp,
      life: 0.5 + rand() * 1.7,
      maxLife: 2.2,
      size: 1.2 + rand() * 4.5,
      kind: 'fire',
      drag: 1.4,
      gravity: 4,
    });
  }
  for (let i = 0; i < 34; i++) {
    const theta = rand() * Math.PI * 2;
    const sp = 4 + rand() * 26;
    ps.list.push({
      x: x + (rand() - 0.5) * 6, y: y + (rand() - 0.5) * 4, z: z + (rand() - 0.5) * 6,
      vx: Math.cos(theta) * sp,
      vy: 3 + rand() * 12,
      vz: Math.sin(theta) * sp,
      life: 1.4 + rand() * 2.2,
      maxLife: 3.6,
      size: 4 + rand() * 7,
      kind: 'smoke',
      drag: 0.9,
      gravity: -1.5,
    });
  }
  for (let i = 0; i < 26; i++) {
    const theta = rand() * Math.PI * 2;
    const sp = 14 + rand() * 46;
    ps.list.push({
      x, y, z,
      vx: Math.cos(theta) * sp,
      vy: 6 + rand() * 26,
      vz: Math.sin(theta) * sp,
      life: 1.2 + rand() * 1.6,
      maxLife: 2.8,
      size: 0.5 + rand() * 0.8,
      kind: 'debris',
      drag: 0.4,
      gravity: 22,
    });
  }
}

export function spawnSmokePuff(ps, x, y, z, vx, vy, vz) {
  ps.list.push({
    x, y, z, vx, vy, vz,
    life: 0.8 + Math.random() * 0.8,
    maxLife: 1.6,
    size: 1.6 + Math.random() * 2.2,
    kind: 'trail',
    drag: 1.2,
    gravity: 0,
  });
}

export function updateParticles(ps, dt, plane, basis, timeSec, emitting) {
  for (let i = ps.list.length - 1; i >= 0; i--) {
    const p = ps.list[i];
    p.life -= dt;
    if (p.life <= 0) {
      ps.list.splice(i, 1);
      continue;
    }
    const d = Math.exp(-p.drag * dt);
    p.vx *= d;
    p.vz *= d;
    p.vy = p.vy * d - p.gravity * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    if (p.kind === 'debris' && p.y < 0) p.y = 0;
  }

  // Fine dust hanging around the airframe while flying.
  for (let i = ps.dust.length - 1; i >= 0; i--) {
    const d = ps.dust[i];
    d.life -= dt;
    if (d.life <= 0) {
      ps.dust.splice(i, 1);
      continue;
    }
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.z += d.vz * dt;
  }
  if (emitting && basis) {
    ps.dustAcc += dt * (plane.boosting ? 46 : 26);
    while (ps.dustAcc >= 1) {
      ps.dustAcc -= 1;
      if (ps.dust.length > 90) ps.dust.shift();
      const side = Math.random() < 0.5 ? -1 : 1;
      const lx = side * (2.5 + Math.random() * 4.5);
      const ly = -0.2 + Math.random() * 0.8;
      const lz = -1 + Math.random() * 4 - (Math.random() < 0.3 ? 8 : 0);
      const wx = plane.x + basis.right.x * lx + basis.up.x * ly + basis.fwd.x * lz;
      const wy = plane.y + basis.right.y * lx + basis.up.y * ly + basis.fwd.y * lz;
      const wz = plane.z + basis.right.z * lx + basis.up.z * ly + basis.fwd.z * lz;
      const back = -plane.speed * (0.05 + Math.random() * 0.12);
      ps.dust.push({
        x: wx, y: wy, z: wz,
        vx: basis.fwd.x * back + (Math.random() - 0.5) * 9,
        vy: basis.fwd.y * back + (Math.random() - 0.5) * 5 + 1.4,
        vz: basis.fwd.z * back + (Math.random() - 0.5) * 9,
        life: 0.45 + Math.random() * 0.6,
        maxLife: 1.05,
        size: 0.35 + Math.random() * 0.9,
      });
    }
  }
  // Occasional damage smoke when the hull is hurt.
  if (emitting && plane.hull < 45 && Math.random() < dt * 14) {
    spawnSmokePuff(ps, plane.x, plane.y, plane.z, (Math.random() - 0.5) * 3, 2 + Math.random() * 3, (Math.random() - 0.5) * 3);
  }
  void timeSec;
}

export function drawParticles(ctx, view) {
  // placeholder replaced by drawParticleSystem below (kept for a stable export surface)
}

export function drawParticleSystem(ctx, view, ps, w, h, timeSec) {
  const list = ps.list;
  if (list.length === 0) return;
  const sorted = [];
  for (const p of list) {
    const pr = view.project(p.x, p.y, p.z);
    if (!pr) continue;
    if (pr.x < -200 || pr.x > w + 200 || pr.y < -200 || pr.y > h + 200) continue;
    sorted.push({ p, pr });
  }
  sorted.sort((a, b) => b.pr.z - a.pr.z);
  ctx.save();
  for (const { p, pr } of sorted) {
    const t = clamp(p.life / p.maxLife, 0, 1);
    const r = clamp(p.size * pr.s, 0.6, 160);
    if (p.kind === 'fire') {
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(pr.x, pr.y, 0, pr.x, pr.y, r * 2.2);
      const core = t > 0.6 ? '255, 246, 210' : t > 0.3 ? '255, 190, 90' : '255, 110, 50';
      g.addColorStop(0, `rgba(${core}, ${0.9 * t + 0.1})`);
      g.addColorStop(0.4, `rgba(255, 120, 50, ${0.55 * t})`);
      g.addColorStop(1, 'rgba(120, 30, 20, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, r * 2.2, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'smoke' || p.kind === 'trail') {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = p.kind === 'trail'
        ? `rgba(96, 92, 104, ${0.42 * t})`
        : `rgba(64, 56, 66, ${0.5 * t})`;
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, r, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = `rgba(34, 30, 38, ${0.9 * t + 0.1})`;
      ctx.fillRect(pr.x - r, pr.y - r, r * 2, r * 2);
    }
  }
  ctx.restore();
  void timeSec;
}

export function drawDust(ctx, view, ps, w, h) {
  const dust = ps.dust;
  if (dust.length === 0) return;
  ctx.save();
  const sorted = [];
  for (const d of dust) {
    const pr = view.project(d.x, d.y, d.z);
    if (!pr) continue;
    if (pr.x < -60 || pr.x > w + 60 || pr.y < -60 || pr.y > h + 60) continue;
    sorted.push({ d, pr });
  }
  sorted.sort((a, b) => b.pr.z - a.pr.z);
  for (const { d, pr } of sorted) {
    const t = clamp(d.life / d.maxLife, 0, 1);
    const r = clamp(d.size * pr.s, 1, 40);
    const g = ctx.createRadialGradient(pr.x, pr.y, 0, pr.x, pr.y, r * 2);
    g.addColorStop(0, `rgba(244, 205, 150, ${0.42 * t})`);
    g.addColorStop(0.5, `rgba(216, 165, 110, ${0.22 * t})`);
    g.addColorStop(1, 'rgba(200, 150, 100, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(pr.x, pr.y, r * 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------- the jet

const JET = (() => {
  const polys = [];
  const add = (pts, colour, spec = 0) => polys.push({ pts, colour, spec });

  // Fuselage: hexagonal cross-sections along the length, shaded per facet.
  const sections = [
    { z: -9.0, w: 0.36, h: 0.38 },
    { z: -5.2, w: 0.86, h: 0.8 },
    { z: -1.2, w: 1.18, h: 1.02 },
    { z: 2.6, w: 1.05, h: 0.94 },
    { z: 5.4, w: 0.62, h: 0.56 },
    { z: 7.3, w: 0.07, h: 0.07 },
  ];
  const ringPts = (s) => [
    [s.w, 0], [s.w * 0.55, s.h], [-s.w * 0.55, s.h], [-s.w, 0], [-s.w * 0.55, -s.h], [s.w * 0.55, -s.h],
  ];
  const edgeColours = ['#c6d1e0', '#e2e9f3', '#bcc7d8', '#75819a', '#485169', '#8390a8'];
  for (let i = 0; i < sections.length - 1; i++) {
    const a = ringPts(sections[i]);
    const b = ringPts(sections[i + 1]);
    const za = sections[i].z;
    const zb = sections[i + 1].z;
    for (let e = 0; e < 6; e++) {
      const e2 = (e + 1) % 6;
      add([
        [a[e][0], a[e][1], za],
        [a[e2][0], a[e2][1], za],
        [b[e2][0], b[e2][1], zb],
        [b[e][0], b[e][1], zb],
      ], edgeColours[e], e === 1 ? 1 : 0);
    }
  }

  // Dorsal spine and canopy.
  add([[-0.4, 1.0, -4.4], [0.4, 1.0, -4.4], [0.42, 1.07, 1.8], [-0.42, 1.07, 1.8]], '#e3eaf5', 1);
  add([[-0.3, 1.5, 4.15], [0.3, 1.5, 4.15], [0.44, 0.98, 2.0], [-0.44, 0.98, 2.0]], '#a9ecff', 1);
  add([[0.44, 0.98, 2.0], [0.3, 1.5, 4.15], [0.12, 0.86, 5.2], [0.34, 0.86, 2.2]], '#58b8dd', 1);
  add([[-0.44, 0.98, 2.0], [-0.34, 0.86, 2.2], [-0.12, 0.86, 5.2], [-0.3, 1.5, 4.15]], '#4a9dc4', 1);
  add([[-0.1, 1.52, 4.0], [0.16, 1.52, 4.0], [0.22, 1.03, 2.45], [-0.02, 1.03, 2.45]], '#eaffff', 1);

  // Wings, wingtip trim, leading-edge highlight, tailplanes.
  for (const sgn of [1, -1]) {
    const wingTop = [[0.85 * sgn, 0.18, 1.9], [5.7 * sgn, 0.02, -1.9], [5.7 * sgn, 0.02, -3.4], [0.85 * sgn, 0.12, -3.7]];
    const wingBot = wingTop.map(([x, y, z]) => [x, y - 0.22, z]);
    add(wingBot, '#6f7b93', 0);
    add(wingTop, '#dde6f2', 1);
    add([[4.7 * sgn, 0.06, -1.42], [5.7 * sgn, 0.02, -1.9], [5.7 * sgn, 0.02, -3.4], [4.7 * sgn, 0.06, -3.15]], '#f2b24a', 0);
    add([[0.85 * sgn, 0.2, 1.95], [5.7 * sgn, 0.05, -1.9], [5.7 * sgn, 0.03, -2.15], [0.85 * sgn, 0.16, 1.7]], '#f7fbff', 1);
    // under-wing pylon / missile rail
    add([[2.2 * sgn, -0.28, -0.4], [2.6 * sgn, -0.28, -0.4], [2.6 * sgn, -0.28, -2.6], [2.2 * sgn, -0.28, -2.6]], '#55607a', 0);
    const stabTop = [[0.3 * sgn, 0.34, -7.0], [2.35 * sgn, 0.24, -8.35], [2.35 * sgn, 0.24, -9.15], [0.3 * sgn, 0.28, -8.8]];
    const stabBot = stabTop.map(([x, y, z]) => [x, y - 0.16, z]);
    add(stabBot, '#6a768e', 0);
    add(stabTop, '#d7e0ee', 1);
    add([[2.0 * sgn, 0.26, -8.12], [2.35 * sgn, 0.24, -8.35], [2.35 * sgn, 0.24, -9.15], [2.0 * sgn, 0.26, -8.92]], '#f2b24a', 0);
  }

  // Twin canted tail fins.
  for (const sgn of [1, -1]) {
    const x0 = 0.55 * sgn;
    const x1 = 1.35 * sgn;
    add([[x0, 0.7, -4.6], [x0, 0.62, -8.6], [x1, 2.95, -8.35], [x1, 2.55, -6.9]], sgn > 0 ? '#c6d1e1' : '#b8c4d6', 1);
    add([[x0 - 0.04 * sgn, 0.72, -4.62], [x1 - 0.03 * sgn, 2.5, -6.92], [x1, 2.95, -8.35], [x0, 0.64, -8.62]], sgn > 0 ? '#f0f5fb' : '#dfe7f2', 1);
    add([[x1 - 0.22 * sgn, 2.45, -7.0], [x1 - 0.02 * sgn, 2.93, -8.32], [x1 - 0.02 * sgn, 2.93, -8.85], [x1 - 0.24 * sgn, 2.42, -7.55]], '#f2b24a', 0);
  }

  // Nozzle cap (dark, facing aft).
  const nozzle = ringPts(sections[0]).map(([x, y]) => [x * 0.92, y * 0.92, -9.05]);
  add(nozzle.slice().reverse(), '#171c2b', 0);

  return polys;
})();

function jetLocalToWorld(plane, basis, lx, ly, lz) {
  return {
    x: plane.x + basis.right.x * lx + basis.up.x * ly + basis.fwd.x * lz,
    y: plane.y + basis.right.y * lx + basis.up.y * ly + basis.fwd.y * lz,
    z: plane.z + basis.right.z * lx + basis.up.z * ly + basis.fwd.z * lz,
  };
}

/** World positions of the two wingtips, used for vortices and dust. */
export function wingtipPositions(plane, basis) {
  const L = jetLocalToWorld(plane, basis, -5.7, 0.05, -2.4);
  const R = jetLocalToWorld(plane, basis, 5.7, 0.05, -2.4);
  return { left: L, right: R };
}

export function drawAircraft(ctx, view, plane, frame) {
  const basis = makeBasis(plane.yaw, plane.pitch, plane.roll);
  const time = frame.timeSec || 0;
  const boosting = Boolean(plane.boosting);
  const throttle = plane.throttle ?? 0.6;

  // ---- wingtip vortices from the trail history
  const trails = frame.trails;
  if (trails) {
    const alphaBase = clamp((boosting ? 0.5 : 0.16) + Math.abs(plane.roll) * 0.35 + Math.max(0, plane.speed - 170) / 400, 0.05, 0.7);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const side of ['left', 'right']) {
      const arr = trails[side];
      if (!arr || arr.length < 2) continue;
      for (let i = 0; i < arr.length - 1; i++) {
        const a = view.project(arr[i].x, arr[i].y, arr[i].z);
        const b = view.project(arr[i + 1].x, arr[i + 1].y, arr[i + 1].z);
        if (!a || !b) continue;
        const fade = 1 - i / arr.length;
        ctx.strokeStyle = `rgba(226, 246, 255, ${alphaBase * fade * 0.55})`;
        ctx.lineWidth = clamp(0.55 * a.s, 0.7, 7) * (0.5 + fade);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // ---- assemble projected polygons
  const drawn = [];
  for (const poly of JET) {
    const pts = [];
    let depth = 0;
    let ok = true;
    for (const [lx, ly, lz] of poly.pts) {
      const w = jetLocalToWorld(plane, basis, lx, ly, lz);
      const p = view.project(w.x, w.y, w.z);
      if (!p) {
        ok = false;
        break;
      }
      pts.push(p);
      depth += p.z;
    }
    if (!ok) continue;
    drawn.push({ pts, depth: depth / pts.length, colour: poly.colour, spec: poly.spec });
  }

  // ---- exhaust flame quads (drawn with the polygons, sorted by depth)
  const flameLen = boosting ? 5.6 + 0.7 * Math.sin(time * 41) : (throttle > 0.55 ? (throttle - 0.55) * 2.4 : 0);
  if (flameLen > 0.05) {
    const flick = 0.9 + 0.1 * Math.sin(time * 57 + 1.3);
    const layers = boosting
      ? [[1.0, '#ff7a3c'], [0.68, '#ffd166'], [0.36, '#fff6d8']]
      : [[0.8, '#ffb45a'], [0.42, '#ffe6a8']];
    for (const [scale, colour] of layers) {
      const len = flameLen * scale * flick;
      const hw = 0.34 * scale * (boosting ? 1.25 : 0.8);
      const z0 = -9.0;
      const quads = [
        [[0, hw, z0], [0, 0, z0 - len], [0, -hw, z0]],
        [[hw, 0, z0], [0, 0, z0 - len], [-hw, 0, z0]],
      ];
      for (const q of quads) {
        const pts = [];
        let depth = 0;
        let ok = true;
        for (const [lx, ly, lz] of q) {
          const w = jetLocalToWorld(plane, basis, lx, ly, lz);
          const p = view.project(w.x, w.y, w.z);
          if (!p) {
            ok = false;
            break;
          }
          pts.push(p);
          depth += p.z;
        }
        if (!ok) continue;
        drawn.push({ pts, depth: depth / pts.length, colour, spec: 0, flame: true });
      }
    }
  }

  drawn.sort((a, b) => b.depth - a.depth);
  ctx.save();
  ctx.lineJoin = 'round';
  for (const poly of drawn) {
    ctx.fillStyle = poly.colour;
    ctx.beginPath();
    ctx.moveTo(poly.pts[0].x, poly.pts[0].y);
    for (let i = 1; i < poly.pts.length; i++) ctx.lineTo(poly.pts[i].x, poly.pts[i].y);
    ctx.closePath();
    ctx.fill();
    // Hairline same-colour stroke closes seams between adjacent facets.
    ctx.strokeStyle = poly.colour;
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  ctx.restore();

  // ---- nozzle glow
  const nozzleW = jetLocalToWorld(plane, basis, 0, 0, -9.4);
  const np = view.project(nozzleW.x, nozzleW.y, nozzleW.z);
  if (np) {
    const glowR = clamp(1.5 * np.s * (boosting ? 1.4 : 0.5 + throttle * 0.5), 1.5, 22);
    const glowAlpha = boosting ? 0.7 : 0.2 + throttle * 0.2;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(np.x, np.y, 0, np.x, np.y, glowR * 1.8);
    g.addColorStop(0, `rgba(255, 240, 200, ${glowAlpha})`);
    g.addColorStop(0.34, `rgba(255, 164, 76, ${glowAlpha * 0.6})`);
    g.addColorStop(1, 'rgba(255, 110, 40, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(np.x, np.y, glowR * 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ---- cockpit glint sparkle
  const canopyW = jetLocalToWorld(plane, basis, 0.16, 1.56, 3.5);
  const cp = view.project(canopyW.x, canopyW.y, canopyW.z);
  if (cp) {
    const r = clamp(0.2 * cp.s, 1, 6);
    const tw = 0.5 + 0.4 * Math.sin(time * 3.1 + 0.7);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(cp.x, cp.y, 0, cp.x, cp.y, r * 2.2);
    g.addColorStop(0, `rgba(255, 255, 255, ${0.8 * tw})`);
    g.addColorStop(0.4, `rgba(180, 240, 255, ${0.35 * tw})`);
    g.addColorStop(1, 'rgba(120, 200, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cp.x, cp.y, r * 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// ---------------------------------------------------------------- frame composite

/**
 * Draw the whole 3D world for one frame. Returns the view so the HUD can reuse the same
 * projection for the target marker.
 */
export function drawWorld(ctx, w, h, frame) {
  const cam = frame.camState;
  const view = createView(w, h, cam, frame.fovDeg ?? CAMERA.fovDeg);
  frame.view = view;

  drawSky(ctx, view, w, h);
  drawClouds(ctx, view, w, h, frame.timeSec || 0);
  drawFarMesas(ctx, view, w, h);
  drawTerrain(ctx, view, w, h, frame.timeSec || 0);
  if (frame.course && frame.course.runway) {
    frame.runwayBeacon = frame.mission && frame.mission.id === 3 && frame.gateIndex >= frame.course.gateCount;
    drawRunway(ctx, view, frame.course.runway, frame);
  }
  drawRings(ctx, view, frame);
  if (frame.particles) {
    drawDust(ctx, view, frame.particles, w, h);
    drawParticleSystem(ctx, view, frame.particles, w, h, frame.timeSec || 0);
  }
  if (frame.showPlane !== false) {
    drawAircraft(ctx, view, frame.plane, frame);
  }
  return view;
}

export { PALETTE, PHYSICS, lerp };
