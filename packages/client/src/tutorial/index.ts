// First-voyage guide: a step-by-step coach that highlights the exact button to press next.
// Store-observed: it never sends sailing / combat / trade intents or binds game keys; the player presses the real
// buttons. Each step names its target(s) (touch and keyboard variants), and a pulsing ring + "TAP" / key badge is drawn
// over them on this layer (#tutorial, z 20, pointer-events none except the card), above the HUD and the touch controls.
// The card places itself where it covers no highlighted button, no touch control and no open panel.
// New players get it automatically in the lobby; anyone can restart it from How to play (event `ahoy:guide-start`).
// A second guide, NPC crew (CREW_STEPS), teaches hiring sailors in the Shipyard and assigning them to stations at sea;
// it starts from How to play or the NPC crew panel (event detail { guide: 'crew' }). A third, Account (ACCOUNT_STEPS),
// walks a guest through registering (Captain → Account → Register) and explains logging in on another device.
import { EXTRACTION, FISHING, MAX_SAIL_LEVEL, NPC_CREW, type GameEvent, type ShipPublic } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Snapshot, Store } from '../state/store';
import { validatePassword, validateUsername } from '../ui/account';
import './tutorial.css';
import { keyHint } from '../state/controls';

export const GUIDE_START_EVENT = 'ahoy:guide-start';
export type GuideId = 'voyage' | 'crew' | 'account';

type You = NonNullable<Snapshot['you']>;
interface Ctx { store: Store; you: You | null; ship: ShipPublic | null; touch: boolean; sea: boolean }
interface Flags { fired: boolean; caught: boolean; bought: boolean; assignBase?: string }
interface Target { sel: string; label?: string; all?: boolean; /** Scroll it into view (once per step) when a panel has it scrolled away. */ scroll?: boolean }
interface Step {
  id: string;
  where: 'lobby' | 'sea' | 'any';
  /** Skip this step in the current situation (e.g. the lobby part of the crew guide when it starts at sea). */
  skipIf?: (c: Ctx) => boolean;
  title: string;
  /** Instruction (trusted static markup: <b>, <kbd>). */
  text: (c: Ctx) => string;
  targets?: (c: Ctx) => Target[];
  /** Action step: finished when this turns true. Without it the step is informational (Next button). */
  done?: (c: Ctx, f: Flags) => boolean;
  /** Label of the Next button (info steps; action steps that may take long offer one too). null = none right now. */
  next?: string | ((c: Ctx) => string | null);
}

const tap = (c: Ctx) => (c.touch ? 'Tap' : 'Click');
const kbd = (k: string) => `<kbd>${k}</kbd>`;
/** The player's current key for an action, as tutorial markup. */
const act = (id: string) => kbd(keyHint(id));
const station = (st: string, key: string, c: Ctx): Target => ({ sel: `.station[data-station="${st}"]`, label: c.touch ? 'TAP' : key });
const touchBtn = (kind: string): Target => ({ sel: `.ahoy-touch [data-kind="${kind}"]`, label: 'TAP' });
const sailKey = (c: Ctx, up: boolean): Target => (c.touch ? touchBtn(up ? 'sailUp' : 'sailDown') : { sel: '[data-ctl="sail"]', label: up ? 'W' : 'S' });

function isVisible(el: Element): boolean {
  if (!(el instanceof HTMLElement) || !el.isConnected || el.closest('[hidden]')) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false;
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  for (let e: Element | null = el; e; e = e.parentElement) {
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return false;
    // Scrolled out of a scrolling / clipping panel (e.g. the lower faction cards in a short lobby sheet).
    if (e !== el && (cs.overflowY !== 'visible' || cs.overflowX !== 'visible')) {
      const p = e.getBoundingClientRect();
      if (cx < p.left || cx > p.right || cy < p.top || cy > p.bottom) return false;
    }
  }
  return true;
}
const visibleSel = (sel: string) => Array.from(document.querySelectorAll<HTMLElement>(sel)).some(isVisible);
const modalOpen = () => visibleSel('.modal-backdrop:not([hidden]) .modal-card');
const mapNeedsOpening = () => visibleSel('.tool-map') && !visibleSel('.map-panel.is-open');
const cargoNeedsOpening = () => visibleSel('.hud-compact .dock-cargo') && !visibleSel('.hud-panel[data-panel="cargo"].is-open');

let headingRef: number | null = null;
function turned(ship: ShipPublic): boolean {
  headingRef ??= ship.heading;
  const d = Math.atan2(Math.sin(ship.heading - headingRef), Math.cos(ship.heading - headingRef));
  return Math.abs(d) > 0.35;
}

