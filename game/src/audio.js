// Procedural WebAudio: engine hum that follows throttle and airspeed, ring chime, afterburner
// whoosh and crash thud. The AudioContext is created lazily on the first key/mouse gesture so
// nothing is constructed before the player interacts (and headless screenshots never error).

export function createAudio() {
  let ctx = null;
  let master = null;
  let engineGain = null;
  let engineFilter = null;
  let oscA = null;
  let oscB = null;
  let noiseBuffer = null;
  let muted = false;
  let ready = false;

  function makeNoise(context, seconds) {
    const length = Math.floor(context.sampleRate * seconds);
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    return buffer;
  }

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.55;
      master.connect(ctx.destination);

      // Engine: two detuned oscillators through a low-pass filter.
      engineGain = ctx.createGain();
      engineGain.gain.value = 0.0001;
      engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 420;
      engineFilter.Q.value = 1.4;
      oscA = ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscA.frequency.value = 70;
      oscB = ctx.createOscillator();
      oscB.type = 'triangle';
      oscB.frequency.value = 142;
      const bGain = ctx.createGain();
      bGain.gain.value = 0.5;
      oscA.connect(engineFilter);
      oscB.connect(bGain);
      bGain.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(master);
      oscA.start();
      oscB.start();
      noiseBuffer = makeNoise(ctx, 2.0);
      ready = true;
    } catch {
      ctx = null;
      ready = false;
    }
    return ctx;
  }

  /** Unlock/create audio on the first user gesture. */
  function start() {
    const c = ensure();
    if (!c) return;
    if (c.state === 'suspended') {
      c.resume().catch(() => {});
    }
  }

  /** Continuous engine sound; call every frame while flying. */
  function setEngine(throttle, speed, active, boosting) {
    if (!ready || !ctx) return;
    try {
      const t = ctx.currentTime;
      const targetGain = active ? 0.045 + 0.09 * throttle + (boosting ? 0.05 : 0) : 0.0001;
      engineGain.gain.setTargetAtTime(targetGain, t, 0.08);
      const base = 46 + throttle * 92 + speed * 0.22 + (boosting ? 30 : 0);
      oscA.frequency.setTargetAtTime(base, t, 0.12);
      oscB.frequency.setTargetAtTime(base * 2.02 + 4, t, 0.12);
      engineFilter.frequency.setTargetAtTime(240 + throttle * 900 + speed * 3 + (boosting ? 700 : 0), t, 0.1);
    } catch {
      // ignore audio scheduling errors
    }
  }

  function chime(kind) {
    const c = ensure();
    if (!c || c.state === 'closed') return;
    try {
      const t = c.currentTime + 0.01;
      const freqs = kind === 'perfect' ? [784, 1175, 1568] : kind === 'edge' ? [220, 196] : [659, 988];
      freqs.forEach((f, i) => {
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = kind === 'edge' ? 'square' : 'sine';
        osc.frequency.setValueAtTime(f, t + i * 0.07);
        g.gain.setValueAtTime(0.0001, t + i * 0.07);
        g.gain.exponentialRampToValueAtTime(0.22, t + i * 0.07 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.07 + 0.36);
        osc.connect(g);
        g.connect(master);
        osc.start(t + i * 0.07);
        osc.stop(t + i * 0.07 + 0.42);
      });
    } catch {
      // ignore
    }
  }

  function boostWhoosh() {
    const c = ensure();
    if (!c || !noiseBuffer) return;
    try {
      const t = c.currentTime;
      const src = c.createBufferSource();
      src.buffer = noiseBuffer;
      src.loop = true;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 0.9;
      bp.frequency.setValueAtTime(320, t);
      bp.frequency.exponentialRampToValueAtTime(2600, t + 0.18);
      bp.frequency.exponentialRampToValueAtTime(520, t + 0.75);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.42, t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
      src.connect(bp);
      bp.connect(g);
      g.connect(master);
      src.start(t);
      src.stop(t + 0.85);
    } catch {
      // ignore
    }
  }

  function crash() {
    const c = ensure();
    if (!c || !noiseBuffer) return;
    try {
      const t = c.currentTime;
      const src = c.createBufferSource();
      src.buffer = noiseBuffer;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1400, t);
      lp.frequency.exponentialRampToValueAtTime(90, t + 1.1);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.85, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
      src.connect(lp);
      lp.connect(g);
      g.connect(master);
      src.start(t);
      src.stop(t + 1.35);
      // Low thump.
      const osc = c.createOscillator();
      const og = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(96, t);
      osc.frequency.exponentialRampToValueAtTime(34, t + 0.5);
      og.gain.setValueAtTime(0.0001, t);
      og.gain.exponentialRampToValueAtTime(0.6, t + 0.02);
      og.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      osc.connect(og);
      og.connect(master);
      osc.start(t);
      osc.stop(t + 0.75);
    } catch {
      // ignore
    }
  }

  function setMuted(value) {
    muted = value;
    if (master && ctx) {
      master.gain.setTargetAtTime(muted ? 0 : 0.55, ctx.currentTime, 0.05);
    }
  }

  function toggleMute() {
    setMuted(!muted);
    return muted;
  }

  return {
    start,
    setEngine,
    chime,
    boostWhoosh,
    crash,
    toggleMute,
    isMuted: () => muted,
    isReady: () => ready,
  };
}
