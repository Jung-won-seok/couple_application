# 사잇날 비공개 R2 앨범 연결

Supabase가 로그인과 앨범의 소유권·날짜·연결 관계를 관리한다. 새 파일의 목적지는 빌드할 때 선택한다. R2를 설정하지 않으면 기존 Supabase 업로드와 읽기가 그대로 동작한다. 이 문서의 연결 절차는 운영과 분리된 검증 환경을 전제로 한다.

R2를 켠 뒤 프로필에서 새 커플 사진을 고르면 그 사진도 공유 앨범에 저장된다. 사진 선택 전에 두 언어로 안내한다. 앨범에 등록된 경로만 대표 사진에 사용할 수 있어, 프로필 변경에 실패해도 등록된 사진은 남는다. 같은 창에서 사진을 다시 선택하지 않고 저장을 재시도하면 기존 등록 건을 사용한다. 대표 사진으로 사용하는 동안에는 해당 앨범 항목을 삭제할 수 없다. 기존 Supabase 프로필 사진과 R2 전환 전 업로드 방식은 그대로 유지된다.

## 1. 준비

1. 별도 Supabase 검증 프로젝트에 저장소의 마이그레이션을 시간순으로 적용한다. [R2 마이그레이션](../supabase/migrations/20261215110000_r2_media.sql)은 기존 행과 파일을 이동하지 않는다. [초기 설정](setup.md)의 테스트용 두 계정과 전용 로그인 키를 사용한다. 운영 사용자와 사진을 복제하지 않는다.
2. 격리된 R2 Standard 버킷을 준비한다. 공개 개발 주소와 공개 사용자 도메인은 비활성으로 유지한다. 버킷 하나에만 객체 읽기·쓰기 권한이 있는 R2 S3 API 자격증명을 사용한다. 기본 전역 S3 엔드포인트와 리전 `auto`를 사용하므로 관할권 전용 엔드포인트는 별도 변경이 필요하다.
3. 아래 CORS와 수명 주기 정책을 적용한다. 서버에는 같은 검증 프로젝트 전용 비밀키를 등록한다. 공개 설정을 바꿀 때마다 앱을 다시 빌드하고 두 기기에서 업데이트를 적용한다.

| 환경변수 | 등록 위치와 용도 |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | 기존 앱과 동일한 검증 프로젝트의 URL과 공개 키 |
| `SAITNAL_LOGIN_SECRET` | 서버 전용 기존 로그인 키. 서로 다른 용도별로 분리한 HMAC으로 업로드 ID와 분할 전송 확인값도 만든다. 업로드 중에는 교체하지 않는다. |
| `NEXT_PUBLIC_SAITNAL_STORAGE` | 검증 환경에서만 `r2`로 지정한다. 비우거나 `supabase`로 지정하면 새 파일은 Supabase로 간다. |
| `NEXT_PUBLIC_SAITNAL_R2_IMAGE_MIB` | 기본 50. 1~50 정수로 더 작게 제한할 수 있다. |
| `NEXT_PUBLIC_SAITNAL_R2_VIDEO_MIB` | 기본 1024. 1~1024 정수로 더 작게 제한할 수 있다. |
| `R2_ACCOUNT_ID`, `R2_BUCKET` | 서버 전용 Cloudflare 계정 ID와 검증 버킷 이름 |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | 서버 전용 R2 S3 API 키 쌍 |
| `SUPABASE_SERVICE_ROLE_KEY` | 서버 전용 검증 프로젝트의 백엔드 비밀키. 서비스 역할로 검증·정리 RPC 네 개를 호출한다. 초기화 스크립트의 키와 구분해서 관리한다. |

로컬 서버는 Git에서 제외한 `.env.local`, 격리된 배포를 검증할 때는 해당 프로젝트의 검증 환경에만 등록한다. 비밀키는 클라이언트 환경변수에 넣지 않는다. 로그·오류 수집 도구에서 Authorization과 URL 쿼리를 수집하지 않도록 설정한다. R2 설정이 불완전하면 해당 요청이 실패한다. 같은 파일을 자동으로 Supabase에 다시 보내지 않는다.

