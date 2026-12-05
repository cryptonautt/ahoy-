// Brannock the shipwright (Sleeper's Isle), requested by Goal 5 for the rudder-pin fetch quest (q_sleepers_rudder_pin,
// defined in islands-mod/quests.ts). Dialogue only references quest ids by string, so this file does not depend on it.
import type { DialogueDef, NpcDef } from '../quests/types.js';

export const BRANNOCK_ID = 'npc_brannock';
const Q = 'q_sleepers_rudder_pin';
const PIN = 'ship_rudder_pin';

export const BRANNOCK: NpcDef = {
  id: BRANNOCK_ID, name: 'Brannock', title: 'Shipwright', island: 'sleepers_isle', services: ['dialogue', 'workbench'], range: 3.2,
  look: 'leather apron, caulking mallet, soot-streaked',
  anchor: { by: 'villager_role', settlement: 'village', role: 'villager' }, dialogue: 'dlg_brannock',
};

export const BRANNOCK_DIALOGUE: DialogueDef = { id: 'dlg_brannock', npc: BRANNOCK_ID, start: 'hub', nodes: [{ id: 'hub', variants: [
  { when: [{ quest: Q, status: 'completed' }], text: 'My rudder swings true again. Take this for your trouble.',
    choices: [{ text: 'Glad to help.', actions: [{ t: 'claim', quest: Q }] }] },
  { when: [{ quest: Q, status: 'active' }, { objective: { quest: Q, id: 'hand_in' }, done: true }], text: 'Let me look at her... she will do.',
    choices: [{ text: 'Done.', actions: [{ t: 'event', event: { kind: 'return', target: BRANNOCK_ID } }] }] },
  { when: [{ quest: Q, status: 'active' }, { item: PIN }], text: 'That is the pin! Hand it over.',
    choices: [{ text: 'Give the rudder pin.', actions: [{ t: 'event', event: { kind: 'deliver', target: PIN } }] }] },
  { when: [{ quest: Q, status: 'active' }], text: 'The pin sank with the wreck in the shallows. Dive for it.' },
  { when: [{ quest: Q, status: 'available' }], text: 'My rudder pin went down with a wreck off the shore. Fetch it and I will make it worth your while.',
    choices: [{ text: 'I will dive for it.', actions: [{ t: 'accept', quest: Q }] }, { text: 'Not now.' }] },
  { text: 'The sleepers keep the waters calm. Mind the depth.' },
] }] };
