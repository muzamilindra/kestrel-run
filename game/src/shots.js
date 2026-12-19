// Deterministic screenshot scenes for ?shot=<name>. Each scene builds a fixed, heroic game
// state (no physics), renders one frame through the same world + HUD pipeline the game uses,
// and returns. No randomness beyond a seeded generator, so every capture is identical.

import { CAMERA, MISSIONS, STATE } from './config.js';
import { createPlane } from './aircraft.js';
import { buildCourse } from './course.js';
import {
  canyonPoint, canyonHeading, canyonStrength, WATER_LEVEL,
} from './terrain.js';
import {
  createCamera, updateChaseCamera, drawWorld, createParticles, wingtipPositions, makeBasis,
} from './render.js';
import { drawHUD, drawTitle, drawClear } from './hud.js';

const DEG = Math.PI / 180;
const KT_TO_MS = 1 / 1.943844;
const FT_TO_M = 1 / 3.28084;

let rngState = 20261219;
function rnd() {
  rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
  return rngState / 4294967296;
}

function ringAt(index, x, y, z, yawDeg, radius, passed = false) {
  return { index, x, y, z, radius, yaw: yawDeg * DEG, passed, scaled: 1 };
}

function setPlane(mission, spec) {
  const plane = createPlane(mission);
  plane.yaw = spec.heading * DEG;
  plane.y = spec.altFt * FT_TO_M;
  plane.speed = spec.speedKt * KT_TO_MS;
  plane.throttle = spec.throttle;
  plane.fuel = spec.fuel;
  plane.hull = spec.hull;
  plane.roll = (spec.rollDeg || 0) * DEG;
  plane.pitch = spec.pitch || 0;
  plane.boosting = Boolean(spec.boosting);
  plane.verticalSpeed = spec.verticalSpeed || 0;
  plane.x = spec.x;
  plane.z = spec.z;
  return plane;
}

function buildScene(mission, plane, rings, runway, camOpts, dustCount) {
  const course = { rings, runway, gateCount: rings.length };
  const cam = createCamera();
  updateChaseCamera(cam, plane, 0, { snap: true, ...camOpts });
  const ps = createParticles();
  const basis = makeBasis(plane.yaw, plane.pitch, plane.roll);

  // Wingtip trail history for the vortices.
  const trails = { left: [], right: [] };
  for (let k = 0; k < 12; k++) {
    const back = k * 3.4;
    const lifted = { ...plane, x: plane.x - basis.fwd.x * back, y: plane.y - basis.fwd.y * back + k * k * 0.03, z: plane.z - basis.fwd.z * back };
    const tips = wingtipPositions(lifted, basis);
    trails.left.push(tips.left);
    trails.right.push(tips.right);
  }

  // Dust specks hanging around the airframe.
  for (let i = 0; i < (dustCount || 0); i++) {
    const lx = (rnd() - 0.5) * 26;
    const ly = (rnd() - 0.4) * 9;
    const lz = 8 - rnd() * 40;
    ps.dust.push({
      x: plane.x + basis.right.x * lx + basis.up.x * ly + basis.fwd.x * lz,
      y: plane.y + basis.right.y * lx + basis.up.y * ly + basis.fwd.y * lz,
      z: plane.z + basis.right.z * lx + basis.up.z * ly + basis.fwd.z * lz,
      vx: -basis.fwd.x * 6 + (rnd() - 0.5) * 3,
      vy: (rnd() - 0.5) * 2,
      vz: -basis.fwd.z * 6 + (rnd() - 0.5) * 3,
      life: 0.45 + rnd() * 0.55,
      maxLife: 1.0,
      size: 0.35 + rnd() * 0.85,
    });
  }
  return { course, cam, ps, trails, basis };
}

function makeFrame(mission, plane, scene, opts) {
  return {
    mission,
    plane,
    camState: scene.cam,
    course: scene.course,
    gateIndex: opts.gateIndex,
    time: opts.time,
    timeLimit: mission.timeLimit,
    score: opts.score,
    particles: scene.ps,
    trails: scene.trails,
    timeSec: opts.timeSec ?? 2.4,
    message: opts.message || '',
    toast: '',
    toastLife: 0,
    state: opts.state ?? STATE.PLAYING,
    crashReason: '',
    clearInfo: opts.clearInfo || null,
    selectedMission: opts.selectedMission ?? 1,
    showPlane: true,
    fovDeg: opts.fovDeg ?? CAMERA.fovDeg,
  };
}

