import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { XAgent } from "@xpell/agent";
import {
  XNode, _x, createWormholesRestRouter, whForbidden,
} from "@xpell/node";
import {
  TelegramChannel, TELEGRAM_CHANNEL_ERROR_CODES, createTelegramWebhookPath,
} from "@xpell/agent-channel-telegram";
import { deniedAttempts } from "./loopback-only.mjs";

const channelId = "customers";
const viewerToken = "synthetic-loopback-viewer";
const webhookHeader = "x-telegram-bot-api-secret-token";

function createLatch() {
  let open;
  const wait = new Promise(resolve => { open = resolve; });
  return { open, wait };
}

class FixtureAgent extends XAgent {
  constructor(name, channel, startGate, turnGate) {
    const outcomes = [];
    super({
      _name: name,
      _channels: [channel],
      _message_lifecycle: {
        afterSend: (_context, _message, outcome) => outcomes.push(outcome),
      },
    });
    this.messages = [];
    this.outcomes = outcomes;
    this.startGate = startGate;
    this.turnGate = turnGate;
  }

  async onLoad() {
    if (this.startGate) await this.startGate.wait;
    await super.onLoad();
  }

  async onMessage(message) {
    this.messages.push(message);
    if (message._text === "drain") {
      this.turnGate.entered.open();
      await this.turnGate.release.wait;
    }
    if (message._text === "silent") return;
    return {
      _external_conversation_id: message._external_conversation_id,
      _reply_to_external_message_id: message._external_message_id,
      _text: "**Reply from " + this._name + "**",
    };
  }
}

function bot(account) {
  const secret = "fixture-secret-" + account;
  const token = account + ":synthetic_token_never_registered";
  const calls = [];
  const port = { response: 200 };
  const channel = new TelegramChannel({
    _id: channelId, _bot_token: token, _webhook_secret: secret, _outbound_format: "markdown",
  }, {
    _fetch: async (url, options) => {
      assert.equal(url, `https://api.telegram.org/bot${token}/sendMessage`);
      assert.equal(options.method, "POST");
      calls.push(JSON.parse(options.body));
      if (port.response === "timeout") {
        throw new DOMException("Synthetic confidential transport detail", "TimeoutError");
      }
      if (port.response !== 200) {
        return new Response("Synthetic confidential provider detail", {
          status: port.response,
          headers: port.response === 429 ? { "retry-after": "2" } : {},
        });
      }
      return Response.json({ ok: true, result: { message_id: 901 } });
    },
    _now: () => 1_700_000_500_000,
  });
  return { channel, secret, calls, port };
}

function update(id, text = "hello") {
  return {
    update_id: id,
    _channel_id: "untrusted-channel",
    _module: "untrusted-agent",
    message: { message_id: id, text, date: 1_700_000_400, from: { id: 12 }, chat: { id: -45 } },
  };
}

function post(url, body, headers) {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
}

function composeRoutes(bindings) {
  const paths = new Set();
  let open = false;
  let pending = 0;
  let drained = createLatch();
  drained.open();
  const _routes = bindings.map(({ agent, channel, path = createTelegramWebhookPath(agent._name, channel._id) }) => {
    if (paths.has(path)) throw new Error("Duplicate Telegram route");
    paths.add(path);
    return (app, server) => {
      app.use(path, (_request, response, next) => {
        if (!open) return response.status(503).json({ _ok: false });
        if (pending++ === 0) drained = createLatch();
        response.once("close", () => {
          if (--pending === 0) drained.open();
        });
        next();
      });
      channel.createRouteContributor({ _path: path })(app, server);
    };
  });
  return {
    _routes,
    admit() { open = true; },
    async drain() { open = false; await drained.wait; },
  };
}

function options(workFolder, modules, routes) {
  return {
    _work_folder: workFolder,
    _host: "127.0.0.1",
    _port: 0,
    _web_settings: { "enable-ssl": false, "enable-wormhole": false },
    _modules: modules,
    _routes: routes,
  };
}

