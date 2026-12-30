import { cp, mkdir } from "node:fs/promises";

const canonical = new URL("../../../src/", import.meta.url);
const staging = new URL("../.build/", import.meta.url);
await mkdir(staging, { recursive: true });
await cp(new URL("whatsapp/", canonical), new URL("whatsapp/", staging), {
  recursive: true,
});
await cp(new URL("outbound-markdown.ts", canonical), new URL("outbound-markdown.ts", staging));
