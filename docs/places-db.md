# 맛집 지도 DB 적용과 복구

이번 변경은 로컬에서만 검증했다. 운영 DB와 Vercel에는 적용하지 않았다. 이후 배포할 때는 DB를 먼저 준비한다. 새 앱은 공간을 동기화할 때 `places`와 `place_reviews`를 조회한다.

## 보관 범위와 권한

| 대상 | 기록과 접근 범위 |
| --- | --- |
| `public.places` | 같은 공간의 두 계정이 직접 저장한 장소를 조회하고 함께 편집한다. 작성자만 보관하거나 복구할 수 있다. |
| `public.place_reviews` | 방문한 장소에 계정마다 별점 1~5점과 후기 한 건을 남길 수 있다. 두 사람 모두 읽고 각자 본인 것만 작성·수정·삭제한다. |
| `public.couples.places_revision` | 처음에는 0이다. 장소 또는 후기 한 행이 바뀔 때마다 1 증가하며 기존 `couple_revision` 트리거도 동작한다. 지도 변경만으로 `media_revision`은 바뀌지 않는다. |
| `public.plans.stops` | 기존 JSON 구조를 유지한다. 앱에서 선택한 장소의 이름·링크와 선택적 `place_id`, 주소, 위도·경도를 일정에 복사한다. 이후 원본 변경이나 보관이 저장된 동선을 수정하지 않는다. |
| `public.place_plan_links` | 같은 공간에서 날짜가 정해진 데이트와 맛집을 여러 개씩 연결한다. 연결 해제는 두 사람 모두 할 수 있고 동선은 별도로 관리한다. |
| `public.place_media` | 앨범 사진 한 장을 여러 맛집에서 참조한다. 사진을 올린 사람만 연결을 끊을 수 있다. 보관한 장소를 복구하면 연결도 다시 보인다. |
| `public.couples.links_revision` | 연결·대표 사진·보관 상태 변경 시 두 기기가 연결 목록을 다시 읽는다. 날짜 없는 버킷리스트에 들어간 일정의 연결은 숨긴다. |

### 사진 연결과 복구

[설정 순서](setup.md)에 따라 7번과 8번을 별도 테스트 DB에 적용한다. 7번은 새 공간의 기본 시작일에만 영향을 준다. 8번은 빈 연결 테이블과 권한, 변경 번호를 추가한다. 기존 동선을 자동 연결하거나 사진을 복사하지 않는다.

원본과 썸네일은 기존 비공개 버킷에 두고 `register_place_photo`로 앨범 행과 장소 연결을 한 트랜잭션에 등록한다. `set_place_cover`는 직전에 읽은 대표 사진 ID가 다르면 실패한다. 연결을 끊거나 장소를 보관해도 원본을 삭제하지 않는다. 앨범에서 원본을 직접 삭제하면 연결이 함께 제거된다.

테스트 계정 두 개로 같은 장소에 두 데이트를 연결하고 대표 사진을 바꾼 뒤, 상대 화면과 직접 연결한 앨범의 개수를 확인한다. 연결을 해제한 후에도 앨범 원본 및 동선이 유지돼야 한다. 이전 앱으로 복귀할 때도 새 테이블은 남겨 둔다.

위도와 경도를 함께 비우면 위치 미지정이다. 위도는 −90~90, 경도는 −180~180까지 저장한다. `visited_on`이 비어 있으면 가고 싶은 곳이다. 한국 시간 기준 오늘까지의 방문일을 입력한 뒤 재방문 희망이나 후기를 등록할 수 있다. 후기가 하나라도 남아 있으면 방문일을 지울 수 없다. 잘못 남긴 후기는 작성자 각자가 삭제해야 한다.

네이버 링크는 `lib/naver.ts`에서 정리한 HTTPS 주소 중 허용된 지도·장소 경로만 새 장소에 저장한다. 허용 호스트는 `map.naver.com`, `naver.me`, `place.naver.com`, `m.place.naver.com`, `pcmap.place.naver.com`이다. 단축 링크를 서버에서 해석하지 않는다. 기존 일정의 일반 지도 링크는 그대로 둔다. 현재 위치 이력, 외부 리뷰, 검색 API 결과를 저장하는 테이블은 만들지 않는다.

## 동시 편집과 보관

- 같은 등록 요청을 다시 보낼 때는 처음 생성한 UUID를 유지한다. 기본 키와 장소별 작성자 고유 제약이 중복을 막는다.
- 장소·후기 수정이나 후기 삭제 시 클라이언트에서 `id`와 마지막으로 읽은 `revision`을 모두 조건으로 지정하고 결과 행을 확인한다. 대상이 0건이면 최신 정보를 다시 읽고 변경 내용을 확인한다. DB는 행을 수정할 때마다 `revision`과 `updated_at`을 자동 갱신한다.
- 앱 계정에는 장소의 직접 삭제 권한이 없다. 작성자가 `archive_place(place_id, expected_revision)`를 호출하면 두 사람의 일반 조회에서 장소와 후기가 함께 사라진다. 후기는 DB에 보존된다.
- 작성자는 `archived_places()`로 본인이 보관한 장소를 확인하고, 반환된 최신 변경 번호로 `restore_place(place_id, expected_revision)`를 호출한다. 복구하면 기존 후기도 다시 보인다. 보관·복구 결과가 `false`이면 권한, 현재 상태 또는 변경 번호가 일치하지 않은 것이므로 새로 조회한다.

