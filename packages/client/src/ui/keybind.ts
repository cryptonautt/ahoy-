// Rebindable keys (Settings → Controls). Only the SABOTAGE key is rebindable today; everything else is fixed, so the
// sabotage key may only be bound to a key no other action uses. Keys are KeyboardEvent.code values (layout-independent
// physical keys). DOM-free and unit-tested (keybind.test.ts).

/** Default SABOTAGE key: B is not used by anything else (E is the starboard broadside aboard). */
export const DEFAULT_SABOTAGE_KEY = 'KeyB';

/** Keys taken by fixed actions, with the action name shown when a player tries to bind one of them. */
export const RESERVED_KEYS: Readonly<Record<string, string>> = {
  KeyW: 'Sail / swim forward', KeyA: 'Steer / swim left', KeyS: 'Sail / swim back', KeyD: 'Steer / swim right',
  ArrowUp: 'Sail / swim forward', ArrowLeft: 'Steer / swim left', ArrowDown: 'Sail / swim back', ArrowRight: 'Steer / swim right',
  ShiftLeft: 'Run', ShiftRight: 'Run',
  KeyQ: 'Port broadside', KeyE: 'Starboard broadside', Space: 'Bow cannon',
  KeyF: 'Jump / climb / use', KeyR: 'Return to ship', KeyV: 'On-board view', KeyC: 'Camera',
  KeyG: 'Auto-fire', KeyH: 'Hull repair', KeyK: 'Skills', KeyN: 'NPC crew', KeyT: 'Trade', KeyX: 'Extract',
  Enter: 'Chat', NumpadEnter: 'Chat', Escape: 'Close', Tab: 'Focus',
  Digit1: 'Stations', Digit2: 'Stations', Digit3: 'Stations', Digit4: 'Stations', Digit5: 'Stations',
  Numpad1: 'Stations', Numpad2: 'Stations', Numpad3: 'Stations', Numpad4: 'Stations', Numpad5: 'Stations',
  MetaLeft: 'System', MetaRight: 'System', ControlLeft: 'System', ControlRight: 'System', AltLeft: 'System', AltRight: 'System',
  ContextMenu: 'System', CapsLock: 'System',
};

/** A code that can be bound: a real key, not reserved, not a function key that browsers grab (F5 reload, F11, F12). */
export function bindableKey(code: string): { ok: true } | { ok: false; why: string } {
  if (!/^[A-Za-z0-9]{2,20}$/.test(code)) return { ok: false, why: 'That key cannot be used' };
  const taken = RESERVED_KEYS[code];
  if (taken) return { ok: false, why: `${keyLabel(code)} is already used for ${taken}` };
  if (/^F\d{1,2}$/.test(code)) return { ok: false, why: 'Function keys are kept for the browser' };
  return { ok: true };
}

/** Saved setting → a usable code (falls back to the default if missing, malformed or now reserved). */
export function sanitizeKey(code: unknown): string {
  return typeof code === 'string' && bindableKey(code).ok ? code : DEFAULT_SABOTAGE_KEY;
}

const NAMED: Record<string, string> = {
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';',
  Quote: "'", Comma: ',', Period: '.', Slash: '/', Backspace: 'Backspace', Delete: 'Del', Insert: 'Ins', Home: 'Home',
  End: 'End', PageUp: 'PgUp', PageDown: 'PgDn', NumpadAdd: 'Num +', NumpadSubtract: 'Num -', NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /', NumpadDecimal: 'Num .', Space: 'Space', Enter: 'Enter',
};

/** Short label for a key code: KeyB → B, Digit7 → 7, Numpad7 → Num 7, Semicolon → ;. */
export function keyLabel(code: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return `Num ${code.slice(6)}`;
  if (/^Arrow/.test(code)) return code.slice(5);
  return NAMED[code] ?? code.replace(/(Left|Right)$/, '');
}
