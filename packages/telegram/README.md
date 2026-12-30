# Telegram Channel for XAgent

This local Gate 1 candidate packages the Telegram adapter independently of the bundled Channels package. It uses the sealed Xpell 2.2.0 Agent and Node peers under Node 22. The proof targets a future 2.2.1 integration decision.

Import `TelegramChannel`, `createTelegramWebhookPath`, `normalizeTelegramUpdate`, provider errors and types from `@xpell/agent-channel-telegram`. The Bot API client and Markdown formatter are internal.

Create a fresh instance for each Agent and bot binding. Use that instance in the Agent's `_channels` and mount its exact route through XNode's `_routes`. Supply credentials from the trusted host. Keep ingress closed during initialization and drain accepted work before calling `agent.stopChannels()` and `node.stop()`. Keep Agent receive and send operations behind the host's Wormholes authorization policy.

The manifest, lockfile and fixture are local. See [Gate 1 qualification](qualification/README.md) for build, pack, clean installs and rollback.

## Source and build

Run these commands in this directory under Node 22.23.1 and npm 10.9.8.

```sh
npm ci --no-audit --no-fund
npm test
npm pack --json
```

Build stages the existing `src/telegram/` directory and shared `src/outbound-markdown.ts` from the repository root. TypeScript emits only that import graph to `dist/`. Installation of the packed artifact needs no repository source. The existing root package keeps its separate build and imports.
