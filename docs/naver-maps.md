# 사잇날 맛집 지도 설정

2026년 12월 14일 공식 문서 기준입니다. **키 없이도** 데이트 탭에서 장소를 저장하고, 저장한 장소를 검색하고, 공유 링크를 열고, 동선에 넣을 수 있습니다. 핀을 지정하지 못한 장소는 목록에서 **위치 미지정**으로 남겨 두었다가 나중에 수정하세요. 웹 검색으로 넘어가면 지점과 주소를 한 번 더 확인하세요.

| 원하는 동작 | 필요한 설정 |
| --- | --- |
| 우리 목록 검색, 직접 입력, 네이버지도 링크·앱 열기 | 네이버 키 불필요 |
| 사잇날 화면 안에서 실제 지도를 보고 핀 찍기 | Maps의 Dynamic Map 사용 등록 및 `NEXT_PUBLIC_NAVER_MAP_KEY_ID` |
| 사잇날 화면 안에서 네이버 지역 검색 결과 보기 | 선택 사항. NAVER API HUB의 검색용 `NAVER_SEARCH_CLIENT_ID`와 `NAVER_SEARCH_CLIENT_SECRET` |

이 문서는 설정 절차를 안내합니다. 실제 콘솔 신청, 키 발급, 결제, 운영 환경 변경은 수행하지 않았습니다. 실서비스 신청 전에는 대표 계정과 비용 발생 조건부터 확인하세요.

### 로컬에서 먼저 확인하기

[DB 준비 절차](places-db.md)에 따라 독립적인 개발 DB에 6번까지 마이그레이션을 적용하고 테스트용 커플로 로그인합니다. 저장한 장소와 후기는 개발 DB에 실제로 기록됩니다. 운영 DB에 모의 지도를 연결하지 마세요.

- 지도 키가 없을 때는 개발 PC의 `.env.local`에 `NEXT_PUBLIC_SAITNAL_MOCK_MAP=1`을 설정하고 `npm run dev`로 실행합니다. **개발용 모의 지도** 표기가 있는 화면은 실제 도로와 무관한 예시 그림입니다. 모의 지도 설정은 프로덕션 빌드에서 무시됩니다.
- **데이트 → 맛집 지도**에서 다음 흐름을 시험합니다.
  - 상단 검색창은 입력 즉시 저장한 장소에서 이름, 메뉴, 지역, 카테고리와 메모를 찾습니다. **네이버 검색**을 누르거나 키보드로 검색을 제출할 때만 외부 검색을 실행합니다. 결과를 고른 뒤 지도에서 저장할 위치를 직접 누르고 이름을 입력해 저장합니다. 검색 내역은 이 기기의 계정별 최근 검색어 5개로 제한하며 개별 삭제와 전체 삭제가 가능합니다.
  - 지도의 빈 곳을 0.5초간 누르거나 **장소 추가 → 지도에서 핀 찍기**를 선택합니다. 위치를 조정할 때는 지도를 움직여 가운데 핀에 맞춥니다. 공유 링크만 가진 경우 **장소 추가 → 네이버지도 공유 링크로 등록**에서 링크와 장소명만 입력해도 됩니다. **목록**에서 위치 미지정 장소에 핀을 나중에 추가할 수 있습니다.
  - 저장된 핀의 **더보기**에서 정보 수정과 핀 위치 변경을 따로 할 수 있습니다. **방문 완료**의 기본 날짜는 한국 시간 기준 오늘입니다. **데이트에 추가**에서 함께 갈 곳과 순서를 정하고 일정 편집기에서 시간과 메모를 조정합니다.
  - 등록자가 장소를 삭제한 뒤 8초 동안 실행 취소할 수 있습니다. 시간이 지나면 **내가 삭제한 장소**에서 후기와 함께 복구합니다. 지난 동선과 앨범은 그대로 유지됩니다.
  - **이 지역 보기**는 누른 시점의 화면 안에 있는 핀을 목록으로 보여줍니다. **필터 → 지역**은 직접 입력한 주소의 첫 단어를 이용합니다. **가까운 순**과 현재 위치 버튼에서만 위치 권한을 요청합니다. 기기 위치를 DB에 기록하지 않습니다.
- 실제 지도를 시험할 때는 모의 지도 변수를 비우고 아래의 Maps 키를 입력한 뒤 서버를 재시작합니다. 앱 안에서 장소를 검색하려면 별도의 HUB 키도 필요합니다.

## 1. 앱 안에 실제 지도 표시하기

