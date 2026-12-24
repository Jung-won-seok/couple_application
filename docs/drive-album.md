# 사잇날 Google Drive 연결 가이드

## 어디에 저장되나요?

사진·영상과 인생네컷, 장소 사진, 커플 프로필에서 새로 고른 사진을 사잇날 전용 Drive 폴더에 저장합니다. 기존 화면에서는 커플 프로필 사진과 홈 대표 사진이 같은 `couples.cover_path`를 사용합니다. 새 커플 사진은 공유 앨범에도 등록됩니다. 개인 앱 아이콘은 기기에 남습니다. Google 계정의 용량을 5TB로 가정하지 않고 계정에서 반환한 값만 원석에게 표시합니다.

Supabase는 두 사람의 로그인, 앨범·데이트·장소 정보, 커플 권한과 작업 상태를 관리합니다. 기존 Supabase 파일은 원래 경로로 계속 읽을 수 있습니다. Drive로 전환한 후 연결이 없거나 권한이 만료되면 새 업로드가 중단됩니다.

## 서비스 중단 없이 전환하기

Vercel의 Production 환경에서 `NEXT_PUBLIC_SAITNAL_STORAGE`를 아래 순서로 설정합니다. 값이 바뀔 때마다 앱을 다시 빌드하고, 두 기기에서 앱 업데이트를 확인합니다. 환경변수를 비워 두면 기본값은 `drive`입니다.

| 설정값 | 새 파일 저장 위치 | 확인할 사항 |
| --- | --- | --- |
| `prepare-drive` | 기존 비공개 Supabase, 파일당 50MiB | 미디어 서버 없이 배포할 때 사용합니다. 저장소 관리에 준비 중 안내가 나오며 연결 요청을 보내지 않습니다. |
| `connect-drive` | 기존 비공개 Supabase, 파일당 50MiB | 아래 준비를 마치고 미디어 서버와 웹 양쪽에 같은 게이트웨이 주소를 설정합니다. 원석이 직접 OAuth를 완료하고 사용량을 확인합니다. |
| `drive` | Google Drive | 미디어 서버도 이 값으로 실행합니다. 야나는 첫 업로드 전에 보관에 동의합니다. 기존 자료는 별도로 이전합니다. |

이 순서는 서버 장애 때 자동으로 저장소를 바꾸지 않습니다. 이미 전환한 후에는 게이트웨이와 보관 동의 관리가 필요하므로 준비 단계로 되돌리지 않습니다.

## 운영 전에 확인할 사항

