# 원석과 야나 계정 준비

사잇날 전용 Supabase 프로젝트에서 한 번 진행합니다. `npm run setup:pair`는 지정한 프로젝트의 Auth 계정과 DB를 변경합니다. 디자인만 확인할 때는 이 과정 없이 `npm run dev`로 [미리보기](http://localhost:3000/preview)를 열면 됩니다.

## 1. Supabase 설정

1. 기존 공간을 이어 쓰려면 **Authentication → Users**에서 두 사람의 인증된 이메일과 UID를 확인합니다. 전용 계정 마이그레이션을 적용하면 계정 연결을 마칠 때까지 기존 기록에 대한 앱 접근이 잠시 닫힙니다.
2. Authentication의 [General Configuration](https://supabase.com/docs/guides/auth/general-configuration)에서 **Allow new users to sign up**과 **Allow anonymous sign-ins**를 모두 끕니다. 비밀번호 확인용 **Email** 제공자는 켜 둡니다.
3. Realtime 설정에서 **Allow public access**를 끕니다. 두 사람은 자신의 비공개 채널에 접속 상태를 알리고 상대의 채널을 읽습니다. Data API에는 `public`을 노출하고 `saitnal_private`는 비공개로 유지합니다.
4. SQL Editor에서 아래 파일 중 미적용 항목만 위에서부터 차례로 한 번씩 실행합니다. 기존 앱에서 첫 번째 파일을 적용했다면 두 번째부터 실행합니다.

| 순서 | 마이그레이션 | 변경 내용 |
| --- | --- | --- |
| 1 | [20261213142000_saitnal.sql](../supabase/migrations/20261213142000_saitnal.sql) | 기본 테이블, 접근 정책, 비공개 미디어 버킷 |
| 2 | [20261214031210_private_pair.sql](../supabase/migrations/20261214031210_private_pair.sql) | 초대 코드와 관련 함수 제거, 생일 추가, 두 UID와 공간 연결을 위한 관리 함수 |
| 3 | [20261214031718_welcome.sql](../supabase/migrations/20261214031718_welcome.sql) | Realtime 채널 권한, 한국 날짜 기준 계정별 마지막 축하 모션 기록 |

## 2. 환경변수

프로젝트 루트의 [.env.example](../.env.example)을 참고합니다. 로컬 실행 시 `.env.local`에 필요한 항목만 추가합니다. Vercel Production과 앱 실행 환경에는 다음 네 값만 필요합니다.

| 환경변수 | 값과 사용 범위 |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase 프로젝트 URL과 공개 키 |
| `SAITNAL_WONSEOK_EMAIL`, `SAITNAL_YANA_EMAIL` | 각자 소유한 서로 다른 이메일 주소. 초기화와 Next.js 서버의 비밀번호 확인에 사용 |

다음 값은 관리자의 로컬 초기화에만 사용합니다. Git이나 Vercel에 등록하지 않습니다.

| 환경변수 | 값과 사용 범위 |
| --- | --- |
| `SUPABASE_SECRET_KEY` | 해당 프로젝트의 Secret key 또는 기존 service_role 키. 로컬 초기화 전용 |
| `SAITNAL_WONSEOK_PASSWORD`, `SAITNAL_YANA_PASSWORD` | 새 계정마다 서로 다른 12자 이상의 비밀번호. 로컬 초기화 전용 |
| `SAITNAL_WONSEOK_UID`, `SAITNAL_YANA_UID` | 이전에 가입했던 사용자는 Authentication → Users의 인증된 계정과 일치하는 UID를 입력. 신규 계정은 비워 둠 |

## 3. 한 번만 초기화

Node.js 24.x에서 `npm ci`로 의존성을 설치한 후 아래 두 방법 중 하나를 사용합니다.

**Windows에서 새 프로젝트를 설정하는 경우** PowerShell 7에서 [계정 입력 창](../scripts/setup-pair-windows.ps1)을 엽니다. 아래 두 항목은 해당 프로젝트의 Reference ID와 공개용 Publishable key로 바꿉니다. 창에 표시된 주소가 사잇날 전용 프로젝트와 일치할 때만 진행합니다.

```powershell
./scripts/setup-pair-windows.ps1 -ProjectRef '<project-ref>' -PublishableKey '<publishable-key>'
```

이메일, 비밀번호, Secret key는 입력 창에만 입력합니다. 도우미는 `.env.local`을 읽거나 쓰지 않고 초기화 스크립트에만 값을 전달합니다. Vercel에는 위 표의 네 값만 설정합니다. 표시된 주소와 키가 다른 프로젝트의 것이면 창을 닫습니다.

**기존 사용자의 UID를 지정하거나 다른 운영체제에서 설정하는 경우** 로컬 초기화에 필요한 값까지 설정한 뒤 실행합니다.

```sh
npm run setup:pair
```

[초기화 스크립트](../scripts/setup-pair.mjs)가 신규 가입과 익명 로그인 차단, Email 제공자 설정을 확인한 뒤 없는 계정만 생성하고 한 트랜잭션에서 두 사람을 연결합니다. 기존 사용자는 원래 비밀번호로 로그인합니다. 이전 가입 순서와 관계없이 원석은 1번, 야나는 2번 좌석을 사용합니다. 기존 공간의 기록, 작성자 UID, 시작일과 닉네임을 보존하고 새 공간은 2026년 11월 23일에 시작합니다.

작업이 중단되면 같은 설정으로 재실행합니다. 두 계정이 서로 다른 기존 공간을 사용하거나 제삼자가 연결된 경우에는 자동으로 합치지 않고 중단합니다.

완료 후 `.env.local`에서 초기화 전용 키, 비밀번호, UID를 지우고 `npm run dev`로 앱을 실행합니다. 원석은 강아지, 야나는 토끼를 선택해 각자 로그인합니다. 상단의 두 사람 이름을 누른 뒤 **내 생일**을 입력하고 **프로필 저장**을 누릅니다.
