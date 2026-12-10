// State-aware dialogue for the Saltborn roster. First matching variant wins, so list the most specific first.
// Each variant is short on purpose (spec §13.3: no text walls).
import type { DialogueDef } from '../quests/types.js';
import { FLAG, ITEM, NPC, QUEST } from './ids.js';

const st = (quest: string, status: string | string[]) => ({ quest, status: status as never });
const bye = { text: 'Later.' };

export const SALTBORN_DIALOGUE: DialogueDef[] = [
  { id: 'dlg_harbor_master', npc: NPC.harborMaster, start: 'hub', nodes: [{ id: 'hub', variants: [
    { when: [st(QUEST.landing, 'completed')], text: 'Good to see a steady pair of boots. Here, for the trouble of the swim.',
      choices: [{ text: 'Thanks.', actions: [{ t: 'claim', quest: QUEST.landing }] }] },
    { when: [st(QUEST.dock, 'active'), { item: ITEM.driftwood, qty: 4 }], text: 'That is good driftwood. Say the word and we mend the stage.',
      choices: [{ text: 'Let us mend it.', actions: [{ t: 'event', event: { kind: 'repair', target: 'struct_net_landing_dock' } }] }, bye] },
    { when: [st(QUEST.dock, 'completed')], text: 'She holds! Ships can tie up again.',
      choices: [{ text: 'Glad to help.', actions: [{ t: 'claim', quest: QUEST.dock }] }] },
    { when: [st(QUEST.dock, 'active')], text: 'Four lengths of driftwood off the shore and the stage is sound.' },
    { when: [st(QUEST.wreck, 'completed')], text: 'So that is what the storm left. Keep the steel, you will need it. Here is your share.',
      choices: [{ text: 'Thanks.', actions: [{ t: 'claim', quest: QUEST.wreck }] }] },
    { when: [st(QUEST.wreck, 'available')], text: 'A hull broke up in Smuggler\'s Cove last storm. Nobody has had the nerve to pick through it.',
      choices: [{ text: 'I will take a look.', actions: [{ t: 'accept', quest: QUEST.wreck }] }, bye] },
    { when: [st(QUEST.wreck, 'active')], text: 'Follow the shore east. Search every crate and barrel.' },
    { when: [st(QUEST.dock, 'available')], text: 'The landing stage is split. Bring me driftwood and I will show you how to fix it.',
      choices: [{ text: 'I will gather some.', actions: [{ t: 'accept', quest: QUEST.dock }] }, bye] },
    { when: [{ flag: FLAG.dockRepaired }], text: 'Mind the nets. Saltwick is up the path.' },
    { when: [{ met: false }], text: 'New face. Net Landing is where the nets dry and the skiffs tie up. Saltwick is up the path.',
      choices: [{ text: 'Thanks.', actions: [{ t: 'event', event: { kind: 'talk', target: NPC.harborMaster } }] }] },
    { text: 'Mind the nets. Saltwick is up the path.' },
  ] }] },

  { id: 'dlg_merchant', npc: NPC.merchant, start: 'hub', nodes: [{ id: 'hub', variants: [
    { when: [st(QUEST.village, 'completed')], text: 'Fair salvage. Here is your cut.',
      choices: [{ text: 'Pleasure.', actions: [{ t: 'claim', quest: QUEST.village }] }, { text: 'Show me your wares.', actions: [{ t: 'shop' }] }] },
    { when: [st(QUEST.village, 'active'), { item: ITEM.salvage, qty: 2 }], text: 'That scrap looks sellable. Two pieces?',
      choices: [{ text: 'Sell two salvage.', actions: [{ t: 'event', event: { kind: 'deliver', target: ITEM.salvage, qty: 2 } }] }, { text: 'Show me your wares.', actions: [{ t: 'shop' }] }] },
    { when: [st(QUEST.supplies, 'completed')], text: 'Right on the mark.',
      choices: [{ text: 'Take it.', actions: [{ t: 'claim', quest: QUEST.supplies }] }] },
    { when: [st(QUEST.supplies, 'active'), { item: ITEM.seaSage, qty: 3 }], text: 'Sea sage! Hand it over.',
      choices: [{ text: 'Deliver the sage.', actions: [{ t: 'event', event: { kind: 'deliver', target: ITEM.seaSage, qty: 3 } }] }] },
    { when: [st(QUEST.supplies, 'available')], text: 'Got a shopping list: sea sage and crab claws from the palm scrub.',
      choices: [{ text: 'I will fetch them.', actions: [{ t: 'accept', quest: QUEST.supplies }] }, { text: 'Show me your wares.', actions: [{ t: 'shop' }] }] },
    { when: [{ met: false }], text: 'Welcome to the market. I buy fish, herbs, salvage and treasure.',
      choices: [{ text: 'Let me see.', actions: [{ t: 'shop' }] }, { text: 'Just looking.', actions: [{ t: 'event', event: { kind: 'talk', target: NPC.merchant } }] }] },
    { text: 'Buying or selling?', choices: [{ text: 'Show me your wares.', actions: [{ t: 'shop' }] }, bye] },
  ] }] },

  { id: 'dlg_elder', npc: NPC.elder, start: 'hub', nodes: [{ id: 'hub', variants: [
    { when: [st(QUEST.ridge, 'completed')], text: 'The tower gave up its secret. The sea is yours.',
      choices: [{ text: 'Thank you.', actions: [{ t: 'claim', quest: QUEST.ridge }] }] },
    { when: [st(QUEST.sail, 'completed')], text: 'Go well.', choices: [{ text: 'Fair winds.', actions: [{ t: 'claim', quest: QUEST.sail }] }] },
    { when: [st(QUEST.ridge, 'active'), { item: ITEM.keyWatchtower }], text: 'You carry the watchtower key. Bring it here.',
      choices: [{ text: 'Here it is.', actions: [{ t: 'event', event: { kind: 'return', target: NPC.elder } }] }] },
    { when: [st(QUEST.ridge, 'active')], text: 'The raiders hold the ridge. The key waits beyond them.' },
    { when: [st(QUEST.ridge, 'available')], text: 'Raiders hold the old watchtower. They guard a key and a chart. Clear them.',
      choices: [{ text: 'I will go.', actions: [{ t: 'accept', quest: QUEST.ridge }] }, bye] },
    { when: [st(QUEST.sail, 'available')], text: 'The chart points past the reef. Prepare your ship.',
      choices: [{ text: 'I will sail.', actions: [{ t: 'accept', quest: QUEST.sail }] }, bye] },
    { when: [{ met: false }], text: 'Saltborn remembers. Raiders came to the ridge and the cove after the storm.',
      choices: [{ text: 'I will be careful.', actions: [{ t: 'event', event: { kind: 'talk', target: NPC.elder } }] }] },
    { text: 'The tide keeps its promises, mostly.' },
  ] }] },

  { id: 'dlg_blade_hand', npc: NPC.bladeHand, start: 'hub', nodes: [{ id: 'hub', variants: [
    // Weapon mission (only offered while the dirk is not yet owned, so nothing unearnable is advertised).
    { when: [st(QUEST.blade, 'active'), { objective: { quest: QUEST.blade, id: 'kill' }, done: true }],
      text: 'Two fewer thieves in my cove. Good.', choices: [{ text: 'That is done.', actions: [{ t: 'event', event: { kind: 'return', target: NPC.bladeHand } }] }] },
    { when: [st(QUEST.blade, 'completed')], text: 'Take the dirk. Keep it sheathed until you need it.', choices: [{ text: 'Thanks.', actions: [{ t: 'claim', quest: QUEST.blade }] }] },
    { when: [st(QUEST.blade, 'active')], text: 'Two scavengers in the cove. Then come back for the dirk.' },
    { when: [st(QUEST.blade, 'available'), { not: { item: ITEM.dagger } }], text: 'A spare dirk hangs on my wall. Thin out the cove and it is yours.',
      choices: [{ text: 'I will do it.', actions: [{ t: 'accept', quest: QUEST.blade }] }, bye] },
    { when: [st(QUEST.survive, 'active'), { quest: QUEST.survive, status: 'active' }, { objective: { quest: QUEST.survive, id: 'clear' }, done: true }],
      text: 'Cove is quiet. Well done.', choices: [{ text: 'It is done.', actions: [{ t: 'event', event: { kind: 'return', target: NPC.bladeHand } }] }] },
    { when: [st(QUEST.survive, 'completed')], text: 'Take this ammunition. You earned it.', choices: [{ text: 'Thanks.', actions: [{ t: 'claim', quest: QUEST.survive }] }] },
    { when: [st(QUEST.survive, 'active')], text: 'Dagger for flanking, cutlass for guarding, the Eagle for stagger. Switch, do not stand still.' },
    { when: [st(QUEST.survive, 'available')], text: 'Scavengers are stripping the cove. Take your steel and drive them off.',
      choices: [{ text: 'On it.', actions: [{ t: 'accept', quest: QUEST.survive }] }, { text: 'Train me.', actions: [{ t: 'train' }] }, { text: 'Any spare blade lying about?', when: [{ not: { item: ITEM.rustySword } }], next: 'sword_hint' }, bye] },
    { text: 'Spacing, parry, then reload. In that order.', choices: [{ text: 'Train me.', actions: [{ t: 'train' }] }, { text: 'Any spare blade lying about?', when: [{ not: { item: ITEM.rustySword } }], next: 'sword_hint' }, bye] },
  ] }, {
    id: 'sword_hint', variants: [{
      text: 'Not every blade worth carrying comes from a merchant. There is an old cave somewhere on this island, back in the dunes. They say a man left his sword there long ago. Rust will have had it by now, but a sword is still a sword. Mind the dark, and mind the crabs.',
      choices: [{ text: 'I will go looking.', next: 'hub' }, bye] }] }] },

  { id: 'dlg_castaway', npc: NPC.castaway, start: 'hub', nodes: [{ id: 'hub', variants: [
    { when: [{ flag: FLAG.weaponsFound }], text: 'You found the cache! Never trust a smuggler to hide things well.' },
    { when: [{ met: false }], text: 'Psst. A hull in the cove, storm-broken. Her crates were never emptied.',
      choices: [{ text: 'Thanks for the tip.', actions: [{ t: 'event', event: { kind: 'talk', target: NPC.castaway } }] }] },
    { text: 'Sea gives, sea takes. Look behind the wreck.' },
  ] }] },

  { id: 'dlg_board', npc: NPC.board, start: 'hub', nodes: [{ id: 'hub', variants: [
    { text: 'Notices flutter in the wind. More contracts will be posted.', choices: [{ text: 'Open the board.', actions: [{ t: 'board' }] }, bye] },
  ] }] },
];
