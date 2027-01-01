import type { XChannel } from "@xpell/agent";
import {
  WhatsAppChannel,
  createWhatsAppWebhookPath,
  normalizeWhatsAppWebhook,
  type WhatsAppChannelConfig,
  type WhatsAppVerifiedTextHandoff,
  type WhatsAppWebhookPolicy,
} from "@xpell/agent-channel-whatsapp";

const whatsAppConfig: WhatsAppChannelConfig = {
  _id: "whatsapp-consumer",
  _phone_number_id: "123456789012345",
  _access_token: "test-access-token-without-real-account",
  _app_secret: "test-app-secret-without-real-account",
  _verify_token: "test-verify-token-without-real-account",
  _graph_api_version: "v22.0",
};
const whatsAppChannel: XChannel = new WhatsAppChannel(whatsAppConfig);
createWhatsAppWebhookPath("centrum", whatsAppChannel._id);
normalizeWhatsAppWebhook({ object: "whatsapp_business_account", entry: [] }, "123456789012345");

const verifiedHandoff: WhatsAppVerifiedTextHandoff = async event => {
  const originalTimestamp: number | undefined = event._message._timestamp;
  void originalTimestamp;
};
const singleTextPolicy: WhatsAppWebhookPolicy = "single-text";
const handedOffChannel: XChannel = new WhatsAppChannel({ ...whatsAppConfig, _waba_id: "987654321098765" },
  { _verified_text_handoff: verifiedHandoff });
void singleTextPolicy;
void handedOffChannel;

export type {
  WhatsAppChannelDependencies, WhatsAppRouteOptions, WhatsAppChannelError,
  WhatsAppChannelErrorCode, WhatsAppDeliveryStatus, WhatsAppWebhookEvents,
} from "@xpell/agent-channel-whatsapp";
