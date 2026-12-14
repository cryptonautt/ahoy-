// AHOY DOM UI entry. Owner: Agent U (ui/). Lobby, HUD, trade, chat, feed, boarding, NPC crew, skills, settings,
// war results, connection overlay and the UI hotkeys (1–5, X, T, Enter, Esc, N, K, G — see docs/TASKS.md seam 7).
import type { Connection } from '../net/connection';
import type { Store } from '../state/store';
import { keyMatches } from '../state/controls';
import { getOnFoot } from '../world/onfoot';
import { getOnboardApi, type OnboardApi } from '../world/onboard-api';
import { BoardingPanel } from './boarding';
import { CampaignUI } from './campaign';
import { DiveUI } from './dive';
import { mountQuests } from './quest-wiring';
import { mountIslandShop } from './island-shop';
import { mountVoyage } from './voyage-wiring';
import { mountIslandHud } from './island-hud';
import { DockUI } from './dock';
import { Chat } from './chat';
import { Clock } from './clock';
import { ConnectionOverlay } from './connection';
import { isTypingTarget } from './dom';
import { Feed } from './feed';
import { Hud } from './hud';
import { Lobby } from './lobby';
import { Minimap } from './minimap';
import { Modal } from './modal';
import { NpcPanel } from './npc';
import { SkillsPopover } from './progression';
import { SettingsPanel } from './settings';
import { TradeWindow } from './trade';
import { WarEndedModal } from './war';
import { Wardrobe } from './wardrobe';
import { SabotageUI } from './sabotage';
import { SettlementToasts } from './settlements';

/** Handle returned by createUI (v4 Phase C): bind the on-board API explicitly, open the cargo panel ("F: Open hold"). */
export interface UIHandle {
  setOnboard(api: OnboardApi | null): void;
  openCargo(): void;
}

