import test from "node:test";
import assert from "node:assert/strict";
import { assetFixture } from "./assets-fixture.mjs";
import { categories } from "../lib/model.ts";

test("분류 확장 전후에 일정, 앨범, 장소 연결과 접근 제어를 보존한다", async (t) => {
  const snapshot = async (q) =>
    Promise.all(
      [
        "select * from plans order by id",
        "select * from media order by id",
        "select * from place_media order by id",
        "select * from place_plan_links order by id",
        "select * from storage.objects order by name",
        "select * from couples",
        "select relrowsecurity,relacl::text from pg_class where oid='public.plans'::regclass",
        "select * from pg_policies where schemaname='public' and tablename='plans' order by policyname",
        "select attname,attacl::text from pg_attribute where attrelid='public.plans'::regclass order by attnum",
        "select conname,pg_get_constraintdef(oid) from pg_constraint where conrelid='public.plans'::regclass and conname<>'plans_category_check' order by conname",
      ].map((sql) => q(sql)),
    );
  let before;
  const { q, as, room, A, B, C } = await assetFixture(t, {
    fullHistory: true,
    async beforeCategories({ q, as, room, A }) {
      await as(A);
      const [plan] = await q(
        "insert into plans(couple_id,kind,title,category,start_day,end_day) values ($1,'date','Old trip','여행','2026-11-23','2026-11-25') returning id",
        [room],
      );
      await assert.rejects(
        q("update plans set category='데이트'"),
        /plans_category_check/,
      );
      const [place] = await q(
        "insert into places(couple_id,name) values ($1,'Park') returning id",
        [room],
      );
      const path = room + "/" + A + "/" + crypto.randomUUID() + ".jpg";
      await q(
        "insert into storage.objects(bucket_id,name) values ('saitnal-media',$1)",
        [path],
      );
      const [photo] = await q(
        "insert into media(couple_id,path,mime,day,plan_id) values ($1,$2,'image/jpeg','2026-11-24',$3) returning id",
        [room, path, plan.id],
      );
      await q(
        "insert into place_media(couple_id,place_id,media_id) values ($1,$2,$3)",
        [room, place.id, photo.id],
      );
      await q(
        "insert into place_plan_links(couple_id,place_id,plan_id) values ($1,$2,$3)",
        [room, place.id, plan.id],
      );
      before = await snapshot(q);
    },
  });
  await as(A);
  assert.ok(before);
  assert.deepEqual(await snapshot(q), before);
  const add = (cat) =>
    q(
      "insert into plans(couple_id,kind,title,category,start_day,end_day) values($1,'date',$2,$2,current_date,current_date) returning id",
      [room, cat],
    );
  const ids = [];
  for (const cat of categories) ids.push((await add(cat))[0].id);
  await assert.rejects(add("임의분류"), /plans_category_check/);
  await assert.rejects(
    q("update plans set category='Свидание'"),
    /plans_category_check/,
  );
  await assert.rejects(
    q("update places set category='데이트'"),
    /places_category_check/,
  );
  await as(B);
  for (const [i, id] of ids.entries()) {
    assert.equal(
      (await q("select category from plans where id=$1", [id]))[0].category,
      categories[i],
    );
    await q("update plans set category=$1 where id=$2", [
      categories[(i + 1) % categories.length],
      id,
    ]);
  }
  await as(A);
  for (const [i, id] of ids.entries()) {
    const cat = categories[(i + 1) % categories.length];
    assert.deepEqual(
      await q("select id from plans where id=$1 and category=$2", [id, cat]),
      [{ id }],
    );
  }
  await as(C);
  assert.deepEqual(await q("select * from plans"), []);
  await assert.rejects(add("데이트"), /row-level security/);
});

