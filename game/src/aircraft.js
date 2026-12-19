// Flight model: the aircraft state and one arcade-coherent physics step.
// World axes: x east, y up, z north. Yaw 0 points north, positive yaw turns east, so
// heading in degrees equals the yaw angle clockwise from north.

import { PHYSICS, DAMAGE, WORLD, clamp, wrapAngle } from './config.js';

const DEG = Math.PI / 180;

export function createPlane(mission) {
  const s = mission.start;
  return {
    x: s.x,
    y: s.y,
    z: s.z,
    yaw: s.yaw * DEG,
    pitch: s.pitch,
    roll: s.roll,
    speed: s.speed,
    throttle: s.throttle,
    fuel: 100,
    hull: DAMAGE.hullMax,
    boosting: false,
    boostingTime: 0,
    verticalSpeed: 0,
    bankDeg: 0,
    alive: true,
    landed: false,
    distance: 0,
    time: 0,
    crashes: 0,
    prevX: s.x,
    prevY: s.y,
    prevZ: s.z,
  };
}

/**
 * Advance the aircraft by dt seconds. controls: { bank, pitch, throttle, boost } each -1..1
 * (boost boolean). Returns nothing; mutates the plane.
 */
export function stepFlight(plane, controls, dt) {
  const P = PHYSICS;
  plane.prevX = plane.x;
  plane.prevY = plane.y;
  plane.prevZ = plane.z;

  // Throttle lever follows W/S at a fixed rate.
  if (controls.throttle !== 0) {
    plane.throttle = clamp(plane.throttle + controls.throttle * P.throttleRate * dt, 0, 1);
  }

  // Afterburner burns reserve fuel and adds thrust.
  const wantBoost = Boolean(controls.boost) && plane.fuel > 0.4;
  plane.boosting = wantBoost;
  plane.boostingTime = wantBoost ? plane.boostingTime + dt : 0;

  // Bank: roll towards the commanded bank angle, self-level when hands off.
  const bankInput = clamp(controls.bank, -1, 1);
  const targetRoll = bankInput * P.bankMax;
  const rollErr = targetRoll - plane.roll;
  const rollRate = Math.abs(bankInput) > 0.06 ? P.bankRate : P.bankReturn;
  plane.roll = clamp(plane.roll + clamp(rollErr * 6, -rollRate, rollRate) * dt, -P.bankMax, P.bankMax);
  plane.bankDeg = plane.roll / DEG;

  // Pitch: rate controlled, drifts gently back to level with no input.
  const pitchInput = clamp(controls.pitch, -1, 1);
  if (Math.abs(pitchInput) > 0.04) {
    plane.pitch += pitchInput * P.pitchRate * dt;
  } else {
    plane.pitch -= plane.pitch * 0.85 * dt;
  }
  plane.pitch = clamp(plane.pitch, -P.pitchMax, P.pitchMax);

  // Thrust, drag and the component of weight along the flight path.
  const thrust = -6.0 + 19.5 * plane.throttle + (plane.boosting ? 30.0 : 0);
  const drag = 0.00025 * plane.speed * plane.speed;
  const gravityAlong = WORLD.gravity * Math.sin(plane.pitch) * 0.55;
  let accel = thrust - drag - gravityAlong;
  if (plane.fuel <= 0) accel -= 4.5; // flamed out: coast and sink
  plane.speed = clamp(plane.speed + accel * dt, P.speedMin, P.speedMax);

  // Turn rate from bank angle: omega = g * tan(bank) / v.
  const yawRate = ((WORLD.gravity * Math.tan(plane.roll)) / Math.max(plane.speed, 40)) * P.turnGain;
  plane.yaw += yawRate * dt;
  if (plane.yaw > Math.PI * 4) plane.yaw -= Math.PI * 4;
  if (plane.yaw < -Math.PI * 4) plane.yaw += Math.PI * 4;

  // Fuel burn: idle + throttle + afterburner.
  const burn = 0.3 + 1.0 * plane.throttle + (plane.boosting ? 3.2 : 0);
  plane.fuel = clamp(plane.fuel - burn * dt, 0, 100);

  // Low speed means the wing stops carrying: extra sink.
  const stall = Math.max(0, P.sinkMinSpeed - plane.speed);
  const vy = plane.speed * Math.sin(plane.pitch) - stall * P.sinkGain;

  const cosP = Math.cos(plane.pitch);
  const vx = plane.speed * cosP * Math.sin(plane.yaw);
  const vz = plane.speed * cosP * Math.cos(plane.yaw);
  plane.x += vx * dt;
  plane.z += vz * dt;
  plane.y = clamp(plane.y + vy * dt, WORLD.floor, WORLD.ceiling - 4);
  plane.verticalSpeed = vy;
  plane.distance += Math.hypot(vx, vz) * dt;
  plane.time += dt;
  return plane;
}

export function applyDamage(plane, amount) {
  if (amount <= 0) return plane.hull;
  plane.hull = Math.max(0, plane.hull - amount);
  return plane.hull;
}

export function isDestroyed(plane) {
  return plane.hull <= 0;
}

/** Realign the plane state after a restart, keeping the object identity. */
export function resetPlane(plane, mission) {
  const fresh = createPlane(mission);
  Object.assign(plane, fresh);
  return plane;
}

/** Speed in knots, altitude in feet MSL. */
export function speedKt(plane) {
  return plane.speed * PHYSICS.ktPerMs;
}

export function altitudeFt(plane) {
  return plane.y * PHYSICS.ftPerM;
}

export function headingOf(plane) {
  let deg = (plane.yaw / DEG) % 360;
  if (deg < 0) deg += 360;
  return deg;
}

export { wrapAngle };
