# ECS에서 EKS Pod로 앱 이전 설계

- **날짜:** 2026-12-30
- **상태:** 방향 승인(2026-12-30). 공식 주소는 `nfm.whchoi.net`이고 새 홈보다 먼저 이전한다. AWS 리소스는 아직 변경하지 않았고 전환 단계마다 따로 승인을 받는다.
- **구현 계획:** `docs/superpowers/plans/2026-12-30-eks-migration.md`
- **범위:** `infra`, `scripts`, 새 디렉터리 `k8s/`, 문서. 앱 코드는 변경하지 않는다. 수집 Lambda, DynamoDB, AgentCore, Athena는 그대로 둔다.
- **관계:** 운영 홈 개편(1단계)과 별개다. 두 작업이 바꾸는 파일은 문서를 빼면 겹치지 않는다.

"(설계자 결정)"은 사용자가 정한 것이 아니라 이 문서를 작성하면서 정한 것이다.

## 1. 요청

사용자가 정한 것은 다음과 같다.

- CloudFront, VPC Origin, ALB, EKS Pod 순서로 연결한다.
- VPC는 `icn-vpc-01`이다.
- CloudFront 배포판과 도메인은 그대로 둔다.

## 2. 확인한 사실 (2026-12-30, 조회만 함)

| 항목 | 값 |
|---|---|
| 현재 | CloudFront, 공개 ALB, ECS Fargate(arm64, 1 vCPU, 4GB, 1개). VPC는 `cc-on-bedrock-vpc` |
| 최근 14일 사용량 | CPU 평균 0.3%, 최대 44%. 메모리 평균 2.5%, 최대 7.4% |
| 대상 클러스터 | `icn-vpc-01`의 `icn-eks-01`, Kubernetes 1.37. 노드는 arm64이고 NodePool `general`을 쓸 수 있다 |
| 클러스터에 이미 있는 것 | AWS Load Balancer Controller 3.7.1, Pod Identity Agent, CloudWatch Observability, NFM 에이전트, GuardDuty 에이전트 |
| 네트워크 | Private 서브넷 4개(AZ마다 여유 IP 3,900개 이상), AZ마다 NAT Gateway, DynamoDB와 S3 Gateway endpoint, Bedrock Runtime과 SSM과 ECR의 Interface endpoint |
| VPC Origin | 계정 한도 25개 중 12개 사용. 서울 리전은 AZ 제한 없음 |
| 같은 구성의 선례 | `my-property`가 같은 클러스터에서 CloudFront, VPC Origin, 내부 ALB, Pod로 운영 중 |
| 앱 | DynamoDB에 쓰는 코드가 없다. 자격 증명은 SDK 기본 순서를 써서 Pod Identity로 바꿔도 코드 변경이 없다 |

### 먼저 해결할 문제

1. **`nfm.whchoi.net`과 인증서가 CDK에 없다.** 운영 배포판에만 있고 배포된 템플릿에도 없다. 지금 코드로 배포판을 변경하면 CloudFormation이 템플릿의 구성으로 덮어써 별칭과 인증서가 지워진다. 배포판에서 템플릿과 다른 항목은 이 두 가지뿐이다. 원본, 캐시 동작, WAF, 로그, HTTP 버전은 같다.
2. **로그인 주소가 `cloudfront.net`뿐이다.** `APP_URL`과 Cognito의 콜백이 `dv4r4bnlhlpcx.cloudfront.net`만 가리킨다. 코드상 `nfm.whchoi.net`에서 로그인하면 `cloudfront.net` 주소로 이동한다. 실제 로그인으로 시험하지는 않았다.
3. **`NfmDash-Ops`가 `NfmDash-App`의 ALB와 대상 그룹을 참조한다.** 경보를 새 ALB로 옮기기 전에는 기존 ALB를 삭제할 수 없다. 기존 ALB에는 삭제 방지도 설정돼 있다. 참조가 남은 채로 `NfmDash-App`의 내보내기(Export) 세 개가 템플릿에서 빠지면 배포가 실패한다. 원본을 먼저 바꾸고 경보를 나중에 옮기려면 내보내기를 코드로 고정해야 한다.

## 3. 방식 비교

| 방식 | 장점 | 단점 |
|---|---|---|
| A. CDK가 ALB와 대상 그룹을 만들고 `TargetGroupBinding`으로 Pod를 등록 | ALB, VPC Origin, 경보, CloudFront를 한 도구로 관리한다. Pod를 지워도 ALB가 남는다. `icn-eks-01`의 Argo CD와 `tickets-lab`이 `TargetGroupBinding`을 쓴다 | CDK와 Kubernetes 매니페스트를 순서대로 적용해야 한다 |
| B. Ingress가 ALB를 만듦 | `my-property`와 같다. Kubernetes만 보면 구성을 알 수 있다 | ALB 주소를 CDK에 다시 입력해야 하고, Ingress를 지우면 운영 ALB도 지워진다 |

