// The clock named NPCs walk by: the server's time (so what you see is what the server's range check uses).
let clock: () => number = () => Date.now();
export function setNpcClock(fn: () => number): void { clock = fn; }
export function npcNowMs(): number { return clock(); }
