# On-foot combat (Update 03)

One combat system for islands, caves and the ship deck. Weapons work whenever the player is **not controlling the helm**.

## Where weapons work (`stance`)
| Stance | Where | Weapons |
|---|---|---|
| `island` | ashore (beach, forest, cave interiors) | yes |
| `deck` | aboard, left the station, walking the deck | yes |
| `helm` | steering | no: button hidden, intents refused (`helm`) |
| `post` | cannons / repair / ammo crate / travelling to a post | no (`at_post`) |
| `water` | swimming, diving | no (`swimming`) |

The rule lives in two places that must agree: `client/src/world/combat-context.ts` (what the UI shows) and `server/src/combat.ts`
`canFight` (what is enforced). `combat_switch` (choosing a weapon) is allowed in every stance; swing, guard and reload are not.

## Input
Keyboard/mouse/touch/HUD button all call the same `CombatController`. Island: Space or left click attack, Z / right click guard,
Q/E cycle, 1-4 slots, I gear, Y draw. Deck: only Space, Z, I, Y (Q/E/R/digits belong to the ship). The weapon button is a
registered context action (`cls: 'ctx-weapon'`): touch uses the existing reserved slot above the fire cluster, desktop the HUD
action row. Both show a pressed state and release the hold.

## Old Rusty Sword
`old_rusty_sword`, a *found weapon* (`FOUND_WEAPONS` in `mod/contract.ts`): one tier, no recipes, no merchants, owned by holding the
item, own equipment slot ("Sword", key 4). 12 dmg, 0.7 s, reach 1.8 m, ~63 deg arc, one slash, no combo, no guard. It reuses the
cutlass prop and slash clip. Where it is placed in the world is owned by the caves work (`shared/caves.ts`).
Add another found weapon: add the id to `FOUND_WEAPONS`, a `WeaponDef`, an item, a slot label.

## Server authority
Intents carry only weapon id + aim. The server checks ownership, stance, stamina, cooldown, rate limit, then resolves the hit at the
clip's impact time (range, arc, line of sight; a swing in flight is dropped if you take the helm). Damage comes from the weapon table.
Every accepted swing is broadcast as `combat_swing` (server-originated) so other players play the attack animation.

## Wildlife
`snake` (cave floors, 3 m leash) and `boar` (ridges/lookouts) are `ENEMIES` archetypes with their own HP, perception and attack,
separate from the decorative `fauna.ts` animals. Drawn by `animal-figure.ts` when `kit.animal` is set.

## Checks
`npx vitest run` (server: `combat.test.ts`, `combat-onfoot.test.ts` drives the real Game over the protocol; client: `combat-context`,
`combat-input`, `combat-install` tests). Not yet verified in a real browser: the touch layout of the weapon button, the sword/snake/boar
visuals, and island/cave play with a rendered client.
