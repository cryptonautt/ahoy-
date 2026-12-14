import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NPC_SHIP_DESIGNS, SHIP_CLASSES, SHIP_CLASS_ORDER, SHIP_DESIGNS, SHIP_MODELS, isShipDesign, npcShipDesign, shipModel, shipModelScale } from '@ahoy/shared';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const all = Object.entries(SHIP_MODELS) as [keyof typeof SHIP_DESIGNS, NonNullable<(typeof SHIP_MODELS)[keyof typeof SHIP_DESIGNS]>][];
/** The downloaded hulls (incoming-models/ships): own axes, units and textures, no furling sails. */
const DOWNLOADED = ['black_corsair', 'pinnace', 'pirate_galleon'];
/** The five Blender-built ships (incoming-ships/): bow along +X, tinted by material name. */
const entries = all.filter(([id]) => !DOWNLOADED.includes(id));

describe('ship model registry', () => {
  it('has the five Blender ships, each a selectable design with the same display name', () => {
    expect(entries.map(([id]) => id).sort()).toEqual(['classic_galleon', 'crimson_raider', 'emerald_viper', 'phantom_wraith', 'royal_sovereign']);
    for (const [id, def] of entries) {
      expect(isShipDesign(id)).toBe(true);
      expect(def.name).toBe(SHIP_DESIGNS[id].name);
    }
  });

  it('has the three downloaded ships too: selectable designs, files in place, and the sea\'s NPC captains sail them', () => {
    expect(all.map(([id]) => id).filter(id => DOWNLOADED.includes(id)).sort()).toEqual(DOWNLOADED);
    for (const [id, def] of all) {
      if (!DOWNLOADED.includes(id)) continue;
      expect(isShipDesign(id)).toBe(true);
      expect(def.name).toBe(SHIP_DESIGNS[id].name);
      expect(existsSync(resolve(repo, 'packages/client/public' + def.path)), def.path).toBe(true);
      expect(existsSync(resolve(repo, def.source)), def.source).toBe(true);
      for (const cls of SHIP_CLASS_ORDER) {
        const s = shipModelScale(def, SHIP_CLASSES[cls].length);
        expect(def.hullLength * s).toBeCloseTo(SHIP_CLASSES[cls].length, 9);
        expect(def.hullBeam * s, `${id}@${cls}`).toBeLessThanOrEqual(SHIP_CLASSES[cls].beam * 1.05);
      }
    }
    expect([...NPC_SHIP_DESIGNS].sort()).toEqual(DOWNLOADED);
    const picks = new Set(Array.from({ length: 40 }, (_, i) => npcShipDesign(`npc${i}`)));
    expect(picks.size).toBe(3);
    expect(npcShipDesign('npc7')).toBe(npcShipDesign('npc7'));
  });

  it('leaves the procedural designs procedural', () => {
    for (const id of ['classic', 'royal', 'emerald', 'corsair'] as const) expect(shipModel(id)).toBeNull();
    expect(shipModel(undefined)).toBeNull();
  });

  it('points at an optimised model in the client and an original in incoming-ships/', () => {
    for (const [, def] of entries) {
      expect(existsSync(resolve(repo, 'packages/client/public' + def.path)), def.path).toBe(true);
      expect(existsSync(resolve(repo, def.source)), def.source).toBe(true);
    }
  });

  it('turns the bow (+X in the files) to the game forward (+Z) and keeps the waterline at y = 0', () => {
    for (const [, def] of entries) {
      // rotation about Y by r maps +X to (cos r, 0, -sin r): forward (+Z) needs sin r = -1.
      expect(Math.cos(def.transform.rotationY)).toBeCloseTo(0, 9);
      expect(-Math.sin(def.transform.rotationY)).toBeCloseTo(1, 9);
      expect(def.transform.lift).toBe(0);
    }
  });

  it('scales uniformly so the hull is exactly the class length (hitbox unchanged)', () => {
    for (const [, def] of entries) for (const cls of SHIP_CLASS_ORDER) {
      const s = shipModelScale(def, SHIP_CLASSES[cls].length);
      expect(def.hullLength * s).toBeCloseTo(SHIP_CLASSES[cls].length, 9);
    }
  });

  it('fits inside the class beam, except the broad Royal Sovereign on the Sovereign class', () => {
    const over: string[] = [];
    for (const [id, def] of entries) for (const cls of SHIP_CLASS_ORDER) {
      const beam = def.hullBeam * shipModelScale(def, SHIP_CLASSES[cls].length);
      if (beam > SHIP_CLASSES[cls].beam + 1e-9) over.push(`${id}@${cls}`);
    }
    // 41.9 × 11.7 m model on a 38 × 10 m hull: 10.65 m wide, 0.33 m over each side (reported; not refit).
    expect(over).toEqual(['royal_sovereign@sovereign']);
  });
});
