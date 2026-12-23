# Harper Design Tokens

팔레트와 페이지 색상은 `src/globals.css`, 공통 외관과 컴포넌트별 외관은 `src/styles/design-tokens.css`가 정본이다. 둘 다 `@theme static`으로 선언해 CSS 변수와 Tailwind에서 같은 값을 사용한다. 화면 코드에서는 용도를 나타내는 semantic token을 먼저 쓰고 palette token은 보조적으로만 쓴다.

## 핵심 원칙

1. 배경은 `bg-bg-*`, 텍스트는 `text-neutral-*`, 상태와 강조는 `positive/info/action/critical`, 브랜드 포인트는 `primary`를 먼저 쓴다. `info`는 노란색이고 `action`은 파란색이다.
2. `gray-*`, `paper`, `layer-*`, `fg-*`, `status-*`는 새 코드에서 쓰지 않는다. 경계선에는 `stroke`, `stroke-subtle`, `stroke-strong`, `stroke-focus` 또는 해당 컴포넌트의 border 토큰을 쓴다.
3. 버튼·입력·메뉴·카드는 공용 컴포넌트가 제공하는 외관을 사용한다. 기본 밝은 표면은 `surface`를 공유하며 각 컴포넌트의 배경·테두리·모서리·그림자·blur를 독립적으로 바꿀 수 있다.
4. 어두운 채움은 명확한 CTA나 상태 표현에만 쓴다. 일반 카드, input, dropdown, 탭의 resting state에는 쓰지 않는다.
5. 화면에서 기본 외관을 반복해서 덮어쓰지 않는다. 배치와 크기는 callsite가, 외관은 공용 컴포넌트와 토큰이 소유한다. 평면 패널·원형 아바타·브랜드 그림처럼 역할이 다른 요소는 그 역할에 맞는 변수나 기하를 유지한다.

## 외관을 함께 또는 따로 변경하기

`design-tokens.css`는 **기초 값 → 공통 표면 → 컴포넌트** 순서로 연결한다. `--color-surface`, `--color-surface-border`, `--surface-border-width`, `--radius-surface`, `--shadow-surface`, `--blur-surface`, `--background-image-surface-image`가 공통 출발점이다. 기존 `--color-bg-floating`도 `--color-surface`를 참조한다.

| 대상 | 독립 변수 접미사 | 기본 연결 |
| --- | --- | --- |
| 카드·패널 | `card` | 공통 surface |
| 새 기회·저장함·진행중의 기회 카드 | `opportunity` | 접힘 neutral-50 / 펼침 surface, 기존 옅은 border, 기본 shadow 없음 |
| 모달·바텀시트 | `modal`, `sheet`, `overlay` | surface, 별도 큰 모서리·elevation·배경막 |
| 드롭다운·Select 목록 | `menu` | surface, 메뉴 전용 elevation |
| 팝오버 | `popover` | menu |
| 입력·Select trigger | `control` | surface, control 모서리·border |
| 버튼 | `button` | control, 버튼 전용 상태·weight |
| 대화 입력창 | `composer`, `composer-collapsed` | 별도 반투명 표면·모서리·blur |
| 메시지·탭·배지·툴팁·토스트 | `message`, `tab`, `badge`, `tooltip`, `toast` | 해당 역할의 변수 |

카드의 예는 `--color-card`, `--color-card-foreground`, `--color-card-border`, `--card-border-width`, `--background-image-card-image`, `--radius-card`, `--shadow-card`, `--blur-card`다. modal/menu/popover/control/button/composer에도 같은 속성 이름을 제공한다. `--font-weight-body`, `--font-weight-heading`, `--font-weight-label`, `--font-weight-control`은 Typography와 컨트롤의 공통 굵기다. 글자 크기·행간·배치 수치는 기존 typography/layout 계약을 따른다.

```css
:root {
  --color-surface: rgb(255 255 255 / 70%);
  --radius-surface: 20px;
  --blur-surface: 18px;
  --shadow-surface: 0 12px 32px rgb(0 0 0 / 12%);
  /* 메뉴만 불투명하고 작게 만들 수도 있다. */
  --color-menu: #fff;
  --radius-menu: 8px;
  --blur-menu: 0px;
}
```

전역 테마는 `:root`에서 바꿔야 body에 포털로 뜨는 모달·메뉴에도 적용된다. 한 요소만 바꿀 때는 해당 요소의 **최종 컴포넌트 변수**를 override한다. CSS alias는 선언 위치에서 해석되므로 하위 요소에서 공통 `--color-surface`만 바꿔도 모든 alias가 다시 계산된다고 가정하지 않는다.

공용 컴포넌트를 우선 사용한다. 직접 표면을 작성할 때는 `bg-card bg-card-image rounded-card border-(length:--card-border-width) border-card-border text-card-foreground shadow-(--shadow-card) backdrop-blur-card`처럼 속성을 조합한다. **그림자는 `shadow-(--shadow-card)`처럼 원래 변수를 직접 참조한다.** Tailwind의 `shadow-card`는 컴파일 과정에서 alias를 풀 수 있어 런타임의 값 변경을 놓친다. `cn`은 배경색과 배경 이미지를 구분하므로 둘을 함께 유지하고, 호출자가 전달한 같은 속성의 override만 교체한다. 투명 표면은 필요하면 `bg-transparent bg-none shadow-none backdrop-blur-none`을 함께 지정한다.

`OpportunityCard`는 일반 카드의 elevation을 상속하지 않는다. 새 기회·저장함·진행중의 기본 표면은 접힘 `neutral-50`, 펼침 `surface`, 12px 모서리와 기존 옅은 테두리이며 그림자는 없다. 외관을 바꿀 때는 `--color-opportunity`, `--color-opportunity-expanded`, `--shadow-opportunity` 등 해당 역할의 변수를 사용한다. `TabBoxes variant="neutral"`은 400 굵기를 쓰며(`/career`에서는 기본 굵기인 500), 비선택 배경은 `bg-neutral-1000-a05`다.

개발 모드의 `/dev/design-tokens`에서 기본·평면·글래스 값과 개별 변수를 조정할 수 있다. 실제 공용 컴포넌트를 사용하며 선택은 저장하지 않는다. 검사 범위와 실행 방법은 `src/app/dev/design-tokens/README.md`를 참고한다. 여기에 있는 프리셋은 QA용이며 기본 제품 테마나 첨부 디자인의 레이아웃 적용을 의미하지 않는다.

## Color Palette

Palette token은 색상 자체를 정의한다. 직접 써도 되지만, 레이아웃과 컴포넌트 표면에는 아래 semantic token을 우선한다.

| Token | Use |
| --- | --- |
| `neutral-00` | 거의 흰 표면, 밝은 텍스트 |
| `neutral-100` | 앱/페이지의 가장 낮은 바닥 |
| `neutral-200` | 약한 박스, hover, selected background |
| `neutral-300` | 기본 구분선 |
| `neutral-400` | 조금 더 보이는 control border |
| `neutral-500` | placeholder, disabled text |
| `neutral-600` | 아주 낮은 강조의 보조 텍스트 |
| `neutral-700` | caption, secondary text |
| `neutral-800` | 선택된 border, 강한 보조 텍스트 |
| `neutral-900` | dark hover, 강한 텍스트 |
| `neutral-1000` | 가장 강한 텍스트 |
| `neutral-1000-a05` | 아주 약한 stroke/fill |
| `neutral-1000-a10` | 기본 control stroke/focus ring |
| `accent-100/200/300/500` | 브랜드 warm accent. `accent-500`은 `primary` |
| `blue-100/500/700` | 링크 등에 쓰는 파란색 원색 |
| `green-100/500/700` | 긍정/완료성 UI의 원색 |
| `positive-100/500` | 긍정 상태의 초록색 source palette |
| `info-100/500` | 안내·주의 상태의 노란색 source palette |
| `action-100/500` | 행동·진행 강조의 파란색 source palette |
| `critical-100/500` | 위험·오류 상태의 빨간색 source palette |
| `black`, `white` | 고대비 특수 상황 |
| `beige*` | legacy. 기존 화면 호환용이며 새 코드에서는 우선 사용하지 않는다 |

## Semantic Tokens

### Background

| Token | When to use |
| --- | --- |
| `bg-bg-basement` | 페이지 전체, 앱 shell, 큰 화면 바닥 |
| `bg-bg-default` | 일반 section, 화면 안의 기본 레이어 |
| `bg-bg-floating` | 카드, input, textarea, dropdown trigger/menu, modal, button resting surface |
| `bg-bg-weak` | 카드 안 작은 회색 박스, hover/pressed/selected, metadata chip, icon well |

`bg-bg-floating`은 가장 자주 쓰는 밝은 표면이다. 사용자가 클릭하거나 입력하는 요소는 기본적으로 이 색에서 시작하고, hover/active에서만 `bg-bg-weak`로 내려간다.

기본 팔레트는 Dev Controls의 `2. 누런끼 조금 제거`를 전역 토큰에 반영한 색상이다.
흰색 `bg-default`·`bg-floating` (`#ffffff`), 아주 옅은
`bg-basement` (`neutral-100` 40% + 흰색 60%, 기본값은 약 `#fdfdfc`),
약한 fill인 `bg-weak` (`#f5f4f3`)로 표면을 구분한다.
본문은 `#1b1b1a`로 대비를 유지하고, 연한 강조·상태 배경의 채도만 낮춘다.
`primary`의 원색은 유지한다.

`/career`의 디자인은 B. Muse 하나다(2026-12-22 사용자: "디폴트 디자인은 무조건 B. Muse야. A는 이제 없애."). 기준은 아래
"Career 디자인 · Muse 기반" 절이다. 이 문단은 그 바탕이자 회사 화면(`/org`)이 그대로 쓰는 Floating Sky를 적는다.
Floating Sky는 `career-floating-sky.css`의 `data-career-theme="sky"`·`data-harper-theme="sky"` 범위에서
화면 전체의 옅은 하늘 gradient와 떠 있는 글라스 표면을 쓴다. 회사 화면의 상단 탭은 40px 높이의
pill이며 선택된 탭은 어두운 배경·흰 글자를 쓴다.
`TabBoxes variant="neutral" animateSelection`으로 선택 배경이 280ms 동안 탭 사이를
이동하며, 동작 줄이기 설정에서는 즉시 전환한다. 정확한 배경·shadow·radius 수치는
`docs/career-floating-sky-design-system.md`가 정본이다. 회사 화면의 토큰은 유지한다.

> Organization workspace 예외: `/org/*`의 shell과 일반 정보 section은
> `bg-bg-default` 하나를 공유하고 카드 표면을 만들지 않는다.
> `bg-bg-floating`은 dialog, dropdown, popover처럼 실제로 떠 있는 UI에만 쓴다.
> 구체적인 규칙은 `docs/org-workspace-v2.md`의 “화면 디자인 원칙”을 따른다.

### Text

| Token | When to use |
| --- | --- |
| `text-neutral-primary` | 제목, 본문, 주요 값 |
| `text-neutral-muted` | 보조 설명, caption, metadata |
| `text-neutral-soft` | 낮은 강조, hint, 덜 중요한 timestamp |
| `text-faded` | `text-neutral-soft`와 같은 색의 옅은 label 텍스트 |
| `text-neutral-placeholder` | input placeholder |
| `text-neutral-disabled` | 비활성 UI |
| `text-link` | 외부 링크, 문서 링크, 이동 링크 |

`neutral-muted`과 `neutral-soft`는 정보 위계가 다르다. 읽어야 하는 보조 정보는 `caption`, 없어도 흐름이 유지되는 정보는 `third`를 쓴다.

### Accent And Status

| Token | When to use |
| --- | --- |
| `primary` | 제품의 하나뿐인 포인트 컬러. CTA, selected accent, 브랜드 강조 |
| `primary-faded` | `primary`의 연한 배경. callout, subtle selected surface |
| `positive` | 성공, 완료, active, 좋은 fit |
| `positive-faded` | 긍정 상태의 연한 배경 |
| `info` | 노란색. 안내, 주의, 대기, 추가 확인이 필요한 상태 |
| `info-faded` | 노란색 정보·주의 callout의 연한 배경 |
| `action` | 파란색. 다음 행동, 진행 중 상태, 일정처럼 눈에 띄어야 하는 실행 정보 |
| `action-faded` | 파란색 action 강조의 연한 배경 |
| `critical` | 삭제, 오류, 위험, 되돌릴 수 없는 액션 |
| `critical-faded` | critical 상태의 연한 배경 |

`positive-strong` (`#009b35`), `info-strong` (`#d98b00`),
`action-strong` (`#0066e6`)은 채도를 살린 어두운 색상값을 직접 지정한다.
흑백 미리보기에서는 이 세 토큰도 회색으로 전환한다.
`critical-strong`은 기본 상태색에 검정 15%를 섞는다. hover나 강한 강조가 필요할 때
`bg-positive-strong`, `text-action-strong`, `border-info-strong`처럼 사용한다.
CSS에서는 `var(--color-positive-strong)`처럼 참조한다.

`info`를 파란색 정보 강조로 사용하지 않는다. 파란색이 필요하면 의미에 따라 `action`, `action-faded`, 또는 링크 전용 `text-link`를 쓴다. 상태 토큰은 실제 상태를 말할 때만 쓰고, 단순히 예쁜 강조가 필요하면 `primary` 또는 `primary-faded`를 쓴다.

## Dev color previews

`DevColorPaletteControls` (`src/components/common/DevColorPaletteControls.tsx`)는
Career·Org의 기존 dev controls에서 공통으로 사용하는 브라우저 전용 색상 비교 도구다.
현재 / 누런끼 조금 / 누런끼 거의 없음 / White·Black·Gray의 네 옵션을 제공한다.
`현재`와 `누런끼 조금`은 `src/globals.css`의 기본 토큰을 그대로 사용한다.
`src/styles/dev-color-palettes.css`에는 나머지 미리보기 값을 모으고, 앱의
`DevColorPalettePreview`가 해당 화면과 기존 dev 권한에 한해 루트 속성을 적용한다.
선택은 localStorage에만 저장하며 다른 화면이나 일반 사용자의 기본 팔레트를 바꾸지 않는다.
`현재`는 모든 미리보기 override를 해제한다. 모든 옵션에서 `--color-primary`,
`--primary`, 원본 `--color-accent-500`은 유지한다. 연한 강조 배경은 조정하며,
흑백 옵션은 상태색도 회색으로 바꾼다. 사진·로고와 컴포넌트에 직접 지정한 색은 대상이 아니다.
모든 미리보기는 기본 팔레트와 같은 밝은 표면 위계를 공유하며, 오른쪽 정보 패널은
흰색으로 유지하고 대화 영역과 약한 fill의 온도만 단계적으로 줄인다.

## Org 가입 및 검토 화면

가입 화면과 가입 검토 화면은 `src/components/org/OrgEntryAppBar.tsx`를 공유한다.
Harper 로고, 로그인된 사용자의 로그아웃, Company 링크를 같은 높이와 간격으로 표시한다.
`OrgReviewPage`는 최대 440px 너비의 안내 카드와 20px 제목, 13px 본문을 사용한다.
문의 버튼은 `openCustomCrispWidget`으로 앱에 이미 마운트된 문의창을 연다.

## Dev billing previews

Career Dev Controls의 `UI 미리보기`는 shared `TalentCareerModal` 안의
`CareerUiPreviewModal`로 모은다. 실제 채팅의 기회 목록·조건 편집, LLM이 쓰는 카드(직접 쓴 카드, Role·회사 카드, 회사 자료 탭), 폼·통화 제안·문서,
추천 검색 상태, 브라우저·지원 과정, Gmail·회사 팔로우·상태 선택, Glass를 예시 데이터로
확인한다. 채팅 예시는 별도 QueryClient와 preview runtime을 써서 사용자 데이터와 분리한다.
Text LLM은 shared `Popover` 안에서 모델과 reasoning effort를 따로 선택한다.

`CareerGlassDevControls`는 입력한 글 위에 glass 레이어를
겹쳐 보는 접이식 실험 영역이다. 둥글기·흰 배경·테두리·양방향 그림자·배경 흐림을
로컬 상태로 조절하고 현재 값의 Tailwind 클래스를 복사한다. 기본값은 radius 200px,
흰 배경 50%, 흰 border 1px/80%, ±1px offset·1px blur·검정 25% shadow이며
backdrop blur는 0이다. 전역 스타일과 저장된 사용자 데이터는 변경하지 않는다.

같은 UI 미리보기 모달의 Gmail 연결 미리보기는 채팅의
`GmailIntegrationActionContent`를 그대로 렌더링한다. `[[integration:gmail]]`
마커가 표시하는 연결 전·후 상태를 `inert` 영역에서 실제 연결 요청 없이 보여준다.
Gmail은 문서 카드의 `PreviewUI`를 정적인 카드로 재사용하며, 짧은 연결 장점을
`wrapDescription`으로 두 줄 표시한다. 카드 오른쪽 `trailing`에 `MuteButton variant="dark"`의
“연결” 버튼을 두고, 연결 완료 시 같은 위치의 체크 배지로 교체한다.
`PreviewUI`의 `onClick`이 있을 때만 기존 `CardButton`으로 렌더링하고, `trailing`에는
상태 아이콘을 넣을 수 있다. Gmail 쓰기 권한까지 확인된 연결 상태에는 action 색으로 채운
`BadgeCheck`의 체크만 흰색으로 표시한다.
종료되었거나 아직 조회되지 않은 브라우저 참조는 `PreviewUI`를 사용한다. 실행 중인 브라우저는
`BrowserSessionDock`의 실제 팝업 화면을 바로 표시한다.

회사 제품 UI는 데스크톱을 먼저 설계한다. 실제 작업 공간의 목록·카드·상세 pane에서
정보 밀도, 나란한 비교와 hover/focus 동작을 먼저 확인하고 좁은 화면에 맞춰 줄인다.
모바일 카드 배치를 넓게 늘린 화면을 데스크톱의 기본으로 삼지 않는다.

Free 후보자도 원래 카드·목록·상세의 회사 공개 가능 정보를 그대로 보여준다. 프로필 열람 버튼·별도 차감·합성 신원·블러를 사용하지 않는다.

Harper Workspace의 `OrgBillingDevControls`는 브라우저 전용 결제 미리보기다.
Free·슬롯 수 외에 예시 카드, 구독 상태, Intro 잔액, 내역, 결제 결과를 선택한다.
Slots·Billing의 `OrgBillingPreviewNotice`에서도 같은 control을 펼칠 수 있다.
`OrgBillingPortalPreview`는 shared `TalentCareerModal` 안에서 예시 카드 교체·삭제와
결제 성공·실패·추가 인증 흐름을 보여준다. 실제 Stripe UI와 구분해 표시하며
서버 결제 요청으로 연결하지 않는다. 예시 청구·사용 내역도 실제 query cache와 분리한다.
Slots의 배정 선택은 작은 Role 행의 `MuteButton size="sm"`과 `DropdownMenu`에 둔다. 슬롯 카드에서는 Role 선택을 표시하지 않고 Intro 막대로 끝낸다.
배정된 Role 행은 `bg-primary-faded` 배경과 왼쪽 포인트 선, 슬롯 버튼의 체크로 구분한다.
기존 배정이 바뀔 때만 shared `TalentCareerModal`로 이전·이후 배정을 확인한다. 미리보기 배정은 유료 슬롯에 한해 작성 중·중단된
Role도 지원하며, 실제 Role 상태와 슬롯 배정을 변경하지 않는다.

## Shared Input And Textarea

`/career`와 `/org`의 일반 form은 실제로 널리 사용 중인 아래 shared component를
그대로 사용한다.

- `Input`: `src/components/ui/input.tsx`의 `Input`
- `Textarea`: `src/components/ui/textarea.tsx`의 `Textarea`

두 component에는 `bg-bg-floating`, neutral border, placeholder, focus, disabled
스타일이 이미 들어 있다. 새 wrapper나 domain별 input component를 만들지 말고
기본 style을 유지한다. 호출부에서는 `className`으로 너비, grid 위치,
textarea의 `min-height` 같은 layout만 보완한다. `unstyled`는 chat composer처럼
부모가 border와 background를 모두 소유하는 composite field에서만 사용한다.

주요 입력 영역은 `<Textarea isMain />`을 사용한다. 기본 Typography와 상태 스타일은
유지하고 `rounded-xl`, `px-4 py-3`, `shadow-md`를 적용한다. 기본값은 `false`이며,
`unstyled`가 `true`이면 `isMain`의 표면 스타일도 적용하지 않는다.

label, helper, error는 control 바깥에서 조합하고 `htmlFor`,
`aria-describedby`, `aria-invalid`로 연결한다. 같은 파일에 있는 `TextField`는
새로 사용하지 않으며, 기존 사용처를 수정할 때 `Input`과 외부 label/message로
교체한다.

### `/career`

profile, onboarding, settings의 기존 패턴처럼 기본 `Input`과 `Textarea`를
사용한다. 긴 profile 입력은 `Textarea`에 `rows` 또는 `min-h-*`만 추가하고,
chat composer처럼 부모가 하나의 field surface를 만드는 경우에만 `unstyled`를
사용한다.

### `/org`

role, pipeline, workspace 편집과 후보자 dialog의 기존 패턴처럼 기본 `Input`과
`Textarea`를 사용한다. `/org` 전용 variant나 `TextField`를 추가하지 않으며,
label과 오류 문구는 기존 row/dialog의 정보 구조 안에서 control 밖에 둔다.

## Chat composer surface

Career 입력창은 최대 560px의 떠 있는 글라스 표면이다. 주변 overlay에는 흰색
fade를 깔지 않는다. 모바일 홈과 채팅이 같은 입력창 인스턴스를 공유하고,
focus·타이핑은 홈에 머물며 제출할 때 채팅 탭을 연다. 모바일의 접힌 한 줄 입력창은
완전히 둥근 pill이고, 펼친 입력창과 데스크톱 입력창의 radius는 16px다.
모바일 `+` 메뉴 버튼은 배경 채움과 backdrop blur 없이 표시한다.

`ChatComposerSurface` owns the shared `rounded-composer` panel shape; glass surface
classes contain only color, border, shadow, and blur. `ChatComposerFrame` uses
`rounded-composer-collapsed` only below `md` while collapsed and without a context area.
Focused inputs, inputs with unsent text or context/attachments, desktop inputs, and Apply with
Harper preparation panels keep `rounded-composer`. The separate one-line mobile chat
launcher (`ChatComposerCollapsedFrame`) always uses `rounded-composer-collapsed`.
Callers must not duplicate these radius conditions.
Only pass a context area when it has visible content. An active Apply with Harper
session alone must not reserve top padding or change the ordinary mobile input's
pill shape; use `shouldShowPreparationReopen` for the actual question-reopen action.

