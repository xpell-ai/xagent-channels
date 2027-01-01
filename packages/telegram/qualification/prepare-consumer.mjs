import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const [archive, directory] = process.argv.slice(2);
if (!archive || !directory) throw new Error("Usage: prepare-consumer.mjs <archive> <fresh external directory>");
const dest = resolve(directory);
await mkdir(dest);
await cp(new URL("./consumer/", import.meta.url), dest, { recursive: true });
await cp(resolve(archive), dest + "/telegram.tgz");
await cp(new URL("../tests/", import.meta.url), dest + "/tests", { recursive: true });
const tsconfig = JSON.parse(await readFile(new URL("../tsconfig.test.json", import.meta.url), "utf8"));
await writeFile(dest + "/tsconfig.json", JSON.stringify(tsconfig, null, 2) + "\n");