test("a confirmation made before a partner writes a moment cannot remove it", async (t) => {
  const { q, db, room, A, B, C, as } = await assetFixture(t, { fullHistory: true });
  await as(A);
  const [p] = await q(
    "insert into plans(couple_id,kind,title) values($1,'date','Together') returning *",
    [room],
  );
  await as(B);
  const [seen] = await q("select * from plans where id=$1", [p.id]);
  await as(A);
  const [m] = await q(
    "insert into moments(couple_id,plan_id,body) values($1,$2,'first') returning *",
    [room, p.id],
  );
  await as(B);
  const remove = async (plan, moments = {}) =>
    (
      await q("select public.delete_seen_plan($1,$2,$3,$4::jsonb) result", [
        plan.id,
        plan.revision,
        plan.change_token,
        JSON.stringify(moments),
      ])
    )[0].result;
  // The old client used the visible revision and could delete a newly written moment.
  if (!seen.change_token) {
    await q("delete from plans where id=$1 and revision=$2", [
      p.id,
      seen.revision,
    ]);
    assert.equal(
      (await q("select * from moments")).length,
      1,
      "stale delete lost the new moment",
    );
  }
  assert.equal(await remove(seen), "changed");
  assert.equal((await q("select * from moments")).length, 1);
  await assert.rejects(
    q("delete from plans where id=$1", [p.id]),
    /permission denied/,
  );
  const current = async () =>
    (await q("select * from plans where id=$1", [p.id]))[0];
  // A mixed refresh may contain a new plan token but an old comments list.
  assert.equal(await remove(await current()), "changed");
  const tokens = { [m.id]: m.change_token };
  const before = await current();
  const write = (body, token) =>
    q("select public.change_my_moment($1,$2,$3,$4) result", [
      p.id,
      m.id,
      token,
      body,
    ]).then((r) => r[0].result);
  await assert.rejects(
    q("update moments set body='wrong'"),
    /permission denied/,
  );
  assert.equal(await write("wrong", m.change_token), "changed");
  await as(A);
  assert.equal(await write("edited", m.change_token), "saved");
  await as(B);
  assert.equal(await remove(before, tokens), "changed");
  assert.equal(await remove(await current(), tokens), "changed");
  const [edited] = await q("select * from moments");
  assert.equal(edited.body, "edited");
  await as(A);
  const old = await current();
  assert.equal(await write(null, edited.change_token), "removed");
  await as(B);
  assert.equal(await remove(old, { [m.id]: edited.change_token }), "changed");
  const first = await current();
  await as(A);
  await q("update plans set title='Revised' where id=$1", [p.id]);
  await as(B);
  assert.equal(await remove(first), "changed");
  const latest = await current();
  await as(C);
  assert.equal(await remove(latest), "denied");
  await db.exec("reset role; set role anon");
  await assert.rejects(remove(latest), /permission denied/);
  await as(A);
  const [last] = await q(
    "insert into moments(couple_id,plan_id,body) values($1,$2,'ok') returning *",
    [room, p.id],
  );
  await as(B);
  assert.equal(
    await remove(await current(), { [last.id]: last.change_token }),
    "deleted",
  );
  assert.equal((await q("select * from moments")).length, 0);
  assert.equal(await remove(latest), "missing");
  await as(A);
  await assert.rejects(
    q("insert into moments(couple_id,plan_id,body) values($1,$2,'late')", [
      room,
      p.id,
    ]),
  );
});
test("pair corrections, goal history, quiz and atomic visit enforce authenticated ownership", async (t) => {
  const { q, db, room, A, B, C, as } = await assetFixture(t, { fullHistory: true });
  await as(A);
  const [goal] = await q(
    "insert into goals(couple_id,title,unit,target) values($1,'Goal','km',1000) returning id",
    [room],
  );
  const [e] = await q(
    "insert into goal_entries(couple_id,goal_id,amount) values($1,$2,995) returning id",
    [room, goal.id],
  );
  await assert.rejects(
    q(
      "insert into goal_entries(id,couple_id,goal_id,amount) values($1,$2,$3,995)",
      [e.id, room, goal.id],
    ),
  );
  await q(
    "insert into songs(couple_id,title,artist,url) values($1,'title','artist','https://example.invalid/')",
    [room],
  );
  await q(
    "insert into wishes(couple_id,title,kind,private) values($1,'shared','좋아하는 것',false),($1,'secret','깜짝 선물',true)",
    [room],
  );
  await q(
    "insert into answers(couple_id,question,body) values($1,'walk','목적지 없이 산책')",
    [room],
  );
  await q("insert into quiz_invites(couple_id,question) values($1,'walk')", [
    room,
  ]);
  const [place] = await q(
    "insert into places(couple_id,name,category) values($1,'Cafe','카페') returning *",
    [room],
  );
  await as(C);
  for (const table of ["wishes", "songs", "quiz_invites", "goal_entries"])
    assert.deepEqual(await q("select * from " + table), []);
  await assert.rejects(
    q("insert into quiz_invites(couple_id,question) values($1,'walk')", [room]),
  );
  await as(B);
  assert.equal((await q("select * from wishes")).length, 1);
  assert.deepEqual(await q("select * from answers"), []);
  assert.deepEqual(await q("select question from quiz_invites"), [
    { question: "walk" },
  ]);
  await q(
    "insert into answers(couple_id,question,body) values($1,'walk','예약한 맛집부터')",
    [room],
  );
  assert.equal((await q("select * from answers")).length, 2);
  for (const table of ["wishes", "songs", "goal_entries"]) {
    assert.deepEqual(
      await q(
        "update " +
          table +
          " set " +
          (table === "goal_entries" ? "amount=1" : "title='x'") +
          " returning id",
      ),
      [],
    );
    assert.deepEqual(await q("delete from " + table + " returning id"), []);
  }
  const visit = (stars) =>
    q("select save_visit_review($1,$2,'2025-01-01',$3,'hello','coffee')", [
      place.id,
      place.revision,
      stars,
    ]);
  await assert.rejects(visit(6));
  assert.equal(
    (await q("select visited_on from places where id=$1", [place.id]))[0]
      .visited_on,
    null,
  );
  await visit(5);
  await assert.rejects(visit(4));
  await as(A);
  assert.equal(
    (await q("select * from place_reviews where place_id=$1", [place.id]))
      .length,
    1,
  );
  await q("update goal_entries set amount=10000");
  await q("delete from goal_entries");
  assert.equal((await q("select * from goal_changes")).length, 2);
  for (const table of ["songs", "wishes"]) {
    assert.ok(
      (await q("update " + table + " set title='new' returning id")).length,
    );
    assert.ok((await q("delete from " + table + " returning id")).length);
  }
  await db.exec("reset role;set role anon");
  for (const table of [
    "wishes",
    "songs",
    "quiz_invites",
    "goal_entries",
    "goal_changes",
  ])
    await assert.rejects(q("select * from " + table));
});
test("upgrade preserves existing pair, covers, moment text, media, links and protections", async (t) => {
  const read = (q) =>
    Promise.all(
      [
        "select id,revision,author_id,title from plans",
        "select id,author_id,body,plan_id from moments",
        "select * from media",
        "select cover_path from couples",
        "select * from place_plan_links",
        "select name from storage.objects",
        "select user_id,slot from members order by slot",
      ].map((s) => q(s)),
    );
  let old;
  const { q, as, A, B } = await assetFixture(t, {
    fullHistory: true,
    async beforeUX({ q, room, as, A, B }) {
      await as(A);
      const [p] = await q(
        "insert into plans(couple_id,kind,title,start_day,end_day) values($1,'date','Hike',current_date,current_date) returning id",
        [room],
      );
      const [c] = await q(
        "insert into places(couple_id,name) values($1,'Park') returning id",
        [room],
      );
      await q(
        "insert into place_plan_links(couple_id,place_id,plan_id) values($1,$2,$3)",
        [room, c.id, p.id],
      );
      const path = room + "/" + A + "/" + crypto.randomUUID() + ".jpg";
      await q(
        "insert into storage.objects(bucket_id,name) values('saitnal-media',$1)",
        [path],
      );
      await q(
        "insert into media(couple_id,path,mime,day,plan_id) values($1,$2,'image/jpeg',current_date,$3)",
        [room, path, p.id],
      );
      await q("update couples set cover_path=$1", [path]);
      await as(B);
      await q(
        "insert into moments(couple_id,plan_id,body) values($1,$2,'Still here')",
        [room, p.id],
      );
      old = await read(q);
    },
  });
  await as(B);
  assert.deepEqual(await read(q), old);
  await as(A);
  await assert.rejects(
    q("delete from media where path=(select cover_path from couples)"),
  );
  await assert.rejects(q("delete from plans"), /permission denied/);
});

