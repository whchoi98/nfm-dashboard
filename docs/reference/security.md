# Security / 보안 구현 상세

[![English](https://img.shields.io/badge/Language-English-blue)](#english)
[![한국어](https://img.shields.io/badge/Language-한국어-red)](#korean)

<a id="english"></a>
## English

### 1. Overview
Defense in depth: CloudFront is the only entry (an internal ALB behind a VPC origin + `x-origin-verify` shared secret), users authenticate via Cognito Hosted UI (PKCE) with a session cookie enforced by Next.js middleware, and server-to-gateway calls are SigV4-signed (AWS_IAM).

> **Auth toggle (ADR-005):** the Cognito session gate can be temporarily disabled via the `authDisabled` CDK context (`infra/cdk.json`) → task env `AUTH_DISABLED=1`; the `x-origin-verify` perimeter and all Cognito resources stay active either way. **Currently the toggle is OFF — login is enforced.**

> **EKS (production since 2026-12-30; the ECS path still runs without user traffic):** CloudFront reaches an internal ALB through a VPC origin. The ALB accepts port 80 only from the CloudFront VPC origin security group, and the node security group gets one rule for port 3000 from that ALB. The `x-origin-verify` check is the same. The pods take the value from a Kubernetes Secret that `scripts/deploy-eks.sh` creates from Secrets Manager, and their Pod Identity role may write to one table only, `nfm-incidents`, and delete nothing. The `authDisabled` context has no effect on the pods. Changing the secret value interrupts requests for a while; see the [cutover runbook](../runbooks/eks-cutover.md).

### 2. Components
| Component | Path | Purpose |
|---|---|---|
| Auth middleware | `app/src/middleware.ts` | Session-cookie gate on all non-public routes; constant-time `x-origin-verify` check (always enforced, runs before the bypass); `AUTH_DISABLED=1` skips ONLY the session gate — in production it is set exclusively by the `authDisabled` CDK context (ADR-005) |
| Auth library | `app/src/lib/auth.ts` | Cognito ID-token verification, `SESSION_COOKIE_NAME`, `safeEqual` |
| Auth routes | `app/src/app/api/auth/{login,callback,logout}/route.ts` | Hosted UI + PKCE login/callback/logout; the link to the logout is at the end of the menu and also clears what the page keeps in `sessionStorage` |
| SigV4 MCP client | `app/src/lib/mcp-client.ts` | Signs AgentCore gateway requests (service `bedrock-agentcore`); unsigned requests get 401 |
| Network perimeter | `infra/lib/eks-app-stack.ts` | Internal ALB; its SG allows port 80 only from the CloudFront VPC origin SG |
| Decider of the chat | `k8s/decider.yaml` | No login of its own: no address outside the cluster, and a NetworkPolicy lets only the dashboard pods connect to port 8080. It gets the text of typed questions and stores none (ADR-018) |
| Former perimeter (ECS, no user traffic) | `infra/lib/app-stack.ts` | Public ALB whose SG allows only the CloudFront origin-facing managed prefix list; also generates the origin-verify secret into Secrets Manager |
| Admin secret script | `scripts/save-cognito-secret.sh` | Stores Cognito admin credentials in Secrets Manager |

### 3. Key Decisions
<!-- TODO: list 3-5 decisions or link to docs/decisions/ADR-*.md -->
- **Paths that open without a login.** They still need the `x-origin-verify` header, except `/api/health` and the build files under `/_next/static` and `/_next/image`, which the middleware does not see. None of them may name anything of the environment.

  | Path | Why |
  |---|---|
  | `/login`, `/api/auth/*` | The login itself |
  | `/api/health` | Health check of the ALB, which sends no origin header |
  | `/_next/*`, static files by extension (never under `/api/`) | Scripts, styles, fonts, images, and with them `/sw.js` and `/icons/*.png` |
  | `/manifest.webmanifest` | Browsers fetch it without cookies, also for a logged-in user |
  | `/offline.html` | The service worker stores it without cookies and shows it when a page cannot be reached |
- **The service worker stores no data (ADR-015).** It writes only `/offline.html` to a cache, never a page, an API answer or login data, and a 401, a redirect or a 502 is shown as it is. What the pages keep in the browser themselves (settings, the chat of an open tab) is as before.
- **People write only through one route (ADR-021).** `PATCH /api/incidents/<id>` takes JSON only and compares `Origin` with the address of the dashboard (`APP_URL`), because the session cookie is `SameSite=Lax`. The name beside an owner or a note is the part of the session's email before the `@`. Notes cannot be changed or removed. Every logged-in user may write; there are no groups.
- **A login leads back to the page that was asked for.** `app/src/lib/return-path.ts` accepts only a path of the dashboard itself, never an API route, and everything else becomes the home. The target is a path in the address of `/login` and then in a short-lived cookie.
- **Messages leave the account.** They hold names of services and nodes, addresses, figures, cluster and VPC names, the first analysis, and a link that needs a login. They hold no notes and no account number. Anybody with an address on the topic can read them.

### 4. Code Pointers
<!-- TODO: 3-7 entries; paths must be valid (checked by /sync-docs) -->
- `app/src/middleware.ts` — public paths: `/login`, `/api/health`, `/favicon.ico`, `/manifest.webmanifest`, `/offline.html`, `/api/auth/*`, `/_next/*`, static assets (never for `/api/*`); origin-verify compare is digest-based to avoid timing leaks
- `app/src/app/api/auth/callback/route.ts` — transient/CSRF failures (state/pkce/nonce/code) auto-restart the login once (via `nfm_auth_retry` marker) so a concurrent `/api/auth/login` clobbering the one-shot cookies (stale tabs / double-click) doesn't surface a spurious error; token-exchange / id_token-verification failures are not retried. The failing step is logged (step name only, no secret values)
- `app/src/lib/auth.ts` — token verification consumed by middleware and auth routes
- `app/src/lib/mcp-client.ts` — SigV4 signing with `@smithy/signature-v4` + `defaultProvider` credentials

### 5. Cross-references
<!-- TODO -->
- Related modules: `app/CLAUDE.md`, `infra/CLAUDE.md`
- Related ADRs: `docs/decisions/ADR-004-cloudfront-alb-cognito-ordering.md`, `docs/decisions/ADR-005-temporary-auth-disable-toggle.md`, `docs/decisions/ADR-012-eks-pods-behind-vpc-origin.md`, `docs/decisions/ADR-015-pwa-stores-only-an-offline-notice.md`, `docs/decisions/ADR-018-decider-on-its-own-gpu-node.md`
- Related runbooks: `docs/runbooks/deploy.md`, `docs/runbooks/incident-response.md`, `docs/runbooks/eks-cutover.md`, `docs/runbooks/incidents.md`

<a id="korean"></a>
## 한국어

### 1. 개요
심층 방어: 진입점은 CloudFront뿐이며(VPC Origin 뒤의 내부 ALB + `x-origin-verify` 공유 시크릿), 사용자는 Cognito Hosted UI(PKCE)로 인증하고 Next.js 미들웨어가 세션 쿠키를 강제한다. 서버→게이트웨이 호출은 SigV4 서명(AWS_IAM)으로 보호된다.

> **인증 토글 (ADR-005):** Cognito 세션 게이트는 `authDisabled` CDK 컨텍스트(`infra/cdk.json`) → 태스크 env `AUTH_DISABLED=1`로 임시 비활성화할 수 있다(`x-origin-verify` 경계와 Cognito 리소스는 어느 경우든 유지). **현재 토글은 OFF — 로그인 강제 상태.**

> **EKS 구성(2026-12-30부터 운영, ECS 경로는 사용자 요청 없이 계속 동작):** CloudFront는 VPC Origin으로 내부 ALB에 연결한다. ALB는 CloudFront VPC Origin 보안 그룹에서 오는 80번만 받고, 노드 보안 그룹에는 이 ALB에서 오는 3000번 규칙 하나가 추가된다. `x-origin-verify` 확인은 같다. Pod는 `scripts/deploy-eks.sh`가 Secrets Manager의 값으로 만든 Kubernetes Secret을 읽으며, Pod Identity 역할은 `nfm-incidents` 테이블 하나에만 쓸 수 있고 삭제 권한은 없다. `authDisabled` 컨텍스트는 Pod에 적용되지 않는다. 비밀값을 바꾸면 한동안 요청이 실패한다. [전환 런북](../runbooks/eks-cutover.md) 참조.

### 2. 구성요소
| 구성요소 | 경로 | 목적 |
|---|---|---|
| 인증 미들웨어 | `app/src/middleware.ts` | 비공개 전 경로 세션 쿠키 게이트; 상수 시간 `x-origin-verify` 검증(항상 강제, 바이패스보다 먼저 실행); `AUTH_DISABLED=1`은 세션 게이트만 스킵 — 프로덕션에서는 `authDisabled` CDK 컨텍스트로만 설정(ADR-005) |
| 인증 라이브러리 | `app/src/lib/auth.ts` | Cognito ID 토큰 검증, `SESSION_COOKIE_NAME`, `safeEqual` |
| 인증 라우트 | `app/src/app/api/auth/{login,callback,logout}/route.ts` | Hosted UI + PKCE 로그인/콜백/로그아웃. 로그아웃 링크는 메뉴 아래에 있고 화면이 `sessionStorage`에 저장한 내용도 지운다 |
| SigV4 MCP 클라이언트 | `app/src/lib/mcp-client.ts` | AgentCore 게이트웨이 요청 서명(서비스 `bedrock-agentcore`); 미서명 요청은 401 |
| 네트워크 경계 | `infra/lib/eks-app-stack.ts` | 내부 ALB. 보안 그룹은 CloudFront VPC Origin 보안 그룹에서 오는 80번만 허용 |
| 채팅의 Decider | `k8s/decider.yaml` | 자체 로그인이 없음. 클러스터 밖의 주소가 없고 NetworkPolicy가 대시보드 Pod의 8080 포트 연결만 허용함. 직접 입력한 질문의 텍스트를 받으며 저장하지 않음(ADR-018) |
| 이전 경계(ECS, 사용자 요청 없음) | `infra/lib/app-stack.ts` | 공개 ALB. 보안 그룹은 CloudFront origin-facing 관리형 prefix list만 허용. origin-verify 시크릿도 이 스택이 Secrets Manager에 생성 |
| 관리자 시크릿 스크립트 | `scripts/save-cognito-secret.sh` | Cognito 관리자 자격증명을 Secrets Manager에 저장 |

### 3. 주요 결정
<!-- TODO: 3-5개 결정 나열 또는 docs/decisions/ADR-*.md 링크 -->
- **로그인 없이 열리는 경로.** `/api/health`와 미들웨어를 거치지 않는 빌드 파일(`/_next/static`, `/_next/image`)을 빼면 이 경로에도 `x-origin-verify` 헤더가 필요하다. 어느 경로도 환경 정보를 포함하면 안 된다.

  | 경로 | 이유 |
  |---|---|
  | `/login`, `/api/auth/*` | 로그인 자체 |
  | `/api/health` | ALB 상태 확인. ALB는 origin 헤더를 보내지 않는다 |
  | `/_next/*`, 확장자로 정한 정적 파일(`/api/` 아래는 제외) | 스크립트, 스타일, 글꼴, 이미지. `/sw.js`와 `/icons/*.png`도 여기에 속한다 |
  | `/manifest.webmanifest` | 브라우저는 로그인한 사용자라도 쿠키 없이 요청한다 |
  | `/offline.html` | 서비스 워커가 쿠키 없이 저장하고 화면에 연결할 수 없을 때 보여 준다 |
- **서비스 워커는 데이터를 저장하지 않는다(ADR-015).** 캐시에 쓰는 것은 `/offline.html`뿐이고 화면, API 응답, 로그인 정보는 저장하지 않는다. 401, 이동, 502는 그대로 표시한다. 화면이 브라우저에 직접 저장하는 값(설정, 열린 탭의 대화)은 이전과 같다.
- **사용자가 쓰는 경로는 하나다(ADR-021).** `PATCH /api/incidents/<id>`는 JSON만 받고 `Origin`이 대시보드 주소(`APP_URL`)와 같은지 확인한다. 세션 쿠키가 `SameSite=Lax`이기 때문이다. 담당자와 메모에 붙는 이름은 세션의 메일 주소에서 `@` 앞부분이다. 메모는 고치거나 지울 수 없다. 로그인한 사용자는 모두 쓸 수 있고 그룹은 없다.
- **로그인하면 열려던 화면으로 돌아간다.** `app/src/lib/return-path.ts`는 대시보드의 경로만 허용하고 API 경로와 그 밖의 값은 운영 홈으로 바꾼다. 경로는 `/login` 주소에 붙었다가 잠깐 쓰는 쿠키로 옮겨진다.
- **메시지는 계정 밖으로 나간다.** 서비스와 노드의 이름, 주소, 수치, 클러스터와 VPC의 이름, 1차 분석, 로그인이 필요한 링크를 포함한다. 메모와 계정 번호는 포함하지 않는다. 토픽에 주소를 등록한 사람은 모두 읽을 수 있다.

### 4. 코드 포인터
<!-- TODO: 3-7개 항목; 경로는 실재해야 함 (/sync-docs가 점검) -->
- `app/src/middleware.ts` — 공개 경로: `/login`, `/api/health`, `/favicon.ico`, `/manifest.webmanifest`, `/offline.html`, `/api/auth/*`, `/_next/*`, 정적 자산(`/api/*`에는 미적용); origin-verify 비교는 타이밍 누출 방지를 위해 다이제스트 기반
- `app/src/app/api/auth/callback/route.ts` — transient/CSRF 실패(state/pkce/nonce/code)는 로그인을 1회 자동 재시작(`nfm_auth_retry` 마커)하여, 동시 `/api/auth/login`이 1회성 쿠키를 덮어써도(stale 탭·중복 클릭) 잘못된 에러가 표시되지 않게 한다; 토큰 교환·id_token 검증 실패는 재시도하지 않는다. 실패 단계는 로그로 남긴다(단계명만, 시크릿 값 없음)
- `app/src/lib/auth.ts` — 미들웨어·인증 라우트가 사용하는 토큰 검증
- `app/src/lib/mcp-client.ts` — `@smithy/signature-v4` + `defaultProvider` 자격증명으로 SigV4 서명

### 5. 상호 참조
<!-- TODO -->
- 관련 모듈: `app/CLAUDE.md`, `infra/CLAUDE.md`
- 관련 ADR: `docs/decisions/ADR-004-cloudfront-alb-cognito-ordering.md`, `docs/decisions/ADR-005-temporary-auth-disable-toggle.md`, `docs/decisions/ADR-012-eks-pods-behind-vpc-origin.md`, `docs/decisions/ADR-015-pwa-stores-only-an-offline-notice.md`, `docs/decisions/ADR-018-decider-on-its-own-gpu-node.md`
- 관련 런북: `docs/runbooks/deploy.md`, `docs/runbooks/incident-response.md`, `docs/runbooks/eks-cutover.md`, `docs/runbooks/incidents.md`
