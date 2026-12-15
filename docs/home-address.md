# 우리 집 주소 검색과 위치 저장

공식 문서 확인일은 2026-12-15다. 아래 요금과 신청 조건은 공개된 상품 기준이다. 배포 전 사잇날 Application의 실제 활성화 항목, 등록 도메인, 대표 계정 여부와 잔여 한도를 별도로 확인한다.

## 주소와 장소 이름 구분

| 입력 | 조회 방법 | 확인할 사항 |
| --- | --- | --- |
| 도로명주소·지번주소 | Maps Geocoding | 결과의 `x`는 경도, `y`는 위도다. 지도에는 위도, 경도 순서로 전달한다. |
| 건물명만 있는 경우 | NAVER API HUB 지역 검색 | 업체·기관 검색이어서 주택이 누락될 수 있다. 동명 후보는 주소를 보고 직접 고른다. |
| 공유 링크 | [기존 링크 규칙](naver-maps.md)에 따라 앱에서 분석 | 명시적 목적지가 유효하고 다른 입력과 충돌하지 않으면 재검색을 생략한다. 지도 중심, 출발지, 경유지, 장소 ID만으로 집을 정하지 않는다. |

주소와 건물명이 함께 있으면 주소를 우선한다. 사용자가 조회를 요청할 때만 상세 동·호수, 출입 정보, 개인 메모를 제외한 검색어를 네이버에 보낸다. 구분하기 어려운 문구는 전송 전에 사용자가 정리하도록 한다. 입력할 때마다 검색하거나 같은 주소를 SDK와 REST 양쪽에 질의하지 않는다.

## 인증과 이용량

- [Maps JavaScript Geocoder](https://navermaps.github.io/maps.js.ncp/docs/module-geocoder.html)는 Maps의 클라이언트 ID와 등록된 웹 도메인을 사용한다. [Geocoding 신청](https://guide.ncloud-docs.com/docs/application-maps-troubleshoot)이 필요하다. 지도 타일이 보여도 Geocoding이 선택되지 않았으면 429가 발생할 수 있으므로 한도와 서비스 선택을 함께 확인한다.
- [Maps Geocoding REST](https://api.ncloud-docs.com/docs/application-maps-geocoding)는 API Key ID와 API Key를 헤더로 보낸다. 비밀키는 서버에서만 취급한다. JS와 REST는 같은 Geocoding 상품의 사용량으로 집계된다.
- [Maps 요금표](https://www.ncloud.com/charge/price/ko) 기준으로 대표 계정 한 곳에 Geocoding 월 300만 건, Mobile·Web Dynamic Map 합산 월 600만 건이 무료다. 초과분과 비대표 계정의 건당 요금은 각각 0.5원과 0.1원이다. 부가세는 별도다.
- [NAVER API HUB](https://guide.ncloud-docs.com/docs/apihub-overview)는 한시 무료다. 별도로 신청한 검색용 Client ID와 Client Secret을 서버에서 사용한다. 검색 카테고리 합산 월 775,000건, 키당 초당 50건으로 안내한다. [지역 검색 문서](https://api.ncloud-docs.com/docs/naver-api-hub-search-local)는 응답 최대 5건, 하루 25,000건을 명시한다. 일·월 기준이 다르므로 실제 콘솔과 앱의 더 낮은 제한을 지킨다.

## 화면 표시와 저장 경계

- [검색 API 약관 제2절](https://www.ncloud.com/support/notice/all/2243) 2.1~2.4에 따라 검색 결과는 출처와 원래 순서를 유지해 별도로 표시한다. 검색 데이터와 파생값의 복사·저장·캐싱은 제한된다. 서비스 연속성을 위한 임시 보관 예외를 집 등록에 사용하지 않는다.
- [Maps 이용약관](https://www.ncloud.com/policy/terms/maps)의 [2025-03-20 시행 원문 제7조 ⑨·⑪](https://xv-ncloud.pstatic.net/images/provision/%5B%EB%AF%BC%EA%B0%84%5DMaps%EC%84%9C%EB%B9%84%EC%8A%A4%EC%9D%B4%EC%9A%A9%EC%95%BD%EA%B4%80_v0.4_%28CLEAN%29_1742433558704.pdf)은 Maps API 응답을 받은 즉시 한 번만 사용하도록 하고, 결과 좌표를 별도 저장하거나 DB에 쌓아 재사용하는 행위를 금지한다.
- 두 API의 결과는 참고용으로만 표시하고 사용자가 지도에서 직접 지점을 지정하도록 한다. 결과 선택, 자동 중심 이동, 등록 버튼 누르기, 값의 반올림은 직접 지정으로 처리하지 않는다.
- 원문과 후보는 현재 화면의 메모리에서만 다룬다. 주소·좌표·응답을 최근 검색어, 앱 URL, 로그, 분석 도구, 서비스 워커 캐시 또는 테스트 캡처에 남기지 않는다. 검증에는 공개 시설과 가상 계정만 사용한다.
- 미리보기에서는 DB를 변경하지 않는다. 최종 확정 시에만 [기존 집 등록 절차](homes.md)의 `save_home`을 호출한다. 주소, 링크, 검색 응답은 저장하지 않는다. 수정 도중 취소하거나 충돌하면 기존 집을 유지한다.