import { quiz as cards } from "../lib/quiz.ts";
import { privateIds } from "../lib/quizTopics.ts";

test("질문 666개, 두 계정 비공개, 동의·철회, 300/301/1332행 읽기",async t=>{
  const {db,q,as,room,A,B,C}=await assetFixture(t,{fullHistory:true});
  await db.exec("reset role");
  await q("insert into saitnal_private.quiz_cards select id,jsonb_build_object('id',id) from unnest($1::text[]) id",[privateIds]);
  const gate=async(op,target=null,entry=null)=>(await q("select public.quiz_access($1,$2,$3) as packet",[op,target,entry]))[0].packet;
  const submit=(id,b,p=null)=>q("insert into answers(couple_id,question,body,prediction) values($1,$2,$3,$4) returning id",[room,id,b,p]);
  const invite=id=>q("insert into quiz_invites(couple_id,question) values($1,$2)",[room,id]);
  const inspect=()=>q("select (select count(*)::int from answers) answers,(select count(*)::int from quiz_invites) invites,revision from couples");
  await as(C);await assert.rejects(gate("allow"));
  await as(A);assert.equal((await gate("open")).cards,undefined);
  await assert.rejects(q("select * from saitnal_private.quiz_cards"));
  await assert.rejects(q("insert into answers(couple_id,question,author_id,body) values ($1,'who_001',$2,'both')",[room,B]));
  for(const args of [["who_000","both"],["who_101","both"],["talk_151","x"],["guess_001","a"],["guess_001","a","z"],["balance_201","b"],["who_001","a"],["who_001","both","a"],["talk_003","  "],["talk_003","a".repeat(241)]])await assert.rejects(submit(...args));
  await assert.rejects(invite("who_101"));
  await assert.rejects(submit("balance_081","a"));
  assert.equal((await gate("allow")).ready,false);
  await assert.rejects(invite("talk_053"));
  await assert.rejects(gate("draft","talk_053","x"));
  await gate("draft","talk_001","sample");
  await as(B);assert.equal((await gate("resume")).drafts.talk_001,undefined);
  const before=await inspect();
  await as(A);assert.equal((await gate("resume")).drafts.talk_001,"sample");
  await submit("who_001","member_1");
  await assert.rejects(submit("who_001","member_2"),e=>e.code==="23505");
  await as(B);assert.deepEqual(await inspect(),before);
  assert.equal((await gate("allow")).ready,true);
  assert.equal((await gate("open")).cards.length,30);
  await invite("talk_053");await submit("talk_053","sample");
  await as(A);assert.equal((await gate("open")).answers.length,0);
  await submit("talk_053","sample");assert.equal((await gate("open")).answers.length,2);
  await gate("withdraw");await as(B);
  assert.equal((await gate("open")).cards,undefined);
  assert.deepEqual(await q("select id from answers where question='talk_053'"),[]);
  assert.deepEqual(await q("select id from quiz_invites where question='talk_053'"),[]);
  await assert.rejects(submit("guess_053","a","a"));
  await assert.rejects(invite("balance_081"));
  await as(A);await gate("allow");assert.equal((await gate("open")).answers.length,2);
  const ids=[...cards.map(c=>c.id),...privateIds];
  const payload=ids.map(id=>{const kind=cards.find(c=>c.id===id)?.mode||id.split("_")[0];return {id,b:kind==="who"?"neither":"a",p:kind==="guess"?"b":null}});
  async function add(items){
    await q("insert into answers(couple_id,question,body,prediction) select $1,id,b,p from jsonb_to_recordset($2::jsonb) as x(id text,b text,p text)",[room,JSON.stringify(items)]);
  }
  const scan=async(n)=>{
    const ids=[];
    for(let offset=0;;offset+=300){
      const rows=await q("select id from answers order by id limit 300 offset $1",[offset]);
      ids.push(...rows.map(x=>x.id));
      if(rows.length<300)break;
    }
    assert.equal(new Set(ids).size,n);assert.equal(ids.length,n);
  };
  const left=payload.filter(c=>!["who_001","talk_053"].includes(c.id));
  await add(left.slice(0,297));await scan(300);await add(left.slice(297,298));await scan(301);
  await add(left.slice(298));await as(B);await add(payload.filter(c=>c.id!=="talk_053"));await scan(1332);
  await as(A);await scan(1332);assert.equal((await gate("resume")).drafts.talk_001,undefined);
});

