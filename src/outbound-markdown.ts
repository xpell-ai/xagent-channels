const TEXT_LIMIT = 4_096;
const inlineTokens = /\\([\\`*_[\]~()#<>+\-!.])|(`+)([^`\n]+)\2|(!?)\[([^\]\n]+)\]\(([^()\s]+(?:\([^()\s]*\)[^()\s]*)*)\)|https?:\/\/[^\s<>]+|(\*\*|__|~~|\*|_)(?![\s*_~])(.+?)(?<![\s*_~])\7/gu;

type Provider = "telegram" | "whatsapp";
type Style = "bold" | "italic" | "strike" | "code" | "quote";
type Text = { wire: string; visible: string };

const telegramTags: Record<Style, string> = {
  bold: "b", italic: "i", strike: "s", code: "code", quote: "blockquote",
};
const whatsappMarks: Record<Style, string> = {
  bold: "*", italic: "_", strike: "~", code: "`", quote: "> ",
};

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function literal(text: string, provider: Provider): Text {
  return { wire: provider === "telegram" ? escapeHtml(text) : text, visible: text };
}

function decorate(text: Text, style: Style, provider: Provider): Text {
  if (provider === "telegram") {
    const tag = telegramTags[style];
    // Telegram cannot nest code in another entity, or a link inside a quote.
    if (text.wire.includes("<code>") || text.wire.includes("<" + tag + ">") ||
        (style === "quote" && text.wire.includes("<a "))) {
      return style === "quote"
        ? { wire: "&gt; " + text.wire, visible: "> " + text.visible } : text;
    }
    return { ...text, wire: "<" + tag + ">" + text.wire + "</" + tag + ">" };
  }
  const marker = whatsappMarks[style];
  // WhatsApp has no escaping mechanism for a literal delimiter inside a span.
  if (style !== "quote" && text.wire.includes(marker)) return text;
  return { ...text, wire: marker + text.wire + (style === "quote" ? "" : marker) };
}

function safeHref(value: string): boolean {
  if (!/^https?:\/\//iu.test(value) || /[\u0000-\u001f\u007f]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.hostname !== "" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function renderInline(line: string, provider: Provider, depth = 0): Text {
  const result = { wire: "", visible: "" };
  const append = (part: Text) => {
    result.wire += part.wire;
    result.visible += part.visible;
  };
  let cursor = 0;
  for (const match of line.matchAll(inlineTokens)) {
    const at = match.index;
    const [raw, escaped, ticks, code, image, label, href, marker, content] = match;
    append(literal(line.slice(cursor, at), provider));
    cursor = at + raw.length;
    if (escaped !== undefined) {
      append(literal(escaped, provider));
    } else if (ticks !== undefined && code?.trim()) {
      append(decorate(literal(code, provider), "code", provider));
    } else if (label !== undefined && href !== undefined && !image && safeHref(href)) {
      const rendered = depth < 2 ? renderInline(label, provider, depth + 1) : literal(label, provider);
      append(provider === "telegram" && !rendered.wire.includes("<code>")
        ? { ...rendered, wire: '<a href="' + escapeHtml(href) + '">' + rendered.wire + "</a>" }
        : { wire: rendered.wire + literal(" (" + href + ")", provider).wire,
          visible: rendered.visible + " (" + href + ")" });
    } else if (marker !== undefined && content !== undefined &&
        line[at - 1] !== marker[0] && line[cursor] !== marker[0] &&
        !/[\p{L}\p{N}]/u.test(line[at - 1] ?? "") &&
        !/[\p{L}\p{N}]/u.test(line[cursor] ?? "")) {
      const rendered = depth < 2 ? renderInline(content, provider, depth + 1) : literal(content, provider);
      const style = marker === "~~" ? "strike" : marker.length === 2 ? "bold" : "italic";
      append(decorate(rendered, style, provider));
    } else {
      append(literal(raw, provider));
    }
  }
  append(literal(line.slice(cursor), provider));
  return result;
}

/** Prepare one transport payload without changing the Agent's canonical text. */
export function formatOutboundMarkdown(
  text: string, provider: Provider,
): { text: string; parseMode?: "HTML" } | undefined {
  // The supported syntax cannot shrink a message of arbitrary size.
  if (text.length > TEXT_LIMIT * 2) return undefined;
  let fence: string | undefined;
  const lines = text.split("\n").map((line): Text => {
    const delimiter = /^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1];
    if (fence || delimiter) {
      if (!fence) fence = delimiter;
      else if (delimiter?.[0] === fence[0] && delimiter.length >= fence.length &&
        line.trim() === delimiter) fence = undefined;
      return literal(line, provider);
    }
    const heading = /^ {0,3}#{1,6}[ \t]+(.+)$/u.exec(line);
    if (heading) return decorate(renderInline(heading[1], provider), "bold", provider);
    const quote = /^ {0,3}>[ \t](.+)$/u.exec(line);
    if (quote) return decorate(renderInline(quote[1], provider), "quote", provider);
    const item = /^([ \t]*)([-+*]|\d{1,9}\.)[ \t]+(.+)$/u.exec(line);
    if (item) {
      const bullet = item[2].endsWith(".") ? item[2] : provider === "telegram" ? "•" : "-";
      const prefix = item[1] + bullet + " ";
      const detail = renderInline(item[3], provider);
      return { wire: prefix + detail.wire, visible: prefix + detail.visible };
    }
    return renderInline(line, provider);
  });
  const wire = lines.map(line => line.wire).join("\n");
  const visible = lines.map(line => line.visible).join("\n");
  if ((provider === "telegram" ? visible : wire).length > TEXT_LIMIT) {
    return text.length <= TEXT_LIMIT ? { text } : undefined;
  }
  if (provider === "whatsapp") return { text: wire };
  return wire === escapeHtml(visible) ? { text: visible } : { text: wire, parseMode: "HTML" };
}
