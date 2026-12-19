// Heads-up display and all screen overlays: flight instruments in mint monospace, compass
// tape, throttle/fuel/hull bars, target marker, reticle, title, briefing, pause, clear and
// crashed screens. Everything is drawn in 2D over the rendered world.

import { PALETTE, PHYSICS, MISSIONS, STATE, clamp, wrapAngle } from './config.js';
import { headingOf, speedKt, altitudeFt } from './aircraft.js';
import { terrainHeight } from './terrain.js';
import { runwayLocal } from './course.js';

const FONT = '"DejaVu Sans Mono", ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';
const MINT = PALETTE.hud;
const MINT_DIM = PALETTE.hudDim;
const AMBER = PALETTE.hudWarn;
const RED = PALETTE.hudAlarm;

// ---------------------------------------------------------------- small helpers

function setAlpha(ctx, a) {
  ctx.globalAlpha = clamp(a, 0, 1);
}

function txt(ctx, text, x, y, size, colour, opts = {}) {
  ctx.save();
  ctx.font = `${opts.weight ?? 'bold'} ${size}px ${FONT}`;
  ctx.fillStyle = colour;
  ctx.textAlign = opts.align ?? 'left';
  ctx.textBaseline = opts.baseline ?? 'alphabetic';
  if (opts.alpha !== undefined) ctx.globalAlpha = opts.alpha;
  if (opts.glow) {
    ctx.shadowColor = opts.glow;
    ctx.shadowBlur = opts.blur ?? 12;
  }
  if (opts.spacing) {
    // Manual letter spacing (works in every browser).
    const chars = [...text];
    const widths = chars.map((c) => ctx.measureText(c).width);
    const total = widths.reduce((a, b) => a + b, 0) + opts.spacing * (chars.length - 1);
    let cx = x;
    if (ctx.textAlign === 'center') cx = x - total / 2;
    else if (ctx.textAlign === 'right') cx = x - total;
    ctx.textAlign = 'left';
    chars.forEach((c, i) => {
      ctx.fillText(c, cx, y);
      cx += widths[i] + opts.spacing;
    });
    ctx.restore();
    return total;
  }
  ctx.fillText(text, x, y);
  ctx.restore();
  return 0;
}

function measure(ctx, text, size, weight = 'bold') {
  ctx.save();
  ctx.font = `${weight} ${size}px ${FONT}`;
  const w = ctx.measureText(text).width;
  ctx.restore();
  return w;
}

function panel(ctx, x, y, w, h, opts = {}) {
  const cut = opts.cut ?? 12;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x + cut, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - cut);
  ctx.lineTo(x + w - cut, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + cut);
  ctx.closePath();
  ctx.fillStyle = opts.fill ?? 'rgba(5, 14, 18, 0.46)';
  ctx.fill();
  if (opts.stroke !== false) {
    ctx.strokeStyle = opts.stroke ?? 'rgba(157, 255, 210, 0.3)';
    ctx.lineWidth = opts.lineWidth ?? 1;
    ctx.stroke();
  }
  ctx.restore();
}

function pad(n, len) {
  let s = String(n);
  while (s.length < len) s = '0' + s;
  return s;
}

function formatTime(sec) {
  const s = Math.max(0, Math.ceil(sec));
  return `${pad(Math.floor(s / 60), 2)}:${pad(s % 60, 2)}`;
}

// ---------------------------------------------------------------- compass tape

