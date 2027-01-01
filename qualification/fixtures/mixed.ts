import type { TelegramChannelConfig as LegacyTelegram } from "@xpell/agent-channels/telegram";
import type { TelegramChannelConfig } from "@xpell/agent-channel-telegram";
import type { WhatsAppVerifiedTextHandoff as LegacyHandoff } from "@xpell/agent-channels/whatsapp";
import type { WhatsAppVerifiedTextHandoff } from "@xpell/agent-channel-whatsapp";
import { TelegramChannel, WhatsAppChannel } from "@xpell/agent-channels";
import type { TelegramChannel as DirectTelegram } from "@xpell/agent-channel-telegram";
import type { WhatsAppChannel as DirectWhatsApp } from "@xpell/agent-channel-whatsapp";

export const telegram: typeof DirectTelegram = TelegramChannel;
export const whatsapp: typeof DirectWhatsApp = WhatsAppChannel;
export const telegramConfig = (legacy: LegacyTelegram): TelegramChannelConfig => legacy;
export const handoff = (legacy: LegacyHandoff): WhatsAppVerifiedTextHandoff => legacy;
