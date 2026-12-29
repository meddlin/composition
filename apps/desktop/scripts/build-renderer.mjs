// Builds the web app's static desktop export and copies it to dist/renderer,
// which the app:// protocol handler serves. See apps/web/next.config.ts.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webDir = path.resolve(desktopDir, "..", "web");
const exportDir = path.join(webDir, ".next-desktop");
const target = path.join(desktopDir, "dist", "renderer");

if (!fs.existsSync(path.join(webDir, "node_modules"))) {
  console.error("apps/web has no node_modules. Run `pnpm install` in apps/web first.");
  process.exit(1);
}

// Each step runs its script with this Node rather than through `pnpm`: on Windows pnpm is a .cmd file, which
// spawn can't start without a shell.
const run = (args, env = process.env) => {
  const result = spawnSync(process.execPath, args, { cwd: webDir, stdio: "inherit", env });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) process.exit(result.status ?? 1);
};

// The draw.io editor lives in the web app's public/ folder, so the export carries it (to dist/renderer/drawio,
// served at app://drawio/). A no-op when it is already there and matches drawio.lock.json.
run(["scripts/fetch-drawio.mjs"]);

// pdf.js's worker and assets are served from public/ too (app://composition/pdfjs/), copied from the pinned package.
run(["scripts/copy-pdfjs.mjs"]);

fs.rmSync(exportDir, { recursive: true, force: true });
run(["node_modules/next/dist/bin/next", "build"], { ...process.env, COMPOSITION_TARGET: "desktop" });

if (!fs.existsSync(path.join(exportDir, "index.html"))) {
  console.error(`Expected a static export at ${exportDir}, but index.html is missing.`);
  process.exit(1);
}
if (!fs.existsSync(path.join(exportDir, "drawio", "index.html"))) {
  console.error(`Expected the draw.io editor at ${path.join(exportDir, "drawio")}: run \`pnpm fetch:drawio\` in apps/web.`);
  process.exit(1);
}
if (!fs.existsSync(path.join(exportDir, "pdfjs", "pdf.worker.mjs"))) {
  console.error(`Expected pdf.js's worker at ${path.join(exportDir, "pdfjs")}: run \`pnpm copy:pdfjs\` in apps/web.`);
  process.exit(1);
}
fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.cpSync(exportDir, target, { recursive: true });
console.log(`renderer -> ${path.relative(desktopDir, target)}`);
