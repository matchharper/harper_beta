# 공고 페이지 one screen

`/jobs/<slug>`에서 가입하고 이 자리에 소개를 요청하는 패널이다. PC에서는 공고 오른쪽 카드(`layout="card"`), 휴대폰에서는 `?onescreen=1` 전체 화면(`layout="page"`)으로 같은 조각을 쓴다. 넣는 곳은 [src/pages/jobs/[slug].tsx](../../../pages/jobs/[slug].tsx)다.

## 화면의 어디가 어느 파일인가

```
Blockit · Mid-Market Account Executive         ← OfficialJobOneScreen.tsx (eyebrowLine)
┌───────────────────────────────────────────┐  ← PanelBox.tsx (바깥 상자, 제목·부제)
│ Talk to Harper                            │
│ Harper가 이 자리에 소개해 드려요.          │
│ ┌───────────────────────────────────────┐ │  ← ProgressBox.tsx
│ │ 소개까지 3개 중 2개 완료          67% │ │
│ │ ━━━━━━━━━━━━━━━━━━━━━━━━━━━━          │ │
│ │ ✓ 계정 (이메일)  ✓ 이름  ○ 이력서 …    │ │
│ └───────────────────────────────────────┘ │
│ 계정  [G] khj…@gmail.com             ✓   │  ← AccountField.tsx
│ 이름  [김호진                         ]   │  ← NameField.tsx
│ 이력서 또는 LinkedIn                      │  ← MaterialField.tsx
│   [이력서] [LinkedIn ✓]                   │
│   [https://linkedin.com/in/...        ]   │
│ 메모 · 동의 체크 (Harper 연결 공고만)      │  ← JoinForm.tsx (RoleExtras)
│ [ 가입하고 소개 보내기 ]                   │  ← JoinForm.tsx (SubmitArea)
└───────────────────────────────────────────┘
───────────────── 또는 ─────────────────        ← fields.tsx (OneScreenOrDivider)
┌───────────────────────────────────────────┐  ← PanelBox.tsx
│ 비슷한 공고 추천받기                       │  ← SimilarForm.tsx (상자 안 전부)
└───────────────────────────────────────────┘
```

| 고치고 싶은 것 | 파일 |
| --- | --- |
| 여러 조각에 같이 쓰는 외관: 상자 배경·테두리, 진행 박스 배경, 칸 사이 간격, 입력란 높이, 라벨·안내 글자 | [styles.ts](styles.ts) |
| 상자 제목 줄 "Talk to Harper"와 부제, 상자 안쪽 여백 | [PanelBox.tsx](PanelBox.tsx) |
| "소개까지 3개 중 N개 완료" 박스 | [ProgressBox.tsx](ProgressBox.tsx) |
| 계정: Google 버튼, 로그인한 계정 줄, 이메일 코드, 앱 안 브라우저 안내, 개인정보 안내 | [AccountField.tsx](AccountField.tsx) |
| 이름 | [NameField.tsx](NameField.tsx) |
| 이력서·LinkedIn 타일, 올린 파일 줄, LinkedIn 주소 입력란 | [MaterialField.tsx](MaterialField.tsx) |
| 상자 안 칸의 순서, 메모·동의, 제출 버튼과 그 위 간격, 이미 회원 안내 | [JoinForm.tsx](JoinForm.tsx) |
| "비슷한 공고 추천받기" 상자 안 | [SimilarForm.tsx](SimilarForm.tsx) |
| "회사 · 직무" 줄, 상자 배치, 휴대폰 전체 화면의 로고·뒤로가기 | [OfficialJobOneScreen.tsx](OfficialJobOneScreen.tsx) |
| 필드 라벨, 빨간 오류 줄, "또는" 구분선 | [fields.tsx](fields.tsx) |
| Google·LinkedIn 로고 | [marks.tsx](marks.tsx) |
| 화면 문구(한국어·영어) | [src/lib/officialJobs/oneScreenCopy.ts](../../../lib/officialJobs/oneScreenCopy.ts) |

## 동작은 어디에 있나

화면 파일에는 마크업만 둔다. 상태와 동작은 두 hook에 있다.

- [useOneScreen.ts](useOneScreen.ts): 어느 상자가 열렸는지, 입력값·오류, Google 다녀오기 전 임시 저장, 앱 안 브라우저에서 Safari·Chrome으로 옮기기, 제출, 로그.
- [useEmailCode.ts](useEmailCode.ts): 계정 칸의 이메일 코드 보내기·확인.

비슷한 공고 상자는 자기 상태가 작아서 [SimilarForm.tsx](SimilarForm.tsx) 안에 함께 둔다.

순수 함수(임시 저장 형식, LinkedIn 주소 검사, 브라우저 판별)와 서버 호출은 `src/lib/officialJobs/oneScreen*.ts`에 있다.