function drawCompass(ctx, w, h, heading, y) {
  const cx = w / 2;
  const tapeW = 520;
  const half = 48; // degrees visible either side
  const pxPerDeg = tapeW / (half * 2);
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - tapeW / 2, y - 22, tapeW, 62);
  ctx.clip();

  // Baseline.
  ctx.strokeStyle = 'rgba(157, 255, 210, 0.4)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - tapeW / 2, y + 12);
  ctx.lineTo(cx + tapeW / 2, y + 12);
  ctx.stroke();

  const base = Math.floor((heading - half) / 5) * 5;
  for (let d = base; d <= heading + half + 5; d += 5) {
    const off = (d - heading) * pxPerDeg;
    const x = cx + off;
    const fade = 1 - Math.pow(Math.abs(off) / (tapeW / 2), 2.2);
    if (fade <= 0.02) continue;
    setAlpha(ctx, fade);
    const deg = ((d % 360) + 360) % 360;
    const major = deg % 15 === 0;
    const cardinal = deg % 90 === 0;
    ctx.strokeStyle = MINT;
    ctx.lineWidth = major ? 1.6 : 1;
    ctx.beginPath();
    ctx.moveTo(x, y + 12);
    ctx.lineTo(x, y + 12 - (cardinal ? 16 : major ? 11 : 6));
    ctx.stroke();
    if (major) {
      const label = cardinal ? ['N', 'E', 'S', 'W'][deg / 90] : pad(Math.round(deg), 3);
      txt(ctx, label, x, y - 8, cardinal ? 16 : 11, cardinal ? MINT : 'rgba(157,255,210,0.82)', {
        align: 'center',
        weight: cardinal ? 'bold' : 'normal',
        alpha: fade,
      });
    }
    setAlpha(ctx, 1);
  }
  ctx.restore();

  // Centre caret and numeric heading readout.
  ctx.save();
  ctx.fillStyle = '#ffe3a3';
  ctx.beginPath();
  ctx.moveTo(cx, y + 26);
  ctx.lineTo(cx - 8, y + 12);
  ctx.lineTo(cx + 8, y + 12);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = 'rgba(157, 255, 210, 0.85)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(cx - 38, y + 30, 76, 26);
  ctx.restore();
  txt(ctx, `${pad(Math.round(heading) % 360, 3)}°`, cx, y + 49, 18, MINT, { align: 'center', glow: 'rgba(157,255,210,0.5)', blur: 8 });
  txt(ctx, 'HDG', cx - 48, y + 48, 10, MINT_DIM, { align: 'right' });
}

// ---------------------------------------------------------------- bars and instruments

