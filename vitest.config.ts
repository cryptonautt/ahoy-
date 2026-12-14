import { defineConfig } from 'vitest/config';

// The real-Game server tests and the model/geometry tests build a lot per test; on a loaded CI runner that can pass the
// 5 s default (they pass alone in a second or two). Give them room instead of letting them flake.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 30_000 } });
