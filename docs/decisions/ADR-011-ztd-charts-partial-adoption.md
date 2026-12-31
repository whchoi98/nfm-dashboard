# ADR-011: Partial Adoption of ztd-charts

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted — 2026-12-30. Changed on 2026-12-31 (v0.14.0): the change per service is a `BarChart` of the change, and stat tiles have no trend line.

## Context

The release was asked to use `ztd-charts` 0.14.0. It is an MIT-licensed SVG chart library with no runtime dependencies besides React. It takes one theme with an accent color and does not accept a color per series. This dashboard fixes a color for each of the 11 flow categories (`CATEGORY_COLORS` in `app/src/lib/chart-tokens.ts`), and its donut, stream, treemap and multi-series time charts depend on those colors.

## Decision

Use `ztd-charts` where one accent color is enough, and keep Recharts and the custom SVG charts elsewhere.

| Use | Chart |
|---|---|
| Trend line of the home rankings | `Sparkline` |
| AZ-to-AZ traffic on the home | `Heatmap` |
| Change per service on the home and the Insights movers tab | `BarChart` with the change, a fall to the left |
| Category-colored charts, multi-series `TimeSeries`, the existing `Heatmap`, topology | unchanged |

- The version is pinned to `0.14.0` without `^`.
- Only `app/src/components/charts/ztd/` imports the library (a test checks this). Pages use the wrappers.
- The theme starts from `minimalLightTheme` and `minimalDarkTheme`. Panel, neutral and dim colors are replaced (`ZTD_OVERRIDES`), because the stock grays are below 3:1 on the card background (2.87 light, 2.60 dark). The font is the app font.

## Consequences

- Two chart stacks ship to the browser until the library can color series.
- The sparkline is decoration: it is hidden from assistive technology and taken out of the tab order, and the number next to it carries the information.
- The first version drew the change per service as a `DumbbellChart` from the old value to the new one. On live data the scale went to 460 MB and the largest change was 3.5 MB, so all arrows but one were shorter than a pixel. The bar has the change as its scale, and its tooltip and the list below give both values.
- The chart cannot make single rows clickable, so the home lists the same rows as text with links below it.
- Upgrading the library means checking the wrappers and their tests only.

---

<a id="korean"></a>

# 한국어

## Status

승인됨 — 2026-12-30. 2026-12-31(v0.14.0)에 변경: 서비스별 증감은 변화량의 `BarChart`로 그리고 지표 카드에는 추세선을 넣지 않는다.

## Context

이번 릴리스에는 `ztd-charts` 0.14.0을 사용해 달라는 요청이 있었다. React 외에 실행 의존성이 없는 MIT 라이선스의 SVG 차트 라이브러리다. 강조색 하나를 가진 테마를 받고 계열별 색은 받지 않는다. 이 대시보드는 흐름 범주 11개의 색을 고정해 두었고(`app/src/lib/chart-tokens.ts`의 `CATEGORY_COLORS`), 도넛, 스트림, 트리맵, 여러 계열의 시계열 차트가 그 색을 쓴다.

## Decision

강조색 하나로 충분한 곳에만 `ztd-charts`를 쓰고 나머지는 Recharts와 직접 만든 SVG 차트를 유지한다.

| 위치 | 차트 |
|---|---|
| 홈 순위의 추세선 | `Sparkline` |
| 홈의 AZ 간 전송량 | `Heatmap` |
| 홈의 서비스별 증감과 Insights 변화 탭 | 변화량의 `BarChart`. 감소는 왼쪽 |
| 범주 색을 쓰는 차트, 여러 계열의 `TimeSeries`, 기존 `Heatmap`, 토폴로지 | 변경 없음 |

- 버전은 `^` 없이 `0.14.0`으로 고정한다.
- 라이브러리는 `app/src/components/charts/ztd/`에서만 import한다(테스트로 확인). 화면은 래퍼를 쓴다.
- 테마는 `minimalLightTheme`과 `minimalDarkTheme`을 바탕으로 한다. 기본 회색은 카드 배경에서 대비가 3:1보다 낮아(라이트 2.87, 다크 2.60) panel, neutral, dim 색을 바꿨다(`ZTD_OVERRIDES`). 글꼴은 앱 글꼴을 쓴다.

## Consequences

- 라이브러리가 계열별 색을 지원할 때까지 브라우저에 차트 라이브러리 두 가지가 함께 내려간다.
- 추세선은 장식이다. 보조 기술에서 숨기고 Tab 순서에서 뺐으며 정보는 옆의 숫자가 전달한다.
- 처음에는 서비스별 증감을 이전 값에서 현재 값으로 가는 `DumbbellChart`로 그렸다. 실제 데이터에서는 눈금이 460 MB까지인데 가장 큰 변화가 3.5 MB여서 화살표 하나를 뺀 나머지가 1픽셀보다 짧았다. 막대는 변화량을 눈금으로 쓰며 두 값은 툴팁과 아래 목록에 있다.
- 이 차트는 줄마다 클릭 여부를 정할 수 없어 홈은 같은 줄을 링크가 있는 글자 목록으로 아래에 함께 표시한다.
- 라이브러리를 올릴 때는 래퍼와 그 테스트만 확인하면 된다.
