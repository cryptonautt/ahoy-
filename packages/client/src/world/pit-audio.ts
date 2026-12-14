// Procedural sound for the Mound's eruption (no assets, like audio/index.ts): a deep rumble that follows the shake, thumps on the
// heaves and a roar when he stands. It owns a small AudioContext of its own (the main audio module keeps its context private),
// created only after the user has interacted with the page, and it honours the player's mute / volume settings
// (localStorage 'ahoy.settings'). Everything is optional: with no AudioContext (tests, old browsers) every call is a no-op.

export interface PitAudio {
  /** Continuous rumble level 0..1 (call each frame; 0 fades it out). */
  rumble(level: number): void;
  thump(strength: number, level: number): void;
  roar(level: number): void;
  dispose(): void;
}

function userVolume(): number {
  try {
    const s = JSON.parse(localStorage.getItem('ahoy.settings') ?? '{}') as { muted?: boolean; volume?: number };
    if (s.muted) return 0;
    return typeof s.volume === 'number' ? Math.max(0, Math.min(1, s.volume)) : 0.8;
  } catch { return 0.8; }
}

export function createPitAudio(): PitAudio {
  let ctx: AudioContext | null = null, master: GainNode | null = null, rumbleGain: GainNode | null = null, noise: AudioBuffer | null = null;
  const nodes: AudioNode[] = [];
  let disposed = false;
  const ready = (): boolean => {
    if (disposed || typeof AudioContext === 'undefined' || (typeof document !== 'undefined' && document.hidden)) return false;
    if (!ctx) {
      const active = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
      if (active === false) return false;
      try { ctx = new AudioContext(); } catch { return false; }
      master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = noise.getChannelData(0); let s = 7;
      for (let i = 0; i < d.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; d[i] = (s / 4294967296) * 2 - 1; }
      const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 95; lp.Q.value = 0.9;
      rumbleGain = ctx.createGain(); rumbleGain.gain.value = 0;
      const sub = ctx.createOscillator(); sub.type = 'sine'; sub.frequency.value = 36;
      const subG = ctx.createGain(); subG.gain.value = 0.55;
      src.connect(lp).connect(rumbleGain); sub.connect(subG).connect(rumbleGain); rumbleGain.connect(master);
      src.start(); sub.start(); nodes.push(src, lp, rumbleGain, sub, subG, master);
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx.state === 'running' || ctx.state === 'suspended';
  };
  const burst = (from: number, to: number, dur: number, gain: number, type: OscillatorType, lowpass: number, noiseGain = 0): void => {
    if (!ctx || !master) return;
    const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(Math.max(12, to), t + dur);
    f.type = 'lowpass'; f.frequency.value = lowpass;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(g).connect(master); o.start(t); o.stop(t + dur + 0.05);
    o.onended = () => { o.disconnect(); f.disconnect(); g.disconnect(); };
    if (noiseGain > 0 && noise) {
      const n = ctx.createBufferSource(), ng = ctx.createGain(), nf = ctx.createBiquadFilter();
      n.buffer = noise; nf.type = 'lowpass'; nf.frequency.value = lowpass * 2.5;
      ng.gain.setValueAtTime(0.0001, t); ng.gain.exponentialRampToValueAtTime(Math.max(0.0002, noiseGain), t + 0.02); ng.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.9);
      n.connect(nf).connect(ng).connect(master); n.start(t); n.stop(t + dur);
      n.onended = () => { n.disconnect(); nf.disconnect(); ng.disconnect(); };
    }
  };
  return {
    rumble(level) {
      const v = userVolume() * level;
      if (v <= 0.002 && !rumbleGain) return;
      if (!ready() || !ctx || !rumbleGain) return;
      rumbleGain.gain.setTargetAtTime(Math.min(0.9, v * 1.1), ctx.currentTime, 0.12);
    },
    thump(strength, level) {
      const v = userVolume() * level; if (v <= 0.01 || !ready()) return;
      burst(78, 26, 0.7 + strength * 0.4, 0.5 * strength * v, 'sine', 220, 0.35 * strength * v);
    },
    roar(level) {
      const v = userVolume() * level; if (v <= 0.01 || !ready() || !ctx || !master) return;
      burst(120, 64, 2.0, 0.34 * v, 'sawtooth', 520, 0.3 * v);
      burst(86, 52, 2.2, 0.3 * v, 'square', 300, 0);
      burst(240, 110, 1.4, 0.12 * v, 'sawtooth', 900, 0.1 * v);
    },
    dispose() { disposed = true; for (const n of nodes) { try { (n as AudioScheduledSourceNode).stop?.(); } catch { /* already stopped */ } n.disconnect(); } nodes.length = 0; if (ctx) { void ctx.close(); ctx = null; } },
  };
}
