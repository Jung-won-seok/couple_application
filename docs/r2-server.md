# 사잇날 비공개 R2 앨범 연결

Supabase가 로그인과 앨범의 소유권·날짜·연결 관계를 관리한다. 새 파일의 목적지는 빌드할 때 선택한다. R2를 설정하지 않으면 기존 Supabase 업로드와 읽기가 그대로 동작한다. 이 문서의 연결 절차는 운영과 분리된 검증 환경을 전제로 한다.

R2를 켠 뒤 프로필에서 새 커플 사진을 고르면 그 사진도 공유 앨범에 저장된다. 사진 선택 전에 두 언어로 안내한다. 앨범에 등록된 경로만 대표 사진에 사용할 수 있어, 프로필 변경에 실패해도 등록된 사진은 남는다. 같은 창에서 사진을 다시 선택하지 않고 저장을 재시도하면 기존 등록 건을 사용한다. 대표 사진으로 사용하는 동안에는 해당 앨범 항목을 삭제할 수 없다. 기존 Supabase 프로필 사진과 R2 전환 전 업로드 방식은 그대로 유지된다.

## 1. 준비

1. 별도 Supabase 검증 프로젝트에 저장소의 마이그레이션을 시간순으로 적용한다. [R2 마이그레이션](../supabase/migrations/20261215110000_r2_media.sql)은 기존 행과 파일을 이동하지 않는다. [초기 설정](setup.md)의 테스트용 두 계정과 전용 로그인 키를 사용한다. 운영 사용자와 사진을 복제하지 않는다.
2. 격리된 R2 Standard 버킷을 준비한다. 공개 개발 주소와 공개 사용자 도메인은 비활성으로 유지한다. 버킷 하나에만 객체 읽기·쓰기 권한이 있는 R2 S3 API 자격증명을 사용한다. 기본 전역 S3 엔드포인트와 리전 `auto`를 사용하므로 관할권 전용 엔드포인트는 별도 변경이 필요하다.
3. [저장 한도](r2-budget.md)와 [기존 전송 잠금](../supabase/migrations/20261216030000_r2_lease.sql) 마이그레이션을 포함해 새 SQL을 날짜순으로 설치한다. 서버와 중계기는 같은 Supabase DB를 사용한다. 계정 전체에 대한 집계가 정상이고 모든 R2 경로가 이 DB에서 검사되는 경우에만 전송을 연다. 이전에 발급한 직접 서명 URL이 모두 만료될 때까지 신규 발급을 중지하고, 전환 시점의 객체와 분할 조각 및 기존 사용량을 기준값에 포함한다.

| 환경변수 | 위치와 용도 |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | 기존 앱과 동일한 검증 프로젝트의 URL과 공개 키. 중계기에도 설정 |
| `SAITNAL_LOGIN_SECRET` | Next.js 서버 전용 기존 로그인 키. 용도별로 분리한 HMAC으로 업로드 ID와 재개 확인값을 만든다. 업로드 중에는 교체하지 않는다. |
| `NEXT_PUBLIC_SAITNAL_STORAGE` | `r2`는 기존 R2 원본 저장 방식이다. 설정이 없거나 `supabase`면 새 파일은 Supabase로 간다. 모의 Drive는 별도 설정이 필요하다. |
| `NEXT_PUBLIC_SAITNAL_R2_IMAGE_MIB`, `NEXT_PUBLIC_SAITNAL_R2_VIDEO_MIB` | 기본값은 각각 50, 1024다. 1 이상 기본값 이하의 정수로 제한할 수 있다. |
| `R2_ACCOUNT_ID`, `R2_BUCKET` | 서버와 중계기에서 같은 비공개 R2 Standard 버킷 지정 |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | 서버와 중계기의 전용 R2 S3 API 자격증명 |
| `SUPABASE_SERVICE_ROLE_KEY` | 서버와 중계기의 전용 Supabase 백엔드 비밀키. 브라우저에 전달하지 않는다. |
| `R2_RELAY_SECRET` | 서버와 중계기에서만 공유하는 별도의 무작위 32바이트 키. 16진수 64자리로 보관한다. |
| `R2_RELAY_URL` | 서버와 중계기에 HTTPS 중계기 출처를 지정한다. 로컬 예시는 `http://127.0.0.1:8791`이다. 경로와 끝 슬래시는 제외한다. |
| `R2_RELAY_ALLOW_ORIGIN` | 서버와 중계기에 앱의 정확한 출처 하나를 지정한다. 로컬 예시는 `http://localhost:3000`이다. |
| `R2_RELAY_PORT` | 중계기의 로컬 수신 포트. 기본값은 8791이다. |

