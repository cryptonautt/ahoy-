// Procedural audio only. Eight transient sources maximum, plus three ambient sources.
// No context exists until a gesture; hidden tabs suspend and disposal releases nodes.
import type { GameEvent } from '@ahoy/shared';
import type { Store } from '../state/store';

const MAX_VOICES = 8;
export function createAudio(store: Store): void {
  let ctx: AudioContext | null = null, master: GainNode, ocean: GainNode, wind: GainNode;
  let noise: AudioBuffer, loop: AudioBufferSourceNode, breeze: AudioBufferSourceNode, swell: OscillatorNode;
  let disposed = false, merchant: string | null = null, nextCreak = 0;
  let lastVoyage = store.lastVoyage;
  const voices = new Set<AudioScheduledSourceNode>();
  const last = new Map<string, number>();
  function allowed(key: string, gap = 0.08): boolean {
    if (!ctx || ctx.state !== 'running' || document.hidden || store.settings.muted || store.settings.volume <= 0 || voices.size >= MAX_VOICES) return false;
    if (ctx.currentTime - (last.get(key) ?? -100) < gap) return false;
    last.set(key, ctx.currentTime); return true;
  }
  function finish(source: AudioScheduledSourceNode, nodes: AudioNode[], duration: number) {
    if (!ctx) return;
    voices.add(source);
    source.onended = () => { voices.delete(source); source.disconnect(); for (const n of nodes) n.disconnect(); };
    source.start(); source.stop(ctx.currentTime + duration);
  }
  function tone(from: number, to: number, duration: number, gain: number, type: OscillatorType = 'sine', offset = 0) {
    if (!ctx || voices.size >= MAX_VOICES) return;
    const source = ctx.createOscillator(), envelope = ctx.createGain(), start = ctx.currentTime + offset;
    source.type = type; source.frequency.setValueAtTime(from, start);
    source.frequency.exponentialRampToValueAtTime(Math.max(10, to), start + duration);
    envelope.gain.setValueAtTime(0, ctx.currentTime); envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(envelope).connect(master); finish(source, [envelope], duration + offset + 0.02);
  }
  function burst(frequency: number, duration: number, gain: number, type: BiquadFilterType = 'lowpass') {
    if (!ctx || voices.size >= MAX_VOICES) return;
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), envelope = ctx.createGain();
    source.buffer = noise; filter.type = type; filter.frequency.value = frequency; filter.Q.value = 0.8;
    envelope.gain.setValueAtTime(0.0001, ctx.currentTime);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), ctx.currentTime + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    source.connect(filter).connect(envelope).connect(master); finish(source, [filter, envelope], duration + 0.02);
  }
  function chime(notes: number[], gain = 0.12) { notes.forEach((n, i) => tone(n, n * 0.998, 0.45, gain, 'sine', i * 0.095)); }
  function attenuation(event: GameEvent): number {
    const snapshot = store.snapshot, you = snapshot?.you;
    const listener = you?.swimmer ?? snapshot?.ships.find(s => s.id === you?.shipId);
    const source = 'x' in event ? event : 'shipId' in event ? snapshot?.ships.find(s => s.id === event.shipId) : undefined;
    if (!listener || !source) return 0.6;
    const distance = Math.hypot(source.x - listener.x, source.z - listener.z);
    return distance > 650 ? 0 : 1 / (1 + (distance / 85) ** 1.5);
  }
  function onEvent(event: GameEvent) {
    const shipId = store.snapshot?.you?.shipId, own = 'shipId' in event && event.shipId === shipId;
    const level = attenuation(event);
    switch (event.e) {
      case 'cannon_fired': if (allowed('cannon', 0.045) && level > 0.01) { tone(105, 28, 0.7, 0.35 * level); burst(900, 0.42, 0.55 * level); } break;
      case 'splash': if (allowed('splash', 0.12)) burst(1900, 0.45, 0.17 * level, 'bandpass'); break;
      case 'hit': if (allowed('hit', 0.09)) { burst(1200, 0.22, 0.38 * level); tone(160, 45, 0.18, 0.15 * level, 'triangle'); } break;
      case 'ship_sunk': if (allowed('sink', 0.5)) { tone(110, 24, 2.5, 0.23 * level, 'sawtooth'); burst(450, 1.7, 0.25 * level); } break;
      case 'chest_collected': if (own && allowed('coin', 0.2)) chime([880, 1320, 1760]); break;
      case 'extracted': if (own && allowed('coin', 0.2)) chime([523.25, 659.25, 783.99, 1046.5]); break;
      case 'level_up': if (event.playerId === store.playerId && allowed('level', 0.5)) chime([392, 523.25, 659.25, 783.99], 0.16); break;
      case 'out_of_ammo': if (own && allowed('empty', 0.2)) { tone(180, 90, 0.06, 0.08, 'square'); burst(2200, 0.04, 0.045); } break;
      case 'jumped': case 'swimmer_hit': case 'swimmer_died':
        if (allowed('swimmer', 0.15)) burst(1300, 0.4, 0.22 * level, 'bandpass'); break;
      case 'returned_aboard': if (event.playerId === store.playerId && allowed('return', 0.2)) burst(700, 0.2, 0.1); break;
    }
  }
  function update() {
    // voyage_end clears the snapshot before the departing ship's final event arrives.
    const voyageChanged = store.lastVoyage !== lastVoyage;
    lastVoyage = store.lastVoyage;
    if (!ctx || disposed) return;
    const volume = Number.isFinite(store.settings.volume) ? Math.max(0, Math.min(1, store.settings.volume)) : 0;
    master.gain.setTargetAtTime(store.settings.muted || document.hidden ? 0 : volume * 0.65, ctx.currentTime, 0.04);
    if (voyageChanged && store.lastVoyage?.outcome === 'extracted' && allowed('coin', 0.2)) chime([523.25, 659.25, 783.99, 1046.5]);
    if (voyageChanged && store.lastVoyage?.outcome === 'sunk' && allowed('sink', 0.5)) { tone(110, 24, 2.5, 0.23, 'sawtooth'); burst(450, 1.7, 0.25); }
    const atSea = store.mode === 'sea' && store.status === 'connected';
    const ship = store.snapshot?.ships.find(s => s.id === store.snapshot?.you?.shipId);
    const speed = atSea ? Math.min(1, Math.abs(ship?.speed ?? 0) / 16) : 0;
    ocean.gain.setTargetAtTime(atSea ? 0.055 : 0.022, ctx.currentTime, 0.8);
    wind.gain.setTargetAtTime(atSea ? 0.006 + speed * 0.065 : 0.003, ctx.currentTime, 0.7);
    const near = atSea ? store.snapshot?.you?.nearMerchantId ?? null : null;
    if (near && near !== merchant && allowed('merchant', 1)) { tone(660, 659, 1.1, 0.14); tone(990, 989, 0.8, 0.065); }
    merchant = near;
    if (atSea && ctx.currentTime > nextCreak) {
      nextCreak = ctx.currentTime + 7 + Math.random() * 6;
      if (allowed('creak', 5)) { tone(130, 79, 0.7, 0.025 + speed * 0.02, 'triangle'); burst(550, 0.35, 0.025, 'bandpass'); }
    }
  }
  async function unlock() {
    if (disposed) return;
    try {
      if (!ctx) {
        ctx = new AudioContext(); master = ctx.createGain(); master.gain.value = 0;
        const limiter = ctx.createDynamicsCompressor(); limiter.threshold.value = -12; limiter.ratio.value = 8;
        master.connect(limiter).connect(ctx.destination);
        noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
        const data = noise.getChannelData(0); for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        const layer = (frequency: number, type: BiquadFilterType) => {
          const source = ctx!.createBufferSource(), filter = ctx!.createBiquadFilter(), gain = ctx!.createGain();
          source.buffer = noise; source.loop = true; filter.type = type; filter.frequency.value = frequency; filter.Q.value = 0.5;
          gain.gain.value = 0; source.connect(filter).connect(gain).connect(master); source.start(); return { source, gain };
        };
        const sea = layer(650, 'lowpass'), air = layer(1100, 'bandpass');
        loop = sea.source; ocean = sea.gain; breeze = air.source; wind = air.gain;
        swell = ctx.createOscillator(); swell.frequency.value = 0.11;
        const depth = ctx.createGain(); depth.gain.value = 0.01; swell.connect(depth).connect(ocean.gain); swell.start();
      }
      if (ctx.state === 'suspended') await ctx.resume(); update();
    } catch { /* Unsupported audio / denied gesture: gameplay remains usable. Retry on next gesture. */ }
  }
  const gesture = () => { void unlock(); };
  const click = (event: MouseEvent) => {
    const target = event.target;
    if (target instanceof Element && target.closest('button:not(:disabled), [role="button"]') && allowed('ui', 0.05)) tone(650, 480, 0.045, 0.025, 'triangle');
  };
  const visibility = () => { if (!ctx) return; update(); if (document.hidden) void ctx.suspend().catch(() => {}); else void ctx.resume().catch(() => {}); };
  document.addEventListener('pointerdown', gesture, { passive: true });
  document.addEventListener('keydown', gesture, { passive: true });
  document.addEventListener('click', click); document.addEventListener('visibilitychange', visibility);
  const unsubscribe = store.subscribe(update), unsubscribeEvents = store.onEvent(onEvent);
  const timer = window.setInterval(update, 500);
  function dispose() {
    if (disposed) return; disposed = true; clearInterval(timer); unsubscribe(); unsubscribeEvents();
    document.removeEventListener('pointerdown', gesture); document.removeEventListener('keydown', gesture);
    document.removeEventListener('click', click); document.removeEventListener('visibilitychange', visibility);
    for (const source of voices) { try { source.stop(); } catch { /* already stopped */ } }
    if (ctx) { loop?.stop(); breeze?.stop(); swell?.stop(); void ctx.close(); }
  }
  window.addEventListener('pagehide', event => { if (!event.persisted) dispose(); });
  if (import.meta.hot) import.meta.hot.dispose(dispose);
}
