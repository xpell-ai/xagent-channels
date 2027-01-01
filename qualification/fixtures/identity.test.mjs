import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import test from "node:test";

import { XAgent, XChannelSendFailure } from "@xpell/agent";
import { _x, _xem, XModule } from "@xpell/node";
import { deniedAttempts } from "./loopback-only.mjs";

const spec = JSON.parse(await readFile(new URL("../expected.json", import.meta.url), "utf8"));
const fromConsumer = createRequire(import.meta.url);
const agentEntry = import.meta.resolve("@xpell/agent");
const nodeEntry = import.meta.resolve("@xpell/node");
const legacy = "@xpell/agent-channels";

const names = {
  telegram: ["TELEGRAM_CHANNEL_ERROR_CODES", "TelegramChannel", "TelegramChannelError",
    "createTelegramWebhookPath", "normalizeTelegramUpdate"],
  whatsapp: ["WHATSAPP_CHANNEL_ERROR_CODES", "WhatsAppChannel", "WhatsAppChannelError",
    "createWhatsAppWebhookPath", "normalizeWhatsAppWebhook"],
};

test("sealed runtime identities and provider export sets match the installed profile", async () => {
  const facadeEntry = spec.installed.includes("facade") ? import.meta.resolve(legacy) : undefined;
  const facade = facadeEntry ? await import(facadeEntry) : undefined;
  if (facade) assert.deepEqual(Object.keys(facade).sort(), [...names.telegram, ...names.whatsapp].sort());
  else assert.throws(() => fromConsumer.resolve(legacy + "/package.json"), { code: "MODULE_NOT_FOUND" });

  for (const provider of ["telegram", "whatsapp"]) {
    const name = "@xpell/agent-channel-" + provider;
    if (!spec.installed.includes(provider)) {
      assert.throws(() => fromConsumer.resolve(name + "/package.json"), { code: "MODULE_NOT_FOUND" });
      continue;
    }
    const entry = import.meta.resolve(name, spec.direct.includes(provider) ? import.meta.url : facadeEntry);
    const direct = await import(entry);
    assert.deepEqual(Object.keys(direct).sort(), names[provider].slice().sort());
    assert.equal(import.meta.resolve("@xpell/agent", entry), agentEntry);
    assert.equal(import.meta.resolve("@xpell/node", entry), nodeEntry);
    assert.throws(() => import.meta.resolve(name + "/outbound-markdown", entry),
      { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
    const prefix = provider === "telegram" ? "Telegram" : "WhatsApp";
    assert.ok(new direct[prefix + "ChannelError"](direct[provider.toUpperCase() + "_CHANNEL_ERROR_CODES"].NOT_READY,
      "Fixture only") instanceof XChannelSendFailure);
    if (facade) {
      const alias = await import(legacy + "/" + provider);
      assert.deepEqual(Object.keys(alias).sort(), names[provider].slice().sort());
      assert.equal(import.meta.resolve(name, facadeEntry), entry);
      for (const key of names[provider]) {
        assert.equal(direct[key], facade[key], "root " + key);
        assert.equal(direct[key], alias[key], "subpath " + key);
      }
    }
  }

  assert.equal(import.meta.resolve("@xpell/node", agentEntry), nodeEntry);
  const nodeCoreEntry = import.meta.resolve("@xpell/node-core", nodeEntry);
  const coreManifest = createRequire(nodeEntry).resolve("@xpell/core/package.json");
  assert.equal(createRequire(nodeCoreEntry).resolve("@xpell/core/package.json"), coreManifest);
  const core = await import(import.meta.resolve("@xpell/core", pathToFileURL(coreManifest)));
  const nodeCore = await import(nodeCoreEntry);
  assert.equal(_x, core._x);
  assert.equal(_xem, nodeCore._xem);
  assert.equal(XModule, core.XModule);
  assert.ok(new XAgent({ _name: "identity-fixture" }) instanceof XModule);
  assert.equal(deniedAttempts(), 0);
});
