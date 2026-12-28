import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "src/**/*.test.ts",
      "apps/web/**/*.test.ts",
      "apps/mobile/lib/clareza3d/**/*.test.ts",
    ],
  },
});
