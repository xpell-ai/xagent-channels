import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [agentRoot, directory] = process.argv.slice(2);
if (!agentRoot || !directory) {
  throw new Error("Usage: prepare-baselines.mjs <pinned Agent checkout> <fresh directory>");
}

const telegram = new URL("../", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("package.json", telegram), "utf8"));
const channels = fileURLToPath(new URL("../../../", import.meta.url));
for (const [name, root, entries] of [
  ["channels", channels, ["src", "tests", "tsconfig.json", "tsconfig.test.json"]],
  ["agent", resolve(agentRoot), [
    "src", "tests", "adk-system-xapps", "adk-action-system-xapps", "tsconfig.json", "tsconfig.test.json",
  ]],
]) {
  const target = join(resolve(directory), "baseline-" + name);
  await mkdir(target);
  for (const entry of entries) await cp(join(root, entry), join(target, entry), { recursive: true });
  const baseline = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  // The private test directory pins the published peers in place of source workspace links.
  for (const key of ["peerDependencies", "devDependencies"]) {
    for (const [dependency, version] of Object.entries(baseline[key])) {
      if (version.startsWith("workspace:")) baseline[key][dependency] = "2.2.0";
    }
  }
  for (const [dependency, version] of Object.entries(manifest.devDependencies)) {
    if (!dependency.startsWith("@xpell/")) baseline.devDependencies[dependency] = version;
  }
  await writeFile(join(target, "package.json"), JSON.stringify(baseline, null, 2) + "\n");
  await cp(new URL("./baseline-" + name + "-lock.json", import.meta.url), join(target, "package-lock.json"));
  await cp(new URL("tests/loopback-only.mjs", telegram), join(target, "tests/loopback-only.mjs"));
}
