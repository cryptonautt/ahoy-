// Player level, XP, skills (GDD §10.3) and reputation. One in-place view used by the lobby profile card
// (parchment) and the in-game skills popover (hotkey K, dark panel).
import {
  PROGRESSION, SKILL_IDS, playerLevel, skillBonus, skillLevel, xpForLevel,
  type PlayerProfile, type SkillId,
} from '@ahoy/shared';
import type { Store } from '../state/store';
import { Bar, button, fmtInt, h, html, setHidden, setText, setTitle, toggleClass } from './dom';
import { ICONS, SKILL_INFO } from './content';
import { keyKbd } from './key-hint';
import { keyHint } from '../state/controls';

/** Fraction of the way from `level` to `level + 1`, and the XP numbers for the label. */
export function levelProgress(xp: number, level: number, max: number): { frac: number; into: number; need: number; maxed: boolean } {
  if (level >= max) return { frac: 1, into: 0, need: 0, maxed: true };
  const lo = xpForLevel(level), hi = xpForLevel(level + 1);
  const into = Math.max(0, xp - lo), need = Math.max(1, hi - lo);
  return { frac: into / need, into, need, maxed: false };
}

export class ProgressView {
  readonly el: HTMLElement;
  private levelEl = h('span', 'lvl-num');
  private xpBar = new Bar('bar-xp');
  private xpNote = h('span', 'lvl-note');
  private repEl = h('span', 'rep-value');
  private skills = {} as Record<SkillId, { row: HTMLElement; lvl: HTMLElement; bar: Bar; bonus: HTMLElement }>;
  private key = '';

  constructor(variant: 'card' | 'dark') {
    const list = h('ul', 'skill-list');
    for (const id of SKILL_IDS) {
      const lvl = h('span', 'skill-lvl');
      const bar = new Bar('bar-skill');
      const bonus = h('span', 'skill-bonus');
      const row = h('li', `skill-row skill-${id}`, { title: SKILL_INFO[id].desc },
        h('span', 'skill-name', null, SKILL_INFO[id].label), lvl, bar.el, bonus);
      this.skills[id] = { row, lvl, bar, bonus };
      list.append(row);
    }
    this.el = h('div', `progress-view pv-${variant}`, null,
      h('div', 'lvl-head', null,
        h('div', 'lvl-badge', { title: 'Player level' }, html(ICONS.star), this.levelEl),
        h('div', 'lvl-main', null,
          h('div', 'lvl-xp-row', null, h('span', 'lvl-caption', null, 'Experience'), this.xpNote),
          this.xpBar.el),
        h('div', 'rep', { title: 'Reputation: earned by extracting, sinking enemies and stealing cargo; lost when you are sunk' },
          this.repEl, h('span', 'rep-label', null, 'Reputation'))),
      list,
      h('p', 'pv-foot small', null,
        `Each skill level adds +${Math.round(PROGRESSION.bonusPerLevel * 100)}% to that activity. Levels and skills reset when the war ends.`));
  }

  update(p: PlayerProfile | null): void {
    const xp = p?.xp ?? 0;
    const skills = (p?.skills ?? {}) as Record<SkillId, number>;
    const key = `${xp}|${p?.reputation}|${SKILL_IDS.map((s) => skills[s] ?? 0).join(',')}`;
    if (key === this.key) return;
    this.key = key;

    const lvl = playerLevel(xp);
    const lp = levelProgress(xp, lvl, PROGRESSION.maxPlayerLevel);
    setText(this.levelEl, lvl);
    this.xpBar.set(lp.frac, lp.maxed ? 'MAX LEVEL' : `${fmtInt(lp.into)} / ${fmtInt(lp.need)} XP`);
    setText(this.xpNote, lp.maxed ? `${fmtInt(xp)} XP` : `Level ${lvl + 1} in ${fmtInt(lp.need - lp.into)} XP`);
    setText(this.repEl, fmtInt(p?.reputation ?? 0));

    for (const id of SKILL_IDS) {
      const s = this.skills[id];
      const sxp = skills[id] ?? 0;
      const sl = skillLevel(skills, id);
      const sp = levelProgress(sxp, sl, PROGRESSION.maxSkillLevel);
      setText(s.lvl, `Lv ${sl}`);
      s.bar.set(sp.frac, sp.maxed ? 'MAX' : `${fmtInt(sp.into)} / ${fmtInt(sp.need)}`);
      const bonus = Math.round((skillBonus(skills, id) - 1) * 100);
      setText(s.bonus, bonus > 0 ? `+${bonus}%` : '—');
      toggleClass(s.bonus, 'has-bonus', bonus > 0);
      setTitle(s.row, `${SKILL_INFO[id].desc}. ${sp.maxed ? 'Maxed out.' : `${fmtInt(sp.need - sp.into)} XP to level ${sl + 1}.`}`);
    }
  }
}

/** In-game popover (K). */
export class SkillsPopover {
  readonly el: HTMLElement;
  private view = new ProgressView('dark');
  private open = false;
  onToggle: (open: boolean) => void = () => {};

  constructor(private store: Store) {
    const close = button(html(ICONS.close), 'icon-btn', () => this.setOpen(false), { 'aria-label': 'Close skills', title: `Close (${keyHint('ui.skills')} / Esc)` });
    this.el = h('section', 'popover skills-pop panel interactive', { role: 'dialog', 'aria-label': 'Skills' },
      h('div', 'panel-head', null, h('span', 'panel-title', null, html(ICONS.skills), ' Captain’s log'), close),
      h('div', 'popover-body', null, this.view.el),
      h('div', 'popover-foot muted small', null, keyKbd('ui.skills'), ' toggle · ', h('kbd', null, null, 'Esc'), ' close'));
    this.el.hidden = true;
  }

  get isOpen(): boolean { return this.open; }

  setOpen(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    setHidden(this.el, !open);
    if (open) this.update();
    this.onToggle(open);
  }

  toggle(): void { this.setOpen(!this.open); }

  update(): void {
    if (!this.open) return;
    if (this.store.mode !== 'sea') { this.setOpen(false); return; }
    this.view.update(this.store.profile);
  }
}
