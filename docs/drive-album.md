# 사잇날 앨범 저장소 운영 가이드

2026년 12월 16일 기준으로 작성했다. 이번 개발 범위는 로컬과 격리된 모의 환경이다. 운영 프로젝트와 기존 미디어를 조회하거나 옮기지 않았다. 아래 모의 실행은 실제 Google 계정이나 Cloudflare 자격증명을 사용하지 않는다.

## 사용할 수 있는 범위

| 신규 업로드 선택 | 원본 | 미리보기와 재생 | 필요 조건 |
| --- | --- | --- | --- |
| `supabase` 또는 미지정 | 기존 Supabase Storage, 파일당 50MiB | 기존 경로 유지 | 기존 앱 설정 |
| `r2` | 기존 비공개 R2 Standard, 사진 50MiB·영상 1GiB | 기존 포스터와 원본 재생 | [요청별 중계기](r2-server.md), [계정 장부와 정기 점검](r2-budget.md)이 필수 |
| `drive` | 로컬 모의 Drive의 원석 소유 전용 폴더, 사진 50MiB·영상 1GiB | 로컬 모의 R2의 JPEG와 720p MP4 | 로컬 DB, 모의 게이트웨이, FFmpeg 작업자, 점검 프로세스 |

`NEXT_PUBLIC_SAITNAL_STORAGE`는 빌드할 때 **신규 업로드** 대상만 고른다. 이미 등록된 파일은 미디어마다 저장된 경로와 검증 영수증에 따라 읽는다. 혼합 모드의 원본 위치와 R2 캐시는 모두 로컬 디스크에서 모의 구현했으며 실제 Google 토큰을 받는 코드와 실제 버킷에 혼합 모드 파일을 게시하는 경로는 열려 있지 않다. 로컬 실험 환경에는 운영 R2 항목을 가져오지 않는다. 앱에서 기존 저장 방식을 사용하면서 ‘원본 내보내기’로 개별 파일을 공유하거나 다운로드할 수 있다.

### Google 정책 판단

