# 커플 앨범 데이터 관리

이 문서는 [앨범 마이그레이션](../supabase/migrations/20261214080000_album.sql)의 적용과 복구 범위를 설명합니다. 로컬 테스트는 운영 인증 계정과 미디어를 사용하지 않습니다.

아래 집계와 파일 정리는 초기 Supabase 전용 단계에 해당합니다. R2를 함께 사용하는 경우 [저장소별 점검 및 복구](r2-server.md)를 따릅니다. 경로의 세 번째 부분이 `r2`인 파일은 Supabase의 `storage.objects`에 존재하지 않아도 정상입니다.

## 운영에 적용하기 전에

1. 사잇날 전용 프로젝트인지 확인하고 기존 네 개의 마이그레이션이 순서대로 적용됐는지 확인합니다. 새 SQL은 `20261214061605_login_attempts.sql` 다음에 한 번만 실행합니다.
2. 기존 스키마, 정책, 앨범 행, 커플 프로필과 실제 Storage 원본 파일을 별도로 백업합니다. 데이터베이스 복원만으로 사진과 영상을 되찾을 수 있는지 가정하지 말고 별도 환경에서 복구를 확인합니다.
3. 아래 집계로 적용 전후를 비교합니다. 기존 원본의 파일 수, 경로, 작성자, 촬영일, 등록일, 데이트 연결은 마이그레이션으로 바뀌지 않습니다.
4. 두 계정으로 독립된 테스트 환경에서 업로드, 상대 계정 읽기, 작성자 삭제, 재접속 후 남은 파일 정리를 확인합니다. 운영 적용 시에는 DB를 먼저 갱신한 뒤 앱을 배포합니다. SQL 자체는 기존 미디어를 내려받거나 썸네일을 생성하지 않습니다.

```sql
select count(*) as originals,
       count(*) filter (where m.mime like 'video/%') as videos,
       count(*) filter (where o.id is null) as missing_files
from public.media m left join storage.objects o
  on o.bucket_id = 'saitnal-media' and o.name = m.path;

select b.public, b.file_size_limit, b.allowed_mime_types, count(o.id) as object_count,
       coalesce(sum((o.metadata->>'size')::bigint), 0) as stored_bytes
from storage.buckets b left join storage.objects o on o.bucket_id = b.id
where b.id = 'saitnal-media' group by b.public, b.file_size_limit, b.allowed_mime_types;
```

## 데이터와 권한

| 대상 | 동작 |
| --- | --- |
| `public.media` | `favorite`은 두 사람에게 공유됩니다. `thumbnail_path`, `duration`(초), `width`, `height`, `file_size`(바이트)는 기존 행에서 비어 있고 등록자만 기록할 수 있습니다. |
| `public.couples.media_revision` | 미디어 등록·수정·삭제 시 해당 커플의 기존 변경 번호와 앨범 변경 번호가 한 SQL 문당 한 번 올라갑니다. 일정만 바뀌면 앨범 변경 번호는 유지됩니다. |
| `saitnal-media` | 비공개 버킷을 그대로 사용합니다. 새 원본은 `커플ID/작성자ID/미디어ID.확장자`, 썸네일은 같은 위치의 `미디어ID.thumb.jpg`입니다. 원본을 먼저 저장합니다. 버킷의 기존 파일당 제한은 52,428,800바이트입니다. |
| `saitnal_private.thumbnail_leases` | 같은 계정의 두 기기가 동시에 기존 영상의 썸네일을 만들지 않도록 120초 동안 작업을 예약합니다. 다른 계정에는 예약권이 없습니다. |
| `public.media_cleanup` | 삭제한 항목의 ID와 파일 경로를 저장합니다. 같은 커플에 속한 해당 작성자만 자신의 대기 항목을 읽고 정리 완료를 확인할 수 있습니다. |

`claim_media_thumbnail(media_id)`이 UUID를 반환했을 때만 원본을 처리합니다. 성공하면 `thumbnail_path is null`인 행에 경로와 기술 정보를 저장합니다. 실패하면 `release_media_thumbnail(media_id, claim_id)`로 자신이 획득한 예약만 해제합니다. 브라우저가 강제로 종료되면 만료 뒤 다시 시도할 수 있습니다. 이미 연결된 썸네일 경로를 바꾸거나 원본을 덮어쓸 수 없습니다.

## 삭제 실패와 재시도

1. 작성자만 앨범 행을 삭제할 수 있습니다. 현재 커플 프로필의 사진은 먼저 교체해야 합니다. 데이트와 소감은 그대로 남습니다.
2. 행 삭제와 대기 항목 등록은 한 트랜잭션으로 처리합니다. 앨범 등록을 마치기 전에 취소한 업로드는 `queue_abandoned_upload(media_id, original_path)`로 작성자 자신의 미사용 경로만 등록할 수 있습니다.
3. 앱은 작성자 권한으로 Storage API를 호출합니다. 다른 사용자의 파일, 살아 있는 앨범의 원본과 썸네일, 사용 중인 프로필 사진은 지울 수 없습니다. Storage의 시스템 테이블에서 SQL로 파일을 지우지 않습니다.
4. 원본과 썸네일이 모두 사라져야 대기 행을 삭제할 수 있습니다. 통신이 중단되면 작성자가 다시 접속할 때 남은 요청을 재시도합니다. 대기 중인 파일은 정리될 때까지 저장 용량을 사용합니다. 대기 행을 수동으로 비우지 마세요.

## 복구와 검증

SQL은 트랜잭션 하나로 동작합니다. 오류가 발생하면 롤백하고 원인을 해결한 뒤 다시 확인합니다. 적용 완료 후 앱에 오류가 발견되면 우선 이전 앱 버전을 복구합니다. 새 컬럼, RLS와 정리 대기열은 보존합니다. 구조까지 되돌려야 한다면 신규 데이터와 미완료 작업을 별도로 대조하고 백업 복구를 독립 환경에서 검증한 뒤 진행합니다.

`npm run test:database`는 로컬 PGlite에 Auth, Storage 및 Realtime에 필요한 테이블을 모사해 실제 마이그레이션과 RLS를 실행합니다. 기존 파일 보존, 계정별 권한, 작업 예약, 정리 재시도, 사진 1,000개와 영상 100개의 메타데이터 조회를 검증합니다. 실제 Storage 전송과 아이폰 재생 호환성은 별도 확인이 필요합니다.
