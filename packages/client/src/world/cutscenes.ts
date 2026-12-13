// The shipped cutscenes (docs/CUTSCENES.md). Act I so far: the opening (folded into stage 1's intro) and the intro and clear
// cutscene of stages 1–4. Camera positions are local to the anchor ship (x right, y up, z forward). Every clear cutscene
// ends on a Shard, a vision of the Night of the Breaking. Characters speak through captions for now: their 3D models are not
// placed in the shots yet, so the camera frames the ship, the sea and the weather.
import type { Cutscene, CutsceneShot, Vec3 } from './cutscene';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

const CAP = {
  marrow: { who: 'Old Marrow', color: '#7fb3a8' },
  vess: { who: 'Quartermaster Vess', color: '#d4a72c' },
  fenn: { who: 'Captain Odalys Fenn', color: '#f0e6c8' },
  gullet: { who: 'The Gullet', color: '#c97b4a' },
  key: { who: 'The key remembers', color: '#e4c680' },
};
const say = (who: keyof typeof CAP, text: string) => ({ ...CAP[who], text });

/** The vision that closes every clear cutscene: low and close, the key's point of view. */
function shard(text: string, from: Vec3, to: Vec3, look: Vec3, sec = 6.5): CutsceneShot {
  return { durationSec: sec, from, to, lookFrom: look, lookTo: v(look.x, look.y - 0.3, look.z), fovFrom: 38, fovTo: 30, ease: 'out', shard: true, handheld: 0.04, caption: say('key', text) };
}

// ───────── Stage 1: Pulled from the Water (with the opening) ─────────

const STAGE_1_INTRO: Cutscene = {
  id: 'intro-1',
  stage: [
    { model: 'prop:tide-key', at: v(0, 3, 14), scale: 6, clip: 'sink', shots: [0, 0], once: true },
    { model: 'cast:fisher-deckhand', at: v(0.8, 0, 2.5), facing: Math.PI, clip: 'idle', shots: [1, 1] },
    { model: 'cast:fisher-deckhand', at: v(0.8, 0, 3), facing: 0, clip: 'wave', shots: [2, 2] },
    { model: 'cast:fisher-deckhand', at: v(0.8, 0, 3), facing: 0, clip: 'idle', shots: [3, 3] },
  ],
  shots: [
    // Opening: the key sinking through dark water (a vision), seen as a long fall toward the sea.
    { durationSec: 6, from: v(5, 14, 0), to: v(2.5, 4.5, 9), lookFrom: v(0, 10.5, 14), lookTo: v(0, 0.8, 14), fovFrom: 52, fovTo: 40, ease: 'inOut', shard: true },
    // The skiff at dawn from low astern, drifting toward the bow.
    { durationSec: 6, from: v(-5, 1.6, -16), to: v(3, 2.2, -9), lookFrom: v(0, 2.6, 6), lookTo: v(0, 3.2, 14), fovFrom: 58, fovTo: 50, ease: 'inOut', handheld: 0.18,
      caption: say('marrow', 'There you are. Half drowned and holding on to that thing like it owed you money.') },
    // Close on the bow, looking at the horizon where the harbour lantern is.
    { durationSec: 5.5, from: v(3.4, 1.9, 9.5), to: v(2.6, 2.1, 8), lookFrom: v(0.8, 2.5, 3), lookTo: v(0.8, 2.6, 3), fovFrom: 46, fovTo: 40, ease: 'inOut', handheld: 0.12,
      caption: say('marrow', 'That way. Mind the gulls, they judge.') },
    // Pull back and up to show how far home is.
    { durationSec: 5, from: v(0, 3, -4), to: v(-8, 26, -46), lookFrom: v(0, 2, 20), lookTo: v(0, 4, 120), fovFrom: 52, fovTo: 70, ease: 'inOut', handheld: 0.06 },
  ],
};