export const STEPS: Step[] = [
  {
    id: 'welcome', where: 'lobby', title: 'Welcome aboard, captain!',
    text: () => 'This guide takes you through your first voyage one step at a time. <b>The glowing button is always what to press next</b> — follow it and you can’t get lost.',
    next: 'Let’s go',
  },
  {
    id: 'faction', where: 'lobby', title: 'Choose your faction',
    text: (c) => modalOpen() ? `${tap(c)} the glowing button to confirm. Your faction is yours for this whole war.`
      : visibleSel('.btn-faction') ? `Three factions fight for the sea. Read what each is good at, then ${tap(c).toLowerCase()} <b>Pledge</b> on the one you like.`
      : `First, pick the colours you sail under. ${tap(c)} <b>Choose faction</b>.`,
    targets: () => modalOpen() ? [{ sel: '.modal-card .ui-btn.is-primary' }]
      : visibleSel('.btn-faction') ? [{ sel: '.btn-faction', all: true }]
      : [{ sel: '.lobby-cta-btn' }],
    done: (c) => !!c.store.profile?.faction,
  },
  {
    id: 'launch', where: 'lobby', title: 'Launch your ship',
    text: (c) => `Your first ship is the <b>Light Skiff</b>: small and quick. ${tap(c)} <b>Launch</b> to set sail.`,
    targets: () => [{ sel: '.lobby-cta-btn' }],
    done: (c) => c.sea && !!c.you,
  },
  {
    id: 'hud', where: 'sea', title: 'You’re at sea!',
    text: (c) => c.touch
      ? 'Top-left is your ship: the <b>green bar is hull health</b>, the dark bar fills with water when you’re holed. Tap it any time for details.'
      : 'Your ship panel shows <b>hull health</b> (green) and the water inside (blue). Keep both in check.',
    targets: () => [{ sel: '.hud-compact .hud-status' }, { sel: '.hud-roomy .ship-panel' }],
    next: 'Next',
  },
  {
    id: 'sail', where: 'sea', title: 'Raise the sail',
    text: (c) => c.touch
      ? `Sails make you move. Tap <b>+</b> to raise the sail — each tap adds speed (up to ${MAX_SAIL_LEVEL}).`
      : `Sails make you move. Press ${act('move.forward')} to raise the sail — each press adds speed (up to ${MAX_SAIL_LEVEL}).`,
    targets: (c) => [sailKey(c, true)],
    done: (c) => !!c.ship && c.ship.sail > 0 && Math.abs(c.ship.speed) > 0.5,
  },
  {
    id: 'steer', where: 'sea', title: 'Steer the ship',
    text: (c) => c.touch
      ? 'Drag the <b>wheel stick</b> left or right to turn. Let go to sail straight.'
      : `Hold ${act('move.left')} or ${act('move.right')} to turn. Let go to sail straight.`,
    targets: (c) => (c.touch ? [{ sel: '.ahoy-touch [data-tc="stick"]', label: 'DRAG' }] : []),
    done: (c) => !!c.ship && turned(c.ship),
  },
  {
    id: 'fire', where: 'sea', title: 'Fire your cannons',
    text: (c) => c.touch
      ? 'Your guns shoot sideways. Tap <b>PORT</b> (left side) or <b>STBD</b> (right side) to fire. Aim at open water for now.'
      : `Your guns shoot sideways. Press ${act('ship.port')} (left side) or ${act('ship.starboard')} (right side) to fire. ${act('ship.bow')} fires the bow gun.`,
    targets: (c) => (c.touch ? [{ sel: '.ahoy-touch [data-tc="port"]', label: 'TAP' }, { sel: '.ahoy-touch [data-tc="starboard"]', label: 'TAP' }]
      : [{ sel: '.btn-fire[data-side="port"]', label: 'Q' }, { sel: '.btn-fire[data-side="starboard"]', label: 'E' }]),
    done: (_c, f) => f.fired,
  },
  {
    id: 'autofire', where: 'sea', title: 'Auto-fire',
    text: (c) => `When <b>AUTO is ON</b>, your NPC sailors fire at enemies in range by themselves. ${c.touch ? 'Tap it' : `Press ${act('ship.autofire')}`} to switch it off or on. Leave it on for now.`,
    targets: (c) => (c.touch ? [{ sel: '.ahoy-touch [data-tc="autoFire"]', label: 'AUTO' }] : [{ sel: '.hud-autofire', label: 'G' }]),
    next: 'Got it',
  },
  {
    id: 'slow', where: 'sea', title: 'Slow down',
    text: (c) => c.touch
      ? 'Fishing only works when the ship is slow. Tap <b>−</b> until the sail is down (SAIL 0).'
      : `Fishing only works when the ship is slow. Press ${act('move.back')} until the sail is down.`,
    targets: (c) => [sailKey(c, false)],
    done: (c) => !!c.ship && c.ship.sail === 0 && Math.abs(c.ship.speed) < FISHING.maxSpeed,
  },
  {
    id: 'fish', where: 'sea', title: 'Catch a fish',
    text: (c) => (c.you?.station === 'fishing'
      ? 'Your line is out! Keep the ship slow and <b>wait for a bite</b>. Fish feed your crew and can be sold.'
      : `The buttons along the bottom are <b>crew stations</b> — where you work on the ship. ${tap(c)} the <b>hook</b> to go fishing.`),
    targets: (c) => (c.you?.station === 'fishing' ? [] : [station('fishing', '5', c)]),
    done: (_c, f) => f.caught,
    next: 'Skip this step',
  },
  {
    id: 'helm', where: 'sea', title: 'Back to the wheel',
    text: (c) => `You can only steer from the helm. ${tap(c)} the <b>wheel</b> station to take it again.`,
    targets: (c) => [station('helm', '1', c)],
    done: (c) => c.you?.station === 'helm',
  },
  {
    id: 'map', where: 'sea', title: 'Read the map',
    text: (c) => (mapNeedsOpening()
      ? `${tap(c)} <b>MAP</b> to see the sea around you.`
      : 'You are the <b>white arrow</b>. <b>Gold coins</b> are merchants, the circle in your colour is your harbour, and <b>dashed teal circles</b> are extraction points.'),
    targets: () => (mapNeedsOpening() ? [{ sel: '.tool-map' }] : [{ sel: '.map-panel' }]),
    next: () => (mapNeedsOpening() ? null : 'Got it'),
  },
  {
    id: 'cargo', where: 'sea', title: 'Your cargo hold',
    text: (c) => (cargoNeedsOpening()
      ? `${tap(c)} <b>CARGO</b> to look in your hold.`
      : 'Everything you collect goes here. <b>Bank now</b> is the gold you get if you make it home — if you sink, most of it is lost.'),
    targets: () => (cargoNeedsOpening() ? [{ sel: '.dock-cargo' }] : [{ sel: '.cargo-panel' }]),
    next: () => (cargoNeedsOpening() ? null : 'Got it'),
  },
  {
    id: 'repairs', where: 'sea', title: 'Keep her afloat',
    text: (c) => `Cannonballs make holes and water comes in. Use <b>REPAIRS</b>${c.touch ? '' : ` (${act('ship.repair')})`}, or work the <b>hammer</b> (repair) and <b>bucket</b> (bail) stations.`,
    targets: (c) => [{ sel: '.hud-compact .dock-repairs' }, { sel: '.hud-roomy .hud-repairs' }, station('repair', '3', c), station('bail', '4', c)],
    next: 'Got it',
  },
  {
    id: 'merchant', where: 'sea', title: 'Visit a merchant',
    text: (c) => (c.you?.nearMerchantId
      ? `You’re next to a merchant. ${c.touch ? 'The trade window opens by itself.' : `Press ${act('ship.trade')} if the trade window is closed.`}`
      : 'Raise the sail and steer toward a <b>gold coin</b> on the map (a ship with white sails). The trade window opens when you get close.'),
    targets: (c) => (mapNeedsOpening() ? [{ sel: '.tool-map' }] : c.ship && c.ship.sail === 0 ? [sailKey(c, true)] : []),
    done: () => visibleSel('.trade[role="dialog"]:not([hidden])'),
    next: 'Skip this step',
  },
  {
    id: 'buy', where: 'sea', title: 'Buy food',
    text: (c) => `A hungry crew sails and works slowly. ${tap(c)} <b>Buy</b> next to <b>Food</b>. (No gold yet? Sell some cargo on the Sell tab, or skip.)`,
    targets: () => [{ sel: '.trade [data-item="food"] .trade-act' }],
    done: (_c, f) => f.bought,
    next: 'Skip this step',
  },
  {
    id: 'extract', where: 'sea', title: 'Bring your loot home',
    text: (c) => {
      if (!c.you?.inExtractZone) return 'Loot only counts once it’s banked. Sail to <b>your harbour</b> (your colour on the map) or a <b>teal extraction circle</b>.';
      if (c.ship && Math.abs(c.ship.speed) >= EXTRACTION.maxSpeed) return c.touch ? 'Safe waters! Tap <b>−</b> to lower the sail and slow down.' : `Safe waters! Press ${act('move.back')} to slow down.`;
      return `${tap(c)} <b>Extract</b>${c.touch ? '' : ` (${act('ship.extract')})`} to bank everything you carry.`;
    },
    targets: (c) => {
      if (!c.you?.inExtractZone) return mapNeedsOpening() ? [{ sel: '.tool-map' }] : c.ship && c.ship.sail === 0 ? [sailKey(c, true)] : [];
      if (c.ship && Math.abs(c.ship.speed) >= EXTRACTION.maxSpeed) return [sailKey(c, false)];
      return [{ sel: '.btn-extract', label: c.touch ? 'TAP' : 'X' }];
    },
    done: (c) => !c.sea && c.store.lastVoyage?.outcome === 'extracted',
  },
  {
    id: 'finish', where: 'lobby', title: 'Haul banked — well sailed!',
    text: () => 'That’s the whole loop: <b>sail out, collect loot, bring it home</b>. Spend gold in the <b>Shipyard</b> on bigger ships. Next: save your progress with a free account and learn to hire <b>NPC sailors</b> — both guides are in <b>How to play</b>.',
    next: 'Finish',
  },
];