function boundUrl(node) {
  const address = node._web_server._web_server.address();
  assert.equal(address.address, "127.0.0.1");
  return `http://127.0.0.1:${address.port}`;
}

test("two native Agents keep loopback Telegram routes, policy, receipts and drain separate", async () => {
  const work = await mkdtemp(join(tmpdir(), "telegram-native-"));
  const start = createLatch();
  const turn = { entered: createLatch(), release: createLatch() };
  const first = bot(100);
  const second = bot(200);
  const broken = new TelegramChannel({
    _id: "unconfigured", _bot_token: "invalid", _webhook_secret: first.secret,
  });
  const east = new FixtureAgent("east", first.channel, start, turn);
  const west = new FixtureAgent("west", second.channel, undefined, turn);
  east.registerChannel(broken);
  const routes = composeRoutes([{ agent: east, channel: first.channel }, { agent: west, channel: second.channel }]);
  const eastPath = createTelegramWebhookPath("east", channelId);
  const westPath = createTelegramWebhookPath("west", channelId);

  assert.throws(() => west.registerChannel(first.channel), /Duplicate Channel ID/);
  const spare = new XAgent({ _name: "spare" });
  assert.throws(() => spare.registerChannel(first.channel), /already belongs to another Agent/);
  assert.throws(() => composeRoutes([
    { agent: east, channel: first.channel },
    { agent: west, channel: second.channel, path: eastPath },
  ]), /Duplicate Telegram route/);

  const node = new XNode();
  const serverReady = createLatch();
  let deniedCommands = 0;
  let pendingReply;
  const started = node.start(options(work, [east, west], [
    ...routes._routes,
    (app, web) => {
      app.use(createWormholesRestRouter({
        _require_auth: true, _log: false,
        _auth: ({ _token }) => ({ _authenticated: _token === viewerToken, _sid: "fixture-session" }),
        _authorize_req: (command) => {
          if (command._module === "east" && command._op === "status" && !command._object) return;
          deniedCommands += 1;
          throw whForbidden("Only the fixture status operation is exposed");
        },
      }));
      // XNode mounts contributors before listening. Wait for the real server in the test below.
      serverReady.open();
    },
  ]));
  // Observe unexpected startup rejection while the test is still waiting for readiness.
  void started.catch(() => {});
  try {
    await Promise.race([serverReady.wait, started]);
    for (let count = 0; !node._web_server._web_server?.listening && count < 100; count++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const url = boundUrl(node);
    const incoming = (path, secret, body) => post(url + path, body, { [webhookHeader]: secret });

    assert.equal((await incoming(eastPath, first.secret, update(1))).status, 503);
    assert.equal(first.calls.length, 0);
    start.open();
    await started;
    assert.equal(east.getStatus()._ready, true);
    assert.equal(_x.getModule("east"), east);
    assert.equal(_x.getModule("west"), west);
    assert.equal(east.listChannels().find(row => row._id === "unconfigured")._status, "not_ready");
    assert.equal(west.listChannels()[0]._ready, true);
    routes.admit();

    for (const [path, secret] of [[westPath, first.secret], [eastPath, second.secret], [eastPath, "forged"]]) {
      assert.equal((await incoming(path, secret, update(2))).status, 401);
    }
    assert.equal((await incoming(eastPath, first.secret, update("bad-id"))).status, 400);
    assert.deepEqual(await (await incoming(eastPath, first.secret, { update_id: 3, callback_query: {} })).json(),
      { _ok: true, _ignored: true });
    assert.deepEqual([east.messages.length, west.messages.length], [0, 0]);

    const call = async (op, token) => {
      const response = await post(url + "/wh/v2/call", {
        _v: 2, _id: "fixture-" + op, _kind: "REQ",
        _payload: { _module: "east", _op: op, _params: {
          _channel_id: channelId, _external_user_id: "12",
          _external_conversation_id: "-45", _external_message_id: "4", _text: "remote",
        } },
      }, token ? { authorization: "Bearer " + token } : {});
      const envelope = await response.json();
      assert.equal(envelope._kind, "RES");
      return envelope._payload;
    };
    assert.equal((await call("status", viewerToken))._ok, true);
    assert.equal((await call("receive-message"))._ok, false);
    for (const operation of ["receive-message", "receive_message", "send-message", "send_message"]) {
      assert.equal((await call(operation, viewerToken))._ok, false);
    }
    assert.equal(deniedCommands, 4);
    assert.deepEqual([first.calls.length, second.calls.length], [0, 0]);

    assert.deepEqual(await (await incoming(eastPath, first.secret, update(5))).json(), { _ok: true });
    assert.deepEqual(await (await incoming(westPath, second.secret, update(6))).json(), { _ok: true });
    assert.deepEqual(east.messages, [{
      _channel_id: channelId, _external_user_id: "12", _external_conversation_id: "-45",
      _external_message_id: "5", _text: "hello", _timestamp: 1_700_000_400_000,
    }]);
    assert.equal(west.messages[0]._external_message_id, "6");
    for (const [owner, provider, id] of [[east, first, 5], [west, second, 6]]) {
      assert.deepEqual(provider.calls, [{
        chat_id: "-45", text: "<b>Reply from " + owner._name + "</b>",
        parse_mode: "HTML", reply_parameters: { message_id: id },
      }]);
      assert.equal(owner.outcomes[0]._status, "accepted");
      assert.deepEqual(owner.outcomes[0]._result, {
        _accepted: true, _external_message_id: "901", _accepted_at: 1_700_000_500_000,
      });
    }

    for (const [offset, status, category, details] of [
      [0, 400, "rejected", { _permanent: true }],
      [1, 429, "rate_limited", { _retry_after_ms: 2000 }],
      [2, 503, "unknown", {}],
      [3, "timeout", "unknown", {}],
    ]) {
      first.port.response = status;
      const response = await incoming(eastPath, first.secret, update(10 + offset));
      assert.equal(response.status, 502);
      assert.doesNotMatch(await response.text(), /confidential|synthetic_token/);
      const failure = east.outcomes.at(-1);
      assert.equal(failure._status, "send_failed");
      assert.equal(failure._error._category, category);
      for (const [key, value] of Object.entries(details)) assert.equal(failure._error[key], value);
      assert.equal(first.calls.length, 2 + offset);
      assert.equal(second.calls.length, 1);
    }

    await east.stopChannels();
    assert.ok(east.listChannels().every(row => row._status === "stopped"));
    assert.equal((await incoming(eastPath, first.secret, update(20))).status, 503);
    await assert.rejects(first.channel.send({ _external_conversation_id: "-45", _text: "stale" }),
      { _code: TELEGRAM_CHANNEL_ERROR_CODES.NOT_READY });

    pendingReply = incoming(westPath, second.secret, update(21, "drain"));
    await Promise.race([turn.entered.wait, pendingReply.then(async response => {
      assert.fail("Expected an admitted turn before response " + response.status + ": " + await response.text());
    })]);
    let drained = false;
    const draining = routes.drain().then(() => { drained = true; });
    assert.equal((await incoming(westPath, second.secret, update(22))).status, 503);
    assert.equal(drained, false);
    turn.release.open();
    assert.equal((await pendingReply).status, 200);
    await draining;
    await west.stopChannels();
    assert.equal(west.listChannels()[0]._status, "stopped");
    assert.deepEqual([first.calls.length, second.calls.length], [5, 2]);
    const listener = node._web_server._web_server;
    await node.stop();
    assert.equal(listener.listening, false);
    assert.equal(deniedAttempts(), 0);
  } finally {
    start.open();
    turn.release.open();
    try {
      await started.catch(() => {});
      await pendingReply?.catch(() => {});
      await routes.drain();
      await east.stopChannels();
      await west.stopChannels();
    } finally {
      await node.stop();
      await rm(work, { recursive: true, force: true });
    }
  }
});
