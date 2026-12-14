import { describe, expect, it } from 'vitest';
import { npcDay } from './npc-life';
import type { AtmosphereState } from './atmosphere';

const sky = (hour: number, extra: Partial<AtmosphereState> = {}): AtmosphereState => ({ timeOfDay: hour / 24, daylight: hour > 6 && hour < 19 ? 1 : 0, storm: 0, rain: 0, ...extra }) as AtmosphereState;

describe('npcDay', () => {
  it('works in the morning, lunches at noon, rests at night', () => {
    expect(npcDay('a', 'shipwright', sky(9)).doing).toBe('repair');
    expect(npcDay('a', 'shipwright', sky(12.5)).what).toBe('having lunch');
    const night = npcDay('a', 'shipwright', sky(2));
    expect(night.resting).toBe(true);
    expect(night.lamp).toBe(true);
  });
  it('fishers fish at dawn, merchants trade by day, storms send everyone to shelter', () => {
    expect(npcDay('f', 'fisher', sky(7)).doing).toBe('fishing');
    expect(npcDay('m', 'merchant', sky(10)).doing).toBe('trade');
    expect(npcDay('m', 'merchant', sky(10, { storm: 0.9 })).resting).toBe(true);
  });
  it('staggers shifts between people', () => {
    const starts = new Set(['a', 'b', 'c', 'd', 'e', 'f'].map(id => { for (let h = 6; h < 9; h += 0.05) if (npcDay(id, 'shipwright', sky(h)).doing === 'repair') return h.toFixed(2); return '-'; }));
    expect(starts.size).toBeGreaterThan(1);
  });
});
