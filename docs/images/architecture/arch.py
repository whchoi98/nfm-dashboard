"""Architecture figure of docs/architecture.md: the collection line to the user and its three branches.

FIG_LANG=en builds the English figure, FIG_LANG=ko the Korean one; T_EN and T_KO hold the same keys. Build both
after a change of a component (infokit.py and buildkit.py are copies of the aws-infographic skill, not in git):

  cd docs/images/architecture
  for l in en ko; do FIG_LANG=$l uv run --no-project --with playwright==1.64.1 --with pillow \
    python buildkit.py build arch:01-architecture-$l; done

Colors: orange for the main line, blue for compute, yellow for storage, purple for AI, slate for everything else.
"""
import os

from infokit import CODE_FAMILY, THEMES, Doc, cw, footer_note, header, rw, section, wrap_balanced

THEMES["dark"].update(slate="#A6ABBE", slateF="#A6ABBE")
THEMES["light"].update(slate="#5F6B7A", slateF="#8A94A2")

LAMBDA = "service/AWS-Lambda"
DDB = "service/Amazon-DynamoDB"
EVENTS = "service/Amazon-EventBridge"
CW = "service/Amazon-CloudWatch"
R53 = "service/Amazon-Route-53"
EKS = "service/Amazon-Elastic-Kubernetes-Service"
ALB = "service/Elastic-Load-Balancing"
CF = "service/Amazon-CloudFront"
COGNITO = "service/Amazon-Cognito"
HOSE = "service/Amazon-Data-Firehose"
S3 = "service/Amazon-Simple-Storage-Service"
ATHENA = "service/Amazon-Athena"
SNS = "service/Amazon-Simple-Notification-Service"
BEDROCK = "service/Amazon-Bedrock"
AGENTCORE = "service/Amazon-Bedrock-AgentCore"
USERS = "resource/Users"

T_EN = dict(
    title="NFM Dashboard Architecture",
    sub_en="One line from collection to the user",
    sub_ko="Archive, incidents and AI chat branch off",
    note="Orange: the main line, every 5 minutes and every page. Gray: branches and single reads",
    s1=("Collection", "one cycle every 5 minutes"),
    s2=("Dashboard", "pods without a public address"),
    s3=("Archive", "beyond the 7 days of DynamoDB"),
    s4=("Incidents", "every new cycle judged"),
    s5=("AI chat", "figures before the answer"),
    nfm=("Network Flow Monitor", ["Top contributors", "Workload Insights"]),
    dns=("DNS query logs", ["Route 53 Resolver, CoreDNS", "counted by Logs Insights"]),
    cron5=("EventBridge Scheduler", ["Every 5 minutes"]),
    collector=("Collector Lambda", ["Queries each monitor", "Hourly rollups", "Snapshot and cycle status"]),
    ddb=("DynamoDB", ["Flows: 7 days", "Hourly rollups: 15 days", "Snapshots, DNS, status"]),
    pods=("Pods on Amazon EKS", ["2 replicas, Next.js 16", "Pages and API routes", "Analytics inside the app", "Flow windows in memory"]),
    alb=("Internal ALB", []),
    cf=("CloudFront", []),
    users=("Users", []),
    vpco="VPC origin",
    cwm=("CloudWatch metrics", ["Read by the pods", "KPIs, RTT, health"]),
    cognito=("Amazon Cognito", ["Login with PKCE", "Token check in the pods"]),
    stream="DynamoDB Stream",
    read="new cycle",
    ask="questions",
    transform=("archive-transform", ["Lambda, flow rows only"]),
    hose=("Data Firehose", ["Parquet, one folder a day"]),
    s3b=("S3 archive", ["Kept past the 7 days"]),
    athena=("Glue and Athena", ["Queried with SQL"]),
    out3=["/history", "/reports"],
    cron1=("EventBridge Scheduler", ["Every minute"]),
    judge=("Judge Lambda", ["Rules of the home page", "First analysis by Bedrock"]),
    inc=("DynamoDB", ["Incidents, notes, owners"]),
    sns=("Amazon SNS", ["Messages, off by default"]),
    out4=["/incidents"],
    decider=("Decider", ["Kind of a typed question", "Own GPU node, optional"]),
    bedrock=("Amazon Bedrock", ["Explains the figures", "Streamed answer"]),
    tools=("3 tool Lambdas", ["NFM, DynamoDB, network", "27 read-only tools"]),
    gateway=("AgentCore Gateway", ["MCP, signed with SigV4", "Called by the pods"]),
    out5=["/api/ai", "/api/diagnose"],
    to="Served by the pods",
)

