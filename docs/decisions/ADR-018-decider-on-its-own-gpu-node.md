# ADR-018: The Decider Runs on a GPU Node of Its Own

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted — 2026-12-31. It decides where the classifier of [ADR-016](ADR-016-figures-before-the-answer.md) runs. Operation: [the runbook](../runbooks/decider.md).

## Context

The chat needs a classifier that names the analysis of a typed question within a second. Three ways were compared on 12 questions (2026-12-30).

| Approach | For | Against |
|---|---|---|
| 1. Haiku 5.5 on Bedrock | 12 of 12 right, no server, cost only per question | 665 ms per question |
| 2. The Decider that `ow-on-gpu` already runs | No further GPU | Its VPC has no connection to `icn-vpc-01`, and the two projects would share one server that takes one request at a time |
| 3. A Decider of its own in `icn-eks-01` | 161 ms, the question stays in the cluster, no effect of others | About 1,695 USD a month, used or not |

Approach 1 was recommended for its cost. The owner of the dashboard chose approach 3 with a dedicated `g6e.xlarge`.

## Decision

- **One node, one pod.** A NodePool `nfm-decider` allows exactly one GPU and only `g6e.xlarge` on demand. Its taint has a value of its own, so other GPU work of the cluster does not land there. An empty node ends after 10 minutes, so zero replicas stop the cost.
- **Own copies.** Model files and image are copied into a bucket and a repository of the stack `NfmDash-Decider`. A change in `ow-on-gpu` does not reach the chat.
- **No existing stack changes.** The new stack holds the bucket, the repository, the read-only pod role and one alarm. The pod comes from `k8s/decider.yaml` through `scripts/deploy-decider.sh`.
- **Only the dashboard reaches it.** The server has no login. It has no address outside the cluster, and a network policy lets in the dashboard pods on port 8080 only. The pod runs as a normal user with a read-only root file system.
- **One replica.** While the node is replaced, the chat answers with all tools (ADR-016). A second node would double the cost for a few minutes a month.
- **The alarm counts fallbacks, not a dead pod.** It fires when at least half of the typed questions got no answer in two 15-minute periods within 2 hours. A single period is the regular replacement of the node.

## Consequences

- Measured on 2026-12-31 in the cluster: 206 ms in the median, the right kind for 87 of 90 questions.
- It works on one question at a time. Four questions at the same moment were answered within 0.84 seconds; from five on some exceed the second of the app and get the answer with all tools.
- The price is fixed. A short answer from figures costs about 0.21 USD less than one with all tools. Even if every typed question were such a one, it would take about 8,000 a month to pay for the node. Below that it buys time, not money.
- The node is replaced at least every 30 days, and then the first start takes about 10 minutes.
- If no `g6e.xlarge` is available in the region, the pod waits and the chat works without it.

## Cheaper nodes, measured on 2026-12-31

A `g6.xlarge` (L4, 24 GB) costs 722 USD a month instead of 1,670. A temporary one answered the same 90 questions through the server of strands-decider 0.5.0. The limit of the app is one second.

| Node and model | Right / wrong / unsure | Median | Four at the same moment | 2,000 characters | GPU memory at most |
|---|---|---|---|---|---|
| `g6e.xlarge`, 12B (in use) | 87 / 1 / 2 | 206 ms | all within 0.84 s | not measured | not measured |
| `g6.xlarge`, 12B with 8 bits | 86 / 1 / 3 | 827 ms | the second after 1.7 to 1.9 s | 1.1 s | 14.4 GiB |
| `g6.xlarge`, 12B with 4 bits | 85 / 1 / 4 | 671 ms | the second after 1.4 to 1.6 s | 1.2 s | 8.1 GiB |
| `g6.xlarge`, E4B | 81 / 0 / 9 | 252 ms | the fourth after 1.0 s | 0.4 s | 14.8 GiB |
| `g6.xlarge`, 31B with 4 bits | 88 / 0 / 2 | 1,860 ms | the first after 1.9 to 2.1 s | 3.4 s | 18.5 GiB |

The 12B fits into the memory of the cheaper node but is too slow for two questions at the same moment. E4B is fast enough and leaves 9 of 90 questions to the slow answer instead of 2. A spot `g6e.xlarge` would cost about 830 USD a month and can be interrupted; AWS lists it in the class above 20% a month.

The owner of the dashboard decided to keep the `g6e.xlarge` on demand.

---

<a id="korean"></a>

# 한국어

## Status

승인됨(2026-12-31). [ADR-016](ADR-016-figures-before-the-answer.md)의 분류기를 어디에서 운영할지 정합니다. 운영 방법은 [런북](../runbooks/decider.md)에 있습니다.

## Context

챗봇에는 직접 입력한 질문이 어떤 분석인지 1초 안에 정하는 분류기가 필요합니다. 질문 12개로 세 가지 방식을 비교했습니다(2026-12-30).

| 방식 | 장점 | 단점 |
|---|---|---|
| 1. Bedrock의 Haiku 5.5 | 12개 중 12개가 맞음, 서버가 없음, 질문한 만큼만 비용 발생 | 질문당 665 ms |
| 2. `ow-on-gpu`가 이미 운영하는 Decider | GPU를 더 쓰지 않음 | VPC가 `icn-vpc-01`과 연결되어 있지 않고, 요청을 하나씩 처리하는 서버를 두 프로젝트가 함께 쓰게 됨 |
| 3. `icn-eks-01`의 전용 Decider | 161 ms, 질문이 클러스터 밖으로 나가지 않음, 다른 작업의 영향이 없음 | 사용량과 관계없이 한 달에 약 1,695 USD |