## 로컬 검증

저장소 루트에서 `npm run test:database`를 실행한다. `tests/database.test.mjs`는 일회용 PGlite에 기존 마이그레이션과 새 SQL을 적용한다. 별도 Supabase 프로젝트나 네이버 키가 필요 없다. 모의 인증 정보와 PostgreSQL 역할로 SQL 제약, RLS, 두 계정의 변경 번호 충돌, 보관·복구, 과거 동선 보존을 검증한다. 실제 Supabase의 인증 세션과 PostgREST 호출은 스테이징에서 별도로 확인한다.

## 스테이징 적용 순서

1. 운영과 분리된 대상인지 프로젝트 식별자를 대조한다. 이전 마이그레이션 다섯 개가 `20261214080000_album.sql`까지 순서대로 적용됐는지 확인한다. `saitnal_private` 스키마는 API 노출 목록에서 제외한다. 새 SQL에 관리자 키나 지도 인증 정보를 넣지 않는다.
2. 적용 전 스키마와 데이터 백업을 확보하고 격리된 DB에서 복원 가능성을 확인한다. 기존 일정, 미디어, 소감 수와 테스트 일정의 동선을 비교할 수 있게 준비한다. 실제 위치, 메모, 로그인 정보는 로그에 남기지 않는다.
3. 아래 조회에서 공간 함수와 트리거가 있고 새 테이블이 없는지 확인한다. 이미 새 테이블이 있다면 마이그레이션 적용 이력과 실제 정의부터 대조한다.

```sql
select to_regprocedure('saitnal_private.my_couple()') as room_function,
       exists (select 1 from pg_trigger
               where tgrelid = 'public.couples'::regclass
                 and tgname = 'couple_revision' and tgenabled <> 'D') as revision_trigger,
       to_regclass('public.places') as places,
       to_regclass('public.place_reviews') as reviews;
```

4. 미적용 파일 목록이 [20261214100000_places.sql](../supabase/migrations/20261214100000_places.sql) 하나인지 확인하고 기존 마이그레이션 절차로 한 번 적용한다. SQL은 트랜잭션으로 묶여 있다. 오류가 나면 일부 구문만 따로 실행하지 않는다.
5. 아래 조회로 두 테이블의 RLS와 정책, 보관·복구 함수가 등록됐는지 확인한다. 기존 일정과 미디어 건수, 테스트 동선이 그대로인지 확인한다.

```sql
select t.tablename, t.rowsecurity, p.policyname, p.cmd
from pg_tables t left join pg_policies p using (schemaname, tablename)
where t.schemaname = 'public' and t.tablename in ('places', 'place_reviews')
order by t.tablename, p.policyname;

select to_regprocedure('public.archive_place(uuid,integer)'),
       to_regprocedure('public.restore_place(uuid,integer)'),
       to_regprocedure('public.archived_places()');
```

6. 새 앱을 스테이징에 연결한다. 관리 권한 없이 두 테스트 계정으로 각각 장소를 추가하고 상대 기기에서 조회한다. 같은 버전으로 동시에 수정하면 뒤늦은 저장이 반영되지 않는지 확인한다. 방문 후 후기를 하나씩 남기고 상대 후기 수정·삭제가 차단되는지 확인한다.
7. 먼저 일정에 장소를 넣어 저장한 뒤 작성자가 보관한다. 상대방이 보관·복구할 수 없는지, 지난 일정과 앨범이 유지되는지, 복구 뒤 두 후기가 돌아오는지 확인한다. 비로그인 요청, 다른 공간 계정과 잘못된 장소 ID로는 데이터가 노출되거나 변경되지 않아야 한다.

## 문제 발생 시

- SQL 실행 중 오류가 발생하면 열린 트랜잭션을 롤백하고 적용 전 상태와 대조한다. 원인을 수정한 뒤 격리된 환경에서 전체 파일을 다시 검증한다.
- 적용 후 앱 장애가 발생하면 이전 앱 버전으로 먼저 복귀한다. 새 테이블과 변경 번호 열은 유지한다. 구버전이 새 동선 필드를 무시하고 덮어쓸 수 있으므로 연결된 일정의 편집은 호환성 확인 전까지 중단한다.
- 특정 장소를 실수로 보관했다면 작성자가 복구한다. DB 전체를 되돌릴 필요가 없다.
- 데이터 이상이 의심되면 쓰기를 중지하고 현재 상태를 별도 백업한다. 적용 전 백업은 격리된 DB에 복원해 차이를 확인한다. 적용 후 추가된 장소와 후기, 기존 기록의 변경분을 함께 보존하는 수정 마이그레이션을 먼저 검증한다. 운영 테이블 삭제나 과거 백업 덮어쓰기는 자동 복구 절차에 포함하지 않는다.