// ───────── NPC crew guide ─────────

const npcPopOpen = () => visibleSel('.npc-pop');
const crewPanelOpen = () => visibleSel('.hud-panel[data-panel="crew"].is-open') || visibleSel('.btn-npc');
const hireValue = () => {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('.npc-hire .stepper-value'))) if (isVisible(el)) return Number(el.textContent) || 0;
  return 0;
};
const hireBlocked = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.npc-hire button[aria-label="More NPC sailors"]')).some((b) => isVisible(b) && b.disabled);
const isCaptain = (c: Ctx) => !!c.you && (c.you.ship.crew.find((m) => m.playerId === c.store.playerId)?.isCaptain ?? c.you.ship.crew.length <= 1);
const npcAboard = (c: Ctx) => c.you?.ship.npcCrew ?? 0;
const NPC_ROWS = ['cannons', 'repair', 'bail', 'fishing'] as const;
const NPC_ROW_LABEL: Record<(typeof NPC_ROWS)[number], string> = { cannons: 'Cannons', repair: 'Repair', bail: 'Bail', fishing: 'Fishing' };
/** First NPC row whose + (or −) button can be pressed right now, preferring Cannons. */
function npcRowWith(sign: 'More' | 'Fewer'): (typeof NPC_ROWS)[number] | null {
  for (const st of NPC_ROWS) {
    const b = document.querySelector<HTMLButtonElement>(`.npc-pop .npc-row.st-${st} button[aria-label^="${sign}"]`);
    if (b && !b.disabled && isVisible(b)) return st;
  }
  return null;
}
const pct = Math.round(NPC_CREW.efficiency * 100);

