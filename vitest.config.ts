import { defineConfig } from "vitest/config";

// Config separada de vite.config.ts para que los tests unitarios no levanten el
// plugin de Cloudflare ni el de PWA.
export default defineConfig({
  test: {
    include: ["shared/**/*.test.ts", "worker/**/*.test.ts", "src/**/*.test.ts", "test-fixtures/**/*.test.ts"],
    environment: "node",
  },
});
