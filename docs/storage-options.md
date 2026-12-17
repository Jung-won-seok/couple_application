# 사잇날 저장 비용과 적용 순서

> 2026년 12월 16일 이후의 설정은 [혼합 앨범 운영 가이드](drive-album.md), [R2 요청별 중계](r2-server.md), [비용과 용량 실측](transcode.md)을 먼저 확인한다. 아래는 12월 15일의 비교 기록이다. 기존 직접 서명 방식으로 전환하지 않는다.

2026년 12월 15일 한국 시간 기준. 두 사람이 영상을 여러 번 재생하는 용도에는 비공개 R2 Standard를 연결하도록 구현했다. 계정과 일정·장소·앨범 정보는 Supabase에 남는다. 저장료가 최우선이고 매달 내려받는 양이 월평균 저장량의 3배 이내라면 B2도 경제적이다. 이번 앱에는 R2만 추가했다.

## 월 비용 비교

미국 달러, 30일 동안 같은 용량을 유지하고 무료량을 다른 프로젝트와 나누지 않는 경우의 근삿값이다. 1TB는 1,000GB로 계산했다. 사진의 썸네일, 임시 객체, 추가 요청과 전송, 세금, 환율, Vercel 비용은 제외했다. R2와 B2는 파일 저장료만 표시하므로 사용 중인 Supabase 요금이 있다면 더해야 한다.

