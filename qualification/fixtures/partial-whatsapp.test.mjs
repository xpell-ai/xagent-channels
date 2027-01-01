import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { XAgent } from "@xpell/agent";
import { XModule, XNode } from "@xpell/node";
import { WhatsAppChannel } from "@xpell/agent-channel-whatsapp";
import { deniedAttempts } from "./loopback-only.mjs";

test("the host stops a WhatsApp adapter after partial native boot", async () => {
  const folder = await mkdtemp(join(tmpdir(), "gate2-partial-"));
  const channel = new WhatsAppChannel({
    _id: "whatsapp", _phone_number_id: "11000000011", _waba_id: "12000000011",
    _access_token: "synthetic-accepted-test-configuration", _app_secret: "synthetic-app-secret",
    _verify_token: "synthetic-verify-token", _graph_api_version: "v22.0",
  }, { _fetch: () => assert.fail("Partial boot must never send") });
  const agent = new XAgent({ _name: "partial", _channels: [channel] });
  class FailingModule extends XModule {
    async onLoad() {
      assert.equal(channel.getStatus()._ready, true);
      throw new Error("Synthetic boot failure");
    }
  }
  const node = new XNode();
  try {
    await assert.rejects(node.start({
      _work_folder: folder, _host: "127.0.0.1", _port: 0,
      _web_settings: { "enable-ssl": false, "enable-wormhole": false },
      _modules: [agent, new FailingModule({ _name: "failed-bootstrap" })],
    }), /Synthetic boot failure/);
  } finally {
    try {
      await agent.stopChannels();
    } finally {
      await node.stop();
      await rm(folder, { recursive: true, force: true });
    }
  }
  assert.equal(channel.getStatus()._status, "stopped");
  assert.equal(node._web_server._web_server?.listening ?? false, false);
  assert.equal(deniedAttempts(), 0);
});
