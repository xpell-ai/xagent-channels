import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const profiles = {
  telegram: ["telegram"],
  whatsapp: ["whatsapp"],
  both: ["telegram", "whatsapp"],
  facade: ["facade"],
  mixed: ["telegram", "whatsapp", "facade"],
};
const [profile, archiveDir, destination] = process.argv.slice(2);
const direct = profiles[profile];
if (!direct || !archiveDir || !destination) {
  throw new Error("Usage: prepare-consumer.mjs <telegram|whatsapp|both|facade|mixed> <archives> <fresh directory>");
}
const installed = direct.includes("facade") ? ["telegram", "whatsapp", "facade"] : direct;
const root = new URL("../", import.meta.url);
const gate1 = new URL("packages/telegram/qualification/consumer/", root);
const readJson = async url => JSON.parse(await readFile(url, "utf8"));
const archives = await readJson(new URL("archives.json", import.meta.url));
const output = resolve(destination);
const localPath = artifact => "file:archives/" + artifact.filename;
const packageKey = artifact => artifact.name + "@" + localPath(artifact);

const manifest = await readJson(new URL("package.json", gate1));
manifest.name = "channels-gate2-" + profile;
delete manifest.dependencies[archives.telegram.name];
const peers = { ...manifest.dependencies };
const facadeDependencies = Object.fromEntries(["telegram", "whatsapp"].map(key =>
  [archives[key].name, archives[key].version]));
for (const id of direct) manifest.dependencies[archives[id].name] = localPath(archives[id]);

await mkdir(output);
await mkdir(join(output, "archives"));
await mkdir(join(output, "tests"));
for (const id of installed) {
  const artifact = archives[id];
  const data = await readFile(join(archiveDir, artifact.filename));
  assert.equal(createHash("sha256").update(data).digest("hex"), artifact.sha256, artifact.filename);
  assert.equal("sha512-" + createHash("sha512").update(data).digest("base64"), artifact.integrity, artifact.filename);
  await writeFile(join(output, "archives", artifact.filename), data);
}
const writeJson = (name, data) => writeFile(join(output, name), JSON.stringify(data, null, 2) + "\n");
await writeJson("expected.json", { direct, installed });
await writeJson("package.json", manifest);

// Preserve Gate 1's complete, frozen SDK and transitive graphs. Replace the
// Telegram fixture node and add only the verified local archives for this profile.
const npmLock = await readJson(new URL("package-lock.json", gate1));
npmLock.name = manifest.name;
npmLock.packages[""].name = manifest.name;
npmLock.packages[""].dependencies = manifest.dependencies;
delete npmLock.packages["node_modules/" + archives.telegram.name];
for (const id of installed) {
  const artifact = archives[id];
  npmLock.packages["node_modules/" + artifact.name] = {
    version: artifact.version,
    resolved: localPath(artifact),
    integrity: artifact.integrity,
    license: "MIT",
    engines: { node: ">=22.0.0" },
    peerDependencies: peers,
    ...(id === "facade" && { dependencies: facadeDependencies }),
  };
}
await writeJson("package-lock.json", npmLock);

// Overlay only local artifact entries in the accepted pnpm lock. No resolver,
// registry, workspace link, or override supplies a substitute for those tarballs.
const accepted = await readFile(new URL("pnpm-lock.yaml", gate1), "utf8");
const version = accepted.match(/^        version: file:telegram\.tgz(.+)$/m);
assert.ok(version, "Missing Gate 1 fixture lock entry");
const peerSuffix = version[1];
const agentRef = accepted.match(/'@xpell\/agent':\n        specifier: 2\.2\.0\n        version: (.+)/)[1];
const nodeRef = accepted.match(/'@xpell\/node':\n        specifier: 2\.2\.0\n        version: (.+)/)[1];
function replaceSection(source, pattern, value) {
  assert.equal([...source.matchAll(new RegExp(pattern.source, "gm"))].length, 1);
  return source.replace(pattern, () => value);
}

