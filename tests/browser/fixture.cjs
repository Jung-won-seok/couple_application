// Local integration test only. Browser networking is limited to loopback and
// synthetic data. RPC and table operations run under the caller's RLS role.
const fs = require("node:fs");
const http = require("node:http");
const { createRequire } = require("node:module");
const { randomUUID } = require("node:crypto");
const project = process.cwd();
const req = createRequire(project + "/package.json");
const { PGlite } = req("@electric-sql/pglite");
const { WebSocketServer } = req("next/dist/compiled/ws");
const { chromium, webkit } = require("playwright");

const path = require("path");
async function createQA(opts = {}) {
  const { port = 3432, apiPort = 54347, empty = true, legacy = false } = opts;
  const dir = path.resolve(opts.dir ?? process.cwd());
  const site = "http://127.0.0.1:" + port,
    local = "http://127.0.0.1:" + apiPort;
  const errors = [],
    logs = [],
    wslog = [],
    blobs = new Map(),
    signatures = new Map();
  const insertFile = async (who, key, buff, mime) => {
    await asUser(who, (tx) =>
      tx.query(
        "insert into storage.objects(bucket_id,name,owner_id,metadata) values ($1,$2,$3,$4)",
        [
          "saitnal-media",
          key,
          who.id,
          JSON.stringify({ mimetype: mime, size: buff.length }),
        ],
      ),
    );
    blobs.set(key, { buff, mime });
  };
  const failures = { upload: 0, remove: 0, insert: 0, sign: 0, delayUpload: 0 };
  const fail = (op) => {
    if (failures[op] > 0) {
      failures[op]--;
      return true;
    }
    return false;
  };
  const users = ["won", "yana"].map((name, i) => ({
    id: "10000000-0000-4000-8000-00000000000" + (i + 1),
    email: name + "@example.test",
    aud: "authenticated",
    role: "authenticated",
    app_metadata: { provider: "email" },
    user_metadata: {},
    created_at: new Date().toISOString(),
  }));
  const pin = String(require("crypto").randomInt(1000, 10000));
  const valid = new Map();
  const db = new PGlite();
  const query = async (sql, args = []) => (await db.query(sql, args)).rows;
  const authToken = (user) => {
    const now = Math.floor(Date.now() / 1000);
    const enc = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
    const token = [
      enc({ alg: "HS256", typ: "JWT" }),
      enc({
        sub: user.id,
        exp: now + 3600,
        iat: now,
        aud: user.aud,
        role: user.role,
        session_id: randomUUID(),
      }),
      enc("local-test-signature"),
    ].join(".");
    valid.set(token, user);
    return {
      access_token: token,
      refresh_token: randomUUID(),
      expires_in: 3600,
      expires_at: now + 3600,
      token_type: "bearer",
      user,
    };
  };
  const mig = path.join(dir, "supabase", "migrations");
  const files = fs
    .readdirSync(mig)
    .filter(
      (x) =>
        x.endsWith(".sql") && (!legacy || x.slice(0, 14) <= "20261214061605"),
    )
    .sort();
  async function setup() {
    await db.exec(
      "create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$; grant usage on schema auth to authenticated; create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,owner_id text,metadata jsonb, unique(bucket_id,name)); alter table storage.objects enable row level security; grant usage on schema storage to authenticated; grant select,insert,delete on storage.objects to authenticated; create schema realtime; create table realtime.messages(extension text); alter table realtime.messages enable row level security; create function realtime.topic() returns text language sql stable as $$select current_setting('test.topic',true)$$; grant usage on schema realtime to authenticated; grant select,insert on realtime.messages to authenticated;",
    );
    for (const u of users)
      await db.query("insert into auth.users values ($1)", [u.id]);
    for (const file of files)
      await db.exec(fs.readFileSync(mig + "/" + file, "utf8"));
    await db.exec("insert into realtime.messages values('presence')");
    await db.exec("set role service_role");
    await db.query(
      "select public.setup_saitnal_pair($1,$2)",
      users.map((x) => x.id),
    );
    await db.exec("reset role");
  }
  const asUser = (user, cb) =>
    db.transaction(async (tx) => {
      await tx.exec("set local role authenticated");
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [
        user.id,
      ]);
      return cb(tx);
    });
  const allowed = new Set(
    "members couples answers wishes plans moments goals media media_cleanup goal_entries songs places place_reviews place_media place_plan_links homes about_cards quiz_invites goal_changes".split(
      " ",
    ),
  );
  function field(key) {
    if (!/^[a-z_]+$/.test(key)) throw new Error("Unexpected field");
    return '"' + key + '"';
  }
  async function rest(user, url, body, request) {
    const table = url.pathname.split("/").at(-1);
    if (table === "claim_saitnal_event") {
      const result = await asUser(user, (tx) =>
        tx.query("select public.claim_saitnal_event() as claim"),
      );
      return [200, result.rows[0].claim];
    }
    if (table === "save_profile") {
      await asUser(user, (tx) =>
        tx.query("select public.save_profile($1,$2,$3,$4,$5)", [
          body.nick,
          body.since_day,
          body.photo_path,
          body.birthday_day,
          body.change_birthday,
        ]),
      );
      return [204];
    }
    if (url.pathname === "/rest/v1/rpc/archived_places") {
      const res = await asUser(user, (tx) =>
        tx.query(
          "select row_to_json(p) as value from public.archived_places() p limit $1 offset $2",
          [
            Number(url.searchParams.get("limit") || 1000),
            Number(url.searchParams.get("offset") || 0),
          ],
        ),
      );
      return [200, res.rows.map((r) => r.value)];
    }
    if (
      url.pathname.startsWith("/rest/v1/rpc/") &&
      [
        "quiz_access",
        "delete_seen_plan",
        "change_my_moment",
        "save_visit_review",
        "record_place_visit",
        "claim_media_thumbnail",
        "release_media_thumbnail",
        "queue_abandoned_upload",
        "complete_media_thumbnail",
        "register_media_thumbnail",
        "archive_place",
        "restore_place",
        "save_home",
        "remove_home",
        "set_place_cover",
        "attach_place_media",
      ].includes(table)
    ) {
      const params = Object.keys(body)
        .map((k, i) => field(k) + " => $" + (i + 1))
        .join(",");
      const res = await asUser(user, (tx) =>
        tx.query(
          "select public." + field(table) + "(" + params + ") as value",
          Object.values(body).map((v) =>
            v && typeof v === "object" ? JSON.stringify(v) : v,
          ),
        ),
      );
      return [200, res.rows[0].value];
    }
    if (table === "media" && request.method === "POST" && fail("insert"))
      return [400, { code: "P0001", message: "QA transient insert error" }];
    if (!allowed.has(table)) return [404, { message: "Unknown path" }];
    const object = (request.headers.accept || "").includes("vnd.pgrst.object");
    const args = [];
    const add = (v) => {
      args.push(v && typeof v === "object" ? JSON.stringify(v) : v);
      return "$" + args.length;
    };
    const matches = [];
    for (const [k, v] of url.searchParams) {
      if (v.startsWith("like."))
        matches.push(field(k) + " like " + add(v.slice(5)));
      if (v.startsWith("eq."))
        matches.push(
          field(k) +
            "=" +
            add(v === "eq.true" ? true : v === "eq.false" ? false : v.slice(3)),
        );
      if (v.startsWith("neq.")) matches.push(field(k) + "<>" + add(v.slice(4)));
      if (v.startsWith("not.in.(")) {
        const excluded = v.slice(8,-1).split(",").map(s=>add(s));
        matches.push(field(k)+" not in ("+excluded.join(",")+")");
      }
      if (v.startsWith("in.(")) {
        const parts = v
          .slice(4, -1)
          .split(",")
          .map((s) => add(s.replaceAll('"', "")));
        matches.push(field(k) + " in (" + parts.join(",") + ")");
      }
      if (v === "is.null" || v === "not.is.null")
        matches.push(
          field(k) + (v === "is.null" ? " IS NULL" : " IS NOT NULL"),
        );
      if (v.startsWith("gt.")) matches.push(field(k) + ">" + add(v.slice(3)));
    }
    const where = matches.length ? " where " + matches.join(" and ") : "";
    const incoming = Array.isArray(body) ? body : [body];
    const cols = Object.keys(incoming[0] || {});
    const op = request.method;
    const sel = url.searchParams.get("select");
    const fn = sel && sel !== "*" ? sel.split(",").map(field).join(",") : "*";
    let query;
    if (op === "GET") {
      const ord = url.searchParams.get("order");
      const order = ord
        ? " order by " +
          ord
            .split(",")
            .map(
              (x) =>
                field(x.split(".")[0]) +
                (x.includes(".desc") ? " desc" : " asc"),
            )
            .join(",")
        : "";
      query =
        "select " +
        fn +
        " from " +
        field(table) +
        where +
        order +
        " limit " +
        add(Number(url.searchParams.get("limit") || 300)) +
        " offset " +
        add(Number(url.searchParams.get("offset") || 0));
    } else if (op === "POST") {
      query =
        "insert into " +
        field(table) +
        " (" +
        cols.map(field).join(",") +
        ") values " +
        incoming
          .map((row) => "(" + cols.map((k) => add(row[k])).join(",") + ")")
          .join(",");
      const pref = request.headers.prefer || "";
      if (pref.includes("resolution=ignore-duplicates"))
        query += " on conflict do nothing";
      else if (pref.includes("resolution=merge-duplicates")) {
        const target = (url.searchParams.get("on_conflict") || "id")
          .split(",")
          .map(field);
        const changes = cols.map(field).filter((k) => !target.includes(k));
        query +=
          " on conflict (" +
          target.join(",") +
          ") " +
          (changes.length
            ? "do update set " +
              changes.map((k) => k + "=excluded." + k).join(",")
            : "do nothing");
      }
    } else if (op === "PATCH" && where) {
      query =
        "update " +
        field(table) +
        " set " +
        cols.map((k) => field(k) + "=" + add(body[k])).join(",") +
        where;
    } else if (op === "DELETE" && where) {
      query = "delete from " + field(table) + where;
    } else return [405];
    if (op !== "GET" && sel) query += " returning " + fn;
    if (op !== "GET" && !sel) {
      await asUser(user, (tx) => tx.query(query, args));
      return [op === "POST" ? 201 : 204];
    }
    const res = await asUser(user, (tx) =>
      tx.query(
        "with result as (" +
          query +
          ") select row_to_json(r) val from result r",
        args,
      ),
    );
    const rows = res.rows.map((x) => x.val);
    if (object && rows.length !== 1)
      return [
        406,
        {
          message: "Expected one object",
          code: "PGRST116",
          details: "The result contains " + rows.length + " rows",
        },
      ];
    return [200, object ? rows[0] : rows];
  }

  const session = await setup();
  await db.query(
    "update members set nickname=case when slot=1 then '하늘' else '보라' end",
  );
  const room = (await query("select id from public.couples"))[0].id;
  const datePlan = (
    await asUser(users[0], (tx) =>
      tx.query(
        "insert into public.plans(couple_id,kind,title,category,start_day,end_day,stops) values ($1,'date','호숫가 산책','여행','2026-12-13','2026-12-13',$2) returning id",
        [
          room,
          JSON.stringify([
            {
              name: "호수 공원",
              day: "2026-12-13",
              time: "13:30",
              url: "",
              memo: "",
            },
          ]),
        ],
      ),
    )
  ).rows[0].id;
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, local),
      pathname = decodeURIComponent(url.pathname);
    const origin = request.headers.origin || "";
    if (/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))
      response.setHeader("access-control-allow-origin", origin);
    response.setHeader(
      "access-control-allow-headers",
      request.headers["access-control-request-headers"] || "*",
    );
    response.setHeader(
      "access-control-allow-methods",
      "GET,POST,PATCH,HEAD,DELETE,OPTIONS,PUT",
    );
    response.setHeader(
      "access-control-expose-headers",
      "Content-Range,Accept-Ranges,Content-Length",
    );
    const send = (n, data) => {
      response.writeHead(n, { "Content-Type": "application/json" });
      response.end(data === undefined ? "" : JSON.stringify(data));
    };
    const method = request.method;
    if (method === "OPTIONS") return send(204);
    const missing = () =>
      send(404, {
        statusCode: "404",
        error: "Not Found",
        message: "File missing",
      });
    try {
      const raw = [];
      for await (const bytes of request) raw.push(bytes);
      const buf = Buffer.concat(raw),
        ct = request.headers["content-type"] || "";
      const body =
        buf.length > 0 && ct.includes("application/json")
          ? JSON.parse(buf.toString())
          : null;
      const token = request.headers.authorization?.split(" ")[1];
      const user = valid.get(token);
      logs.push([user?.id.slice(-1) ?? "-", method, pathname]);
      if (
        (method === "GET" || method === "HEAD") &&
        pathname.startsWith("/storage/v1/object/sign/")
      ) {
        const path = pathname.replace(
            "/storage/v1/object/sign/saitnal-media/",
            "",
          ),
          tk = url.searchParams.get("token");
        const file = blobs.get(path);
        if (signatures.get(tk) !== path || !file) return missing();
        const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)/);
        const { buff, mime } = file;
        const start = Number(range?.[1] || 0),
          end = Math.min(
            buff.length - 1,
            Number(range?.[2] || buff.length - 1),
          );
        response.setHeader("Accept-Ranges", "bytes");
        response.setHeader("Content-Type", mime);
        if (start > end) {
          response.writeHead(416);
          response.end();
          return;
        }
        if (range)
          response.setHeader(
            "Content-Range",
            "bytes " + start + "-" + end + "/" + buff.length,
          );
        response.setHeader("Content-Length", end - start + 1);
        response.writeHead(range ? 206 : 200);
        response.end(
          method === "HEAD" ? undefined : buff.subarray(start, end + 1),
        );
        return;
      }
      if (
        token &&
        token === process.env.SUPABASE_SERVICE_ROLE_KEY &&
        [
          "/rest/v1/rpc/r2_budget",
          "/rest/v1/rpc/drive_assets",
          "/rest/v1/rpc/storage_alerts",
        ].includes(pathname)
      ) {
        const fn = pathname.split("/").at(-1);
        const result = await db.transaction(async (tx) => {
          await tx.exec("set local role service_role");
          return (
            await tx.query("select public." + fn + "($1,$2::jsonb) val", [
              body.action || body.operation,
              JSON.stringify(body.input),
            ])
          ).rows[0].val;
        });
        return send(200, result);
      }
      if (!user) return send(401, { message: "Test session required" });
      if (pathname === "/auth/v1/user") return send(200, user);
      if (pathname === "/auth/v1/logout") {
        valid.delete(token);
        return send(204);
      }
      if (pathname.startsWith("/rest/v1/"))
        return send(...(await rest(user, url, body, request)));
      if (pathname.startsWith("/storage/v1/object/")) {
        const isSign = pathname.includes("/object/sign/");
        const key = pathname.replace(
          /^\/storage\/v1\/object\/(sign\/|authenticated\/)?/,
          "",
        );
        const [bucket, ...base] = key.split("/"),
          filename = base.join("/");
        if (bucket !== "saitnal-media") return missing();
        if (isSign) {
          if (fail("sign")) return send(400, { message: "QA sign error" });
          const sign = async (path) => {
            const result = await asUser(user, (tx) =>
              tx.query(
                "select name from storage.objects where bucket_id=$1 and name=$2",
                [bucket, path],
              ),
            );
            if (!result.rows.length)
              return { error: "missing", signedURL: null, path };
            const t = randomUUID();
            signatures.set(t, path);
            return {
              error: null,
              signedURL: "/object/sign/" + bucket + "/" + path + "?token=" + t,
              path,
            };
          };
          if (body?.paths)
            return send(200, await Promise.all(body.paths.map(sign)));
          const one = await sign(filename);
          return one.signedURL ? send(200, one) : missing();
        }
        if (method === "DELETE") {
          if (fail("remove"))
            return send(400, { message: "QA transient delete failure" });
          const removed = await asUser(user, (tx) =>
            tx.query(
              "delete from storage.objects where bucket_id=$1 and name=any($2::text[]) returning name,id",
              [bucket, body?.prefixes ?? [filename]],
            ),
          );
          for (const f of removed.rows) blobs.delete(f.name);
          return send(200, removed.rows);
        }
        if (method === "POST" || method === "PUT") {
          if (fail("upload"))
            return send(400, {
              message: "QA transient upload failure",
              error: "temporary",
              statusCode: "400",
            });
          if (failures.delayUpload)
            await new Promise((r) => setTimeout(r, failures.delayUpload));
          if (response.destroyed) return;
          if (!filename) return missing();
          if (blobs.has(filename))
            return send(409, {
              message: "The resource already exists",
              error: "Duplicate",
              statusCode: "409",
            });
          let buff = buf,
            mime = ct;
          if (ct.includes("multipart/form-data")) {
            const form = await new Response(buf, {
              headers: { "Content-Type": ct },
            }).formData();
            const file = Array.from(form.values()).find(
              (x) => typeof x !== "string",
            );
            if (!file) return send(400, { message: "QA invalid upload form" });
            buff = Buffer.from(await file.arrayBuffer());
            mime = file.type;
          }
          await insertFile(user, filename, buff, mime);
          return send(200, { Key: key, Id: randomUUID() });
        }
      }
      errors.push("Missing route " + method + " " + pathname);
      return send(404, { message: "Unmocked endpoint " + pathname });
    } catch (err) {
      errors.push(
        "QA backend " + method + " failed " + (err.code ?? "unknown"),
      );
      return send(400, { message: err.message, code: err.code });
    }
  });
  const ws = new WebSocketServer({ server });
  const joined = new Map();
  function frame(socket, topic, joinRef, ref, event, payload) {
    if (socket.readyState !== 1) return;
    socket.send(
      JSON.stringify(
        socket.v2
          ? [joinRef, ref, topic, event, payload]
          : { join_ref: joinRef, ref, topic, event, payload },
      ),
    );
  }
  function sync(topic) {
    const family = joined.get(topic);
    if (!family) return;
    const state = {};
    for (const member of family.values()) {
      if (!member.meta) continue;
      (state[member.key] ??= { metas: [] }).metas.push(member.meta);
    }
    for (const [socket, member] of family)
      frame(socket, topic, member.joinRef, null, "presence_state", state);
  }
  ws.on("connection", (socket, request) => {
    const params = new URL(request.url, "http://127.0.0.1").searchParams;
    socket.v2 = params.get("vsn") === "2.0.0";
    socket.on("message", async (raw) => {
      let parsed;
      try {
        parsed = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const [joinRef, ref, topic, event, payload] = Array.isArray(parsed)
        ? parsed
        : [
            parsed.join_ref,
            parsed.ref,
            parsed.topic,
            parsed.event,
            parsed.payload,
          ];
      const reply = (status = "ok", response = {}) =>
        frame(socket, topic, joinRef, ref, "phx_reply", { status, response });
      const team = joined.get(topic) || new Map();
      const member = team.get(socket);
      if (event === "phx_join") {
        const who = valid.get(payload.access_token);
        if (!who || !payload.config?.private)
          return reply("error", { reason: "No test session" });
        const canRead = await asUser(who, async (tx) => {
          await tx.query("select set_config('test.topic',$1,true)", [
            topic.replace(/^realtime:/, ""),
          ]);
          return (
            (await tx.query("select extension from realtime.messages limit 1"))
              .rows.length === 1
          );
        });
        if (!canRead) return reply("error", { reason: "Topic not authorized" });
        if (socket.readyState !== 1) return;
        team.set(socket, {
          key: payload.config?.presence?.key || randomUUID(),
          joinRef,
          user: who,
          meta: null,
        });
        joined.set(topic, team);
        wslog.push([
          "join",
          topic.slice(-4),
          who.id.slice(-1),
          payload.config.private,
        ]);
        reply("ok", { postgres_changes: [] });
        sync(topic);
        return;
      }
      if (event === "presence" && member) {
        if (payload.event === "track") {
          try {
            await asUser(member.user, async (tx) => {
              await tx.query("select set_config('test.topic',$1,true)", [
                topic.replace(/^realtime:/, ""),
              ]);
              await tx.query(
                "insert into realtime.messages values('presence')",
              );
            });
          } catch {
            return reply("error", { reason: "Publish not authorized" });
          }
        }
        member.meta =
          payload.event === "track"
            ? { ...payload.payload, phx_ref: randomUUID() }
            : null;
        wslog.push([payload.event, topic.slice(-4), member.user.id.slice(-1)]);
        reply();
        sync(topic);
        return;
      }
      if (event === "phx_leave") {
        team.delete(socket);
        wslog.push(["leave", topic.slice(-4)]);
        reply();
        sync(topic);
        return;
      }
      reply();
    });
    socket.on("close", () => {
      for (const [topic, family] of joined)
        if (family.delete(socket)) sync(topic);
    });
  });

  let browser;

  const close = async () => {
    await browser?.close();

    for (const s of ws.clients) s.terminate();
    ws.close();
    server.close();
    server.closeAllConnections();
    await db.close();
  };
  try {
    await new Promise((resolve, reject) =>
      server.once("error", reject).listen(apiPort, "127.0.0.1", resolve),
    );
    browser = opts.webkit
      ? await webkit.launch({ headless: true })
      : await chromium.launch({
          executablePath: process.env.SAITNAL_TEST_CHROME || undefined,
          headless: true,
        });
    async function open(
      who = "wonseok",
      {
        width = 402,
        height = 874,
        tab = "date",
        timezoneId = "Asia/Seoul",
        login = true,
        reducedMotion = "no-preference",
        dpr = 2,
        standalone = false,
        serviceWorkers = "block",
      } = {},
    ) {
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: dpr,
        locale: "ko-KR",
        isMobile: true,
        hasTouch: true,
        timezoneId,
        reducedMotion,
        serviceWorkers,
      });
      await context.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin === site && url.pathname === "/api/login") {
          const { person, password } = route.request().postDataJSON();
          const user =
            person === "wonseok"
              ? users[0]
              : person === "yana"
                ? users[1]
                : undefined;
          if (!user || password !== pin) return route.fulfill({ status: 401 });
          return route.fulfill({ status: 200, json: authToken(user) });
        }
        // Simulate an unavailable SDK locally. Never send a map key or contact the provider.
        if (
          url.origin === "https://oapi.map.naver.com" &&
          url.pathname === "/openapi/v3/maps.js" &&
          route.request().resourceType() === "script"
        )
          return route.fulfill({
            status: 503,
            body: "",
            contentType: "application/javascript",
          });
        if (url.origin === site && url.pathname === "/api/places/search")
          return route.fulfill({ json: { items: [] } });
        if (
          url.origin === site &&
          url.pathname === "/api/media" &&
          route.request().postDataJSON()?.action === "read"
        )
          return route.fulfill({
            status: 507,
            json: { reason: "b", blocked: true },
          });
        if (
          (url.origin === site &&
            ["/api/drive", "/api/storage"].includes(url.pathname)) ||
          url.origin === "http://127.0.0.1:8792"
        )
          return route.continue();
        if (
          url.origin === site &&
          url.pathname.startsWith("/api/") &&
          url.pathname !== "/api/version"
        ) {
          errors.push(
            "Unexpected local endpoint " +
              url.pathname.split("/").slice(0, 3).join("/"),
          );
          return route.abort();
        }
        if (
          url.origin === "http://127.0.0.1:" + (opts.appApiPort ?? 54347) &&
          url.origin !== local
        ) {
          url.port = String(apiPort);
          return route.continue({ url: String(url) });
        }
        if (
          [site, local].includes(url.origin) ||
          ["blob:", "data:"].includes(url.protocol)
        )
          return route.continue();
        errors.push("Rejected non-fixture host " + url.origin);
        return route.abort();
      });
      if (standalone)
        await context.addInitScript(() =>
          Object.defineProperty(navigator, "standalone", { value: true }),
        );
      await context.routeWebSocket("**/*", (socket) => {
        const url = new URL(socket.url());
        if (
          ![
            "ws://127.0.0.1:" + (opts.appApiPort ?? 54347),
            "ws://127.0.0.1:" + apiPort,
          ].includes(url.origin) ||
          url.pathname !== "/realtime/v1/websocket"
        ) {
          errors.push("Rejected unexpected WS connection");
          return socket.close();
        }
        const { WebSocket } = req("next/dist/compiled/ws");
        const ws = new WebSocket(
          "ws://127.0.0.1:" +
            apiPort +
            "/realtime/v1/websocket?vsn=" +
            encodeURIComponent(url.searchParams.get("vsn")),
        );
        let queue = [];
        ws.on("open", () => {
          queue.forEach((d) => ws.send(d));
          queue = [];
        });
        ws.on("message", (d) => {
          try {
            socket.send(d.toString());
          } catch {}
        });
        socket.onMessage((s) =>
          ws.readyState === 1 ? ws.send(s) : queue.push(s),
        );
        ws.on("error", () => void socket.close().catch(() => {}));
        socket.onClose(() => ws.close());
      });
      const p = await context.newPage();
      p.on("pageerror", (e) => errors.push("browser: " + e.message));
      p.setDefaultTimeout(5500);
      await p.addInitScript(() =>
        document.addEventListener("DOMContentLoaded", () => {
          const el = document.createElement("style");
          el.textContent = "nextjs-portal{display:none!important}";
          document.head.append(el);
        }),
      );
      await p.goto(site, { waitUntil: "domcontentloaded", timeout: 85000 });
      await p
        .locator("label[data-person=won]")
        .waitFor({ state: "visible", timeout: 30000 });
      if (login) {
        await p
          .locator(
            "label[data-person=" + (who === "yana" ? "yana" : "won") + "]",
          )
          .click();
        await p.locator("input[name=password]").fill(pin);
        await p.getByRole("button", { name: "로그인", exact: true }).click();
        await p
          .locator("nav.tabs")
          .waitFor({ state: "visible", timeout: 20000 });
        if (tab && tab !== "home")
          await p
            .locator("nav.tabs button")
            .nth(["home", "calendar", "date", "album", "us"].indexOf(tab))
            .click();
      }
      return p;
    }
    const tables = (table) => {
      if (!allowed.has(table)) throw Error("Unknown table");
      return query("select * from public." + field(table));
    };
    const restAs = async (person, route, method = "GET", json) => {
      if (!users.includes(person)) throw Error("Use one of qa.users");
      const token = authToken(person).access_token;
      try {
        const r = await fetch(local + "/rest/v1/" + route, {
          method,
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + token,
          },
          body: json ? JSON.stringify(json) : undefined,
        });
        const message = await r.text();
        if (!r.ok) throw Error("Fixture HTTP " + r.status + " " + message);
        return message ? JSON.parse(message) : null;
      } finally {
        valid.delete(token);
      }
    };
    return {
      site,
      local,
      dir,
      db,
      query,
      authToken,
      loginPin: pin,
      tables,
      files: blobs,
      logs,
      wslog,
      errors,
      browser,
      open,
      close,
      failures,
      users,
      room,
      datePlan,
      migrations: files,
      asUser,
      restAs,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
module.exports = { createQA };