/** `onboard` is optional: without it the UI reads the world's registry (world/onboard-api.ts getOnboardApi()). */
export function createUI(root: HTMLElement, store: Store, net: Connection, onboard?: OnboardApi | null): UIHandle {
  root.classList.add('ahoy-ui');
  document.body.classList.add('ahoy');

  const overlay = new ConnectionOverlay();
  const modal = new Modal();
  const settings = new SettingsPanel(store);
  const warModal = new WarEndedModal(store);
  const wardrobe = new Wardrobe(store, net);
  const lobby = new Lobby(store, net, modal, overlay, { openSettings: () => settings.setOpen(true), wardrobe });
  wardrobe.onToggle = (open) => lobby.setWardrobeOpen(open);
  const campaign = new CampaignUI(store, net);
  const clock = new Clock(store);
  const settlementToasts = new SettlementToasts(store);
  const dive = new DiveUI(store, net);
  const dock = new DockUI(store, net);
  const minimap = new Minimap();
  const trade = new TradeWindow(store, net);
  const chat = new Chat(store, net);
  const feed = new Feed(store);
  const boarding = new BoardingPanel(store, net);
  const npc = new NpcPanel(store, net);
  const skills = new SkillsPopover(store);
  // The two in-game popovers share a slot: opening one closes the other.
  npc.onToggle = (open) => { if (open) skills.setOpen(false); };
  skills.onToggle = (open) => { if (open) npc.setOpen(false); };
  const quests = mountQuests(root, store, net, modal);
  const hud = new Hud(store, net, modal, {
    minimap: minimap.el, trade: trade.el, chat: chat.el, boarding: boarding.el,
    popovers: [npc.el, skills.el],
    tools: { skills: () => skills.toggle(), npc: () => npc.toggle(), settings: () => settings.toggle() },
    quests: { tracker: quests.ui.tracker, toggleJournal: () => quests.ui.toggleJournal() },
  });
  const journalHook = quests.ui.onJournal;
  quests.ui.onJournal = open => { journalHook(open); hud.setJournalOpen(open); };
  if (onboard) hud.setOnboard(onboard);
  let boundOnboard: OnboardApi | null = onboard ?? null;
  feed.onboardView = () => (boundOnboard ?? getOnboardApi())?.view === 'onboard';
  warModal.onDismiss = (chooseFaction) => { if (chooseFaction && store.mode === 'lobby') lobby.focusFaction(); };

  root.append(lobby.el, hud.el, clock.el, campaign.el, dive.el, dock.el, feed.el, modal.el, warModal.el, settings.el, overlay.el);
  root.append(quests.el); // keep the quest layer (journal / dialogue / toasts) after the HUD in DOM order, as before
  mountIslandShop(root, store, net, quests.world, modal);
  mountVoyage(net, quests.world, modal);
  mountIslandHud(root, store, net, quests.world);
  const sabotage = new SabotageUI(store, net); // spec §3 SABOTAGE mini-game + §1 shark banner
  sabotage.mount(root);
  // The SABOTAGE key listens in the capture phase (ui/sabotage.ts); it stays quiet while a dialog is up.
  sabotage.blockedKeys = () => modal.isOpen || settings.isOpen || warModal.isOpen || wardrobe.isOpen;

  let lastMode: string | null = null;
  const render = () => {
    const mode = store.mode;
    if (mode !== lastMode) {
      lastMode = mode;
      lobby.el.hidden = mode !== 'lobby';
      hud.el.hidden = mode !== 'sea';
      root.dataset.mode = mode;
      // Drop focus from any text field (lobby name input, chat) so world sailing keys and UI hotkeys work.
      const active = document.activeElement;
      if (isTypingTarget(active)) (active as HTMLElement).blur();
      modal.close();
      wardrobe.setOpen(false);
      npc.setOpen(false);
      skills.setOpen(false);
      // warModal is NOT closed here: war_ended usually arrives together with voyage_end.
    }
    overlay.update(store);
    campaign.update();
    clock.update();
    dive.update();
    dock.update();
    feed.update();
    trade.update(); // handles auto open/close; closes itself outside 'sea'
    warModal.update();
    settings.update();
    wardrobe.update(); // also watches a pending save echo after the wardrobe was closed
    if (mode === 'lobby') {
      lobby.update();
      sabotage.update(); // hides the banner / meter after a voyage ends
    } else {
      hud.update();
      boarding.update();
      settlementToasts.update();
      sabotage.update();
      npc.update();
      skills.update();
      chat.update();
      minimap.draw(store);
      // Player-placed HUD buttons (world/hud-buttons.ts) settle in this same frame, never one frame late.
      document.dispatchEvent(new Event('ahoy:hud-render'));
    }
  };

  // Coalesce store updates (snapshots at 10 Hz, plus chat/toasts) into one render per frame.
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; render(); });
  };
  store.subscribe(schedule);
  window.addEventListener('resize', schedule);
  render();

  // Once-a-second housekeeping: war countdowns, chat fading, rename overlay expiry, auth pending timeout.
  window.setInterval(() => {
    lobby.tick();
    wardrobe.tick();
    warModal.tick();
    chat.tick();
    overlay.update(store);
  }, 1000);

  const tutorialRoot = document.getElementById('tutorial');
  let lastNoMerchant = 0;
  window.addEventListener('keydown', (e) => {
    if (isTypingTarget(e.target)) return;
    // The tutorial overlay owns Esc while it has focus (seam 7).
    if (tutorialRoot && e.target instanceof Node && tutorialRoot.contains(e.target)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // The button-layout editor is open (world/touch.ts owns Esc there): no panel / station hotkeys under its veil.
    if (store.touchEditing) return;

    if (e.key === 'Escape') {
      // Close only the topmost layer.
      if (settings.isOpen) settings.setOpen(false);
      else if (warModal.isOpen) warModal.dismiss(false);
      else if (campaign.isOpen) campaign.setOpen(false);
      else if (dive.isOpen) dive.setLogOpen(false);
      else if (modal.isOpen) modal.close();
      else if (wardrobe.isOpen) wardrobe.setOpen(false);
      else if (npc.isOpen) npc.setOpen(false);
      else if (skills.isOpen) skills.setOpen(false);
      else if (trade.isOpen) trade.setOpen(false);
      else if (store.mode === 'lobby' && lobby.isHarborView) lobby.setHarborView(false);
      else return;
      e.preventDefault();
      return;
    }
    if (e.repeat || modal.isOpen || settings.isOpen || warModal.isOpen || wardrobe.isOpen) return;
    if (store.mode !== 'sea') return;

    if (e.key === 'Enter') {
      e.preventDefault();
      chat.focus();
      return;
    }
    const digit = /^(?:Digit|Numpad)([1-5])$/.exec(e.code)?.[1] ?? (/^[1-5]$/.test(e.key) ? e.key : null);
    if (digit) {
      // While aboard an enemy deck 1–5 are boarding actions; while in the water they do nothing.
      if (boarding.boarding) boarding.hotkey(Number(digit) - 1);
      else if (!boarding.active) hud.stationByIndex(Number(digit) - 1);
      return;
    }
    if (keyMatches('ui.skills', e.code)) { skills.toggle(); return; }
    if (keyMatches('ship.crew', e.code)) { npc.toggle(); return; }
    if (keyMatches('ship.autofire', e.code)) { hud.toggleAutoFire(); return; }
    if (keyMatches('ship.extract', e.code)) {
      if (getOnFoot()?.state === 'on_foot') return;   // on land the same key (X) draws the weapon
      hud.tryExtract();
      return;
    }
    if (keyMatches('ship.repair', e.code)) { // spec §2: H = Patch, Shift+H = Overhaul
      const why = hud.tryRepair(e.shiftKey ? 'overhaul' : 'patch');
      if (why) feed.push(why, 'warn');
      return;
    }
    if (keyMatches('ship.trade', e.code)) {
      if (store.snapshot?.you?.nearMerchantId) trade.toggle();
      else if (performance.now() - lastNoMerchant > 2000) {
        lastNoMerchant = performance.now();
        feed.push('No merchant within trading range.', 'info');
      }
    }
  });

  return {
    setOnboard(api) { boundOnboard = api; hud.setOnboard(api); },
    openCargo: () => hud.openCargo(),
  };
}
