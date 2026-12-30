import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { XAgent } from "@xpell/agent";
import { XNode, _x, createWormholesRestRouter, whForbidden } from "@xpell/node";
import { TelegramChannel, createTelegramWebhookPath } from "@xpell/agent-channel-telegram";
import { WHATSAPP_CHANNEL_ERROR_CODES, WhatsAppChannel, createWhatsAppWebhookPath } from "@xpell/agent-channel-whatsapp";
import { deniedAttempts } from "./loopback-only.mjs";

const LOCAL_ID = "customers";
const SENDER = "50688887777";
const VIEWER = "gate2-loopback-viewer";

function latch() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return { wait, release };
}

class FixtureAgent extends XAgent {
  constructor(name, channels, startGate) {
    const receipts = [];
    super({ _name: name, _channels: channels, _message_lifecycle: {
      afterSend: (_context, _message, outcome) => receipts.push(outcome),
    } });
    this.messages = [];
    this.receipts = receipts;
    this.startGate = startGate;
  }

  async onLoad() {
    if (this.startGate) await this.startGate.wait;
    await super.onLoad();
  }

  async onMessage(message) {
    this.messages.push(message);
    return {
      _external_conversation_id: message._external_conversation_id,
      _reply_to_external_message_id: message._external_message_id,
      _text: "**" + this._name + "**",
    };
  }
}

function whatsapp(account, handoff) {
  const phone = String(11000000000 + account);
  const waba = String(12000000000 + account);
  const key = "gate2-fixture-app-secret-" + account;
  const token = "gate2-fixture-access-token-" + account;
  const verify = "gate2-fixture-verify-token-" + account;
  const calls = [];
  const delivery = [];
  const io = { status: 200 };
  const channel = new WhatsAppChannel({
    _id: LOCAL_ID, _phone_number_id: phone, _waba_id: waba, _access_token: token,
    _app_secret: key, _verify_token: verify, _graph_api_version: "v22.0", _outbound_format: "markdown",
  }, {
    _fetch: async (url, init) => {
      assert.equal(url, `https://graph.facebook.com/v22.0/${phone}/messages`);
      assert.equal(init.headers.authorization, "Bearer " + token);
      calls.push(JSON.parse(init.body));
      if (io.status !== 200) return new Response("fake private body", { status: io.status });
      return Response.json({ messaging_product: "whatsapp", messages: [{ id: `wamid.accepted-${account}` }] });
    },
    _now: () => 1700000500000,
    _on_delivery_status: status => delivery.push(status),
    ...(handoff && { _verified_text_handoff: handoff }),
  });
  return { channel, phone, waba, key, verify, calls, delivery, io };
}

function body(account, value) {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: account.waba, changes: [{
      field: "messages",
      value: { metadata: { phone_number_id: account.phone }, ...value },
    }] }],
  }, null, 1) + "\n";
}

function text(id) {
  return { type: "text", from: SENDER, id, timestamp: "1700000123",
    text: { body: "hello" }, context: { id: "wamid.prior" } };
}

function signed(url, key, raw, signedBytes = raw) {
  const mac = createHmac("sha256", key).update(signedBytes).digest("hex");
  return fetch(url, { method: "POST", body: raw, signal: AbortSignal.timeout(5000),
    headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + mac } });
}

function admission(bindings) {
  const paths = new Set();
  const active = new Set();
  let ready = false;
  const routes = bindings.map(({ path, channel }) => {
    if (paths.has(path)) throw new Error("Duplicate provider route");
    paths.add(path);
    return (app, server) => {
      app.use(path, (_request, response, next) => {
        if (!ready) return response.status(503).json({ _ok: false });
        const done = latch();
        active.add(done.wait);
        response.once("close", () => {
          active.delete(done.wait);
          done.release();
        });
        next();
      });
      channel.createRouteContributor({ _path: path })(app, server);
    };
  });
  return {
    routes,
    open() { ready = true; },
    async drain() { ready = false; await Promise.all(active); },
  };
}

