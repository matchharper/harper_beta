import type { NetworkRequestKind } from "./requests";

/**
 * Harper가 LinkedIn 글을 보고 먼저 메일을 보낸 회사의 요청 초안.
 * 메일 속 링크(`/network?d=<코드>`)로 들어오면 요청 창이 이 내용으로 채워져 열린다.
 * 회사는 보내기 전에 무엇이든 고칠 수 있다.
 */
export type NetworkRequestDraft = {
  /** 회사 이름. 화면의 안내 한 줄과 Slack 알림에 쓴다. */
  company: string;
  /** 초안의 바탕이 된 글. */
  postUrl: string;
  /** 안내 문구에 넣을 글의 짧은 이름. 예: "AI 영상 편집자 구인 글" */
  postLabel: string;
  kind: NetworkRequestKind;
  subject: string;
  body: string;
  /** Harper가 메일을 보낸 주소. 그 메일의 링크로 열렸을 때 '보내는 사람' 칸을 채운다(network/outreach/pageDraft.ts). */
  email?: string;
};

export const NETWORK_REQUEST_DRAFTS: Record<string, NetworkRequestDraft> = {
  "toss-payments-pg": {
    company: "토스페이먼츠",
    postUrl:
      "https://www.linkedin.com/posts/toss-payments_suatpsrze-tsaswmubkstwrgstao-suatpsrzetrusmusuyriwtfd-activity-7530887561993408512-pn9n",
    postLabel: "인터뷰 참여자 모집 글",
    kind: "research",
    subject: "PG 서비스를 써 본 사업 운영자와 30분 인터뷰",
    body: `사업을 운영하면서 PG를 도입하거나 여러 PG사를 비교해 본 분과 이야기하고 싶습니다.

- 결제 연동과 운영을 직접 겪어 본 분이면 좋겠습니다
- Google Meet 화상 인터뷰, 30분 정도, 일정은 맞춰 드립니다
- 사례비는 1인당 5만 원입니다

몇 분 정도 만날 수 있을지, 어떤 업종의 분들이 가능한지 먼저 알려 주세요.`,
  },
  "sister-ann-live-host": {
    company: "SISTER ANN",
    postUrl:
      "https://www.linkedin.com/posts/jaewoojaylee_%EC%94%A8%EC%8A%A4%ED%84%B0%EC%95%A4-%EB%AF%B8%EA%B5%AD-%ED%8B%B1%ED%86%A1%EC%83%B5-%EB%9D%BC%EC%9D%B4%EB%B8%8C-%ED%98%B8%EC%8A%A4%ED%8A%B8-%EC%A7%80%EC%9B%90%EC%84%9C-activity-7535971246375628800-EGDs",
    postLabel: "라이브 호스트 구인 글",
    kind: "parttime",
    subject: "미국 시청자 대상 틱톡샵 라이브 호스트 (주 2회)",
    body: `미국 시청자에게 K-뷰티 제품을 라이브로 소개할 영어 호스트를 찾고 있습니다.

- 강남 스튜디오, 주 2회 2시간씩 (오전 11시~오후 6시 사이)
- 처음 3주는 시간대를 바꿔 가며 시험하고, 그 뒤엔 시간을 고정합니다
- 시급 5만 원
- 원어민 수준 영어로 2시간을 쉬지 않고 진행할 수 있는 분

라이브 커머스나 방송 진행 경험이 있는 분이면 더 좋습니다.`,
  },
  "sejong-fnai-annotators": {
    company: "세종대 FNAI Lab",
    postUrl:
      "https://www.linkedin.com/posts/chaebinjeong_recipe-diet-compliance-annotator-application-activity-7533439816424738817-yYpl",
    postLabel: "어노테이터 모집 글",
    kind: "task",
    subject: "레시피가 식단 제한에 맞는지 판정할 어노테이터 4명",
    body: `식단 제한(비건, 글루텐 프리, 유제품 프리)이 있는 사람을 위한 레시피 추천 연구를 하고 있고, 사람이 판정한 데이터가 필요합니다.

- 영어 레시피 150개를 읽고 식단에 맞는지, 어떤 재료 때문인지 표시
- 30분 온라인 안내를 포함해 3.5~5시간, 원격
- 1인당 5만 원, 제출 후 일주일 안에 지급

영어 레시피를 읽을 수 있고 식재료를 잘 아는 분 4명이 필요합니다.`,
  },
  "clare-ra-qa": {
    company: "클레어파트너스",
    postUrl:
      "https://www.linkedin.com/posts/clarepartners_medicaldevices-ivd-regulatoryaffairs-activity-7533162124437635072-rixX",
    postLabel: "RA/QA 프리랜서 모집 글",
    kind: "project",
    subject: "의료기기 해외 인허가 프로젝트를 함께할 RA/QA 컨설턴트",
    body: `한국 MFDS 진입과 해외 인허가를 잇는 프로젝트가 늘어, 프로젝트 단위로 함께할 RA/QA 컨설턴트를 찾고 있습니다.

- EU MDR/IVDR 기술문서(CER, PMS, RMF)
- 미국 FDA 510(k), De Novo, Pre-Sub
- MDSAP, ISO 13485, PMDA, APAC·중동 등록

이 중 하나 이상을 실제로 맡아 본 분이면 됩니다. 원격도 괜찮습니다.`,
  },
  "high-agency-freelancers": {
    company: "하이에이전시",
    postUrl:
      "https://www.linkedin.com/posts/gina-ji-eun-park-910869184_ukqstwslsstwswksxq-untslhtzatxuqncriwtfd-activity-7527912866310582272-Z_Od",
    postLabel: "분야별 전문가 모집 글",
    kind: "project",
    subject: "홍보·마케팅 프로젝트를 함께할 분야별 프리랜서",
    body: `팀원들이 모두 프로젝트로 바빠, 앞으로 함께할 프리랜서를 미리 만나고 싶습니다.

- 언론홍보: 보도자료·기획기사 작성과 기자 커뮤니케이션
- 디지털 채널 운영: 콘텐츠 기획부터 제작·운영까지
- 기업 조사·분석: 산업·경쟁사·소비자 조사와 시사점 정리
- 인플루언서 마케팅: 발굴·섭외·운영

작은 일부터 같이 해 보고, 잘 맞으면 6개월 이상 함께하려 합니다. 비용은 프로젝트마다 미리 협의합니다.`,
  },
  "wellthy-korea-growth": {
    company: "웰씨코리아",
    postUrl:
      "https://www.linkedin.com/posts/wellthykorea_smcslhqpqrqe-qyyrxgswmregtfetyt-d2c-activity-7528092038609932289-tjAY",
    postLabel: "프로젝트 전문가 모집 글",
    kind: "project",
    subject: "작은 향기 브랜드의 첫 매출을 함께 만들 그로스·BD 전문가",
    body: `1인 향기 브랜드와 소규모 제작자의 시장 검증과 판매를 돕는 '센트 라운지'를 만들고 있습니다. 프로젝트 단위로 함께할 분을 찾습니다.

- D2C 브랜드 성장: 고객 확보, 전환율과 재구매 개선
- 시장 검증형 그로스 마케터: 고객 인터뷰, 가격·채널 실험, CAC 분석
- 브랜드 BD: 편집숍·팝업·유통사 판로 개척

작은 브랜드를 무명에서 첫 매출과 유통 확장까지 이끌어 본 분이면 좋겠습니다.`,
  },
  "insung-kdt-instructors": {
    company: "인성코퍼레이션",
    postUrl: "https://www.linkedin.com/feed/update/urn:li:activity:7527535501101367296",
    postLabel: "KDT 주강사 모집 글",
    kind: "parttime",
    subject: "대전·부산 KDT AI 과정 주강사 4명",
    body: `2027년 대전과 부산에서 여는 KT 주관 KDT 'AgriX Camp'의 주강사를 찾습니다. 지역마다 과정 2개, 모두 4명입니다.

- 데이터 과학자 과정: Python·SQL, 통계, 머신러닝, 시각화, 분석 프로젝트 지도
- 머신러닝 엔지니어 과정: ML·딥러닝, LLM·RAG, 모델 서비스 배포
- 한 회차 약 5개월, 1회차는 2027년 2~3월 개강, 평일 주간 현장 강의

입문자를 자체 교안으로 가르쳐 본 IT 강의 경력자가 필요합니다. 일부 과목만 맡으실 분도 괜찮습니다.`,
  },
  "chd-engineering-partners": {
    company: "씨에이치-디",
    postUrl:
      "https://www.linkedin.com/posts/ch-d-since20210927_sxiugqrhysuysua-smgslhrhysuysua-sxiugqqpqrqe-activity-7526875370458083329-wQI-",
    postLabel: "파트너 모집 글",
    kind: "project",
    subject: "헬스케어 기기 개발을 함께할 기구설계·HW·SW 파트너",
    body: `헬스케어·뷰티 디바이스를 기획부터 양산까지 만들고 있고, 프로젝트를 함께할 엔지니어링 파트너를 찾습니다.

- 기구설계: 금형·사출·양산 변수를 도면 단계에서 짚을 수 있는 분
- 하드웨어: 제품 스펙과 공간에 맞춰 회로를 설계하고 부품 수급·인증까지 아는 분
- 소프트웨어: 기기에 들어가는 소프트웨어

한 번 하고 끝나는 외주보다 여러 프로젝트를 함께 이어갈 분이면 좋겠습니다.`,
  },
  "lifelegacy-girogi": {
    company: "팀 너나우리",
    postUrl:
      "https://www.linkedin.com/posts/kyum-choi-069864303_tyosqoriwtfd-swmtnktxuslhtyosasrht-regtfetyt-activity-7526217054039736320-9_EA",
    postLabel: "팀원 모집 글",
    kind: "parttime",
    subject: "AI 자서전 '기로기'를 함께 만들 마케터와 GraphRAG 개발자",
    body: `말로 쓰는 AI 자서전 서비스 '기로기'의 B2C 확장을 준비하며 두 분을 찾습니다.

1. 마케팅·GTM·세일즈: 시장 조사, SNS 콘텐츠와 채널 실험, 기업·기관 제안
2. AI 온톨로지·GraphRAG 개발: 인물·사건·관계 데이터 구조와 검색 기능 (Neo4j·pgvector 경험 우대)

파트타임도 괜찮고 시간과 방식은 협의합니다. 보상은 기여도에 따라 정하고 지분 참여도 가능합니다.`,
  },
  "gongju-spanish-editor": {
    company: "공주(Gongju)",
    postUrl:
      "https://www.linkedin.com/posts/suyeon-yang-318065350_looking-for-a-youtube-video-editor-hi-i-activity-7530912205756583936-MH3U",
    postLabel: "영상 편집자 구인 글",
    kind: "project",
    subject: "스페인어 유튜브 영상 편집자 (주 1~2편)",
    body: `한국에서 스페인어로 뷰티·라이프스타일 영상을 만드는 크리에이터입니다. 유튜브 영상을 맡아 줄 편집자를 찾습니다.

- 10분 안팎 영상, 주 1~2편, 원격
- 스페인어 B2 이상 또는 원어민
- 포트폴리오와 희망 편집 단가를 보고 정하려 합니다

숏폼보다 유튜브 롱폼 편집 경험이 있는 분이면 좋겠습니다.`,
  },
  "dodo-island-sap": {
    company: "dodo Island AI",
    postUrl:
      "https://www.linkedin.com/posts/byungsoo-mike-kang-2185311a_sap-aws-ai-activity-7533300307662135296-w-RG",
    postLabel: "SAP 운영자를 찾는 글",
    kind: "advice",
    subject: "SAP를 직접 운영하는 분과 30분 통화",
    body: `이미 쓰고 있는 SAP 위에서 일하는 AI 에이전트를 만들고 있습니다. SAP를 실제로 운영하는 분들께 이야기를 듣고 싶습니다.

- 국내 기업에서 SAP 프로세스 변경이나 커스텀 ABAP 유지보수를 맡아 본 분
- 미국에서 SAP를 운영하는 분이나 그런 고객을 아는 분
- 30분 정도 화상 통화

어떤 산업, 어떤 직급의 분까지 만날 수 있는지 먼저 알려 주세요.`,
  },
  "founders-salon-speakers": {
    company: "파운더스살롱",
    postUrl:
      "https://www.linkedin.com/posts/sophia-bizdev_trzslhqoo-swmtnktxuslh-tzasqmqysswmsmkryb-activity-7526471344432148480-Fqzv",
    postLabel: "연말 살롱 연사 모집 글",
    kind: "speaker",
    subject: "12월 23일 창업가 100명 연말 살롱의 연사와 IR 피칭팀",
    body: `12월 23일(수) 저녁 강남에서 창업가 100명이 모이는 연말 살롱을 엽니다. 무대를 함께 채울 분을 찾습니다.

- 연사: 창업과 성장에서 겪은 진짜 경험을 나눠 줄 분
- IR 피칭팀 6팀: 5분 피칭과 현장 Q&A

형식적인 발표보다 솔직한 이야기를 할 수 있는 분이면 좋겠습니다.`,
  },
  "trillion-labs-openlab": {
    company: "트릴리온랩스",
    postUrl: "https://www.linkedin.com/posts/activity-7531605388547432448-MX35",
    postLabel: "OpenLAB 모집 글",
    kind: "project",
    subject: "한 달 동안 함께할 Forward Deployed Researcher",
    body: `한 달 동안 실제 팀이 풀고 있는 문제에 들어와 함께 해결책을 만드는 연구 협업 프로그램 'OpenLAB.'을 시작합니다. 첫 기수로 Forward Deployed Researcher를 찾습니다.

- 한 달 동안 팀과 같이 일하는 연구 협업
- AI 스타트업이 어떤 문제를 어떻게 푸는지 직접 해 보고 싶은 분

긴 채용 과정 대신 같이 일해 보며 서로 알아보려 합니다.`,
  },
};

export function networkRequestDraft(code: unknown) {
  if (typeof code !== "string" || !code) return null;
  return Object.hasOwn(NETWORK_REQUEST_DRAFTS, code)
    ? NETWORK_REQUEST_DRAFTS[code]
    : null;
}
