import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { XAgent } from "@xpell/agent";
import { XModule, XNode } from "@xpell/node";
import { TelegramChannel } from "@xpell/agent-channel-telegram";
import { deniedAttempts } from "./loopback-only.mjs";

test("host owners can clean up a channel after a later module fails to boot", async () => {
  const work = await mkdtemp(join(tmpdir(), "telegram-partial-"));
  let sends = 0;
  const channel = new TelegramChannel({
    _id: "customers", _bot_token: "300:synthetic_token_never_registered",
    _webhook_secret: "fixture-secret-300",
  }, {
    _fetch: async () => {
      sends++;
      throw new Error("Startup must never send");
    },
  });
  const agent = new XAgent({ _name: "partial", _channels: [channel] });
  const node = new XNode();
  class UnavailableModule extends XModule {
    async onLoad() {
      assert.equal(channel.getStatus()._ready, true);
      throw new Error("Intentional later module failure");
    }
  }
  try {
    await assert.rejects(node.start({
      _work_folder: work,
      _host: "127.0.0.1",
      _port: 0,
      _web_settings: { "enable-ssl": false, "enable-wormhole": false },
      _modules: [agent, new UnavailableModule({ _name: "unavailable" })],
    }), /Intentional later module failure/);
  } finally {
    try {
      await agent.stopChannels();
    } finally {
      await node.stop();
      await rm(work, { recursive: true, force: true });
    }
  }
  assert.equal(channel.getStatus()._status, "stopped");
  assert.equal(node._web_server._web_server?.listening ?? false, false);
  assert.equal(sends, 0);
  assert.equal(deniedAttempts(), 0);
});
