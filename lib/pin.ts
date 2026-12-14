// Server and provisioning code only. The browser never gets this secret.
import { createHmac } from "node:crypto";

type Person = "wonseok" | "yana";

export function validPin(pin: unknown): pin is string {
  return typeof pin === "string" && /^[0-9]{4}$/.test(pin);
}

function derive(secret: string, purpose: string) {
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error("로그인 서버 키를 확인해 주세요.");
  return createHmac("sha256", Buffer.from(secret, "hex"))
    .update("saitnal:v1:" + purpose)
    .digest("hex");
}

export function pinCredentials(secret: string, person: Person, pin: string) {
  if (!validPin(pin)) throw new Error("숫자 4자리를 입력해 주세요.");
  return {
    email: derive(secret, "identity:" + person).slice(0, 36) + "@saitnal.invalid",
    password: derive(secret, "password:" + person + ":" + pin),
  };
}

export function loginToken(secret: string) {
  return derive(secret, "throttle");
}