test("a visit moves one place atomically and keeps its album and route identity", async t => {
  const {q,as,room,A,B,C} = await assetFixture(t, {fullHistory:true});
  await as(A);
  const [place] = await q("insert into places(couple_id,name,lat,lng,memo) values ($1,'Island',33,126,'keep') returning *",[room]);
  const [plan] = await q("insert into plans(couple_id,kind,title,category,start_day,end_day) values ($1,'date','Trip','여행','2026-01-01','2026-01-01') returning *",[room]);
  const paths = ['photo.jpg','video.mp4'].map(file=>room+'/'+A+'/'+file);
  for(const path of paths) await q("insert into storage.objects(bucket_id,name) values ('saitnal-media',$1)",[path]);
  const [photo,video] = await q("insert into media(couple_id,path,mime,day) values ($1,$2,'image/jpeg','2026-01-01'),($1,$3,'video/mp4','2026-01-02') returning *",[room,...paths]);
  await q("insert into place_media(couple_id,place_id,media_id) values ($1,$2,$3)",[room,place.id,photo.id]);
  const visit = (media,stars=null) => q("select record_place_visit($1,$2,'2026-01-01',true,$3,'nice','',$4,$5::jsonb)",[place.id,place.revision,stars,plan.id,JSON.stringify(media)]);
  await as(C);
  await assert.rejects(visit([video.id]));
  await as(B);
  await assert.rejects(visit([video.id,crypto.randomUUID()]));
  await assert.rejects(visit([video.id],6));
  assert.deepEqual(await q("select * from places"),[place]);
  assert.deepEqual(await q("select * from place_reviews"),[]);
  assert.deepEqual(await q("select * from place_plan_links"),[]);
  await visit([photo.id,video.id,video.id]);
  await assert.rejects(visit([]), {code:"40001"});
  const [changed] = await q("select * from places");
  assert.equal(changed.revisit,true);
  assert.equal(changed.revision,place.revision+1);
  for (const field of Object.keys(place)) {
    if (!["updated_at","visited_on","revision","revisit"].includes(field))
      assert.deepEqual(changed[field],place[field]);
  }
  assert.deepEqual(await q("select author_id,body,rating from place_reviews"),[{author_id:B,body:"nice",rating:null}]);
  assert.deepEqual(await q("select plan_id from place_plan_links"),[{plan_id:plan.id}]);
  assert.deepEqual(await q("select * from plans"),[plan]);
  assert.deepEqual(await q("select * from media order by path"),[photo,video]);
  assert.equal((await q("select id from place_media")).length,2);
  assert.deepEqual(await q("delete from place_media returning id"),[]);
  await assert.rejects(q("select set_place_cover($1,$2,null)",[place.id,video.id]));
  await as(A);
  assert.equal((await q("select id from place_media")).length,2);
  await assert.rejects(q("update places set visited_on=null,revisit=false where id=$1",[place.id]));
  await as(C);
  assert.deepEqual(await q("select id from place_media"),[]);
  assert.deepEqual(await q("select id from place_reviews"),[]);
});