**A를 권고한다.** 배포판을 이미 CDK가 관리하고 있어 VPC Origin과 경보가 ALB를 직접 참조할 수 있다.

## 4. 구성

**ALB와 VPC Origin** (새 스택 `NfmDash-Eks`, 설계자 결정)

- 내부 ALB를 Private 서브넷 4개에 만든다. HTTP 80, 유휴 시간 120초(채팅 스트리밍), 삭제 방지를 설정한다.
- ALB 보안 그룹은 `CloudFront-VPCOrigins-Service-SG`에서 오는 80번만 허용한다. 이 그룹은 `icn-vpc-01`에 이미 있다.
- 노드 보안 그룹(`sg-0838bf952d03658e0`)에 이 ALB에서 오는 3000번을 허용하는 규칙을 CDK로 추가한다. 같은 클러스터의 Argo CD, `my-property`, `tickets-lab`이 쓰는 방식이다.
- 대상 그룹은 IP 유형, 3000번, `/api/health`다. 등록 해제 대기 시간은 300초로 한다. 지금 값인 10초는 배포할 때 채팅 응답을 끊는다. 비정상 판정은 지금과 같이 15초 간격 5회다. 2026-07-15 장애에서 정한 값이라 바꾸지 않는다.
- VPC Origin은 HTTP 80, 읽기 60초, 유지 60초이고 `X-Origin-Verify` 헤더를 계속 보낸다. 앱의 미들웨어가 지금처럼 이 헤더를 확인한다.

**Pod** (네임스페이스 `nfm-dashboard`, 설계자 결정)

| 항목 | 값 | 이유 |
|---|---|---|
| 복제본 | 2개, AZ 분산, `PodDisruptionBudget` 최소 1개 | Karpenter가 노드를 통합할 때 중단되지 않게 한다 |
| 자원 | 요청 CPU 500m과 메모리 1GiB, 메모리 한도 4GiB, `NODE_OPTIONS=--max-old-space-size=3072` | 한도는 2026-07-14 장애 이후의 값을 유지한다 |
| 상태 확인 | readiness는 `/api/health`, liveness는 TCP와 긴 실패 허용 시간 | 무거운 계산 중에 Pod가 재시작을 반복하지 않게 한다 |
| 종료 | `preStop` 20초, 종료 유예 330초 | 채팅 응답은 최대 300초까지 이어진다. Next.js는 SIGTERM을 받으면 진행 중인 요청을 끝낸 뒤 종료한다(코드로 확인했고 실제 응답 중 교체는 3단계에서 시험한다) |
| 연결 유지 | `KEEP_ALIVE_TIMEOUT=125000` | ALB의 유휴 시간 120초보다 길어야 ALB가 닫힌 연결로 요청을 보내지 않는다. 지금은 Node 기본값 5초다 |
| 권한 | Pod Identity. DynamoDB는 읽기만 허용하고 나머지는 지금의 Task Role과 같게 한다 | 앱이 DynamoDB에 쓰지 않는다 |
| 비밀값 | 배포 스크립트가 Secrets Manager의 `nfm-dashboard/origin-verify`를 읽어 Kubernetes Secret으로 만든다 | 매니페스트와 Ingress annotation에 평문으로 남기지 않는다 |
| 보안 설정 | root가 아닌 사용자, 권한 상승 금지, 읽기 전용 파일 시스템 | 지금 이미지는 root로 실행된다. 쓰기가 필요한 경로는 시험으로 찾아 `emptyDir`로 연결한다 |
| 자동 계측 | OpenTelemetry와 Istio 사이드카를 끈다 | 같은 클러스터의 기존 서비스와 같다 |

복제본이 두 개면 메모리 캐시도 Pod마다 따로 있다. 첫 조회의 DynamoDB 읽기가 최대 두 배가 되고, 수집 직후 약 15초 동안 두 Pod의 값이 다를 수 있다. 로그인 정보는 쿠키에 있어 세션 고정은 필요 없다.

**도메인과 로그인**