The mobile Career workspace uses the top tab bar. Conversation content scrolls
inside its column and the composer honors the bottom safe area. Drafts stay in
the mounted chat component while Home, Chat and Opportunities change visibility.

Career 브라우저 팝업은 Dev controls의 `BrowserPreviewFrame`과 동일한
`BrowserPreviewSurface` (`src/components/career/BrowserPreviewFrame.tsx`)를 재사용한다.
아이콘·제목·상태, `rounded-3xl bg-bg-weak p-3` 표면, 16:9 화면과 확대/축소,
검은색 pill action을 공유하고 실제 세션의 상태·제어권·종료 액션만 전달한다.
별도의 세션 카드 디자인을 만들지 않는다.

Career의 `BrowserSessionDock`은 실행 중인 세션을 접힌 상태로 표시하고, 사용자가 선택한
한 세션만 펼친다. 새 세션의 도착이나 viewport 변경으로 다른 화면을 자동으로 펼치지 않는다. 데스크톱에서는 대화의
`BrowserSessionAnchor` 위치에 실제 팝업을 표시하고, 그 자리가 화면 밖으로 나가면 composer
오른쪽 위의 320px 팝업으로 이동한다. 모바일은 대화에 화면 높이를 예약하지 않고 처음부터
상단 중앙에 접힌 상태로 표시한다. 펼쳐도 같은 너비를 유지한다.
포털은 채팅 layout에 고정되어 있고 스크롤·내용 높이·viewport 변화에 따라 위치만 갱신한다.
inline↔dock 전환에만 240ms 이동 애니메이션을 사용하며 reduced-motion을 존중한다.
접기·펼치기·X·Escape는 화면만 접고, 같은 iframe과 원격 실행을 유지한다. 실제 종료 상태가
확인될 때만 팝업을 제거한다. DOM을 다른 포털로 옮기거나 뷰어를 재연결하지 않는다.
채팅 컨테이너가 fixed 좌표와 stacking context를 소유하며, 팝업은 z-10/11, composer는 z-20이다.
shared nonmodal `DialogPanelContent`가 Escape·focus를 처리하며 바깥 클릭이나 스크롤로 닫지 않는다.
같은 세션은 대화에서 가장 최근 참조 위치에만 실제 화면을 표시하고 이전 본문 참조는
브라우저 열기 버튼으로 남긴다. 이후 참조가 있는 생성 기록은 표시와 여백을 없앤다.
이전 이력을 추가로 불러와도 최신 위치를 유지하며, 위치 변경 시 iframe을 재생성하지 않는다.
빈 위치에는 고정 최소 높이를 두지 않고 실제 화면 높이만 예약한다.
Harper의 `[[browser:session_id]]`도 같은 anchor를 사용한다. 표시와 제어권 전환은 별개이며
human 상태의 펼친 화면에서만 직접 입력한다. 뷰어 URL은 메모리에만 둔다.
Dev controls의 `지원 중 미리보기`는 같은 팝업에 빈 화면을 표시하며 실제 세션이나 지원 요청을 만들지 않는다.
메일의 `/career?browserSession=<operation ID>` 링크는 로그인·소유권 확인 후 같은 화면으로 연결한다.

`CareerInlineForms`는 assistant 본문의 `[[form:id]]` 위치에 최신 revision을 표시한다.
`CareerFormReferenceProvider` 안에서는 같은 폼이 대화의 가장 최근 참조 위치에만 펼쳐진다.
이전 참조는 최신 폼을 열고 이동하는 버튼이다. 그룹과 단일 참조가 겹쳐도 입력창은 하나이며,
이전 그룹에서 옮겨진 폼을 다시 일괄 제출하지 않는다. 페이지네이션으로 과거 대화를 불러와도
최근 위치와 작성 중 draft를 유지한다.
`[[forms:[id,id]]]`는 버튼으로 시작하고 누르면 가로 carousel로 열린다. 각 카드의 선택과 편집은
로컬 draft이며 `답변 보내기` 한 번으로 전체 응답을 원자적으로 저장한다. 일반 채팅 입력은 유지한다.
작성 중 revision이 바뀌면 기존 답을 보존하고 최신 질문을 명시적으로 확인하게 한다.
종료·응답 완료 상태는 읽기 전용으로 표시하며 다른 미해결 폼으로 자동 이동하지 않는다.
지원 확인 폼(역할 + `apply_postings`)은 승인이 곧 제출이라, 버튼 이름과 상관없이 버튼 위에 `text-xs text-neutral-muted` 한 줄로 "승인하면 Harper가 이 내용 그대로 지원서를 제출해요."를 둔다.

On mobile, `ChatComposerFrame` and its token overlay use 16px input text in both
collapsed and focused states to prevent Safari focus zoom. Only the placeholder
uses the smaller 14px size; callers must not shrink the textarea itself.
`ChatMessageBubbleFrame` accepts `animateEntrance` for a newly sent optimistic
user message: a short upward fade and subtle scale, disabled for reduced motion.
Do not enable it for restored history or the persisted replacement message.

Career에서 기존 실행 중인 턴 때문에 아직 LLM 입력에 반영되지 못한 사용자 메시지만 `career-user-message`에서
50% 불투명도와 8px 아래 위치로 표시하며, 추가 입력은 아래에 순서대로 쌓인다.
기존 inbox의 입력 반영 기록을 확인하면 같은 행에서 240ms 동안 원래 색·위치로 돌아온다.
첫 입력·실행 시작 준비·HTTP 저장 대기만으로는 흐리게 표시하지 않는다.
HTTP 저장 완료만으로 기존 턴의 대기를 해제하지 않으며 reduced-motion에서는 전환을 생략한다.

Career 메시지의 시간·복사·삭제는 `CareerMessageActions`의 같은 세로 메뉴를 사용한다.
메일 메시지는 본문 옆 아이콘 없이, 시간 오른쪽에 Gmail 아이콘을 표시한다.
기본 버전은 데스크톱 hover 하단 메뉴를 사용하고, 친근한 버전은
메시지 우클릭 위치 아래에 shared `Popover`와 virtual anchor로 메뉴를 연다.
메뉴가 열린 Harper 메시지의 모든 버블에 `neutral-400` 배경을 적용해 기존의 연한 회색
버블과 복사·삭제 범위를 구분한다. 테두리는 표시하지 않으며, 메뉴가 닫히면 강조도 해제한다.
버블을 이동하거나 확대하지 않으며, 바깥 클릭·Escape로 닫는다. 화면 가장자리에서는
메뉴가 잘리지 않게 위치를 보정하고, 스크롤·창 크기 변경 시 닫는다.
모바일 Career의 일반 Harper 메시지는 투명 배경을 유지한다. 길게 눌러 중앙으로 올릴 때 투명한 버블에
`--color-message-lifted` 배경을 적용한다. Career Sky에서는 white 90%와 버블 뒤의 글라스 blur로 뒤 글자와 겹치지 않게 하고,
닫으면 기존 배경으로 복원한다. 이미 배경이 있는 버블은 기존 표면을 유지한다.
모바일은 하단 시간·버튼을 숨기고 450ms 길게 누르면 원래 메시지 버블을 중앙으로 이동해
약 2.5% 확대한다. `useChatMessageFocus`와 `liftMessageBubble`은 native manual Popover의
최상위 레이어를 사용한다. DOM 복제나 이동 없이 원본 article을 유지하고, 원래 자리에는
같은 크기의 placeholder를 둔다. 닫으면 원위치로 돌아오며 unmount 시에도 즉시 복원한다.
바깥 클릭·Escape·focus·배경 스크롤 잠금은 shared `TalentCareerModal`이 맡는다.
전체 배경은 검정 6%만 적용하고 blur를 쓰지 않는다. 아래 메뉴는 `ChatComposerSurface`를
재사용한다. 투명한 모달 배치 영역은 터치를 받지 않고 메뉴 표면만 터치를 받으므로,
메뉴 양옆이나 버블과 메뉴 사이를 눌러도 바깥 클릭으로 닫힌다.
긴 버블은 화면 높이에 맞춰 내부 스크롤을 제공하고, 스크롤 제스처는 길게
누르기를 취소한다. 링크·버튼 터치, visual viewport 변경, reduced motion을 보존한다.
확대된 모바일 메시지에서는 native 텍스트 선택과 기본 복사 메뉴를 허용한다.
길게 누르기·단어 선택·선택 범위 조절 중에는 메시지 확대 동작을 다시 시작하지 않는다.
삭제는 한 번 더 눌러 확정하며, 메뉴를 닫으면 삭제 확인 상태도 초기화한다.
복사 성공 시 토스트 대신 아래 `Slide Blur Swap`으로 복사 아이콘을 체크로 바꾸고 2초 뒤 복원한다.
`formatCareerMessageTime`은 브라우저 현지 시각을 기준으로 오늘·어제에는 `오늘 6:23 PM`,
`어제 6:23 PM`을 표시한다. 주가 달라도 어제 표시를 우선한다. 나머지 이번 주(월요일 시작)는
요일과 12시간제 시각, 이전에는 일·주·달 단위 경과 시간, 1년 이상이면 `yy.MM.dd`를 표시한다.

## Slide Blur Swap (슬라이드 블러 스왑)

메시지 복사 완료의 `role="status"` 문구는 `MuteButton` 바깥에 둔다. 화면 낭독용
텍스트가 버튼의 자동 텍스트 padding 판정에 포함되어 복사 후 너비가 변하지 않게 한다.

“슬라이드 블러 스왑 써줘” 또는 “Slide Blur Swap 적용해줘”는 아래 아이콘 교체 효과를 뜻한다.
기존 아이콘이 오른쪽으로 스르륵 밀려나며 흐려지고, 새 아이콘이 왼쪽에서 들어와 선명하게 자리 잡는다.

- 같은 고정 크기 wrapper 안에 두 아이콘을 absolute로 겹쳐 배치해 주변 레이아웃을 유지한다.
- 퇴장: `translateX(0 → 6px)`, `opacity(1 → 0)`, `blur(0 → 3px)`.
- 등장: `translateX(-6px → 0)`, `opacity(0 → 1)`, `blur(3px → 0)`.
- 두 전환을 동시에 `500ms ease-in-out`으로 실행한다. 원래 상태로 돌아갈 때는 역방향으로 전환한다.
- Tailwind: `transition-[translate,opacity,filter] duration-500 ease-in-out`.
  동작 줄이기 설정은 `motion-reduce:transition-none`으로 존중한다.
- 기준 구현: `src/pages/about.tsx`의 공고 제목 화살표 ↔ 이모지,
  `src/components/career/chat/CareerMessageActions.tsx`의 복사 ↔ 체크.
  hover/focus 또는 복사 성공 같은 전환 계기와 복원 시점은 각 사용처가 결정한다.

## Typography

일반 텍스트는 `src/components/ui/typography.tsx`의 `Typography`를 사용한다.
기존 `Text`의 태그·ref·`asChild` 처리를 재사용하며 기존 Text 사용처는 변경하지 않는다.
`children`에 텍스트나 JSX를 넣고 `as`로 의미에 맞는 태그를 선택한다(기본 `p`).

```tsx
import { Typography } from "@/components/ui/typography";
import RichText from "@/components/ui/rich-text";

<Typography as="h2" variant="title">제목</Typography>
<Typography variant="description">보조 설명</Typography>
<Typography as="span" variant="caption" className="text-action font-medium">
  업데이트됨
</Typography>
<RichText variant="career" typography="description">{markdown}</RichText>
```

자주 쓰는 옵션: `page-title`, `section-title`, `title`, `item-title`, `body`
(기본), `reading`, `description`, `label`, `helper`, `caption`.
상세 옵션은 같은 파일의 24개 scale (`heading-sm`, `body-xs`, `label-md` 등)을 쓴다.
일반 Typography의 `tone`은 `ink`, `secondary`, `subtle`이며 생략하면 preset을 따른다.
`className`은 마지막에 병합하므로 같은 조건의 크기·행간·색·굵기를 덮어쓸 수 있다.
반응형 스타일을 덮어쓸 때는 해당 breakpoint 클래스도 함께 지정한다.

`RichText`는 같은 옵션을 `typography`로 받는다. Markdown 문자열은 `children` 또는
기존 `content` 중 하나로 전달한다. `typography`를 생략한 기존 렌더링은 유지한다.
`Typography`는 JSX용이고 `RichText`는 Markdown 문자열용이다.

Career 일반 기회·비교 화면의 `RichText responsiveTables`는 같은 table DOM과 원문을 유지하면서 모바일에서 각 셀 위에 열 제목을 표시한다. 데스크톱은 표로 읽는다. `responsive-markdown-table.tsx`가 이 선택적 표시를 소유하며, 다른 화면의 기본 표를 일괄 변경하지 않는다. resource collection도 모바일에서는 선택·회사·필드를 세로로, 데스크톱에서는 열로 배치한다. 근거는 실제 원문 제목·도메인으로 표시하고 원본 버전으로 연결한다.

## Common Recipes

Font weight:

```tsx
<span className="font-regular">400 weight text</span>
```

`font-regular`과 `font-normal`은 `font-weight: 400`에 대응한다. 채팅 안에 펼치는 저장 목록(`SavedOpportunityList`)과 진행 행(`ProgressOpportunityRow`)은 제목, 회사명, 일정, 상태 표시에 `font-normal`(400)을 사용하고, 같은 `OpportunityCard`의 접힌 행을 쓴다. 내부 연결 표시는 회사 로고에 `border border-primary`를 적용하고 shared `Tooltips`로 “Harper로 연결중인 기회.”를 표시한다. `/career`의 기회 목록과 상세는 "Career 디자인 · Muse 기반" 절을 따른다.

Page shell:

```tsx
<main className="min-h-screen bg-bg-basement text-neutral-primary" />
```

Card:

```tsx
<Card className="p-4" />
```

Nested weak box:

```tsx
<div className="rounded-md bg-bg-weak px-3 py-2 text-neutral-muted" />
```

Input and textarea:

```tsx
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

<label className="grid gap-1.5 text-[13px] font-medium text-neutral-primary">
  <span>이름</span>
  <Input id="name" aria-describedby="name-help" />
  <span id="name-help" className="text-[12px] font-normal text-neutral-muted">
    팀에서 사용하는 이름을 입력하세요.
  </span>
</label>

<Textarea rows={4} className="min-h-[120px]" />
```

Primary CTA:

```tsx
<MuteButton variant="primary" size="lg">저장</MuteButton>
```

Neutral action:

```tsx
<MuteButton variant="neutral">필터</MuteButton>
<MuteButton>취소</MuteButton>
```

Quiet compact action:

```tsx
<MuteButton aria-label="설정">
  <Settings className="h-4 w-4" />
</MuteButton>
<MuteButton variant="transparent">
  <Pencil className="h-4 w-4" />
  수정하기
</MuteButton>
```

`MuteButton variant="glass"`는 `GLASS_CONTROL_SURFACE_CLASS_NAME`의 반투명 배경과 얕은 그림자를 쓴다. 좌상단과 우하단에는 흰색 안쪽 반사광이 있다. 기본 크기는 `md`다. Career 상단의 홈·채팅·기회 탐색에도 같은 표면을 적용한다. 다른 버튼은 `glass` 변형을 쓰고, 탭 묶음 같은 컨트롤에는 공용 클래스를 직접 적용한다. 채팅 입력창은 `COMPOSER_SURFACE_CLASS_NAME`을 사용한다.

```tsx
<MuteButton variant="glass" onClick={onOpenSettings}>
  <Settings aria-hidden className="size-4" strokeWidth={1.6} />
  설정
</MuteButton>
```

High-contrast action:

```tsx
<MuteButton variant="dark" size="lg">새 기회 만들기</MuteButton>
```

Status:

```tsx
<Badge className="bg-positive-faded text-positive">완료</Badge>
<div className="border border-critical/30 bg-critical-faded text-critical">삭제 전 확인</div>
```

## Component Rules

### Loading behavior

Open panels, dialogs, and tabs immediately on interaction. Keep the actual layout,
navigation, and already loaded content mounted; show shared `Skeleton` elements
only where data or a code-loaded section is still missing. Do not replace an
existing screen with a separate generic loading screen before opening its detail
panel. Same-page query navigation must preserve the mounted page. Apply this
pattern throughout the product, not only to candidate details.
When a whole screen has nothing to show yet (auth check, workspace entry,
onboarding bootstrap, share links), use `FaceLoading` from
`src/components/ui/face-loading.tsx` or `Loading isFullScreen`, which renders it.
Harper's face turns its head and a blue `action` copy trails only during the
turn. Keep the screen's own background on the wrapper and pass the existing
loading copy as `label` (screen readers only). Every instance follows the page
clock, so consecutive loading screens continue the same motion. Small loaders
inside cards, buttons, and panels keep the spinner or `Skeleton`.
Responsive alternatives that own portal dialogs must mount only the active
variant. CSS `hidden` on an ancestor does not hide a portal; mounting desktop
and mobile variants together creates duplicate dialogs, backdrops, and animations.

Before writing raw UI markup or a local component, search in this order:

1. `src/components/ui/` for generic controls and primitives.
2. `src/components/common/` for product-wide compositions.
3. The relevant domain folder such as `src/components/career/` or
   `src/components/org/` for an established domain composition.

Use `rg` to search by interaction and component names, not only by the exact
feature name. A local wrapper may contain domain-specific content, state, and
actions, but it must not rebuild shared infrastructure such as a modal portal,
overlay, focus trapping, Escape handling, outside-click handling, or ARIA dialog
wiring. If no suitable component exists, create the primitive at the narrowest
shared level that has multiple realistic consumers and add it to this catalog.

Shared component catalog:


`OpportunityAgentMessages` (`src/components/career/history/OpportunityAgentMessages.tsx`)는 펼친 기회 카드와 상세 화면의 관리자용 에이전트 대화 보기를 공유한다. `TalentCareerModal`을 사용하며 원문 보기 옆에서 열고, 발신 방향·시각·원문을 시간순으로 표시한다. API는 검증된 관리자 계정 본인과 선택한 Role의 기록만 조회한다. 개발 모드 자체는 조회 권한이 아니다.

`CareerSwipeRow` (`src/components/career/CareerSwipeRow.tsx`)는 기회와 팔로업 카드의
모바일 좌우 스와이프를 공유한다. 팔로업은 왼쪽으로 밀어 닫고, 오른쪽으로 밀어
카드의 기존 주요 액션을 실행한다. 전체가 버튼인 카드는 `data-swipe-surface`로
스와이프 시작을 허용하며, 별도 버튼·링크와 세로 스크롤은 기존 동작을 유지한다.
같은 액션의 보이는 버튼을 유지하며 스와이프만으로 접근하게 만들지 않는다.

Career actual appointments use `src/components/career/UpcomingAppointments.tsx` in Role details. It reads the same owned appointment records, uses the shared section/button/RichText components and native details/summary for accessible expansion; appointment presence does not increment decision badges. `AppointmentCreateButton` shares the event form between progress rows and Role details, using `TalentCareerModal`, `Input`, `Textarea` and `MuteButton`. It saves a personal event to the existing `meeting_schedules` records and refreshes both surfaces; the next event's date is emphasized above its title and preparation notes.

- `ConversationExamples`는 `backgroundClassName`으로 표면 배경을 받으며 기본은 `bg-neutral-50`이다. 메시지는 300ms 후 시작해 기본 1.4초 간격으로 등장하고 마지막 메시지 뒤 5초 유지 후 반복한다. `messageIntervalMs`, `loopPauseMs`로 조절하며 `loopPauseMs={null}`이면 한 번만 재생한다. 대화 전체 높이를 예약해 등장·반복 중 레이아웃을 유지하고 inactive slide는 재생하지 않는다. reduced-motion에서는 전체 메시지를 바로 표시한다. `SelectBox` 행은 누르는 동안 98% 크기·70% 불투명도로 반응하며 비활성 항목에서는 이 효과를 끈다.

- Career의 근무 형태·제외할 회사는 원하는 조건에서 기존 설정 저장 경로로 관리한다. 공유 방식 편집은 내 정보 > 프로필 탭 최상단에 둔다. 홈에서는 `CareerProfileSharingSummary`로 현재 상태와 프로필 바로가기를 표시한다. 내 정보 > 내 자료(`/career/documents`)의 Gmail 카드는 개인 링크와 분리한 연결된 서비스 영역에서 기존 연결·이메일 기능을 제공한다.
- Career 프로필 공개 설정은 프로필 탭 최상단에서 현재 값을 보여주는 가로 `MuteButton` 하나로 연다. `ProfileVisibilityPanel`은 shared `TalentCareerModal`의 오른쪽 전체 높이 패널 안에 `SelectBox` → 선택한 공개 범위 설명 → `ConversationExamples` 순서로 표시한다. 옵션 선택 즉시 기존 설정 저장 경로를 호출하고 모달은 열린 상태로 유지한다. 저장 중에는 선택을 비활성화하고 제목 옆에 진행 표시를 둔다. 실패 시 기존 저장 hook이 선택을 복구하고 모달 안에 오류를 표시한다.

- `ConversationExamples` (`src/components/ui/conversation-examples.tsx`): `examples: { id, messages: { role: "user" | "assistant", text }[] }[]`로 대화 예시를 표시한다. 하나는 정적 대화, 여러 개는 swipe·방향키·페이지 점으로 탐색한다. `navigationLabel`, `getPageLabel(page)`에 현지화된 접근성 문구를 전달한다. `assistantName`, `assistantAvatar`로 발화자를 바꿀 수 있다. Gmail은 기존 번역 wrapper를 통해 이 공용 컴포넌트를 사용한다.
- `GroupedList`와 `GroupedListRow` (`src/components/ui/grouped-list.tsx`)는 둥근 표면과 안쪽 구분선을 공유한다. 행에 현재 값이나 스위치를 놓을 수 있고, `asChild`로 버튼이나 레이블을 사용할 수 있다. `GroupedListText`는 제목과 설명을 배치한다. 모바일 Career 계정·기회 설정과 `SelectBox`가 이 구성을 사용한다.
- `SelectBox` (`src/components/ui/select-box.tsx`): 둥근 약한 배경 안에 제목·설명·구분선·오른쪽 원형 체크를 표시하는 단일 선택 목록. `options: { value, title, description?, disabled? }[]`, `value`, `onValueChange`를 전달한다. 미선택은 `null`. `aria-label` 또는 `aria-labelledby`로 그룹을 명명하고, form 제출에는 `name`, 필수 선택에는 `required`를 전달한다. native Radio의 키보드와 form 동작을 유지한다.