- [Drive API 약관](https://developers.google.com/workspace/drive/api/terms)은 개발자의 앱이나 프로젝트에서 사용자 또는 앱 콘텐츠를 Drive로 백업하는 경우 사전 명시적 서면 동의를 요구한다. [Google Workspace 개발자 정책](https://developers.google.com/workspace/workspace-api-user-data-developer-policy?hl=ko)은 승인된 용도를 열거하고 앱 콘텐츠 백업을 허용되지 않는 예에 포함한다. 기존 Drive 파일을 동기화하는 서비스에 관한 조항을 휴대폰에서 새로 촬영한 파일에 그대로 적용하기 어렵다.
- 두 사람의 비공개 공유 앨범이 백업에 해당하는지, 야나가 업로드한 원본까지 원석 한 사람의 개인 할당량으로 계속 저장해도 되는지에 대한 명확한 허용 근거를 확인하지 못했다. 제삼자 파일을 받는 모든 행위가 금지된다는 결론까지 내릴 수는 없다. 이 앱의 네트워크 흐름, 재생본 재생성 목적, 보관·삭제 방식, 두 사용자의 관계와 역할을 제시하고 Google의 확인과 필요한 서면 승인을 받아야 한다. ‘원본 보관’이라는 명칭만으로 제한이 해소되지 않는다.
- [파일별 권한](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)인 `drive.file`은 이 용도의 허가를 의미하지 않는다. 소유자 OAuth 동의, 야나의 고지·동의, 앱 검증과 정책상 서면 승인을 각각 확인한다. [파일 생성과 소유권](https://developers.google.com/workspace/drive/api/guides/create-file)을 기준으로 개인 Drive 소유자와 앱 작성자를 구분한다. 야나의 휴대폰에는 Google 앱 설치나 별도 Google 로그인, 계정 공유를 요구하지 않는다.
- 승인이 확보된 뒤에는 **별도 개발 및 검증**이 필요하다. 원석의 서버 세션과 OAuth state·PKCE·콜백·계정 식별자를 대조하고 최소 범위로 전용 폴더를 만든다. 갱신 토큰은 서버 비밀관리 키로 암호화하고 재연결·해제·철회를 구현한다. [재개 가능한 업로드](https://developers.google.com/workspace/drive/api/guides/manage-uploads)와 [구간 다운로드](https://developers.google.com/workspace/drive/api/guides/manage-downloads)를 실제 어댑터에 연결하고 소유자·부모 폴더·ID·크기·해시를 검증해야 한다. 실제 R2의 조각·검증·삭제도 같은 장부를 사용하고 요청 구간마다 시험한다. 현재 환경변수만 바꿔 실계정으로 전환할 수 없다.

## 로컬 실행과 검증

### 2026년 12월 16일 검증 범위

| 구분 | 확인한 결과 |
| --- | --- |
| 로컬 프로젝트 | 기존 설치본을 보존하고 같은 잠금 파일의 Next.js 16.5.1과 Node.js 24로 격리 실행했다. 신규 SQL 4개를 포함한 전체 마이그레이션 17개를 PGlite에 적용했다. |
| 최종 명령 | `npm test` 152건, `npm run test:database` 37건이 통과했다. 건너뛴 항목은 없다. `npm run typecheck`와 `npm run build`도 성공했다. 기본 Supabase 빌드와 모의 Drive용 별도 빌드를 확인했다. |
| 실제 변환 | FFmpeg와 ffprobe로 4K 합성 영상, 세로 MOV, HEIC, JPEG, 무음과 저해상도, HLG·PQ 색상, 음성 동기화, SHA-256을 검증했다. 1GiB 경계용 합성 MOV에는 규격상 허용되는 여백을 넣었다. |
| 권한과 미디어 | 로컬 Next.js 빌드, 모의 인증, 두 브라우저 세션과 별도 Node 게이트웨이·작업자를 함께 실행했다. 한국어와 러시아어 화면 양쪽에서 같은 2초 길이의 합성 4K MOV를 각각 업로드하고 상대방의 1280×720 영상을 열었다. 재생과 탐색, 원석 관리 API 200, 야나 403, 잔여 예약 0을 확인했다. |
| 첫 화면 대기 | 모바일 크기 Chrome 한 회 측정에서 준비된 영상은 약 224ms, 안전 정리 후 재생본을 다시 만드는 경우는 약 2,262ms였다. 후자는 FFmpeg 작업과 상태 확인 대기를 포함한다. 테스트용 시계와 저장량으로 보호 기간 경과와 정리를 유도했다. 인터넷 전송 시간과 실기기 디코더 성능이 포함되지 않은 수치다. |
| 한도와 장애 | 가상 시계·모의 요청량·10kB 축소 저장소로 경계 거절, 경고·복구, 동시 요청, 재시작 후 80%에서 70%까지 정리, 재생 보호, 원본 변조와 연결 해제 시 보존을 확인했다. 모의 이메일 실패와 푸시 거절도 점검했다. |
| 미실행 | 개인 Google 인증과 실제 파일 전송, Cloudflare 계정·청구·분석 API 및 실버킷, 운영 Supabase·Vercel, 외부 알림 발송, 실물 iPhone의 Safari·홈 화면 PWA는 확인하지 않았다. |

실기기 검증에서는 동일 영상을 두 계정으로 올리고 둘 다 포스터·회전·색상·소리·전체 화면을 확인한다. 5분 권한 만료, 장시간 백그라운드, 강제 종료 후 재선택, 오프라인 전환, iOS 공유 시트와 파일 앱 다운로드를 시험한다. 따로 격리한 환경에서만 허용된 제공자와 연결하고, 실제 무료량에 도달하도록 부하를 만들지 않는다.

### 외부 키 없이 자동 검증

Node.js 24와 잠금 파일에 맞는 설치본을 사용한다. FFmpeg와 ffprobe를 PATH에 두거나 해당 실행 파일의 경로를 환경변수로 지정한다. 아래는 프로젝트 루트의 PowerShell 예시다. 설치본이 없으면 별도 개발 복사본에서 `npm ci`로 준비한다. 테스트 실행에는 Google·Cloudflare·Supabase 운영 키가 필요 없다.

```powershell
$env:REQUIRE_FFMPEG = '1'
npm test
npm run test:database
npm run typecheck
npm run build
npm run measure:transcode
npm run measure:transcode -- --one-gib
```

[혼합 경로 통합 테스트](../tests/hybrid.test.mjs)는 메모리 내 PostgreSQL과 두 사용자, 임시 전용 폴더, 실제 전송 코드와 FFmpeg를 연결한다. 단독 실행은 `node --test tests/hybrid.test.mjs`를 쓴다. 합성 영상과 임시 DB는 실행 후 폐기된다. 1GiB 실험은 별도의 선택 검사다. [변환 결과 및 100GB·1TB·5TB 비용표](transcode.md)와 [네 지표 경계별 판정표](r2-budget.md)를 함께 본다.

### 두 계정으로 화면 실행

1. **완전히 분리한 로컬 Supabase**에 기존 마이그레이션과 아래 신규 4개를 시간순으로 적용한다. [계정 준비 문서](setup.md)의 고정 계정 두 개도 합성 테스트용만 초기화한다. 적용 대상이 로컬인지 확인한다. 운영과 연결된 CLI에서 DB push, reset 또는 계정 초기화를 실행하지 않는다.
2. 프로젝트 루트의 Git 제외 파일 `.env.local`에 아래 변수를 설정한다. [.env.example](../.env.example)에 이름만 담았다. 로컬 API URL은 `http://127.0.0.1:54321`과 같은 루프백 주소를 쓴다. 배포용 URL이나 기존 사용자 세션을 복사하지 않는다.
3. 아래 네 명령을 각각 프로젝트 루트의 별도 터미널에서 실행한다. 터미널을 닫으면 해당 작업도 멈춘다.

```powershell
npm run drive:gateway
npm run media:worker
npm run storage:monitor -- --watch
npm run dev -- --hostname 127.0.0.1
```

| 변수 | 설정 위치와 값 |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | 테스트 DB URL과 공개 키. 앱 및 게이트웨이에서 사용 |
| `SUPABASE_SERVICE_ROLE_KEY`, `SAITNAL_LOGIN_SECRET` | 서버·게이트웨이·작업자 전용 로컬 서비스 키와 별도 32바이트 난수의 64자리 16진 표현. 초기화용 키와 PIN은 초기화 후 분리 |
| `NEXT_PUBLIC_SAITNAL_STORAGE`, `SAITNAL_DRIVE_MOCK` | 각각 `drive`, `1`. 공개 선택값만으로 게이트웨이를 열 수 없다 |
| `SAITNAL_DRIVE_DIRECTORY` | 프로젝트 외부의 전용 절대 경로. 예를 들어 `D:\workspace\saitnal-synthetic` 아래의 `saitnal-private-v1`에만 기록한다. 다른 서비스와 공유하지 않는다 |
| `SAITNAL_DRIVE_ORIGIN`, `SAITNAL_DRIVE_PORT` | 기본 앱 출처 `http://127.0.0.1:3000`, 게이트웨이 포트 `8792`. 브라우저에서도 정확히 같은 앱 출처 사용 |
| `NEXT_PUBLIC_SAITNAL_R2_IMAGE_MIB`, `NEXT_PUBLIC_SAITNAL_R2_VIDEO_MIB` | 50, 1024로 시작한다. 각각 낮추는 설정만 허용 |
| `FFMPEG_PATH`, `FFPROBE_PATH` | PATH에 없을 때만 절대 경로 지정. 게이트웨이와 작업자 모두 ffprobe가 필요 |
| `R2_*`, `SAITNAL_ALERT_DELIVERY` | 모의 실행에는 실제 계정·버킷·키 및 외부 발송 설정을 넣지 않는다 |

4. 원석이 ‘우리 → 커플 프로필 설정 → 저장소 관리’에서 모의 Drive를 연결한다. 다른 브라우저 세션에서 야나 계정으로 들어가 첫 업로드 고지를 읽고 동의한다. 양방향 업로드, 상대 재생과 원본 내보내기, 상대방 삭제 차단을 확인한다. ‘우리’에서 향후 업로드 동의를 취소할 수 있다.
5. 로컬 모드는 루프백 전용이므로 다른 기기나 iPhone에서 PC의 `127.0.0.1` 주소에 접속할 수 없다. 실기기용 HTTPS 테스트 서버는 별도 격리와 승인 후 준비한다. `npm run media:worker -- --once`는 작업 한 건을 처리한다. 지속 실행 시 실패한 작업을 무한 반복하지 않는다.

## 코드와 데이터 흐름

1. [업로드 선택](../lib/upload.ts), [전송](../lib/uploadStorage.ts), [재선택](../lib/driveTransfer.ts)은 업로드 대상, 파일 크기와 콘텐츠 지문을 확인한다. iOS에서 앱이 종료되면 동일한 파일을 다시 선택한다. 세션이 유지되는 네트워크 단절은 실패한 조각부터 재시도한다.
2. [제어 API](../app/api/drive/route.ts)는 제한된 JSON만 전달한다. [게이트웨이](../lib/server/driveGateway.ts)는 매 요청 Supabase 인증과 커플 소속을 확인한다. 외부로 전송할 수 있는 객체 키를 받지 않는다. 16MiB 초과 업로드는 8MiB 단위로 분할하고 5분짜리 작업별 권한을 사용한다. 발행 전에 최대 점유량과 요청 수를 검사하고 실제 PUT 및 각 구간 읽기 직전에 다시 차감한다. [Vercel 함수 제한](https://vercel.com/docs/functions/limitations)을 고려해 영상 본문은 Next.js 함수로 보내지 않는다.
3. [모의 원본 처리](../lib/server/mockMedia.ts)는 기존 R2 `pending/` 수명 주기와 분리되어 있다. 임시 조각을 개인 폴더의 한 파일로 이어 쓰고 다시 읽어 SHA-256과 바이트 수를 비교한다. MIME 서명과 ffprobe 스트림 검사를 통과해야 한다. 검증 영수증과 앨범 연결이 모두 기록된 후에만 저장 완료이며, 그 뒤 작업자가 원본을 다시 검증하고 임시 조각을 정리한다. Drive가 끊겼을 때 자동 우회 저장하지 않는다.
4. [작업자](../lib/server/hybrid.ts)는 큐에서 하나씩 가져와 [FFmpeg](../lib/server/transcode.ts)로 JPEG 또는 720p MP4 한 개를 만든다. 사진 썸네일과 영상 포스터는 계속 보관한다. 요청 80%, 재생본 목표 6.5GB 초과 예상, 정리 진행 중에는 자동 재생본 생성을 미룬다. 사용자가 재생을 누르면 다시 심사한다. 원본 버전과 변환 버전이 같은 동시 요청은 한 작업으로 합친다. FFmpeg 로컬 임시 디스크는 작업자 용량으로 따로 제한한다.
5. [재생](../components/MediaDetail.tsx)과 [서명 갱신](../components/useSignedUrl.ts)은 앨범에 썸네일과 포스터만 표시한다. 원본은 상세 보기와 [내보내기](../components/MediaExport.tsx)에서 요청한다. 206 구간 요청, 만료 재발급, 이어보기와 복귀를 지원한다. 링크를 소지한 사람은 만료 전에 권한을 행사할 수 있으므로 쿼리·전체 경로·인증 헤더·요청 본문을 로그와 분석 도구에 남기지 않는다.
6. [장부](../lib/server/budget.ts)는 실제 저장량과 예약, 일별 최고치와 월말 예상, A와 B를 검사한다. 정확히 90%에 닿는 요청도 시작 전에 거절한다. 큰 요청의 거절과 계정 잠금을 구분한다. 8GB부터 7GB 이하까지 오래 보지 않은 재생본부터 정리한다. 즐겨찾기는 마지막이며 대표·재생·변환·권한 유효 항목은 제외한다. 원본 재검증 실패나 삭제 확인 지연 시 사용량을 복원하지 않는다. 적합한 후보가 부족하면 남은 공간에 맞는 작업만 허용한다.
7. [사용자 삭제](../components/DeleteMedia.tsx)는 작성자 확인 후 별도 작업을 실행한다. [관리 화면](../components/StorageSettings.tsx)에서 한도와 이력을 확인하고 [알림과 정기 점검](storage-monitor.md)을 구성한다. 알림 실패로 차단이 해제되지 않는다.

## 적용 순서와 복구

| 순번 | 신규 SQL | 역할 |
| --- | --- | --- |
| 1 | [20261216010000_r2_budget.sql](../supabase/migrations/20261216010000_r2_budget.sql) | 계정별 잠금·예약·기간·요청·경고 |
| 2 | [20261216020000_drive_cache.sql](../supabase/migrations/20261216020000_drive_cache.sql) | 원본 검증·동의·권한·캐시·정리 작업 |
| 3 | [20261216030000_r2_lease.sql](../supabase/migrations/20261216030000_r2_lease.sql) | 기존 R2 업로드·취소·공개 시점 잠금 |
| 4 | [20261216040000_storage_alerts.sql](../supabase/migrations/20261216040000_storage_alerts.sql) | 관리자 알림 발송 상태와 기기 구독 |

- 운영 변경은 이번 작업에 포함되지 않는다. 별도 승인 후에도 먼저 비운영 복사본에서 백업과 복원, 행 수, 경로, 파일 수, 대표 사진, 날짜·장소·데이트 연결을 대조한다. 기존 기록이 예약된 경로와 충돌하면 SQL이 중단된다. 충돌을 숨기기 위해 기존 경로를 변경하거나 검사를 제거하지 않는다.
- 실제 R2 원본 모드 전환 시 직접 서명 발급과 기존 전송을 먼저 중지하고 링크가 만료될 때까지 기다린다. 신규 SQL 적용 후 [R2 계정 전체 대조](r2-budget.md)를 완료하고 [별도 중계기](r2-server.md)와 점검 작업을 시작한다. 차단 테스트와 비공개 Standard 버킷 확인 후 앱을 전환한다. UTC 기준 실제 청구 기간을 확인하고 다음 기간값을 갱신하지 않으면 종료 시 신규 요청이 닫힌다.
- 되돌릴 때는 새 업로드 대상을 `supabase`로 변경해 다시 빌드한다. 이미 등록된 파일의 읽기, 게이트웨이, 장부, 점검과 복구용 작업자를 유지한다. 새 DB 열·영수증·테이블을 지우거나 이전 무제한 서명 버전으로 돌아가지 않는다. DB 자체 복원은 새 기록·작업·예약과 파일의 일치 여부까지 검증한 별도 복구 절차로 수행한다.
- 24시간 넘게 등록되지 않은 원본은 자동 삭제하지 않는다. 같은 계정과 원본으로 재개한다. 원본이 변경·누락된 경우 동일 파일을 휴지통 또는 이전 버전에서 복원하고 연결과 체크섬을 확인한다. 재생 캐시나 포스터를 원본으로 승격하지 않는다. 중단된 프로세스가 남긴 로컬 잠금은 해당 게이트웨이와 작업자가 모두 중지되고 파일·작업 상태를 확인한 뒤에만 해당 ID의 빈 잠금 디렉터리를 해제한다.
- 미확인 PUT·삭제나 DB 응답 유실은 예약과 객체를 유지한 채 [작업별 복구 절차](drive-schema.md)로 대조한다. 자동 정리는 한 회차당 최대 128개이며 다음 회차에 다시 판단한다. 기존 계정의 다른 버킷이나 과거 원본은 정리하지 않는다.
- 외부 요청, 이미 발급한 링크, 전송 중 데이터와 계측 지연에 대한 과금 위험이 남는다. [Cloudflare 예산 알림](https://developers.cloudflare.com/billing/manage/budget-alerts/)을 함께 사용하되 [제품별 제한 범위](https://developers.cloudflare.com/billing/manage/spend-management/)를 확인한다. R2 무료량은 중계·작업자·인증·DB·알림 사업자 비용까지 보장하지 않는다.
