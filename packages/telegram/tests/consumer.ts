import type { XChannel, XChannelRuntime } from "@xpell/agent";
import type { XWebRouteContributor } from "@xpell/node";
import {
  TELEGRAM_CHANNEL_ERROR_CODES,
  TelegramChannel,
  TelegramChannelError,
  createTelegramWebhookPath,
  normalizeTelegramUpdate,
  type TelegramApiResponse,
  type TelegramChannelConfig,
  type TelegramChannelDependencies,
  type TelegramChannelErrorCode,
  type TelegramChat,
  type TelegramMessage,
  type TelegramRouteOptions,
  type TelegramSentMessage,
  type TelegramUpdate,
  type TelegramUser,
} from "@xpell/agent-channel-telegram";

export function composeTelegram(
  config: TelegramChannelConfig,
  dependencies: TelegramChannelDependencies,
): { channel: XChannel; contributeRoute: XWebRouteContributor } {
  const channel = new TelegramChannel(config, dependencies);
  const route: TelegramRouteOptions = {
    _path: createTelegramWebhookPath("consumer-agent", channel._id),
  };
  return { channel, contributeRoute: channel.createRouteContributor(route) };
}

export function start(channel: XChannel, runtime: XChannelRuntime) {
  return channel.start(runtime);
}

export function normalize(update: TelegramUpdate) {
  return normalizeTelegramUpdate(update);
}

export function makeError(code: TelegramChannelErrorCode = TELEGRAM_CHANNEL_ERROR_CODES.NOT_READY) {
  return new TelegramChannelError(code, "Synthetic error");
}

export type ProviderShape = {
  response: TelegramApiResponse<TelegramSentMessage>;
  user: TelegramUser;
  chat: TelegramChat;
  message: TelegramMessage;
};
