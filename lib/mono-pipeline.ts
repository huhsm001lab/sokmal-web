// 독백 생성 파이프라인 (11-28, 구현 가이드 10·12절, 독백 제작 V2.1 §38~44)
// CREATOR → CRITIC → (필요하면) EDITOR → CRITIC … 수정은 최대 2번. 호출은 서로 독립된 대화로 한다.
// 점수는 서버가 배점 안으로 자르고 더한다(glue.scoreCritic). 필수 검수 실패는 점수와 따로 판단한다.
import type { AiResult } from './ai';
import type { Job } from './prompts/build';
import { creatorPrompt, criticPrompt, editorPrompt, MAX_REVISIONS, parseMono, scoreCritic, type Evaluation, type MonoData, type MonoRequest } from './prompts/glue';

export type Stage = 'create' | 'critic' | 'edit';
export type PipelineSpec = {
  req: MonoRequest;
  rubric: 'admission' | 'screen';
  system: { creator: string; critic: string };
  version: string;
  /** false면 평가·수정 없이 생성만 (관리자 스위치 '평가·수정 단계' 끔) */
  evaluate: boolean;
};
export type Version = { round: number; data: MonoData; evaluation: Evaluation | null };
export type PipelineResult = {
  data: MonoData;
  evaluation: Evaluation | null;
  revisions: number;
  rounds: { round: number; total: number | null; mandatoryFailed: boolean | null }[];
  /** pass: 90점 이상 + 필수 검수 통과 / needs_work: 필수 통과, 90점 미만 / mandatory_fail: 필수 검수 실패가 남음 / unevaluated: 평가를 못 함 */
  status: 'pass' | 'needs_work' | 'mandatory_fail' | 'unevaluated';
  first: MonoData;
};
export class PipelineError extends Error {
  constructor(public code: 'refused' | 'bad_output') {
    super(code);
  }
}

type Run = (job: Job, stage: Stage, label: string) => Promise<AiResult>;

/** 생성·수정 결과가 JSON이 아니면 한 번만 다시 요청 (구현 가이드 22절: 구조화 응답 형식 오류) */
async function runMono(run: Run, job: Job, stage: Stage, label: string, req: MonoRequest): Promise<MonoData | null> {
  const r = await run(job, stage, label);
  if (r.stop === 'refusal') throw new PipelineError('refused');
  const d = parseMono(r.text, req);
  if (d) return d;
  const again = await run(
    { ...job, messages: [...job.messages, { role: 'assistant', content: r.text }, { role: 'user', content: '형식 오류: 요청한 모양의 JSON 하나만 다시 써 주세요. 다른 글 없이.' }] },
    stage,
    label + '·형식 다시',
  );
  if (again.stop === 'refusal') throw new PipelineError('refused');
  return parseMono(again.text, req);
}

async function runCritic(run: Run, base: Job, spec: PipelineSpec, data: MonoData, round: number): Promise<Evaluation | null> {
  const job: Job = { ...base, system: spec.system.critic, messages: [{ role: 'user', content: criticPrompt(spec.req, data) }], counter: null };
  const r = await run(job, 'critic', '평가' + round);
  if (r.stop === 'refusal') return null;
  const ev = scoreCritic(r.text, spec.rubric);
  if (ev) return ev;
  const again = await run(
    { ...job, messages: [...job.messages, { role: 'assistant', content: r.text }, { role: 'user', content: '형식 오류: 요청한 모양의 JSON 하나만 다시 써 주세요. 다른 글 없이.' }] },
    'critic',
    '평가' + round + '·형식 다시',
  );
  return again.stop === 'refusal' ? null : scoreCritic(again.text, spec.rubric);
}

/** 서버 한 번의 응답 시간(Vercel maxDuration 300초) 안에 끝내기 위해, 시작 뒤 이 시간이 지나면 더 고치지 않고 지금까지의 가장 좋은 것으로 끝낸다 (수정 + 재평가 시간을 남김) */
export const REVISE_CUTOFF_MS = 130_000;

export async function runPipeline(base: Job, spec: PipelineSpec, run: Run, phase: (p: 'write' | 'evaluate' | 'revise') => void, maxRevisions = MAX_REVISIONS, now: () => number = Date.now): Promise<PipelineResult & { timeCut: boolean }> {
  const t0 = now();
  let timeCut = false;
  phase('write');
  const creator: Job = { ...base, system: spec.system.creator, messages: [{ role: 'user', content: creatorPrompt(spec.req) }] };
  const first = await runMono(run, creator, 'create', '생성', spec.req);
  if (!first) throw new PipelineError('bad_output');

  if (!spec.evaluate) return { data: first, evaluation: null, revisions: 0, rounds: [], status: 'unevaluated', first, timeCut };
  const versions: Version[] = [];
  let data = first;
  let revisions = 0;
  for (let round = 1; ; round++) {
    phase('evaluate');
    const ev = await runCritic(run, base, spec, data, round);
    versions.push({ round, data, evaluation: ev });
    if (!ev) break; // 평가를 못 하면 지금 것을 내보내고 '평가 못 함'으로 표시
    if (ev.status === 'pass' || revisions >= maxRevisions) break;
    if (now() - t0 > REVISE_CUTOFF_MS) {
      timeCut = true;
      break;
    }
    phase('revise');
    const editor: Job = { ...base, system: spec.system.creator, messages: [{ role: 'user', content: editorPrompt(spec.req, data, ev) }], counter: null };
    let next: MonoData | null = null;
    try {
      next = await runMono(run, editor, 'edit', '수정' + (revisions + 1), spec.req);
    } catch (e) {
      if (!(e instanceof PipelineError)) throw e;
    }
    if (!next) break; // 수정이 형식을 못 지키면 지금까지 가장 좋은 것으로
    data = next;
    revisions++;
  }

  // 가장 좋은 버전: 필수 검수를 통과한 것 중 총점이 가장 높은 것 → 없으면 마지막 (점수를 고치지 않음, 12절)
  const scored = versions.filter((v) => v.evaluation);
  const okOnes = scored.filter((v) => !v.evaluation!.mandatoryFailed);
  const pick = (list: Version[]) => list.reduce((a, b) => (b.evaluation!.totalScore >= a.evaluation!.totalScore ? b : a));
  const best = okOnes.length ? pick(okOnes) : scored.length ? scored[scored.length - 1] : versions[versions.length - 1];
  const ev = best.evaluation;
  const status: PipelineResult['status'] = !ev ? 'unevaluated' : ev.mandatoryFailed ? 'mandatory_fail' : ev.status === 'pass' ? 'pass' : 'needs_work';
  return {
    data: best.data,
    evaluation: ev,
    revisions,
    rounds: versions.map((v) => ({ round: v.round, total: v.evaluation ? v.evaluation.totalScore : null, mandatoryFailed: v.evaluation ? v.evaluation.mandatoryFailed : null })),
    status,
    first,
    timeCut,
  };
}
