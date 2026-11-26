import { describe, expect, it } from 'vitest';
import { ISLANDS, composeAtmosphere, islandWeather, severityOf, type Weather } from '@ahoy/shared';
import { ICON_SVG, clockView, phaseIcon, skyToasts, windArrowDeg } from './clock';

const sky = (tod: number, w: Weather = 'clear') => composeAtmosphere(tod, severityOf(w), 0);
const cay = ISLANDS[0];

describe('phase icon', () => {
  it('shows the sun by day, the moon at night and the half-sun at the twilights', () => {
    expect(phaseIcon(sky(0.5))).toBe('sun');
    expect(phaseIcon(sky(0))).toBe('moon');
    expect(phaseIcon(sky(0.2))).toBe('dawn');
    expect(phaseIcon(sky(0.8))).toBe('dusk');
    for (const k of Object.keys(ICON_SVG) as (keyof typeof ICON_SVG)[]) expect(ICON_SVG[k]).toMatch(/^<svg/);
  });
});

describe('wind arrow', () => {
  it('points the way the wind blows, north up the screen', () => {
    // heading 0 blows toward +x (east): arrow right (90°). heading π/2 toward +z (south): arrow down (180°).
    expect(windArrowDeg(0)).toBeCloseTo(90, 6);
    expect(Math.abs(windArrowDeg(Math.PI / 2))).toBeCloseTo(180, 6);
    expect(windArrowDeg(-Math.PI / 2)).toBeCloseTo(0, 6);
    expect(windArrowDeg(Math.PI)).toBeCloseTo(-90, 6);
  });
});

describe('clock view', () => {
  it('formats the shared time and shows the shared sky at sea', () => {
    const v = clockView(sky(0.5, 'rain'), null);
    expect(v.time).toBe('12:00');
    expect(v.place).toBeNull();
    expect(v.weather).toMatch(/rain/);
    expect(v.icon).toBe('sun');
  });
  it('shows the island\'s own name and weather near an island', () => {
    const rock = ISLANDS.find(i => i.id === 'rumour_rock')!;
    const a = sky(0.5, 'overcast');
    const v = clockView(a, rock);
    expect(v.place).toBe('Rumour Rock');
    expect(v.weather).toBe(islandWeather(rock, a).label);
    expect(v.wind).toBeCloseTo(islandWeather(rock, a).wind, 9);
    expect(clockView(sky(0.75), cay).time).toBe('18:00');
  });
});

describe('sky toasts', () => {
  const ctx = { island: cay, village: 'Saltwick' };
  it('announces dusk and dawn, rain and storms, and the night market, once at each crossing', () => {
    expect(skyToasts(sky(0.7), sky(0.82), ctx).some(t => t === 'Dusk falls on Saltwick: the lamps are lit')).toBe(true);
    expect(skyToasts(sky(0.17), sky(0.3), ctx).some(t => t.startsWith('Dawn breaks over Saltborn Cay'))).toBe(true);
    expect(skyToasts(composeAtmosphere(0.5, 1, 0), composeAtmosphere(0.5, 2, 0), ctx)).toContain('Rain sweeps over Saltborn Cay');
    expect(skyToasts(composeAtmosphere(0.5, 2, 0), composeAtmosphere(0.5, 3, 0), ctx).some(t => t.startsWith('A storm breaks over Saltborn Cay'))).toBe(true);
    expect(skyToasts(sky(0.5), sky(0.95), ctx).some(t => t.includes('market keeps night rates'))).toBe(true);
    // No change, no toast; and none without a previous sky.
    expect(skyToasts(sky(0.5), sky(0.5), ctx)).toEqual([]);
    expect(skyToasts(sky(0.9), sky(0.91), ctx)).toEqual([]);
    expect(skyToasts(null, sky(0.9), ctx)).toEqual([]);
  });
});