## 2. 버킷 정책

검증 앱의 정확한 출처만 허용한다. 아래 예시의 로컬 포트는 실제 개발 포트에 맞춘다. 아이폰에서 HTTPS 주소를 이용할 경우 그 출처도 명시한다. 앱의 브라우저는 GET과 PUT만 사용한다. 삭제와 객체 검증은 서버에서 처리한다.

```json
[
  {
    "AllowedOrigins": ["http://localhost:3000"],
    "AllowedMethods": ["GET", "PUT"],
    "AllowedHeaders": ["Content-Type", "If-None-Match", "Range"],
    "ExposeHeaders": ["ETag", "Content-Length", "Accept-Ranges", "Content-Range", "Content-Disposition"],
    "MaxAgeSeconds": 600
  }
]
```

버킷의 Object Lifecycle Rules에서 **접두사가 `pending/`인 경우에만** 다음 두 정리 규칙을 적용한다.

- 완성된 임시 객체는 생성 후 2일에 만료시킨다. 전송이 성공하면 앱 서버가 즉시 임시 객체를 지우며, 만료 규칙으로 브라우저 종료나 네트워크 중단으로 남은 객체를 처리한다.
- 끝나지 않은 분할 업로드는 시작 후 2일에 중단한다. 취소 시 서버가 해당 업로드를 직접 중단하며, 분할 세션 생성 응답이 유실됐을 때 이 규칙이 남은 조각을 정리한다.

원본이 저장되는 커플 ID 경로에는 자동 만료를 적용하지 않는다. CORS는 브라우저 출처 정책이다. 객체 접근에는 별도로 유효한 서명이 필요하며 서명 URL을 가진 사람은 최대 10분 동안 지정된 작업을 실행할 수 있다.

## 3. 업로드와 삭제 흐름

1. `POST /api/media`는 Supabase에서 세션을 확인한 뒤 RLS로 고정 멤버와 커플을 확인한다. 최대 32KiB의 JSON 제어 요청을 받는다. 업로드마다 새 무작위 로컬 UUID를 사용한다. 같은 로컬 UUID·작성자·커플·원본 MIME 조합의 재시도는 같은 서버 UUID로 돌아온다.
2. 브라우저는 `pending/` 임시 경로에만 쓸 수 있다. 16MiB 이하 파일과 썸네일은 조건부 단일 PUT, 큰 원본은 8MiB씩 분할 전송한다. 분할 ID는 파일 키와 크기에 묶어 서버가 검증한다. 재시도할 때 이미 전송한 조각과 ETag를 조회한다. Safari가 앱을 종료한 뒤에는 원본을 다시 선택해야 할 수 있다.
3. 서버가 R2의 실제 크기와 Content-Type, 앞부분 최대 256바이트의 파일 형식 식별값을 확인한다. 원본의 ETag가 그대로이고 대상이 비어 있을 때만 R2 내부에서 영구 경로로 복사한다. 결과 객체를 재검증하고 `verify_r2_upload`로 확인 기록을 남긴다. 이 검사는 전체 파일 디코딩이나 모든 코덱의 재생 보장을 의미하지 않는다.
4. 기존 로그인 세션으로 앨범에 등록한다. 장소 사진은 `register_place_photo`를 거쳐 연결까지 함께 처리한다. 확인 기록이 없거나 소유자·경로·크기·형식이 불일치하면 등록을 거절한다. 이미 등록된 원본에는 새 쓰기 URL을 주지 않는다.
5. 앨범·대표 사진·미리보기에서는 `커플ID/작성자ID/r2/서버ID.확장자`를 R2로 인식한다. 이외의 이전 경로는 기존 Supabase에 남는다. 서명 요청은 해당 커플에 등록된 원본이나 썸네일의 경로와 정확히 일치해야 한다. 원본 내보내기는 첨부파일용 단기 링크를 별도로 발급한다.
6. 취소 중에 등록이 완료됐다면 살아 있는 앨범 행이 우선한다. 삭제 시 DB가 대표 사진과 소유자를 확인하고 원본·썸네일 경로를 `media_cleanup`에 기록한다. 서버가 작성자와 삭제 상태를 확인하고 객체를 제거한 뒤 실제 부재를 재확인한다. 검증된 건만 `ack_r2_cleanup`으로 완료한다. 실패한 작업은 작성자 재접속 시 다시 처리한다.

