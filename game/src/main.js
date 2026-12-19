// Kestrel Run — game loop, state machine (title → briefing → playing → clear / crashed),
// mission flow, scoring, input wiring and the error banner. ES module, no dependencies.

import { CAMERA, MISSIONS, STATE, SCORE, clamp } from './config.js';
import { createInput } from './input.js';
import { createPlane, stepFlight, applyDamage, speedKt } from './aircraft.js';
import {
  buildCourse, ringLocal, classifyRingCrossing, checkGroundContact, evaluateTouchdown,
} from './course.js';
import {
  createCamera, updateChaseCamera, drawWorld, createParticles, spawnExplosion,
  updateParticles, wingtipPositions, makeBasis,
} from './render.js';
import {
  drawHUD, drawTitle, drawBriefing, drawPause, drawClear, drawCrashed,
} from './hud.js';
import { createAudio } from './audio.js';
import { runShot } from './shots.js';

const DEG = Math.PI / 180;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d', { alpha: false });
const input = createInput(canvas);
const audio = createAudio();
input.onFirstGesture(() => audio.start());

// ---- error banner (kept simple; a broken module or draw call shows up on screen)
const fatalEl = document.getElementById('fatal');
function showFatal(err) {
  if (!fatalEl) return;
  fatalEl.textContent = `Kestrel Run error: ${(err && err.stack) || err}`;
}
window.addEventListener('error', (event) => showFatal(event.error || event.message));
window.addEventListener('unhandledrejection', (event) => showFatal(event.reason));

// ---------------------------------------------------------------- canvas sizing

function fitCanvas() {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const cw = Math.max(320, Math.floor(canvas.clientWidth * ratio));
  const ch = Math.max(180, Math.floor(canvas.clientHeight * ratio));
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
}
fitCanvas();

// ---------------------------------------------------------------- game state

const game = {
  state: STATE.TITLE,
  mission: MISSIONS[0],
  selectedMission: 1,
  course: null,
  plane: null,
  cam: createCamera(),
  particles: createParticles(),
  trails: { left: [], right: [] },
  time: 0,
  timeLimit: 90,
  score: 0,
  gateIndex: 0,
  prevAlong: -1,
  message: '',
  messageLife: 0,
  toast: '',
  toastLife: 0,
  toastColour: '#ffe3a3',
  timeSec: 0,
  crashReason: '',
  clearInfo: null,
  speedSum: 0,
  speedSamples: 0,
  demo: null,
  muted: false,
};