1. [Drive API 약관](https://developers.google.com/workspace/drive/api/terms)과 [Workspace 사용자 데이터 정책](https://developers.google.com/workspace/workspace-api-user-data-developer-policy)을 검토합니다. 앱 콘텐츠 백업에는 사전 서면 동의 제한이 있으며 대규모 CDN 대체도 제한됩니다. 두 사람이 직접 선택한 사진과 영상을 한 사람의 개인 저장 공간에 보관하고 상대방이 앱을 통해 열람하는 구조가 승인된 사용 사례인지 확인합니다. 과거 자료의 일괄 복사는 별도로 검토합니다. 계정 소유자의 로그인만으로 Google의 허가가 생기지 않습니다. 확인 전에는 실제 계정 연결과 복사 기능을 켜지 않습니다.
2. [Google Cloud 콘솔](https://console.cloud.google.com/)에서 전용 프로젝트를 선택하고 Google Drive API를 활성화합니다. Google Auth Platform에서 앱 이름, 지원 연락처, 개인정보 처리방침, 승인 도메인, 대상 사용자를 설정합니다. 테스트 상태에서는 원석을 테스트 사용자로 등록합니다. 외부 앱의 테스트용 Drive 갱신 토큰은 일반적으로 [7일 뒤 만료](https://developers.google.com/identity/protocols/oauth2#expiration)됩니다. 운영용 공개 상태와 검증 요구사항을 따로 확인합니다.
3. 액세스 범위는 [drive.file](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) 한 가지만 지정합니다. 별도의 웹 애플리케이션용 OAuth 클라이언트를 만듭니다. 승인된 리디렉션 URI는 미디어 서버의 HTTPS 원점 뒤에 `/oauth/callback`을 붙입니다. 예를 들어 `https://media.example.org/oauth/callback`입니다. 앱 주소나 Vercel 도메인으로 임의 변경하지 않습니다. 클라이언트 보안 비밀, 코드, 토큰, PIN은 채팅과 Git에 남기지 않습니다.
4. 기존 DB 이력과 [전환 절차](drive-schema.md)를 확인합니다. 기존 경로와 미완료 정리 작업을 대조하고 복구 가능한 백업과 별도 테스트 환경을 준비합니다. 스키마 변경은 새 SQL 한 개입니다. 적용 승인 전에는 운영에서 실행하지 않습니다.
5. Vercel과 별개로 HTTPS가 가능한 비공개 미디어 서버 한 대를 준비합니다. Node 24, FFmpeg·ffprobe, 암호화된 영구 디스크가 필요합니다. [Vercel 함수의 요청 크기 제한](https://vercel.com/docs/functions/limitations)을 고려해 Next.js 경로에는 작은 명령만 전달합니다. 원본과 스트리밍은 브라우저와 미디어 서버 사이에서 처리합니다. 대용량 파일 때문에 처리 시간·CPU·디스크·네트워크 비용이 생길 수 있습니다.
6. 저장소 루트의 `.env.example`에서 필요한 항목만 각 환경의 비밀 관리 기능에 등록합니다. 앱과 미디어 서버는 동일한 Supabase URL·공개 키를 이용합니다. 앱에 `NEXT_PUBLIC_SAITNAL_STORAGE=drive`와 서버 전용 `SAITNAL_DRIVE_GATEWAY`를 지정합니다. 기존 로그인 키는 유지합니다. Google 비밀 키와 Supabase 서비스 키는 앱 클라이언트에 제공하지 않습니다.
7. 미디어 서버에 `SAITNAL_DRIVE_ORIGIN`을 실제 앱 원점으로, `SAITNAL_DRIVE_GATEWAY`를 전용 HTTPS 원점으로 지정합니다. 예시는 각각 `https://saitnal.vercel.app`, `https://media.example.org`입니다. 끝에 슬래시를 붙이지 않습니다. `SAITNAL_DRIVE_DIRECTORY`에는 저장소·공개 경로 외부의 절대 경로를 지정합니다. `SAITNAL_DRIVE_SECRET`과 `SAITNAL_DRIVE_ENCRYPTION_KEY`는 각각 별도의 무작위 32바이트를 64자리 16진수로 생성합니다. Google OAuth 클라이언트 ID·비밀과 Supabase 서비스 키를 이 서버에 설정합니다. 필요한 확인·승인을 모두 마친 경우에만 `SAITNAL_DRIVE_POLICY_CONFIRMED=1`을 사용합니다. 실제 서비스에서 `SAITNAL_DRIVE_MOCK`는 끕니다.
8. `npm run drive:gateway`와 `npm run media:worker`를 동일한 영구 디렉터리를 쓰는 별도 프로세스로 실행합니다. HTTPS 프록시에서 원래 Host를 보존하고 루프백 포트 8792로 전달합니다. GET·HEAD·OPTIONS·POST·PUT과 Range 헤더, 최대 16MiB인 업로드 요청을 허용합니다. 요청 본문, 쿼리, URL 경로, 인증 헤더, 세션 쿠키 출력과 CDN 캐시를 끕니다. OAuth 콜백과 미디어 접근권이 URL에 포함됩니다. 인스턴스 여러 개로 분산하지 않습니다. 게이트웨이 재시작 시 새 접근권이 필요합니다.
9. 독립 검증 계정에서 연결·해제·재연결, 취소, 만료, 중단 후 같은 파일 재선택, 동시 재생과 삭제를 테스트합니다. iPhone의 Safari와 홈 화면 PWA는 세션과 쿠키가 다를 수 있습니다. 로그인한 Safari에서 연결한 뒤 PWA에서 상태를 새로 확인합니다. 실물에서 HEIC, MOV, 4K, 세로 영상, 구간 탐색, 백그라운드 복귀와 파일 내보내기도 점검합니다.

## 두 사람이 사용하는 방법

- 원석은 **우리 → Google Drive · 저장소 관리 → Google Drive 연결**에서 본인 계정을 선택합니다. 구글 화면에서 요청 권한을 확인합니다. 첫 연결에 성공한 계정만 다시 연결됩니다. Google 비밀번호는 사잇날에 입력하지 않습니다.
- 야나는 사잇날에 본인 계정으로 로그인하고 첫 업로드 때 보관에 동의합니다. Google 로그인이나 공유 폴더 권한이 필요하지 않습니다. 야나가 보는 것은 앱에 등록된 공동 자료입니다. 원석은 Drive 소유자로서 야나가 올린 파일도 열 수 있습니다.
- 야나가 커플 프로필에서 동의를 철회하면 이후 업로드가 막힙니다. 원석이 연결을 해제하면 두 사람의 Drive 파일 열람·업로드가 중단되고 파일은 남습니다. 해제 중 통신이 끊기면 [Google 계정 연결 관리](https://myaccount.google.com/connections)에서도 철회 여부를 확인합니다.
- 앨범 삭제는 작성자만 확인 후 실행합니다. 연결된 대표 사진은 먼저 변경합니다. 작업자는 삭제가 확정된 항목의 원본과 생성본을 Drive 휴지통으로 옮깁니다. 디스크에서 별도 사본을 지우는 동작과 구분하세요.

## 독립된 브라우저 검증

Node 24와 잠금 파일 기준으로 설치한 프로젝트 복사본에서 실행합니다. 실계정 환경 파일을 복사하지 않습니다. 테스트 전용 환경변수만 설정하고 Playwright의 Chromium, WebKit과 FFmpeg·ffprobe를 설치해 둡니다. 기본 회귀 검증은 [기존 테스트 설정](ux-upgrade.md)을 사용합니다. Drive 전용 빌드에서는 아래 별도 설정을 사용합니다.

```powershell
$env:NEXT_PUBLIC_SUPABASE_URL='http://127.0.0.1:54611'
$env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='fixture-public'
$env:SUPABASE_SERVICE_ROLE_KEY='fixture-service'
$env:SAITNAL_LOGIN_SECRET='1' * 64
$env:NEXT_PUBLIC_SAITNAL_STORAGE='drive'
$env:SAITNAL_DRIVE_MOCK='1'
$env:SAITNAL_DRIVE_SECRET='8' * 64
$env:SAITNAL_DRIVE_ORIGIN='http://127.0.0.1:3988'
$env:SAITNAL_DRIVE_DIRECTORY=Join-Path $env:TEMP ('drive-test-'+[guid]::NewGuid())
npm run build
npm run test:drive-browser
```

테스트가 합성 사진과 임시 DB를 사용합니다. 기본 테스트 빌드와 별도 디렉터리에서 실행하세요. `npm run test:database`는 모의 Google HTTP 응답, 격리된 SQL과 FFmpeg를 사용합니다. 실제 Google 승인이나 서비스 연결 결과로 해석하지 않습니다.
