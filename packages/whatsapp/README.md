# WhatsApp Channel for XAgent

Import `WhatsAppChannel`, `createWhatsAppWebhookPath`, `normalizeWhatsAppWebhook`, and provider errors and types from `@xpell/agent-channel-whatsapp`. This local candidate uses Xpell 2.2.0 Agent and Node peers on Node 22. The Graph client and Markdown formatter remain internal.

Create one adapter per trusted account binding. Pass it to the owning Agent's `_channels` and mount its contributor at the exact route through XNode's `_routes`. Supply the phone, WABA and secret configuration at the host boundary. Close admission and drain owned work before stopping the Agent's channels and Node.

The default route verifies the original JSON bytes, normalizes supported texts and delivery statuses, and dispatches text through the bound Agent runtime. Set the constructor dependency `_verified_text_handoff` only for a host with an explicit durable acceptance policy. That mode accepts a single supported text, awaits the callback and skips normal Agent dispatch.

Run `npm ci --no-audit --no-fund`, `npm test` and `npm pack` in this directory under Node 22.23.1. Build stages the checked-in WhatsApp code and shared formatter directly from the repository. See the repository's Gate 2 qualification instructions for isolated consumer checks.
