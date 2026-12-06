import { expect, it } from 'vitest';
import { PROTOCOL_VERSION, SHIP_DESIGN_IDS, SHIP_CLASSES } from '@ahoy/shared';
import { Game } from './game.js';
import { validate } from './session.js';
import { toPublic } from './world/ship.js';
for (const shipDesign of SHIP_DESIGN_IDS) it('launches and broadcasts ' + shipDesign, () => {
  const game = new Game({log:()=>{}});
  const conn = game.connect(()=>{});
  game.handle(conn,{t:'hello',v:PROTOCOL_VERSION,name:'Design tester'});
  game.handle(conn,{t:'choose_faction',faction:'tide_reavers'});
  const input = validate({t:'launch',shipClass:'light_skiff',shipDesign});
  expect(input.ok).toBe(true);
  game.handle(conn,{t:'launch',shipClass:'light_skiff',shipDesign});
  const p = game.players.get(conn.playerId!)!;
  const ship = game.world.ships.get(p.shipId!)!;
  expect(ship.shipDesign).toBe(shipDesign);
  expect(toPublic(ship).shipDesign).toBe(shipDesign);
  expect(ship.ammo).toBe(SHIP_CLASSES.light_skiff.maxAmmo);
});
it('rejects malformed designs, falls back on unknown names and defaults old clients safely',()=>{
  for(const shipDesign of [123,null,{}]) expect(validate({t:'launch',shipClass:'light_skiff',shipDesign}).ok).toBe(false);
  // A design name this server does not know (e.g. from a newer client) launches with the default look.
  for(const shipDesign of ['__proto__','unknown']) expect(validate({t:'launch',shipClass:'light_skiff',shipDesign})).toMatchObject({ok:true,msg:{shipDesign:'classic'}});
  const legacy=validate({t:'launch',shipClass:'light_skiff'});
  expect(legacy).toMatchObject({ok:true,msg:{shipDesign:'classic'}});
});
