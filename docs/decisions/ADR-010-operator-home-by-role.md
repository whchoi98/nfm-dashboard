# ADR-010: Operations Home by Role

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted — 2026-12-30.

## Context

Infrastructure, network and Kubernetes operators used the same overview page, whose range was fixed at one hour. The data they need is already collected. What differs between them is the unit they group it by: instances and AZs, paths and network components, or namespaces and services. Filters did not carry between pages, so each operator rebuilt the same selection on every menu.

Three approaches were considered:

| Approach | For | Against |
|---|---|---|
| 1. Keep the menus and restyle them | Lowest risk | Operators still have to find where to look |
| 2. Add an operations home with a view per role | Shows the same data grouped by the operator's unit, and existing links keep working | Needs new aggregation functions and APIs |
| 3. Merge the menus into four or five workspaces | Simplest structure | Rewrites most screens and changes existing links |

## Decision

Approach 2. The overview at `/` became the operations home.

- The role tabs (`?view=infra|network|kubernetes`, remembered in `localStorage`, default `network`) change the summary cards and rankings only. "Needs attention now" and the KPIs are the same in every role, so that a role cannot hide a serious problem.
- "Needs attention now" always compares the last hour with the hour before, whatever range is selected.
- KPIs come from CloudWatch only and therefore do not wait for flow data. Rankings come from the flow window through `/api/home` and are cached per collector cycle (`cachedLens`, ADR-007). `/api/kpis` mixes in CloudWatch and is not cached.
- The home reads flows through `getFlowsWindow` and `getFlowsWindowPair` only, and only for the selected view.
- The 17 menus and their URLs stay (ADR-003).

## Consequences

- `GET /api/overview` was removed. `/api/kpis`, `/api/home`, `/api/attention` and `/api/status` replace it.
- KPI totals and ranking totals do not match: KPIs are monitor-wide CloudWatch values, rankings are sums of NFM top contributors. A value that does not follow the filters says so on its card.
- A flow counts for both of its ends, so the rows of a ranking can add up to more than the total.
- A failure of one API empties its own cards and leaves the others.

---

<a id="korean"></a>

# 한국어

## Status

승인됨 — 2026-12-30.

## Context

인프라, 네트워크, 쿠버네티스 담당자가 기간이 1시간으로 고정된 같은 개요 화면을 봤다. 필요한 데이터는 이미 수집하고 있고 담당자마다 다른 것은 데이터를 묶는 단위다. 인프라는 인스턴스와 AZ, 네트워크는 경로와 경유 구성요소, 쿠버네티스는 네임스페이스와 서비스로 본다. 필터가 화면 사이에 이어지지 않아 메뉴를 옮길 때마다 같은 선택을 다시 해야 했다.

검토한 방식은 세 가지다.

| 방식 | 장점 | 단점 |
|---|---|---|
| 1. 메뉴를 유지하고 겉모습만 통일 | 위험이 가장 작다 | 담당자가 볼 곳을 직접 찾아야 한다 |
| 2. 담당자별 운영 홈 추가 | 같은 데이터를 담당자 단위로 묶어 바로 보여 주고 기존 링크가 유지된다 | 집계 함수와 API가 새로 필요하다 |
| 3. 작업 공간 네다섯 개로 통합 | 구조가 가장 단순하다 | 화면을 거의 다시 작성하고 기존 링크가 바뀐다 |

## Decision

방식 2를 선택했다. `/`의 개요 화면을 운영 홈으로 바꿨다.

- 관점 탭(`?view=infra|network|kubernetes`, `localStorage`에 저장, 기본값 `network`)은 요약 카드와 순위만 바꾼다. "지금 확인할 것"과 핵심 지표는 모든 관점에서 같다. 관점 때문에 심각한 문제가 가려지지 않게 하기 위해서다.
- "지금 확인할 것"은 선택한 기간과 무관하게 최근 1시간을 직전 1시간과 비교한다.
- 핵심 지표는 CloudWatch에서만 가져오므로 흐름 데이터를 기다리지 않는다. 순위는 `/api/home`이 흐름 데이터로 계산하고 수집 주기 단위로 캐시한다(`cachedLens`, ADR-007). CloudWatch 값이 섞인 `/api/kpis`는 캐시하지 않는다.
- 홈의 흐름 조회는 `getFlowsWindow`와 `getFlowsWindowPair`만 쓰고 선택한 관점의 데이터만 조회한다.
- 메뉴 17개와 URL은 그대로 둔다(ADR-003).

## Consequences

- `GET /api/overview`를 삭제하고 `/api/kpis`, `/api/home`, `/api/attention`, `/api/status`로 대체했다.
- 핵심 지표와 순위의 합계는 일치하지 않는다. 핵심 지표는 모니터 전체의 CloudWatch 값이고 순위는 NFM 상위 기여자의 합이다. 필터를 따르지 않는 값은 카드에 기준을 적는다.
- 흐름 한 건의 값은 양쪽 끝에 모두 더하므로 순위의 합이 전체보다 클 수 있다.
- API 하나가 실패하면 그 API를 쓰는 카드만 비고 나머지는 표시한다.