export const CREW_STEPS: Step[] = [
  {
    id: 'crew-intro', where: 'any', title: 'NPC sailors',
    text: () => `NPC sailors are hired hands. They work stations for you — <b>fire the cannons, patch holes, bail water and fish</b> — at about ${pct}% of a player’s speed. They also eat your food.`,
    next: 'Show me',
  },
  {
    id: 'crew-shipyard', where: 'lobby', title: 'Open the Shipyard',
    text: (c) => `Sailors are hired for one voyage, before you launch. ${tap(c)} <b>Shipyard</b>.`,
    targets: () => [{ sel: '.lobby-mode[data-panel="ships"]' }],
    done: () => !!document.querySelector('.npc-hire') && visibleSel('.lobby-mode[data-panel="ships"][aria-expanded="true"]'),
    skipIf: (c) => c.sea,
  },
  {
    id: 'crew-hire', where: 'lobby', title: 'Hire sailors',
    text: (c) => (hireBlocked() && hireValue() === 0
      ? `Each sailor costs <b>${NPC_CREW.hireCost} banked gold</b> and you don’t have enough yet. Bank some loot first, then come back.`
      : `${tap(c)} <b>+</b> next to <b>NPC sailors</b> on your ship. Each costs <b>${NPC_CREW.hireCost} gold</b> for one voyage; bigger ships take more.`),
    targets: () => [{ sel: '.npc-hire button[aria-label="More NPC sailors"]', label: 'ADD', scroll: true }],
    done: () => hireValue() > 0,
    next: () => (hireBlocked() && hireValue() === 0 ? 'Skip' : null),
    skipIf: (c) => c.sea,
  },
  {
    id: 'crew-launch', where: 'lobby', title: 'Launch with your crew',
    text: (c) => `The price is paid when you launch. ${tap(c)} <b>Launch</b> — your sailors come aboard with you.`,
    targets: () => (document.querySelector('.launch-with-crew') ? [{ sel: '.launch-with-crew', scroll: true }] : [{ sel: '.lobby-cta-btn' }]),
    done: (c) => c.sea && !!c.you,
    skipIf: (c) => c.sea,
  },
  {
    id: 'crew-view', where: 'sea', title: 'See who is aboard',
    text: (c) => (crewPanelOpen()
      ? 'This is your crew. <b>Players</b> are listed first (the anchor marks the captain) with the job they are doing; your <b>NPC sailors</b> are below with their jobs.'
      : `${tap(c)} <b>CREW</b> to see everyone aboard your ship.`),
    targets: () => (crewPanelOpen() ? [{ sel: '.crew-panel .panel-body', label: 'HERE', scroll: true }] : [{ sel: '.tool-npc' }]),
    next: () => (crewPanelOpen() ? 'Next' : null),
    done: () => npcPopOpen(),
  },
  {
    id: 'crew-players', where: 'sea', title: 'Players pick their own job',
    text: (c) => `Each player chooses their job with the <b>station buttons</b> along the bottom: wheel = helm, cannon, hammer = repair, bucket = bail, hook = fishing${c.touch ? '' : ` (${kbd('1')}–${kbd('5')})`}. Tap another station any time to switch.`,
    targets: () => [{ sel: '.station-bar', label: 'HERE' }],
    next: 'Next',
    done: () => npcPopOpen(),
  },
  {
    id: 'crew-open', where: 'sea', title: 'Open the NPC crew panel',
    text: (c) => (crewPanelOpen()
      ? `The captain gives the NPC sailors their jobs. ${tap(c)} <b>NPC crew</b>${c.touch ? '' : ` (or press ${act('ship.crew')})`}.`
      : `${tap(c)} <b>CREW</b>${c.touch ? '' : ` (or press ${act('ship.crew')} for NPC orders)`}.`),
    targets: (c) => (crewPanelOpen() ? [{ sel: '.btn-npc', label: c.touch ? 'TAP' : 'N', scroll: true }] : [{ sel: '.tool-npc' }]),
    done: () => npcPopOpen(),
  },
  {
    id: 'crew-assign', where: 'sea', title: 'Give them a job',
    text: (c) => (npcAboard(c) === 0
      ? 'You have no NPC sailors on this voyage. Hire them in the <b>Shipyard</b> before your next launch.'
      : !isCaptain(c) ? 'Only the <b>captain</b> can give NPC sailors orders — you can watch where they work here.'
      : npcRowWith('More') ? `Each row is a job. ${tap(c)} <b>+</b> on <b>${NPC_ROW_LABEL[npcRowWith('More')!]}</b> to send an idle sailor there.`
      : `All your sailors already have a job. ${tap(c)} <b>−</b> on <b>${NPC_ROW_LABEL[npcRowWith('Fewer') ?? 'cannons']}</b> to free one — then you can give them another job with <b>+</b>.`),
    targets: (c) => {
      if (npcAboard(c) === 0 || !isCaptain(c)) return [];
      const more = npcRowWith('More'), fewer = npcRowWith('Fewer');
      if (more) return [{ sel: `.npc-pop .npc-row.st-${more} button[aria-label^="More"]`, label: 'ADD' }];
      return fewer ? [{ sel: `.npc-pop .npc-row.st-${fewer} button[aria-label^="Fewer"]`, label: 'FREE' }] : [];
    },
    // Done once the captain changed any job (the server confirms it in the next snapshot).
    done: (c, f) => {
      const now = JSON.stringify(c.you?.ship.npcAssignments ?? {});
      f.assignBase ??= now;
      return now !== f.assignBase;
    },
    next: (c) => (npcAboard(c) === 0 || !isCaptain(c) ? 'Next' : null),
  },
  {
    id: 'crew-roles', where: 'sea', title: 'What each job does',
    text: () => '<b>Cannons</b>: load and fire the guns — faster reloads, and they shoot enemies by themselves. <b>Repair</b>: patch holes and clear sabotage. <b>Bail</b>: pump water out so you don’t sink. <b>Fishing</b>: catch food while the ship is slow. Sailors with no job stand <b>idle</b>. Use <b>−</b> to take a sailor off a job, then <b>+</b> to reassign them.',
    targets: () => [{ sel: '.npc-pop .npc-rows' }],
    next: 'Got it',
  },
  {
    id: 'crew-autofire', where: 'sea', title: 'Gunners need AUTO on',
    text: (c) => `Sailors on Cannons only shoot while <b>AUTO</b> fire is ON${c.touch ? '' : ` (${act('ship.autofire')})`}. Switch it off when you want to hold fire.`,
    targets: (c) => (c.touch ? [{ sel: '.ahoy-touch [data-tc="autoFire"]', label: 'AUTO' }] : [{ sel: '.hud-autofire', label: 'G' }]),
    next: 'Got it',
  },
  {
    id: 'crew-finish', where: 'any', title: 'Your crew, your orders',
    text: () => 'Change jobs any time. <b>Under fire?</b> Move sailors to Repair and Bail. <b>Quiet waters?</b> Put them on Fishing. You can replay this guide from <b>How to play</b> or the NPC crew panel.',
    next: 'Finish',
  },
];

