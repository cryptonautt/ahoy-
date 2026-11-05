// Store-observed guide; never sends sailing/combat/trade intents or binds game keys.
// UI seam: TradeWindow's existing accessible dialog exposes open/closed state;
// successful purchases are server trade_result messages mirrored as good toasts.
import type { GameEvent } from '@ahoy/shared';
import type { Connection } from '../net/connection';
import type { Store } from '../state/store';
import './tutorial.css';

const STEPS = [
  ['faction', 'Choose your colours', 'Pledge to a faction in the lobby, then confirm Join. Your faction stays with you for this war.'],
  ['launch', 'Take the helm', 'Launch your Light Skiff. Keep some banked gold for supplies; NPC sailors are optional.'],
  ['sail', 'Catch the wind', 'At the helm, press W to raise sail. S lowers it. Watch your sail setting and speed change.'],
  ['steer', 'Make a gentle turn', 'Hold A or D while sailing. Watch your bow turn, then release. Use the helm station (1) if you left it.'],
  ['fire', 'Try a broadside', 'Press Q or E to fire port or starboard. Aim into open water, away from other ships. Each cannonball uses ammo.'],
  ['fish', 'Catch your first fish', 'Lower sail with S and slow down first. Press 5 for fishing and wait for a catch. Food stores fill before fish go into cargo.'],
  ['merchant', 'Find a friendly merchant', 'Return to helm (1). Look for white sails and gold merchant marks on the minimap. Sail close; trade opens automatically, or toggle it with T.'],
  ['supplies', 'Buy provisions', 'In trade, buy food or ammo. If your purse is empty, sell cargo first; a wreck can supply trade goods. A full magazine needs no refill.'],
  ['hunger', 'Keep an eye on the crew', 'Watch hunger and food in your HUD for a few seconds. Food is eaten automatically as hunger rises. A hungry crew sails and works more slowly.'],
  ['overboard', 'Optional: take a swim', 'Only try this near an NPC smuggler. Stop your ship, then press F to jump. Swimmers have little health and lose health in the water. You can head home instead.'],
  ['board', 'Optional: climb an NPC hull', 'Swim close to an NPC smuggler. Press F when climbing is available and wait to get aboard. Avoid player ships during your first lesson.'],
  ['steal', 'Optional: take a small haul', 'Use the boarding panel to steal available cargo from the NPC. Wait for loot to appear in your carried hold. You must bring it back to keep it.'],
  ['return', 'Back aboard', 'Press R to return to your ship. Stay close: water exposure and cannon fire can kill swimmers. Wait until you are aboard again.'],
  ['extract', 'Bring it home', 'Sail into your own faction harbour. Lower sail with S, slow down, then press X to extract. Only extracted cargo is safely banked.'],
] as const;
type Status = 'active' | 'paused' | 'skipped' | 'done';
interface Progress { step: number; status: Status; pendingDone: boolean }
const SAFETY = 'Beginner tip: this is the shared ocean, not a protected training area. Avoid fights, carry a small haul and bank it early. Repair holes and bail water before chasing more loot.';