- 별칭 `nfm.whchoi.net`, 현재 쓰는 `us-east-1` 인증서, 최소 TLS 버전 `TLSv1.2_2021`을 CDK에 추가한다.
- 공식 주소는 `nfm.whchoi.net`이다(사용자 승인). `APP_URL`을 이 주소로 바꾸고 Cognito에는 두 주소를 모두 등록한다. `cloudfront.net`으로 접속해 로그인하면 `nfm.whchoi.net`으로 이동한다. 로그인 쿠키는 주소마다 따로 저장되므로 `cloudfront.net`에 로그인해 있던 사용자는 새 주소에서 한 번 더 로그인한다.

## 5. 전환 순서

각 단계는 따로 배포하고, 확인한 뒤 다음으로 넘어간다. 운영 버전은 지금의 `a40ef7e`를 그대로 쓴다. 플랫폼 변경과 화면 변경을 분리해 문제의 원인을 구분하기 위해서다.

| 단계 | 작업 | 확인 | 되돌리기 |
|---|---|---|---|
| 1 | 별칭, 인증서, 로그인 주소를 CDK에 추가 | 배포 전 변경 세트에서 배포판의 바뀌는 속성을 확인. 배포 후 두 주소가 200이고 로그인이 `nfm.whchoi.net`에서 끝남 | 배포 전에는 변경 세트를 삭제한다. 배포 후에는 `APP_URL`만 이전 값으로 되돌리고 별칭과 인증서는 남긴다 |
| 2 | `NfmDash-Eks`와 Kubernetes 리소스 생성. ECS는 유지 | Pod 준비 완료, 대상 그룹 정상, `port-forward`로 `/api/health` 200과 헤더 없는 `/`의 403 확인 | 새 리소스만 삭제 |
| 3 | 임시 배포판을 새 VPC Origin에 연결해 시험 | 로그인을 뺀 API, 7일 조회, 채팅 스트리밍, Pod를 하나씩 종료하는 동안의 가용성 | 임시 배포판 삭제 |
| 4 | 운영 배포판의 원본을 VPC Origin으로 변경 | 두 주소의 로그인과 e2e 스모크, 5xx와 응답 시간 | 원본을 기존 ALB로 되돌려 배포 |
| 5 | 경보를 새 ALB로 이동 | 경보 세 개가 `OK` | 이전 참조로 배포 |
| 6 | 안정된 뒤 ECS 서비스와 기존 ALB 삭제. 시점은 사용자가 정한다 | 삭제할 리소스 목록을 먼저 보고하고 승인을 받음 | 코드를 되돌려 다시 생성 |

- CloudFront의 continuous deployment는 HTTP/3를 켠 배포판에 쓸 수 없다(AWS 문서). 지금 배포판이 HTTP/3를 쓰므로 3단계에서 임시 배포판을 쓴다. 임시 배포판에서는 Cognito 콜백이 맞지 않아 로그인을 시험할 수 없다. 로그인은 4단계에서 확인한다.
- 4단계에서 설정이 퍼지는 동안 엣지마다 다른 원본을 쓴다. 양쪽이 같은 버전으로 동작하고 있어 중단은 없을 것으로 예상한다. 측정한 결과는 아니다.
- 이후 CloudFront가 쓰고 있는 VPC Origin의 포트나 프로토콜은 바로 바꿀 수 없다. 새 VPC Origin을 만들어 옮겨야 한다.

## 6. 완료 기준

1. `nfm.whchoi.net`과 `dv4r4bnlhlpcx.cloudfront.net`이 모두 새 Pod의 응답을 반환한다.
2. 배포판 ID와 DNS 레코드가 바뀌지 않았다.
3. 내부 ALB에 공인 주소가 없고, 헤더가 없는 요청은 403을 받는다.
4. 로그인, 7일 조회, 채팅, 수동 수집이 동작한다.
5. Pod를 하나씩 종료해도 `/api/health`가 계속 200을 반환한다.
6. 경보 세 개가 새 ALB를 보고 `OK` 상태다.
7. `cdk diff`에 배포판의 별칭과 인증서 차이가 없다.

## 7. 이번에 하지 않는 것

- 수집 Lambda를 Pod로 옮기는 것
- Argo CD로 배포하는 것. 이 저장소의 배포 스크립트로 먼저 옮기고 이후에 검토한다.
- 디시전 모델 연결. 2단계 챗봇 설계에서 다룬다. `ow-on-gpu`의 VPC와 `icn-vpc-01` 사이에는 피어링이나 Transit Gateway 연결이 없다.
- `icn-eks-01`을 보는 NFM 모니터를 대시보드에 추가하는 것

## 8. 남은 결정

6단계에서 ECS와 기존 ALB를 삭제하는 시점만 정하지 않았다. 새 구성이 7일 동안 경보 없이 동작한 뒤를 권고하며, 삭제할 리소스 목록을 먼저 보고하고 승인을 받는다.