| 서비스 | 100GB | 1TB | 5TB | 기준 |
| --- | ---: | ---: | ---: | --- |
| [Supabase Pro](https://supabase.com/pricing) | $25.00 | $44.17 | $129.37 | 한 프로젝트 기본료 $25에 파일 100GB 포함, 초과 $0.0213/GB |
| [Cloudflare R2 Standard](https://developers.cloudflare.com/r2/pricing/) 현재 | $1.35 | $14.85 | $74.85 | 첫 10GB 무료, 이후 $0.015/GB |
| R2 Standard 인상 후 | $1.67 | $18.32 | $92.32 | 첫 10GB 무료, 이후 $0.0185/GB |
| [Backblaze B2 종량제](https://www.backblaze.com/cloud-storage/pricing) | $0.63 | $6.88 | $34.68 | 첫 10GB 무료, 이후 $6.95/TB·30일 |

R2 종량제를 2027년 1월 1일부터 신규 가입하거나 재가입하면 인상 단가가 적용된다. 그 전에 시작한 구독은 2027년 3월 15일에 변경된다. R2는 일별 최대 저장량을 월평균하고 사용량을 과금 단위로 올림한다. 현재 5TB 이용권이 있어도 R2에 5TB를 선구매할 필요는 없다.

- **Supabase**의 Free 요금제는 파일 1GB를 제공한다. Pro는 일반 전송과 캐시 전송을 각각 월 250GB씩 포함하며 초과분은 각각 $0.09/GB, $0.03/GB다. 기본 API 요청 건수에는 별도 단가가 없고 DB·컴퓨팅·이미지 변환 등의 한도는 별도다. [파일 크기 제한](https://supabase.com/docs/guides/storage/uploads/file-limits)과 실제 프로젝트 설정이 더 낮을 수 있다. 이 앱은 기존 Supabase 경로를 50MiB 이내로 제한한다.
- **R2 Standard**는 인터넷으로 직접 내보내는 전송료가 없다. 쓰기·목록 등 Class A는 월 100만 건 무료 후 100만 건당 $4.50, 읽기 등 Class B는 월 1,000만 건 무료 후 100만 건당 $0.36이다. 분할 업로드 조각, 확인·복사, 탐색을 위한 구간 읽기가 각각 요청 수에 영향을 준다. 서버는 서명과 검증을 담당하고 브라우저가 R2와 직접 미디어를 주고받는다.
- **B2 종량제**는 월평균 저장량의 3배까지 외부 전송이 무료이고 일반 초과분은 $0.01/GB다. A·B·C 요청은 무료, D는 하루 2,500건 무료 후 1만 건당 $0.004다. 예를 들어 평균 100GB를 두고 한 달에 500GB를 내려받으면 일반 초과 전송료가 약 $2 추가된다.

## Google One 5TB를 사용하는 방법

**지금 쓸 수 있는 방법**은 앨범에서 사진이나 영상을 연 후 **원본 내보내기**를 누르는 것이다. 파일 공유를 지원하는 기기에서 크기가 확인된 32MiB 이하 파일은 원본을 준비하고 다시 눌러 실제 파일을 공유한다. 공유 시트에 Drive가 보이면 직접 저장한다. 이 한도는 앱에서 메모리 사용을 줄이기 위해 정했다. 큰 파일이나 지원하지 않는 브라우저에서는 다운로드한 다음 파일 앱에서 활성화된 Drive 위치로 복사하거나 Drive 앱에서 직접 업로드한다. Drive 앱이 없거나 로그인하지 않았다면 다른 저장 위치를 선택할 수 있다. 공개 링크나 자동 동기화는 만들지 않는다. 내보낸 복사본의 접근 권한과 삭제는 사용자가 선택한 저장소에서 관리한다.

**개인 Drive를 원본 저장소로 연결하는 경우** Drive API 기술로 파일 생성과 부분 다운로드가 가능하다. [Google One 용량](https://support.google.com/googleone/answer/9312312)은 Gmail·포토·Drive 등이 공유한다. 구독 용량과 실제 여유 공간을 구분해야 한다. 두 사람만 쓰는 앨범 서버가 [Drive 허용 용도](https://developers.google.com/workspace/workspace-api-user-data-developer-policy)에 해당하는지는 확인되지 않았다. 주 저장소 연동은 보류했다.

- 추후 허용 여부가 확인되면 소유자 OAuth 동의와 [drive.file 범위](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)로 앱이 만들거나 사용자가 선택한 파일만 다룬다. 상대방에게 소유자의 토큰을 주지 않는다. 사용자가 동의한 공유 범위 안에서 특정 Google 계정에만 파일 권한을 주거나 커플 인증을 확인하는 서버가 중계해야 한다. 서버 전용 토큰을 암호화하고 연결 해제 시 폐기한다. 이미 부여한 파일 공유 권한은 별도로 회수해야 하며, 연결이 끊기면 서버를 통한 재생이 중단될 수 있다.
- [영상 구간 읽기](https://developers.google.com/workspace/drive/api/guides/manage-downloads)는 인증된 Range 요청과 206 응답을 처리해야 한다. 서버가 영상을 중계하면 호스팅 전송료가 추가될 수 있다. [Drive API 할당량](https://developers.google.com/workspace/drive/api/guides/quotas)에 따라 Standard는 무료 한도에서 제한되며, 2027년 4월 1일부터 Scaled의 일별 무료 요청량 초과분은 과금 예정이다. Google One 구독으로 API 한도가 없어지지 않는다.
- **앱 콘텐츠의 Drive API 백업**은 [Google의 Drive API 약관](https://developers.google.com/workspace/drive/api/terms)에서 사전 명시적 서면 동의를 요구한다. 사용자가 앱에 OAuth 권한을 허용해도 이 요건이 충족되는 것은 아니다. Google은 광범위한 영상 배포와 대규모 CDN 대체도 제한한다. 자동 백업, 공개 파일 공유, OAuth 연결은 구현하지 않았다.

## 검증 환경 적용과 되돌리기

1. [초기 설정](setup.md)에서 격리된 검증용 프로젝트와 기존 마이그레이션 이력을 확인한다. 기존 기록이 있으면 행과 실제 미디어를 각각 백업하고 [읽기 전용 조회](r2-server.md)로 파일 수·용량·누락을 기록한다. 운영 자료를 개발용으로 복제하지 않는다.
2. 미적용 마이그레이션을 시간순으로 적용한다. 9번까지 적용된 경우 언어 → R2 검증 → 퀴즈 → 카드 순이다. 기존 시작일과 커플 ID는 바꾸지 않는다. 기존 답변 본문과 대표 사진, 앨범 연결을 비교한다. R2가 꺼진 상태에서 기존 파일 읽기와 외부 계정 접근 차단부터 확인한다.
3. 로컬 `.env.local` 또는 분리된 Vercel 검증 환경에만 [R2 환경변수와 버킷 정책](r2-server.md)을 적용하고 빌드한다. 원본을 직접 올리고 확인하는 실제 버킷 검증에는 R2 자격증명이 필요하다. 운영 설정 변경과 유료 가입은 별도 작업이다.
4. 검증 계정 두 개로 한국어·러시아어를 따로 설정하고 서로 다른 아이폰에서 Safari 및 홈 화면을 확인한다. 구형 사진, 신규 50MiB 초과 영상, 일시 중단과 재시도, 구간 이동, 서명 갱신, 공유 시트, 다운로드, 지원하지 않는 코덱 안내를 점검한다. 게임의 첫 제출 비공개와 두 번째 제출 후 결과, 카드의 상대방 읽기와 작성자 편집도 확인한다.
5. 문제가 생기면 신규 업로드 설정만 `supabase`로 되돌려 재빌드한다. 이미 R2에 저장한 항목은 양쪽 저장소를 지원하는 앱과 서버 키가 있어야 열린다. 새 테이블이나 기록을 삭제하지 않는다. 앱 전체를 되돌려야 한다면 먼저 양쪽 형식을 이해하는 호환 빌드를 유지하고 백업 복원은 별도 환경에서 검증한다.
6. 기존 원본 이전과 삭제는 실행하지 않는다. [파일별 복사·무결성 검사·원복 절차](r2-server.md)에 따라 별도 승인 후 진행한다. 기존 Supabase 원본과 썸네일을 유지하는 동안 해당 사용량은 그대로다.

## 변경 위치와 로컬 검증 기록

| 영역 | 주요 변경 파일 |
| --- | --- |
| 저장소 메시지와 권한 검증 | [route.ts](../app/api/media/route.ts), [media.ts](../lib/server/media.ts), [r2.ts](../lib/server/r2.ts) |
| 업로드와 전송 복구 | [upload.ts](../lib/upload.ts), [uploadStorage.ts](../lib/uploadStorage.ts), [r2Client.ts](../lib/r2Client.ts), [r2Transfer.ts](../lib/r2Transfer.ts), [coverUpload.ts](../lib/coverUpload.ts), [Upload.tsx](../components/Upload.tsx) |
| 미디어 재생·내보내기·정리 | [Album.tsx](../components/Album.tsx), [MediaDetail.tsx](../components/MediaDetail.tsx), [MediaExport.tsx](../components/MediaExport.tsx), [useSignedUrl.ts](../components/useSignedUrl.ts), [mediaActions.ts](../lib/mediaActions.ts) |
| 커플 게임 | [Games.tsx](../components/Games.tsx), [quiz.ts](../lib/quiz.ts), [quizData.json](../lib/quizData.json), [room.tsx](../components/room.tsx) |
| 공유 카드 | [Together.tsx](../components/Together.tsx), [AboutCards.tsx](../components/AboutCards.tsx), [aboutCards.ts](../lib/aboutCards.ts) |
| 언어 설정과 화면 | [Language.tsx](../components/Language.tsx), [language.ts](../lib/language.ts), [messages.ts](../lib/messages.ts), [placeMessages.ts](../lib/placeMessages.ts), [Saitnal.tsx](../components/Saitnal.tsx), [Account.tsx](../components/Account.tsx), 홈·일정·장소·지도·앨범·우리 화면, [offline.html](../public/offline.html), [sw.js](../public/sw.js) |
| DB·검증·환경 | [마이그레이션 목록](setup.md), [테스트 진입점](../package.json), [권한·회귀 테스트](../tests/database.test.mjs), [환경변수 예시](../.env.example) |

2026년 12월 15일에 Node.js 24로 검증했다. 작업 폴더의 설치본은 Next.js 16.2.10이어서, 별도 폴더에 동일한 소스와 잠금 파일에 맞는 Next.js 16.5.1 설치본을 준비해 네 명령을 다시 실행했다. 프로젝트의 의존성 버전과 잠금 파일은 바꾸지 않았다.

| 검사 | 결과 |
| --- | --- |
| `npm test` | 133개 통과. 언어 설정, 게임, 카드, 미디어 클라이언트와 서버, 기존 기능 포함 |
| `npm run test:database` | 21개 통과. PGlite에서 13개 마이그레이션, 기존 기록 보존, 소유권과 커플 경계, 첫 답변 비공개, 삭제 보호 확인 |
| `npm run typecheck` | 두 환경 모두 통과 |
| `npm run build` | 두 환경 모두 통과. 격리된 검증용 빌드에서 R2 설정 켜기와 끄기를 별도 확인 |

추가 브라우저 검증은 임시 로컬 테스트 환경에서 합성 계정과 생성된 테스트 파일로 수행했다. 네 명령에 실기기 테스트가 포함되지는 않는다.

- 한국어에서 올린 영상과 생성한 썸네일을 모의 R2에서 검증하고 로컬 DB에 등록했다. 러시아어 계정에서 기존 Supabase 사진과 함께 열고 재생, 2초 구간 이동, 작성자 전용 삭제 제한을 확인했다. 별도 51MiB WebM 전송에서는 7개 조각 중 3번만 실패시킨 뒤 해당 조각만 재전송했다. 원본 바이트 일치, 만료 링크 갱신, 이어보기, 원본 다운로드를 확인했다. 사진은 모의 공유 시트에 실제 파일이 전달됐다.
- 두 계정의 실제 선택과 예측을 각각 A/B, B/A로 확정했다. 첫 제출은 상대의 API 결과에서 숨겨졌고 두 번째 제출 후 두 화면에 모두 예측 성공으로 표시됐다. 첨부한 60개 문항과 두 언어 문구·선택지 순서를 대조했다.
- 공유 카드의 원문과 작성자 번역, 검색·고정·수정·삭제, 동시 수정 충돌, 상대방 읽기 전용 상태를 확인했다. 러시아어로 저장한 일정의 제목과 한국어 DB 카테고리도 유지됐다.
- Chromium의 375·390·430px 터치 화면, 키보드로 축소된 표시 영역과 안전 영역, 독립 실행 모드, 재실행 후 계정별 언어, 네트워크를 끊은 상태의 서비스 워커 안내 화면과 재연결을 확인했다. 실제 아이폰에서 HEIC·MOV 코덱과 공유 시트, 앱 강제 종료, 실제 비공개 R2에서 CORS·서명·수명 주기·전송, 운영 환경은 검증하지 않았다.