// ───────── Account guide ─────────

const acctVisible = () => !!document.querySelector('.account-section') && visibleSel('.lobby-sheet');
const signedIn = (c: Ctx) => !!c.store.profile?.account;
const field = (ac: string, n = 0): HTMLInputElement | null =>
  Array.from(document.querySelectorAll<HTMLInputElement>(`.account-section .acct-form:not([hidden]) input[autocomplete="${ac}"]`))[n] ?? null;
const regTabActive = () => !!document.querySelector('.account-section .acct-form:not([hidden]) input[autocomplete="new-password"]');
const REG = '.account-section .acct-form:not([hidden])';

export const ACCOUNT_STEPS: Step[] = [
  {
    id: 'acct-intro', where: 'lobby', title: 'Your captain’s account',
    text: (c) => (signedIn(c)
      ? `You already have an account: <b>${esc(c.store.profile?.account ?? '')}</b>. This guide shows where it lives and how to log in on another device.`
      : 'Right now you play as a <b>guest</b>: your gold, ships and progress live only in this browser. A free account keeps them safe and lets you play on <b>any device</b>. It takes a minute.'),
    next: 'Show me',
  },
  {
    id: 'acct-open', where: 'lobby', title: 'Open your captain page',
    text: (c) => `${tap(c)} the <b>captain</b> button (the person icon) to open your captain page.`,
    targets: () => [{ sel: '.lobby-profile' }],
    done: () => acctVisible() || visibleSel('.lobby-profile.is-active'),
  },
  {
    id: 'acct-tab', where: 'lobby', title: 'Choose Register',
    text: (c) => `Scroll to <b>Account</b>. ${tap(c)} the <b>Register</b> tab.`,
    targets: () => [{ sel: '.account-section .acct-tabs .tab:first-child', scroll: true }],
    done: () => regTabActive(),
    skipIf: (c) => signedIn(c),
  },
  {
    id: 'acct-user', where: 'lobby', title: 'Pick a username',
    text: () => 'Type a <b>username</b>: 3–16 letters, numbers or _ (for example <b>Rook_42</b>). It’s the name you log in with.',
    targets: () => [{ sel: `${REG} input[autocomplete="username"]`, label: 'TYPE', scroll: true }],
    done: () => { const v = field('username')?.value.trim() ?? ''; return v.length > 0 && !validateUsername(v) && document.activeElement !== field('username'); },
    next: () => { const v = field('username')?.value.trim() ?? ''; return v.length > 0 && !validateUsername(v) ? 'Next' : null; },
    skipIf: (c) => signedIn(c),
  },
  {
    id: 'acct-pass', where: 'lobby', title: 'Choose a password',
    text: () => 'Type a <b>password</b> of at least 6 characters. Pick one you don’t use anywhere else.',
    targets: () => [{ sel: `${REG} .acct-field:nth-of-type(2) input`, label: 'TYPE', scroll: true }],
    done: () => { const v = field('new-password')?.value ?? ''; return !!v && !validatePassword(v) && document.activeElement !== field('new-password'); },
    next: () => { const v = field('new-password')?.value ?? ''; return !!v && !validatePassword(v) ? 'Next' : null; },
    skipIf: (c) => signedIn(c),
  },
  {
    id: 'acct-confirm', where: 'lobby', title: 'Type it again',
    text: () => 'Type the same password in <b>Confirm password</b>, so we know there’s no typo.',
    targets: () => [{ sel: `${REG} .acct-field:nth-of-type(3) input`, label: 'TYPE', scroll: true }],
    done: () => { const a = field('new-password', 0)?.value ?? '', b = field('new-password', 1)?.value ?? ''; return !!b && a === b && document.activeElement !== field('new-password', 1); },
    next: () => { const a = field('new-password', 0)?.value ?? '', b = field('new-password', 1)?.value ?? ''; return !!b && a === b ? 'Next' : null; },
    skipIf: (c) => signedIn(c),
  },
  {
    id: 'acct-create', where: 'lobby', title: 'Create your account',
    text: (c) => `${tap(c)} <b>Create account</b>. Everything you have so far moves into it. If a red message appears, fix what it says and try again.`,
    targets: () => [{ sel: `${REG} button[type="submit"]`, scroll: true }],
    done: (c) => signedIn(c),
    skipIf: (c) => signedIn(c),
  },
  {
    id: 'acct-login', where: 'lobby', title: 'Logging in later',
    text: () => 'Done — it says <b>Signed in as</b> your name. On another phone or computer: open the captain page → <b>Account</b> → <b>Log in</b> tab, type the same username and password, and tap <b>Log in</b>. Your progress follows you.',
    targets: () => [{ sel: '.account-section .acct-signed', scroll: true }],
    next: 'Got it',
  },
  {
    id: 'acct-finish', where: 'any', title: 'You’re all set',
    text: () => 'Your account saves automatically. <b>Log out</b> is on the same page if you share this device. Replay this guide any time from <b>How to play</b>.',
    next: 'Finish',
  },
];

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
}

const GUIDES: Record<GuideId, { steps: Step[]; label: string; storage: string }> = {
  voyage: { steps: STEPS, label: 'FIRST VOYAGE GUIDE', storage: 'ahoy.tutorial.v2' },
  crew: { steps: CREW_STEPS, label: 'NPC CREW GUIDE', storage: 'ahoy.guide.crew.v1' },
  account: { steps: ACCOUNT_STEPS, label: 'ACCOUNT GUIDE', storage: 'ahoy.guide.account.v1' },
};

