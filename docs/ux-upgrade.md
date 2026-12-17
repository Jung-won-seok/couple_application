# 사잇날 공동 기록 보호와 화면 회귀 검사

## 변경 순서

1. 기존 마이그레이션을 그대로 둔다. 빈 로컬 DB는 파일명 순으로 모두 적용한다. 업그레이드는 `20261216040000_storage_alerts.sql`까지 완료된 격리 DB를 기준으로 한다. 합성 두 계정의 일정과 소감 ID·작성자·내용, 미디어 ID·경로, 대표 사진, 장소·일정 연결, 비공개 메모 가시성을 먼저 기록한다.
2. `20261216050000_seen_plan.sql`을 트랜잭션으로 적용한다. 기존 일정과 소감에는 UUID가 추가된다. 테이블 잠금과 기존 행 갱신이 필요하므로 데이터 규모를 고려한다. 소감 변경은 부모 버전도 올린다. 인증된 앱 사용자의 일정 직접 삭제와 소감 직접 수정·삭제는 거절된다. 기존 일정 편집은 소감이 새로 저장된 경우에도 충돌할 수 있다.
3. 인증한 같은 커플의 두 독립 세션에서 A가 삭제 확인을 열고 B가 소감을 저장한다. A의 예전 버전과 소감 목록으로 호출한 `delete_seen_plan`은 `changed`를 반환해야 한다. 직접 삭제는 권한 오류여야 한다. 반대 순서에서는 새 소감 저장이 실패해야 한다. 최신 데이터를 다시 본 뒤 사용자가 새로 승인하면 연결된 소감도 함께 삭제된다. 앨범 원본은 남는다.
4. `20261216060000_shared_ux.sql`을 같은 방식으로 적용한다. 위시·음악·목표는 자기 기록의 지정 열과 삭제만 허용한다. 목표 수정·취소 이력은 커플에 읽기만 허용한다. 초대에는 문제와 관계 식별자만 담긴다. 방문과 후기는 기존 RLS를 따르는 하나의 트랜잭션이다. 양쪽 세션으로 본인과 상대 권한을 다시 확인한다.
5. 사전 기록과 비교한 뒤 앱과 서비스 워커를 같이 갱신한다. 열린 구버전에서 작업을 마치고 앱을 다시 연다. 구버전 일정 삭제와 소감 수정은 실패하는 것이 정상이다. DB 변경 전 새 앱만 실행하면 일정 삭제가 비활성화될 수 있다. 운영 적용과 외부 연동은 별도 승인 범위다.

## 복구

- 마이그레이션 도중 오류가 나면 해당 트랜잭션을 중단한다. 완료된 이전 단계의 데이터와 권한을 확인한다. UI 문제라면 쓰기 진입점을 제한하고 이전 앱을 복구하되, 일정 직접 삭제 권한을 되돌리지 않는다.
- 새 행·이력·버전 열·트리거와 RPC를 유지한다. 수정된 UI를 재적용해 구버전에서 막힌 작업을 다시 연다. 재시도 전에 이미 저장된 ID와 상태를 확인한다. 임의의 삭제 재시도를 예약하지 않는다.
- 유실 의심 시 쓰기를 멈추고 사고 전 백업을 별도 DB에 복원해 전후 ID와 관계를 대조한다. 이후의 정상 기록을 유지할 수 있는 선별 복구를 준비한다. 자동 복구나 운영 DB 전체 덮어쓰기를 실행하지 않는다.

## 로컬 검사

프로젝트의 최신 작업 파일과 신규 파일을 별도 폴더에 복사하되 `.env*`, 기존 빌드 출력, 운영 인증 정보는 제외한다. Node 24와 잠금 파일에 맞는 의존성을 사용한다. PostgreSQL 17의 `initdb`, `postgres`, `psql`, `pg_ctl`을 PATH에 둔다. FFmpeg와 FFprobe도 PATH에 둔다. 브라우저 검사는 별도 도구 폴더의 Playwright 1.62.1과 Chromium 계열 브라우저로 실행했다. Playwright는 앱 의존성에 추가하지 않았다.

다음 PowerShell 예시는 격리 복사본의 새 터미널에서만 실행한다. `NODE_PATH`는 Playwright가 들어 있는 로컬 도구 폴더의 `node_modules` 절대 경로로 지정한다. Playwright 번들 Chromium을 쓰지 않는 경우 `SAITNAL_TEST_CHROME`에 Chrome 실행 파일 절대 경로를 지정한다.

```powershell
Get-ChildItem Env: | Where-Object Name -Match '^(SAITNAL_|SUPABASE_|NEXT_PUBLIC_|R2_|PG|NAVER_|CLOUDFLARE_|VERCEL_|DATABASE_)' |
  ForEach-Object { Remove-Item -LiteralPath ("Env:" + $_.Name) }
$env:NEXT_TELEMETRY_DISABLED = '1'
$env:NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54610'
$env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'local-publishable'
$env:SUPABASE_SERVICE_ROLE_KEY = 'local-fixture-svc'
$env:SAITNAL_LOGIN_SECRET = (node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
$env:NEXT_PUBLIC_SAITNAL_STORAGE = 'supabase'
$env:NEXT_PUBLIC_SAITNAL_MOCK_MAP = '1'
$env:NEXT_PUBLIC_NAVER_MAP_KEY_ID = 'test'
$env:SAITNAL_TEST_SCREENSHOTS = Join-Path $env:TEMP 'saitnal-test-shots'
# 기존 로컬 설치를 재사용하거나 격리 폴더에서 npm ci 실행
npm test
npm run test:database
npm run test:locks
npm run typecheck
npm run build
npm run test:browser
```

브라우저 명령은 합성 인증·PGlite API를 127.0.0.1의 54610번 포트에 열고, 빌드한 Next 앱을 3987번 포트에서 실행한 뒤 종료한다. 포트가 사용 중이면 다른 테스트가 끝난 다음 실행한다. 마지막 명령은 Supabase 모사와 R2 읽기 차단·복구를 포함한다. 혼합 모드의 작업자·변환·한도 검사는 `npm run test:database`와 `docs/drive-album.md`, `docs/transcode.md`의 로컬 모의 환경을 이용한다. 실제 서비스 키나 개인 파일을 입력하지 않는다.

## 실물 기기 점검

- Safari와 홈 화면 앱에서 한국어·러시아어로 PIN 재로그인, 키보드 열기·닫기, 상단 노치와 하단 홈 표시줄, 뒤로 쓸기·취소·드래그 복구를 확인한다.
- 저전력·동작 줄이기·텍스트 확대에서 첫 터치, 긴 제목, 시트의 저장 버튼을 점검한다.
- 영상을 재생하다 화면을 잠그고 돌아와 이어보기·전체 화면·탐색·권한 갱신을 확인한다. 공유 시트와 대용량 다운로드는 합성 파일로 점검한다.
- 오프라인 새로고침 후 세션 만료, 계정 변경, 홈 화면 재설치, 알림 권한 철회와 구독 상태를 확인한다. 실제 알림 발송과 외부 연결은 이 검사에서 제외한다.