test("native host isolates Telegram, signed WhatsApp and exclusive verified handoff", async () => {
  const folder = await mkdtemp(join(tmpdir(), "channels-gate2-"));
  const startGate = latch();
  const enteredHandoff = latch();
  const commit = latch();
  const handoffs = [];
  const first = whatsapp(1);
  const second = whatsapp(2, async (event) => {
    handoffs.push(event);
    enteredHandoff.release();
    await commit.wait;
  });
  const telegramCalls = [];
  const telegram = new TelegramChannel({
    _id: "telegram-customers", _bot_token: "999:synthetic_fixture_token_never_used",
    _webhook_secret: "gate2-fixture-telegram", _outbound_format: "markdown",
  }, {
    _fetch: async (_url, init) => {
      telegramCalls.push(JSON.parse(init.body));
      return Response.json({ ok: true, result: { message_id: 42 } });
    },
    _now: () => 1700000500000,
  });
  const east = new FixtureAgent("east", [first.channel], startGate);
  const west = new FixtureAgent("west", [second.channel, telegram]);
  const duplicate = new XAgent({ _name: "duplicate" });
  assert.throws(() => duplicate.registerChannel(first.channel), /already belongs to another Agent/);
  assert.throws(() => east.registerChannel(whatsapp(3).channel), /Duplicate Channel ID/);
  const firstPath = createWhatsAppWebhookPath(east._name, LOCAL_ID);
  const secondPath = createWhatsAppWebhookPath(west._name, LOCAL_ID);
  const tgPath = createTelegramWebhookPath(west._name, telegram._id);
  assert.throws(() => admission([{ path: firstPath, channel: first.channel },
    { path: firstPath, channel: second.channel }]), /Duplicate provider route/);
  const gate = admission([
    { path: firstPath, channel: first.channel },
    { path: secondPath, channel: second.channel },
    { path: tgPath, channel: telegram },
  ]);
  const node = new XNode();
  let pending;
  let denied = 0;
  const starting = node.start({
    _work_folder: folder, _host: "127.0.0.1", _port: 0,
    _web_settings: { "enable-ssl": false, "enable-wormhole": false },
    _modules: [east, west], _routes: [...gate.routes, app => {
      app.use(createWormholesRestRouter({
        _require_auth: true, _log: false,
        _auth: ({ _token }) => ({ _authenticated: _token === VIEWER, _sid: "gate2-session" }),
        _authorize_req: command => {
          if (command._module === "east" && command._op === "status" && !command._object) return;
          denied++;
          throw whForbidden("Only fixture status is exposed");
        },
      }));
    }],
  });
  void starting.catch(() => {});
  try {
    for (let count = 0; !node._web_server._web_server?.listening && count < 200; count++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const listener = node._web_server._web_server;
    const address = listener.address();
    assert.equal(address.address, "127.0.0.1");
    const url = `http://127.0.0.1:${address.port}`;
    const firstUrl = url + firstPath, secondUrl = url + secondPath;
    const normal = body(first, { messages: [text("wamid.one")] });
    const exclusive = body(second, { messages: [text("wamid.handoff")] });
    assert.equal((await signed(firstUrl, first.key, normal)).status, 503);
    assert.equal(first.calls.length, 0);
    startGate.release();
    await starting;
    assert.equal(_x.getModule("east"), east);
    assert.equal(_x.getModule("west"), west);
    assert.equal(east.listChannels()[0]._ready, true);
    assert.ok(west.listChannels().every(item => item._ready));
    gate.open();

    const challenge = token => fetch(firstUrl + "?" + new URLSearchParams({
      "hub.mode": "subscribe", "hub.verify_token": token, "hub.challenge": "fixture-challenge",
    }));
    const verified = await challenge(first.verify);
    assert.equal(verified.status, 200);
    assert.equal(await verified.text(), "fixture-challenge");
    assert.equal((await challenge(second.verify)).status, 403);
    assert.equal((await signed(firstUrl, first.key, normal.trimEnd(), normal)).status, 401);
    assert.equal((await signed(secondUrl, first.key, normal)).status, 401);
    assert.equal((await signed(secondUrl, second.key, normal)).status, 403);
    assert.equal((await signed(firstUrl, first.key, body({ ...first, waba: second.waba },
      { messages: [text("wamid.wrong")] }))).status, 403);
    assert.equal((await signed(firstUrl, first.key, body(first,
      { messages: [{ ...text("wamid.bad"), timestamp: "invalid" }] }))).status, 400);
    assert.deepEqual([east.messages.length, west.messages.length, handoffs.length], [0, 0, 0]);

    const remote = async (op, token) => {
      const response = await fetch(url + "/wh/v2/call", {
        method: "POST", signal: AbortSignal.timeout(5000),
        headers: { "content-type": "application/json", ...(token && { authorization: "Bearer " + token }) },
        body: JSON.stringify({ _v: 2, _kind: "REQ", _id: "gate2-" + op,
          _payload: { _module: "east", _op: op, _params: { _channel_id: LOCAL_ID,
            _external_user_id: SENDER, _external_conversation_id: SENDER,
            _external_message_id: "wamid.forged", _text: "forged" } } }),
      });
      const reply = await response.json();
      assert.equal(reply._kind, "RES");
      return reply._payload._ok;
    };
    assert.equal(await remote("status", VIEWER), true);
    assert.equal(await remote("receive-message"), false);
    for (const op of ["receive-message", "receive_message", "send-message", "send_message"]) {
      assert.equal(await remote(op, VIEWER), false);
    }
    assert.equal(denied, 4);

    const batch = body(first, { messages: [text("wamid.one"), text("wamid.one"),
      { type: "image", id: "wamid.image" }] });
    assert.equal((await signed(firstUrl, first.key, batch)).status, 200);
    assert.deepEqual(east.messages, [{ _channel_id: LOCAL_ID, _external_user_id: SENDER,
      _external_conversation_id: SENDER, _external_message_id: "wamid.one", _text: "hello",
      _timestamp: 1700000123000, _reply_to_external_message_id: "wamid.prior" }]);
    assert.deepEqual(first.calls, [{ messaging_product: "whatsapp", recipient_type: "individual",
      to: SENDER, type: "text", text: { preview_url: false, body: "*east*" },
      context: { message_id: "wamid.one" } }]);
    assert.deepEqual(east.receipts[0]._result,
      { _accepted: true, _external_message_id: "wamid.accepted-1", _accepted_at: 1700000500000 });
    const status = body(first, { statuses: [{ recipient_id: SENDER, id: "wamid.accepted-1",
      status: "delivered", timestamp: "1700000124" }] });
    assert.equal((await signed(firstUrl, first.key, status)).status, 200);
    assert.deepEqual(first.delivery.map(item => item._status), ["delivered"]);
    assert.equal(east.messages.length, 1);

    first.io.status = 503;
    const uncertain = await signed(firstUrl, first.key, normal);
    assert.equal(uncertain.status, 502);
    assert.doesNotMatch(await uncertain.text(), /fake private|fixture-access-token/);
    assert.equal(east.receipts.at(-1)._error._category, "unknown");
    assert.equal(first.calls.length, 2); // Separate delivery enters the default path again.
    const telegramReply = await fetch(url + tgPath, { method: "POST", signal: AbortSignal.timeout(5000),
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "gate2-fixture-telegram" },
      body: JSON.stringify({ update_id: 9, _channel_id: LOCAL_ID, message: {
        message_id: 8, from: { id: 12 }, chat: { id: -34 }, date: 1700000123, text: "hello",
      } }) });
    assert.equal(telegramReply.status, 200);
    assert.equal(west.messages.length, 1);
    assert.equal(west.messages[0]._channel_id, telegram._id);
    assert.deepEqual(telegramCalls, [{ chat_id: "-34", text: "<b>west</b>",
      parse_mode: "HTML", reply_parameters: { message_id: 8 } }]);
    assert.equal(second.calls.length, 0);

    assert.equal((await signed(secondUrl, second.key, body(second,
      { messages: [text("wamid.handoff"), text("wamid.extra")] }))).status, 400);
    assert.equal(handoffs.length, 0);
    pending = signed(secondUrl, second.key, exclusive);
    await Promise.race([enteredHandoff.wait, pending.then(result =>
      assert.fail("Response preceded verified acceptance: " + result.status))]);
    assert.deepEqual(handoffs.map(event => [event._phone_number_id, event._waba_id,
      event._message._external_message_id]), [[second.phone, second.waba, "wamid.handoff"]]);
    assert.ok(Object.isFrozen(handoffs[0]._message));
    let drained = false;
    const draining = gate.drain().then(() => { drained = true; });
    assert.equal((await signed(secondUrl, second.key, exclusive)).status, 503);
    assert.equal(drained, false);
    assert.equal(second.calls.length, 0);
    commit.release();
    assert.equal((await pending).status, 200);
    await draining;
    await east.stopChannels();
    await west.stopChannels();
    assert.ok([...east.listChannels(), ...west.listChannels()].every(item => item._status === "stopped"));
    await assert.rejects(first.channel.send({ _external_conversation_id: SENDER, _text: "late" }),
      { _code: WHATSAPP_CHANNEL_ERROR_CODES.NOT_READY });
    assert.deepEqual([east.messages.length, west.messages.length, handoffs.length], [2, 1, 1]);
    assert.deepEqual([first.calls.length, second.calls.length, telegramCalls.length], [2, 0, 1]);
    await node.stop();
    assert.equal(listener.listening, false);
    assert.equal(deniedAttempts(), 0);
  } finally {
    startGate.release();
    commit.release();
    try {
      await starting.catch(() => {});
      await pending?.catch(() => {});
      await gate.drain();
      await east.stopChannels();
      await west.stopChannels();
    } finally {
      await node.stop();
      await rm(folder, { recursive: true, force: true });
    }
  }
});