Mobile settings detail headers use equal-width left/right grid columns around
the centered title, shared by Profile, Resume/Links, Referral, and Account.
Keep back/close controls at the outer edges and allow long titles to wrap within
the center column; unequal action widths must not shift the title off-center.

Career settings is a desktop-only modal. On mobile there is no settings button
or sheet: the top-bar avatar opens the `/career/me` page (`CareerMePanel`). It
hides the top tabs and avatar (`data-career-sheet` on `.career-workspace`) and
closes with a 48px round glass X at the top right, back to the screen it was
opened from. Below are a large avatar, name and email, then `GroupedList` cards:
workspace pages, account and opportunity settings, support, About links and log
out. Sections opened inside it keep a titled header with a back arrow. Account, opportunity settings and scheduled
work (`automation`) open in the same page through `?section=`; `?panel=settings`
links redirect there on mobile.

The desktop avatar dropdown (`CareerProfileMenu`) keeps the separate Settings
button beside it. It is a 354px `bg-bg-basement` panel of `GroupedList` cards:
the profile card, then my pages (My info, Documents, Preferences, Work,
Companies), then service actions (Contact, About submenu, Log out), with
46px rows. Work (작업) opens `/career/work` in the right panel at the same
width as Companies; on mobile `/career/me?section=automation` shows the same
`CareerWorkSection`. Neutral `TabBoxes` with counts split 예약된 작업들
(`CareerScheduleList`) from 수행한 작업들 (`CareerJournalList`: the nightly
review's journal entries grouped by day). Schedules sit in two `GroupedList`
sections, recurring first and one-time below. A row shows only the title and
one line of cadence and state; an `AppleSwitch` turns an active or paused
schedule on and off. Tapping a row opens its detail in place (`workItem` in the
URL, so back returns to the list): what it does, frequency, state, last run,
what the person asked with when they asked it in small type below, and cancel.
The lists and the detail read the React Query cache (`useCareerWork`, keys
`career-schedules` and `career-journal`), shared by the panel, `/career/me` and
the chat card; finished work invalidates them with the other projections
(`useCareerOpenForms`), so a change Harper makes in chat shows without a reload. Harper's default periodic run
(`schedule_key = career_check_in`) shows localized copy instead of its stored
model instruction. A journal row shows the title; its detail shows the body
with `message:<id>` references left out (`journalDisplayText`). The chat's
inline `automations` reference keeps the schedules-only
`CareerAutomationSettingsSection` without details. Pass a localized label and click handler through
`backAction` for detail panels. The modal renders the back and close buttons
with matching styles at opposite edges. Settings owns the navigation state. Mobile sheets apply below 768px, with 28px top corners and no drag handle
or snap points. Keep the desktop modal styling independent. Mobile account save
actions portal into `FloatingPortalContainer`, inside the modal's focus boundary.

| Need | Component |
| --- | --- |
| Main action | `MuteButton` |
| Login persona switch | `AuthPersonaGate` from `src/components/common/AuthPersonaGate.tsx`: existing sessions without a login type adopt the first Career/Company area they visit and enter directly. Ops-enabled login accounts, including email-allowlisted UTM viewers, can move between both areas without logout; reuse `canSwitchAuthPersonaWithoutLogout`, and keep workspace/API permissions unchanged. For other accounts, show confirmation only when a recorded login type differs from the destination, inside the existing `CareerAppBar` and `CareerLandingFooter`, with the current login type and email, a local logout/re-login action, and a return action. Label the talent login as 커리어 / Career. The main `MuteButton` combines a white `/svgs/face.svg` without a background, an arrow, and a compass for Career or a building for Company to the left of its label. Mount it before workspace effects; reuse `MuteButton` and `Loading`. |
| Quiet compact action | `MuteButton` |
| Tab explanations | `Tabs` items support `tooltipVariant="light"`, sharing the existing light tooltip appearance through `Tooltips`. Org Inbox's pending and suggested tabs show plain labels without info icons and reveal their existing descriptions on hover/focus. |
| Icon-only action | `MuteButton` |
| Career 패널 뒤로가기 | `CareerBackButton`은 `MuteButton variant="glass"`와 `ChevronLeft`를 쓴다. `className`의 `size-*`로 버튼 크기를, `iconClassName`의 `size-*`로 아이콘 크기를 바꾼다. `CareerMobileBackButton`은 오른쪽 패널과 새 기회 상세에서 버튼을 화면 왼쪽 위에 고정한다. |
| Panel anchored to a trigger (column settings, To-do list) | `Popover`, `PopoverTrigger`, `PopoverAnchor`, `PopoverContent` from `src/components/ui/popover.tsx`. `PopoverContent` renders in a portal with the shared floating surface; pass `surface={false}` when the content draws its own box. Feature code does not import `@radix-ui/react-popover` directly. |
| Toggle chips (reasons, templates, who writes) | `MuteButton` with `variant="selected"` for the chosen chip and `variant="default"` for the rest; `variant="draft"` (dashed) for a new item not saved yet; `variant="neutral"` with `aria-disabled` for a chip that always stays on. Do not pass color or border classes from the call site. |
| Inline text action inside a form (미리보기) | `MuteButton variant="link"` |
| White chip on a tinted surface (To-do above the chat) | `MuteButton variant="raised"` |
| Count beside a tab or heading | `Badge size="xs" variant="count"` |
| Intro ticket icon | `Ticket` from `src/components/ui/ticket.tsx`: filled `currentColor`, `text-positive`, rotated 45 degrees; only accepts a numeric `size` (default 16px). Use after the shared-Intro heading and send-intro modal button label, and instead of the visible Intro unit in remaining balances. Preserve the full localized balance in screen-reader text. |
| GitHub, LinkedIn, Slack logos | `GithubLogo`, `LinkedinLogo`, `SlackLogo` from `src/components/common/BrandLogos.tsx`: existing public SVG assets; GitHub follows the surrounding text color for light and dark surfaces. |
| Compact repeated action | `MuteButton` |
| Clickable card | `CardButton` |
| Existing card action migration | `InteractiveCard`, `ChoiceCard` |
| Org Team access management | `OrgTeamsSection` and `OrgMemberTeamSelect` from `src/components/org/workspace/OrgTeamsSection.tsx`: shared `OrgTable` team rows, multi-team assignment, an Owner-only subtle info notice, a single page action beside the heading, counted team member/team `Tabs`, shared `TalentCareerModal` as a compact centered desktop dialog/mobile sheet, collapsible team member/Role selectors with shared inputs/checkboxes and one save footer. Keep billing and Slots out of Team controls. |
| Workspace deletion | `OrgWorkspaceDangerZone` at the bottom of `/org/team`, visible only to an actual Owner membership. Use a flat section, `MuteButton variant="warn"`, and `TalentCareerModal` with the deletion scope and workspace-name confirmation. Keep errors inline; an active paid subscription links to subscription management and blocks deletion until it ends. |
| Text | `Text` |
| Refracting glass surface over moving or image backgrounds | `LiquidGlass` from `src/components/ui/liquid-glass.tsx`: Krea-style `backdrop-filter: url(#…)` with a generated displacement map. Shape comes from `className` (`rounded-*`, padding); `tone="dark" \| "light"`. Chromium only; other browsers fall back to a blur surface. Preview at `/dev/liquid-glass`. |
| Increasing numeric counters | `RollingNumber` from `src/components/ui/rolling-number.tsx`: changed digits roll upward; separators and units stay still. Use tabular digits, a single screen-reader value without live announcements, and reduced-motion support. Callers own the data and update cadence; the component never invents growth. |
| Text animations | `src/components/common/TextAnimations.tsx` collects reusable text motion. `WaveText` lifts each character in turn as the text enters the viewport, briefly tinting it `action` before it settles back to its own color; characters overlap and words wrap as whole words. `CountUpNumber` counts from 0 to `value` once in view, reserving the final width so surrounding layout stays still; pass `locale` or `format`. Both respect reduced motion. `LandingStats` uses `CountUpNumber`. |
| Public landing statistics | `LandingStats` from `src/components/landing/LandingStats.tsx` shares the three daily snapshot values, cached data query and bilingual labels between company and talent landing pages. Render the stored values directly; the component does not project growth or poll. Pass `locale` and optional outer `className`; use `align="center"` for centered values and labels on the home page. Keep surrounding logos and experiment assignment in the page. |
| Chat work progress | `ChatThinkingLogPanel` is shared by chat tool work and application-browser progress. Pass public progress text only, never command arguments or reasoning. Optional `statusLabel` names an input-waiting state without changing the shared layout; `active=false` stops animation. |
| Role Brief questions | `BriefQuestion` in `src/components/org/role-start/RoleStartOnboarding.tsx` shares the vertically centered question, textarea, choices and navigation for compensation, Brief questions and answer history. Keep question text left-aligned without a numbered eyebrow; the single right action switches from neutral Skip to primary Next with an arrow when text is entered. |
| Role Setup preparation | `RoleStartPreparation` replaces both onboarding panes with an opaque full-area surface during the initial role-writing turn. Center the preparation heading and list live tool-status logs underneath without an accordion; show the saved Setup only after creation and its refresh complete. |
| Sidebar role actions | Use `OrgRoleActionsMenu` as a sibling of the role link, positioned absolutely at its right edge. Reveal on hover, keyboard focus, or an open menu; keep visible on touch layouts. Open the portaled menu below for lifecycle actions and confirmed deletion. |
| Career Markdown | `RichText variant="career"`: H1 uses 20px/medium; tables keep only horizontal separators with no outer border or edge padding. External HTTP(S) links use `ReferenceLink` (favicon + `text-action`, a user-requested Career link style). Shared chat content forwards the variant; other surfaces keep default Markdown styling. Copy/export always uses the unchanged Markdown. |
| Message and inline source links | `src/components/ui/reference-link.tsx` owns all link markup, styles, labels, favicons, and source-paragraph layout. Career user text uses `renderUserTextWithLinks` with the `user` design; Career Markdown uses `ReferenceLink` with the `assistant` design. Edit both designs in this file's `LINK_STYLES`; callers do not pass link style overrides. `default` preserves ordinary RichText links, and `RichText referenceLinks` opts into the assistant source style elsewhere. Internal navigation uses the supplied callback; external sources retain their exact destinations and hostname-only favicon requests with a globe fallback. Inline `[posting](roleId)` references stay visible through `ReferenceLink`: Career uses the existing posting preview company/title (or the localized Position label while loading) and opens the role detail. Standalone posting lines continue to produce preview cards. |
| Career message width | `CareerChatPanel` constrains the timeline to `--career-chat-width` + 40px including its 20px horizontal padding. `/career` sets `--career-chat-width` to 736px (12/8), so user and assistant content reach 736px. Keep the shared `ChatMessageBubbleFrame` defaults unchanged for other products. |
| Career right panel width | Desktop `/career` sets the share of the screen the chat and the panel take with `CareerDotsPanelResizer` (see "Career 디자인 · Muse 기반"). |
| Career inline matching, opportunities and Search Brief | `chat/inline/CareerInlineUi.tsx` renders reference-backed content directly in `CareerMessageBubble`, in text order. Reuse the document preview's `career-glass` surface without a click-to-open gate. Matching rows use collapsed `OpportunityCard`; collections reuse `SavedOpportunityList` and `ProgressOpportunityRow`; Brief reuses `CareerTalentContextSection`. Data/actions come from existing authenticated readers and workspace contexts. The local `/career/preview/chat-ui` page runs the same renderer with synthetic data. |
| Career recommendation search | `RecommendationSearchStatusPanel` + `RecommendationSearchProgress` use a 420px card, a CSS-only abstract wire ring and four compact 32px steps. A single gray highlight slides between steps; numbers/checkmarks have no badge background and counts animate upward without React updates per frame. Read progress from the existing status stream/run coverage; never advance steps on a timer in the real search. Dev controls lazily open `CareerRecommendationSearchPreview` for local stage selection and playback without a search request. Respect reduced motion. |
| Labels/status chips | `Badge` |
| Badge-style tabs | `TabBoxes variant="neutral"` from `src/components/ui/tab-boxes.tsx` uses Badge typography with a 32px pill. Resting tabs use `bg-neutral-1000-a05`. Selected tabs use a black background and white text, including the sliding indicator. For independent choices, `selectionMode="multiple"` accepts `activeValues` and returns the selected array through `onValueChange`; it exposes a named group of toggle buttons with `aria-pressed` instead of navigation tabs. Pass numbers through `count` to keep them inline with the label and in the same text style. Use `TabBoxes variant="text"` for larger semibold text navigation. Its counts use a 20px neutral pill with 13px tabular numerals. Selection changes the foreground color. Career history places New, My opportunities and the icon-only Hidden positions group beside the heading. A tag that should look like a resting tab (not a choice) uses `neutralTabBoxClassName(size)` from the same file instead of copying the classes. The Career profile header shows the saved resume and links this way, with icon and label (이력서, 링크드인, …), sized `lg` like the Profile / My resources tabs above it; each opens My resources (`/career/documents`). The header has no separate resume button beside Edit. |
| Role 검색 진행 | `OrgRoleSearchActivity` from `src/components/org/role-overview/OrgRoleSearchActivity.tsx`: 등록된 Role 화면의 공통 상단에 진행 중일 때만 한 줄로 표시한다. 공통 `Loading`과 12px 상태 문구를 쓰고 별도 카드·탭·퍼센트를 만들지 않는다. 기존 검색 원장과 회사 후속 작업의 실제 상태를 읽으며, 완료되면 행을 제거한다. 채팅 전체 화면·모바일에서도 같은 한 행을 유지하고 reduced motion, 조회 실패와 접근 권한 변경을 처리한다. |
| Org chat candidate references | `OrgTalentReferenceBadge` in `src/components/org/agent/` uses shared badge variants for named mentions, candidate links, and bare talent IDs. Keep the current chat and tab when opening a candidate. Existing company-visible pairs open their detail; an eligible unintroduced candidate opens `OrgCandidateProfilePreview`, which shares `OrgTalentProfileContent` and has no recommendation or contact actions. |
| Org candidate presentation | `OrgTalentProfile` shows TL;DR and Harper Note; use its existing Markdown renderer for Note bullets, preserving older plain-text notes. The writer prompt asks for at most three one-sentence bullets, including role relevance and material uncertainty in one bullet. Do not render a separate recommendation-reason section or validate bullet/sentence counts in code. |
| Org candidate list toolbar | `OrgCandidateSortMenu` and `OrgCandidateViewMenu` from `src/components/org/OrgCandidateToolbar.tsx`: transparent `MuteButton` menus that name the current choice (`⇅ 최신순 ▾`, `⊞ 그리드 ▾`) so a lone button still says what it does. Offer only the views the list on screen has (외부 후보: 그리드 · 리스트; the pipeline: 파이프라인 · 보드). `OrgSearchHistory` follows them with its 탐색 기록 label; its shared `PopoverContent` uses an opaque white surface so underlying text cannot show through. In the role screen's 전체 화면 the list renders them into the tabs' row (`.org-role-wide-toolbar`). |
| Org candidate criteria | `OrgCriteriaEvaluation` from `src/components/org/OrgCriteriaEvaluation.tsx`: shared fitness icon and criterion title. Candidate profiles use `showContent` to display the full evidence below each title from the start, without a tooltip or inert button; titles and evidence are not clamped. Compact cards retain `Tooltips` evidence on hover or keyboard focus. Numeric scores are omitted from the indicator, tooltip, and accessible name. Keep the indicator unstyled: no padding or hover background. Use it in candidate profiles and existing pipeline cards. Inbox list rows and Saved cards use `OrgCriteriaBars`: six 9×30px fitness bars with 4px gaps and `ResponsiveLightTooltip` evidence and stored score on hover/focus/touch. Never derive a missing legacy score from its fitness label. Keep criteria independent from the presence of a full company introduction. |
| Org inbox candidate review | `TalentDetailSimpleView` owns detail queries, permissions and mutations; its inline mode composes `OrgCandidateReview` for Home and Role Inbox. `OrgCandidateReviewHeader` owns navigation, decision buttons, shortcuts and action errors. `OrgCandidateReviewContent` is the independently reusable information body: pass profile data and `onResumeClick`, with optional error/retry and a `footer` slot. It requires no workspace/action provider and installs no decision shortcuts. Role-start Align renders this body directly in the right pane through `RoleStartCandidateProfile`, which adapts the existing contact-free profile and verdict; keep evaluation controls in the left pane and do not create inbox records or fetch contact/resume data for this view. The full review injects `OrgTalentNotes` through `footer`; standalone information does not include notes or mutations. Both review and modal reuse `OrgTalentProfileContent` (exported props contract in `OrgTalentProfile.tsx`); only its identity/resources header uses the review variant. Do not add a section navigation menu. Reuse `TalentDetailPager` from the existing modal. The enclosing pane owns scrolling: the Inbox toolbar scrolls away and the candidate action header sticks at the pane top. Do not add a border or rounded frame around the detail. List/Grid selection opens the same surface and Back restores the collection position. Grid reuses `OrgRoleTalentBoard` and `OrgRoleTalentBoardCard`. Append `OrgTalentNotes` for company notes only. Pending connections retain `StopCandidateDialog` for Reject and `OrgAcceptIntroButton` for the existing green Accept Intro action and handshake animation. Suggested candidates use `OrgPassPopover` with the existing rejection reasons and saved custom reasons. Keep the sticky action wrapper transparent, without a divider or top padding; outer Inbox padding must scroll with the toolbar. On desktop Home, the candidate pane starts near the viewport top alongside the Home title and tabs; search history remains in Role only. Domain containers own permissions, queries and mutations. |
| Candidate experience, education, and other history | `TalentExperienceSection`, `TalentEducationSection`, and `TalentExtraSection` from `src/components/profile/TalentExperienceSection.tsx` share the local `ProfileEntry` layout: experience-based 15px medium title, 15px metadata, muted 14px dates/location, and shared Markdown description/memo. Adjust typography and spacing in `ProfileEntry`; company and school logos use the same `ProfileEntryIcon` frame. Education reuses `getSchoolLogo(url, school)` from `src/utils/school_logo.ts`: LinkedIn school ID first, then an exact known school name using the existing Korean/English aliases. Keep `GraduationCap` for an unknown school or a failed image. |
| Persistent announcements | `AnnouncementQueue` + `AnnouncementCard` from `src/components/common/`: register notices with stable IDs, publication dates, localized titles/descriptions and optional image/text/icon media. An optional `action` accepts `label` plus either `href` or `onClick`, rendered as a full-width `MuteButton` below the description with a 20px gap. Omit it for the original button-free layout. The Welcome action opens the current workspace’s new-position page through `buildOrgHref`. Display unread, published notices oldest first, one at a time; X advances to the next, up to three per browser-document visit (including client-side navigation). Reloading starts the next visit. Each displayed item is atomically recorded in `user_announcement_receipts` for the account; unopened items remain unread. Use a 320px maximum width, `rounded-lg`, no shadow, a medium-weight title, shared title/body text color and inherited line height; leave 24px above the description and 32px below it. No focus capture or auto-dismiss; safe areas, short viewports and reduced motion are supported. `AnnouncementCard` always gives its media area a `bg-primary-faded` background and `rounded-md` corners. `HarperAnnouncementVisual` shows only a centered 96px Harper face in a 112px-high area, without extra icons or rings. The Welcome preview button in `/org/home` Dev controls opens the same card repeatedly without reading or writing announcement receipts. Company-side notices live in `src/components/org/announcements.tsx`, using Org translation keys and `org-` notice IDs. Automatic display mounts only on the authenticated, fully loaded `/org/home` workspace after onboarding. Other Org pages, `/career` (including its preview), and public/login pages do not mount this queue. Leaving home dismisses the displayed card; its receipt remains recorded. |
| Matching criteria 변경 이력 | `OrgRoleMatchingHistory` from `src/components/org/role-overview/OrgRoleMatchingHistory.tsx`: Matching criteria 탭 본문 안 오른쪽 위 History 아이콘으로 연다. `OrgSearchHistory`와 같은 Radix Popover 구성으로 기존 채팅과 편집 draft를 유지하며, 높이가 제한된 드롭다운 안에서 목록→전후 Hiring Brief·Criteria 원문과 중요도를 표시한다. 선택한 기록의 변경 후 버전을 먼저 열고, 상단 변경 전·후 버튼으로 긴 원문을 전환한다. 목록에는 상대 시각, 상세에는 분 단위의 정확한 시각을 표시한다. 요약 갱신 실패 때 이미 읽은 원문을 유지하되 접근 권한이 사라지면 가린다. 닫기 버튼과 Escape로 닫을 수 있으며 목록으로 돌아오면 스크롤 위치와 선택 행의 포커스를 복원한다. 수정자·시각은 즉시, 작성 중 요약은 공통 `Skeleton`, 재시도·실패는 짧은 상태 안내로 표시한다. 요약 완료 전에도 상세를 열 수 있고 목록은 페이지별로 이어 읽는다. 웹 저장의 후속 채팅은 서버가 한 번 기록하며 UI는 저장 결과로 기존 채팅과 이력 query만 갱신한다. |
| Calibration 평가 상태 (목록·상세) | `OrgCalibrationReviewBadge` from `src/components/org/role-overview/OrgCalibrationReviewBadge.tsx` |
| Org internal-only surfaces | `InternalOnlySurface` / `InternalOnlyHatch` from `src/components/org/internal/InternalOnlySurface.tsx`: reuse the same decorative, pointer-transparent hatch for Harper-only sections and controls. Table/mobile rows use `INTERNAL_ONLY_HATCH_BACKGROUND` through `OrgTalentTableRow.internalOnly`; mark individual internal rows even in mixed lists. These indicators do not grant access; preserve the existing account gates. |
| Internal role search | `RoleSearchControls` from `src/components/org/internal/RoleSearchControls.tsx`: Ops Pipeline and Org home dev controls share a manual Talent-first action, blue queued/running state, and a paginated role history table. Org exposes it only to matchharper.com accounts. |
| Org tables | `OrgTable`, `OrgTableHeader`, `OrgTableRow`, `OrgTableHead`, `OrgTableCell`, `OrgTableBody` from `src/components/org/workspace/OrgTable.tsx`: shared UI Table primitives with the same outlined surface, muted header and spacing for Members, Teams, Slots usage and Billing invoices. |
| Home list selection | `OrgHomeListItem` from `src/components/org/OrgHomeListItem.tsx` composes `CardButton` for both Inbox queue rows and Feed role filters, including All. It owns the shared padding, typography, transparent resting background, `black/6` hover, and `black/4` selected background with a `black/8` ring, plus `aria-current`. Callers own labels, counts, selection and navigation; use caller classes only for responsive layout. Keep space around scroll boundaries for selection and keyboard focus rings. |
| Empty workspace Home | `OrgWorkspaceApp` reuses `OrgRoleCreationPage` when the existing bootstrap finishes with no roles, without filtering by status or making another request. Keep the Home URL and selected navigation, use the new-role entry's full-width composer and suggestions, and retain the page's own mobile menu button. Wait through initial loading and stale empty-cache revalidation; background refreshes keep the mounted input. Role onboarding starts only after navigating to `/org/role`. |
| Form fields | `Input`, `Textarea`, `Select`, `Checkbox`, `Switch`, `Radio` |
| Role hiring onboarding | `role-start/RoleStartLayout.tsx`: `RoleStartStepHeader` owns the shared title and optional description typography and spacing; children hold step-specific notices. `RoleStartCentered`, `RoleStartSplit`, and `RoleStartPane` own content width and responsive scrolling. Step callers own copy, forms, actions, and state. |
| Career / company onboarding | `src/components/common/onboarding/Onboarding.tsx`: shared frame, progress, transition, header, footer, face ready state and conversation preview. Keep domain steps, copy, persistence and submissions in each domain. Career retains its original geometry by default; company may use flexible title height and place the mobile research preview after the title. `OnboardingStepHeader` accepts an optional `titleLeading` slot; only Org's profile step supplies a decorative 28px `/svgs/face.svg`, aligned to the left of the first title line, “Welcome to”. Org’s guide step uses `OrgOnboardingGuideHeader` and `OrgOnboardingGuideBody` in `src/components/org/onboarding/OrgOnboardingGuide.tsx`; edit its icon and Tailwind classes directly for the centered header and list design. |
| Company plan selection | `WorkspacePlans` from `src/components/org/billing/WorkspacePlans.tsx`: shared Free / Slot / Enterprise panels for pricing, onboarding and billing; `BillingIntervalTabs` controls monthly/yearly prices. Flat pale panels, a separate price header, aligned pill actions and a single-column mobile layout. Onboarding uses `OnboardingFrame wide` for this step only; the default frame remains narrow. |
| Slot purchase | `SlotPurchaseDialog` from `src/components/org/billing/SlotPurchaseDialog.tsx` is shared by onboarding, Slots and Billing. Reuse `TalentCareerModal` with `mobileBottomSheet`, `BillingIntervalTabs`, `Input` and `MuteButton`: select 1–100 slots, show `N Slot` / `N Slots` at the left and the monthly or annual total at the right with `currencyDisplay: narrowSymbol` (`$` for USD), and preserve per-slot Intro/cancellation wording. Wrap only the price, benefits and quantity area in a rounded `border-action` / `bg-action-faded` card. Use blue circle-check bullets with no horizontal dividers and a single white quantity control containing minus, editable count and plus. Keep the title, right-aligned billing-period tabs (`headerActions`) and checkout actions outside the scrolling form body; show `20% OFF` beside the annual option in this purchase dialog, use visible bullet points for explanations, and place the quantity selector last in the body. Link the submit action to the form's unique ID. |
| Organization slots and billing | While public billing is paused, only the verified Harper Workspace shows Slots (`/org/slots`) and Owner-only Billing (`/org/billing`) as separate left sidebar entries. Other workspaces redirect direct visits to the company page. There are no internal page tabs. `BillingSlots` uses one/two/three outlined card columns at mobile/sm/lg widths, with the add action in the section header. Each card ends with its Intro meter. `BillingSlotMenu` shares the ellipsis menu between cards and the compact `BillingSlotSubscriptions` table beneath the current plan; subscription information appears first, followed by permitted payment/cancel/resume actions. Countdown dates use `N일 뒤` / `in N days`, with exact dates in time-element titles and absolute subscription start dates in the table. Complimentary slots have no payment or cancellation actions and do not appear in the paid-subscription table. A separate shared-Intro panel precedes the grid: all Free/standard workspaces retain 3 monthly shared Intros, with no Role assignment. Only actual paid/complimentary Slots appear as assignment cards. Drafts are unlimited; one Free Role can remain active alongside the Roles assigned to paid slots. `BillingUsageHistory` uses `Table` and 20-row `useQuery` pagination. `BillingPlanSummary` and `BillingInvoiceHistory` form the Billing page. These user-requested outlined surfaces keep `bg-bg-default` and no shadow. |
| Company Slack channel invitation and purchased-slot assignment | `OrgActionPicker` shares the search, refresh, compact scrolling list, icon/name row and small plus action. `OrgSlackChannelPicker` supplies channel labels and creation; `SlotRoleAssignmentDialog` supplies active unassigned Roles after a confirmed slot purchase when at least two eligible Roles remain. A single eligible Role is assigned automatically, without a picker. Both use the same `TalentCareerModal max-w-md` / `mobileBottomSheet` composition in settings and billing. Domain callers own mutations and errors; the slot dialog can be dismissed with “나중에”. |
| Company Slack channel creation | `OrgSlackCreateChannelDialog` from `src/components/org/OrgSlackCreateChannelDialog.tsx`: shared name and privacy form for Workspace settings and Role notification settings; it creates and connects the channel, while the caller refreshes any Role-specific channel list. |
| Menu | `ActionDropdown`, `DropdownMenu`; `DropdownMenuItem` and `DropdownMenuSubTrigger` share `variant="sm"` for compact rows and `variant="md"` (default) for standard rows, including spacing, text, and icon sizing. `DropdownMenuItem` uses `text-neutral-800/80` for SVG icons. |
| Tooltip with an arrow | `Tooltip`, `TooltipTrigger`, and `TooltipContent` from `src/components/ui/tooltip.tsx`; use `showArrow` for the current shadcn bubble style and `arrowClassName` to match the bubble background. Keep clipping and expansion animations inside the content so the arrow stays visible. |
| Page section copy | `SectionHeader`, `SectionTitle`, `SectionDescription` |
| Public pages (`/`, `/company`, `/jobs`, `/jobs/[slug]`, `/about`, `/career_login`) | The reference is the production home landing (`src/components/landing/temporal/tw.ts`). Colors are the `pub-*` tokens in the `globals.css` `@theme` block and take the landing values (ink `#1d1d1f`/`#6e6e73`/`#8a8a90`/`#aeaeb2`, page `#f3f5f7`, white surfaces, line `rgb(0 0 0 / 0.07)`). Other public pages compose Tailwind classes through `pub` and `publicButton` in `src/components/landing/public/ui.ts`; the page root gets `pub.site` (Career system font, `#f3f5f7`, keep-all). No frame lines or section rules. Container 1160px like the landing `tw.shell`. The first-screen title (`pub.display`, landing `tw.heroTitle`) and main button (`publicButton` `lg`, landing `tw.cta`) follow aside.com: 48/40px, weight 470, line-height 1.08 (the landing `tw.heroTitle` uses 1.2 because its two Korean lines looked cramped); button 44px pill, 16px/500. Buttons: `sm 34 \| md 40 \| lg 44`. Do not write new sizes or colors in a public page; add a step here first. |
| Public navigation and footer | `PublicNavFrame`, `PublicLogo`, `PublicMenuTrigger`, `PublicMobileSheet` from `src/components/landing/public/PublicNav.tsx` are the one frame: 60px, transparent at the top, white with one bottom line after scrolling, links in `pub.navLink`, a single dark `sm` button. `TemporalAppBar` (talent pages), `CareerAppBar` (company, pricing, blog), `OfficialJobsHeader` (jobs, sticky) and the `/career_login` header only fill its slots. The mobile menu is the shared full-screen sheet with grouped links and actions at the bottom; respect reduced motion. `CareerLandingFooter` has one layout for both audiences: wordmark, Hedvig tagline, three link columns, then a legal / status / language row. |
| Public company pricing | `CompanyPricingSection` from `src/components/landing/CompanyWaitlistLanding.tsx` shares the annual/monthly toggle, three plan cards, and cost calculator between `/company` and `/pricing`. Callers supply the existing waitlist/contact action; the public page does not initiate checkout. |
| Company landing additions | `CompanyLandingSections.tsx` provides the talent statement, an ordered three-step hiring process, and FAQ for `/company` and its language routes. Preserve the requested statement copy. Steps use only outline icons, titles and short descriptions in three flat panels, stacked on mobile. Compose the FAQ with shared `QuestionAnswer` (`cream`, `compact`); introduction copy distinguishes a candidate’s existing interest from company-first outreach. The previous three development concepts remain separate. |
| Public pricing FAQ | `QuestionAnswer` from `src/components/landing/Questions.tsx`, also used by the existing company and billing pages. Use `theme="cream"` for light surfaces and `variant="compact"` on pricing: 16px vertical padding inside the clickable question row, readable question text and right-aligned chevrons. Pass each item's index and the list length, and compose the section heading outside. Answers accept React content so a relevant link can live inside the answer. Keep disclosure animation, keyboard focus and expanded state in the shared component. |
| Public pricing cost comparison | `PricingCostComparison` from `src/components/landing/PricingCostComparison.tsx`: a full-width comparison section after the plans, fixed to Light with no theme selector. Light uses the same `bg-bg-basement` as the pricing page, neutral gray chart bars and higher-contrast `orange-700` Harper labels. Use a centered 1160px `PageContainer` for content and a salary range and one `rounded-xl` rate panel on the left and a taller, faintly dotted cost chart on the right. Match the salary label/value font sizes; use one 14px font size throughout the rate panel. The native range has a wide, short pill thumb with a subtle translucent pressed state. Reserve the orange accent for Harper, with thin neutral rules and square bars. Keep both themes' Tailwind colors alongside the elements for easy editing. Use generic competitor labels and no footer/disclosure. The rate panel has small shared Select controls: headhunter 15/20/25/30% (default 20%); the platform hiring fee is fixed at 7%. Animate rate-dependent costs and re-sort bars when their displayed costs cross; preserve the chosen headhunter rate across headcount changes. Leave generous space between the chart caption and plot. Keep editable comparison inputs together at the top of the component: period, Harper monthly KRW price, monthly ad budget, commission rates, salary range and headcount options. Use a 50만원 salary step and the shared Select below the slider for 1/2/3/5/10/15/20/30 hires. Multiply every channel’s comparison cost by the selected headcount; show × N beside the base monthly ad and Harper rates only above one hire. Use 헤드헌터 수수료, 잡플랫폼 채용 광고비, 플랫폼 채용 수수료, and Harper 구독 as labels; show 성공보수 없음 for Harper without added bold styling. Put the currency unit on each bar value instead of a separate unit caption. The salary value renders directly from the selected salary without AnimatedNumber. Korean salary values use 만원 below ₩100 million and 억원 at or above it, truncating to one decimal place (e.g. ₩235 million → 2.3억원). Korean chart values round to the nearest ₩100,000; 억원 labels retain up to three decimal places to preserve that precision. Keep the original amounts for calculation and bar heights. The comparison uses Harper at ₩260,000/month by default; actual plan cards continue to use the billing catalog. Derive all figures and explanatory labels from these inputs. Motion values synchronize numbers and bar proportions; sort bars by displayed cost descending and animate stable keyed bars, numbers and labels together when their ranks cross. Only rank changes trigger React updates during animation; reduced motion updates immediately. Stack the two panels on mobile and keep the native slider keyboard-accessible. |
| Company social proof | `CompanySocialProof.tsx` shares the company landing's talent logos, `CompanyTalentLogoTile`, anonymous team descriptions and localized testimonial. `/company` retains its grid; `PricingSocialProof` shows Wonderful and Sierra, a single slow talent logo row and a large testimonial between plans and FAQ. Only display a confirmed undisclosed-company count; do not derive it from all workspaces. The Sierra wordmark comes from [Sierra's official brand assets](https://sierra.ai/using-our-brand) and links to its homepage. The repeated talent logo group is hidden from assistive technology; provide a pause control and a static, scrollable row for reduced motion. |
| Public landing demo video | `DemoVideo` from `src/components/landing/DemoVideo.tsx`; shared by `/demo` and `/company`, fills its container and preserves internal-view tracking exclusions |
| Public landing closing section | `CareerLandingClosingSection` shares the home page's centered closing copy and layout, including on Jobs. Pass the page's existing action and retain the home landing CTA styling. The preserved, currently commented self-serve company closing uses `variant="company"`: a light horizontal closing row aligned to the footer's 1244px container, a thin top divider, left-aligned heading and note, and right-aligned shared `MuteButton` actions (`default` for contact, `dark` for signup). Stack copy and actions on mobile. The active company page restores the original `ContactSalesSection` meeting-request form at the company-contact anchor. |
| Jobs explanation and FAQ | `OfficialJobsExperience` shares How Harper Works, a native disclosure FAQ with a rotating plus icon, and the landing closing section between Jobs list/detail. `showAbout` adds the existing `DemoVideo` only on the list. About, How Harper Works, and FAQ use desktop 40:60 flex columns without title subtitles and stack on mobile; the closing section stays centered. |
| Public 404 page | `NotFoundPage` from `src/components/landing/NotFoundPage.tsx`; shared by Pages Router and App Router, with the landing AppBar, centered message and home link, and landing Footer. Router entry points own authentication and metadata. |
| Editable document preview and right-side editor | `DocumentEditor` from `src/components/ui/document-editor.tsx`. Put horizontal writing padding inside the scrollable textarea or `MarkdownRichTextEditor.contentClassName`, not its outer wrapper, so the scrollbar stays at the panel edge. |
| Interview availability calendar, split panel, and time option | `MeetingAvailabilityCalendar`, `MeetingAvailabilitySplitLayout`, `MeetingAvailabilityTimeButton` from `src/components/meetings/MeetingAvailabilityLayout.tsx` |
| Date picker | `Calendar` from `src/components/ui/calendar.tsx`; dates use 12px normal text, 32px default row height, and subtle corners. Month navigation has 40×40px targets and 20px chevrons, independently of the date cell size. |
| Chat internal-role and mock interview call proposals | `CareerCallProposalCard` from `src/components/career/chat/CareerCallProposalCard.tsx`; use shared `src/components/career/MockInterviewStart.tsx` for mock interview confirmation and start behavior |
| Career saved document preview: Markdown copy/export or generated resume paginated A4 HTML preview/on-demand PDF download | `CareerDocumentDetail` from `src/components/career/documents/CareerDocumentDetail.tsx`, opened at `/career/documents?documentId=...` like call notes; chat links use `DocumentPreviewCards` with `CardButton`. Do not open saved documents in a modal. Generated resumes share `src/lib/resumes/template.ts` between the paginated preview and PDF: centered name/contact header, organization and dates on opposite sides, italic role/location row, ruled sections, and semantic bullet lists. Preserve text and allow multi-page flow rather than shrinking or clipping content to one page. A generated resume opens as its outline first (`CareerDotsDocument` with `ResumeOutline`, drawn from the same `ResumeContent`); the PDF preview and download are separate actions in the panel bar. While Harper works, the open document is read again every 4s (`useCareerDocumentContent`, `useCareerHarperWorking`) and what changed is tinted (`resumeDiff`). |
| Career position actions | `HistoryOpportunityRoleActions`: use `variant="tags"` above the desktop composer for small white text-only actions without entrance animation; use the default list in mobile and detail content |
| Career opportunities | `CareerDotsRecommendedList` (추천), `CareerDotsProgressBoard` (진행 상황) and `CareerDotsOpportunityDetail` (one opportunity) in `src/components/career/dots/`; their items are `DotsFeedItem` and its parts. See "Career 디자인 · Muse 기반". |
| Career opportunity swipe | `OpportunitySwipeRow` in `src/components/career/history/`: mobile touch/pen shortcut on collapsed new-opportunity cards. Left invokes the existing negative action; right invokes the existing positive action, including connection consent. A distance threshold changes the revealed pill’s text/icon color; release commits, retreat/cancel restores. Preserve vertical scrolling, normal taps, nested buttons, and keyboard alternatives. Disable while expanded or pending. |
| Career opportunity dates and company facts | Expanded `OpportunityCard` shows known posting and deadline dates in their own two-column row above company facts. Omit the box for an unknown date. Dates and company facts use the same box style. |
| Career opportunity estimated salary | In development, `OpportunityDevelopmentMetrics` displays the available estimated annual salary with its accuracy disclaimer below the JD link. Collapsed history cards append the available range to their metadata. |
| Career external application choices | `ExternalOpportunityApplyModal` from `src/components/career/history/ExternalOpportunityApplyModal.tsx`: shared by desktop and mobile new-position lists. Compose `TalentCareerModal mobileBottomSheet` with two stacked full-width actions: direct application saves positive feedback at `applied` and opens the posting; applying with Harper saves positive feedback at `saved` and reuses `ApplyWithHarperButton` to start the role-attached chat. |
| Career welcome | `CareerWelcomeHeader` from `src/components/career/CareerWelcomeHeader.tsx`: centered greeting and current network scan count at the top of Tasks. Reuse `useCareerWelcomeContent` in the existing Home layout so both surfaces use the same profile name, scan count, and translated description. |
| Apply with Harper preparation inputs | In a chat checklist, stack the tasks vertically. Each row has its recorded check on the left and an action button on the right. Each button submits just its own task. For grouped review forms, `CareerInlineForms` uses horizontal scroll/snap with title navigation and a shared submission. `CareerFormField` and `PreparationDocumentPicker` handle their inputs. |
| Apply with Harper saved application | `ApplicationReviewPanel` uses shared inputs and `PreparationDocumentPicker.tsx` on a `career-glass` surface. The assistant reply persists an application reference and renders `ApplicationReviewEntry inline` directly below its content. Role detail may reopen that same form in `TalentCareerModal`. Keep labels beside single checkboxes/radios, choices aligned at their first text line, and final transmission actions after the fields. Preserve editable answers across polling and keep completed fields readable. |
| Apply with Harper answered history | `ApplicationQuestionHistoryRow` uses a transparent `MuteButton`, rotating `ChevronRight`, and a 200 ms grid/opacity disclosure. Keep collapsed content inert and ARIA-linked to the trigger, honor reduced motion, and preserve the user's accepted inline edits in the expanded record. Desktop hierarchy: quiet trigger, readable question, muted answer, subtle left rule. |
| Career question input | `QuestionComposer` in `src/components/career/chat/` shares the Apply with Harper and internal Role written-answer input: `ChatComposerSurface`, question navigation, auto-resizing answer field, skip and close actions. `InternalCallAnswersSlot` collects individual answers locally, then submits them together after review; closing preserves the draft. |
| Career tasks | `CareerTasksPanel` with `CareerActionItemsPanel` / `CareerActionItemList`: persistent LLM-curated actions on desktop’s right home panel and mobile home/tasks. The entire shared `CardButton` is clickable and retains native keyboard/disabled behavior. The action row (`data-career-followup-run`) displays a text-only black `Button` with `asChild` and runs the card's action at once, and Close stays a separate button on that row. Tapping anywhere else on the card (or Enter on it) sends nothing: it opens `CareerActionItemMenu` on `TalentCareerModal`, which lifts a copy of the card's title and description in place over a blurred home (`bg-surface/30 backdrop-blur-md`) and opens a `ChatComposerSurface` menu below it, moved up only when it would leave the viewport and closed on window resize: ‘…’ 전송 with `ArrowUp` (send-message cards only), 답장, 닫기 — following the user's reference of a lifted card with a menu. A card without button text shows 답장 on its row. No eyebrow. Urgent items have a small critical Badge at the top right. Title uses 22px/1.3 light text; description uses 14px/1.5. Urgent cards use an absolutely positioned critical Badge instead of an outline, with title padding to prevent overlap. Priority alone controls display order (higher first; stable ID ties), with no client truncation. The followup heading counts this list. 답장 attaches title/description above the composer for every card; 전송 sends the saved action text. Loading/error/empty states belong to this reader. Before onboarding completes, reuse `CareerHomePanel variant="onboarding"`. |
| Career opportunity summary | `CareerOpportunitySummary` at the bottom of the completed-onboarding task list, shared by desktop and mobile. A shared `Card` matches the shared 420px desktop followup/opportunity width and available mobile width and contains a subdued heading plus three number/label columns: Saved, Applied, In progress. Read the full `historyOpportunityCounts.savedStages.saved/applied/connected` aggregates from the existing history context; do not count loaded pages or combine these stages. Keep zero counts visible and show skeletons during initial history loading. |
| Mobile push navigation | `PushNavigationFrame` and `PushNavigationContent` in `src/components/ui/push-navigation.tsx` are shared by Career and Org. They reveal a full-height `bg-neutral-50` sidebar by shifting the whole visible screen right, including its header and composer. `--push-navigation-width` controls both the sidebar width and screen offset (`min(75vw,360px)`). The screen keeps its width, remains partially visible, and casts a subtle left-edge shadow over the sidebar; do not dim or blur it. Career now uses top tabs with an editable home composer; Org uses the frame through `OrgMobileNavigationProvider` with `md:contents` to preserve desktop layout. Shared `DialogContent` accepts `portalContainer` so the sidebar and transparent dismissal area stay inside the frame, outside the shifted surface. Preserve each domain's navigation items and selected styling. Selecting an item, tapping the exposed screen, or pressing Escape closes the menu. Shared Dialog owns focus and dismissal; both transitions honor reduced motion. |
| Career navigation | `CareerDotsRail` on a desktop and `CareerDotsMobileNav` on a phone, both listing the places of `useDotsPlaces`. `CareerWorkspaceScreen` keeps one chat instance mounted while the right panel changes. `/career/chat` is a real route; do not redirect it to Home. |
| Mobile message focus | `useChatMessageFocus` and `liftMessageBubble` in `src/components/chat/` animate the original bubble through the browser top layer. Compose with `TalentCareerModal` for focus/dismissal and `ChatComposerSurface` for actions; preserve the source layout and respect reduced motion. |
| Career job previews in chat and company details | `CareerOpportunityPreviewCard` shares the logo, metadata, posting status, and optional Recommended/Fit badges; `CareerOpportunityPreviewModal` opens the detail with a Save action |
| Career company details and jobs | `CareerCompanyDetailDrawer` composes `CompanyDetailView` and `CompanyJobsList` inside `TalentCareerModal`. On mobile, the Follow button uses `closeActions` to sit immediately left of Close. The jobs list loads on open and shows the total beside its heading, with 20-item infinite pagination. |
| Career My info | The profile menu exposes My info, My resources and Preferences. `CareerProfileWorkspace` uses `TabBoxes variant="neutral"` above the two My info views, including loading and document details; omit these tabs from Preferences. Preserve `/career/profile`, `/career/documents`, `/career/brief`, document IDs and legacy redirects. |
| Career profile sources and documents | `CareerProfileSourceCard` from `src/components/career/settings/CareerProfileSourceCard.tsx`; a 64px row for one connected account on 자료: the icon in a tinted square, the name and its state on one line, the menu at the right edge. Resumes, documents and links are cards of `CareerDotsLibrary`. |
| Career integration introduction | `IntegrationOverview` in `src/components/career/integrations/` composes `TalentCareerModal` with a compact logo/name header, 13–14px body copy, `IntegrationConversationCarousel` with a soft gradient and one user/Harper exchange per slide (native swipe, keyboard arrows, and pagination dots), a vertical feature list, and a visible connection button. Keep normal font weight for body copy, modest spacing, and no section/footer dividers or authorization-process filler. Each integration provides localized content and callbacks; `GmailIntegrationOverview` supplies Gmail content. Open via the `integration` URL query before starting authorization. |
| Company logo previews | `CompanyLogo` from `src/components/career/watchlist/CompanyLogo.tsx`; use its existing size variants for company identities; the visible action list does not synthesize a company-logo grid. |
| Career blocked companies | `CareerPreferencesSettingsSection` from `src/components/career/CareerProfileSettingsSection.tsx` reuses the existing blocked-company field and immediate add/remove save actions below the Preferences list (`/career/brief`). `CareerEngagementTypeSettings` renders neutral multi-select `TabBoxes` inside that list, immediately after Next role, via `CareerTalentContextSection`’s `engagementTypesControl` slot. Keep engagement types in the original settings record and save each toggle through the existing callback; do not copy them into Brief text. Preserve stored Brief labels and free-form rows. Pinned rows place Must-haves before Deal-breakers. Chat-only Brief views do not gain a settings editor unless the caller supplies that slot. |
| Career settings | Settings are a page, not a window: `CareerDotsSettingsPage` on a desktop and `CareerMePanel` (`/career/me`) on a phone, both drawing `CareerOpportunitySettingsSection` and `AccountSection` on `GroupedList`. `CareerOpportunitySettingsSection` contains the existing two delivery toggles, using the same context and mutation APIs. Profile sharing is edited at the top of My info > Profile. Receive new opportunities is on when either Harper introductions or direct recommendations are enabled; turning it off keeps the existing pause-both contract. Account contains name, email, `CareerLanguageSetting` with a native select over the row, `CareerCrmBroadcastSetting` (the Harper update email toggle, above logout), logout and deletion. Language selection uses the existing locale provider and settings endpoint with rollback on failure; omit it from the profile dropdown. |
| Career profile visibility | `CareerProfileSettingsSection` reuses `CareerProfileSharingSettingsSection` at the top of My info > Profile, before the profile content, with engagement types, blocked companies and last-updated hidden. This selector replaces the former profile summary; it is absent from Settings. Home uses `CareerProfileSharingSummary` with the current state and a shortcut to Profile. Selecting a `ProfileVisibilityPanel` option saves immediately through the existing settings hook; the panel stays open to show its description and conversation example. |
| `/career` and ordinary `/org` modals, confirmations, or bottom sheets | `TalentCareerModal` from `src/components/common/TalentCareerModal.tsx`; use `mobileBottomSheet` for ordinary Org modals. Below 768px, `mobileBottomSheet` renders `BottomSheetModal` from `src/components/common/BottomSheetModal.tsx` with the same props. Use `BottomSheetModal` directly only for a sheet at every width. Both share `ModalShell`. |
| Ops company side panels | `CompanySidePanelContent` in `src/components/ops/company/`: shared Dialog content layout for activity, conversation, and company editing; use the existing `Dialog` for state and keyboard/focus behavior. |
| In-flow non-modal panel | `Dialog modal={false}` + `DialogPanelContent` from `src/components/ui/dialog.tsx`; no portal, overlay, or positioning. The caller owns layout; Radix handles focus, outside interaction, and Escape. Include `DialogTitle`. |
| Dedicated Radix panel composition | `Dialog`, `DialogContent`, `DialogTitle`, and `DialogDescription` from `src/components/ui/dialog.tsx` for UI that requires a dedicated layout, such as the Career/Org mobile navigation drawers and full-screen interview-availability editor. |

For a `/career` or `/org` confirmation, compose the title, description, body feedback,
and `MuteButton` actions through `TalentCareerModal` props. Use
`closeOnBackdrop`, `showCloseButton`, and a guarded `onClose` for pending states;
do not attach a separate `keydown` listener or render a custom full-screen
backdrop. Use `mobileBottomSheet` when the confirmation should follow the Career
mobile modal pattern. Use `modal={false}` for desktop side panels whose adjacent
workspace (including the chat composer) must remain interactive.

Ordinary Org forms and confirmation dialogs share this modal's focus management,
backdrop, Escape handling, close button, and mobile bottom sheet. Keep titles and
actions in the shared header/footer, use a unique form ID for submit buttons in
the footer, and preserve pending-state and mandatory-input close restrictions.
The body scrolls within the viewport while the header and footer remain visible.
Closing the modal restores focus to the control that opened it, including nested
confirmations.
Candidate details retain their full-height right panel through the shared modal's
layout props. The mobile navigation drawer and full-screen interview-availability
editor retain `Dialog` for their navigation/calendar-specific layout and portal
container requirements; their ordinary confirmations use `TalentCareerModal`.

새 UI의 button-shaped control에는 `MuteButton`만 쓴다. `Button`,
`IconButton`, `ActionButton`은 기존 화면 호환을 위한 legacy component로
취급하고 새 코드에서는 사용하지 않는다. 시각적 위계와 용도 차이는 별도
button component가 아니라 `MuteButton`의 `variant`와 `size`로 표현한다.

### `MuteButton`

`MuteButton`은 페이지의 main CTA부터 toolbar, modal footer, inline action,
아이콘 전용 control, 목록에서 반복되는 action까지 모든 일반 버튼에 쓰는
기본 component다.

다음 상황에서는 `MuteButton`을 우선한다.

- 페이지나 form의 main CTA
- 상단 문의, 설정처럼 작지만 resting surface가 필요한 아이콘 control
- `View CV`, 수정, 뒤로, 닫기처럼 본문 흐름을 보조하는 짧은 action
- 복사, 공유, 재시도, 더 보기처럼 반복되는 modal/panel action
- 긴 목록에서 반복되거나 active 상태가 필요한 action
- 링크 추가/삭제, 필터 초기화, 취소처럼 main CTA보다 한 단계 낮은 control
- 저장, 확인, 삭제처럼 명확한 결과를 만드는 action

다음 상황에서는 사용하지 않는다.

- 선택 가능한 카드 전체: `CardButton`
- button이 아닌 form field, menu, tab, switch: 각 용도에 맞는 shared UI
  component

Variants:

| Variant | Use |
| --- | --- |
| `default` | 흰 floating surface, 기본 border와 shadow가 필요한 일반 neutral action |
| `transparent` | resting surface 없이 hover/active에서만 반응하는 수정, 뒤로, 닫기, inline action |
| `neutral` | 약한 fill이 필요한 filter, toggle, grouped 또는 repeated action |
| `dark` | 가장 높은 대비가 필요한 main CTA나 저장/확인 action |
| `primary` | 브랜드 강조가 필요한 main CTA, 복사, 초대 action. 한 scope에 남발하지 않는다 |
| `positive` | 수락, 연결, 완료처럼 명확한 긍정 action |
| `critical` | 거절처럼 명확한 부정 action. 삭제처럼 destructive한 flow에는 `warn`을 우선한다 |
| `warn` | 삭제, 탈퇴처럼 destructive flow에 진입하거나 이를 확정하는 action |

Sizes:

| Size | Use |
| --- | --- |
| `sm` | 아주 작은 toolbar, filter clear, 밀도가 높은 icon control |
| `md` | 기본값. 상단 icon, 수정, 추가, 복사 등 대부분의 compact action |
| `lg` | main CTA, modal footer, 모바일 touch target, 중요한 action |

`MuteButton`은 children을 보고 padding을 자동 조정한다.

- 아이콘만 있으면 size의 기본 horizontal/vertical padding을 유지한다.
- 텍스트가 있으면 horizontal padding을 늘린다.
- 텍스트만 있으면 vertical padding을 줄여 과하게 높아지지 않게 한다.
- 아이콘과 텍스트가 함께 있으면 size의 기본 vertical padding을 유지한다.
- 기본 높이는 intrinsic height다. 부모 flex의 stretch 때문에 높이가
  달라지지 않는다.

호출부에서 이 규칙을 다시 구현하지 않는다. 일반 사용에서는 padding,
height, background, border를 `className`으로 덮지 말고 `variant`와 `size`를
선택한다. `w-full`, `flex-1`, 위치, 반응형 정렬처럼 레이아웃에만 관련된
class는 허용한다.

```tsx
// 페이지의 main CTA
<MuteButton variant="primary" size="lg">저장</MuteButton>

// 기본 아이콘 control
<MuteButton aria-label="설정">
  <Settings className="h-4 w-4" />
</MuteButton>

// 표면이 없는 inline action
<MuteButton variant="transparent">
  <Pencil className="h-4 w-4" />
  수정하기
</MuteButton>

// modal footer의 텍스트 전용 action
<MuteButton size="lg">닫기</MuteButton>

// 반복되는 선택 action
<MuteButton variant={selected ? "neutral" : "transparent"} aria-pressed={selected}>
  후보자 보기
</MuteButton>

// destructive action
<MuteButton variant="warn">
  <Trash2 className="h-4 w-4" />
  회원 탈퇴
</MuteButton>
```

Do not add a new button color variant for a page-specific case. Use `className` only when preserving an existing layout during migration, and keep the color tokens from this document.

## Migration Checklist

When touching old UI:

1. Replace `paper` and `layer-*` with `bg-bg-floating`, `bg-bg-default`, `bg-bg-basement`, or `bg-bg-weak`.
2. Replace `fg-*` with `neutral-primary`, `neutral-muted`, `neutral-soft`, `neutral-placeholder`, or `neutral-disabled`.
3. Replace `stroke-*` with `neutral-1000-a05`, `neutral-1000-a10`, `neutral-400`, or `neutral-800`.
4. Replace `status-*` with `positive/info/action/critical` and their `*-faded` backgrounds. Remember that `info` is yellow and `action` is blue.
5. Replace `gray-*` design aliases with `neutral-*` or `black`.
6. Prefer `MuteButton`, `CardButton`, `Badge`, `Input`, `Select`, `Tabs`, and `Text` over local one-off components. Replace touched `Button`, `IconButton`, and `ActionButton` usages with `MuteButton` when practical.
7. Replace touched `TextField` usages with an external label/message and `Input` or `Textarea`.

## GTM spreadsheet workspace

`/ops/gtm`은 사용자 요청에 따라 흰 배경, 확실한 셀 경계선, 밀도 높은 시트 형태를
사용한다. 기존 Ops의 카드·배경·최대 너비를 적용하지 않는다. Ops 인증과 상단
탭은 `OpsShell spreadsheet`를 통해 재사용한다.

- 표 조작은 `src/components/ui/data-grid/DataGrid.tsx`와 CSS module을 재사용한다.
  헤더 드래그/너비, 행 높이, 키보드 편집, 한글 조합, 셀 색상은 이 컴포넌트가 소유한다.
- 컬럼 구성은 props로 전달하며 화면별 컬럼 배열을 컴포넌트에 하드코딩하지 않는다.
- GTM의 원본 선택·연결 컬럼·저장·권한은 `src/lib/gtm/`와 workspace에서 연결한다.
- dialog 인프라는 기존 `Dialog`를 사용한다. 시트 전용 흰 배경과 선명한 border는
  이 workspace의 명시적인 디자인 예외다.

GTM의 행 상세는 `RecordWorkspace`의 탭 구성과 `RecordField`, `CollectionEditor`를
재사용한다. 반복 연락처/할 일/지급/파일 계약은 API 메타데이터가 제공하고, 연결 기록은
실제 FK를 따른다. 외부 발송의 정확한 원문 검토는 `OutreachReviewDialog`가 소유한다.

기록 상세와 발송본 검토는 오른쪽에서 열리는 흰색 패널로 표시한다. 기존 Dialog의
focus trap/ESC/overlay를 재사용하되 가운데 정렬 translate를 해제한다. reduced-motion이면
진입 애니메이션을 끈다. 크리에이터는 대화·메일과 콘텐츠 탭을 먼저 보여준다.

메일 편집은 `EmailBody`가 기존 Tiptap `MarkdownRichTextEditor`의 `contentFormat="html"`
모드를 사용한다. 상단 고정 서식 바에 제목·굵게·밑줄·목록·링크를 제공한다. 기존 문서의
기본 Markdown 직렬화는 바꾸지 않는다. 보낸 HTML 미리보기는 sandbox iframe으로 격리한다.

### Free 연결 대기

Free와 슬롯 배정 Role은 같은 연결 대기 목록·카드·상세와 빈 상태를 사용한다. 슬롯 여부로 후보를 숨기거나 잠금·구매 gate를 표시하지 않는다. 읽기 화면은 결제 조회 성공을 기다리지 않는다. Intro 잔액은 실제 요청·연결 수락 경계에서 확인한다.

### Checkbox and modal select

Shared `Checkbox` sizes are 16/20/24px (small/medium/large), with `rounded-xs` and a centered 14px check/indeterminate graphic. Keep the native input's keyboard and label behavior.
Career uses `--checkbox-border-width: 1px` and `--checkbox-border-color: #000` for the default unchecked border, while checked, indeterminate, error and disabled states retain their own colors.
`TalentCareerModal` supplies `FloatingPortalContainer` to shared Base UI `SelectContent` so dropdown focus stays inside the Radix modal. Use `Select`'s `items` for dynamically loaded value labels.

Org candidate progress uses `ProgressFeed` with `icon="harper"` for Harper-authored introduction and follow-up events. It renders the decorative `/svgs/face.svg`; localized event copy is selected by `kind` in `harperProgressPresentation.ts`, including other-role history.

Home의 `OrgHomeFeed`는 후보자와의 진행에서 달라진 일을 날짜별 행으로 보여준다.
Home 왼쪽 영역은 제목·탭·Role 목록·남은 높이를 모두 `bg-bg-weak`로 채운다.
선택한 행은 밝은 표면으로 구분하고 오른쪽 후보자 정보와 소식은 기본 배경을 유지한다.
Role 필터는 항상 `All`로 시작하고 최초 선택도 `All`이다. 모바일 피드는 `All` 소식을 바로 열고,
`목록`을 눌렀을 때만 세로 Role 목록을 보여준다. Role을 선택하면 해당 소식 화면으로 들어간다.
모바일 Home 제목·인박스/피드 탭은 각 목록 또는 소식과 같은 영역에서 함께 스크롤된다.
Home의 모바일 메뉴 버튼도 각 화면의 스크롤 영역 맨 위에 두고 함께 스크롤한다. 별도 fixed 메뉴와 상단 예약 여백은 두지 않는다.
모바일 후보자 검토는 별도 바깥 헤더 없이 기존 `OrgCandidateReview` 안의 compact sticky 헤더를 쓴다.
목록 버튼·Role 이름·오른쪽 끝 후보 이동을 한 줄에 두며, 후보자 정보 내부 레이아웃은 유지한다.
목록·Role 이름·버튼을 감싸는 sticky 헤더는 위쪽의 완전한 흰색(100%)에서 아래쪽의 완전 투명으로 자연스럽게 이어지는 세로 gradient를 쓴다. Backdrop blur는 적용하지 않으며 개별 버튼의 기존 표면은 유지한다.
제목에는 Role 이름을 먼저 붙이고 후보자와 발생한 일을 이어서 표시한다.
상대 시각은 제목 줄 오른쪽 끝에 두고, 본문에는 실제 전달된 메시지 미리보기 또는 확정된 인터뷰 일정을 둔다.
얇은 구분선과 hover를 사용하고 전체 목록을 별도 카드로 감싸지 않는다. 검색은 후보자·Role·내용,
유형 필터는 Intro·메시지·인터뷰를 대상으로 한다. 행을 누르면 기존 후보자 상세와 피드를 열고,
닫으면 Role·검색·유형 선택을 유지한다. 읽음 상태나 필요한 액션을 기록 없이 추정하지 않는다.
소식은 `useInfiniteQuery`와 서버 커서로 30개씩 불러오고 목록 끝에서 이전 소식을 자동으로 이어 붙인다.
검색과 유형 필터는 로드된 행에만 적용하지 않고 접근 가능한 전체 기록에 서버에서 적용한다.
Role·검색·유형이 바뀌면 첫 페이지부터 다시 조회하며, 추가 로딩 실패 시 기존 행을 유지하고 재시도할 수 있다.

Org Intro follow-up guidance is derived once per Intro request from `company_talent_followups` through `automaticFollowupFeed.ts`. Automatic initial schedule/date-anchor progress is omitted from the user feed; explicit scheduling changes and delivery receipts remain separate events.

Ops 회사 화면은 `CompanyAnalytics`를 전체·회사별 통계에 재사용한다. 회사 목록은
카드 없이 가로 행과 얇은 구분선으로 구성하고, 팀원·역할·지표를 같은 상세 화면에
배치한다. `CompanyConversationsTab`은 공통 `Dialog`의 오른쪽 패널 구성을 재사용한다.
데스크톱에서는 대화를 유지한 채 옆에 스레드를 열고, 좁은 화면에서는 스레드만 표시한다.
`CompanyConversationHistory`는 원문 순서의 대화 목록, 선택한 스레드, 이전 메시지 로딩과
스크롤 위치를 관리한다. `CompanyConversationMessage`는 `MarkdownView`, 작은 Harper 얼굴,
연속 작성자 묶음과 날짜 구분을 공유한다. 저장된 정보만 표시하며 발송 UI는 두지 않는다.

### 후보자 Role 이동

`OrgCandidateRoleMoveDialog`는 후보자 상세의 `TalentDetailPager` 오른쪽 아이콘에서 연다.
`TalentCareerModal` 안에서 공통 `Select`로 목적지 Role·단계를 고른다.
Accept Intro와 같은 헤더·본문·하단 여백 및 공통 `Radio` 두 행을 사용한다.
“Harper가 물어보기”는 수락 후 자동 이동을 요청하고, “직접 대화했어요”를 선택하면
이동 버튼으로 바로 처리한다. 별도 동의 체크나 추가 확인 화면은 두지 않는다.
제안 전 후보에는 방법 선택이 없으며, 답변 대기 중에는 이동 불가 사유만 표시한다.
연결 대기는 이동 후에도 연결 대기이며, 파이프라인 후보만 목적지 단계를 선택한다.

### Role 시작의 슬롯 배정 안내

실제 Role 활성화 뒤 슬롯 배정을 확인한 안내는 공통 `ToastProvider`의 `dark` variant를 사용한다. 배경과 테두리는 검은색(`bg-black border-black`), 글자는 흰색(`text-white`)이며 기존 토스트의 위치·접근성 처리를 재사용한다. 역할 작성이나 채용 시작 온보딩 진입에는 표시하지 않는다.

토스트의 `actions`(되돌리기, 저장한 기회 보기 등)는 메시지 오른쪽에 밑줄 없는 둥근 글자 버튼으로 붙는다. hover와 누름은 글자색을 옅게 깐 배경(`bg-current/10`, `/15`)으로 보여 variant마다 따로 칠하지 않는다.

후보자 검토의 모바일 헤더는 후보 이동(`1 / N`)과 Save·Pass·주요 액션을 같은 줄에 두고, Role 이동은 다음 줄에 둔다. 긴 프로필 URL은 원문과 링크를 유지하면서 `overflow-wrap: anywhere`로 줄바꿈해 본문에 가로 스크롤이 생기지 않게 한다.

Career `suggest_form`은 함께 검토할 입력을 `kind=form`으로, 하나씩 진행할 일을 `kind=suggestion`의 `type=action` 항목으로 저장한다.
assistant 본문의 form 참조가 저장된 내용을 표시한다. 항목별 요청이 저장되면 왼쪽 체크박스에 `bg-action` 배경과 흰 체크를 표시하고, 항목명에는 연한 글자색과 취소선을 적용한다. 오른쪽 버튼 자리에는 ‘완료’를 표시한다. 남은 행의 버튼은 그대로 사용할 수 있다.
선택지·동의·문서 revision은 폼의 원본과 사용자가 보낸 값으로 유지한다. 여러 폼의 응답은
하나의 user 메시지로 저장하며 각 폼의 정확한 revision과 응답 원본을 함께 보존한다.
서버에서 계속 실행되는 요청도 타임라인의 기존 Thinking·Working 표시를 사용한다.
진행 표시는 입력 잠금과 분리하며, 각 invocation의 공개 도구 로그를 같은 `ChatThinkingLogPanel`로 보여준다.
답변 대기 폼만 남으면 실행 표시를 끈다. 입력창 위에는 진행 문구 대신 지원 진행 패널(`CareerApplicationProgressPanel`) 하나만 둔다. 대신 맡은 지원이 하나라도 있을 때만 보이고, 기본은 한 줄로 접혀 있다: `지원 3건 · 제출 1 · 답 필요 1 · 진행 중 1`과 `펼치기`. 사람이 할 일인 `답 필요`만 `bg-action-faded`/`text-action`으로 강조하고 나머지 수는 조용한 회색이다. 펼치면 공고마다 한 줄(이름, 3칸 막대, 상태 한 줄, 할 일이 있으면 `답하기`)이고, 줄을 누르면 그 공고의 3단계(지원서 준비 · 내 확인 · 제출, 12/1부터 확인은 한 번)가 공고 페이지 진행 상자(`OneScreenProgressBox`)와 같은 모양으로 열린다. 로그인·메일 인증 코드·새 질문·다시 시도는 큰 단계 아래 들여 쓴 작은 줄이라 진행률이 뒤로 가지 않는다. 펼친 내용은 최대 높이 안에서 따로 스크롤해 모바일에서도 채팅을 가리지 않는다. 설명 문장은 더 붙이지 않는다. 단계는 Harper의 말이 아니라 기록(폼, 브라우저 실행, 제출 영수증)으로 계산하므로 답이 흘러나오는 동안에도 보인다. `답하기`는 대화 속 그 폼으로 이동하고, 폼이 지금 화면에 없으면 버튼을 두지 않는다. 진행 중 점의 깜빡임은 동작 줄이기 설정에서 멈춘다. 11/26 사용자 결정: 제출되기 전까지 지원이 어디쯤인지 볼 수 없는 것이 후보 쪽 가장 큰 문제였고, 이 패널이 `답 기다리는 지원 N개` 칩을 대신한다.

### Career conversation version preview

Career Dev Controls의 기존 “Harper 메시지 스타일” 자리는 “Career 버전” 두 선택지로 바뀐다.
1은 기존 텍스트 UI에 친근한 해요체를 사용하고, 2는 친근하고 간결한 텍스트 대화와 버블 UI를 함께 선택한다.
버전 1에는 분량 축소나 버블 분할 지침을 추가하지 않는다. 데스크톱 버전 1의 복사·삭제·시간은
메시지의 본문·브라우저·공고·문서 등 모든 콘텐츠 다음에 일반 흐름의 footer로 둔다.
hover/focus 전에도 높이를 차지하고 opacity만 전환하여 콘텐츠와 겹치거나 다음 메시지를 덮지 않는다.
서버 저장 전의 임시 메시지에도 같은 footer 높이를 확보한다. 접수 대기와 실행 시작은 같은
진행 패널·화자 간격을 사용하여 Thinking의 위치가 바뀌지 않게 한다.
사용자 메시지는 오른쪽, Harper 메시지는 왼쪽에 정렬한다. 버전 2는 우클릭 메뉴를 유지한다.
일반 텍스트 대화의 버전 1은 중간 발화와 공개 도구 로그를 발생 순서대로 Working 안에 표시한다.
중간 발화는 기존 본문 디자인을 유지하며 완료 후에도 접힌 Worked 안에 남는다.
`career_turn_activity`는 화면 기록이고 모델 이력·요약에서 제외한다. 최종 답변은 새 chat 행으로
저장하되 화면에서는 같은 실행 식별자로 묶고, 도중에 사용자 메시지가 들어오면 그 시점을 경계로 나눈다.
경계 이전의 발화·작업 기록은 위에 남기고 이후 기록·카드·최종 답변은 사용자 메시지 아래에 표시한다.
공개 이벤트와 스트리밍 조각의 발생 시각을 저장해 새로고침에도 경계를 유지한다. 과거 시각 없는 로그는 원래 작업 위치에 보존한다. 선택적 위임의 공개 도구 로그는
위임을 시작한 답변의 Working에 붙이고, 위임 결과는 원래 대화가 설명한다. 위임 실행이 별도 채팅 답변을 만들지 않는다.
브라우저·질문/제안 카드는 해당 실행의 Working/Worked와 최종 답변 사이에 처음 표시된 순서로 둔다.
카드의 저장된 ID와 동작은 유지하고, 복사·삭제·시간은 묶인 최종 답변에 한 번만 표시한다.
로그 DOM은 접힌 동안에도 유지한다. invocation 상태와 완료 답변으로 중단/완료를 판정하여
늦은 활동 조회가 Working을 다시 켜지 않게 한다.
Working/Worked 시간은 저장된 실제 실행 시작·종료 시각을 사용하고 진행 중에는 초 단위로 갱신한다.
공개 작업 기록이 없으면 Thinking/Thought로 시간을 표시하고 빈 펼치기 버튼은 만들지 않는다.
빈 이벤트 배열은 기존 공개 로그를 가리지 않는다.
선택은 `useCareerWorkspaceUiStore`에 브라우저별로 저장하며, 서버가 dev 권한을 확인한 값만
해당 사용자 메시지 payload에 기록해 같은 turn의 재개에서도 유지한다. 별도 개발용 prompt
파일 override 선택 시 버전 1로 전환하며, 버전 선택 시 파일 override는 해제한다.

Floating Sky의 채팅 본문은 버전과 무관하게 최대 560px이며, 타임라인 컨테이너의 좌우 20px를 더한 너비는 토큰에서 계산한다. 버블 안쪽 padding은 유지한다.
채팅 내부 스크롤바는 공통 CSS에서 숨기며 터치·휠·키보드 스크롤은 유지한다.
이전 대화 더 보기 버튼은 상단 탐색 바로 아래에 고정하며 메시지 흐름 안에 자리를
차지하지 않는다.
데스크톱 타임라인의 `overflow-x-auto`/`overflow-x-scroll` 영역은 공통 CSS로 오른쪽
패널 아래까지 확장한다. 끝 padding을 확보해 마지막 항목도 패널 밖으로 스크롤할 수
있게 하며, 본문·입력창 너비와 모바일 콘텐츠 너비는 유지한다. 표는 열의 자연 너비로
가로 스크롤한다. 표의 글라스 표면은 안쪽 컨테이너가 실제 표 크기에 맞게 그리며,
마지막 열이 가려지지 않도록 확보한 바깥 스크롤 컨테이너의 끝 padding에는 배경을 그리지 않는다.
Harper 버블은 `--color-message-assistant`, 폼은 `career-glass career-work-surface`를 사용한다. 폼의 별도 세로 margin을
두지 않아 텍스트 메시지와 폼 사이에도 타임라인의 작성자별 간격을 그대로 적용한다.

`CareerMessageBubble`은 `[[bubble]]` 경계를 화면에서만 나눈다. `/career`의 채팅 요청은
`messageBubbles`를 보내고, 웹 채팅 본 답장의 채널 규칙(`career/events/channels.ts`)에
구분자가 하는 일이 들어간다. 위임 작업·정기 실행·메일·음성에는 들어가지 않는다.
Harper 버블은 줄이 일찍 바뀌면 가장 긴 줄 폭으로 좁아진다(`components/chat/useFitWidthToLines.ts`, 렌더와 채팅 폭 변화마다
다시 잰다). 카드·버튼·표·코드처럼 스스로 배치되는 것이 든 버블과 제안 답변이 든 버블은 원래 폭을 쓴다. 완성되지 않은
streaming 구간은 대기하고, 완성된 버블에 짧은 fade/slide 진입을 적용한다. `suggest_form`의
질문·제안 카드는 텍스트 버블 밖에 독립적으로 표시하며, 폼만 있는 메시지에는 빈 버블을 만들지 않는다. reduced-motion은
애니메이션을 끈다. 사용자 메시지의 원문은 유지하며, Harper 메시지 복사에서는 구분자를
문단 나눔으로 바꾼다. 두 버전 모두 연속한 같은 작성자의 메시지는 8px, 작성자가 바뀌면
20px 간격으로 표시한다. 타임라인이 간격을 소유하며 사용자 버블에는 추가 세로 margin을 두지 않는다. 온보딩·음성·예약
이메일의 LLM 지침은 이 일반 텍스트 대화 실험에 포함하지 않는다.


### Floating Sky 세부 상태 · 2026-11-05

- 표면·색·radius·blur·너비·전환 시간 정본은 `career-floating-sky.css`의 `--career-*`이다. 기존 공통 컴포넌트 토큰은 이 기초 값을 참조한다. 작은 예전 neutral utility도 Career 범위에서 cool gray로 연결한다.
- 드롭다운 항목의 hover·키보드 highlight는 `--color-menu-hover`의 어두운 반투명 배경을 공유한다.
- 입력을 기다리는 팔로업은 `CareerPendingActionContextCard`를 composer **위**의 `career-reply-slot`에 표시한다. `ChatComposerFrame.context`는 실제 첨부에 사용한다. 요청을 닫아도 초안을 지우지 않는다. 질문/지원 준비도 기존 폼을 위쪽에 두며, 입력 상태·제출 계약은 바꾸지 않는다.
- Cmd/Ctrl+Enter로 예약한 메시지는 `CareerQueuedMessageList`로 같은 `career-reply-slot`에 표시한다. 제목 없이 각 행 앞에 시계 아이콘만 둔다. 진행 중인 턴(중단 버튼이 보이는 동안)이 끝나면 하나씩 보내고, 각 행의 ✕로 보내기 전에 뺄 수 있다. 중단하면 함께 비운다.
- `CareerAnimatedRegion`은 기회 펼침과 위쪽 답변 카드의 높이 전환을 공유한다. 닫히는 DOM은 inert/aria-hidden 처리하고 Motion reduced-motion을 따른다. 일반 hover/focus/press는 CSS 시간 토큰을 쓴다. 새 modal infrastructure는 만들지 않는다.
- 기회 카드의 빠른 행동은 우측 하단에 배치하고 desktop hover/focus 때 표시한다. 터치에서는 바로 사용할 수 있다. 회사명 옆 20px 로고, 우측 지원 방식, 역할명, 근무 조건을 공통 `OpportunityCard`로 구성한다. 접힘은 투명하고 펼침에만 원본 글라스 표면을 적용한다. 자료·문서·통화 기록·브라우저 작업·관심 회사·지원 준비 표면은 같은 글라스 계열을 쓴다.
- 업로드 label은 내부 native file input을 sr-only로 두어 키보드 접근을 유지한다. `CareerProfileSourceCard`와 업로드 카드의 focus-within ring은 바깥 표면에 표시한다.
- 팔로업·기회 목록은 `--career-panel-width`를 공유하고, 768–1023px에서는 `--career-panel-width-compact`를 쓴다. 1024px 이상에서 내 기회 상세 패널은 가용 너비의 50%, 최대 660px까지 펼쳐진다. 원본의 Apple/system font와 ink/secondary/soft 세 색을 유지한다. 새 기회는 internal의 “답이 필요해요”와 external의 “직접 지원” 섹션으로 나누고, 각 섹션 안에서 최신 추천 순서로 나열한다. “답이 필요해요” 아래에는 추천 응답 안내를 표시하며 빈 섹션은 숨긴다.
- 모바일 상단 탐색은 흰색→투명 gradient overlay다. 홈·채팅·기회 스크롤 영역은 화면 위에서 시작하고 첫 내용에만 top padding을 둔다. 제목·서브 탭·본문이 상단 뒤로 지나가며 safe area와 키보드 focus scroll-padding을 보존한다.
- 모바일 홈·채팅·기회 본문을 좌우로 밀면 이웃 화면이 손가락을 따라온다. 화면 폭의 40%를 밀거나 36px 이상 빠르게 밀면 탭을 옮긴다. 할 일·기회 카드의 자체 제스처, 가로 스크롤 영역, 세로 스크롤, 화면 가장자리의 시스템 제스처가 우선한다. 입력창은 홈과 채팅이 공유하며 기회 상세에서는 화면을 밀어 탭을 바꾸지 않는다.
- 데스크톱의 채팅과 오른쪽 패널도 스크롤 영역이 화면 위에서 시작한다. 첫 내용의 top padding과 focus scroll-padding을 유지하고, workspace 전체 너비의 단일 gradient·blur overlay로 패널 사이와 바깥 여백까지 덮는다. 효과는 위에서부터 옅어져 높이의 80%에서 완전히 투명해지며, overlay는 포인터 입력을 가로채지 않는다.

### Onboarding 기능 안내

`common/onboarding/OnboardingGuide.tsx`의 `OnboardingGuideHeader`와
`OnboardingGuideBody`는 회사·Career 온보딩에서 공유하는 아이콘·제목·설명 세로 목록이다.
Career 문구는 `CareerOnboardingGuide.tsx`에서 관리하며 `/career/onboarding-preview`가 같은 컴포넌트를 렌더링한다.
항목 아이콘은 lucide 컴포넌트나 `@hugeicons/core-free-icons`의 아이콘을 그대로 넘긴다. Career는 Hugeicons를 쓴다.
미리보기는 로컬에서 로그인 없이 열리며 운영에서는 기존 Career dev 권한을 사용한다.


### 회사 화면의 Floating Sky · 2026-11-06

- 회사 워크스페이스(`OrgWorkspaceApp`과 로딩 화면)는 `data-harper-theme="sky"`와 `career-sky-canvas`로 후보 쪽 테마를 켠다. `career-floating-sky.css`의 테마 선택자는 `:is([data-career-theme="sky"], [data-harper-theme="sky"])`(루트는 `:has(…, …)`)로 두 속성을 함께 받는다. 명시도가 같아서 Career 화면은 그대로다. 끄는 곳은 `src/lib/org/theme.ts` 한 곳이다.
- 회사 화면은 Career의 틀·카드·pill 클래스를 그대로 쓴다: `career-workspace`, `career-topbar`, `career-top-tabs`, `career-nav-count`, `career-chat-column`, `career-right-column`, `career-right-scroll`, `career-panel-heading`, `career-followup-card`, `career-content-heading`, `career-opportunity-card`. 회사에만 필요한 배치는 `src/styles/org-floating-sky.css`에 두고, 선택자는 모두 `.org-*`, `[data-org-*]`, `[data-harper-theme]` 아래에 둔다(`src/styles/orgSkyTheme.test.ts`).
- 등록된 역할 화면(`OrgRoleScreen`)은 `CareerWorkspaceScreen`과 같은 틀이다. 왼쪽은 그 역할의 Harper 채팅, 가운데 `채팅 | 후보 N` pill은 오른쪽 칸만 바꾸고, 오른쪽 칸은 따로 스크롤한다. 채팅 쪽 오른쪽 칸은 할 일(`OrgTodoList variant="cards"`)이고, 채팅이 중심이 되게 작게 둔다: 결정할 것·막힌 것만 후보 쪽 팔로업 카드(문장 제목, 누가 기다리는지 한 줄, 화살표 달린 다음 행동, 괜찮아요·읽음 같은 조용한 답)이고, Harper가 하는 중·예정·알림은 다음 일정처럼 아이콘 한 줄 행(`OrgTodoCompactRow`, 예정은 날짜 줄이 위), Harper 제안은 첫 하나만 보이고 나머지는 `N개 더 보기`(`OrgTodoFoldedRows`)다. 파이프라인 요약·후보 더 찾기는 Harper 제안(오고 가는 것)과 따로, 할 일 맨 아래 고정 줄 `요청하기`의 작은 칩(`OrgTodoShortcutChips`, 후보 쪽 `기회 더 찾아줘`처럼)이다. 입력창 위에는 칩을 두지 않는다. 누르면 그 요청이 채팅으로 간다. 후보 쪽은 하위 탭(연결을 기다리는 후보 · 연결을 요청할 후보 · 외부 후보 · 저장 · 파이프라인)과 펼침 카드다. 앞의 두 탭 숫자는 결정을 기다리는 사람이라 `Badge variant="count"`(`orgDecisionTabCount`)로 채우고, 선택된 어두운 탭 위에서는 pill의 `career-nav-count`처럼 밝게 바뀐다(`.org-tab-count`). 분할 화면의 파이프라인은 전체 화면 보드와 같은 단계·순서(`orgPipelineColumns`)를 0명인 단계까지 머리글과 숫자로 보여 주고, 진행 종료까지 모든 사람을 접지 않고 보여 준다(예전 `pipelineStage=closed` 링크도 여기로 온다). 카드의 전체 프로필은 회원 후보든 외부 후보든 시트를 띄우지 않고 그 칸 안, 탭 아래에서 목록 자리에 연다(`OrgCandidateInPlace`, 칸 크기는 그대로, 전체 화면과 같은 검토 머리·본문, 이전/다음, 뒤로 가면 목록이 있던 자리로). 채팅·할 일 속 후보 링크처럼 후보 칸 밖에서 연 사람만 화면 위에 시트로 뜬다. 역할 정보·설정은 머리 오른쪽 버튼으로 오른쪽 칸에 연다. 1024px 미만은 한 칸이고 pill이 채팅과 오른쪽 칸을 오가며, 할 일은 입력창 위 칩으로 남는다(열면 맨 아래가 `요청하기`, 누르면 닫히고 채팅이 보인다).
- 후보 카드(`OrgRoleCandidateCard`)는 `OpportunityCard`처럼 접힘은 투명, 펼침은 글라스다. 펼치면 한 줄 요약 → Harper 메모 → 확인할 기준 → 결정 버튼과 연결 문구 순서다. 결정은 `OrgRoleTalentBoard`의 `card="expandable"`·`renderLayout`으로 기존 흐름(대화상자, 넘김 사유, 연결 요청)을 그대로 쓴다.
- 회사 설정·역할 정보의 `OrgSection`은 sky 테마에서 글라스 카드로 보인다(`data-org-section`).
- 전체 화면(`OrgRoleCandidatesPanel`의 `wide`)은 분할 화면과 같은 하위 탭을 쓰고, 탭을 바꿔도 전체 화면에 머문다. 정렬 · 보기 방식 · 탐색 기록은 그 탭 줄 끝에 글자와 함께 둔다. 외부 후보는 그리드 · 리스트이고 그 상세는 회원 후보처럼 목록 자리에 같은 검토 머리(`OrgCandidateReviewHeader`: 돌아가기 · 이전/다음 · 오른쪽 결정, 외부 후보의 결정은 `actions`)와 본문으로 연다. 진행 종료는 따로 탭이 아니라 파이프라인 보드의 마지막 칸이고 접지 않는다. `분할 화면` 버튼은 `전체 화면` 버튼 자리 그대로다.
- 홈(`OrgHomeScreen`)은 같은 머리·pill을 쓰지만 채팅도 후보 목록도 없다(둘 다 역할마다). 가운데 `소식 | 역할` pill이고, 그냥 홈 주소는 소식이다. 소식은 1024px 이상에서 왼쪽 칸(채팅이 있던 자리, 전체 너비, 유리 없이 하늘 배경: `.org-home-main`)에 활동 피드, 오른쪽 패널에 할 일을 둔다. 역할은 패널 없이 전체 너비 한 칸(`data-org-home-solo`)에 역할마다 카드 하나(`OrgAllRolesOverview embedded`)다: 이름·상태·메타 칩 아래 숫자 한 줄에 연결을 기다리는 후보 · 연결을 요청할 후보(누르면 그 역할의 그 목록), 그다음 제목 없이 파이프라인 단계(누르면 그 역할의 파이프라인)를 둔다. `Harper가 확인 중`(후보가 수락했고 Harper가 아직 넘기지 않은 사람)은 회사에 숫자로도 보이지 않는다: 홈 카드와 역할 후보 목록(분할·전체 화면) 모두. Harper 계정에서만 단계 칸으로 보인다(`InternalOnlySurface`). 예전 역할 페이지의 전체·진행 종료 칸과 할 일의 역할 현황은 이 카드 하나로 합쳤다. 맨 위 같은 역할 필터(`OrgHomeRoleFilter`, URL `roleId`)가 소식·그 옆 할 일·역할을 함께 좁히고, pill을 바꿔도 유지된다. 사람(소식 항목, Slack·메일의 후보 링크)은 시트 없이 왼쪽 칸 안에서 연다(`OrgCandidateInPlace`, 소식은 숨겼다가 뒤로 가면 있던 자리로). 1024px 아래는 한 칸이고 소식의 할 일은 머리 버튼으로 연다(돌아가기 버튼, 역할에는 없음). 할 일은 후보 쪽 패널을 회사용으로 옮긴 것이다: 결정할 것(지금 팔로업: 할 일과 막힌 것, 역할 이름을 단 큰 카드, 유일한 큰 카드) → Harper가 할 수 있는 일 · 알림(역할 화면과 같은 이름, Harper 제안과 알림을 따로, `역할 · 언제 · 출처` meta 줄의 한 줄 행, 첫 하나만 보이고 나머지는 `N개 더 보기`) → Harper가 하는 중 · 예정(한 줄 행). 사이드바에는 역할 항목이 없고, `/org/jobs`(모든 역할)와 `/org/inbox`는 홈 역할로 보낸다. 예전 홈 링크(`?tab=feed`, `feedRole`, `?tab=chat`은 할 일, 예전 후보 `?tab=candidates`·`?queue=`·`?inboxStage=`는 그 역할로 좁힌 역할)는 `src/lib/org/homeScreen.ts`가 받는다.

- 역할 채팅은 Career처럼 스크롤 영역이 화면 위에서 시작한다. 첫 내용과 키보드 포커스에만 공통 상단 여백을 두고, 스크롤한 대화는 상단 탐색의 그라데이션 뒤로 지나간다.
- 회사 사이드바는 회사명 오른쪽 버튼으로 접고 펼친다. 접히면 72px 너비에 메뉴 아이콘과 최근 역할의 상태 색상 원을 남기며, 역할명은 hover·키보드 focus 툴팁으로 표시한다. 데스크톱 역할 화면에서 후보 상세를 열면 자동으로 접히고, 사용자가 다시 펼칠 수 있다.

기회 카드의 요약은 `company_roles.summary[locale].content`를 전달하는 `roleSummary`를 사용한다.
추천 시 작성한 설명·적합성 의견은 `Harper 메모`에 따로 표시한다. 미확인 점은 `bg-action`,
회사 팔로우 버튼은 팔로잉 중 `bg-action`, 팔로우 전 검정 배경과 흰 글자로 표시한다.
Markdown 표의 셀은 긴 링크를 포함해 줄바꿈하고 너비를 제한하며, 표 전체는 가로 스크롤을 유지한다.
Base UI Select의 modal 내부 portal host는 flex 레이아웃 밖에 고정한다. 모달 본문만 스크롤하고
panel은 popup이 경계 밖으로 표시될 수 있게 해 언어 선택이 옆 공백을 만들거나 잘리지 않게 한다.

### Career 디자인 · Muse 기반 · 2026-12-13, 12-22부터 하나뿐인 디자인

**기본값의 출처(2026-12-22)**: 아래 값은 사용자가 확정한 새 화면 시안의 피드 화면에서 가져왔다. 화면마다 숫자를 다시 적지 않고 정본 한 곳을 고친다.

| 무엇 | 기본값 | 정본 |
| --- | --- | --- |
| 글꼴 | Pretendard. 못 불러오는 동안만 기기 글꼴 | `career-dots.css` `--career-font-family` |
| 읽는 글 | 15/22 400, 설명 14/22 400 보조색 | `DotsText` `body-line` · `description` |
| 화면 이름 | 28/36 500, 자간 -0.6px | `DotsText` `page-title` |
| 묶음 이름 | 15/22 600 | `DotsText` `list-heading` |
| 항목 제목 | 17/24 500, 자간 -0.1px | `DotsText` `title` |
| 항목의 사실 줄 | 14/22 500. 조건은 진한 글자색, 회사 · 종류는 보조색 | `DotsFeed.tsx` `DotsFacts` · `DotsFact` |
| 글자색 | 진한 #111112, 보조 `rgb(0 4 9 / .62)`, 더 연한 `rgb(0 7 17 / .55)`, 글자로 쓰는 파랑 #0064d4 | `career-dots.css` |
| 버튼 | 높이 32px, 좌우 13px, 13px 500, 자간 -0.1px. 검정 #111112(hover #333335), 회색 #e9eaeb(hover #dfe0e2), 흰색은 9% 테두리(hover #f6f6f7), 글자만 있는 버튼은 보조색(hover 진한 색) | `dotsStyles.ts` `dotsButton`. 공용 `MuteButton`은 `career-dots.css`의 `--color-button*` · `--font-weight-button` |
| 칩 | 높이 32px, 좌우 13px, 13px 500, 간격 8px. 꺼짐은 흰 바탕에 9% 테두리, 켜짐은 검정에 흰 글자 | `dotsStyles.ts` `dotsChip`(`DotsPillTabs`도 이 모양) |
| 세그먼트 | 트랙 #f3f4f5 여백 3px, 칸 높이 30px, 좌우 12px, 14px 600 | `CareerDotsControls.tsx` `SEGMENT` |
| 아이콘 | 레일 24px, 버튼 20px, 글 옆 16px. 선 1.6 | `DotsIcon.tsx` |
| 레일 | 폭 72px, 타일 44px 원형, 간격 8px, 위에서 72px부터. 선택 · hover 5% | `CareerDotsRail.tsx` |
| 간격 | 항목 사이 40px, 로고와 글 14px, 제목 아래 3px, 이유 위 6px, 답 줄 위 14px | `DotsFeed.tsx` |
| 선 | 검정 7%, 버튼 · 칩 테두리 9% | `career-dots.css` |
| 휴대폰 | 글자 크기는 그대로, 누르는 것은 높이 44px에 14px | `dotsStyles.ts` · `DotsFeed.tsx` |

`/career`의 하나뿐인 디자인이다. 2026-12-22까지는 테마 A(Floating Sky)와 나란히 있었고, 새 가입자의 절반이 A를 보는 A/B 시험을 했다. 사용자가 "디폴트 디자인은 무조건 B. Muse야. A는 이제 없애."라고 해서 A의 화면·고르는 버튼·시험 배정을 지웠다(지난 결과는 `/ops/debugging/ab-tests`에 남는다). 테마를 가르는 코드를 다시 만들지 않는다. 코드 이름은 그대로 `dots`이고, `CareerWorkspaceScreen`이 문서와 화면에 `data-career-skin="dots"`를 단다. `/org`가 쓰는 Floating Sky 위에 얹혀 있어 `data-career-theme="sky"`도 함께 있다. 기준은 muse.ai 데스크톱 앱이다. 모양은 muse.ai 화면을 그대로 따르고, 기능이 다른 부분만 우리 것으로 채운다. 모바일(767px 이하)도 같은 규칙을 따르고, 데스크톱과 다른 점은 아래 **모바일**에 적는다. 규칙은 모두 `[data-career-skin="dots"]` 아래에 둔다.

- **파일**: `career-dots.css`(토큰 · 패널 바 · 레이아웃 · 공용 컨트롤), `career-dots-opportunities.css`(추천 · 진행 상황 · 기회 상세), `career-dots-documents.css`(자료). `_app.tsx`가 이 순서로 불러온다. 채팅(말풍선 · 메시지 메뉴 · 반응 · 답장 · 입력창 위 인용 · 폼 패널)은 CSS 파일 없이 각 컴포넌트의 Tailwind 클래스로 그리고, 여러 컴포넌트가 함께 그리는 부분의 클래스는 `dots/dotsChat.ts`의 `DOTS_CHAT`에 있다. 레일(`CareerDotsRail.tsx`), 채팅 머리(`CareerDotsChatHeader.tsx`), Harper 패널(`CareerDotsHarperPanel.tsx`, `harper/HarperHeader.tsx`, `harper/HarperRows.tsx`)은 CSS 파일 없이 tsx의 Tailwind 클래스로 그린다(12/17 사용자 요청: 코드에서 바로 고칠 수 있게). 토큰은 `career-dots-tailwind.css`가 Tailwind 이름으로 잇는다(`text-dots-ink`, `bg-dots-wash`, `border-dots-border`, `ease-dots`, `font-dots-medium`, `animate-dots-pop` 등). 값은 그대로 `career-dots.css`에 있다. 공용 CSS 클래스(`career-floating-sky.css`의 `.career-appointments` 등)는 layer 밖이라 Tailwind 유틸보다 강하므로, 같은 속성을 덮을 때는 `!`를 붙인다. Floating Sky의 glass 한 벌(흰 그라데이션 · 그림자 · 18px 모서리 · 테두리 없음 · 뒤 블러)은 `glass-card` 클래스다.
- **토큰**: 글자 `--career-dots-ink`(#111112) · `-secondary` · `-tertiary`, 면 `-fill`(5%) · `-fill-hover`(7.5%) · `-fill-strong`(10%), 선 `-border`(6%, 12/17 10%에서 연하게), 쉬는 아이콘 `-icon`(진한 글자색 85%), 바탕 `-page`(#fcfcfc) · `-wash`(#f3f4f5), 강조 `-blue`(#0088ff) · `-attention`(#fa6400) · `-positive`. 그림자는 `--career-dots-elevation-1` · `-elevation` · `-elevation-3` 셋이다. 화면마다 색이나 그림자를 새로 만들지 않는다.
- **모션**: CSS는 `--career-dots-fast`(120ms) · `-base`(200ms) · `-slow`(240ms)와 `--career-dots-ease`, 열 여닫기는 `--career-dots-layout`(220ms) · `-layout-ease`, `motion/react`는 `dots/motion.ts`의 `dotsEnter` · `dotsMove` · `dotsPop` · `dotsRise` · `dotsCollapse` · `dotsMenu`를 쓴다. duration과 easing을 화면마다 적지 않는다.
- **틀**: `data-career-layout`은 `chat`(채팅만) · `panel`(패널이 화면 전체) · `split`(나란히) · `aside`(오른쪽 좁은 칸)이다. 레일에서 고른 화면은 `panel`로, 채팅 안에서 연 화면은 `split`으로 열린다. 주소로 바로 들어온 화면은 `panel`이고, 주소에 `start=chat`이 있으면 `split`이다(PC에서 공고 카드로 가입한 직후. Harper의 첫 질문이 채팅에 온다). /career 홈(채팅 화면)과 Harper 패널은 `aside`로, 채팅 오른쪽 400px(`--career-dots-aside-width`) 고정 칸에 열린다. 홈 칸에는 할 일 목록(`CareerTasksPanel`, "지금 할 일")이 보인다. `aside`에는 폭 조절 손잡이와 채팅 여닫기 버튼이 없다. Harper 패널은 오른쪽 위 X(`CareerDotsAsideHeader`) 하나로 닫히고 홈으로 돌아간다. 패널 바 왼쪽 버튼이 채팅을 여닫는다. `CareerDotsPanelResizer`는 패널을 45% 아래로, 채팅을 360px 아래로 줄이지 않는다. 끌어서 오른쪽 끝 구간에 놓으면 패널이 닫혀 채팅만 남고, 왼쪽 끝 구간에 놓으면 채팅이 닫힌다. 나란히 열 때 기본 비율은 패널 60%·채팅 40%다. 끌어서 정한 비율은 `dotsPanelRatio`에 남지만, 혼자 보이던 화면 옆에 채팅을 새로 열면 기본 폭으로 돌아간다. 열이 열리고 닫히는 동안 각 열의 내용은 끝날 때의 폭으로 한 번만 배치되고 열의 가장자리만 움직인다(`data-career-layout-moving`, `--career-dots-chat-fixed` · `--career-dots-panel-fixed`). 그래서 여닫는 중에 채팅 줄바꿈이 바뀌지 않는다.
- **레일**(`CareerDotsRail`): 폭 72px, 오른쪽에 1px 선, 아이콘 24px(`DotsIcon` nav), 44px 원형 타일. 아이콘은 검정이고, hover와 선택 배경은 검정 5%(선택한 칸 hover 7.5%), 누르는 동안 12%다. 아이콘 묶음은 화면 위에서 72px에 시작하고 간격은 8px이다(아래 프로필은 그대로). 방의 레일은 맨 위에 방 이름 표시가 있고, 아이콘은 같은 72px에서 시작한다. 채팅 · 추천 · 진행 상황 · 둘러보기 · 자료 · 내 정보 순서다. 채팅 아이콘은 안 읽은 답이 있으면 파란 점을 단다. 아래에는 백그라운드 작업(있을 때만)과 프로필 메뉴(설정 · 문의하기 · About · 로그아웃)를 둔다. 레일은 데스크톱에만 있다(`data-career-rail`). 칸 목록·표시·백그라운드 작업은 `useDotsPlaces`가, 프로필 메뉴는 `DotsProfileMenu`가 정한다. 그래서 모바일 서랍도 같은 칸을 같은 순서로 보인다. 아이콘은 hover 때 움직인다. sparkle 아이콘은 어디에도 쓰지 않는다(추천은 `GalleryVerticalEnd`).
- **아이콘**(`dots/DotsIcon.tsx`, 12/17 사용자 요청: 색·굵기를 하나로): `/career`의 아이콘은 모두 animate-ui의 Hugeicons(`src/components/animate-ui/icons/hugeicons/`) 한 벌이고, 모두 `DotsIcon`으로 그린다. lucide는 쓰지 않는다. animate-ui에 없는 글리프(file-01 · file-empty-01 · image-01 · notebook · building-06 · presentation-bar-chart-01)는 `@hugeicons/core-free-icons`의 원본을 같은 형식으로 옮겨 두었다(움직임 없음). 속이 채워진 animate-ui 파일(clipboard-list · clipboard-check · square-arrow-out-up-right)은 선이 달라 쓰지 않는다. variant는 크기와 선 굵기다: nav 24px · control 20px · inline 16px · small 14px(선 2) · display 28px(선 1.5) · tab 20px(선 2.1, 아이콘만 있는 탭). 나머지 선은 모두 1.6이다(`--career-dots-icon-stroke`도 1.6이라 공용 컴포넌트의 CSS 아이콘도 같다). 색은 둘레 컨트롤에서 받고, 쉴 때는 `--career-dots-icon`(진한 글자색 85%), hover·선택은 진한 글자색이다.
- **둥근 아이콘 버튼**(`DotsIconButton`): `raised`는 40px 흰 원에 테두리 없이 옅은 그림자만(Harper 패널의 X, 막대 가운데보다 8px 아래, `still`로 아이콘 움직임 없음. 모양은 `dotsStyles.ts`의 `DOTS_FLOAT`에 Tailwind 클래스로 그대로 적혀 있다: 흰색 60%, 5% 테두리, 안쪽 위 하이라이트와 바깥 그림자, blur 4px. hover 75%, 누르면 90%이고 레일처럼 94%로 작아진다. 채팅 위 이름 태그도 같은 값), `ghost`는 투명 원에 hover 때 `bg-dots-fill`이다. 크기는 sm 32px(채팅 메시지 옆) · md 36px · lg 40px. 툴팁과 hover 아이콘 움직임이 함께 들어 있다. Radix 트리거처럼 컴포넌트로 감쌀 수 없는 버튼은 같은 클래스 `dotsIconButton()`을 쓴다. `.career-dots-icon-button` CSS는 없다.
- **공용 컨트롤의 모양은 `dots/dotsStyles.ts` 한 곳**(12/17 사용자 지적: "모양은 CSS, 쓰는 곳마다 덮어쓰기"는 비효율): `dotsButton`(cva, variant default · primary · ghost · white, size xs · sm · md · lg), `dotsIconButton`, `dotsChip` · `dotsChipCount` · `dotsChipDivider`, `dotsCount`. 컴포넌트(`DotsButton`, `DotsChip`, `DotsIconButton` 등)는 이것을 감싼다. 쓰는 곳은 variant만 고르고, className에는 위치(여백 · 정렬 · 보이기)만 준다. 모양을 덮어쓰는 `!`나 `[&>…]` 선택자, 바깥 CSS의 `.부모 > .career-dots-…` 규칙을 새로 만들지 않는다. `dots/` 밖의 컴포넌트를 자리마다 다르게 보일 때는 그 컴포넌트에 className prop을 열어 넘긴다(예: `CareerProfileMenu`의 `triggerClassName` · `avatarClassName`).
- **패널 머리**(`CareerDotsPanelHeader`): muse.ai 페이지처럼 52px 얇은 바(채팅 여닫기 · 뒤로 가기) 아래에 화면 이름을 28px 500으로 크게 쓰고, 같은 줄 오른쪽에 그 화면의 도구를 둔다. 다른 화면에서 연 화면은 큰 이름 없이 바에 뒤로 가기를 두고 도구도 바로 올린다. 화면은 `CareerPageBack`으로 뒤로 가기를, `CareerPanelActions`로 도구를 올린다. 패널 바가 없는 자리(휴대폰, 채팅 안)에서는 children으로 넘긴 버튼이 제자리에 보인다. 뒤로 가기는 `router.back()`이고 라벨은 직전 화면 이름이다. 직전 화면은 브라우저의 기록 목록(Navigation API)에서 읽는다(`careerNavTrail`). 직전 화면이 다른 화면에서 연 화면이면 라벨은 "뒤로"다. 직전 기록이 없거나 /career 밖이면 `onBack`과 `label`을 쓴다. 화면 안에 뒤로 가기 버튼을 따로 두지 않는다. 화면을 나누는 카테고리는 `CareerPanelTabs`로 채팅 버튼과 도구 사이에 올린다. 바가 좁으면 그 안에서 가로로 민다.
- **바 아래에 붙는 줄을 만들지 않는다 (2026-12-22, 사용자 결정)**: 스크롤할 때 패널 바 바로 아래에 붙어 따라오는 줄(sticky)을 두지 않는다. 늘 필요한 것은 바 안에 넣고(`CareerPanelTabs`, `CareerPanelActions`, `CareerPanelIdentity`), 나머지는 내용과 함께 올라간다. 둘러보기 · 피드의 카테고리는 함께 올라가고, 기회 상세는 머리가 지나가면 이름과 답 버튼이 바에 나타나고, 내 정보의 취소 · 저장하기는 고치는 동안 바에 있다. 바가 없는 자리의 지원 확인 패널과 이력서 검토만 자기 윗줄을 붙인다.
- **컨트롤**: `DotsSegment`(pill 트랙. CSS 없이 `CareerDotsControls.tsx`의 `SEGMENT` Tailwind 한 곳에서 모양을 정하고, 크기는 하나이고, 쓰는 곳은 `fill`(폭을 채우고 탭이 똑같이 나눔) · `iconOnly`(아이콘만, 88px)만 고른다. 쓰는 곳에서 모양을 덮어쓰지 않는다), `DotsPillTabs`, `DotsChip`, `.career-dots-button`(`data-variant="primary" | "ghost"`, `data-size="sm" | "lg"`), `.career-dots-icon-button`(36px 원형). 내 정보는 패널 바의 `DotsSegment`로 프로필 · 내 기준 · 관심 회사를 오간다.
- **글자**: 본문 서체 하나만 쓴다. 글꼴은 Pretendard다. 읽는 글은 400(`--career-dots-weight-body`), 제목 · 사실 줄 · 라벨 · 버튼 · 칩은 500(`--career-dots-weight-medium`)이다. 12/22에 본문까지 500으로 올렸다가, 같은 날 확정 시안의 값으로 바꾸면서 글꼴과 함께 400으로 돌렸다. Pretendard의 400은 Apple SD Gothic Neo의 400보다 굵게 그려진다. 강조는 `font-semibold`(600), `font-bold`(700)를 쓴다. Floating Sky의 세리프 제목(`font-hedvig`, `font-halant`)은 여기서 본문 서체 500으로 바뀐다(`career-dots.css`가 두 클래스를 덮어쓴다). 채팅은 15px/24px 500, 말풍선 padding 12px 16px, 말풍선 최대 폭은 85%(모바일 90%), 입력창도 15px이다. 입력창은 focus 때도 1px 테두리(`-border-heavy`)를 유지한다. 채팅 위 머리에는 덧칠한 띠가 없고, 메시지가 위로 올라갈수록 스크롤 영역의 mask로 투명해진다.
- **추천**(`CareerDotsRecommendedList`, `CareerDotsOpportunityCard`): 패널 바 세그먼트는 추천 · 전체 보기이다. 그 오른쪽 끝의 설정 아이콘(`Settings02`, 움직이지 않음, `.career-dots-icon-button`)은 추천이 따르는 기준인 내 기준(/career/brief)으로 간다. 항목은 muse.ai 피드처럼 배경·둥근 모서리 없이 놓는다. 왼쪽에 로고(42px, 테두리는 `--career-dots-list-logo-border`(검정 2.5%)로 상세의 `--career-dots-logo-border`(4%)보다 연하게. 목록의 로고는 모두 이 선을 쓴다), 옆 한 열에 제목(17px 500)과 오른쪽 시간 · ⋯, 회사와 사실 한 줄, Harper가 쓴 이유(15px 본문), 답 줄 순서다. 답 줄은 왼쪽부터 검은 pill 하나(지원하기 또는 연락하기)와 아이콘+글자 버튼(저장 · 질문하기 · 넘기기)이다. hover는 제목 밑줄로만 답한다. 항목 어디를 눌러도 상세가 열린다(제목 버튼의 `after:`가 항목 전체를 덮는다). 그래서 이 버튼은 `career-floating-sky.css`가 눌린 버튼에 주는 1px `translate`를 받지 않는다. 받으면 누르는 동안 누를 수 있는 곳이 제목으로 줄어 클릭이 사라진다. 추천 목록에서만 글이 화면 제목과 왼쪽 끝을 맞추고 로고는 그 왼쪽 여백에 걸린다. 패널이 880px보다 좁거나 모바일이면 로고를 글 옆에 둔다. 기다리는 추천은 모두 한 목록에 최신순으로 두고, "지난 추천"처럼 접어 두지 않는다. 사실 한 줄은 기회 상세 헤더와 같은 값(위치 · 근무 형태 · 고용 형태 · 회사 규모, `getOpportunityFacts`)이고, 마감이 있으면 그 앞에 둔다. 공고 요약의 문장을 잘라 쓰지 않는다. ⋯ 메뉴에는 이미 지원했어요(Harper 밖에서 이미 지원한 기회를 진행 상황의 지원함으로 옮긴다. 지원 창의 직접 지원했어요와 같은 기록), 이 회사 추천 안 받기(회사를 설정의 제외 회사에 넣고 이 추천을 넘긴다. 토스트의 되돌리기로 둘 다 되돌린다), 공유하기가 있다. 항목 아래에 무슨 일이 생기는지 한 줄을 작게 쓴다. 회사는 사실 줄의 회사 이름을 눌러 연다. 공고 원문은 기회 상세의 공고 위에 링크로 둔다. 질문하기는 채팅을 옆에 열고 입력창 위에 답장 칩을 띄운다.
- **기회 크기**: 목록 항목의 모양은 `dots/opportunities/DotsFeed.tsx`의 Tailwind 클래스와 부품(`DotsFeedItem` · `DotsFacts` · `dotsFeedAction` · `DotsListSection` 등)이 정하고, 추천 · 진행 상황 · 피드 · 넘긴 기회 행이 이를 함께 쓴다. 목록 페이지(`DOTS_LIST_PAGE`)는 container이고, 폭 440px 미만(`@max-[440px]:`)에서도 글자 크기는 그대로 두고, 로고를 32px(모서리 9px)로 줄이고 이유를 세 줄까지만 보이며 답 줄의 버튼을 44px로 키운다. 진행 상황 단계 줄도 같은 container 폭으로 줄인다(560px 미만 · 440px 미만). 화면 폭(media)으로 따로 줄이지 않는다. 로고(`.career-dots-opp-logo`)만 `DotsLogo`가 상세 바와 함께 쓰므로 CSS에 남아 있다.
- **피드**(`feed/CareerFeedPage`, 레일의 피드, `/career/feed`; 2026-12-14 밤부터 꺼져 있어 레일 항목과 탭이 주석 처리돼 있다): 공고가 아닌 소식(행사 · 모집 · 회사 소식 · 대규모 채용 · 시장 · 제도)을 추천 목록과 같은 항목 모양(`.career-dots-opp`, `.career-dots-recommended`의 크기 변수)으로 놓는다. 로고 자리에는 회사 로고나 행사 표지(`data-feed-mark="cover"`)가 오고, 둘 다 없으면 종류 아이콘이 온다. 제목 오른쪽에는 시간 대신 종류를 적는다. 사실 한 줄은 고른 까닭(지원한 · 저장한 · 관심 · 좋아요한 회사, 파란 글자), 마감(3일 안 주황, 하루 안 빨강), 일시, 장소 또는 온라인, 주최 순서다. 답 줄에는 검은 pill 없이 Harper에게 묻기 · 그만 보기만 둔다. 제목은 원문을 새 탭으로 연다. 다른 사이트가 열리므로 추천과 달리 제목만 링크이고 항목 전체를 덮지 않는다. 파란 점은 이번 방문에 새로 올라온 항목에 방문이 끝날 때까지 남는다. 종류가 둘 이상이면 위에 `DotsPillTabs`를 두고, 데스크톱에서는 패널 바 아래에 붙어 있다.
- **공유하기**(`share/CareerShareOpportunity`): ⋯의 공유하기는 아래에서 올라오는 시트(데스크톱은 440px 다이얼로그)를 연다. 기회 미리보기, 링크와 복사 버튼, "받는 사람에게는 공개된 공고 정보만 보이고, 내 이름은 보이지 않아요." 순서다. 링크는 `/o/[token]`이고 받는 사람은 가입 없이 공고를 본다. 가입하면 그 기회가 Harper에서 바로 열린다. Harper가 소개하는 기회(내부 연결 회사)와 테스트 Role에는 공유하기를 그리지 않고, 서버도 거절한다.
- **지원 다이얼로그**(`ExternalOpportunityApplyModal`): 선택지는 "Harper에게 맡기기"와 "직접 지원하기" 둘이다. 직접 지원하기는 공고를 새 탭으로 열고 기회를 저장함에 둔다. "직접 지원했어요" 버튼은 두지 않는다. 상태는 진행 상황에서 바꾼다.
- **진행 상황**(`CareerDotsProgressBoard`): 맨 위는 단계 줄(`.career-dots-stages`)이다. 저장함 › 지원함 › 진행 중 › 최종 합격의 개수를 28px 700 숫자와 14px 이름으로 쓰고 쉐브론으로 잇는다. 완료 칸은 숫자 없이 이름만 두므로 다른 칸의 0.6배 폭이다. 끝난 기회는 보관에 있다. 단계를 누르면 그 단계만 보이고(`savedStage`, URL에 남음) 다시 누르면 전체로 돌아간다. Harper가 준비 중인 지원은 아직 보내지 않았으므로 저장함에 센다. 아래는 추천과 같은 피드 항목(`DotsProgressItem`)이다. 로고, 제목과 마지막 움직임 시각 · ⋯, 회사, 단계 표시(`DotsStageTrack`), 지금 일어나는 일 한 문장, 다음 할 일 검은 pill과 질문하기 순서다. 단계 표시에서 지난 단계는 검은 점, 현재 단계는 상태 색 점과 진한 글자, 앞 단계는 빈 점이다. Harper가 준비 중이면 지원 자리에 "지원 준비 2/3"을 쓰고 점이 숨쉰다. 순서는 확인이 필요해요(작은 제목. 항목 왼쪽에 선을 긋지 않는다) → Harper가 준비 중인 지원 → 최종 합격 · 진행 중 · 지원함 · 저장함이다. 같은 단계 안에서는 최신순이다. 끝난 기회와 넘긴 추천은 짧은 행(`DotsOpportunityRow`)을 쓴다.
- **기회 상세**(`CareerDotsOpportunityDetail`): 탭 없이 한 화면을 스크롤한다. 헤더는 로고, 회사 · 종류(글자), 제목(26px 700), 사실 한 줄, 상태(점과 글자, 칩 아님)다. 추천받은 기회는 상태를 쓰지 않는다. 그 아래 답 줄은 추천 피드와 같다(검은 pill 하나 + 저장 · 질문하기 · 넘기기, ⋯에는 추천이면 이미 지원했어요 · 이 회사 추천 안 받기 · 공유하기, 저장한 뒤면 상태 바꾸기 · 보관 · 공유하기). 스크롤해서 머리가 지나가면 데스크톱 패널 바에 이름과 답 버튼이 나타난다. 답 줄 자체는 내용과 함께 올라간다. 앵커 pill은 두지 않는다. 추천에서 연 기회는 공고 전체를 펼쳐서 보이고, 저장한 뒤의 기회만 공고를 접어 둔다. 섹션은 진행 → Harper가 추천한 이유 → 역할 → 회사 → 메모 → 비슷한 기회 순서이고, 진행이 없는 기회는 진행 섹션을 그리지 않는다.
- **채팅 메시지 메뉴**(`CareerDotsMessageActions`): 말풍선 hover 때 반응 · 답장 · ⋯ 버튼이 뜨고, 우클릭은 같은 메뉴를 그 자리에 연다. 메뉴는 보낸 시각, 이모지 여섯 개와 +(전체 피커), 답장하기 · 복사 · 삭제다. 반응은 메시지당 하나이고 새로 달 때 `dotsPop`으로 한 번 튄다. 컬러 이모지는 글자색의 alpha로 그려지므로 이모지를 담는 요소의 `color`는 불투명한 #111112로 둔다. 답장은 입력창 위 칩과 보낸 말풍선 안의 인용 한 줄로 보인다.
- **말풍선 밖**(`CareerMessageBubble`, `.career-dots-bubble-carried`): Harper 말풍선에는 글만 둔다. 메시지에 딸린 것(백그라운드 작업 카드, 브라우저 작업, 선택지, 양식, 문서 미리보기, Gmail 연결, 지원 검토, 통화 제안 등)은 말풍선 바로 아래에 8px 간격으로 붙인다. 글 없이 딸린 것만 있는 메시지는 말풍선을 그리지 않는다. 반응은 말풍선 꼬리가 아니라 말풍선에 단다.
- **내 기준 수정**(`CareerTalentContextSection`): 원하는 조건의 수정은 먼저 Harper에게 묻는다. 누르면 채팅이 왼쪽에 열리고 입력창 위에 "선호 기준 수정" 답장 칩(`kind: "brief"`)이 뜬다. 그 메시지는 `aboutBrief`로 가서 Harper가 원하는 조건 화면에서 쓴 말임을 안다. 같은 자리 버튼은 `MuteButton variant="action"`의 직접 수정으로 바뀌고, 이것을 누르면 칸을 직접 고친다. 아직 쓴 조건이 없으면 첫 줄을 쓰는 추가 창이 열린다.
- **자료 목록**(`DotsLibrary`): 머리의 정렬 · 보기 · 검색 · 추가, 카드와 줄, 글 미리보기, ⋯ 메뉴는 데이터를 모르는 부품이다. 개인 자료(`CareerDotsLibrary`)와 방의 자료(`ConnectionRoomFiles`)가 함께 쓴다.
- **자료**(`CareerDotsDocument`): Harper가 만든 이력서는 틀(`ResumeOutline`)부터 보이고, 패널 바의 세그먼트로 PDF 미리보기를 고른다. PDF 다운로드는 그 옆 버튼이다. Harper가 문서를 고치면 바뀐 줄이 `-blue` 옅은 면으로 잠깐 강조되고 제목 아래에 "방금 수정됨"이 뜬다.
- **채팅 머리**(`CareerDotsChatHeader`): muse.ai처럼 가운데 48px 흰 원 아바타(얼굴 34px, 1px `border-dots-border` 테두리)와 그 아래 4px 겹친 흰 이름표("Harper", 13px 600)다. 이름은 이름표 한가운데에 쓰고, 원과 이름표는 그림자 하나(`filter: drop-shadow`)를 함께 써서 이음매가 보이지 않는다. 누르면 Harper 패널을 연다. 모바일에서는 위 막대 가운데에 40px로 붙는다.
- **지원 확인 패널**(오른쪽 패널에 열린 `CareerInlineForms`): 제목과 X는 위에 붙고 아래에 1px 선을 둔다. 보류하기와 승인 버튼(`.career-form-actions`)은 패널 맨 아래에 붙는다. 위아래 두 줄은 패널과 같은 흰색이라 띠로 보이지 않고, 아래 줄에는 선도 긋지 않는다. 버튼이 바닥에 놓이려면 패널부터 양식까지 높이를 채워야 하므로, 그 사이 요소는 `data-career-form-fill`을 단다. "Harper 후보 요약 링크" 체크박스 아래에는 회사가 보는 화면 미리보기(`CareerShareLinkPreview`)를 접어 둔다. 기회 상세의 섹션 이름("Harper가 추천한 이유", "회사", "역할")은 16px/22px, 그 안의 소제목("공고 내용")은 15px/22px이다.
- **이력서 수정안**(`ResumeReviewField`): 양식에는 이력서가 작게 보이는 카드 하나만 두고, 카드 아래에 파일 이름과 "바뀐 곳 3/4 넣음"을 쓴다. 카드를 누르면 모달을 띄우지 않고 그 패널(모바일은 시트) 안에서 이력서 전체가 열린다(`CareerPanelPage`). 양식은 숨겨질 뿐이라 적던 내용과 스크롤 자리가 그대로 남고, Escape나 뒤로 버튼은 양식으로 한 단계만 돌아간다.
  - **떠 있는 버튼**: 제목 줄이나 아래 띠를 두지 않는다. 뒤로 · 수정본/원본 · 넣은 개수와 화살표는 위에, 완료는 아래에 버튼만 떠 있고 그 사이로 이력서가 그대로 보인다.
  - **표시**: 새 글은 초록 면, 뺀 글은 빨간 면과 취소선, 옮긴 줄은 옅은 회색 면, 사용자가 직접 고친 글은 파란 면이다. 면의 모서리는 2~3px로 거의 각지게 둔다. 뺀 변경은 흐린 취소선으로 남겨 다시 넣을 수 있다.
  - **설명**: 첫 줄에 이름(수정 · 추가 · 삭제 · 순서 변경)과 오른쪽 끝 체크박스, 그 아래 줄에 이유를 옅게 쓴다. 이름과 이유를 한 줄에 잇지 않는다. 패널이 680px보다 넓으면 오른쪽 여백에, 좁으면 그 줄 아래에 둔다.
  - **비교와 고치기**: 수정본과 원본을 오가도 보던 항목의 자리를 지킨다. 글을 누르면 그 자리에서 고친다. 고친 글은 양식의 답에만 담기고(`resumeAnswerSchema`), 승인할 때 새 이력서에 들어간다. 원본 문서는 바뀌지 않는다. Harper가 쓴 긴 설명은 이력서 맨 위에 한 줄로 접어 둔다.
- **입력창 위 버튼**: "이 회사에 대해서 더 알아보기" 같은 추천 질문 버튼을 입력창 위에 두지 않는다.
- **Harper 패널**(`CareerDotsHarperPanel`): 채팅 위 아바타로 연다. 오른쪽 `aside` 칸(400px, 폭 고정)에 열리고, 머리 막대(48px)에는 일정 · 작업 상세에서 쓰는 뒤로 가기 자리와 오른쪽 위 X(`DotsIconButton` raised)만 둔다. 얼굴 원은 막대 바로 아래에서 시작하고, 이름 아래 한 줄은 지금 하는 일(백그라운드 작업 · 답장 쓰는 중)만 말한다. 다음 예약 시각은 예약된 작업 탭에 있으니 여기 쓰지 않는다. 세그먼트는 예약된 작업(calendar-clock) · 활동(activity-01) · 정리한 작업(clipboard)이고 활동이 기본이며 패널 폭을 셋이 똑같이 나눈다. 탭 아이콘은 `DotsIcon` tab이다. 묶음 제목("예약된 작업 3개", "오늘")은 20px 600 진한 글자다. 활동 행은 날짜별로 묶고 종류마다 3D 이모지(`@lobehub/fluent-emoji`) 하나를 단다. 이모지에도 ✨는 쓰지 않는다(추천은 🔭).
- **설정**(`CareerDotsSettingsPage`, 모바일은 `CareerMePanel`): 창이 아니라 페이지(`/career/me`)다. 데스크톱은 레일 아래 아바타로 연다. 옛 주소 `?panel=settings`도 이 페이지로 온다. 흰 묶음 카드(모서리 20px) 안에 기회 설정 · 도움 · 계정을 행으로 둔다.
- **모바일**(`CareerDotsMobileNav`): 위 막대는 56px이다. 왼쪽에 목록 버튼, 가운데에 화면 이름이나 채팅 머리를 둔다. 위 탭은 없다. 목록 버튼은 /org처럼 왼쪽 서랍(`PushNavigationFrame`)을 열고, 서랍은 데스크톱 레일과 같은 칸을 48px 행으로 보인다. 서랍 아래에는 백그라운드 작업과 프로필 메뉴를 둔다. 안 읽은 칸이 있으면 목록 버튼에 점이 붙는다. 다른 화면에서 연 화면(기회 상세 등)은 목록 버튼 자리에 뒤로 가기를 둔다. 채팅이 아닌 화면에서도 입력창은 화면 아래에 떠 있다(`CareerChatPanel docked`, `data-career-dock`). 질문하기를 눌러도 화면은 그대로이고, 입력창 위에 답장 칩이 뜨며 입력창에 포커스가 간다. 보내면 채팅으로 간다. 내 정보의 프로필 · 내 기준 · 관심 회사 세그먼트는 화면 맨 위에 둔다. 모바일에는 할 일 목록을 따로 두지 않는다. 할 일은 서랍의 각 칸과 Harper 패널의 활동에 있다.

### 요청 · 방 화면 (connections) · 2026-12-22

기회 카테고리, 사람 찾기 요청, 팀 방의 화면이다(`src/components/career/connections/`, 운영 빌드에서는 꺼져 있다). 기회(`/career/history`), 요청(`/career/requests`), 방 목록(`/career/rooms`), 방 안(`/career/rooms/<방>/<chat|requests|files|settings>`)이다.

- **기회의 카테고리 줄 (2026-12-22, 사용자 결정)**: 카테고리 이름이 패널 바 안, 채팅 버튼 오른쪽에 놓인다(`CareerPanelTabs`). 휴대폰은 페이지 이름 아래 한 줄이고 내용과 함께 올라간다. 맨 앞은 전체, 맨 뒤는 `+`다. 모양은 피드의 종류 탭(`DotsPillTabs`)과 같고 넘치면 옆으로 민다. 패널 바 오른쪽 끝의 슬라이더 아이콘은 고른 카테고리의 지침 창을 연다. 창은 이름 한 줄과 글 상자 하나, 취소와 저장뿐이다(Muse의 "피드 지침"). 고용 형태나 연봉을 고르는 칸을 넣지 않는다.
- **더보기**: 패널 바의 도구 자리, 지침 아이콘 왼쪽에 하나 있다. 휴대폰에서는 카테고리 줄 위, 페이지 이름 줄의 오른쪽이다. 찾는 동안 목록 위에 "Harper가 찾고 있어요"가 뜨고, 넣은 것이 없으면 옅은 한 줄로 말한다. 토스트나 모달을 쓰지 않는다.
- **안과 밖**: 받은 요청과 바깥 공고를 탭으로 나누지 않는다. 사실 한 줄에 무엇인지 적는다("받은 제안", "누구나 손들 수 있는 요청", "Harper가 소개").

- **부품은 `connections/parts.tsx` 한 곳**: 화면은 부품만 고른다. 부품은 추천 목록의 부품(`dots/opportunities/DotsFeed.tsx`)으로 그린다. 그래서 받은 제안이 그 옆의 추천과 같은 모양으로 읽힌다.
- **`ConnPage` · `ConnSection` · `ConnItem`**: 페이지는 구역을 세로로 쌓고(간격 32px), 구역은 13px 작은 제목 아래 항목 목록이다. 기회 화면의 받은 제안 한 줄이 항목이다: 이름(15px 500), 오른쪽 시각, 사실 한 줄(" · "로 잇는다), 글, 답 버튼. 카드 테두리나 배경을 두지 않고 얇은 선으로만 나눈다.
- **`ConnNested`**: 대화 안에 끼워 보여 주는 글(받는 분이 읽는 글)은 왼쪽 선 하나와 16px 들여쓰기로 보여 준다.
- **`ConnText` · `ConnPlain` · `ConnNote` · `ConnEmpty`**: 남이 읽으라고 쓴 글(받는 분이 읽는 글, 전해 온 말)은 Markdown으로, 사람이 친 말은 친 그대로, 버튼이 하는 일과 빈 목록은 옅은 한 줄로 쓴다.
- **`ConnButton`**: 한 항목에서 일을 앞으로 보내는 답 하나만 `primary`(만나 볼게요, 좋아요 이어 주세요), 나머지는 `quiet`다. 글자는 줄바꿈하지 않고 폭이 줄지 않는다(입력칸 옆에서 눌리지 않게).
- **상태는 태그·색·버튼으로 (2026-12-22, 사용자 지적)**: 지금 내가 답할 차례인지, 진행 중인지, 멈췄는지를 글 한 줄로 풀어 쓰지 않는다. `ConnTag`(진행 상황의 `DotsStatusTag`와 같은 모양)로 말하고 색은 `PROGRESS_TONE`을 쓴다: 내 차례는 주황(attention), Harper나 상대가 하는 중은 파랑(working, 점이 숨 쉰다), 이어짐은 초록(positive), 쉬거나 끝난 것은 회색(plain). 점 없는 `ConnTag`는 종류를 말하는 조용한 라벨이다(권한, 직접 손든 분). 요청의 상태 낱말과 색은 `connections/requestStatus.ts` 한 곳에서 정한다.
- **`ConnTiles`**: 목록 위에 상태별 개수 타일(내 차례 · 진행 중 · 닫음)을 놓고, 누르면 그 상태만 보인다. 진행 상황의 단계 타일과 같은 모양이고 화살표만 없다. 내 차례 숫자는 0이 아닐 때 주황이다.
- **`ConnCard` · `ConnBlock` · `ConnAvatar` · `ConnAvatars`**: 상세 화면과 설정은 구역 이름(`ConnBlock`) 아래 흰 카드(`ConnCard`, 테두리 1px)로 묶는다. 사람은 이름 첫 글자가 든 원(`ConnAvatar`), 여러 명은 겹친 원(`ConnAvatars`)이다.
- **요청 목록** (`ConnectionRequests.tsx`): 요청 하나가 흰 카드다. 이름, 상태 태그, 좋다고 한 사람의 얼굴, 사실 한 줄이 왼쪽에, 마지막으로 움직인 시각과 네 칸 진행 막대(글 준비 → 사람 찾기 → 좋다는 답 → 이어짐)가 오른쪽에 놓인다. 막대는 이어지면 초록, 닫힌 요청은 흐리다. 내 차례인 요청은 테두리가 주황이고 `primary` 버튼(답하기, 글 확인하기)이 붙는다. 카드 전체가 상세 화면을 연다. 휴대폰에서는 시각과 막대가 이름 옆에만 놓이고 태그 줄이 카드 폭을 다 쓴다. 요청은 대화에서 만들어지므로 목록에 "만들기" 버튼을 두지 않는다.
- **요청 상세** (`ConnectionRequestDetail.tsx`, `/career/requests/<요청>`, 방은 `/career/rooms/<방>/requests/<요청>`): 위에서부터 이름과 상태 태그 · 닫기/다시 열기, 진행 단계(글 준비 → 사람 찾기 → 좋다는 답 → 이어짐), 사람 카드(답을 기다리는 분 · 이어진 분 · 넘긴 분 · 닫을 때 기다리던 분), 받는 분이 읽는 글과 공개 범위(`DotsSegment`: 고른 분에게만 / 모두에게 공개), 요청 내용, 기록이다. 글을 확인할 차례면 글 카드가 주황 테두리로 사람 카드 위에 온다. 남에게 바로 닿는 일(모두에게 공개, 기다리는 사람이 있는 요청 닫기)은 `ConnConfirm` 창으로 한 번 묻는다.
- **사람 카드**: 이름과 상태 태그, 한 줄 소개, 그분이 남긴 말(왼쪽 선), 연락처와 복사(이어진 뒤), 잡힌 미팅(시각과 Meet 열기), 답 버튼 순서다. 넓은 화면에서는 이름 아래로 들여 쓰고, 휴대폰에서는 버튼 세 개가 한 줄에 들어가도록 카드 폭을 다 쓴다.
- **사람 프로필**: 사람 카드의 이름이나 "프로필 보기"가 `TalentCareerModal`(휴대폰은 바텀시트)을 연다. 연락처(이어진 뒤), 주고받은 말, Harper가 말한 이유, 소개, 경력, 학력 순서이고 아래에 답 버튼이 있다. 경력과 학력 줄의 기간은 오른쪽에 옅게 따로 적는다.
- **방 목록**: 방 하나가 카드다. 방 표식, 이름, 멤버 수와 요청 수, 내 권한 라벨, 멤버 얼굴, 답할 차례 태그. 방 만들기는 패널 바의 버튼과 이름 한 칸짜리 창이다.
- **방 설정은 `/org` 팀 페이지 규격 (2026-12-22, 사용자 지적)**: 멤버는 표다(이름과 이메일 · 권한 · 들어온 날 · ⋯). 권한은 `/org`와 같은 소유자 · 관리자 · 조회자이고, 소유자에게는 권한 칸이 메뉴(이름과 설명)다. 수락 전 초대는 같은 표의 옅은 줄("초대 수락 전", ⋯에 링크 복사 · 초대 취소)이다. 멤버 초대는 이메일과 권한 라디오가 든 창이고, 초대한 뒤에는 그 창이 보낼 링크를 보여 준다. 연동 구역은 `/org` 설정의 Slack 카드와 같은 구성이다(로고 · 연결 상태 · 연결된 채널 목록 · 채널 추가 창 · 연결 끊기). "이 방에 있는 사람" 같은 풀어 쓴 말 대신 "멤버"라고 쓴다. 휴대폰에서는 표의 머리줄과 들어온 날 칸을 숨긴다.
- **뻔한 설명 문장 금지 (2026-12-22, 사용자 지적)**: "들어온 사람은 이 방의 대화, 요청, 자료를 모두 봐요"처럼 화면만 봐도 아는 말을 문장으로 붙이지 않는다. 문장은 버튼이 남에게 닿는 결과를 말할 때만 쓴다(만나 보겠다고 하면 연락처가 전달된다, 공개하면 누구나 본다).
- **내비게이션 (2026-12-22, 사용자 결정)**: 레일과 모바일 서랍에 요청이 생기고, 얇은 선 아래 맨 끝에 방이 따로 놓인다. 방에 들어가면 레일의 항목이 전부 그 방의 대화 · 요청 · 자료로 바뀌고 개인 항목은 남지 않는다. 레일 맨 위(Harper 자리)는 방 이름 첫 글자가 든 둥근 네모이고, 누르면 다른 방과 개인 화면으로 가는 목록이 열린다. 맨 아래(프로필 자리)는 프로필과 다른 모양의 설정 아이콘이고, 누르면 방 설정(멤버와 권한, 연동, 방 이름)이 열린다. 서랍도 같은 규칙이다(`RoomRail.tsx`의 `RoomRail`, `RoomMobileNav`).
- **방은 개인 화면과 같은 부품을 쓴다 (2026-12-22, 사용자 지적)**: 방이라고 자료 · 대화 · 머리를 따로 디자인하지 않는다. 다른 것은 데이터와 권한뿐이다. 필요한 부품이 개인 화면에 묶여 있으면 흉내 내지 말고 떼어 내어 양쪽이 쓴다. 방의 자료는 `DotsLibrary`와 `CareerDotsDocument`로 그리고, 파일 하나의 주소는 `/career/rooms/<방>/files/<파일>`이다. 쓸 수 있는 멤버는 문서 화면에서 바로 고친다.
- **방의 대화**: 개인 대화와 같은 말풍선(`CareerMessageBubble`)과 입력창(`CareerComposerFrame`, `CareerSendButton`)으로 그린다. 다른 구성원의 글은 테두리만 있는 말풍선이고, 이름과 시각은 쓴 사람이 바뀌거나 30분이 지났을 때만 위에 적는다.
- **방의 입력창**: 방 대화의 입력창은 방에 쓰는 것이다. 개인 Harper의 입력창, 채팅 버튼, 채팅 패널은 방 안에서 모두 숨긴다(`CareerWorkspaceScreen`). 두 입력창이 함께 보이면 방에 쓸 말을 Harper에게만 보내게 된다.
