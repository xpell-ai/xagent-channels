import assert from "node:assert/strict";
import test from "node:test";
import { TelegramChannel } from "@xpell/agent-channels/telegram";
import { WhatsAppChannel } from "@xpell/agent-channels/whatsapp";

const source = [
  "# תפריט 😀", "+ **פלאפל** וגם _סלט_", "2. ~~אזל~~", "> `**literal** <raw>`",
  '[מחיר & מידע](https://example.test/a_(b)?x=1&y=2) <script>7 > 3</script>',
].join("\n");
const input = text => Object.freeze({ _external_conversation_id: "12345", _text: text });
const runtime = { receive: async () => ({ _ok: true }) };

async function fixture(provider, optIn, outcome) {
  const requests = [];
  const dependencies = { _fetch: async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return outcome ? outcome() : Response.json(provider === "telegram"
      ? { ok: true, result: { message_id: 42 } }
      : { messaging_product: "whatsapp", messages: [{ id: "wamid.fixture" }] });
  } };
  const config = { _id: "test-channel", ...(optIn ? { _outbound_format: "markdown" } : {}) };
  const channel = provider === "telegram"
    ? new TelegramChannel({ ...config, _bot_token: "12345:synthetic_fixture_token", _webhook_secret: "fixture" }, dependencies)
    : new WhatsAppChannel({ ...config, _phone_number_id: "321", _waba_id: "432",
      _access_token: "synthetic-token-fixture", _app_secret: "synthetic-secret-fixture",
      _verify_token: "synthetic-verify-fixture", _graph_api_version: "v22.0" }, dependencies);
  await channel.start(runtime);
  return { channel, requests };
}

test("Telegram renders supported Markdown as escaped HTML and keeps stored text immutable", async () => {
  const { channel, requests } = await fixture("telegram", true);
  const message = input(source);
  assert.equal((await channel.send(message))._accepted, true);
  assert.equal(message._text, source);
  assert.deepEqual(requests, [{
    chat_id: "12345", parse_mode: "HTML",
    text: [
      "<b>תפריט 😀</b>", "• <b>פלאפל</b> וגם <i>סלט</i>", "2. <s>אזל</s>",
      "&gt; <code>**literal** &lt;raw&gt;</code>",
      '<a href="https://example.test/a_(b)?x=1&amp;y=2">מחיר &amp; מידע</a> &lt;script&gt;7 &gt; 3&lt;/script&gt;',
    ].join("\n"),
  }]);
});

test("WhatsApp renders native markers and preserves the link target and the RTL text", async () => {
  const { channel, requests } = await fixture("whatsapp", true);
  await channel.send(input(source));
  assert.deepEqual(requests[0].text, { preview_url: false, body: [
    "*תפריט 😀*", "- *פלאפל* וגם _סלט_", "2. ~אזל~", "> `**literal** <raw>`",
    "מחיר & מידע (https://example.test/a_(b)?x=1&y=2) <script>7 > 3</script>",
  ].join("\n") });
});

test("default-off provider payloads preserve original plain text", async () => {
  const telegram = await fixture("telegram", false);
  const whatsapp = await fixture("whatsapp", false);
  await telegram.channel.send(input(source));
  await whatsapp.channel.send(input(source));
  assert.deepEqual(telegram.requests[0], { chat_id: "12345", text: source });
  assert.deepEqual(whatsapp.requests[0].text, { preview_url: false, body: source });
});

test("unsupported syntax stays literal and unsafe link targets never become Telegram entities", async () => {
  const { channel, requests } = await fixture("telegram", true);
  const raw = "unclosed **marker; name_with_suffix; 2*3*4; ***literal***; [Click](javascript:alert(1)); ![alt](https://example.test/x)";
  await channel.send(input(raw));
  assert.deepEqual(requests[0], { chat_id: "12345", text: raw });
  await channel.send(input(["**Safe** [bad](https://user:pass@example.test) & *open", "```", "<raw> **untouched**", "```"].join("\n")));
  assert.equal(requests[1].text, ["<b>Safe</b> [bad](https://user:pass@example.test) &amp; *open", "```",
    "&lt;raw&gt; **untouched**", "```"].join("\n"));
  await channel.send(input(String.raw`Keep \*literal\* and https://example.test/file_name`));
  assert.deepEqual(requests[2], { chat_id: "12345", text: "Keep *literal* and https://example.test/file_name" });
});

test("Telegram keeps normal quotes and avoids forbidden entity nesting with code or links", async () => {
  const { channel, requests } = await fixture("telegram", true);
  await channel.send(input(["> **Quote**", "**Use `literal`**",
    "> [info](https://example.test/)", "[`code`](https://example.test/?a=1&b=2)"].join("\n")));
  assert.equal(requests[0].text, [
    "<blockquote><b>Quote</b></blockquote>", "Use <code>literal</code>",
    '&gt; <a href="https://example.test/">info</a>',
    "<code>code</code> (https://example.test/?a=1&amp;b=2)",
  ].join("\n"));
});

test("limits are checked before a send without truncating Unicode", async () => {
  const telegram = await fixture("telegram", true);
  const whatsapp = await fixture("whatsapp", true);
  const visible = "😀".repeat(2_048);
  await telegram.channel.send(input("**" + visible + "**"));
  assert.equal(telegram.requests[0].text, "<b>" + visible + "</b>");
  await assert.rejects(telegram.channel.send(input(visible + "x")), /message limit/);
  await assert.rejects(whatsapp.channel.send(input(visible + "x")), /invalid/);
  assert.equal(telegram.requests.length, 1);
  assert.equal(whatsapp.requests.length, 0);
  const heading = "# " + "a".repeat(4_094);
  await whatsapp.channel.send(input(heading));
  assert.equal(whatsapp.requests[0].text.body, "*" + "a".repeat(4_094) + "*");
});

test("ambiguous provider outcomes send one request with no fallback resend", async () => {
  for (const provider of ["telegram", "whatsapp"]) {
    const { channel, requests } = await fixture(provider, true, () => { throw new Error("fixture disconnect"); });
    await assert.rejects(channel.send(input("**synthetic**")));
    assert.equal(requests.length, 1);
  }
});
