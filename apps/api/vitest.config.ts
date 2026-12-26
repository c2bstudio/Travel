import { defineConfig } from "vitest/config";

// These tests hash passwords and write to a real database; the 5 second default is too tight on a busy machine.
export default defineConfig({ test: { testTimeout: 20_000, hookTimeout: 30_000 } });
