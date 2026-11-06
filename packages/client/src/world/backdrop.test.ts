import { describe, expect, it } from 'vitest';
import { WORLD_SIZE } from '@ahoy/shared';
import { BACKDROP_MARGIN, backdropIslands, islandGeometry } from './backdrop';

describe('backdrop islands', () => {
  it('stay entirely outside the sailable square (visual only, no collision mismatch)', () => {
    const { geo, lights } = islandGeometry(backdropIslands());
    const pos = geo.getAttribute('position');
    let nearest = Infinity;
    for (let i = 0; i < pos.count; i++) {
      // Every vertex, including the submerged skirt, keeps clear of the world edge.
      nearest = Math.min(nearest, Math.max(Math.abs(pos.getX(i)), Math.abs(pos.getZ(i))) - WORLD_SIZE / 2);
    }
    for (let i = 0; i < lights.length; i += 3) nearest = Math.min(nearest, Math.max(Math.abs(lights[i]), Math.abs(lights[i + 2])) - WORLD_SIZE / 2);
    expect(nearest).toBeGreaterThan(BACKDROP_MARGIN - 1);
  }, 30000);

  it('is deterministic', () => {
    expect(backdropIslands()).toEqual(backdropIslands());
  });
});
