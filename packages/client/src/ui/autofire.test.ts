import { describe, expect, it } from 'vitest';
import { autoFireView } from './autofire';

describe('auto-fire display', () => {
  it('follows the server, absent = ON', () => {
    expect(autoFireView(undefined, null, 0)).toBe(true);
    expect(autoFireView(true, null, 0)).toBe(true);
    expect(autoFireView(false, null, 0)).toBe(false);
  });
  it('shows a click at once, then the server state wins after the grace period', () => {
    const p = { on: false, at: 1000 };
    expect(autoFireView(true, p, 1200)).toBe(false);  // optimistic
    expect(autoFireView(false, p, 1200)).toBe(false); // confirmed
    expect(autoFireView(true, p, 3000)).toBe(true);   // refused / lost: server wins
  });
});
