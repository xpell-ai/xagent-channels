import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const canonical = new URL("../../../tests/whatsapp.test.mjs", import.meta.url);
const target = new URL("../.build/provider-contract.test.mjs", import.meta.url);
const suite = await readFile(canonical, "utf8");
// Exercise the same contract through the package root in a WhatsApp-only build.
await writeFile(target, suite.replaceAll(
  /(["'])@xpell\/agent-channels(?:\/whatsapp)?\1/g,
  '"@xpell/agent-channel-whatsapp"',
));
const guard = new URL("../../telegram/tests/loopback-only.mjs", import.meta.url);
const result = spawnSync(process.execPath, [
  "--import", fileURLToPath(guard), "--test", "--test-timeout=15000", fileURLToPath(target),
], { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