비밀값은 검증 환경의 비밀 저장소에 설정한다. 로컬에서는 Git에서 제외된 `.env.local`만 사용한다. 검증 전용 집계 환경변수, 기간, 기준값은 [저장 한도 문서](r2-budget.md)를 따른다. 집계나 중계 설정이 빠지면 제어 API가 사용을 거절한다. Supabase 전용 모드에서 기존 R2 객체를 조회할 때도 같은 요건을 적용한다.

## 2. 스트리밍 중계기

Node.js 24에서 아래 명령으로 독립 실행한다. Vercel에는 작은 제어 요청만 보낸다.

```sh
node --experimental-strip-types --env-file-if-exists=.env.local scripts/r2-relay.mjs
```

- 중계기는 루프백에서만 수신한다. 외부 기기 검증 시 신뢰하는 HTTPS 역방향 프록시가 `/v1/media` 요청을 그대로 전달하도록 한다. Content-Length, Content-Type, Range, Origin 헤더와 206, 416 응답을 보존한다. 요청 본문 버퍼링, 재시도, 리디렉션, 캐싱, 압축 변환을 끄고 원본 요청의 쿼리와 헤더를 로그, 분석 도구, 오류 추적기에서 제외한다. 유효한 요청 길이 제한과 프록시의 전송 제한 시간은 50MiB 단일 사진, 8MiB 영상 조각, 최대 10분 PUT을 지원하도록 정한다.
- 브라우저의 대상은 중계기다. 신규 PUT, 분할 시작, 복사는 `STANDARD`를 명시한다. 외부 등급 변경이나 Infrequent Access 전환 규칙이 없는지 확인한다. 응답에서 다른 등급이 확인되면 집계 실패를 기록하고 요청을 중단한다. 버킷은 비공개로 유지하고 직접 브라우저 CORS 허용, 공개 개발 주소, 무인증 도메인, 별도 서명 API를 열지 않는다. 허용된 앱 출처에만 중계기가 교차 출처 응답을 제공한다. 출처 헤더만으로 인증하지 않는다.
- 서버가 발급한 권한에는 10분 만료 시각, 미디어 ID, 허용한 작업, 세션이 AES-256-GCM으로 암호화되어 있다. 중계기가 매 요청에서 세션과 커플을 다시 확인하며 DB와 서버가 키를 결정한다. 세션이 먼저 만료되면 새 세션으로 권한을 갱신한다. 링크를 가진 사람은 만료 전까지 해당 권한을 행사할 수 있으므로 공유하거나 저장하지 않는다. R2 서명은 서버와 R2 사이의 인증 헤더에만 들어간다.
- 중계기의 운영비는 호스트와 전송량에 따라 달라진다. 다운로드 1GB는 중계기의 사용자 방향 송신 약 1GB를 발생시킨다. 업로드 시에는 중계기에서 R2로 송신한다. R2의 무료 송신 정책이 중계기의 네트워크 비용, Supabase 인증과 DB 비용을 보장하지 않는다. 호스트별 요금 및 트래픽 차단 설정을 먼저 확인한다.
- 기존 R2 전용 `pending/` 임시 영역만 대상으로 수명 주기 규칙을 관리한다. 기존 설정을 이번 작업에서 변경하지 않는다. 원본 경로, Drive 검증을 기다리는 유일본, 썸네일 및 포스터, 다른 버킷에는 이 만료 규칙을 적용하지 않는다.

## 3. 업로드, 조회와 삭제

