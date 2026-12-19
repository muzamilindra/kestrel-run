// Kestrel Run — tuning constants, mission table and visual palette.
// Everything here is plain data so the rest of the modules stay readable.

export const WORLD = {
  name: 'Cinder Mesa',
  ceiling: 3200,
  floor: -200,
  far: 30000,
  gravity: 9.81,
};

export const CAMERA = {
  fovDeg: 62,
  near: 0.8,
  lookAhead: 70,
  lift: 3.4,
};

export const PHYSICS = {
  speedMin: 60,
  speedMax: 260,
  ktPerMs: 1.943844,
  ftPerM: 3.28084,
  throttleRate: 0.55,
  defaultThrottle: 0.62,
  idleThrust: -9.5,
  fullThrust: 14.0,
  boostThrust: 34.0,
  boostFuel: 3.4,
  idleFuel: 0.32,
  fullFuel: 1.05,
  bankRate: 1.9,
  bankMax: 1.15,
  bankReturn: 2.4,
  pitchRate: 1.05,
  pitchMax: 0.72,
  turnGain: 3.0,
  sinkGain: 0.35,
  sinkMinSpeed: 66,
  stallPenalty: 0.42,
  yawAlign: 0.85,
  rollAlign: 1.5,
};

export const DAMAGE = {
  ringEdge: 14,
  ringEdgeRadius: 1.18,
  terrainSoft: 1.6,
  terrainHard: 9.0,
  hullMax: 100,
  hardTouchdown: 6.0,
  hardTouchdownHull: 22,
  crashHull: 0,
};

export const SCORE = {
  ring: 150,
  ringPerfect: 220,
  speedBonus: 0.35,
  landingBase: 1600,
  landingSpeedBonus: 6,
  timeBonus: 55,
};

export const PALETTE = {
  skyTop: '#0b1030',
  skyMid: '#3a2752',
  skyLow: '#b9563c',
  skyHorizon: '#f6a64a',
  skyHaze: '#ffd48a',
  sunCore: '#fff6d8',
  sunGlow: '#ffb45a',
  cloudLight: '#ffc987',
  cloudShade: '#6b3b63',
  cloudDeep: '#2d1d45',
  mesaFar: '#3a2148',
  mesaMid: '#5b2c3c',
  mesaNear: '#7a3a33',
  rockLight: '#c9743f',
  rockMid: '#a4552f',
  rockDark: '#6d2e2a',
  rockShadow: '#3f1d2c',
  sand: '#d9a45c',
  sandPale: '#efc98a',
  sandShade: '#b07a3f',
  river: '#8fd2d4',
  riverDeep: '#3f8fa8',
  riverGlint: '#d8f6f2',
  scrub: '#7c5a3a',
  hud: '#9dffd2',
  hudDim: '#4fae92',
  hudWarn: '#ffc857',
  hudAlarm: '#ff6b5e',
  ring: '#59e8ff',
  ringCore: '#d8fbff',
  ringShadow: '#1c6f9c',
  jetBody: '#cfd8e6',
  jetMid: '#8e9bb3',
  jetDark: '#2b3348',
  jetTrim: '#f2b24a',
  jetCanopy: '#8fe6ff',
  flame: '#ffd166',
  flameCore: '#fff3c4',
  flameEdge: '#ff7a3c',
  smoke: '#8a7f86',
  dust: '#e8b880',
  title: '#ffe3a3',
  accent: '#59e8ff',
};

// Course geometry shared by every mission: the canyon runs roughly north-east from the mesa
// towards the flat mesa plain where runway 27 sits.
export const COURSE_ANCHOR = { x: 0, z: 0, altitude: 560 };

export const MISSIONS = [
  {
    id: 1,
    name: 'RING RUN',
    subtitle: 'Ten rings across Cinder Mesa',
    brief: 'Thread all ten cyan rings in order before the clock runs out. Boost to raise your speed bonus.',
    timeLimit: 90,
    ringCount: 10,
    ringRadius: 44,
    spacing: 420,
    ringScale: [1.0, 0.92, 1.06, 0.88, 0.96, 1.04, 0.9, 1.0, 0.94, 1.08],
    altitude: [560, 545, 585, 545, 520, 545, 590, 560, 540, 585],
    heading: [12, 22, 34, 46, 58, 70, 82, 94, 106, 118],
    river: false,
    runway: null,
    start: { x: 0, z: 0, y: 560, yaw: 8, pitch: 0.02, speed: 150, throttle: 0.62, roll: -0.12 },
    theme: 'sunset',
  },
  {
    id: 2,
    name: 'CANYON SPRINT',
    subtitle: 'Low gates down the river gorge',
    brief: 'Drop into the gorge and fly the river line. The gates sit low, just above the water.',
    timeLimit: 75,
    ringCount: 8,
    ringRadius: 34,
    spacing: 240,
    ringScale: [0.92, 0.88, 0.95, 0.86, 0.9, 0.94, 0.88, 0.96],
    altitude: [128, 126, 132, 122, 130, 124, 134, 128],
    heading: [12, 18, 10, 22, 14, 24, 12, 20],
    river: true,
    runway: null,
    start: { x: -61, z: 4, y: 140, yaw: 116, pitch: -0.02, speed: 178, throttle: 0.82, roll: -0.06 },
    theme: 'canyon',
  },
  {
    id: 3,
    name: 'RUNWAY RETURN',
    subtitle: 'Five rings, then land on 27',
    brief: 'Pass five rings, line up with runway 27 on the mesa plain and touch down gently inside the numbers.',
    timeLimit: 120,
    ringCount: 5,
    ringRadius: 50,
    spacing: 380,
    ringScale: [1.0, 0.96, 1.0, 0.94, 1.0],
    altitude: [560, 540, 520, 500, 470],
    heading: [30, 16, 4, -6, -14],
    river: false,
    runway: { x: -260, z: 3050, headingDeg: 270, length: 900, width: 46, altitude: 30 },
    start: { x: 0, z: 0, y: 560, yaw: 10, pitch: 0.02, speed: 152, throttle: 0.62, roll: -0.1 },
    theme: 'sunset',
  },
];

export const MISSION_LOOKUP = new Map(MISSIONS.map((m) => [m.id, m]));

export const STATE = {
  TITLE: 'title',
  BRIEFING: 'briefing',
  PLAYING: 'playing',
  PAUSED: 'paused',
  CLEAR: 'clear',
  CRASHED: 'crashed',
};

export function clamp(value, lo, hi) {
  return value < lo ? lo : value > hi ? hi : value;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function headingDegFromYaw(yawRad) {
  // World: +z north, +x east. Yaw 0 looks north, positive yaw turns east.
  // Compass heading is clockwise from north, which matches positive yaw here.
  let deg = (yawRad * 180) / Math.PI;
  while (deg < 0) deg += 360;
  while (deg >= 360) deg -= 360;
  return deg;
}
