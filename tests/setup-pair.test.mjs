import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { checkAuthSettings, provisionPair } from "../scripts/setup-pair.mjs";

function settings() {
  return {
    NEXT_PUBLIC_SUPABASE_URL: "https://project.example.test",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: randomUUID(),
    SAITNAL_WONSEOK_EMAIL: "won@example.test",
    SAITNAL_YANA_EMAIL: "yana@example.test",
    SAITNAL_WONSEOK_PASSWORD: randomUUID(),
    SAITNAL_YANA_PASSWORD: randomUUID(),
  };
}

function mockProject(users = [], members = []) {
  const rooms = [];
  const admin = {
    async listUsers() {
      return { data: { users } };
    },
    async createUser(input) {
      assert.equal(input.email_confirm, true);
      const user = {
        email: input.email,
        id: randomUUID(),
        app_metadata: input.app_metadata,
        email_confirmed_at: new Date().toISOString(),
      };
      users.push(user);
      return { data: { user } };
    },
  };
  const client = {
    auth: { admin },
    from(table) {
      assert.equal(table, "members");
      return { select: async () => ({ data: members }) };
    },
    async rpc(name, ids) {
      assert.equal(name, "setup_saitnal_pair");
      rooms.push(ids);
      return { data: "one-room" };
    },
  };
  return { users, rooms, client };
}

test("신규 가입이나 익명 접속이 열려 있으면 초기화가 중단된다", async () => {
  const env = settings();
  const verify = (disableSignup, anonymous) =>
    checkAuthSettings(env, async (url, options) => {
      assert.equal(url.pathname, "/auth/v1/settings");
      assert.equal(options.headers.apikey, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
      return Response.json({
        disable_signup: disableSignup,
        external: { anonymous_users: anonymous, email: true },
      });
    });
  await assert.rejects(verify(false, false), /신규 가입/);
  await assert.rejects(verify(true, true), /익명 로그인/);
  await assert.rejects(verify(undefined, false), /신규 가입/);
  await verify(true, false);
});

test("두 계정 모두 검증한 뒤 생성하고, 중단 후 재실행해도 UID와 비밀번호를 보존한다", async () => {
  const env = settings();
  const { client, users, rooms } = mockProject();
  const { createUser } = client.auth.admin;
  await assert.rejects(provisionPair(client, { ...env, SAITNAL_YANA_PASSWORD: "" }), /비밀번호/);
  assert.equal(users.length, 0);
  client.auth.admin.createUser = async (input) => {
    const result = await createUser(input);
    throw new Error("응답 손실 " + result.data.user.id);
  };
  await assert.rejects(provisionPair(client, env), /응답 손실/);
  assert.equal(users.length, 1);
  assert.equal(rooms.length, 0);
  const first = users[0].id;
  client.auth.admin.createUser = createUser;
  await provisionPair(client, env);
  await provisionPair(client, settings());
  assert.equal(users.length, 2);
  assert.equal(users[0].id, first);
  assert.deepEqual(rooms[0], { wonseok: first, yana: users[1].id });
  assert.deepEqual(rooms[0], rooms[1]);
});

test("기존 사용자는 관리자가 지정한 UID와 일치할 때만 연결한다", async () => {
  const env = settings();
  const uid = randomUUID();
  const legacy = {
    id: uid,
    email: env.SAITNAL_WONSEOK_EMAIL,
    email_confirmed_at: new Date().toISOString(),
    user_metadata: { saitnal_member: "WONSEOK" },
  };
  const members = [{ user_id: uid, couple_id: "one-room" }];
  const { client, users, rooms } = mockProject([legacy], members);
  await assert.rejects(provisionPair(client, env), /UID/);
  env.SAITNAL_WONSEOK_UID = randomUUID();
  await assert.rejects(provisionPair(client, env), /UID/);
  assert.equal(users.length, 1);
  env.SAITNAL_WONSEOK_UID = uid;
  await provisionPair(client, env);
  assert.equal(rooms[0].wonseok, uid);
  assert.equal(users.length, 2);
});