1. `POST /api/media`가 최대 32KiB의 JSON을 받아 Supabase 세션과 고정 커플 소속을 확인한다. 업로드의 무작위 로컬 UUID, 작성자, 커플, 원본 MIME으로 같은 서버 ID를 재현한다. 조회는 미디어 ID와 썸네일·다운로드 여부로만 요청한다.
2. 같은 미디어의 제어 작업과 PUT은 DB에서 한 번에 하나만 허용한다. 15분 잠금이 만료돼도 예약 바이트는 남는다. 원본 또는 썸네일마다 임시 파일과 복사 대상이 겹치는 최대 크기인 파일 크기의 두 배를 예약한다. 1GiB 원본은 2,147,483,648바이트의 여유가 있어야 한다. 단일 PUT은 A 2건 및 B 8건을 예약한다. 분할 원본은 A 조각 수 + 3건 및 B 9건, 미등록 원본의 썸네일은 원본 확인용 B 1건을 추가한다. 경계에 닿는 작업은 권한 발급 전 거절한다.
3. 16MiB 이하 원본 및 썸네일은 조건부 PUT을 사용한다. 큰 원본은 8MiB씩 전송한다. 중계기는 실제 길이, 형식, 소유자, 잠금 및 예약을 검사한다. 분할 ID는 비공개 DB에 두고 클라이언트에는 재개 확인용 HMAC만 전달한다. 중복 시작은 같은 세션을 사용하며 목록 조회와 재시도 비용도 센다. Safari 종료 후에는 파일 재선택이 필요할 수 있다.
4. 서버가 실제 크기와 Content-Type 및 앞부분 최대 256바이트의 형식 식별값을 검사한다. ETag가 유지되고 대상이 비어 있을 때만 영구 경로로 복사한다. 재검증 후 `verify_r2_upload`로 기록하고 임시 파일 제거 및 HEAD 부재 확인 뒤 실제 바이트로 정산한다. 검사 범위는 파일 형식 식별이며 전체 디코딩과 코덱 지원은 별도로 확인한다. 앨범 등록과 장소 연결은 기존 검증 절차를 유지한다.
5. 중계기는 단일 Range, HEAD, 전체 조회 및 원본 내보내기에 대응한다. 매번 DB에서 해당 커플의 파일을 다시 확인한다. 모든 물리적 S3 호출 전에 Class A 또는 B를 차감한다. ListParts는 GET이어도 Class A에 포함한다. DeleteObject와 AbortMultipartUpload는 무료로 처리한다. 확인용 HEAD가 제한되면 삭제 결과 정산과 완료 처리를 보류한다. 실패한 네트워크 요청도 과소 집계를 피하기 위해 사용량에 남긴다.
6. 취소 시 서버가 작성자와 등록 상태를 확인하고, 등록된 항목과 대표 사진을 보호한다. 승인된 삭제는 `media_cleanup`에서 처리한다. 원본과 썸네일, 각 임시 파일의 부재를 확인한 뒤 예약을 해소하고 `ack_r2_cleanup`을 호출한다. 기기 재접속 시 미완료 취소를 다시 요청한다. 잠금 만료, 집계 오류, 인증 만료 자체로는 예약을 해제하지 않는다. 기기 기록이 지워져 미완료 작업이 남으면 관리자가 아래 점검과 R2의 조각·객체 목록을 대조한다. 장기 미확인 객체를 자동 삭제하지 않는다.

## 4. 이전 전 읽기 전용 점검

기존 Supabase 프로젝트에서 아래 집계는 파일을 변경하지 않는다. 원본·썸네일별 개수와 바이트, 누락된 파일을 확인한다. DB의 Storage 메타데이터와 실제 파일은 별개이므로 Storage API로 크기·읽기 가능 여부도 확인한다.

```sql
with expected as (
  select 'original' as kind, path as key from public.media
  where split_part(path, '/', 3) not in ('r2','drive')
  union all
  select 'thumbnail', thumbnail_path from public.media
  where thumbnail_path is not null and split_part(thumbnail_path, '/', 3) <> 'r2'
)
select kind, count(*) as expected_files,
       count(*) filter (where o.id is null) as missing_files,
       coalesce(sum((o.metadata->>'size')::bigint),0) as known_bytes
from expected e left join storage.objects o
  on o.bucket_id = 'saitnal-media' and o.name = e.key
group by kind;

select count(*) as queued_deletions from public.media_cleanup;

select count(*) as unlinked_r2_receipts
from saitnal_private.r2_receipts r
left join public.media m on m.id = r.media_id and m.path = r.path
where not r.closed and m.id is null;
```

