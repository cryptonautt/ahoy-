// The Gullet's dialogue, generated from the chain so each faction step has its OWN rumour / waiting / follow-up line.
// First matching variant wins; the latest step is listed first (progress is monotonic, so at most one step is relevant).
import type { DialogueChoice, DialogueDef, DialogueCond } from '../quests/types.js';
import { VOYAGE_CHAIN } from './chain.js';
import { VOYAGE_DIALOGUE, VOYAGE_HULL_READY_FLAG, VOYAGE_NPC, VOYAGE_QUEST } from './ids.js';

const st = (quest: string, status: string | string[]): DialogueCond => ({ quest, status: status as never });
const claim = (text: string, quest: string): DialogueChoice => ({ text, next: 'hub',
  actions: [{ t: 'event', event: { kind: 'return', target: VOYAGE_NPC.guide } }, { t: 'claim', quest }] });
const later: DialogueChoice = { text: 'Later.' };

type Variant = { when?: DialogueCond[]; text: string; choices?: DialogueChoice[] };
const variants: Variant[] = [];

// After the whole loop: one closing line.
variants.push({ when: [st(VOYAGE_QUEST.final, 'claimed')], text: 'The chart is spent and the anchorage is yours. Go on, Captain. Even I have run out of rumours.' });
// Final quest: turn-in, reminder, offer.
variants.push({ when: [st(VOYAGE_QUEST.final, 'active'), { objective: { quest: VOYAGE_QUEST.final, id: 'anchorage' }, done: true }],
  text: 'You stood on the Sunken Anchorage? Then the chart told the truth for once. Sit; the drinks are on the house.',
  choices: [claim('Take the reward.', VOYAGE_QUEST.final)] });
variants.push({ when: [st(VOYAGE_QUEST.final, 'completed')], text: 'Back from the anchorage, and the chart did not lie. Take what is yours.', choices: [claim('Take the reward.', VOYAGE_QUEST.final)] });
variants.push({ when: [st(VOYAGE_QUEST.final, 'active')], text: 'Sleeper\'s Isle, the Broken Galleon, then the anchorage beside it. The chart does not say more, and neither do I.' });
variants.push({ when: [st(VOYAGE_QUEST.final, 'available')],
  text: 'Four halves, one chart. It points at the Sunken Anchorage beside the Broken Galleon on Sleeper\'s Isle. I have never wanted to be wrong so badly.',
  choices: [{ text: 'Then I will see it.', next: 'hub', actions: [{ t: 'accept', quest: VOYAGE_QUEST.final }] }, later] });

for (let i = VOYAGE_CHAIN.length - 1; i >= 0; i--) {
  const s = VOYAGE_CHAIN[i]!;
  variants.push({ when: [st(s.quest, 'active'), { objective: { quest: s.quest, id: 'champion' }, done: true }], text: s.guide.followUp,
    choices: [claim(`${s.champion.name} is beaten.`, s.quest)] });
  variants.push({ when: [st(s.quest, 'completed')], text: s.guide.followUp, choices: [claim('Take my reward.', s.quest)] });
  variants.push({ when: [st(s.quest, 'active')], text: s.guide.waiting });
  variants.push({ when: [st(s.quest, 'available')], text: s.guide.rumour,
    choices: [{ text: 'Give me the fragment.', next: 'hub', actions: [{ t: 'accept', quest: s.quest }] }, later] });
}
variants.push({ text: 'Nothing new, Captain. Come back when the tide has had time to talk.' });

const shop: DialogueChoice = { text: 'Show me what you have.', actions: [{ t: 'shop' }] };
const MARROW_DLG: DialogueDef = { id: 'dlg_marrow', npc: VOYAGE_NPC.fisher, start: 'hub', nodes: [{ id: 'hub', variants: [
  { when: [{ item: 'fishing_rod' }], text: 'Rod in hand and the tide coming in. Cast at any fishing rack, one bait a cast. The bigger the fish, the fewer the bites.', choices: [{ text: 'More bait, then.', actions: [{ t: 'shop' }] }, later] },
  { text: 'I found you in the water once, Captain, and I have fished the same rack ever since. A rod and a pinch of bait will keep you fed and paid. Take a look.', choices: [shop, later] },
] }] };
const VESS_DLG: DialogueDef = { id: 'dlg_vess', npc: VOYAGE_NPC.quartermaster, start: 'hub', nodes: [{ id: 'hub', variants: [
  { when: [{ item: 'fish_gilded_eel' }], text: 'A gilded eel! Lay it on the counter and I will pay you properly.', choices: [{ text: 'Sell my catch.', actions: [{ t: 'shop' }] }, later] },
  { text: 'The harbor pays by the fish, no haggling. Sprats are small coin, eels are gold. Show me what you caught.', choices: [{ text: 'Sell my catch.', actions: [{ t: 'shop' }] }, later] },
] }] };

const hq = VOYAGE_QUEST.hull;
const TOLLIVER_DLG: DialogueDef = { id: 'dlg_tolliver', npc: VOYAGE_NPC.wright, start: 'hub', nodes: [{ id: 'hub', variants: [
  { when: [st(hq, 'claimed')], text: 'She rides lower in the water than she ought, and she will not sink. Good plating, if I say so myself.' },
  { when: [st(hq, 'active'), { objective: { quest: hq, id: 'supplies' }, done: true }, { flag: VOYAGE_HULL_READY_FLAG }],
    text: 'Plated and pitched, as promised. Every hull you launch will carry it.',
    choices: [{ text: 'Fit it.', actions: [{ t: 'event', event: { kind: 'return', target: VOYAGE_NPC.wright } }, { t: 'claim', quest: hq }] }] },
  { when: [st(hq, 'completed')], text: 'Plated and pitched, as promised.', choices: [{ text: 'Fit it.', actions: [{ t: 'claim', quest: hq }] }] },
  { when: [st(hq, 'active'), { objective: { quest: hq, id: 'supplies' }, done: true }],
    text: 'Good timber. The plating will be ready by tomorrow. Sleep at the Saltwick tavern if you cannot wait the night out.' },
  { when: [st(hq, 'active'), { item: 'driftwood', qty: 6 }], text: 'That is the driftwood. Hand it over and I will start tonight.',
    choices: [{ text: 'Hand over six driftwood.', actions: [{ t: 'event', event: { kind: 'deliver', target: 'driftwood', qty: 6 } }] }] },
  { when: [st(hq, 'active')], text: 'Six lengths of driftwood, Captain, off the Saltborn shore. Anything less and the plating will not hold.' },
  { when: [st(hq, 'available')], text: 'That hull of yours has seen better days. Bring me six lengths of driftwood and I will plate her so she shrugs off cannon fire. Ready by tomorrow.',
    choices: [{ text: 'I will fetch the timber.', actions: [{ t: 'accept', quest: hq }] }, later] },
  { text: 'Mind the shavings.' },
] }] };

export const VOYAGE_DIALOGUES: DialogueDef[] = [{ id: VOYAGE_DIALOGUE, npc: VOYAGE_NPC.guide, start: 'hub', nodes: [{ id: 'hub', variants }] }, MARROW_DLG, VESS_DLG, TOLLIVER_DLG];
