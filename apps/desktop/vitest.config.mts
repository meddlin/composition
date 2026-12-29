import fs from "node:fs";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The export worker imports its two fonts as bytes (esbuild's "binary" loader in scripts/build-main.mjs); a test gets the same.
  plugins: [
    {
      name: "ttf-as-bytes",
      enforce: "pre",
      load(id) {
        const file = id.split("?")[0];
        if (!file.endsWith(".ttf")) return null;
        return `export default new Uint8Array(Buffer.from(${JSON.stringify(fs.readFileSync(file).toString("base64"))}, "base64"));`;
      },
    },
  ],
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
    setupFiles: ["../web/vitest.windows-home.mjs"],
    // Meilisearch and Electron-facing tests spawn real processes.
    testTimeout: 15_000,
    // Reading the sheet fixture's 5,001-row workbook needs over 2 GB of heap. Node's own limit depends on the machine, and in a
    // CI container it was about 1.3 GB, which killed the worker.
    execArgv: ["--max-old-space-size=4096"],
  },
});