function drawPlayingShot(ctx, w, h, frame, overlay) {
  drawWorld(ctx, w, h, frame);
  drawHUD(ctx, w, h, frame);
  if (overlay) overlay(ctx, w, h, frame);
}

// ---------------------------------------------------------------- 1-cover

function shotCover(ctx, w, h) {
  const mission = MISSIONS[0];
  const uShot = 1496;
  const heading = 72;
  const yaw = heading * DEG;
  const p3 = canyonPoint(uShot + 408);
  // Sit back along heading 072 from the next ring so the gate is centred over the gorge.
  const x = p3.x - Math.sin(yaw) * 360;
  const z = p3.z - Math.cos(yaw) * 360;
  const plane = setPlane(mission, {
    x, z, heading, altFt: 2140, speedKt: 218, throttle: 0.86, fuel: 78, hull: 100,
    rollDeg: -22, pitch: 0.035,
  });

  const rings = [];
  for (let i = 0; i < 3; i++) {
    const p = canyonPoint(uShot - 900 + i * 300);
    rings.push(ringAt(i, p.x, plane.y, p.z, heading, 44, true));
  }
  rings.push(ringAt(3, p3.x, plane.y - 15, p3.z, heading, 48, false));
  const ahead = [4, 5, 6, 7, 8, 9];
  let u = uShot + 408;
  for (let k = 0; k < ahead.length; k++) {
    u += 330;
    const p = canyonPoint(u);
    const radius = [40, 42, 38, 44, 40, 42][k];
    const alt = [612, 630, 588, 600, 570, 590][k];
    rings.push(ringAt(ahead[k], p.x, alt, p.z, canyonHeading(u), radius, false));
  }

  const scene = buildScene(mission, plane, rings, null, {
    back: 25.5, up: 7.8, rollFactor: 0.2, pitchFactor: 0.55, pitchBias: -0.13,
  }, 46);
  const frame = makeFrame(mission, plane, scene, {
    gateIndex: 3, time: mission.timeLimit - 72, score: 3400, timeSec: 2.2,
  });
  drawPlayingShot(ctx, w, h, frame);
}

// ---------------------------------------------------------------- 2-canyon

function findCanyonUForHeading(targetDeg) {
  let bestU = -285;
  let bestErr = 999;
  for (let u = -900; u <= 400; u += 1) {
    if (canyonStrength(u) < 0.9) continue;
    const err = Math.abs(canyonHeading(u) - targetDeg);
    if (err < bestErr) {
      bestErr = err;
      bestU = u;
    }
  }
  return bestU;
}

function shotCanyon(ctx, w, h) {
  const mission = MISSIONS[1];
  const heading = 118;
  const uShot = findCanyonUForHeading(heading);
  const cp = canyonPoint(uShot);
  const plane = setPlane(mission, {
    x: cp.x, z: cp.z, heading, altFt: 420, speedKt: 240, throttle: 1.0, fuel: 71, hull: 86,
    rollDeg: -6, pitch: 0.012, boosting: true,
  });

  const scales = mission.ringScale;
  const rings = [];
  const behind = canyonPoint(uShot - 236);
  rings.push(ringAt(0, behind.x, WATER_LEVEL + 28, behind.z, canyonHeading(uShot - 236) - 4, mission.ringRadius * scales[0], true));
  for (let k = 1; k < mission.ringCount; k++) {
    const u = uShot + 178 + (k - 1) * 236;
    const p = canyonPoint(u);
    const y = WATER_LEVEL + 24 + (k % 3) * 5;
    rings.push(ringAt(k, p.x, y, p.z, canyonHeading(u) - 4, mission.ringRadius * scales[k], false));
  }

  const scene = buildScene(mission, plane, rings, null, {
    back: 25, up: 6.2, rollFactor: 0.42, pitchFactor: 0.55, pitchBias: -0.03,
  }, 70);
  const frame = makeFrame(mission, plane, scene, {
    gateIndex: 1, time: mission.timeLimit - 41, score: 1850, timeSec: 3.1,
  });
  drawPlayingShot(ctx, w, h, frame);
}

// ---------------------------------------------------------------- 3-runway