function drawBarRow(ctx, x, y, width, frac, colour, label, valueText, warn) {
  txt(ctx, label, x, y, 11, warn ? AMBER : MINT_DIM, { weight: 'normal' });
  txt(ctx, valueText, x + width, y, 12, warn ? AMBER : colour, { align: 'right' });
  const barY = y + 6;
  const barH = 9;
  // Frame with tick marks every 10%.
  ctx.save();
  ctx.fillStyle = 'rgba(10, 26, 30, 0.72)';
  ctx.fillRect(x, barY, width, barH);
  const f = clamp(frac, 0, 1);
  const grad = ctx.createLinearGradient(x, barY, x + width, barY);
  grad.addColorStop(0, colour);
  grad.addColorStop(1, warn ? AMBER : '#e6fff5');
  ctx.fillStyle = grad;
  ctx.globalAlpha = 0.9;
  ctx.fillRect(x, barY, width * f, barH);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(157, 255, 210, 0.42)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, barY + 0.5, width - 1, barH - 1);
  ctx.strokeStyle = 'rgba(5, 16, 20, 0.75)';
  for (let i = 1; i < 10; i++) {
    const tx = x + (width * i) / 10;
    ctx.beginPath();
    ctx.moveTo(tx, barY + 1);
    ctx.lineTo(tx, barY + barH - 1);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSpeedTape(ctx, x, y, speed) {
  const min = 60;
  const max = 260;
  const width = 240;
  const frac = clamp((speed - min) / (max - min), 0, 1);
  ctx.save();
  ctx.strokeStyle = 'rgba(157, 255, 210, 0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + width, y);
  ctx.stroke();
  for (let v = min; v <= max; v += 20) {
    const tx = x + ((v - min) / (max - min)) * width;
    const major = v % 40 === 0;
    ctx.beginPath();
    ctx.moveTo(tx, y);
    ctx.lineTo(tx, y + (major ? 8 : 4));
    ctx.stroke();
    if (major) txt(ctx, String(v), tx, y + 20, 9, 'rgba(157,255,210,0.6)', { align: 'center', weight: 'normal' });
  }
  const cx = x + frac * width;
  ctx.fillStyle = '#ffe3a3';
  ctx.beginPath();
  ctx.moveTo(cx, y - 2);
  ctx.lineTo(cx - 5, y - 11);
  ctx.lineTo(cx + 5, y - 11);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawAltTape(ctx, x, y, altFt, agl) {
  const max = 3500;
  const width = 240;
  const frac = clamp(altFt / max, 0, 1);
  ctx.save();
  ctx.strokeStyle = 'rgba(157, 255, 210, 0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + width, y);
  ctx.stroke();
  for (let v = 0; v <= max; v += 250) {
    const tx = x + (v / max) * width;
    const major = v % 500 === 0;
    ctx.beginPath();
    ctx.moveTo(tx, y);
    ctx.lineTo(tx, y + (major ? 8 : 4));
    ctx.stroke();
    if (major) txt(ctx, String(v / 1000), tx, y + 20, 9, 'rgba(157,255,210,0.6)', { align: 'center', weight: 'normal' });
  }
  const cx = x + frac * width;
  ctx.fillStyle = '#ffe3a3';
  ctx.beginPath();
  ctx.moveTo(cx, y - 2);
  ctx.lineTo(cx - 5, y - 11);
  ctx.lineTo(cx + 5, y - 11);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  void agl;
}

function drawReticle(ctx, w, h, colour) {
  const cx = w / 2;
  const cy = h / 2;
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.3;
  ctx.globalAlpha = 0.75;
  ctx.beginPath();
  ctx.arc(cx, cy, 13, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - 26, cy);
  ctx.lineTo(cx - 15, cy);
  ctx.moveTo(cx + 15, cy);
  ctx.lineTo(cx + 26, cy);
  ctx.moveTo(cx, cy - 26);
  ctx.lineTo(cx, cy - 15);
  ctx.moveTo(cx, cy + 15);
  ctx.lineTo(cx, cy + 26);
  ctx.stroke();
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.arc(cx, cy, 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------- target marker

function targetInfo(frame) {
  const { course, gateIndex, mission, plane } = frame;
  if (!course) return null;
  if (gateIndex < course.gateCount) {
    const ring = course.rings[gateIndex];
    return {
      x: ring.x, y: ring.y, z: ring.z,
      label: `GATE ${gateIndex + 1}`,
      colour: PALETTE.ring,
      radius: ring.radius,
    };
  }
  if (course.runway) {
    const rw = course.runway;
    const loc = runwayLocal(rw, plane.x, plane.z);
    const fx = Math.sin(rw.yaw);
    const fz = Math.cos(rw.yaw);
    const alongTarget = -rw.length / 2 + 120;
    return {
      x: rw.x + fx * alongTarget,
      y: rw.altitude + 6,
      z: rw.z + fz * alongTarget,
      label: 'RWY 27',
      colour: '#ffe3a3',
      radius: 30,
      runway: true,
      loc,
    };
  }
  return null;
}

function drawTargetMarker(ctx, w, h, view, frame) {
  const t = targetInfo(frame);
  if (!t) return;
  const plane = frame.plane;
  const dx = t.x - view.cam.x;
  const dy = t.y - view.cam.y;
  const dz = t.z - view.cam.z;
  const vx = dx * view.right.x + dy * view.right.y + dz * view.right.z;
  const vy = dx * view.up.x + dy * view.up.y + dz * view.up.z;
  const vz = dx * view.fwd.x + dy * view.fwd.y + dz * view.fwd.z;
  const dist = Math.hypot(t.x - plane.x, t.y - plane.y, t.z - plane.z);
  const cx = w / 2;
  const cy = h / 2;
  const p = view.project(t.x, t.y, t.z);

  if (p && p.x > 90 && p.x < w - 90 && p.y > 110 && p.y < h - 170) {
    // On-screen: bracket box + distance tag around the gate centre.
    const size = clamp(t.radius * p.s * 1.25, 22, 160);
    const col = t.colour;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 1.6;
    const b = size;
    const arm = Math.max(6, b * 0.28);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ctx.beginPath();
      ctx.moveTo(p.x + sx * b, p.y + sy * b - sy * arm);
      ctx.lineTo(p.x + sx * b, p.y + sy * b);
      ctx.lineTo(p.x + sx * b - sx * arm, p.y + sy * b);
      ctx.stroke();
    }
    ctx.restore();
    txt(ctx, `${t.label}  ${Math.round(dist)} m`, p.x, p.y - b - 10, 12, t.colour, { align: 'center', glow: 'rgba(0,0,0,0.8)', blur: 4 });
    return;
  }

  // Off-screen or behind: arrow on a ring around the reticle.
  let angle;
  if (vz > 0.5) {
    angle = Math.atan2(p ? p.y - cy : vy, p ? p.x - cx : vx);
  } else {
    // Behind the camera: point sideways (and slightly down) by which side it lies.
    angle = vx >= 0 ? 0.5 : Math.PI - 0.5;
  }
  const radius = Math.min(w, h) * 0.24;
  const ax = cx + Math.cos(angle) * radius;
  const ay = cy + Math.sin(angle) * radius + 20;
  ctx.save();
  ctx.translate(ax, ay);
  ctx.rotate(angle);
  ctx.fillStyle = t.colour;
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.moveTo(16, 0);
  ctx.lineTo(-8, -10);
  ctx.lineTo(-3, 0);
  ctx.lineTo(-8, 10);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  txt(ctx, `${t.label} ${Math.round(dist)} m`, ax, ay + 30, 11, t.colour, { align: 'center', glow: 'rgba(0,0,0,0.9)', blur: 4 });
}

// ---------------------------------------------------------------- main HUD

export function drawHUD(ctx, w, h, frame) {
  const plane = frame.plane;
  const view = frame.view;
  const s = clamp(Math.min(w / 1280, h / 720), 0.7, 1.6);
  const speed = speedKt(plane);
  const altFt = altitudeFt(plane);
  const heading = headingOf(plane);
  const timeLeft = Math.max(0, frame.timeLimit - frame.time);
  const agl = (plane.y - terrainHeight(plane.x, plane.z)) * PHYSICS.ftPerM;

  ctx.save();
  ctx.lineCap = 'butt';

  // Soft dark scrims top and bottom so the instruments stay legible over bright terrain.
  const topScrim = ctx.createLinearGradient(0, 0, 0, 150);
  topScrim.addColorStop(0, 'rgba(3, 8, 14, 0.5)');
  topScrim.addColorStop(1, 'rgba(3, 8, 14, 0)');
  ctx.fillStyle = topScrim;
  ctx.fillRect(0, 0, w, 150);
  const botScrim = ctx.createLinearGradient(0, h - 190, 0, h);
  botScrim.addColorStop(0, 'rgba(3, 8, 14, 0)');
  botScrim.addColorStop(0.65, 'rgba(3, 8, 14, 0.42)');
  botScrim.addColorStop(1, 'rgba(3, 8, 14, 0.62)');
  ctx.fillStyle = botScrim;
  ctx.fillRect(0, h - 190, w, 190);

  // ---- top-left mission block
  const mx = 28;
  const my = 24;
  panel(ctx, mx, my, 300, 132, { cut: 14 });
  txt(ctx, `MISSION ${frame.mission.id} · ${frame.mission.name}`, mx + 16, my + 24, 13, MINT, { spacing: 1 });
  txt(ctx, formatTime(timeLeft), mx + 16, my + 72, 40, timeLeft < 10 ? RED : '#eafff6', {
    glow: timeLeft < 10 ? 'rgba(255,107,94,0.6)' : 'rgba(157,255,210,0.35)', blur: 10,
  });
  txt(ctx, 'TIME LEFT', mx + 148, my + 52, 10, MINT_DIM, { weight: 'normal' });
  // gate counter with pips
  const gateText = `GATE ${Math.min(frame.gateIndex, frame.course.gateCount)}/${frame.course.gateCount}`;
  txt(ctx, gateText, mx + 148, my + 78, 16, MINT);
  const pips = frame.course.gateCount;
  for (let i = 0; i < pips; i++) {
    const px = mx + 148 + i * 12;
    ctx.fillStyle = i < frame.gateIndex ? MINT : 'rgba(157,255,210,0.22)';
    ctx.fillRect(px, my + 86, 8, 4);
  }
  txt(ctx, 'SCORE', mx + 16, my + 108, 10, MINT_DIM, { weight: 'normal' });
  txt(ctx, String(Math.round(frame.score)).replace(/\B(?=(\d{3})+(?!\d))/g, ','), mx + 16, my + 126, 18, '#ffe3a3');
  const gaugeLabel = frame.mission.id === 3 && frame.gateIndex >= frame.course.gateCount ? 'LANDING' : 'RINGS';
  txt(ctx, gaugeLabel, mx + 284, my + 108, 10, MINT_DIM, { align: 'right', weight: 'normal' });

  // ---- left instrument block: throttle / fuel / hull
  const ix = 28;
  const iy = 296;
  panel(ctx, ix, iy, 214, 170, { cut: 12 });
  const fuelWarn = plane.fuel < 18;
  const hullWarn = plane.hull < 45;
  drawBarRow(ctx, ix + 16, iy + 28, 182, plane.throttle, '#59e8ff', 'THROTTLE', `${Math.round(plane.throttle * 100)}%`, false);
  drawBarRow(ctx, ix + 16, iy + 68, 182, plane.fuel / 100, fuelWarn ? AMBER : '#8ef0b8', 'FUEL', `${Math.round(plane.fuel)}%`, fuelWarn);
  const hullColour = hullWarn ? RED : 'rgb(157, 255, 210)';
  drawBarRow(ctx, ix + 16, iy + 108, 182, plane.hull / 100, hullColour, 'HULL', `${Math.round(plane.hull)}%`, hullWarn);
  // Afterburner lamp.
  const lampOn = plane.boosting;
  ctx.save();
  ctx.fillStyle = lampOn ? '#ffb45a' : 'rgba(157,255,210,0.16)';
  ctx.beginPath();
  ctx.arc(ix + 26, iy + 142, 5, 0, Math.PI * 2);
  ctx.fill();
  if (lampOn) {
    ctx.shadowColor = 'rgba(255,180,90,0.9)';
    ctx.shadowBlur = 12;
    ctx.fill();
  }
  ctx.restore();
  txt(ctx, 'A/B', ix + 40, iy + 147, 12, lampOn ? '#ffd166' : MINT_DIM);
  const vsFpm = plane.verticalSpeed * 196.85;
  txt(ctx, `VS ${vsFpm >= 0 ? '+' : '-'}${pad(Math.abs(Math.round(vsFpm)), 4)} FPM`, ix + 198, iy + 147, 10, MINT_DIM, { align: 'right', weight: 'normal' });

  // ---- airspeed (bottom-left)
  const sx0 = 34;
  const sy0 = 640;
  txt(ctx, 'AIRSPEED', sx0, sy0 - 54, 11, MINT_DIM, { spacing: 2, weight: 'normal' });
  const spStr = String(Math.round(speed));
  txt(ctx, spStr, sx0, sy0 + 12, 52, '#eafff6', { glow: 'rgba(157,255,210,0.35)', blur: 10 });
  const spW = measure(ctx, spStr, 52);
  txt(ctx, 'KT', sx0 + spW + 8, sy0 - 8, 16, MINT);
  txt(ctx, `MACH ${(plane.speed / 340).toFixed(2)}`, sx0 + spW + 8, sy0 + 10, 9, MINT_DIM, { weight: 'normal' });
  drawSpeedTape(ctx, sx0, sy0 + 28, speed);

  // ---- altitude (bottom-right)
  const ax = w - 34;
  const ay = 640;
  txt(ctx, 'ALTITUDE', ax, ay - 54, 11, MINT_DIM, { align: 'right', spacing: 2, weight: 'normal' });
  const altStr = String(Math.round(altFt));
  txt(ctx, altStr, ax, ay + 12, 52, '#eafff6', { align: 'right', glow: 'rgba(157,255,210,0.35)', blur: 10 });
  const alW = measure(ctx, altStr, 52);
  txt(ctx, 'FT MSL', ax - alW - 8, ay - 8, 13, MINT, { align: 'right' });
  txt(ctx, `RADAR ${Math.max(0, Math.round(agl))} FT`, ax - alW - 8, ay + 10, 9, agl < 250 ? AMBER : MINT_DIM, { align: 'right', weight: 'normal' });
  drawAltTape(ctx, ax - 240, ay + 28, altFt, agl);

  // ---- compass tape (top centre)
  drawCompass(ctx, w, h, heading, 34);

  // ---- reticle & target
  drawReticle(ctx, w, h, MINT);
  if (view) drawTargetMarker(ctx, w, h, view, frame);

  // ---- centre message + warnings
  let message = frame.message || '';
  let messageColour = '#eafff6';
  if (frame.state === STATE.PLAYING) {
    if (agl < 160 && frame.mission.id !== 3 && plane.verticalSpeed < -4) {
      message = 'PULL UP';
      messageColour = RED;
    } else if (plane.speed < PHYSICS.sinkMinSpeed - 1) {
      message = 'LOW SPEED — ADD THROTTLE';
      messageColour = AMBER;
    } else if (plane.fuel < 12) {
      message = 'LOW FUEL';
      messageColour = AMBER;
    }
  }
  if (message) {
    const my2 = 152;
    const mw = measure(ctx, message, 24, 'bold');
    ctx.save();
    ctx.fillStyle = 'rgba(4, 12, 16, 0.42)';
    ctx.fillRect(w / 2 - mw / 2 - 22, my2 - 26, mw + 44, 38);
    ctx.strokeStyle = messageColour === RED ? 'rgba(255,107,94,0.6)' : 'rgba(255,227,163,0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(w / 2 - mw / 2 - 22, my2 - 26, mw + 44, 38);
    ctx.restore();
    txt(ctx, message, w / 2, my2, 24, messageColour, { align: 'center', spacing: 2, glow: 'rgba(0,0,0,0.8)', blur: 8 });
  }
  // Toast ("PERFECT", "EDGE!") near the bottom centre.
  if (frame.toast && frame.toastLife > 0) {
    const a = clamp(frame.toastLife / 0.6, 0, 1);
    txt(ctx, frame.toast, w / 2, h - 132, 22, frame.toastColour || '#ffe3a3', { align: 'center', spacing: 2, alpha: a, glow: 'rgba(0,0,0,0.9)', blur: 8 });
  }

  ctx.restore();
  void s;
}

// ---------------------------------------------------------------- overlays

export function drawTitle(ctx, w, h, frame) {
  const selected = frame.selectedMission ?? 1;
  // Soft darkening so type reads over the live sky.
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, 'rgba(4, 6, 18, 0.78)');
  g.addColorStop(0.45, 'rgba(4, 8, 20, 0.42)');
  g.addColorStop(1, 'rgba(4, 6, 16, 0.82)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  const cx = w / 2;
  txt(ctx, 'CINDER MESA FLIGHT TRIALS', cx, 112, 16, MINT, { align: 'center', spacing: 6, alpha: 0.85 });
  txt(ctx, 'KESTREL RUN', cx, 214, 104, PALETTE.title, {
    align: 'center', spacing: 10, glow: 'rgba(255,150,60,0.75)', blur: 34,
  });
  // Accent rule either side of the subtitle.
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 227, 163, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - 300, 246);
  ctx.lineTo(cx - 40, 246);
  ctx.moveTo(cx + 40, 246);
  ctx.lineTo(cx + 300, 246);
  ctx.stroke();
  ctx.restore();
  txt(ctx, 'A DESERT RINGWING FLIGHT GAME', cx, 252, 15, PALETTE.accent, { align: 'center', spacing: 4 });

  // Mission cards.
  const cardW = 300;
  const cardH = 92;
  const gap = 20;
  const totalW = MISSIONS.length * cardW + (MISSIONS.length - 1) * gap;
  const startX = cx - totalW / 2;
  const cardY = 300;
  for (const m of MISSIONS) {
    const x = startX + (m.id - 1) * (cardW + gap);
    const active = m.id === selected;
    panel(ctx, x, cardY, cardW, cardH, {
      cut: 12,
      fill: active ? 'rgba(20, 54, 58, 0.82)' : 'rgba(6, 14, 22, 0.6)',
      stroke: active ? PALETTE.accent : 'rgba(157,255,210,0.25)',
      lineWidth: active ? 2 : 1,
    });
    txt(ctx, `${m.id}`, x + 18, cardY + 34, 26, active ? '#ffe3a3' : MINT_DIM);
    txt(ctx, m.name, x + 48, cardY + 32, 18, active ? '#eafff6' : MINT, { spacing: 1 });
    txt(ctx, m.subtitle, x + 18, cardY + 54, 11, active ? MINT : MINT_DIM, { weight: 'normal' });
    const limit = m.id === 3 ? '5 RINGS + LANDING · 02:00' : m.id === 2 ? '8 LOW GATES · 01:15' : '10 RINGS · 01:30';
    txt(ctx, limit, x + 18, cardY + 76, 10, active ? PALETTE.accent : MINT_DIM, { weight: 'normal', spacing: 1 });
  }

  // Controls block.
  const cy = 436;
  panel(ctx, cx - 330, cy, 660, 128, { cut: 16, fill: 'rgba(5, 12, 20, 0.62)' });
  txt(ctx, 'CONTROLS', cx - 308, cy + 24, 11, MINT_DIM, { spacing: 3, weight: 'normal' });
  const left = [
    ['W / S', 'THROTTLE UP / DOWN'],
    ['A / D · MOUSE X', 'BANK LEFT / RIGHT'],
    ['↑ / ↓ · MOUSE Y', 'PITCH UP / DOWN'],
  ];
  const right = [
    ['SPACE', 'AFTERBURNER'],
    ['1 / 2 / 3', 'CHOOSE MISSION'],
    ['ENTER · R · ESC · M', 'START · RETRY · PAUSE · MUTE'],
  ];
  left.forEach(([k, v], i) => {
    txt(ctx, k, cx - 308, cy + 54 + i * 24, 12, PALETTE.title);
    txt(ctx, v, cx - 160, cy + 54 + i * 24, 11, MINT, { weight: 'normal' });
  });
  right.forEach(([k, v], i) => {
    txt(ctx, k, cx + 6, cy + 54 + i * 24, 12, PALETTE.title);
    txt(ctx, v, cx + 156, cy + 54 + i * 24, 11, MINT, { weight: 'normal' });
  });

  // Blinking start prompt.
  const pulse = 0.55 + 0.45 * Math.sin((frame.timeSec || 0) * 3.4);
  txt(ctx, 'PRESS ENTER TO FLY', cx, 628, 26, '#ffe3a3', { align: 'center', spacing: 5, alpha: pulse, glow: 'rgba(255,180,90,0.6)', blur: 16 });
  txt(ctx, 'Kestrel Run · Cinder Mesa · canvas 2D · no dependencies', cx, h - 34, 11, 'rgba(157,255,210,0.55)', { align: 'center', weight: 'normal' });
  void frame;
}

export function drawBriefing(ctx, w, h, frame) {
  const m = frame.mission;
  ctx.fillStyle = 'rgba(4, 8, 16, 0.66)';
  ctx.fillRect(0, 0, w, h);
  const cw = 760;
  const ch = 360;
  const x = (w - cw) / 2;
  const y = (h - ch) / 2 - 10;
  panel(ctx, x, y, cw, ch, { cut: 20, fill: 'rgba(6, 18, 24, 0.86)', stroke: 'rgba(157,255,210,0.5)' });
  txt(ctx, `MISSION ${m.id} BRIEFING`, x + 36, y + 46, 13, MINT_DIM, { spacing: 3, weight: 'normal' });
  txt(ctx, m.name, x + 36, y + 92, 42, '#ffe3a3', { spacing: 3, glow: 'rgba(255,170,80,0.55)', blur: 18 });
  txt(ctx, m.subtitle, x + 36, y + 122, 15, MINT, { weight: 'normal' });
  // Wrap the brief text to the panel width.
  const maxW = cw - 72;
  const words = m.brief.split(' ');
  let line = '';
  let ly = y + 164;
  ctx.save();
  ctx.font = `normal 15px ${FONT}`;
  for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (ctx.measureText(test).width > maxW && line) {
      txt(ctx, line, x + 36, ly, 15, '#d8fff1', { weight: 'normal' });
      line = word;
      ly += 24;
    } else {
      line = test;
    }
  }
  if (line) txt(ctx, line, x + 36, ly, 15, '#d8fff1', { weight: 'normal' });
  ctx.restore();

  const goals = m.id === 1
    ? ['PASS ALL 10 RINGS IN ORDER', 'BOOST FOR SPEED BONUS · 90 SECONDS']
    : m.id === 2
      ? ['THREAD 8 LOW RIVER GATES', 'STAY ABOVE THE WATER · 75 SECONDS']
      : ['PASS 5 RINGS THEN LAND ON RUNWAY 27', 'ROLL < 12° · SINK < 6 M/S · SPEED < 150 KT'];
  goals.forEach((gline, i) => {
    txt(ctx, `▸ ${gline}`, x + 36, y + 236 + i * 26, 14, i === 0 ? MINT : PALETTE.accent, { weight: 'normal' });
  });
  txt(ctx, 'ENTER TO LAUNCH   ·   ESC BACK TO TITLE', (w) / 2, y + ch - 30, 16, '#ffe3a3', { align: 'center', spacing: 2 });
}

export function drawPause(ctx, w, h) {
  ctx.fillStyle = 'rgba(4, 8, 16, 0.62)';
  ctx.fillRect(0, 0, w, h);
  txt(ctx, 'PAUSED', w / 2, h / 2 - 30, 64, '#ffe3a3', { align: 'center', spacing: 10, glow: 'rgba(255,170,80,0.5)', blur: 22 });
  txt(ctx, 'ESC  RESUME     ·     R  RESTART     ·     M  MUTE', w / 2, h / 2 + 34, 18, MINT, { align: 'center', spacing: 2 });
  txt(ctx, 'W/S THROTTLE · A/D OR MOUSE X BANK · ↑/↓ OR MOUSE Y PITCH · SPACE AFTERBURNER', w / 2, h / 2 + 70, 12, MINT_DIM, { align: 'center', weight: 'normal' });
}

export function drawClear(ctx, w, h, frame) {
  const info = frame.clearInfo || { lines: [], total: frame.score, time: frame.time };
  ctx.fillStyle = 'rgba(4, 10, 16, 0.42)';
  ctx.fillRect(0, 0, w, h);
  const cw = 660;
  const ch = 392;
  const x = (w - cw) / 2;
  const y = 54;
  panel(ctx, x, y, cw, ch, { cut: 20, fill: 'rgba(6, 20, 24, 0.84)', stroke: 'rgba(157,255,210,0.65)', lineWidth: 2 });
  txt(ctx, 'MISSION CLEAR', w / 2, y + 62, 50, '#9dffd2', { align: 'center', spacing: 6, glow: 'rgba(120,255,200,0.55)', blur: 24 });
  txt(ctx, `MISSION ${frame.mission.id} · ${frame.mission.name}`, w / 2, y + 90, 13, MINT_DIM, { align: 'center', spacing: 2, weight: 'normal' });

  let ly = y + 130;
  for (const item of info.lines) {
    txt(ctx, item.label, x + 56, ly, 15, '#d8fff1', { weight: 'normal' });
    txt(ctx, item.value, x + cw - 56, ly, 15, item.colour || '#eafff6', { align: 'right' });
    ctx.save();
    ctx.strokeStyle = 'rgba(157,255,210,0.2)';
    ctx.setLineDash([2, 5]);
    ctx.beginPath();
    ctx.moveTo(x + 56, ly + 6);
    ctx.lineTo(x + cw - 56, ly + 6);
    ctx.stroke();
    ctx.restore();
    ly += 28;
  }
  ctx.save();
  ctx.strokeStyle = 'rgba(157,255,210,0.55)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x + 56, ly - 2);
  ctx.lineTo(x + cw - 56, ly - 2);
  ctx.stroke();
  ctx.restore();
  txt(ctx, 'TOTAL SCORE', x + 56, ly + 28, 17, PALETTE.title, { spacing: 1 });
  txt(ctx, String(Math.round(info.total)), x + cw - 56, ly + 30, 32, '#ffe3a3', { align: 'right', glow: 'rgba(255,190,90,0.5)', blur: 14 });
  txt(ctx, `FLIGHT TIME ${formatTime(info.time)}`, x + 56, ly + 54, 12, MINT_DIM, { weight: 'normal' });

  const pulse = 0.65 + 0.35 * Math.sin((frame.timeSec || 0) * 3.6);
  if (info.hasNext) {
    txt(ctx, 'Press N for next mission', w / 2, y + ch - 42, 22, '#ffe3a3', { align: 'center', alpha: pulse, glow: 'rgba(255,180,90,0.5)', blur: 10 });
  } else {
    txt(ctx, 'Press R to fly it again', w / 2, y + ch - 42, 22, '#ffe3a3', { align: 'center', alpha: pulse, glow: 'rgba(255,180,90,0.5)', blur: 10 });
  }
  txt(ctx, 'R  RETRY     ·     ESC  TITLE', w / 2, y + ch - 14, 12, MINT_DIM, { align: 'center', weight: 'normal', spacing: 1 });
}

export function drawCrashed(ctx, w, h, frame) {
  ctx.fillStyle = 'rgba(22, 4, 6, 0.52)';
  ctx.fillRect(0, 0, w, h);
  const cw = 600;
  const ch = 240;
  const x = (w - cw) / 2;
  const y = h / 2 - ch / 2 - 20;
  panel(ctx, x, y, cw, ch, { cut: 22, fill: 'rgba(24, 8, 12, 0.86)', stroke: 'rgba(255,107,94,0.75)', lineWidth: 2 });
  txt(ctx, 'CRASHED', w / 2, y + 76, 58, '#ff6b5e', { align: 'center', spacing: 8, glow: 'rgba(255,80,60,0.6)', blur: 22 });
  txt(ctx, frame.crashReason || 'TERRAIN IMPACT', w / 2, y + 118, 18, '#ffd7c9', { align: 'center', spacing: 2 });
  txt(ctx, `MISSION ${frame.mission.id} · ${frame.mission.name}`, w / 2, y + 146, 12, 'rgba(255,200,190,0.7)', { align: 'center', weight: 'normal' });
  const pulse = 0.6 + 0.4 * Math.sin((frame.timeSec || 0) * 3.6);
  txt(ctx, 'Press R to retry', w / 2, y + 190, 24, '#ffe3a3', { align: 'center', alpha: pulse, glow: 'rgba(255,180,90,0.5)', blur: 10 });
  txt(ctx, 'ESC  BACK TO TITLE', w / 2, y + 220, 11, 'rgba(255,220,200,0.65)', { align: 'center', weight: 'normal', spacing: 2 });
}