const STAGE_1_CLEAR: Cutscene = {
  id: 'clear-1',
  stage: [
    { model: 'cast:fisher-deckhand', at: v(0.5, 0, 3), facing: -Math.PI * 0.8, clip: 'trade', shots: [0, 0] },
    { model: 'prop:tide-key', at: v(0, 0.3, 1.4), scale: 2.4, clip: 'swing', shots: [1, 1] },
  ],
  shots: [
    { durationSec: 5, from: v(7, 2.2, -10), to: v(4, 2, -4), lookFrom: v(0, 2.2, 4), fovFrom: 52, fovTo: 44, ease: 'inOut', handheld: 0.15,
      caption: say('marrow', 'Home. Take this. A coin, and half a fish. Do not say I never gave you anything.') },
    shard('Five bearers. Four are enough.', v(1.4, 2.5, 5.5), v(0.5, 2.15, 3.2), v(0, 1.6, 1.4)),
  ],
};

// ───────── Stage 2: Empty Bellies ─────────

const STAGE_2_INTRO: Cutscene = {
  id: 'intro-2',
  stage: [
    { model: 'cast:harbor-quartermaster', at: v(0, 0, 1), facing: 0, clip: 'work', shots: [0, 0] },
    { model: 'cast:harbor-quartermaster', at: v(0, 0, 1), facing: 0, clip: 'idle', shots: [2, 2] },
  ],
  shots: [
    { durationSec: 5, from: v(0, 1.2, 14), to: v(0, 1.6, 6), lookFrom: v(0, 1.8, 0), fovFrom: 44, fovTo: 52, ease: 'inOut', handheld: 0.1,
      caption: say('vess', 'Empty barrels, Captain. Five fish will not fix that, but it is a start.') },
    // Under the swell: the shoal flashing like coins.
    { durationSec: 4.5, from: v(-12, 0.7, -8), to: v(-4, 0.5, 10), lookFrom: v(0, -1, 4), lookTo: v(0, -1, 14), fovFrom: 62, fovTo: 50, ease: 'inOut', handheld: 0.2 },
    { durationSec: 4, from: v(10, 14, -30), to: v(2, 8, -14), lookFrom: v(0, 2, 8), fovFrom: 66, fovTo: 52, ease: 'out' },
  ],
};

const STAGE_2_CLEAR: Cutscene = {
  id: 'clear-2',
  stage: [
    { model: 'cast:harbor-quartermaster', at: v(0.8, 0, 2), facing: Math.PI * 0.8, clip: 'idle', shots: [0, 0] },
    { model: 'prop:ledger', at: v(0, 0.2, 1.4), scale: 3.2, clip: 'open', shots: [1, 1], once: true },
  ],
  shots: [
    { durationSec: 5, from: v(-6, 3, -12), to: v(5, 4, -8), lookFrom: v(0, 2.5, 4), fovFrom: 50, fovTo: 46, ease: 'inOut', handheld: 0.12,
      caption: say('vess', 'Barrels full. The ledger is balanced. Nobody starves on my watch.') },
    shard('A pantry. A ledger tied shut. A hand that will not stop shaking.', v(1.4, 2.5, 5.5), v(0.5, 2.15, 3.2), v(0, 1.6, 1.4)),
  ],
};

// ───────── Stage 3: The White Sail ─────────

const STAGE_3_INTRO: Cutscene = {
  id: 'intro-3',
  stage: [
    { model: 'prop:fenn-coin', at: v(0, 2.5, 20), scale: 14, clip: 'spin', shots: [0, 0] },
  ],
  shots: [
    // A white sail crosses the frame: camera low, close to the water, panning across.
    { durationSec: 5, from: v(-20, 1.2, 8), to: v(20, 1.2, 8), lookFrom: v(-8, 6, 40), lookTo: v(8, 6, 40), fovFrom: 40, fovTo: 40, ease: 'linear', handheld: 0.08,
      caption: say('fenn', 'Everything floats. Everything sells. You are on my sea, Captain.') },
    { durationSec: 5, from: v(0, 2, -8), to: v(0, 3.5, 4), lookFrom: v(0, 3, 30), lookTo: v(0, 2, 60), fovFrom: 56, fovTo: 46, ease: 'inOut', handheld: 0.1 },
  ],
};

