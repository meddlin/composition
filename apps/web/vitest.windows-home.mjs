// Vitest setup file for the web app, the desktop app and the CLI (it lives here because the web app's jsdom tests cannot
// load one from outside its folder). It makes a test's `HOME` count on Windows.
//
// Tests keep away from real notes by pointing HOME at a scratch folder. os.homedir() reads HOME on macOS and Linux but
// USERPROFILE on Windows, so there the same test would open the real ~/.composition/composition.db. In tests on Windows,
// os.homedir() therefore reads HOME first, as it does everywhere else.
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";

if (process.platform === "win32") {
  const realHomedir = os.homedir;
  os.homedir = () => process.env.HOME || realHomedir();
  syncBuiltinESMExports(); // for `import { homedir } from "node:os"`
}
