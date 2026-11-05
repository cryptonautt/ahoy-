// War results (GDD §11.2–11.4): the war-ended modal and the war history list for the lobby war panel.
// The modal is driven only by store.warEnded and closes only via store.dismissWarEnded() — it survives the
// voyage_end / mode switch that usually arrives at the same time.
import { FACTIONS, WAR, type FactionId, type FactionScore, type WarHistoryEntry } from '@ahoy/shared';
import type { Store, WarEnded } from '../state/store';
import { button, fmtCountdown, fmtInt, h, html, setText } from './dom';
import { ICONS, ordinal } from './content';

function swatch(f: FactionId): HTMLElement {
  const s = h('span', 'swatch');
  s.style.setProperty('--fc', FACTIONS[f]?.color ?? '#888');
  return s;
}

function factionName(f: FactionId): string {
  return FACTIONS[f]?.displayName ?? f;
}

/** Ranked faction rows with optional prizes (used by both the modal and the history list). */
export function rankingList(ranking: FactionScore[], prizes: Partial<Record<FactionId, number>> | null, mine: FactionId | null, cls = ''): HTMLElement {
  return h('ol', `rank-list ${cls}`, null, ...ranking.map((r, i) => {
    const li = h('li', `rank-row ${r.faction === mine ? 'mine' : ''} ${i === 0 ? 'winner' : ''}`, null,
      h('span', 'rank-pos', null, i === 0 ? html(ICONS.trophy) : String(i + 1)),
      swatch(r.faction),
      h('span', 'rank-name', null, factionName(r.faction)),
      h('span', 'rank-score', null, `${fmtInt(r.score)} pts`),
      prizes ? h('span', 'rank-prize', null, `+${fmtInt(prizes[r.faction] ?? 0)}g`) : null);
    li.style.setProperty('--fc', FACTIONS[r.faction]?.color ?? '#888');
    return li;
  }));
}