const STAGE_3_CLEAR: Cutscene = {
  id: 'clear-3',
  stage: [
    { model: 'cast:merchant-captain', at: v(1, 0, 2.5), facing: Math.PI * 0.7, clip: 'trade', shots: [0, 0] },
    { model: 'prop:fenn-coin', at: v(0, 0.1, 1.4), scale: 3, clip: 'flip', shots: [1, 1], once: true },
  ],
  shots: [
    { durationSec: 5, from: v(12, 4, 6), to: v(8, 3, 0), lookFrom: v(0, 3, 2), fovFrom: 48, fovTo: 42, ease: 'inOut', handheld: 0.14,
      caption: say('fenn', 'Pleasure doing business. Keep that key out of sight, little captain.') },
    shard('A gold coin spinning on a table. Four shadows lean in.', v(1.4, 2.5, 5.5), v(0.5, 2.15, 3.2), v(0, 1.6, 1.4), 6),
  ],
};

// ───────── Stage 4: Smugglers Don't Share ─────────

const STAGE_4_INTRO: Cutscene = {
  id: 'intro-4',
  stage: [
    { model: 'cast:tavern-guide', at: v(0, 0, 2), facing: 0, clip: 'wave', shots: [0, 0] },
    { model: 'cast:tavern-guide', at: v(0.6, 0, 6), facing: 0, clip: 'idle', shots: [1, 1] },
  ],
  shots: [
    { durationSec: 5, from: v(0, 18, -12), to: v(0, 40, -6), lookFrom: v(0, 0, 14), lookTo: v(0, 0, 30), fovFrom: 60, fovTo: 72, ease: 'inOut',
      caption: say('gullet', 'Three smugglers, off the coast. Do not say you heard it from me. Say you heard it from everyone.') },
    { durationSec: 4, from: v(-4, 2.4, -7), to: v(-1, 2.8, -2), lookFrom: v(0, 3, 16), lookTo: v(0, 2, 40), fovFrom: 50, fovTo: 42, ease: 'in', handheld: 0.14 },
  ],
};

const STAGE_4_CLEAR: Cutscene = {
  id: 'clear-4',
  stage: [
    { model: 'cast:tavern-guide', at: v(0.5, 0, 0.5), facing: Math.PI * 0.5, clip: 'wave', shots: [0, 0] },
    { model: 'prop:tide-key', at: v(0, 0.3, 1.4), scale: 2.4, clip: 'pulse', shots: [1, 1] },
  ],
  shots: [
    // The cutter blueprint moment: a slow orbit round the ship.
    { durationSec: 6, from: v(14, 3.5, 4), to: v(-14, 3.5, 4), lookFrom: v(0, 2.5, 0), fovFrom: 44, fovTo: 44, ease: 'inOut', handheld: 0.05,
      caption: say('gullet', 'Sank them all! They will be telling this one for weeks. By Thursday you will have sunk a fleet.') },
    shard('Lantern in fog. A rope ladder. Crates stamped with the Crown.', v(1.4, 2.5, 5.5), v(0.5, 2.15, 3.2), v(0, 1.6, 1.4)),
  ],
};

const INTROS: Record<number, Cutscene> = { 1: STAGE_1_INTRO, 2: STAGE_2_INTRO, 3: STAGE_3_INTRO, 4: STAGE_4_INTRO };
const CLEARS: Record<number, Cutscene> = { 1: STAGE_1_CLEAR, 2: STAGE_2_CLEAR, 3: STAGE_3_CLEAR, 4: STAGE_4_CLEAR };

export const introFor = (stage: number): Cutscene | null => INTROS[stage] ?? null;
export const clearFor = (stage: number): Cutscene | null => CLEARS[stage] ?? null;
export const ALL_CUTSCENES: Cutscene[] = [...Object.values(INTROS), ...Object.values(CLEARS)];

// ───────── Seen ids (a cutscene plays once per profile on this device) ─────────

const KEY = 'ahoy.cutscenes.seen';
export function seenCutscenes(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]); } catch { return new Set(); }
}
export function markCutsceneSeen(id: string): void {
  try { const s = seenCutscenes(); s.add(id); localStorage.setItem(KEY, JSON.stringify([...s])); } catch { /* storage blocked: it may replay */ }
}
