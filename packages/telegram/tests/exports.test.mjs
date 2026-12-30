import assert from "node:assert/strict";
import { readFile, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

import { deniedAttempts } from "./loopback-only.mjs";

const consumer = createRequire(import.meta.url);
const candidateName = "@xpell/agent-channel-telegram";

test("public ESM exports use one sealed Agent, Node, Core and server event bus", async () => {
  const telegram = await import(candidateName);
  const agent = await import("@xpell/agent");
  const node = await import("@xpell/node");
  const fromCandidate = createRequire(consumer.resolve(candidateName + "/package.json"));
  const fromAgent = createRequire(consumer.resolve("@xpell/agent/package.json"));
  const fromNode = createRequire(consumer.resolve("@xpell/node"));
  const nodeCoreUrl = import.meta.resolve("@xpell/node-core", pathToFileURL(fromNode.resolve("@xpell/node")));
  const fromNodeCore = createRequire(nodeCoreUrl);
  const importResolved = async (filename) => import(pathToFileURL(await realpath(filename)));

  for (const name of ["@xpell/agent", "@xpell/node"]) {
    const manifest = name + (name === "@xpell/agent" ? "/package.json" : "");
    assert.equal(await realpath(fromCandidate.resolve(manifest)), await realpath(consumer.resolve(manifest)));
  }
  assert.equal(await realpath(fromAgent.resolve("@xpell/node")), await realpath(consumer.resolve("@xpell/node")));

  const coreMetadata = await realpath(fromNode.resolve("@xpell/core/package.json"));
  assert.equal(coreMetadata, await realpath(fromNodeCore.resolve("@xpell/core/package.json")));
  const coreManifest = JSON.parse(await readFile(coreMetadata, "utf8"));
  const coreEntry = new URL(coreManifest.exports["."].import, pathToFileURL(coreMetadata));
  const core = await import(coreEntry);
  const nodeCore = await importResolved(fileURLToPath(nodeCoreUrl));

  assert.equal(node._x, core._x);
  assert.equal(node.XModule, core.XModule);
  assert.equal(node._xem, nodeCore._xem);
  assert.ok(new agent.XAgent({ _name: "consumer-agent" }) instanceof node.XModule);
  const error = new telegram.TelegramChannelError(telegram.TELEGRAM_CHANNEL_ERROR_CODES.NOT_READY, "Fixture only");
  assert.ok(error instanceof agent.XChannelSendFailure);
  assert.deepEqual(Object.keys(telegram).sort(), [
    "TELEGRAM_CHANNEL_ERROR_CODES",
    "TelegramChannel",
    "TelegramChannelError",
    "createTelegramWebhookPath",
    "normalizeTelegramUpdate",
  ]);
  await assert.rejects(import(candidateName + "/telegram/TelegramBotApiClient.js"), {
    code: "ERR_PACKAGE_PATH_NOT_EXPORTED",
  });
  for (const name of ["@xpell/agent-channels", "@xpell/agent-channel-whatsapp"]) {
    assert.throws(() => consumer.resolve(name + "/package.json"), { code: "MODULE_NOT_FOUND" });
  }
  assert.equal(deniedAttempts(), 0);
});
