# ADR-022: The Parts of the Flow Windows Stay in Memory and Are Read Ahead

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted — 2026-12-31. Extends [ADR-007](ADR-007-in-process-version-cache-over-elasticache.md) and [ADR-009](ADR-009-hourly-rollup-tier.md).

## Context

The lists of the anomalies, the network analytics, the rankings of the operations home and the topology appeared late. Measured in production on 2026-12-31 (v0.19.0), for the first request after a collection:

| Page and range | Time until the content appeared |
|---|---|
| Anomalies, 1 hour | 4.8 s |
| Anomalies, 7 days | 16.2 s |
| Network analytics, 7 days | 9.6 s |
| Operations home, 24 hours | 5.5 s |

About 97 % of the server's time was reading rows from DynamoDB and decoding them. The calculation took 0.03 to 0.3 s. Decoding is work for the CPU, so more queries at the same time do not help (ADR-009, correction).

The cache of ADR-007 holds whole windows and drops all of them with every collection, and again at every 5-minute boundary. Each range, each comparison with the period before and each pod had its own copy. So the first person after every collection waited for up to 336 hours of rows, although one or two buckets had changed.

| Approach | For | Against |
|---|---|---|
| 1. Show the result of the collection before while the new one loads | Small change | Values are 5 minutes older without saying so, chat and page can differ, and the first request after a start still waits |
| 2. The collector stores the finished result of every page | Fast from the first request | Each page, filter, threshold and role is a result of its own, and every changed rule needs the old results again |
| 3. Keep the parts of the windows instead of whole windows, and read them ahead | Every page and filter gets faster, with the same values as before | Each pod keeps two weeks of rows in memory |

## Decision

Approach 3.

- **A part** is one 5-minute bucket or one hour (`app/src/lib/flow-parts.ts`). All windows are put together from the same parts. The caches of ADR-007 stay on top of them.
- **When a part is final** follows from the collector, not from a guess. A 5-minute bucket is final 10 minutes after its start, because a collection ends at most 270 s after it began. An hour is final when the collector has marked it (`HROLL#done`), and the mark is read before the rows. A final hour is read consistently, because its mark can be readable a moment before its last rows. Every other part is read again with each collection. Without an answer about the marks no hour is final.
- **Reading ahead.** Each pod reads 6 hours of buckets and two weeks of hours when it starts (`app/src/instrumentation.ts`), one part after the other and the newest first. After that it looks for a new collection every 20 seconds and reads what is new. A development server does not read ahead.
- **Memory.** Equal names, addresses and paths are one object for all rows. Three days had 140,000 of these values and 1,129 different ones. The keys of the table are not kept. Buckets older than 7 hours and hours older than two weeks are dropped.
- A window up to 3 hours never waits for a part that a longer window has queued.
- **A query without an answer ends after 15 seconds** and is tried three times. Without that limit every window with the part would wait until the pod restarts.

## Consequences

- Measured with live data on the same machine, first request after a collection: anomalies over 7 days 0.18 s instead of 8.0 s, over 1 hour 0.03 to 0.27 s instead of 0.77 s. Network analytics, topology, operations home and cost answered in 0.3 s or less for every range.
- In production (v0.20.0, 2026-12-31) the content of the anomalies, the network analytics over 7 days, the operations home over 24 hours and the topology appeared within 1.0 s. The two pods needed 33 and 58 s for reading ahead after their start.
- The old and the new build gave the same values for 78 requests at the same collection.
- A pod uses about 450 MB instead of 300 to 400 MB. Reading ahead takes about 20 s after a start, and other requests waited 0.25 s at most during that time. Until it is done, a long range is as slow as before.
- DynamoDB is read less: a part is read once per pod, not once per range and collection. Without visitors a pod reads two or three buckets every five minutes. A start of a pod costs about 0.02 USD of reads.
- Whoever corrects stored flows by hand has to restart the pods, because final parts are not read again.
- `isFlowsWindowCached` is true when all parts of a window are in memory. The system map says "from memory" more often now, which is what happens.

---

<a id="korean"></a>

# 한국어

## Status

승인됨(2026-12-31). [ADR-007](ADR-007-in-process-version-cache-over-elasticache.md)과 [ADR-009](ADR-009-hourly-rollup-tier.md)를 확장합니다.

## Context

이상 징후 목록, 네트워크 분석, 운영 홈의 순위, 토폴로지가 늦게 나타났습니다. 2026-12-31에 운영 환경(v0.19.0)에서 수집 직후 첫 요청을 측정한 값입니다.

| 화면과 기간 | 내용이 나타날 때까지 걸린 시간 |
|---|---|
| 이상 징후, 1시간 | 4.8초 |
| 이상 징후, 7일 | 16.2초 |
| 네트워크 분석, 7일 | 9.6초 |
| 운영 홈, 24시간 | 5.5초 |

서버 시간의 약 97%가 DynamoDB에서 행을 읽고 해석하는 시간이었습니다. 계산은 0.03~0.3초였습니다. 해석은 CPU 작업이라 동시에 조회하는 수를 늘려도 빨라지지 않습니다(ADR-009의 정정).