function shotRunway(ctx, w, h) {
  const mission = MISSIONS[2];
  const course = buildCourse(mission);
  const runway = course.runway;
  for (const r of course.rings) r.passed = true;
  const fx = Math.sin(runway.yaw);
  const fz = Math.cos(runway.yaw);
  // 70 m before the threshold, wings level, 190 ft MSL, 128 kt.
  const along = -runway.length / 2 - 70;
  const plane = setPlane(mission, {
    x: runway.x + fx * along,
    z: runway.z + fz * along,
    heading: runway.headingDeg,
    altFt: 190, speedKt: 128, throttle: 0.42, fuel: 58, hull: 92,
    rollDeg: 0.5, pitch: -0.05,
  });

  const scene = buildScene(mission, plane, course.rings, runway, {
    back: 28, up: 8.6, side: 5, rollFactor: 0.42, pitchFactor: 0.55,
  }, 26);
  const frame = makeFrame(mission, plane, scene, {
    gateIndex: 5, time: mission.timeLimit - 94, score: 4980, timeSec: 2.0,
    message: 'RUNWAY 27 - CLEARED TO LAND',
  });
  drawPlayingShot(ctx, w, h, frame);
}

// ---------------------------------------------------------------- 4-clear

function shotClear(ctx, w, h) {
  const mission = MISSIONS[0];
  const uShot = 960;
  const heading = 62;
  const yaw = heading * DEG;
  const cp = canyonPoint(uShot);
  const plane = setPlane(mission, {
    x: cp.x, z: cp.z, heading, altFt: 2320, speedKt: 206, throttle: 1.0, fuel: 52, hull: 100,
    rollDeg: 28, pitch: 0.15, boosting: true,
  });

  // A big ring the jet has just climbed past, sitting below and ahead in the frame.
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const rings = [];
  for (let i = 0; i < 10; i++) {
    const ahead = 180 + (i - 3) * 46;
    const lateral = (i % 2 === 0 ? -1 : 1) * (44 + i * 10);
    rings.push(ringAt(i, plane.x - fx * 520 + fx * ahead + rx * lateral, plane.y - 70 + (i % 3) * 18, plane.z - fz * 520 + fz * ahead + rz * lateral, heading, 46, true));
  }
  const p = { x: plane.x + fx * 132 - rx * 34, y: plane.y - 58, z: plane.z + fz * 132 - rz * 34 };
  rings[3] = ringAt(3, p.x, p.y, p.z, heading - 8, 52, false);

  const scene = buildScene(mission, plane, rings, null, {
    back: 27, up: 7.2, rollFactor: 0.42, pitchFactor: 0.55, pitchBias: -0.06,
  }, 60);
  const clearInfo = {
    lines: [
      { label: 'RINGS CLEARED', value: '10 / 10' },
      { label: 'RING SCORE', value: '2,160' },
      { label: 'SPEED BONUS', value: '430' },
      { label: 'TIME BONUS', value: '1,100' },
    ],
    total: 3690,
    time: 68,
    hasNext: true,
  };
  const frame = makeFrame(mission, plane, scene, {
    gateIndex: 10, time: mission.timeLimit - 68, score: 3690, timeSec: 1.6,
    state: STATE.CLEAR, clearInfo,
  });
  drawWorld(ctx, w, h, frame);
  drawHUD(ctx, w, h, frame);
  drawClear(ctx, w, h, frame);
}

// ---------------------------------------------------------------- title

function shotTitle(ctx, w, h) {
  const mission = MISSIONS[0];
  const plane = createPlane(mission);
  plane.x = 240;
  plane.z = 420;
  plane.y = 610;
  plane.yaw = 64 * DEG;
  plane.roll = 0.16;
  plane.pitch = 0.03;
  plane.speed = 168;
  plane.throttle = 0.66;
  const course = buildCourse(mission);
  course.rings.forEach((r, i) => { r.passed = i < 2; });
  const scene = buildScene(mission, plane, course.rings, null, { back: 28, up: 6.8 }, 40);
  const frame = makeFrame(mission, plane, scene, { gateIndex: 2, time: 10, score: 900, timeSec: 2.3 });
  drawWorld(ctx, w, h, frame);
  drawTitle(ctx, w, h, { ...frame, selectedMission: 1 });
}

// ---------------------------------------------------------------- dispatch

export function runShot(name, ctx, w, h) {
  rngState = 20261219;
  switch (name) {
    case '1-cover':
      shotCover(ctx, w, h);
      return true;
    case '2-canyon':
      shotCanyon(ctx, w, h);
      return true;
    case '3-runway':
      shotRunway(ctx, w, h);
      return true;
    case '4-clear':
      shotClear(ctx, w, h);
      return true;
    case 'title':
      shotTitle(ctx, w, h);
      return true;
    default:
      return false;
  }
}
