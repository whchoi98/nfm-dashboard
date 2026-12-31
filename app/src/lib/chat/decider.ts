// Asks the Strands Decider which analysis a question needs. Any trouble with it is a state, not an
// exception: the question is then answered as it is without a Decider. One line per call is logged,
// without the question. The server runs one request at a time and has no authentication.
import { ANALYSIS_KINDS, type AnalysisKind, type Decision, type DeciderState } from './types';

const TIMEOUT_MS = 1000;
const MIN_CONFIDENCE = 0.6;
const FAILURES_BEFORE_PAUSE = 3;
const PAUSE_MS = 30_000;
/** The end of a long text says what is wanted. */
const MAX_STATE = 2000;

const CRITERIA: Record<AnalysisKind, string> = {
  attention: '지금 이상 징후나 확인해야 할 문제가 있는지 묻는 요청',
  reliability: '재전송, 타임아웃, 끊김 같은 통신 품질과 그 원인을 묻는 요청',
  latency: '지연, 응답 속도, 왕복 시간(RTT)을 묻는 요청',
  cost: '데이터 전송 비용이나 요금, 가용 영역 사이에서 과금되는 통신을 묻는 요청',
  changes: '이전 기간보다 늘거나 줄어든 통신, 급증과 급감을 묻는 요청',
  traffic: '전송량이 많은 Pod, 서비스, 네임스페이스, 통신의 순위를 묻는 요청',
  workload: '이름을 적은 워크로드나 Pod 하나의 통신 상대와 상태를 묻는 요청',
  dns: 'DNS 조회, 도메인, 이름 해석 실패를 묻는 요청',
  collection: '모니터, 에이전트, 데이터 수집이 정상인지 묻는 요청',
  none: '개념이나 사용법 설명, 인사, VPC나 보안 그룹 같은 AWS 설정 조회처럼 위 항목에 들지 않는 요청',
};
const QUESTIONS = {
  kind: { type: 'choice', instructions: '이 요청에 맞는 분석을 고르세요.', criteria: CRITERIA },
  deep: { type: 'noul', instructions: '이 요청에 답하려면 원인 분석처럼 여러 단계를 거친 추론이 필요합니까?' },
  resources: { type: 'noul',
    instructions: '이 요청이 보안 그룹, 라우팅 테이블, 서브넷, NAT Gateway 같은 AWS 리소스의 설정 내용을 묻습니까?' },
};

let failures = 0;
let pausedUntil = 0;

const decision = (state: DeciderState, rest: Partial<Decision> = {}): Decision =>
  ({ by: 'decider', state, kind: null, confidence: null, deep: false, resources: false, ms: null, ...rest });

const isShare = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;

/**
 * Measured with 60 questions (2026-12-31): in the middle no question that needs it is missed and one
 * of about 45 gets it for nothing. Yes unless it is a clear no gave two of three questions a long answer.
 */
function yes(answer: { noul?: unknown } | undefined): boolean {
  if (!isShare(answer?.noul)) throw new Error('no yes or no answer');
  return answer.noul >= 0.5;
}

function read(body: { answers?: Record<string, Record<string, unknown> | undefined> }): Partial<Decision> & { state: DeciderState } {
  const { choice, confidence } = body.answers?.kind ?? {};
  if (!ANALYSIS_KINDS.includes(choice as AnalysisKind) || !isShare(confidence)) throw new Error('no choice');
  const rest = { confidence, deep: yes(body.answers?.deep), resources: yes(body.answers?.resources) };
  return confidence < MIN_CONFIDENCE
    ? { state: 'unsure', ...rest }
    : { state: 'answered', kind: choice as AnalysisKind, ...rest };
}

const url = () => process.env.DECIDER_URL?.trim();
export const deciderConfigured = () => Boolean(url());

/** Throws only when `signal` ended the question. */
export async function askDecider(question: string, signal: AbortSignal): Promise<Decision> {
  const base = url();
  if (!base) return decision('not_configured');
  const start = Date.now();
  if (start < pausedUntil) return report(decision('paused'));

  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await fetch(new URL('/v1/systemone', base), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: question.slice(-MAX_STATE), questions: QUESTIONS }),
      signal: AbortSignal.any([signal, timeout]),
      cache: 'no-store',
      redirect: 'error',
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    const { state, ...rest } = read(await response.json());
    failures = 0;
    return report(decision(state, { ...rest, ms: Date.now() - start }));
  } catch {
    signal.throwIfAborted();
    // After the pause one more failure is enough for the next one.
    if (++failures >= FAILURES_BEFORE_PAUSE) pausedUntil = Date.now() + PAUSE_MS;
    return report(decision(timeout.aborted ? 'timeout' : 'error', { ms: Date.now() - start }));
  }
}

function report(result: Decision): Decision {
  const { state, kind, confidence, deep, resources, ms } = result;
  console.log(JSON.stringify({ event: 'decider', state, kind, confidence, deep, resources, ms }));
  return result;
}