비용을 이유로 방식 1을 권고했고 대시보드 소유자가 전용 `g6e.xlarge`를 쓰는 방식 3을 선택했습니다.

## Decision

- **노드 하나, Pod 하나.** NodePool `nfm-decider`는 GPU 1개와 On-Demand `g6e.xlarge`만 허용합니다. taint 값이 따로 있어 클러스터의 다른 GPU 작업이 이 노드에 배치되지 않습니다. 빈 노드는 10분 뒤에 없어지므로 replica를 0으로 줄이면 비용이 멈춥니다.
- **자체 복사본.** 모델 파일과 이미지를 `NfmDash-Decider` 스택의 버킷과 저장소로 복사했습니다. `ow-on-gpu`가 바뀌어도 챗봇에는 영향이 없습니다.
- **기존 스택은 바꾸지 않습니다.** 새 스택에는 버킷, 저장소, 읽기 전용 Pod 역할, 알람 하나가 있습니다. Pod는 `scripts/deploy-decider.sh`가 `k8s/decider.yaml`로 만듭니다.
- **대시보드만 연결합니다.** 서버에 로그인이 없습니다. 클러스터 밖의 주소가 없고 NetworkPolicy가 대시보드 Pod의 8080 포트 연결만 허용합니다. Pod는 일반 사용자와 읽기 전용 루트 파일 시스템으로 실행합니다.
- **replica는 하나입니다.** 노드를 교체하는 동안 챗봇은 모든 도구를 쓰는 답변으로 진행합니다(ADR-016). 노드를 하나 더 두면 한 달에 몇 분을 위해 비용이 두 배가 됩니다.
- **알람은 멈춘 Pod가 아니라 대체 처리를 셉니다.** 2시간 안에 15분 구간 두 개에서 직접 입력한 질문의 절반 이상이 답을 받지 못하면 발생합니다. 한 구간만 그런 것은 정기적인 노드 교체입니다.

## Consequences

- 2026-12-31에 클러스터에서 측정한 중앙값은 206 ms이고 질문 90개 중 87개의 종류가 맞았습니다.
- 질문을 하나씩 처리합니다. 같은 순간의 질문 네 개는 0.84초 안에 끝났고 다섯 개부터는 일부가 앱의 제한 시간 1초를 넘어 모든 도구를 쓰는 답변을 받습니다.
- 비용은 고정입니다. 수치만으로 짧게 답하면 모든 도구를 쓸 때보다 약 0.21 USD가 덜 듭니다. 직접 입력한 질문이 모두 그런 질문이어도 한 달에 약 8,000개는 되어야 노드 비용이 상쇄됩니다. 그보다 적으면 비용이 아니라 시간을 줄이는 효과입니다.
- 노드는 적어도 30일마다 교체되고 그때 처음 시작하는 데 약 10분이 걸립니다.
- 리전에 쓸 수 있는 `g6e.xlarge`가 없으면 Pod는 기다리고 챗봇은 Decider 없이 동작합니다.

## 더 저렴한 노드 측정(2026-12-31)

`g6.xlarge`(L4, 24 GB)는 한 달 비용이 1,670 USD가 아닌 722 USD입니다. 시험용 노드를 만들어 strands-decider 0.5.0 서버로 같은 질문 90개를 측정했습니다. 앱의 제한 시간은 1초입니다.

| 노드와 모델 | 맞음 / 틀림 / 불확실 | 중앙값 | 같은 순간의 질문 4개 | 2,000자 질문 | GPU 메모리 최대 |
|---|---|---|---|---|---|
| `g6e.xlarge`, 12B(사용 중) | 87 / 1 / 2 | 206 ms | 모두 0.84초 안 | 측정하지 않음 | 측정하지 않음 |
| `g6.xlarge`, 12B 8비트 | 86 / 1 / 3 | 827 ms | 두 번째가 1.7~1.9초 | 1.1초 | 14.4 GiB |
| `g6.xlarge`, 12B 4비트 | 85 / 1 / 4 | 671 ms | 두 번째가 1.4~1.6초 | 1.2초 | 8.1 GiB |
| `g6.xlarge`, E4B | 81 / 0 / 9 | 252 ms | 네 번째가 1.0초 | 0.4초 | 14.8 GiB |
| `g6.xlarge`, 31B 4비트 | 88 / 0 / 2 | 1,860 ms | 첫 번째가 1.9~2.1초 | 3.4초 | 18.5 GiB |

12B는 저렴한 노드의 메모리에 들어가지만 두 질문이 겹치면 제한 시간을 넘습니다. E4B는 충분히 빠르지만 느린 답변으로 넘어가는 질문이 90개 중 2개에서 9개로 늘어납니다. 스팟 `g6e.xlarge`는 한 달에 약 830 USD이지만 중단될 수 있고 AWS는 월간 중단 빈도를 20% 초과 등급으로 분류합니다.

대시보드 소유자가 On-Demand `g6e.xlarge`를 유지하기로 결정했습니다.
