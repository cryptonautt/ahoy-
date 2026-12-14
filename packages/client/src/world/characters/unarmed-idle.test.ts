import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createCharacter, type Character, type Pose } from './index';

const visibleProps = (c: Character): THREE.Mesh[] => c.root.children.filter((o): o is THREE.Mesh => (o as THREE.Mesh).isMesh && !(o as THREE.SkinnedMesh).isSkinnedMesh && o.visible);
function run(c: Character, pose: Pose, sec = 1) { c.setPose(pose); let t = 0; for (let i = 0; i < sec * 60; i++) { t += 1 / 60; c.update(1 / 60, t); } }
const player = (owner: string) => createCharacter({ look: 7, role: 'crew', owner, quality: 'low', unarmedIdle: true } as never);

describe('a standing player never has a weapon in hand', () => {
  it.each(['tide_reavers', 'stormcallers', 'saltborn', 'player'])('%s faction player, no carried weapon: no prop in idle / walk / run / cheer', (owner) => {
    const c = player(owner);
    for (const pose of ['idle', 'walk', 'run', 'idle', 'cheer'] as Pose[]) { run(c, pose); expect(visibleProps(c), `${owner} ${pose}`).toHaveLength(0); }
    c.dispose?.();
  });
  it('with a carried weapon it rides sheathed and idle stays sheathed until drawn', () => {
    for (const w of ['cutlass', 'dagger', 'pistol'] as const) {
      const c = player('tide_reavers'); c.setCarry(w); run(c, 'idle', 2);
      expect(c.isDrawn(), w).toBe(false); expect(visibleProps(c)).toHaveLength(1);
      c.setDrawn(true); run(c, 'idle', 0.6); expect(c.isDrawn()).toBe(true);
      c.setDrawn(false); run(c, 'idle', 0.6); expect(c.isDrawn()).toBe(false);
      c.dispose?.();
    }
  });
});
