# ADR-017: Reports Are Computed from the Archive over Closed Korean Days

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted — 2026-12-31. Design: [the design document](../superpowers/specs/2026-12-30-report-design.md).

## Context

The report was a picture of the last 60 minutes. It repeated the operations home, compared with nothing, and could not be made again after the meeting. Operators need a document for a weekly meeting and a monthly summary: what changed, what needs action and since when, what it costs, and how far the numbers can be trusted. Readers without a login get it as a PDF.

The app has flows for 7 days in DynamoDB. The archive has them since 2026-07-12 in Parquet, and Athena adds up two months of it in seconds.

| Approach | For | Against |
|---|---|---|
| 1. More content on the old page | Least work | Stays at the last hour; 7 days from DynamoDB make the pod add up millions of rows while other requests wait |
| 2. Athena adds up the archive | Any week, month or up to 31 chosen days; the pod gets results only; a closed period gives the same numbers every time | Today is missing |
| 3. Approach 2, made and mailed on a schedule | Arrives without anybody opening the page | New AWS resources and a sender address |

## Decision

Approach 2. Approach 3 is decided separately after some use.

- **Periods are closed Korean days.** A week starts on Monday, a month is a calendar month, chosen dates span at most 31 days. A day is closed one hour after midnight, when the collector and Firehose are done with it. A period that is still open, or that starts before the archive, is refused with a code and not shortened.
- **It compares with the period of the same length before it, per day.** Months differ in days, so every change is a change of the daily mean. A change is marked when less than 95% of the 5-minute parts were collected.
- **A flow counts once.** Two monitors report the same flows, so every query takes the largest value per bucket, metric, category and `edge_hash`, as `count-once.ts` does for the other pages. The queries only add up. Rankings, rules and words are code with tests.
- **The findings come from rules, not from a model.** Four rules over the pairs of workloads, nodes and outside services: a rate above its threshold on a day with at least 10 MB, timeouts that last (in at least 12 of the 288 parts of a day, without a minimum of traffic), a volume that tripled or halved, and the three largest cost increases, which always have a place among the 15 items. Only with almost no traffic do lasting timeouts read as a failed connection. The rate in an item is that of the days over its threshold. The thresholds are the defaults of the product and not the settings of the reader, so everybody who opens a link reads the same document.
- **One model, four outputs.** The page, the PDF, the Markdown file and the CSV files are made of the same sentences and tables (`lib/report/text.ts`, `tables.ts`).
- **The browser makes the PDF.** The document brings its own page rules (A4, title, period and page number). Nothing is installed on the server for it.
- **Finished reports stay in memory, and Athena keeps its results for 7 days.** Closed days do not change. A report with a part that could not be read is not kept.

## Consequences

- The report of the last 60 minutes is gone, with its address `/api/reports`. The operations home and the alerts show the last hour.
- A report shows "could not be read" for a part whose query failed, and the other parts stay.
- The sums can be slightly larger than those of the pages that read hourly rollups, because the rollups keep only the largest flows of an hour. Over 7 days the difference was 0.007% (`docs/reference/data.md`).
- A new period takes 4 queries, 5 with a period before it. For a month and the month before it they scan 1.4 to 1.8 GB together, which costs less than a cent, and answer after 5 to 6 seconds. The workgroup stops a single query at 2 GB.
- RTT and NHI are not in the archive. They come from CloudWatch, for all monitors only, so a report of one namespace leaves them out and says so.
- `ARCHIVE_START` in `lib/report/period.ts` is a fixed date. If objects of the archive are ever deleted, it has to move.
- Browsers other than Chrome and Edge 131 or later may print without the title and page numbers in the margin.

---

<a id="korean"></a>

# 한국어

## Status

승인됨(2026-12-31). 설계는 [설계 문서](../superpowers/specs/2026-12-30-report-design.md)에 있습니다.

## Context

리포트는 최근 60분의 상태를 보여 주는 화면이었습니다. 운영 홈과 내용이 같고 비교 대상이 없으며 회의가 끝나면 같은 문서를 다시 만들 수 없었습니다. 운영 담당자에게는 주간 회의와 월간 보고에 쓰는 문서가 필요합니다. 무엇이 달라졌고, 무엇을 조치해야 하며 언제부터 그랬는지, 비용은 얼마인지, 숫자를 어디까지 믿을 수 있는지를 담아야 합니다. 로그인하지 않는 사람은 PDF로 받습니다.

앱이 DynamoDB에서 읽는 흐름은 7일 치입니다. 아카이브에는 2026-07-12부터의 흐름이 Parquet로 있고 Athena는 두 달 치를 몇 초에 집계합니다.