T_KO = dict(
    title="NFM Dashboard 아키텍처",
    sub_en="수집에서 사용자까지 하나의 흐름",
    sub_ko="아카이브, 이상 이력, AI 챗봇은 분기",
    note="주황: 5분마다의 수집과 모든 화면이 지나는 주 흐름. 회색: 분기와 개별 조회",
    s1=("수집", "5분마다 한 번"),
    s2=("대시보드", "공개 주소가 없는 Pod"),
    s3=("아카이브", "DynamoDB의 7일 이후 보관"),
    s4=("이상 이력", "새 수집마다 판정"),
    s5=("AI 챗봇", "답변보다 먼저 보이는 수치"),
    nfm=("Network Flow Monitor", ["상위 기여자 플로우", "Workload Insights"]),
    dns=("DNS 쿼리 로그", ["Route 53 Resolver, CoreDNS", "Logs Insights로 집계"]),
    cron5=("EventBridge Scheduler", ["5분마다 실행"]),
    collector=("수집 Lambda", ["모니터별 쿼리", "시간 단위 합계", "스냅샷과 수집 상태"]),
    ddb=("DynamoDB", ["플로우: 7일", "시간 합계: 15일", "스냅샷, DNS, 상태"]),
    pods=("Amazon EKS의 Pod", ["replica 2개, Next.js 16", "화면과 API 라우트", "앱 내부 분석", "메모리의 플로우 구간"]),
    alb=("내부 ALB", []),
    cf=("CloudFront", []),
    users=("사용자", []),
    vpco="VPC Origin",
    cwm=("CloudWatch 지표", ["Pod가 직접 조회", "KPI, RTT, 상태 지표"]),
    cognito=("Amazon Cognito", ["PKCE 로그인", "Pod에서 토큰 확인"]),
    stream="DynamoDB Stream",
    read="새 수집",
    ask="질문",
    transform=("archive-transform", ["Lambda, 플로우만 변환"]),
    hose=("Data Firehose", ["Parquet, 날짜별 폴더"]),
    s3b=("S3 아카이브", ["7일 이후에도 보관"]),
    athena=("Glue와 Athena", ["SQL로 조회"]),
    out3=["/history", "/reports"],
    cron1=("EventBridge Scheduler", ["1분마다 실행"]),
    judge=("판정 Lambda", ["운영 홈과 같은 규칙", "1차 분석은 Bedrock"]),
    inc=("DynamoDB", ["이상, 메모, 담당자"]),
    sns=("Amazon SNS", ["메시지, 기본값은 꺼짐"]),
    out4=["/incidents"],
    decider=("Decider", ["입력한 질문의 종류 판단", "전용 GPU 노드, 선택 항목"]),
    bedrock=("Amazon Bedrock", ["수치 설명", "스트리밍 답변"]),
    tools=("도구 Lambda 3개", ["NFM, DynamoDB, 네트워크", "읽기 전용 도구 27개"]),
    gateway=("AgentCore Gateway", ["MCP, SigV4 서명", "Pod가 호출"]),
    out5=["/api/ai", "/api/diagnose"],
    to="Pod가 제공",
)

T = T_EN if os.environ.get("FIG_LANG", "ko") == "en" else T_KO
MAIN, SIDE = "orange", "slate"


def chip(d, x, y, s, size=15, h=28, pad=9, box=None):
    """A name as the code spells it. Returns its width."""
    w = cw(s, size) + 2 * pad
    d.rect(x, y, w, h, rx=7, fill="panel", stroke="chipline", sw=1.1)
    d.text(x + pad, y + h / 2 + size * 0.35, s, size, 400, "text", box=box, family=CODE_FAMILY)
    return w


