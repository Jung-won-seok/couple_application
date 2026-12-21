import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
const dir = fs.mkdtempSync(path.join(tmpdir(), "saitnal-concurrency-")),
  port = String(51000 + Math.floor(Math.random() * 8000)),
  pw = randomBytes(32).toString("hex");
const env = {
  ...process.env,
  PGPASSWORD: pw,
  PGCONNECT_TIMEOUT: "4",
  PGCLIENTENCODING: "UTF8",
};
const run = (bin, args, input) =>
  execFileSync(bin, args, {
    timeout: 25000,
    env,
    windowsHide: true,
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
const args = [
  "-X",
  "-qAt",
  "-h",
  "127.0.0.1",
  "-p",
  port,
  "-d",
  "postgres",
  "-U",
  "tester",
  "-v",
  "ON_ERROR_STOP=1",
];
const sql = (s) => run("psql", args, s).trim();
const a = "10000000-0000-4000-8000-000000000001",
  b = "10000000-0000-4000-8000-000000000002";
const as = (u) =>
  "set role authenticated; set request.jwt.claim.sub='" + u + "'; ";
let started = false,
  server;
try {
  fs.writeFileSync(dir + ".pw", pw + "\n", { mode: 0o600, flag: "wx" });
  run("initdb", [
    "-D",
    dir,
    "-A",
    "scram-sha-256",
    "--no-locale",
    "-E",
    "UTF8",
    "-U",
    "tester",
    "--pwfile=" + dir + ".pw",
  ]);
  console.log("isolated initdb complete");
  // Debian runners reserve the system socket directory for postgres.
  // Keep this ephemeral server and its socket inside our private temp directory.
  const socketArgs = process.platform === "win32" ? [] : ["-k", dir];
  server = spawn("postgres", ["-D", dir, "-h", "127.0.0.1", "-p", port, ...socketArgs], {
    windowsHide: true,
    env,
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 150));
    if (server.exitCode !== null)
      throw Error("isolated postgres failed to start");
    try {
      if (
        sql("show data_directory").replaceAll("\\", "/").toLowerCase() ===
        dir.replaceAll("\\", "/").toLowerCase()
      ) {
        started = true;
        break;
      }
    } catch {}
  }
  if (!started) throw Error("Isolated postgres did not come up");
  const mig = "supabase/migrations";
  sql(
    "create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$; grant usage on schema auth to authenticated; create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,owner_id text,metadata jsonb, unique(bucket_id,name)); alter table storage.objects enable row level security; grant usage on schema storage to authenticated; grant select,insert,delete on storage.objects to authenticated; create schema realtime; create table realtime.messages(extension text); alter table realtime.messages enable row level security; create function realtime.topic() returns text language sql stable as $$select current_setting('test.topic',true)$$; grant usage on schema realtime to authenticated; grant select,insert on realtime.messages to authenticated;" +
      "insert into auth.users values ('" +
      a +
      "'),('" +
      b +
      "');",
  );
  for (const f of fs
    .readdirSync(mig)
    .filter((f) => f.endsWith(".sql"))
    .sort())
    sql(fs.readFileSync(mig + "/" + f, "utf8"));
  const room = sql(
    "set role service_role;select public.setup_saitnal_pair('" +
      a +
      "','" +
      b +
      "');",
  );
  async function hold(s, other) {
    const c = spawn("psql", args, { env, windowsHide: true });
    let e = "";
    c.stderr.on("data", (d) => (e += d));
    const began = new Promise((resolve, reject) => {
      c.stdout.once("data", resolve);
      c.once("exit", () => reject(Error(e)));
    });
    const exit = new Promise((resolve) => c.on("exit", resolve));
    c.stdin.end("begin;" + s + ";select 123;select pg_sleep(1.3);commit;\n");
    await began;
    const start = Date.now();
    const result = other();
    const ms = Date.now() - start;
    assert.equal(await exit, 0, e);
    assert.ok(ms > 400, "expected lock wait " + ms);
    console.log("independent backend wait", ms, "ms");
    return result;
  }
  // Two independent sessions, including an old page racing a revocation.
  const answer = (who, question) =>
    as(who) + "insert into answers(couple_id,question,body) values('" +
    room + "','" + question + "','a')";
  await hold(answer(a, "balance_001"), () => sql(answer(b, "balance_001")));
  for (const who of [a, b]) {
    assert.equal(sql(as(who) + "select count(*) from answers"), "2");
    sql(as(who) + "select public.quiz_access('allow')");
  }
  await hold(as(a) + "select public.quiz_access('withdraw')", () =>
    assert.throws(() => sql(answer(b, "balance_081")), /insufficient_privilege|permission denied|row-level security|42501/),
  );
  assert.equal(sql("select count(*) from answers where question='balance_081'"), "0");
  console.log("simultaneous answers and stale L4 write after withdrawal passed");
  const make = () =>
    sql(
      as(a) +
        "insert into plans(couple_id,kind,title) values('" +
        room +
        "','date','test') returning id||','||change_token",
    ).split(",");
  for (const first of ["post", "delete"]) {
    const [id, token] = make();
    const post =
      as(a) +
      "insert into moments(couple_id,plan_id,body) values('" +
      room +
      "','" +
      id +
      "','first')";
    const del =
      as(b) +
      "select public.delete_seen_plan('" +
      id +
      "',1,'" +
      token +
      "','{}')";
    if (first === "post") {
      assert.equal(await hold(post, () => sql(del)), "changed");
      assert.equal(
        sql(as(b) + "select count(*) from moments where plan_id='" + id + "'"),
        "1",
      );
    } else {
      await hold(del, () =>
        assert.throws(() => sql(post), /Plan unavailable|foreign key/),
      );
      assert.equal(
        sql("select count(*) from plans where id='" + id + "'"),
        "0",
      );
    }
    console.log(first, "first passed");
  }
  const place = sql(as(a) + "insert into places(couple_id,name) values('" + room + "','Park') returning id");
  const visit = (who) => as(who) + "select record_place_visit('" + place + "',1,'2025-01-01',false,null,'','',null,'[]')";
  await hold(visit(a), () => assert.throws(() => sql(visit(b)), /visit changed/));
  assert.equal(sql(as(b) + "select revision from places where id='" + place + "'"), "2");
  console.log("only one simultaneous visit committed");

  const goal = sql(
    as(a) +
      "insert into goals(couple_id,title,unit,target) values('" +
      room +
      "','shared','km',1000) returning id",
  );
  const postGoal = (who, n) =>
    as(who) +
    "insert into goal_entries(couple_id,goal_id,amount) values('" +
    room +
    "','" +
    goal +
    "'," +
    n +
    ")";
  await hold(postGoal(a, 995), () => sql(postGoal(b, 5)));
  assert.equal(
    sql(
      as(b) +
        "select sum(amount) from goal_entries where goal_id='" +
        goal +
        "'",
    ),
    "1000.00",
  );
  console.log("concurrent 995+5 = 1000");
} catch (e) {
  console.error(e.message.slice(-600));
  process.exitCode = 1;
} finally {
  fs.rmSync(dir + ".pw", { force: true });
  if (server && server.exitCode === null)
    run("pg_ctl", ["-D", dir, "-m", "fast", "-w", "stop"]);
  if (
    path.dirname(dir) === tmpdir() &&
    path.basename(dir).startsWith("saitnal-concurrency-")
  )
    fs.rmSync(dir, { recursive: true, force: true });
}