type Status = 'active' | 'skipped' | 'done';
interface Progress { step: string; status: Status; pendingDone: boolean }
/** Things the card should not cover besides the highlighted buttons: controls first, then open panels. */
const CONTROLS = ['.ahoy-touch .tc', '.station-bar', '.action-col', '.hud-dock', '.hud-tools', '.lobby-top', '.lobby-dock', '.lobby-modes',
  '.lobby-tile', '.lobby-cta', '.hud-context-actions', '.modal-backdrop:not([hidden]) .modal-card'];
const PANELS = ['.trade:not([hidden])', '.hud-panel.is-open', '.lobby-sheet', '.popover:not([hidden])', '.boarding:not([hidden])'];
const TOP_BARS = ['.hud-dock', '.hud-tools', '.lobby-top'];

export function createTutorial(root: HTMLElement, store: Store, net: Connection): void {
  root.classList.add('ahoy-guide');
  let identity: string | null = null, disposed = false;
  /** Saved progress per guide; the crew guide, when active, takes the card over (the voyage guide waits). */
  const runs: Record<GuideId, Progress | null> = { voyage: null, crew: null, account: null };
  const activeId = (): GuideId | null => (['account', 'crew', 'voyage'] as const).find((g) => runs[g]?.status === 'active') ?? null;
  let flags: Flags = { fired: false, caught: false, bought: false };
  let seenToasts = new Set(store.toasts), sendAt = -Infinity, cardKey = '', timer = 0;
  let currentTargets: Target[] = [], scrolledAt = 0, infoStep = false;
  const rings: HTMLElement[] = [];

  const card = document.createElement('section');
  card.className = 'guide-card';
  card.tabIndex = -1;
  card.setAttribute('aria-label', 'Voyage guide');
  card.innerHTML = '<div class="guide-top"><span class="guide-count"></span><button class="guide-skip" data-action="skip" type="button">Skip tutorial</button></div>'
    + '<div class="guide-bar"><i></i></div><h2 aria-live="polite"></h2><p class="guide-text"></p><div class="guide-actions"></div>';
  const countEl = card.querySelector<HTMLElement>('.guide-count')!, barEl = card.querySelector<HTMLElement>('.guide-bar i')!;
  const titleEl = card.querySelector('h2')!, textEl = card.querySelector<HTMLElement>('.guide-text')!;
  const actionsEl = card.querySelector<HTMLElement>('.guide-actions')!;
  const skipEl = card.querySelector<HTMLElement>('.guide-skip')!;
  card.hidden = true;
  root.append(card);

  const key = (g: GuideId) => `${GUIDES[g].storage}:${identity}`;
  function save(g: GuideId) { const r = runs[g]; if (identity && r) try { localStorage.setItem(key(g), JSON.stringify(r)); } catch { /* private mode */ } }
  function resetFlags() { flags = { fired: false, caught: false, bought: false }; headingRef = null; seenToasts = new Set(store.toasts); }
  function stepIndex(g: GuideId): number { return Math.max(0, GUIDES[g].steps.findIndex((s) => s.id === runs[g]?.step)); }

  function load() {
    identity = store.playerId; resetFlags();
    for (const g of Object.keys(GUIDES) as GuideId[]) {
      runs[g] = null;
      try {
        const v = JSON.parse(localStorage.getItem(key(g)) ?? 'null') as Progress | null;
        if (v && GUIDES[g].steps.some((s) => s.id === v.step) && ['active', 'skipped', 'done'].includes(v.status)) runs[g] = { step: v.step, status: v.status, pendingDone: v.pendingDone === true };
      } catch { /* invalid or unavailable storage */ }
    }
    // A brand-new captain starts at the welcome card automatically.
    if (!runs.voyage && store.profile && !store.profile.tutorialDone && !store.settings.tutorialPromptDismissed) {
      runs.voyage = { step: 'welcome', status: 'active', pendingDone: false };
      save('voyage');
    }
    cardKey = '';
  }
  /** The server keeps "first voyage guide finished" on the profile (voyage guide only). */
  function reportDone() {
    const r = runs.voyage;
    if (!r?.pendingDone) return;
    if (store.profile?.tutorialDone) { r.pendingDone = false; save('voyage'); return; }
    if (store.status === 'connected' && performance.now() - sendAt > 2000) { sendAt = performance.now(); net.send({ t: 'tutorial_done' }); }
  }
  function end(g: GuideId, status: 'skipped' | 'done') {
    runs[g] = { step: runs[g]?.step ?? GUIDES[g].steps[0].id, status, pendingDone: g === 'voyage' };
    save(g);
    if (g === 'voyage') { store.updateSettings({ tutorialPromptDismissed: true }); reportDone(); }
    resetFlags(); cardKey = ''; update();
  }
  function advance(g: GuideId) {
    const r = runs[g];
    if (!r) return;
    const steps = GUIDES[g].steps, i = stepIndex(g);
    if (i >= steps.length - 1) { end(g, 'done'); return; }
    r.step = steps[i + 1].id; resetFlags(); save(g); cardKey = '';
  }
  function start(g: GuideId) {
    runs[g] = { step: GUIDES[g].steps[0].id, status: 'active', pendingDone: runs[g]?.pendingDone ?? false };
    resetFlags(); save(g); cardKey = ''; update();
  }

  function ctx(): Ctx {
    const sea = store.mode === 'sea';
    const you = sea ? store.snapshot?.you ?? null : null;
    const ship = you ? store.snapshot?.ships.find((s) => s.id === you.shipId) ?? null : null;
    return { store, you, ship, touch: document.documentElement.dataset.touchControls === 'on', sea };
  }

  /** What to show right now: the step itself, or a detour (voyage ended, overboard, reconnecting). */
  function view(c: Ctx, step: Step): { title: string; text: string; targets: Target[]; next: string | null } {
    if (store.status !== 'connected') return { title: step.title, text: 'Connection lost — reconnecting. Your progress is saved.', targets: [], next: null };
    if (step.where === 'lobby' && c.sea) return { title: step.title, text: 'Finish this voyage first — this part of the guide happens in the harbour.', targets: [], next: null };
    if (step.where === 'sea' && !c.sea) {
      return { title: 'Set sail again', text: `Your voyage ended, but the lesson isn’t over. ${tap(c)} <b>Launch</b> to carry on.`, targets: [{ sel: '.lobby-cta-btn' }], next: null };
    }
    if (step.where === 'sea' && c.you?.swimmer) {
      return {
        title: 'Man overboard!',
        text: c.touch ? 'You’re in the water. Tap <b>BACK</b> to swim to your ship.' : `You’re in the water. Press ${act('water.return')} to swim back to your ship.`,
        targets: c.touch ? [{ sel: '.ahoy-touch [data-tc="return"]', label: 'TAP' }] : [], next: null,
      };
    }
    const next = typeof step.next === 'function' ? step.next(c) : step.next ?? null;
    return { title: step.title, text: step.text(c), targets: step.targets?.(c) ?? [], next };
  }

  function observe() {
    if (disposed) return;
    if (!store.playerId || !store.profile) { hide(); return; }
    if (identity !== store.playerId) load();
    reportDone();
    const g = activeId();
    if (g) {
      for (const t of store.toasts) if (!seenToasts.has(t) && t.kind === 'good' && /^Bought \d+ (food|ammo)\b/i.test(t.text)) flags.bought = true;
      seenToasts = new Set(store.toasts);
      // Move past every step that is already satisfied (e.g. a faction chosen before the guide started) or that does
      // not apply here (the crew guide's harbour steps when it starts at sea).
      for (let guard = 0; guard < 6 && runs[g]?.status === 'active'; guard++) {
        const step = GUIDES[g].steps[stepIndex(g)], c = ctx();
        if (!step.skipIf?.(c) && (!step.done || !step.done(c, flags))) break;
        advance(g);
      }
    }
    update();
  }

  function onEvent(e: GameEvent) {
    if (!activeId()) return;
    const you = store.snapshot?.you;
    if (e.e === 'cannon_fired' && e.shipId === you?.shipId) flags.fired = true;
    if (e.e === 'fish_caught' && e.shipId === you?.shipId) flags.caught = true;
  }

  function hide() {
    card.hidden = true;
    for (const r of rings) r.hidden = true;
    if (timer) { clearTimeout(timer); timer = 0; }
  }

  /** Re-render the card when its content changes; the rings follow their targets ~8×/s (frame()). */
  function update() {
    const g = activeId();
    if (!g || !store.profile) { hide(); return; }
    const steps = GUIDES[g].steps;
    const c = ctx(), i = stepIndex(g), step = steps[i], v = view(c, step);
    const k = `${g}|${step.id}|${v.title}|${v.text}|${v.next}`;
    if (k !== cardKey) {
      cardKey = k;
      const focused = root.contains(document.activeElement);
      countEl.textContent = g === 'voyage' && i === 0 ? GUIDES[g].label : g === 'voyage' ? `STEP ${i} OF ${steps.length - 1}` : `${GUIDES[g].label} · ${i + 1} / ${steps.length}`;
      barEl.style.width = `${Math.round((g === 'voyage' ? i / (steps.length - 1) : (i + 1) / steps.length) * 100)}%`;
      skipEl.textContent = g === 'voyage' ? 'Skip tutorial' : 'Close guide';
      titleEl.textContent = v.title;
      textEl.innerHTML = v.text;
      actionsEl.replaceChildren();
      if (v.next) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.action = 'next';
        b.textContent = v.next;
        b.className = step.done ? 'guide-secondary' : 'guide-primary';
        actionsEl.append(b);
      }
      actionsEl.hidden = !v.next;
      card.hidden = false;
      card.dataset.step = step.id;
      card.dataset.guide = g;
      if (focused) card.focus({ preventScroll: true });
    }
    const changed = currentTargets.length !== v.targets.length || currentTargets.some((t, n) => t.sel !== v.targets[n].sel);
    currentTargets = v.targets;
    infoStep = !step.done;
    // A new step / new target: draw the rings and place the card now, not on the next tick.
    if (inFrame) return;
    if (changed && timer) { clearTimeout(timer); timer = 0; }
    if (!timer) timer = window.setTimeout(frame, 0);
  }

  /** Steps that watch the page itself (typed text, an opened panel) are re-checked here ~4×/s, not only on store updates. */
  let inFrame = false, tick = 0;
  function frame() {
    timer = 0;
    if (++tick % 2 === 0) { inFrame = true; try { observe(); } finally { inFrame = false; } }
    if (!activeId() || card.hidden) return;
    const modal = document.querySelector('.modal-backdrop:not([hidden])');
    const els: { el: HTMLElement; label?: string }[] = [];
    for (const t of currentTargets) {
      let found = Array.from(document.querySelectorAll<HTMLElement>(t.sel)).filter((el) => isVisible(el) && (!modal || modal.contains(el)));
      // Scrolled away inside a panel: bring it into view (retried at most once a second, e.g. while a sheet opens).
      if (!found.length && t.scroll && performance.now() - scrolledAt > 1000) {
        const el = document.querySelector<HTMLElement>(t.sel);
        if (el?.isConnected && !el.closest('[hidden]')) { scrolledAt = performance.now(); el.scrollIntoView({ block: 'center', inline: 'nearest' }); found = isVisible(el) ? [el] : []; }
      }
      for (const el of t.all ? found : found.slice(0, 1)) els.push({ el, label: t.label });
    }
    while (rings.length < els.length) {
      const r = document.createElement('div');
      r.className = 'guide-ring';
      r.innerHTML = '<span class="guide-tag"></span>';
      root.append(r);
      rings.push(r);
    }
    const touch = document.documentElement.dataset.touchControls === 'on';
    const boxes: DOMRect[] = [];
    rings.forEach((r, n) => {
      const t = els[n];
      if (!t) { r.hidden = true; return; }
      const b = t.el.getBoundingClientRect();
      boxes.push(b);
      const pad = 6;
      r.hidden = false;
      r.style.left = `${Math.round(b.left - pad)}px`;
      r.style.top = `${Math.round(b.top - pad)}px`;
      r.style.width = `${Math.round(b.width + pad * 2)}px`;
      r.style.height = `${Math.round(b.height + pad * 2)}px`;
      const round = parseFloat(getComputedStyle(t.el).borderTopLeftRadius) >= Math.min(b.width, b.height) / 2 - 1;
      r.style.borderRadius = round ? '50%' : '12px';
      const tag = r.firstElementChild as HTMLElement;
      // Informational steps point at things to look at, not to press.
      const label = t.label ?? (infoStep ? 'HERE' : touch ? 'TAP' : 'CLICK');
      if (tag.textContent !== label) tag.textContent = label;
      r.classList.toggle('tag-below', b.top < 46);
    });
    placeCard(boxes);
    timer = window.setTimeout(frame, 120);
  }

  /** Put the card where it covers no highlighted button, control or open panel. Tries a few widths and spots and keeps
   *  its place while that place stays clear, so it never jumps under a finger. Covering a highlighted button costs 100×,
   *  a control (touch buttons, stations, top bars, the lobby's main button) 10×, an open panel 1× (per px²). */
  let placeKey = '', placedAt = 0;
  function placeCard(targets: DOMRect[]) {
    const W = innerWidth, H = innerHeight;
    const controls: DOMRect[] = [], panels: DOMRect[] = [];
    for (const sel of CONTROLS) for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) if (isVisible(el)) controls.push(el.getBoundingClientRect());
    for (const sel of PANELS) for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) if (isVisible(el)) panels.push(el.getBoundingClientRect());
    let topClear = 10;
    for (const sel of TOP_BARS) for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) if (isVisible(el)) topClear = Math.max(topClear, el.getBoundingClientRect().bottom + 8);
    const area = (x: number, y: number, w: number, h: number, r: DOMRect) =>
      Math.max(0, Math.min(x + w, r.right + 6) - Math.max(x, r.left - 6)) * Math.max(0, Math.min(y + h, r.bottom + 6) - Math.max(y, r.top - 6));
    const score = (x: number, y: number, w: number, h: number) => (y < 0 || y + h > H ? 1e12 : 0)
      + targets.reduce((n, r) => n + area(x, y, w, h, r) * 100, 0)
      + controls.reduce((n, r) => n + area(x, y, w, h, r) * 10, 0)
      + panels.reduce((n, r) => n + area(x, y, w, h, r), 0);
    const cur = card.getBoundingClientRect();
    const now = performance.now();
    const key = `${cardKey}|${W}x${H}`;
    // Stay put while the current spot is clear, or after a recent move as long as it covers no highlighted button,
    // unless the step / screen changed.
    const coversTarget = targets.some((r) => area(cur.left, cur.top, cur.width, cur.height, r) > 0);
    if (placeKey === key && !coversTarget && (score(cur.left, cur.top, cur.width, cur.height) === 0 || now - placedAt < 1500)) return;
    let best: { x: number; y: number; w: number; s: number } | null = null;
    for (const w of [Math.min(380, W - 20), Math.min(320, W - 20), Math.min(270, W - 20)]) {
      if (card.style.width !== `${w}px`) card.style.width = `${w}px`;
      const h = card.offsetHeight;
      const cx = (W - w) / 2;
      const spots: [number, number][] = [
        [cx, topClear], [cx, topClear + (H - topClear - h) * 0.3], [cx, (H - h) / 2], [10, topClear], [W - w - 10, topClear],
        [10, (H - h) / 2], [W - w - 10, (H - h) / 2], [cx, H - h - 10],
      ];
      for (const [x, y] of spots) {
        const sc = score(x, y, w, h);
        if (!best || sc < best.s) best = { x, y, w, s: sc };
        if (sc === 0) break;
      }
      if (best && best.s === 0) break;
    }
    if (!best) return;
    card.style.width = `${best.w}px`;
    card.style.left = `${Math.round(best.x)}px`;
    card.style.top = `${Math.round(Math.max(0, Math.min(H - card.offsetHeight, best.y)))}px`;
    placeKey = key;
    placedAt = now;
  }

  function click(event: MouseEvent) {
    const action = (event.target as Element).closest<HTMLButtonElement>('button[data-action]')?.dataset.action;
    if (!action) return;
    const g = activeId();
    if (!g) return;
    if (action === 'skip') { end(g, 'skipped'); return; }
    if (action === 'next') { advance(g); observe(); }
  }
  function escape(event: KeyboardEvent) {
    // Scoped to the guide, preserving Esc in chat, trade and settings elsewhere.
    const g = activeId();
    if (g && event.key === 'Escape' && root.contains(document.activeElement) && !card.hidden) { event.preventDefault(); event.stopPropagation(); end(g, 'skipped'); }
  }
  const onStart = (e: Event) => {
    const g = (e as CustomEvent<{ guide?: GuideId } | null>).detail?.guide;
    start(g === 'crew' || g === 'account' ? g : 'voyage');
  };
  root.addEventListener('click', click); root.addEventListener('keydown', escape);
  window.addEventListener(GUIDE_START_EVENT, onStart);
  const unsubscribe = store.subscribe(observe), unsubscribeEvents = store.onEvent(onEvent);
  observe();
  function dispose() {
    disposed = true; unsubscribe(); unsubscribeEvents(); hide();
    root.removeEventListener('click', click); root.removeEventListener('keydown', escape);
    window.removeEventListener(GUIDE_START_EVENT, onStart); root.replaceChildren();
  }
  if (import.meta.hot) import.meta.hot.dispose(dispose);
}