마지막 집계는 R2 마이그레이션 적용 후 관리자 읽기 권한으로 확인한다. 전송 중인 항목도 포함될 수 있다. 비공개 R2의 객체 목록과 확인 기록, 앨범 행, 정리 대기열을 대조한다. 기기 저장소가 초기화되어 등록을 마치지 못한 항목이 남았다면 자동 삭제하지 말고 소유권과 진행 중 여부를 먼저 확인한다.

## 5. 검증과 복구

- `node --experimental-strip-types --test tests/r2-server.test.mjs`로 PGlite에 새 SQL을 설치하고 실제 루프백 HTTP PUT 및 206 응답, 권한 만료와 갱신, 차단 후 기존 링크 재사용 거절, 분할 재시도와 취소를 검증한다. 테스트는 합성 바이트와 모의 R2를 사용하며 외부 서비스에 접속하지 않는다. 기존 DB 권한과 확인 기록은 `npm run test:database`에서 확인한다.
- 실제 검증 버킷에서는 작은 JPEG와 50MiB를 초과하는 자체 테스트 영상을 두 계정으로 검증한다. 중간에 네트워크를 끊었다가 복원해 실패한 조각만 전송하는지, GET Range에 206 응답이 오는지, 링크 만료 후 재생이 이어지는지, 공유 시트와 다운로드가 동작하는지 확인한다. 작성자 삭제와 상대방 삭제 차단, 대표 사진 보호, 기존 Supabase 사진 표시도 확인한다.
- 새 업로드 전환을 되돌릴 때는 `NEXT_PUBLIC_SAITNAL_STORAGE=supabase`로 바꾸고 다시 빌드한다. 이미 등록된 R2 항목이 있는 동안에는 R2 연결 정보와 양쪽을 읽는 코드·DB 구조를 유지한다.
- 기존 파일을 옮길 때는 별도 승인 후 전용 관리 작업을 준비한다. 현재 클라이언트에는 원본 경로를 교체할 권한이 없다. 이전 전 DB와 원본을 각각 백업하고, 항목별 기존 경로·ID·작성자·촬영일·연결·대표 사진 여부·크기·SHA-256을 기록한다. R2에 복사한 뒤 실제 바이트의 해시를 대조한다. 분할 업로드의 ETag를 전체 파일 해시로 간주하지 않는다.
- 각 항목별로 원본·썸네일·확인 기록과 대표 사진 참조를 같은 DB 트랜잭션에서 전환하고 변경 번호 갱신을 확인한다. 미디어 ID와 기존 일정·장소 연결은 유지한다. 양쪽 세션에서 열람을 검증한다. 실패한 항목은 기존 경로와 대표 사진 정보를 복원한다. 이번 변경에는 이 관리용 이전 작업이나 원본 삭제를 포함하지 않는다.
- Supabase 사용량은 새 파일의 목적지를 바꾸거나 기존 파일을 복사해도 줄지 않는다. 원본·썸네일의 복구 가능성을 확인하고 별도 승인 후, 참조가 사라진 이전 객체를 Supabase Storage API로 실제 삭제한 다음에 줄어든다. `storage.objects` 테이블을 직접 변경하지 않는다.

## 공식 자료

[R2 요금 및 요청 분류](https://developers.cloudflare.com/r2/pricing/) · [서명 URL](https://developers.cloudflare.com/r2/api/s3/presigned-urls/) · [S3 API 지원 범위](https://developers.cloudflare.com/r2/api/s3/api/) · [조건부 복사](https://developers.cloudflare.com/r2/api/s3/extensions/) · [CORS](https://developers.cloudflare.com/r2/buckets/cors/) · [수명 주기](https://developers.cloudflare.com/r2/buckets/object-lifecycles/) · [Vercel 함수 제한](https://vercel.com/docs/functions/limitations)