## 4. 이전 전 읽기 전용 점검

기존 Supabase 프로젝트에서 아래 집계는 파일을 변경하지 않는다. 원본·썸네일별 개수와 바이트, 누락된 파일을 확인한다. DB의 Storage 메타데이터와 실제 파일은 별개이므로 Storage API로 크기·읽기 가능 여부도 확인한다.

```sql
with expected as (
  select 'original' as kind, path as key from public.media
  where split_part(path, '/', 3) <> 'r2'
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

- `node --experimental-strip-types --test tests/r2-server.test.mjs`로 로컬 모의 전송을 검증한다. DB의 권한과 확인 기록은 `npm run test:database`에서 확인한다.
- 실제 검증 버킷에서는 작은 JPEG와 50MiB를 초과하는 자체 테스트 영상을 두 계정으로 검증한다. 중간에 네트워크를 끊었다가 복원해 실패한 조각만 전송하는지, GET Range에 206 응답이 오는지, 링크 만료 후 재생이 이어지는지, 공유 시트와 다운로드가 동작하는지 확인한다. 작성자 삭제와 상대방 삭제 차단, 대표 사진 보호, 기존 Supabase 사진 표시도 확인한다.
- 새 업로드 전환을 되돌릴 때는 `NEXT_PUBLIC_SAITNAL_STORAGE=supabase`로 바꾸고 다시 빌드한다. 이미 등록된 R2 항목이 있는 동안에는 R2 연결 정보와 양쪽을 읽는 코드·DB 구조를 유지한다.
- 기존 파일을 옮길 때는 별도 승인 후 전용 관리 작업을 준비한다. 현재 클라이언트에는 원본 경로를 교체할 권한이 없다. 이전 전 DB와 원본을 각각 백업하고, 항목별 기존 경로·ID·작성자·촬영일·연결·대표 사진 여부·크기·SHA-256을 기록한다. R2에 복사한 뒤 실제 바이트의 해시를 대조한다. 분할 업로드의 ETag를 전체 파일 해시로 간주하지 않는다.
- 각 항목별로 원본·썸네일·확인 기록과 대표 사진 참조를 같은 DB 트랜잭션에서 전환하고 변경 번호 갱신을 확인한다. 미디어 ID와 기존 일정·장소 연결은 유지한다. 양쪽 세션에서 열람을 검증한다. 실패한 항목은 기존 경로와 대표 사진 정보를 복원한다. 이번 변경에는 이 관리용 이전 작업이나 원본 삭제를 포함하지 않는다.
- Supabase 사용량은 새 파일의 목적지를 바꾸거나 기존 파일을 복사해도 줄지 않는다. 원본·썸네일의 복구 가능성을 확인하고 별도 승인 후, 참조가 사라진 이전 객체를 Supabase Storage API로 실제 삭제한 다음에 줄어든다. `storage.objects` 테이블을 직접 변경하지 않는다.

## 공식 자료

[서명 URL](https://developers.cloudflare.com/r2/api/s3/presigned-urls/) · [S3 API 지원 범위](https://developers.cloudflare.com/r2/api/s3/api/) · [조건부 복사](https://developers.cloudflare.com/r2/api/s3/extensions/) · [CORS](https://developers.cloudflare.com/r2/buckets/cors/) · [수명 주기](https://developers.cloudflare.com/r2/buckets/object-lifecycles/) · [Vercel 함수 제한](https://vercel.com/docs/functions/limitations)
