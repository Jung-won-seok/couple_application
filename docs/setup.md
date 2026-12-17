# 원석과 야나 계정 준비

사잇날 전용 Supabase 프로젝트에서 관리자가 한 번 진행합니다. 사용자에게는 개인 이메일이 필요 없습니다. `npm run setup:pair`는 지정한 프로젝트의 Auth 계정과 DB를 변경합니다. 디자인만 확인할 때는 이 과정 없이 `npm run dev`로 [미리보기](http://localhost:3000/preview)를 열면 됩니다.

## 1. Supabase 설정

1. 사잇날 전용 프로젝트의 URL과 기존 계정 유무를 확인합니다. 예전 이메일 계정이 있다면 기존 Auth UID를 유지하며 새 로그인 방식으로 이전하는 작업이 먼저 필요합니다. 아래 스크립트는 기존 비밀번호를 변경하지 않습니다.
2. Authentication의 [General Configuration](https://supabase.com/docs/guides/auth/general-configuration)에서 **Allow new users to sign up**과 **Allow anonymous sign-ins**를 모두 끕니다. 비밀번호 확인용 **Email** 제공자는 켜 둡니다.
3. Realtime 설정에서 **Allow public access**를 끕니다. 두 사람은 자신의 비공개 채널에 접속 상태를 알리고 상대의 채널을 읽습니다. Data API에는 `public`을 노출하고 `saitnal_private`와 `saitnal_login`은 비공개로 유지합니다.
4. SQL Editor에서 아래 파일 중 미적용 항목만 위에서부터 차례로 한 번씩 실행합니다. 기존 앱에서 첫 번째 파일을 적용했다면 두 번째부터 실행합니다.

| 순서 | 마이그레이션 | 변경 내용 |
| --- | --- | --- |
| 1 | [20261213142000_saitnal.sql](../supabase/migrations/20261213142000_saitnal.sql) | 기본 테이블, 접근 정책, 비공개 미디어 버킷 |
| 2 | [20261214031210_private_pair.sql](../supabase/migrations/20261214031210_private_pair.sql) | 초대 코드와 관련 함수 제거, 생일 추가, 두 UID와 공간 연결을 위한 관리 함수 |
| 3 | [20261214031718_welcome.sql](../supabase/migrations/20261214031718_welcome.sql) | Realtime 채널 권한, 한국 날짜 기준 계정별 마지막 축하 모션 기록 |
| 4 | [20261214061605_login_attempts.sql](../supabase/migrations/20261214061605_login_attempts.sql) | 아이디별 로그인 시도 제한과 관리자용 초기화 함수 |
| 5 | [20261214080000_album.sql](../supabase/migrations/20261214080000_album.sql) | 앨범 즐겨찾기와 썸네일, 작성자 삭제 권한, 파일 정리 대기열, 변경 번호 |
| 6 | [20261214100000_places.sql](../supabase/migrations/20261214100000_places.sql) | 커플 맛집, 작성자별 후기, 장소 삭제·복구, 변경 번호 |
| 7 | [20261215043000_pair_start_day.sql](../supabase/migrations/20261215043000_pair_start_day.sql) | 새 공간을 만들 때만 시작일을 2026년 11월 22일로 설정 |
| 8 | [20261215050000_place_links.sql](../supabase/migrations/20261215050000_place_links.sql) | 맛집과 데이트·앨범 사진 연결, 대표 사진, 변경 번호 |
| 9 | [20261215070000_homes.sql](../supabase/migrations/20261215070000_homes.sql) | [두 사람의 집 위치와 접근 권한](homes.md), 변경 번호 |
| 10 | [20261215100000_language.sql](../supabase/migrations/20261215100000_language.sql) | 멤버별 언어 설정과 본인 수정 권한 |
| 11 | [20261215110000_r2_media.sql](../supabase/migrations/20261215110000_r2_media.sql) | 비공개 R2 원본·썸네일 검증과 삭제 대기열, 기존 파일 유지 |
| 12 | [20261215120000_quiz.sql](../supabase/migrations/20261215120000_quiz.sql) | 선택 예측과 문제별 입력 검증, 기존 답변 보존 |
| 13 | [20261215130000_about_cards.sql](../supabase/migrations/20261215130000_about_cards.sql) | 커플 전용 공유 카드와 수정 충돌 처리 |
| 14 | [20261216010000_r2_budget.sql](../supabase/migrations/20261216010000_r2_budget.sql) | R2 계정 장부, 예약, 사전 차단과 알림 |
| 15 | [20261216020000_drive_cache.sql](../supabase/migrations/20261216020000_drive_cache.sql) | 모의 원본 검증, 미리보기, 재생 작업과 정리 |
| 16 | [20261216030000_r2_lease.sql](../supabase/migrations/20261216030000_r2_lease.sql) | 기존 R2 업로드와 취소의 동시 실행 방지 |
| 17 | [20261216040000_storage_alerts.sql](../supabase/migrations/20261216040000_storage_alerts.sql) | 원석 전용 알림 발송과 구독 관리 |

14~17번은 [혼합 앨범 운영 가이드](drive-album.md)를 확인하고 로컬 테스트 DB에만 순서대로 적용합니다. 실제 Google 연결은 비활성입니다. 기존 R2 모드의 읽기와 쓰기에도 [중계기](r2-server.md)와 [집계 프로세스](r2-budget.md)가 필요합니다. 별도 승인 전에는 운영 DB나 배포 설정을 변경하지 않습니다.

10~13번은 [검증 및 적용 순서](storage-options.md)를 먼저 확인하고, 별도 테스트 프로젝트에서 검증합니다. R2 연결은 선택입니다. [서버 설정 안내](r2-server.md)에 따라 비공개 버킷과 서버 변수를 모두 준비한 후 검증용 빌드에서만 전환합니다. 시작일 교정이나 계정 재생성은 이 작업에 필요하지 않습니다.

7번 마이그레이션은 기존 커플의 시작일이나 직접 등록한 기념일을 변경하지 않습니다. 기존 공간의 시작일 교정은 [별도 관리 SQL](../supabase/correct_pair_start_day.sql)로 분리했습니다. 운영 변경 승인 후 해당 공간의 ID와 시작일을 먼저 확인하고, 한 트랜잭션에서 `SET LOCAL saitnal.confirmed_couple_id`에 확인한 ID를 지정해 실행합니다. 두 계정과 좌석이 일치하고 시작일이 `2026-11-23`인 경우에만 `2026-11-22`로 바꿉니다. 커플 ID는 파일에 기록하지 않습니다.

6번 적용 전에는 [맛집 보존과 복구 절차](places-db.md)를 확인하세요. 기존 DB에서는 맛집 지도 입구를 숨깁니다. [네이버 지도와 지역 검색 설정](naver-maps.md)은 선택 사항입니다. 모의 지도는 별도 로컬 DB에 연결한 개발 서버에서만 사용하세요.

기존 서비스의 경우 5번 적용 전에 [앨범 데이터 보존과 복구 절차](album-db.md)를 확인합니다. SQL은 기존 원본을 변경하거나 이전 동영상을 변환하지 않습니다. 새 앱을 연결하면 작성자가 앨범을 열 때 누락된 미리보기 생성을 시작하므로 테스트에서는 운영 프로젝트를 연결하지 마세요.

## 2. 환경변수

[.env.example](../.env.example)을 참고해 Vercel Production과 같은 DB를 사용하는 서버에 아래 세 값을 설정합니다. 로컬에서는 `.env.local`을 사용할 수 있습니다.

| 환경변수 | 사용 범위 |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | 사잇날 프로젝트 URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | 브라우저용 공개 키 |
| `SAITNAL_LOGIN_SECRET` | 무작위 32바이트를 16진수 64자리로 표현한 서버 전용 키. 초기화 때와 같은 값을 Vercel에 민감한 변수로 등록 |

로그인 키로 아이디와 PIN을 Supabase Auth용 내부 식별자와 비밀번호로 변환합니다. 키는 안전하게 보관하세요. 키만 바꾸면 기존 계정으로 로그인할 수 없습니다.

## 3. 한 번만 초기화

Node.js 24.x에서 `npm ci`를 실행합니다. 위 세 값과 함께 아래 환경변수를 **로컬 초기화 프로세스에만** 설정합니다. Git이나 Vercel, 명령줄 인수에 넣지 않습니다.

- `SUPABASE_SECRET_KEY`는 해당 프로젝트의 관리자 키입니다.
- `SAITNAL_WONSEOK_PIN`과 `SAITNAL_YANA_PIN`에는 서로 다른 네 자리 숫자를 입력합니다. 짧은 PIN은 추측하기 쉬우므로 반복 숫자와 생일을 피하세요.

```sh
npm run setup:pair
```

[초기화 스크립트](../scripts/setup-pair.mjs)는 인증 설정을 확인하고 없는 계정만 만든 뒤 원석(`wonseok`, 1번)과 야나(`yana`, 2번)를 한 공간에 연결합니다. 새 공간의 시작일은 2026년 11월 22일입니다. 두 사람이 다른 공간을 사용하거나 제삼자가 이미 연결되어 있으면 중단합니다.

작업이 중단되면 같은 키와 PIN으로 재실행하세요. 완료 후 관리자 키와 PIN을 초기화 환경에서 제거합니다. 앱에서 각자의 캐릭터를 선택하고 네 자리 PIN으로 로그인합니다. 아이디별로 15분에 5회까지 시도할 수 있고 로그인에 성공하면 횟수가 초기화됩니다.
