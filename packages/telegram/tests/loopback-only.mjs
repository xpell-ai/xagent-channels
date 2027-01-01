import { Socket } from "node:net";

const realConnect = Socket.prototype.connect;
const realFetch = globalThis.fetch;
let denied = 0;

function deny() {
  denied += 1;
  throw new Error("The fixture permits only IPv4 loopback connections");
}

Socket.prototype.connect = function (...args) {
  // Node normalizes connect options into an array before calling this method.
  const input = Array.isArray(args[0]) ? args[0] : args;
  const [options, host] = input;
  if ((typeof options === "object" ? options?.host : host) !== "127.0.0.1") deny();
  return Reflect.apply(realConnect, this, args);
};

globalThis.fetch = function (input, init) {
  const target = new URL(input instanceof Request ? input.url : input);
  if (target.protocol !== "http:" || target.hostname !== "127.0.0.1") deny();
  return realFetch(input, { ...init, redirect: "error" });
};

export const deniedAttempts = () => denied;
