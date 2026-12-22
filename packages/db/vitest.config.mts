import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { setupFiles: ['./scripts/env.ts'], fileParallelism: false, testTimeout: 20_000 },
});