/** Collapsible war history (newest first). `open` keeps the expanded state across rebuilds. */
export function warHistory(history: WarHistoryEntry[] | undefined, mine: FactionId | null, open: boolean, onToggle: (open: boolean) => void): HTMLElement {
  const list = history ?? [];
  const det = h('details', 'war-history');
  det.open = open && list.length > 0;
  det.addEventListener('toggle', () => onToggle(det.open));
  const sum = h('summary', 'war-history-sum', null, `Past wars (${list.length})`);
  det.append(sum);
  if (list.length === 0) {
    det.append(h('p', 'empty', null, 'This is the first war on these seas.'));
    return det;
  }
  for (const w of list) {
    const ended = new Date(w.endedAt);
    det.append(h('div', 'war-history-entry', null,
      h('div', 'war-history-head', null,
        h('strong', null, null, `War ${w.warNumber}`),
        h('span', 'muted small', null, Number.isFinite(ended.getTime()) ? `ended ${ended.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : '')),
      rankingList(w.ranking ?? [], w.prizes ?? null, mine, 'compact')));
  }
  return det;
}

export class WarEndedModal {
  readonly el: HTMLDivElement;
  private card: HTMLDivElement;
  private shown: WarEnded | null = null;
  private countdown: HTMLElement | null = null;
  private endsAt = 0;
  /** Called after dismissing, with whether the player chose "Choose faction". */
  onDismiss: (chooseFaction: boolean) => void = () => {};

  constructor(private store: Store) {
    this.card = h('div', 'war-card parchment', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'War results' });
    this.el = h('div', 'war-backdrop interactive', null, this.card);
    this.el.hidden = true;
  }

  get isOpen(): boolean { return this.shown !== null; }

  dismiss(chooseFaction = false): void {
    if (!this.shown) return;
    this.store.dismissWarEnded();
    this.onDismiss(chooseFaction);
  }

  tick(): void {
    if (this.countdown && this.endsAt) setText(this.countdown, fmtCountdown(this.endsAt - Date.now()));
  }

  update(): void {
    const w = this.store.warEnded;
    if (w === this.shown) return;
    this.shown = w;
    this.el.hidden = !w;
    this.countdown = null;
    if (!w) { this.card.replaceChildren(); return; }
    this.card.replaceChildren(...this.build(w));
  }

  private build(w: WarEnded): Node[] {
    const s = w.summary;
    const mine = s?.previousFaction ?? null;
    const ranking = w.ranking ?? [];
    const place = mine ? ranking.findIndex((r) => r.faction === mine) : -1;
    const prize = mine ? w.prizes?.[mine] ?? 0 : 0;

    let verdict: Node;
    if (mine && place >= 0) {
      const f = factionName(mine);
      verdict = h('div', `war-verdict ${place === 0 ? 'won' : ''}`, null,
        swatch(mine),
        h('div', null, null,
          h('div', 'war-verdict-main', null, place === 0 ? `Victory! The ${f} rule the waves.` : `The ${f} placed ${ordinal(place + 1)} of ${ranking.length}.`),
          h('div', 'muted small', null, `Your faction claims ${fmtInt(prize)} gold from the prize pool.`)));
      (verdict as HTMLElement).style.setProperty('--fc', FACTIONS[mine]?.color ?? '#888');
    } else {
      verdict = h('div', 'war-verdict', null, h('div', 'war-verdict-main', null, 'You sat this war out — pledge to a faction next time.'));
    }

    const stat = (label: string, value: string, cls = '') =>
      h('div', `stat ${cls}`, null, h('span', 'stat-value', null, value), h('span', 'stat-label', null, label));
    const prev = s?.previousStats;
    const summary = s ? h('div', 'war-summary', null,
      h('h3', 'war-sub', null, 'Your settlement'),
      h('div', 'war-convert', null,
        h('span', 'war-convert-gold', null, `${fmtInt(s.goldConverted)} gold`),
        h('span', 'war-convert-arrow', null, '→'),
        h('span', 'war-convert-shards', null, html(ICONS.shard), `+${fmtInt(s.shardsGained)} Sea Shard${s.shardsGained === 1 ? '' : 's'}`)),
      h('p', 'muted small', null, `Every ${WAR.goldToShardRate} leftover gold became 1 Sea Shard — your long-term treasure.`),
      h('div', 'stat-grid', null,
        stat('Sea Shards total', fmtInt(s.seaShardsTotal), 'shards'),
        stat('Gold lost (remainder)', fmtInt(s.goldRemainderDiscarded), s.goldRemainderDiscarded > 0 ? 'bad' : ''),
        stat('Materials reset', fmtInt(s.materialsReset)),
        stat('New war gold', fmtInt(s.newWarGold), 'gold')),
      prev ? h('div', 'stat-grid stat-grid-small', null,
        stat('Voyages', fmtInt(prev.voyages)),
        stat('Extractions', fmtInt(prev.extractions)),
        stat('Ships sunk', fmtInt(prev.shipsSunk)),
        stat('Gold earned', fmtInt(prev.goldEarned))) : null,
      h('p', 'muted small', null, 'Ships, materials, reputation, levels and skills reset for the new war. Sea Shards and your account carry over.'))
      : null;

    this.endsAt = w.war?.endsAt ?? 0;
    this.countdown = h('strong', 'countdown', null, this.endsAt ? fmtCountdown(this.endsAt - Date.now()) : '');
    const nextNum = w.war?.warNumber ?? w.warNumber + 1;

    return [
      h('div', 'war-banner', null, html(ICONS.flag), h('span', null, null, `War ${w.warNumber} is over`)),
      verdict,
      h('h3', 'war-sub', null, 'Final standings'),
      rankingList(ranking, w.prizes ?? null, mine),
      ...(summary ? [summary] : []),
      h('div', 'war-next', null,
        h('div', null, null,
          h('div', 'war-next-title', null, `War ${nextNum} begins now`),
          h('div', 'muted small', null, 'Ends in ', this.countdown, ' · choose your faction again.')),
        h('div', 'modal-actions', null,
          button('Later', 'btn btn-ghost', () => this.dismiss(false)),
          button('Choose faction', 'btn btn-primary', () => this.dismiss(true)))),
    ];
  }
}
