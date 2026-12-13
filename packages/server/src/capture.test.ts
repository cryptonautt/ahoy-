import { expect, it } from 'vitest';
import { BOARDING, PROTOCOL_VERSION, type ServerMessage } from '@ahoy/shared';
import { Game } from './game.js';
import { validate } from './session.js';
import { GAMEPLAY } from './world/tuning.js';
/** Swim time that covers the ~7.5 m these scenarios were laid out for, at the chase speed used near an enemy hull. */
const SWIM_7M = 7.5 / (BOARDING.swimSpeed * GAMEPLAY.swimmerChaseMult);
function scenario() {
  let now = 1800000000000;
  const game = new Game({now:()=>now,log:()=>{}});
  const player = (name: string, faction: string) => {
    const messages: ServerMessage[] = [];
    const conn = game.connect(m=>messages.push(m));
    game.handle(conn,{t:'hello',v:PROTOCOL_VERSION,name});
    game.handle(conn,{t:'choose_faction',faction});
    game.handle(conn,{t:'launch',shipClass:'light_skiff'});
    return {conn,messages,p:game.players.get(conn.playerId!)!};
  };
  const a=player('Boarder','tide_reavers'), b=player('Defender','saltborn');
  const home=game.world.ships.get(a.p.shipId!)!, target=game.world.ships.get(b.p.shipId!)!;
  game.world.ships.clear();game.world.addShip(home);game.world.addShip(target);
  game.world.merchants=[];game.world.wrecks=[];game.world.zones=[];
  home.x=0;home.z=0;home.heading=0;target.x=15;target.z=0;target.heading=0;
  const send=(action:unknown)=>game.handle(a.conn,action);
  const tick=(seconds:number)=>{ for(let i=0;i<Math.ceil(seconds/0.05);i++){now+=50;game.world.step(0.05,now);} };
  const board=()=>{
    send({t:'jump_overboard'});
    const sw=game.world.swimmers.get(a.p.id)!;
    expect(sw.state.phase).toBe('swimming');
    send({t:'swim',dx:1,dz:0});tick(SWIM_7M);
    expect(sw.state.x).toBeGreaterThan(7);
    send({t:'swim',dx:0,dz:0});send({t:'climb'});tick(BOARDING.climbSec+0.1);
    expect(sw.state.phase).toBe('boarding');
    expect(sw.state.targetShipId).toBe(target.id);
  };
  return {game,a,b,home,target,send,tick,board};
}
it('swims, climbs, sabotages and captures an enemy ship with working helm and guns',()=>{
  const {game,a,b,home,target,send,tick,board}=scenario();
  target.purse=100;const hull=target.hull;const design=target.shipDesign;
  board();send({t:'board_action',action:{kind:'capture'}});tick(1);
  expect(target.captainId).toBe(b.p.id);
  send({t:'board_action',action:{kind:'damage',component:'helm'}});tick(BOARDING.damageSec+0.1);
  expect(target.sabotage.some(e=>e.kind==='helm')).toBe(true);
  send({t:'board_action',action:{kind:'capture'}});tick(BOARDING.captureSec+0.1);
  expect(target.captainId).toBe(a.p.id);expect(target.faction).toBe('tide_reavers');
  expect(a.p.shipId).toBe(target.id);expect(game.world.swimmers.has(a.p.id)).toBe(false);
  expect(b.p.shipId).toBeNull();expect(b.messages.some(m=>m.t==='voyage_end'&&m.result.outcome==='captured')).toBe(true);
  expect(target.hull).toBe(hull);expect(target.shipDesign).toBe(design);expect(target.purse).toBe(100);
  expect(home.sinking).toBe(true);expect(target.crew).toHaveLength(1);
  send({t:'input',seq:1,steer:1,sail:3});expect(target.sail).toBe(3);expect(target.steer).toBe(1);
  const ammo=target.ammo;send({t:'fire',side:'bow'});expect(target.ammo).toBe(ammo-1);
});
it('defenders stop capture by repairing helm sabotage',()=>{
  const {game,a,b,target,send,tick,board}=scenario();board();
  send({t:'board_action',action:{kind:'damage',component:'helm'}});tick(BOARDING.damageSec+0.1);
  send({t:'board_action',action:{kind:'capture'}});tick(1);
  game.handle(b.conn,{t:'set_station',station:'repair'});
  const walkSec = Math.max(0, (game.world.deck.get(b.p.id)?.arriveAt ?? game.world.lastNow) - game.world.lastNow) / 1000;
  tick(walkSec + BOARDING.clearSec + 0.2);
  expect(target.sabotage).toEqual([]);
  expect(game.world.swimmers.get(a.p.id)!.state.actionProgressSec).toBe(0);
  tick(BOARDING.captureSec+0.1);expect(target.captainId).toBe(b.p.id);
});
it('validates capture intent without accepting client claimed ownership',()=>{
  expect(validate({t:'board_action',action:{kind:'capture'}}).ok).toBe(true);
  const {a,b,target,send,tick}=scenario();send({t:'board_action',action:{kind:'capture'}});tick(15);
  expect(target.captainId).toBe(b.p.id);expect(a.p.shipId).not.toBe(target.id);
});

it('climbs the enemy when an allied hull is also in reach', () => {
  const {game, a, home, target, send} = scenario();
  send({t:'jump_overboard'});
  const swimmer = game.world.swimmers.get(a.p.id)!;
  target.x = 7; target.z = 0;
  swimmer.state.x = 3.5; swimmer.state.z = 0;
  send({t:'climb'});
  expect(game.world.swimmers.has(a.p.id)).toBe(true);
  expect(swimmer.state.phase).toBe('climbing');
  expect(swimmer.state.targetShipId).toBe(target.id);
  expect(a.p.shipId).toBe(home.id);
});
