// v4 Phase C: the on-board interface between lane C2 (world/onboard.ts: view state, walking, prompt detection) and
// lane C3 (ui/**: prompt widget, HUD per view, touch context label). Import-light on purpose: UI code can depend on
// this file without pulling in three.js. The instance is registered by world/index.ts at startup; read it with
// `getOnboardApi()` (null before the world exists, e.g. in unit tests).
import type { Station } from '@ahoy/shared';

export type PromptTarget =
  | { kind: 'station'; station: Station; spot: number; label: string }
  | { kind: 'patch'; holeId: number; label: string }
  | { kind: 'prop'; prop: 'ammo_crate' | 'cargo_hatch' | 'food_store' | 'rail'; label: string };

export interface OnboardApi {
  /** Current camera view. 'onboard' only while aboard your own ship at sea (auto-exits on jump / sinking / voyage end). */
  readonly view: 'external' | 'onboard';
  /** Nearest interactable within DECK.promptR, ahead of you (±70°), by priority station > patch > crate > hatch/store
   *  > rail. Only in on-board view while walking; null otherwise. See `promptInfo()` for the full detail. */
  nearest(): PromptTarget | null;
  /** Perform the nearest prompt (what F / the touch context button does in on-board view). No prompt = no-op. */
  interact(): void;
  /** Called whenever view, the walking state or the nearest prompt changes (not every frame). Returns unsubscribe. */
  onChange(cb: () => void): () => void;

  // ── Extras beyond the minimal C3 contract (all optional to use) ──
  /** True when on-board view can be entered right now (aboard, not overboard / sinking). */
  readonly available: boolean;
  /** Your body state on deck (null when the server sends no deck data — old server — or you are overboard). */
  readonly deckState: 'post' | 'travelling' | 'walking' | 'patch' | 'loading' | null;
  /** Toggle External ⇄ On-board (V key, touch VIEW button). Shows a toast when unavailable. */
  toggle(): void;
  /** Detail for the nearest prompt: `full` = taken by another human (show greyed, `interact()` does nothing),
   *  `occupant` = their name; `leave` = prompt is "Leave <station>" (at post). */
  promptInfo(): { target: PromptTarget; full: boolean; occupant: string | null } | { leave: Station } | null;
  /** Hold-type interaction (ammo crate): pointer/key down → true, up → false. Others fire on down only. */
  press(down: boolean): void;
}

let current: OnboardApi | null = null;
/** World-side registration (world/index.ts). */
export function setOnboardApi(api: OnboardApi | null): void { current = api; }
/** The live on-board API (null until the 3D world has started). */
export function getOnboardApi(): OnboardApi | null { return current; }