def comp(d, x, y, w, h, s, icon, color=None, chips=(), isz=38, tsize=18, ssize=16):
    """A component: icon and name on the first row, then its names in code and its facts."""
    box = (x, y, w, h)
    d.rect(x, y, w, h, rx=12, fill=color + "F" if color else "panel", fo=0.08 if color else None,
           stroke=color or "line2", sw=1.5)
    d.icon(icon, x + 12, y + 12, isz)
    title = wrap_balanced(s[0], tsize, 700, w - isz - 32)
    ty = y + 12 + isz / 2 + tsize * 0.36 - (len(title) - 1) * 11
    for i, ln in enumerate(title):
        d.text(x + 12 + isz + 10, ty + i * 22, ln, tsize, 700, "text", box=box)
    cy = y + 12 + isz + 10
    for c in chips:
        chip(d, x + 14, cy, c, box=box)
        cy += 34
    cy += 2 if chips else 0
    for ln in s[1]:
        d.text(x + 14, cy + ssize, ln, ssize, 400, "text2", box=box)
        cy += 25


def node(d, x, y, w, h, s, icon):
    """A station of the request path: icon above its name."""
    d.rect(x, y, w, h, rx=12, fill="panel", stroke="line2", sw=1.5)
    d.icon(icon, x + w / 2 - 22, y + 16, 44)
    d.text(x + w / 2, y + h - 20, s[0], 17, 700, "text", "middle", box=(x, y, w, h))


def served(d, x, y, w, paths):
    """What a branch gives back to the pods: a label and the addresses."""
    d.rect(x, y, w, 50, rx=12, fill="orangeF", fo=0.06, stroke=MAIN, sw=1.3)
    d.icon(EKS, x + 12, y + 10, 30)
    d.text(x + 54, y + 31, T["to"], 16, 700, "text", box=(x, y, w, 50))
    cx = x + 54 + rw(T["to"], 16, 700) + 16
    for p in paths:
        cx += chip(d, cx, y + 11, p, box=(x, y, w, 50)) + 10


def label(d, x, y, s, anchor="start"):
    d.text(x, y, s, 15, 700, "muted", anchor)