const importer = direct.map(id => {
  const artifact = archives[id];
  return `      '${artifact.name}':\n        specifier: ${localPath(artifact)}\n        version: ${localPath(artifact)}${peerSuffix}\n`;
}).join("");
const packages = installed.map(id => {
  const artifact = archives[id];
  return `  '${packageKey(artifact)}':\n    resolution: {integrity: ${artifact.integrity}, tarball: ${localPath(artifact)}}\n    version: ${artifact.version}\n    engines: {node: '>=22.0.0'}\n    peerDependencies:\n      '@xpell/agent': 2.2.0\n      '@xpell/node': 2.2.0\n\n`;
}).join("");
const snapshots = installed.map(id => {
  const children = id === "facade" ? ["telegram", "whatsapp"].map(child =>
    `      '${archives[child].name}': ${localPath(archives[child])}${peerSuffix}\n`).join("") : "";
  return `  '${packageKey(archives[id])}${peerSuffix}':\n    dependencies:\n      '@xpell/agent': ${agentRef}\n      '@xpell/node': ${nodeRef}\n${children}    transitivePeerDependencies:\n      - hono\n\n`;
}).join("");
let pnpm = replaceSection(accepted,
  /^      '@xpell\/agent-channel-telegram':\n        specifier: file:\.\/telegram\.tgz\n        version: .+\n/m, importer);
pnpm = replaceSection(pnpm, /^  '@xpell\/agent-channel-telegram@file:telegram\.tgz':\n(?:    .+\n|\n)+/m, packages);
pnpm = replaceSection(pnpm, /^  '@xpell\/agent-channel-telegram@file:telegram\.tgz\(.+':\n(?:    .+\n|\n)+/m, snapshots);
await writeFile(join(output, "pnpm-lock.yaml"), pnpm);

const setup = await readJson(new URL("packages/telegram/tsconfig.test.json", root));
setup.include = ["tests/*.ts"];
await writeJson("tsconfig.json", setup);
async function fixture(input, outputName, transform = source => source) {
  const contents = await readFile(new URL(input, root), "utf8");
  await writeFile(join(output, "tests", outputName), transform(contents));
}

await fixture("qualification/fixtures/identity.test.mjs", "identity.test.mjs");
await copyFile(new URL("packages/telegram/tests/loopback-only.mjs", root), join(output, "tests/loopback-only.mjs"));
if (direct.includes("telegram")) {
  await fixture("packages/telegram/tests/consumer.ts", "telegram.ts");
  await fixture("packages/telegram/tests/native-host.test.mjs", "telegram-native.test.mjs");
  await fixture("packages/telegram/tests/partial-boot.test.mjs", "partial-boot.test.mjs");
}
if (direct.includes("whatsapp")) await fixture("packages/whatsapp/tests/consumer.ts", "whatsapp.ts");
if (installed.includes("whatsapp")) {
  await fixture("qualification/fixtures/partial-whatsapp.test.mjs", "partial-whatsapp.test.mjs", source =>
    installed.includes("facade")
      ? source.replaceAll("@xpell/agent-channel-whatsapp", "@xpell/agent-channels/whatsapp")
      : source);
  await fixture("tests/whatsapp.test.mjs", "whatsapp.test.mjs", source =>
    installed.includes("facade") ? source :
      source.replaceAll(/(["'])@xpell\/agent-channels(?:\/whatsapp)?\1/g, '"@xpell/agent-channel-whatsapp"'));
}
if (installed.includes("facade")) {
  await fixture("tests/consumer.ts", "legacy.ts");
  await fixture("tests/telegram.test.mjs", "legacy-telegram.test.mjs");
}
if (installed.length > 1) {
  await fixture("qualification/fixtures/native-channels.test.mjs", "native-channels.test.mjs", source => {
    if (profile === "facade") source = source.replaceAll("@xpell/agent-channel-telegram", "@xpell/agent-channels/telegram");
    return installed.includes("facade")
      ? source.replaceAll("@xpell/agent-channel-whatsapp", "@xpell/agent-channels/whatsapp")
      : source;
  });
  await fixture("tests/outbound-formatting.test.mjs", "outbound-formatting.test.mjs", source =>
    installed.includes("facade") ? source :
      source.replaceAll(/@xpell\/agent-channels\/(telegram|whatsapp)/g, "@xpell/agent-channel-$1"));
}
if (profile === "mixed") await fixture("qualification/fixtures/mixed.ts", "mixed.ts");