| 방식 | 장점 | 단점 |
|---|---|---|
| 1. 기존 화면에 항목을 추가한다 | 작업이 가장 적다 | 최근 1시간에 머문다. DynamoDB에서 7일을 읽으면 Pod가 수백만 행을 집계하는 동안 다른 요청이 기다린다 |
| 2. Athena가 아카이브를 집계한다 | 주간, 월간, 최대 31일의 임의 기간. Pod는 결과만 받는다. 끝난 기간은 언제 열어도 같은 숫자가 나온다 | 오늘 데이터는 없다 |
| 3. 방식 2를 예약 실행하고 메일로 보낸다 | 화면을 열지 않아도 도착한다 | 새 AWS 리소스와 발신 주소가 필요하다 |

## Decision

방식 2를 선택했습니다. 방식 3은 사용해 본 뒤 따로 결정합니다.

- **기간은 끝난 한국 날짜로 정합니다.** 주간은 월요일에 시작하고 월간은 달력의 한 달이며 직접 고른 기간은 최대 31일입니다. 하루는 자정에서 한 시간이 지나면 끝난 것으로 봅니다. 그때는 수집기와 Firehose의 처리가 끝나 있습니다. 아직 끝나지 않았거나 아카이브보다 먼저 시작하는 기간은 줄여서 보여 주지 않고 코드와 함께 거부합니다.
- **바로 앞의 같은 길이 기간과 하루 평균으로 비교합니다.** 달마다 날짜 수가 다르므로 모든 변화는 하루 평균의 변화입니다. 5분 단위 데이터가 95%보다 적게 모인 기간의 변화에는 표시를 붙입니다.
- **흐름은 한 번만 셉니다.** 두 모니터가 같은 흐름을 보고하므로 모든 쿼리는 버킷, 지표, 범주, `edge_hash`마다 가장 큰 값을 씁니다. 다른 화면의 `count-once.ts`와 같은 규칙입니다. 쿼리는 합계만 구하고 순위, 규칙, 문장은 테스트가 있는 코드에 둡니다.
- **조치 항목은 모델이 아니라 규칙으로 찾습니다.** 워크로드, 노드, 외부 서비스 사이의 통신에 네 규칙을 적용합니다. 전송량이 10 MB 이상인 날에 비율이 기준을 넘은 통신, 타임아웃이 계속된 통신(하루 288개 구간 중 12개 이상, 전송량 조건 없음), 전송량이 3배로 늘거나 절반으로 준 통신, 비용이 가장 많이 늘어난 통신 3개입니다. 비용 항목은 15개 안에 항상 자리가 있습니다. 계속된 타임아웃은 전송량이 거의 없을 때만 연결 실패로 씁니다. 항목에 쓰는 비율은 그 기준을 넘은 날의 값입니다. 기준은 읽는 사람의 설정이 아니라 제품의 기본값이므로 같은 링크를 연 사람은 같은 문서를 봅니다.
- **모델 하나로 네 가지 결과를 만듭니다.** 화면, PDF, Markdown 파일, CSV 파일이 같은 문장과 표를 씁니다(`lib/report/text.ts`, `tables.ts`).
- **PDF는 브라우저가 만듭니다.** 문서가 인쇄 규칙(A4, 제목, 기간, 쪽 번호)을 직접 가지고 있어 서버에 설치할 것이 없습니다.
- **완성한 리포트는 메모리에 두고 Athena는 결과를 7일 동안 보관합니다.** 끝난 날짜의 값은 바뀌지 않습니다. 읽지 못한 부분이 있는 리포트는 보관하지 않습니다.

## Consequences

- 최근 60분 리포트와 그 주소 `/api/reports`를 삭제했습니다. 최근 1시간은 운영 홈과 알림에서 봅니다.
- 쿼리가 실패한 부분에는 "읽지 못함"을 표시하고 나머지는 그대로 보여 줍니다.
- 시간별 집계를 읽는 화면보다 합계가 조금 클 수 있습니다. 시간별 집계는 한 시간의 흐름 중 큰 것만 저장합니다. 7일 동안의 차이는 0.007%였습니다(`docs/reference/data.md`).
- 새 기간을 열면 쿼리 4개를 실행하고 비교 기간이 있으면 5개를 실행합니다. 한 달과 그 앞 달의 리포트는 모두 합쳐 1.4 GB에서 1.8 GB를 스캔하므로 비용이 1센트가 되지 않고 5초에서 6초 뒤에 나옵니다. 워크그룹은 쿼리 하나가 2 GB를 넘으면 중단합니다.
- RTT와 NHI는 아카이브에 없습니다. CloudWatch에서 모든 모니터의 값만 읽으므로 네임스페이스 하나의 리포트에는 넣지 않고 그 사실을 적습니다.
- `lib/report/period.ts`의 `ARCHIVE_START`는 고정된 날짜입니다. 아카이브의 객체를 삭제하면 이 날짜도 바꿔야 합니다.
- Chrome과 Edge 131 이상이 아닌 브라우저에서는 여백의 제목과 쪽 번호가 인쇄되지 않을 수 있습니다.