def landscape(theme):
    d = Doc(1920, 1080, theme)
    d.rect(0, 0, 1920, 1080, fill="bg")
    header(d, 48, 76, T["title"], T["sub_en"], T["sub_ko"])
    y1, h1, y2 = 140, 346, 546
    h2 = 1044 - y2
    section(d, 48, y1, 872, h1, 1, *T["s1"])
    section(d, 972, y1, 900, h1, 2, *T["s2"])
    cols = [(48, 576), (644, 576), (1240, 632)]
    for i, (x, w) in enumerate(cols):
        section(d, x, y2, w, h2, i + 3, *T[f"s{i + 3}"])

    # ---- 1: sources, collector, hot store
    top, ih = y1 + 66, h1 - 88
    comp(d, 72, top, 258, 121, T["nfm"], CW)
    comp(d, 72, top + 137, 258, 121, T["dns"], R53)
    comp(d, 370, top, 262, 90, T["cron5"], EVENTS)
    comp(d, 370, top + 118, 262, ih - 118, T["collector"], LAMBDA, "blue")
    comp(d, 672, top, 224, ih, T["ddb"], DDB, "yellow", ["nfm-dashboard-flows", "nfm-dashboard-meta"])
    jx = 350
    d.arrow([(330, top + 60), (jx, top + 60), (jx, top + 188), (366, top + 188)], MAIN, 2.2)
    d.arrow([(330, top + 198), (jx, top + 198), (jx, top + 188), (366, top + 188)], MAIN, 2.2, head=False)
    d.arrow([(501, top + 90), (501, top + 114)], SIDE, 2)
    d.arrow([(632, top + 188), (668, top + 188)], MAIN, 2.2)

    # ---- 2: pods and the way of a request
    comp(d, 996, top, 276, ih, T["pods"], EKS, "blue")
    d.arrow([(896, top + 129), (992, top + 129)], MAIN, 2.6)
    nh = 112
    ax, cx, ux = 1318, 1556, 1730
    node(d, ax, top, 132, nh, T["alb"], ALB)
    node(d, cx, top, 130, nh, T["cf"], CF)
    node(d, ux, top, 118, nh, T["users"], USERS)
    ny = top + nh / 2
    d.arrow([(ux, ny), (cx + 134, ny)], MAIN, 2.6)
    d.arrow([(cx, ny), (ax + 136, ny)], MAIN, 2.6)
    label(d, (ax + 132 + cx) / 2, ny - 12, T["vpco"], "middle")
    d.arrow([(ax, ny), (1276, ny)], MAIN, 2.6)
    ry = top + nh + 25
    comp(d, 1318, ry, 254, 121, T["cwm"], CW)
    comp(d, 1594, ry, 254, 121, T["cognito"], COGNITO)
    d.arrow([(1318, ry + 60), (1276, ry + 60)], SIDE, 2)
    d.arrow([(ux + 59, top + nh), (ux + 59, ry - 4)], SIDE, 2)

    # ---- from the hot store and the pods to the three branches
    b1, mid = top + ih, (y1 + h1 + y2) / 2
    d.arrow([(740, b1), (740, mid), (336, mid), (336, y2 - 4)], SIDE, 2.2)
    label(d, 538, mid - 9, T["stream"], "middle")
    d.arrow([(830, b1), (830, y2 - 4)], SIDE, 2.2)
    label(d, 844, mid + 6, T["read"])
    d.arrow([(1134, b1), (1134, mid), (1556, mid), (1556, y2 - 4)], SIDE, 2.2)
    label(d, 1345, mid - 9, T["ask"], "middle")

    # ---- the grid of a branch: two rows of two components, then what the pods serve
    r1, rh, gap = y2 + 66, 150, 28
    r2 = r1 + rh + gap
    oy = 1044 - 22 - 50

    def grid(x, w):
        cw_ = (w - 48 - 40) / 2
        return x + 24, x + 24 + cw_ + 40, cw_

    # 3: stream, Firehose, S3, Athena
    a, b, w = grid(*cols[0])
    comp(d, a, r1, w, rh, T["transform"], LAMBDA, "blue")
    comp(d, b, r1, w, rh, T["hose"], HOSE, None, ["nfm-dashboard-flow-archive"])
    comp(d, b, r2, w, rh, T["s3b"], S3, "yellow", ["flows/dt=YYYY-MM-DD/"])
    comp(d, a, r2, w, rh, T["athena"], ATHENA, None, ["flows_archive"])
    d.arrow([(a + w, r1 + rh / 2), (b - 4, r1 + rh / 2)], SIDE, 2.2)
    d.arrow([(b + w / 2, r1 + rh), (b + w / 2, r2 - 4)], SIDE, 2.2)
    d.arrow([(b, r2 + rh / 2), (a + w + 4, r2 + rh / 2)], SIDE, 2.2)
    d.arrow([(a + w / 2, r2 + rh), (a + w / 2, oy - 4)], SIDE, 2.2)
    served(d, a, oy, cols[0][1] - 48, T["out3"])

    # 4: judge, its table and its messages
    a, b, w = grid(*cols[1])
    comp(d, a, r1, w, rh, T["cron1"], EVENTS)
    comp(d, b, r1, w, rh, T["judge"], LAMBDA, "blue", ["nfm-incidents-judge"])
    comp(d, a, r2, w, rh, T["inc"], DDB, "yellow", ["nfm-incidents"])
    comp(d, b, r2, w, rh, T["sns"], SNS, None, ["nfm-incidents"])
    d.arrow([(a + w, r1 + rh / 2), (b - 4, r1 + rh / 2)], SIDE, 2.2)
    my = r1 + rh + gap / 2
    d.arrow([(b + 50, r1 + rh), (b + 50, my), (a + w / 2, my), (a + w / 2, r2 - 4)], SIDE, 2.2)
    d.arrow([(b + w / 2 + 20, r1 + rh), (b + w / 2 + 20, r2 - 4)], SIDE, 2.2)
    d.arrow([(a + w / 2, r2 + rh), (a + w / 2, oy - 4)], SIDE, 2.2)
    served(d, a, oy, cols[1][1] - 48, T["out4"])

    # 5: the question, the model and its tools
    a, b, w = grid(*cols[2])
    comp(d, a, r1, w, rh, T["decider"], EKS, "purple")
    comp(d, b, r1, w, rh, T["bedrock"], BEDROCK, "purple")
    comp(d, a, r2, w, rh, T["tools"], LAMBDA, "blue")
    comp(d, b, r2, w, rh, T["gateway"], AGENTCORE, "purple", ["nfm-gateway"])
    d.arrow([(a + w, r1 + rh / 2), (b - 4, r1 + rh / 2)], SIDE, 2.2)
    d.arrow([(b + w / 2, r1 + rh), (b + w / 2, r2 - 4)], SIDE, 2.2)
    d.arrow([(b, r2 + rh / 2), (a + w + 4, r2 + rh / 2)], SIDE, 2.2)
    served(d, a, oy, cols[2][1] - 48, T["out5"])
    footer_note(d, 1872, 1066, T["note"])
    return d.svg()