1. [네이버 클라우드 플랫폼](https://www.ncloud.com/) 콘솔의 **VPC → Application Services → Maps**에서 대표 계정 여부와 남은 무료 이용량을 확인합니다. 대표 계정에만 무료 사용량이 제공됩니다.
2. **Application → Application 등록**에서 사잇날에 사용할 **Dynamic Map**을 선택합니다. 아이폰 홈 화면에 추가한 PWA도 웹 환경에 해당합니다. 앱으로 길찾기를 넘기는 데 Directions API는 필요하지 않습니다.
3. **Web 서비스 URL**에 아래 표에서 사용할 호스트만 추가합니다. 콘솔은 HTTP와 HTTPS를 동일하게 취급하며 입력란은 `http://` 기준입니다. 실제 운영 서비스는 HTTPS로 접속합니다. 포트, 경로, 쿼리, 해시는 제외합니다.

   | 브라우저 접속 예 | 콘솔 입력값 |
   | --- | --- |
   | `http://localhost:3000` | `http://localhost` |
   | `http://127.0.0.1:3000` | `http://127.0.0.1` |
   | `https://saitnal.vercel.app` | `http://saitnal.vercel.app` |

   공용 호스팅 상위 도메인 전체를 허용하지 마세요. 콘솔이 개별 호스트를 허용하지 않으면 사잇날이 관리하는 전용 도메인으로 제한할 수 있는지 확인하세요. 개발과 운영은 사용 호스트를 분리하는 편이 안전합니다.
4. **인증 정보 → Client ID**를 로컬의 Git 제외 파일 `.env.local`에 `NEXT_PUBLIC_NAVER_MAP_KEY_ID`로 넣고 개발 서버를 다시 시작합니다. 향후 운영 적용 시 Vercel의 Production 환경에 별도로 넣고 다시 빌드해야 합니다. 이 값은 JavaScript SDK 요청에서 보이므로 도메인과 호출량을 제한하세요. Maps의 **Client Secret**은 입력하지 않습니다.
5. **한도 및 알림 설정**에서 일별·월별 한도와 알림을 설정하고 한도 초과 사용은 꺼 두세요. 다른 Application도 동일한 대표 계정의 무료 사용량을 소비할 수 있습니다.

JavaScript API v3 스크립트는 `https://oapi.map.naver.com/openapi/v3/maps.js`의 `ncpKeyId` 인자를 사용합니다. 인증 실패 시 Maps에서 발급받은 ID인지, 등록한 호스트와 실제 접속 호스트가 일치하는지, 사용 한도를 초과했는지 확인합니다. 지도 출처와 로고는 그대로 표시합니다. 모의 지도는 로컬 조작 검증용이며 실제 지리나 키 인증을 검증할 수 없습니다.

[Maps Application 등록·사용량 관리](https://guide.ncloud-docs.com/docs/application-maps-app-vpc) · [지도 인증 문제 해결](https://guide.ncloud-docs.com/docs/application-maps-troubleshoot) · [JavaScript API v3 초기화](https://navermaps.github.io/maps.js.ncp/docs/tutorial-2-Getting-Started.html)

## 2. 네이버지도로 이동하기

- **네이버지도**는 네이버지도 앱의 `nmap://place`로 핀 좌표와 장소명을 넘깁니다. 앱에서 사용할 수 있는 좌표가 없으면 `nmap://search`로 검색합니다. **웹 지도로 보기**는 직접 등록한 HTTPS 공유 링크를 우선 사용합니다. 핀은 두 사람이 정한 위치이므로 매장의 공식 상세 페이지와 다를 수 있습니다.
- **길찾기**에서 대중교통·도보·자동차를 고르면 각각 `nmap://route/public`, `nmap://route/walk`, `nmap://route/car`로 연결합니다. 목적지 위도·경도·이름만 `dlat`, `dlng`, `dname`으로 보냅니다. 출발지는 네이버지도 앱이 자체 위치 권한에 따라 처리합니다. 앱 식별값 `appname`에는 현재 웹 원점만 인코딩합니다. URL 경로나 개인 메모는 포함하지 않습니다.
- 앱 스킴의 좌표 범위는 위도 31.43~44.35, 경도 122.37~132.00입니다. 좌표가 없거나 해당 범위를 벗어나면 웹에서 이름과 주소로 검색할 수 있습니다. 앱이 설치되지 않았거나 전환이 막히면 **웹 지도로 보기** 또는 **주소·장소명 복사**를 이용하세요. 필요하면 [아이폰 네이버지도 앱](https://apps.apple.com/kr/app/id311867728)을 설치합니다.
- 저장 가능한 공유 링크는 `map.naver.com`의 지도·검색·장소 경로, `m.place.naver.com`·`pcmap.place.naver.com`·`place.naver.com`의 장소 경로, `naver.me` 단축 링크로 제한합니다. 등록 과정에서 외부 링크를 따라가거나 페이지를 수집하지 않습니다. **단축 링크의 최종 목적지는 검증할 수 없으므로** 출처를 아는 링크만 직접 여세요.
- 장소 ID, 단축 주소, 지도 중심값만으로 매장 좌표를 추정하지 않습니다. 직접 붙여 넣은 장소 링크에 위도와 경도가 모두 명시되어도 지도에서 위치를 확인하세요. 공유 URL의 쿼리 형식은 향후 달라질 수 있습니다. 네이버 계정의 개인 저장 목록과 동기화하지 않습니다.

[네이버지도 앱 연동 공식 URL Scheme](https://guide.ncloud-docs.com/docs/ko/application-maps-url-scheme-vpc) · [지도 URL 복사 방법](https://help.naver.com/service/5637/contents/18760?osType=PC)

## 3. 선택 사항인 네이버 지역 검색

신규 서비스는 [NAVER API HUB](https://guide.ncloud-docs.com/docs/apihub-application)에서 별도 Application을 등록합니다. 기존 개발자센터 검색 API는 [이관 공지](https://developers.naver.com/notice/article/32530)에 따라 2026년 7월 31일부터 신규 신청이 중단되었고 기존 이용자 유예 기간은 2027년 6월 30일까지입니다.

1. **Application Services → NAVER API HUB → Application**에서 **NAVER 검색 → 지역**을 선택합니다. 검색을 신청하기 전에 해당 콘솔의 이용 조건과 요금을 확인하세요.
2. **인증 정보**의 Client ID와 Client Secret을 서버 환경의 `NAVER_SEARCH_CLIENT_ID`, `NAVER_SEARCH_CLIENT_SECRET`에 각각 지정합니다. 두 값 모두 `NEXT_PUBLIC_` 접두사를 붙이지 않습니다. 인증 값은 Git, 채팅, 디버그 출력에 남기지 않습니다.
3. 사잇날의 `POST /api/places/search`는 Supabase 사용자와 커플 멤버십을 확인한 뒤 [지역 검색 API](https://api.ncloud-docs.com/docs/naver-api-hub-search-local)에 요청합니다. 주소는 `https://naverapihub.apigw.ntruss.com/search/v1/local`이며 ID와 Secret은 각각 `X-NCP-APIGW-API-KEY-ID`, `X-NCP-APIGW-API-KEY` 헤더로 보냅니다. 검색을 실행하면 입력한 검색어가 네이버로 전달됩니다.
4. 네이버 검색 결과는 저장 목록과 구분하고 순서와 내용, 출처 표시 및 원본 링크를 유지합니다. [BI 가이드](https://guide.ncloud-docs.com/docs/apihub-brandguide)에 따른 기술 표기는 [NAVER API HUB 포털](https://www.ncloud.com/product/applicationService/NAVERAPIHUB)로 연결합니다.
5. [검색 API 이용약관 제2절](https://www.ncloud.com/support/notice/all/2243)은 검색 데이터와 그 파생값의 복사·저장·캐싱을 제한하고 서비스 연속성을 위한 예외를 한정합니다. 사잇날은 이 예외에 의존하지 않습니다. 응답은 `no-store`로 처리하며 결과와 좌표를 장소 DB에 복제하거나 기록 입력란에 자동으로 채우지 않습니다. 직접 작성한 정보와 공유 링크, 직접 선택한 핀만 저장합니다. 요청 본문, 인증 헤더, 외부 요청 URL, 위치와 메모는 로그 수집 대상에서 제외하세요.

## 4. 요금과 한도 확인

| 구분 | 확인한 조건 |
| --- | --- |
| [Web Dynamic Map](https://m.ncloud.com/charge/price/ko) | 대표 계정 1개에 한해 월 600만 건의 무료 사용량이 있습니다. 초과 사용과 비대표 계정의 이용은 건당 0.1원이며 VAT는 별도입니다. |
| [NAVER API HUB 검색](https://guide.ncloud-docs.com/docs/apihub-overview) | 한시적 무료 제공 중입니다. 검색 카테고리 합산 월 최대 775,000건, API 키당 초당 50건으로 안내합니다. |
| [지역 검색 세부 문서](https://api.ncloud-docs.com/docs/naver-api-hub-search-local) | 응답은 최대 5건, 시작 위치는 1로 제한됩니다. 문서에 일 25,000건이라는 표기도 있어 월 단위 관리로 안내하는 HUB 개요와 다릅니다. 실제 한도와 잔여량은 신청한 Application 콘솔에서 확인하세요. |

사잇날에서 유지할 콘솔 한도는 Dynamic Map 일 1,000건·월 10,000건, 지역 검색 일 100건·월 1,000건입니다. 이는 프로젝트에 지정한 한도이며 공급자의 무료 제공량과는 별개입니다. 검색 요청을 취소해도 이미 수신된 요청은 집계될 수 있습니다. 유료 전환이나 추가 비용이 발생하는 설정은 별도 승인 후 진행하세요. 한도 초과 또는 인증 실패 시 목록과 외부 지도 링크로 계속 이용할 수 있습니다.