ADR-007의 캐시는 윈도우 전체를 보관하고, 수집이 끝날 때와 5분 경계를 넘을 때마다 전부 버립니다. 기간마다, 이전 기간과의 비교마다, Pod마다 따로 읽었습니다. 그래서 바뀐 버킷은 한두 개인데도 수집 직후에 처음 조회하는 사람은 최대 336시간의 행을 기다렸습니다.

| 방식 | 장점 | 단점 |
|---|---|---|
| 1. 새 결과를 읽는 동안 이전 수집의 결과를 보여 준다 | 변경이 작다 | 5분 전 값인데 화면에 표시되지 않고 채팅과 화면의 값이 다를 수 있다. 시작 직후 첫 요청은 그대로 느리다 |
| 2. 수집기가 화면마다 완성된 결과를 저장한다 | 첫 요청부터 빠르다 | 화면, 필터, 기준값, 역할마다 결과가 따로 필요하고 규칙이 바뀌면 이전 결과도 다시 만들어야 한다 |
| 3. 윈도우 전체가 아니라 구간을 보관하고 미리 읽는다 | 모든 화면과 필터가 빨라지고 값은 전과 같다 | Pod마다 2주치 행을 메모리에 둔다 |

## Decision

3번 방식을 선택했습니다.

- **구간**은 5분 버킷 하나 또는 한 시간입니다(`app/src/lib/flow-parts.ts`). 모든 윈도우를 같은 구간으로 만듭니다. ADR-007의 캐시는 그 위에 그대로 있습니다.
- **구간이 확정되는 시점**은 추정하지 않고 수집기의 동작으로 정합니다. 수집은 시작하고 최대 270초 안에 끝나므로 5분 버킷은 시작 10분 뒤에 확정됩니다. 한 시간은 수집기가 완료 표시(`HROLL#done`)를 남기면 확정되고, 표시는 행보다 먼저 읽습니다. 완료 표시가 마지막 행보다 먼저 읽힐 수 있어 확정된 시간은 strongly consistent read로 읽습니다. 나머지 구간은 수집할 때마다 다시 읽습니다. 완료 표시를 읽지 못하면 어떤 시간도 확정으로 보지 않습니다.
- **미리 읽기.** Pod는 시작할 때 버킷 6시간과 시간 합계 2주를 최신 구간부터 하나씩 읽습니다(`app/src/instrumentation.ts`). 그 뒤에는 20초마다 새 수집이 있는지 확인하고 새 구간만 읽습니다. 개발 서버는 미리 읽지 않습니다.
- **메모리.** 같은 이름, 주소, 경로는 모든 행이 객체 하나를 함께 씁니다. 3일치에는 이런 값이 14만 개 있었고 서로 다른 값은 1,129개였습니다. 테이블의 키는 보관하지 않습니다. 7시간이 지난 버킷과 2주가 지난 시간은 버립니다.
- 3시간 이하 윈도우는 더 긴 윈도우가 대기열에 넣은 구간을 기다리지 않습니다.
- **응답이 없는 조회는 15초 뒤에 끝내고** 세 번까지 시도합니다. 이 제한이 없으면 그 구간을 쓰는 모든 윈도우가 Pod를 다시 시작할 때까지 기다립니다.

## Consequences

- 같은 서버에서 실제 데이터로 수집 직후 첫 요청을 측정했습니다. 이상 징후 7일은 8.0초에서 0.18초로, 1시간은 0.77초에서 0.03~0.27초로 줄었습니다. 네트워크 분석, 토폴로지, 운영 홈, 비용은 모든 기간에서 0.3초 안에 응답했습니다.
- 운영 환경(v0.20.0, 2026-12-31)에서는 이상 징후, 네트워크 분석 7일, 운영 홈 24시간, 토폴로지의 내용이 1.0초 안에 나타났습니다. 두 Pod는 시작 후 미리 읽는 데 33초와 58초가 걸렸습니다.
- 같은 수집 시각에 이전 빌드와 새 빌드로 요청 78개를 비교했고 값이 같았습니다.
- Pod의 메모리는 300~400MB에서 약 450MB가 됩니다. 시작 후 미리 읽는 데 약 20초가 걸리고 그동안 다른 요청은 최대 0.25초를 기다렸습니다. 미리 읽기가 끝나기 전에는 긴 기간이 전처럼 느립니다.
- DynamoDB 읽기는 줄어듭니다. 기간과 수집마다 읽던 구간을 Pod마다 한 번만 읽습니다. 방문자가 없을 때 Pod는 5분마다 버킷 두세 개를 읽습니다. Pod를 한 번 시작할 때 드는 읽기 비용은 약 0.02 USD입니다.
- 저장된 흐름을 직접 고치면 Pod를 다시 시작해야 합니다. 확정된 구간은 다시 읽지 않습니다.
- `isFlowsWindowCached`는 윈도우의 모든 구간이 메모리에 있어도 참입니다. 그래서 시스템 구조 화면에 메모리에서 읽었다는 표시가 전보다 자주 나오며, 실제 동작과 같습니다.
