// Ring course and runway geometry per mission, plus the gate-pass and landing checks.
// A course is built once when a mission starts: an ordered list of rings (position, facing,
// radius, state) and optionally a runway.

import { clamp, wrapAngle, PHYSICS, DAMAGE } from './config.js';
import {
  terrainHeight, canyonPoint, canyonHeading, WATER_LEVEL,
} from './terrain.js';

const DEG = Math.PI / 180;

function dirFromHeading(deg) {
  const rad = deg * DEG;
  return { x: Math.sin(rad), z: Math.cos(rad), rad };
}

export function buildCourse(mission) {
  const rings = [];
  const start = mission.start;
  const startYaw = start.yaw * DEG;

  if (mission.river) {
    // Canyon Sprint: gates stand low in the river gorge, facing along the channel.
    const count = mission.ringCount;
    const u0 = 250;
    const step = 236;
    for (let i = 0; i < count; i++) {
      const u = u0 + i * step;
      const p = canyonPoint(u);
      const yaw = (canyonHeading(u) - 4) * DEG;
      const radius = mission.ringRadius * mission.ringScale[i];
      const y = WATER_LEVEL + 24 + (i % 3) * 5;
      rings.push({ index: i, x: p.x, y, z: p.z, radius, yaw, passed: false, scaled: mission.ringScale[i] });
    }
  } else {
    let prevX = start.x;
    let prevZ = start.z;
    let yaw = startYaw;
    for (let i = 0; i < mission.ringCount; i++) {
      let x;
      let z;
      if (i === 0) {
        x = prevX + Math.sin(startYaw) * 420;
        z = prevZ + Math.cos(startYaw) * 420;
      } else {
        const d = dirFromHeading(mission.heading[i]);
        x = prevX + d.x * mission.spacing;
        z = prevZ + d.z * mission.spacing;
        yaw = Math.atan2(x - prevX, z - prevZ);
      }
      const ground = terrainHeight(x, z);
      const y = Math.max(mission.altitude[i], ground + 95);
      const radius = mission.ringRadius * mission.ringScale[i];
      rings.push({ index: i, x, y, z, radius, yaw, passed: false, scaled: mission.ringScale[i] });
      prevX = x;
      prevZ = z;
    }
  }

  const runway = mission.runway ? { ...mission.runway, yaw: mission.runway.headingDeg * DEG } : null;
  return { rings, runway, gateCount: rings.length };
}

/** Position of a point relative to a ring's plane: along the facing axis and radial offset. */
export function ringLocal(ring, x, y, z) {
  const fx = Math.sin(ring.yaw);
  const fz = Math.cos(ring.yaw);
  const dx = x - ring.x;
  const dz = z - ring.z;
  const along = dx * fx + dz * fz;
  const side = dx * fz - dz * fx;
  const dy = y - ring.y;
  return { along, side, dy, radial: Math.hypot(side, dy) };
}

/**
 * Classify a crossing of a ring plane. `prevAlong` < 0 and `curAlong` >= 0 means the aircraft
 * just flew through the plane of the ring; the radial offset decides clean / edge / miss.
 */
export function classifyRingCrossing(prevAlong, curAlong, radial, radius) {
  if (!(prevAlong < 0 && curAlong >= 0)) return null;
  if (radial <= radius * 0.5) return { hit: true, quality: 'perfect', damage: 0 };
  if (radial <= radius * 0.94) return { hit: true, quality: 'clean', damage: 0 };
  if (radial <= radius * DAMAGE.ringEdgeRadius) return { hit: true, quality: 'edge', damage: DAMAGE.ringEdge };
  return { hit: false, quality: 'miss', damage: 0 };
}

/** Local coordinates on the runway: along the landing direction and lateral offset. */
export function runwayLocal(runway, x, z) {
  const fx = Math.sin(runway.yaw);
  const fz = Math.cos(runway.yaw);
  const dx = x - runway.x;
  const dz = z - runway.z;
  return {
    along: dx * fx + dz * fz,
    cross: dx * fz - dz * fx,
  };
}

export function isOverRunway(runway, x, z) {
  const loc = runwayLocal(runway, x, z);
  return Math.abs(loc.along) <= runway.length / 2 && Math.abs(loc.cross) <= runway.width / 2;
}

/**
 * Judge a touchdown on runway 27: inside the rectangle, wings level, gentle sink and a
 * sensible landing speed. Returns { ok, reason } where reason names the first failure.
 */
export function evaluateTouchdown(plane, runway, loc) {
  const rollDeg = Math.abs(plane.roll) / DEG;
  const speedKt = plane.speed * PHYSICS.ktPerMs;
  const descent = Math.max(0, -plane.verticalSpeed);
  const headingErrDeg = Math.abs(wrapAngle(plane.yaw - runway.yaw)) / DEG;

  if (Math.abs(loc.cross) > runway.width / 2 || Math.abs(loc.along) > runway.length / 2) {
    return { ok: false, reason: 'TOUCHED DOWN BESIDE THE RUNWAY' };
  }
  if (descent > DAMAGE.hardTouchdown) return { ok: false, reason: 'HARD TOUCHDOWN' };
  if (speedKt > 150) return { ok: false, reason: 'TOO FAST - TOUCHDOWN AT ' + Math.round(speedKt) + ' KT' };
  if (rollDeg > 12) return { ok: false, reason: 'WING STRIKE - ' + Math.round(rollDeg) + ' DEG BANK' };
  if (headingErrDeg > 22) return { ok: false, reason: 'NOT LINED UP WITH RUNWAY 27' };
  return { ok: true, reason: 'TOUCHDOWN ON RUNWAY 27', descent, speedKt, rollDeg };
}

/** Ground impact test: river, terrain, or runway touchdown. */
export function checkGroundContact(plane, course) {
  const runway = course.runway;
  const ground = terrainHeight(plane.x, plane.z);
  if (runway) {
    const loc = runwayLocal(runway, plane.x, plane.z);
    const over = Math.abs(loc.along) <= runway.length / 2 && Math.abs(loc.cross) <= runway.width / 2;
    if (over) {
      if (plane.y <= runway.altitude + 1.5) {
        return { kind: 'touchdown', loc, runway };
      }
      // Beneath the runway deck but outside: not possible over the rectangle; keep going.
      return null;
    }
  }
  if (plane.y <= ground + 1.2) {
    const wet = ground < WATER_LEVEL;
    return { kind: 'terrain', wet, ground };
  }
  return null;
}

export function distanceToRing(plane, ring) {
  return Math.hypot(plane.x - ring.x, plane.y - ring.y, plane.z - ring.z);
}

export function clampAltitude(plane, ceiling) {
  return clamp(plane.y, 4, ceiling);
}