function fmt(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function setMessage(text, life) {
  game.message = text;
  game.messageLife = life;
}

function setToast(text, colour, life = 0.9) {
  game.toast = text;
  game.toastColour = colour;
  game.toastLife = life;
}

function decay(dt) {
  if (game.messageLife > 0) {
    game.messageLife -= dt;
    if (game.messageLife <= 0) game.message = '';
  }
  if (game.toastLife > 0) {
    game.toastLife -= dt;
    if (game.toastLife <= 0) game.toast = '';
  }
}

function pushTrails(plane, trails) {
  const basis = makeBasis(plane.yaw, plane.pitch, plane.roll);
  const tips = wingtipPositions(plane, basis);
  trails.left.unshift(tips.left);
  trails.right.unshift(tips.right);
  if (trails.left.length > 12) {
    trails.left.pop();
    trails.right.pop();
  }
}

// ---------------------------------------------------------------- demo plane on the title screen

function startDemo() {
  const mission = MISSIONS[0];
  const plane = createPlane(mission);
  plane.x = 300;
  plane.z = 420;
  plane.y = 620;
  plane.yaw = 58 * DEG;
  plane.roll = 0.14;
  plane.pitch = 0.02;
  plane.speed = 170;
  plane.throttle = 0.66;
  const demo = {
    mission,
    plane,
    cam: createCamera(),
    particles: createParticles(),
    trails: { left: [], right: [] },
    course: buildCourse(mission),
    t: 0,
  };
  updateChaseCamera(demo.cam, plane, 0, { snap: true, back: 30, up: 7, rollFactor: 0.45 });
  game.demo = demo;
}

function updateDemo(dt) {
  const demo = game.demo;
  if (!demo) return;
  demo.t += dt;
  if (demo.t > 40) {
    startDemo();
    return;
  }
  const controls = {
    bank: 0.34 * Math.sin(demo.t * 0.24),
    pitch: 0.045 * Math.sin(demo.t * 0.37) + 0.015,
    throttle: 0,
    boost: false,
  };
  if (demo.plane.y < 430) controls.pitch = 0.5;
  stepFlight(demo.plane, controls, dt);
  // The demo never ends in a crash: clamp it above the mesa tops.
  if (demo.plane.y < 360) demo.plane.y = 360;
  updateChaseCamera(demo.cam, demo.plane, dt, { back: 30, up: 7, rollFactor: 0.45 });
  const basis = makeBasis(demo.plane.yaw, demo.plane.pitch, demo.plane.roll);
  updateParticles(demo.particles, dt, demo.plane, basis, game.timeSec, true);
  pushTrails(demo.plane, demo.trails);
  audio.setEngine(demo.plane.throttle, demo.plane.speed, false, false);
}

// ---------------------------------------------------------------- mission lifecycle

function startMission(id, nextState = STATE.PLAYING) {
  const mission = MISSIONS[id - 1];
  game.mission = mission;
  game.selectedMission = id;
  game.course = buildCourse(mission);
  game.plane = createPlane(mission);
  game.cam = createCamera();
  updateChaseCamera(game.cam, game.plane, 0, { snap: true });
  game.particles = createParticles();
  game.trails = { left: [], right: [] };
  game.time = 0;
  game.timeLimit = mission.timeLimit;
  game.score = 0;
  game.gateIndex = 0;
  game.prevAlong = ringLocal(game.course.rings[0], game.plane.x, game.plane.y, game.plane.z).along;
  game.message = '';
  game.messageLife = 0;
  game.toast = '';
  game.toastLife = 0;
  game.crashReason = '';
  game.clearInfo = null;
  game.speedSum = 0;
  game.speedSamples = 0;
  game.state = nextState;
  pushTrails(game.plane, game.trails);
}

function toTitle() {
  game.state = STATE.TITLE;
  game.plane = null;
  audio.setEngine(0, 0, false, false);
  startDemo();
}

function crash(reason, explode = true) {
  if (game.state === STATE.CRASHED) return;
  game.state = STATE.CRASHED;
  game.crashReason = reason;
  game.plane.alive = false;
  game.message = '';
  game.messageLife = 0;
  if (explode) spawnExplosion(game.particles, game.plane.x, game.plane.y, game.plane.z);
  audio.crash();
}

function finishClear(opts) {
  const mission = game.mission;
  const plane = game.plane;
  const timeLeft = Math.max(0, game.timeLimit - game.time);
  const avgKt = game.speedSamples > 0 ? game.speedSum / game.speedSamples : speedKt(plane);
  const lines = [];
  let total;

  if (mission.id === 3) {
    const landing = opts.landing || { speedKt: speedKt(plane), descent: 0 };
    const landingBonus = SCORE.landingBase
      + Math.round(Math.max(0, 150 - landing.speedKt) * SCORE.landingSpeedBonus)
      + Math.round(Math.max(0, 6 - landing.descent) * 60);
    const timeBonus = Math.round(timeLeft * SCORE.timeBonus);
    lines.push({ label: 'RINGS CLEARED', value: `${game.course.gateCount} / ${game.course.gateCount}` });
    lines.push({ label: 'RING SCORE', value: fmt(game.score) });
    lines.push({ label: 'LANDING ON RUNWAY 27', value: fmt(landingBonus), colour: '#9dffd2' });
    lines.push({ label: `TIME BONUS (${formatClock(timeLeft)})`, value: fmt(timeBonus), colour: '#ffe3a3' });
    total = game.score + landingBonus + timeBonus;
    game.clearInfo = { lines, total, time: game.time, hasNext: false };
  } else {
    const ringScore = game.score;
    const speedBonus = Math.round(Math.max(0, avgKt - 120) * 2.4);
    const timeBonus = Math.round(timeLeft * SCORE.timeBonus);
    lines.push({ label: 'RINGS CLEARED', value: `${game.course.gateCount} / ${game.course.gateCount}` });
    lines.push({ label: 'RING SCORE', value: fmt(ringScore) });
    lines.push({ label: `SPEED BONUS (${Math.round(avgKt)} KT AVG)`, value: fmt(speedBonus) });
    lines.push({ label: `TIME BONUS (${formatClock(timeLeft)})`, value: fmt(timeBonus), colour: '#ffe3a3' });
    total = ringScore + speedBonus + timeBonus;
    game.clearInfo = { lines, total, time: game.time, hasNext: mission.id < 3 };
  }
  game.score = total;
  game.state = STATE.CLEAR;
  game.message = '';
  game.messageLife = 0;
  audio.chime('perfect');
}

function formatClock(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m < 10 ? '0' : ''}${m}:${r < 10 ? '0' : ''}${r}`;
}

function handleRingResult(ring, result) {
  const plane = game.plane;
  if (!result.hit) {
    setToast('MISSED GATE', '#ffc857', 0.9);
    return;
  }
  if (result.quality === 'edge') {
    applyDamage(plane, result.damage);
    game.score += 60;
    setToast(`RING EDGE  -${result.damage} HULL`, '#ff8a6a', 1.2);
    audio.chime('edge');
  } else {
    const perfect = result.quality === 'perfect';
    game.score += perfect ? SCORE.ringPerfect : SCORE.ring;
    setToast(perfect ? 'PERFECT' : 'CLEAN', perfect ? '#ffe3a3' : '#9dffd2', 0.9);
    audio.chime(perfect ? 'perfect' : 'clean');
  }
  ring.passed = true;
  game.gateIndex += 1;
  if (game.gateIndex < game.course.gateCount) {
    game.prevAlong = ringLocal(game.course.rings[game.gateIndex], plane.x, plane.y, plane.z).along;
  }
  if (game.mission.id === 3 && game.gateIndex >= game.course.gateCount) {
    setMessage('RUNWAY 27 - CLEARED TO LAND', 12);
  } else if (game.gateIndex < game.course.gateCount) {
    setMessage(`GATE ${game.gateIndex} CLEAR`, 1.1);
  }
}

function deadzone(v, dz) {
  if (Math.abs(v) < dz) return 0;
  const sign = v < 0 ? -1 : 1;
  return (sign * (Math.abs(v) - dz)) / (1 - dz);
}

function readControls() {
  const k = input.keys;
  let bank = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
  let pitch = (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0);
  const throttle = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0);
  const boost = k.has('Space');
  if (k.has('ArrowRight')) bank += 1;
  if (k.has('ArrowLeft')) bank -= 1;
  const m = input.mouse;
  if (m.inside && m.moved) {
    bank += deadzone(m.nx, 0.07) * 1.35;
    pitch += -deadzone(m.ny, 0.09) * 1.3;
  }
  return {
    bank: clamp(bank, -1, 1),
    pitch: clamp(pitch, -1, 1),
    throttle,
    boost,
  };
}

function updatePlaying(dt) {
  const plane = game.plane;
  const controls = readControls();
  const wasBoosting = plane.boosting;
  if (controls.boost && !wasBoosting && plane.fuel > 1 && plane.alive) audio.boostWhoosh();
  stepFlight(plane, controls, dt);

  game.time += dt;
  game.speedSum += speedKt(plane);
  game.speedSamples += 1;
  pushTrails(plane, game.trails);
  const basis = makeBasis(plane.yaw, plane.pitch, plane.roll);
  updateParticles(game.particles, dt, plane, basis, game.timeSec, true);

  // Gate crossing: compare the along-plane offset with last frame's.
  if (game.gateIndex < game.course.gateCount) {
    const ring = game.course.rings[game.gateIndex];
    const loc = ringLocal(ring, plane.x, plane.y, plane.z);
    const result = classifyRingCrossing(game.prevAlong, loc.along, loc.radial, ring.radius);
    game.prevAlong = loc.along;
    if (result) {
      handleRingResult(ring, result);
      if (game.state !== STATE.PLAYING) return;
    }
  }

  // Terrain, river, runway touchdown.
  const contact = checkGroundContact(plane, game.course);
  if (contact) {
    if (contact.kind === 'terrain') {
      crash(contact.wet ? 'HIT THE RIVER — PULL UP NEXT TIME' : 'TERRAIN IMPACT — MIND THE MESAS');
      return;
    }
    if (game.mission.id === 3 && game.gateIndex < game.course.gateCount) {
      crash('TOUCHED DOWN BEFORE ALL RINGS');
      return;
    }
    const verdict = evaluateTouchdown(plane, contact.runway, contact.loc);
    if (verdict.ok) {
      plane.y = contact.runway.altitude + 1.6;
      finishClear({ landing: verdict });
      return;
    }
    crash(verdict.reason);
    return;
  }

  if (plane.hull <= 0) {
    crash('AIRFRAME DESTROYED — RING EDGES HURT');
    return;
  }

  if (game.time >= game.timeLimit) {
    crash(game.mission.id === 3 && game.gateIndex >= game.course.gateCount
      ? 'OUT OF TIME — NO LANDING'
      : 'OUT OF TIME', false);
    return;
  }

  if (game.mission.id !== 3 && game.gateIndex >= game.course.gateCount) {
    finishClear({});
  }
}

// ---------------------------------------------------------------- update dispatch

function update(dt) {
  game.timeSec += dt;
  const clicks = input.takeClicks();
  const enter = input.take('Enter') || input.take('NumpadEnter');
  const esc = input.take('Escape');
  const keyR = input.take('KeyR');
  const keyN = input.take('KeyN');
  if (input.take('KeyM')) {
    game.muted = audio.toggleMute();
  }

  switch (game.state) {
    case STATE.TITLE: {
      if (input.take('Digit1') || input.take('Numpad1')) game.selectedMission = 1;
      if (input.take('Digit2') || input.take('Numpad2')) game.selectedMission = 2;
      if (input.take('Digit3') || input.take('Numpad3')) game.selectedMission = 3;
      if (enter || clicks > 0) {
        audio.start();
        startMission(game.selectedMission, STATE.BRIEFING);
        break;
      }
      updateDemo(dt);
      break;
    }
    case STATE.BRIEFING: {
      if (input.take('Digit1')) { startMission(1, STATE.BRIEFING); break; }
      if (input.take('Digit2')) { startMission(2, STATE.BRIEFING); break; }
      if (input.take('Digit3')) { startMission(3, STATE.BRIEFING); break; }
      if (enter || clicks > 0) {
        game.state = STATE.PLAYING;
        break;
      }
      if (esc) toTitle();
      decay(dt);
      break;
    }
    case STATE.PLAYING: {
      if (esc) {
        game.state = STATE.PAUSED;
        audio.setEngine(0, 0, false, false);
        break;
      }
      if (keyR) {
        startMission(game.mission.id, STATE.PLAYING);
        break;
      }
      updatePlaying(dt);
      decay(dt);
      break;
    }
    case STATE.PAUSED: {
      if (esc) {
        game.state = STATE.PLAYING;
        break;
      }
      if (keyR) startMission(game.mission.id, STATE.PLAYING);
      break;
    }
    case STATE.CLEAR: {
      updateParticles(game.particles, dt, game.plane, null, game.timeSec, false);
      if (keyN && game.clearInfo && game.clearInfo.hasNext) {
        const nextId = (game.mission.id % MISSIONS.length) + 1;
        startMission(nextId, STATE.BRIEFING);
        break;
      }
      if (keyR || enter) startMission(game.mission.id, STATE.PLAYING);
      else if (esc) toTitle();
      break;
    }
    case STATE.CRASHED: {
      updateParticles(game.particles, dt, game.plane, null, game.timeSec, false);
      if (keyR || enter) startMission(game.mission.id, STATE.PLAYING);
      else if (esc) toTitle();
      break;
    }
    default:
      break;
  }

  // Engine audio follows the aircraft every frame (no-op until audio is unlocked).
  if (game.plane && (game.state === STATE.PLAYING || game.state === STATE.PAUSED)) {
    audio.setEngine(game.plane.throttle, game.plane.speed, game.state === STATE.PLAYING && game.plane.alive, game.plane.boosting);
  }
  input.endFrame();
}

// ---------------------------------------------------------------- render dispatch

function buildFrame() {
  const plane = game.plane;
  return {
    mission: game.mission,
    plane,
    camState: game.cam,
    course: game.course,
    gateIndex: game.gateIndex,
    time: game.time,
    timeLimit: game.timeLimit,
    score: game.score,
    particles: game.particles,
    trails: game.trails,
    timeSec: game.timeSec,
    message: game.message,
    toast: game.toast,
    toastLife: game.toastLife,
    toastColour: game.toastColour,
    state: game.state,
    crashReason: game.crashReason,
    clearInfo: game.clearInfo,
    selectedMission: game.selectedMission,
    showPlane: game.state !== STATE.CRASHED,
    fovDeg: CAMERA.fovDeg + (plane.boosting ? 6 : 0),
  };
}

function renderTitle(w, h) {
  const demo = game.demo;
  const rings = demo.course.rings.map((r, i) => ({ ...r, passed: i < 2 }));
  const frame = {
    mission: demo.mission,
    plane: demo.plane,
    camState: demo.cam,
    course: { rings, runway: null, gateCount: demo.course.gateCount },
    gateIndex: 2,
    time: 0,
    timeLimit: demo.mission.timeLimit,
    score: 0,
    particles: demo.particles,
    trails: demo.trails,
    timeSec: game.timeSec,
    message: '',
    toast: '',
    toastLife: 0,
    state: STATE.TITLE,
    selectedMission: game.selectedMission,
    showPlane: true,
    fovDeg: CAMERA.fovDeg,
  };
  drawWorld(ctx, w, h, frame);
  drawTitle(ctx, w, h, frame);
}

function render() {
  const w = canvas.width;
  const h = canvas.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (game.state === STATE.TITLE || !game.plane) {
    renderTitle(w, h);
    return;
  }
  const frame = buildFrame();
  drawWorld(ctx, w, h, frame);
  drawHUD(ctx, w, h, frame);
  if (game.state === STATE.BRIEFING) drawBriefing(ctx, w, h, frame);
  else if (game.state === STATE.PAUSED) drawPause(ctx, w, h);
  else if (game.state === STATE.CLEAR) drawClear(ctx, w, h, frame);
  else if (game.state === STATE.CRASHED) drawCrashed(ctx, w, h, frame);
}

// ---------------------------------------------------------------- boot

const params = new URLSearchParams(window.location.search);
const shotName = params.get('shot');

if (shotName) {
  // Fixed screenshot scene: one frame, no physics, then flag readiness.
  fitCanvas();
  let handled = false;
  try {
    handled = runShot(shotName, ctx, canvas.width, canvas.height);
  } catch (err) {
    showFatal(err);
  }
  window.__shotReady = true;
  void handled;
} else {
  startDemo();
  window.addEventListener('resize', () => {
    fitCanvas();
  });
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    try {
      update(dt);
      render();
    } catch (err) {
      showFatal(err);
      throw err;
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  canvas.focus({ preventScroll: true });
}