export function createTutorial(root: HTMLElement, store: Store, net: Connection): void {
  root.classList.add('ahoy-guide');
  let identity: string | null = null, progress: Progress | null = null, renderKey = '', disposed = false;
  let baselineHeading: number | null = null, baselineHunger: number | null = null, hungerAt = 0;
  let observedShip: string | null = null, bought = false, caught = false, fired = false, stolen = false;
  let lastVoyage = store.lastVoyage, sendAt = -Infinity;
  let seenToasts = new Set(store.toasts);
  const key = () => `ahoy.tutorial.v1:${identity}`;
  function save() { if (identity && progress) try { localStorage.setItem(key(), JSON.stringify(progress)); } catch { /* private mode */ } }
  function resetEvidence() {
    baselineHeading = null; baselineHunger = null; hungerAt = 0;
    bought = caught = fired = stolen = false; seenToasts = new Set(store.toasts);
  }
  function load() {
    identity = store.playerId; progress = null; observedShip = null; sendAt = -Infinity; resetEvidence();
    lastVoyage = store.lastVoyage;
    try {
      const value = JSON.parse(localStorage.getItem(key()) ?? 'null') as Progress | null;
      if (value && Number.isInteger(value.step) && value.step >= 0 && value.step < STEPS.length && ['active', 'paused', 'skipped', 'done'].includes(value.status)) {
        progress = { step: value.step, status: value.status === 'active' ? 'paused' : value.status, pendingDone: value.pendingDone === true };
      }
    } catch { /* invalid or unavailable storage */ }
    renderKey = '';
  }
  function reportDone() {
    if (!progress?.pendingDone) return;
    if (store.profile?.tutorialDone) { progress.pendingDone = false; save(); return; }
    if (store.status === 'connected' && performance.now() - sendAt > 2000) { sendAt = performance.now(); net.send({ t: 'tutorial_done' }); }
  }
  function end(status: 'skipped' | 'done') {
    progress = { step: progress?.step ?? 0, status, pendingDone: true }; save();
    store.updateSettings({ tutorialPromptDismissed: true }); reportDone(); render();
  }
  function advance() {
    if (!progress) return;
    if (progress.step === STEPS.length - 1) { end('done'); return; }
    progress.step++; resetEvidence(); save();
  }
  function observe() {
    if (disposed || !store.playerId || !store.profile) { root.replaceChildren(); renderKey = ''; return; }
    if (identity !== store.playerId) load();
    reportDone();
    const you = store.snapshot?.you, ship = store.snapshot?.ships.find(s => s.id === you?.shipId);
    const nextShip = you?.shipId ?? null;
    if (nextShip && nextShip !== observedShip) { observedShip = nextShip; resetEvidence(); }
    const active = progress?.status === 'active';
    if (active && progress) {
      for (const toast of store.toasts) if (!seenToasts.has(toast) && toast.kind === 'good' && /^Bought \d+ (food|ammo)\b/i.test(toast.text)) bought = true;
      seenToasts = new Set(store.toasts);
      const step = STEPS[progress.step][0];
      let complete = false;
      if (step === 'faction') complete = !!store.profile.faction;
      if (step === 'launch') complete = store.mode === 'sea' && !!you;
      if (step === 'sail') complete = !!ship && ship.sail > 0 && ship.speed > 0.5;
      if (step === 'steer' && ship && you?.station === 'helm') {
        baselineHeading ??= ship.heading;
        complete = ship.sail > 0 && Math.abs(Math.atan2(Math.sin(ship.heading - baselineHeading), Math.cos(ship.heading - baselineHeading))) > 0.12;
      }
      if (step === 'fire') complete = fired;
      if (step === 'fish') complete = caught && you?.station === 'fishing';
      if (step === 'merchant') complete = !!you?.nearMerchantId && !!document.querySelector('.trade[role="dialog"]:not([hidden])');
      if (step === 'supplies') complete = bought;
      if (step === 'hunger' && you && store.snapshot) {
        if (baselineHunger === null) { baselineHunger = you.ship.hunger; hungerAt = store.snapshot.serverTime; }
        complete = store.snapshot.serverTime - hungerAt >= 4000 && Math.abs(you.ship.hunger - baselineHunger) >= 0.1;
      }
      if (step === 'overboard') complete = !!you?.swimmer && you.swimmer.hp > 0;
      if (step === 'board') complete = you?.swimmer?.phase === 'boarding' && store.snapshot?.ships.some(s => s.id === you.swimmer?.targetShipId && s.isNpc) === true;
      if (step === 'steal') complete = stolen;
      if (step === 'return') complete = !!you && !you.swimmer;
      if (step === 'extract') complete = store.lastVoyage !== lastVoyage && store.lastVoyage?.outcome === 'extracted';
      if (complete) advance();
    }
    lastVoyage = store.lastVoyage;
    render();
  }
  function onEvent(event: GameEvent) {
    if (progress?.status !== 'active') return;
    const step = STEPS[progress.step][0], you = store.snapshot?.you;
    if (step === 'fire' && event.e === 'cannon_fired' && event.shipId === you?.shipId && event.side !== 'bow') fired = true;
    if (step === 'fish' && event.e === 'fish_caught' && event.shipId === you?.shipId && you.station === 'fishing') caught = true;
    if (step === 'steal' && event.e === 'cargo_stolen' && event.byPlayerId === store.playerId && event.amount > 0 && store.snapshot?.ships.some(s => s.id === event.fromShipId && s.isNpc)) stolen = true;
    // Store emits its regular notification after all events in a snapshot.
  }
  function render() {
    if (!store.profile || !identity) return;
    const offer = !progress && store.mode === 'lobby' && !store.profile.tutorialDone && !store.settings.tutorialPromptDismissed;
    const active = progress?.status === 'active';
    const state = offer ? 'offer' : active ? `step:${progress!.step}` : progress ? progress.status : 'hidden';
    const currentKey = `${identity}:${state}:${store.mode}`;
    if (currentKey !== renderKey) {
      const focused = root.contains(document.activeElement);
      renderKey = currentKey; root.replaceChildren();
      if (state === 'hidden') return;
      if (!offer && !active) {
        const button = document.createElement('button'); button.className = 'guide-resume'; button.dataset.action = 'resume';
        button.textContent = progress?.status === 'done' ? 'Replay voyage guide' : 'Resume voyage guide'; root.append(button);
      } else {
        const card = document.createElement('section'); card.className = 'guide-card'; card.tabIndex = -1;
        card.setAttribute('aria-label', 'First voyage guide');
        const index = progress?.step ?? 0, step = STEPS[index];
        const heading = offer ? 'Your first voyage' : step[1];
        const text = offer ? 'Learn the ropes at your own pace. This guide watches your voyage; you stay in control. Pause whenever you like.' : step[2];
        card.innerHTML = `<div class="guide-eyebrow">CAPTAIN'S LOG <span>${offer ? 'WELCOME ABOARD' : `${index + 1} / ${STEPS.length}`}</span></div><h2 aria-live="polite">${heading}</h2><p class="guide-instruction">${text}</p><p class="guide-live" aria-live="off"></p><details class="guide-safety" ${offer ? 'open' : ''}><summary>Before you set sail</summary><p>${SAFETY}</p></details><div class="guide-actions"></div>`;
        const actions = card.querySelector('.guide-actions')!;
        const button = (label: string, action: string, primary = false) => { const b = document.createElement('button'); b.textContent = label; b.dataset.action = action; if (primary) b.className = 'guide-primary'; actions.append(b); };
        if (offer) button('Start guide', 'start', true);
        else {
          button('Pause', 'pause');
          if (index >= 9 && index <= 11) button('Head home instead', 'optional', true);
        }
        button('Skip guide', 'skip'); root.append(card);
      }
      if (focused) (root.querySelector<HTMLElement>('.guide-card, .guide-resume'))?.focus({ preventScroll: true });
    }
    const live = root.querySelector('.guide-live');
    if (live) {
      const you = store.snapshot?.you;
      live.textContent = store.status !== 'connected' ? 'Connection lost. Progress is saved; reconnect to continue.'
        : progress && progress.step > 1 && store.mode !== 'sea' ? 'Launch another skiff to continue this lesson, or pause the guide.'
        : progress && STEPS[progress.step][0] === 'hunger' && you ? `Hunger ${Math.round(you.ship.hunger)} / 100 | Food ${you.ship.food}`
        : progress && STEPS[progress.step][0] === 'extract' && you ? (you.inExtractZone ? 'Extraction zone reached. Lower sail and slow down before X.' : 'Your own harbour matches your faction colour on the map.')
        : 'Progress follows your voyage. Focus this card and press Esc to skip.';
    }
  }
  function click(event: MouseEvent) {
    const action = (event.target as Element).closest<HTMLButtonElement>('button[data-action]')?.dataset.action;
    if (!action) return;
    if (action === 'skip') { end('skipped'); return; }
    if (action === 'pause' && progress) { progress.status = 'paused'; save(); render(); return; }
    if (action === 'optional' && progress) { progress.step = store.snapshot?.you?.swimmer ? 12 : 13; resetEvidence(); save(); render(); return; }
    if (action === 'start' || action === 'resume') {
      progress = { step: progress?.status === 'done' ? 0 : progress?.step ?? 0, status: 'active', pendingDone: progress?.pendingDone ?? false };
      resetEvidence(); lastVoyage = store.lastVoyage; save(); observe(); root.querySelector<HTMLElement>('.guide-card')?.focus({ preventScroll: true });
    }
  }
  function escape(event: KeyboardEvent) {
    // Scoped to the guide, preserving Esc in chat, trade and settings elsewhere.
    if (event.key === 'Escape' && root.contains(document.activeElement) && root.querySelector('.guide-card')) { event.preventDefault(); event.stopPropagation(); end('skipped'); }
  }
  root.addEventListener('click', click); root.addEventListener('keydown', escape);
  const unsubscribe = store.subscribe(observe), unsubscribeEvents = store.onEvent(onEvent);
  observe();
  function dispose() { disposed = true; unsubscribe(); unsubscribeEvents(); root.removeEventListener('click', click); root.removeEventListener('keydown', escape); root.replaceChildren(); }
  if (import.meta.hot) import.meta.hot.dispose(dispose);
}
