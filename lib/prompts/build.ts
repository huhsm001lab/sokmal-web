// 브라우저가 보낸 요청(무슨 기능 + 입력값)을 검사해서, 서버에서 프롬프트를 조립한다.
// 브라우저는 프롬프트 문자열을 보내지 않는다. 우리 AI 키로 아무 글이나 돌릴 수 없게 하려는 것이다.
import type Anthropic from '@anthropic-ai/sdk';
import * as P from './sokmal-prompts.js';
import { LIMITS, type CounterKey } from '../limits';
import { applyMonoSwitches, DEFAULT_SWITCHES, type PromptSwitches } from './switches';
import { appendGuide, applyMakeGuide, EMPTY_GUIDE, linePrompt, talkPrompt, variantsWrap, type MonoGuide } from '../guide';
import { appendNote, matchNote, type WorkNote } from '../notes';
import { compose, EMPTY_MODULES, hasMods, versionTag, type ModuleSet } from './modules';
import { analysisModules, analysisPrompt, APP_RULES, modeOf, monoModules, criticModules, pipelineReady, TALK_SCOPE, VIEWS, type View } from './glue';
import type { PipelineSpec, Stage } from '../mono-pipeline';

export class BadInput extends Error {
  constructor(public code: 'bad_request' | 'prompt_too_large', msg: string) {
    super(msg);
  }
}

/* ---------- 검사 도구 ---------- */
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
function str(v: unknown, max: number, field: string, tooLarge = false): string {
  if (v == null) return '';
  if (typeof v !== 'string') throw new BadInput('bad_request', field + ' 형식');
  if (v.length > max) throw new BadInput(tooLarge ? 'prompt_too_large' : 'bad_request', field + ' 길이');
  return v;
}
function strArr(v: unknown, maxItems: number, maxLen: number, field: string): string[] {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > maxItems) throw new BadInput('bad_request', field + ' 목록');
  return v.map((x, i) => str(x, maxLen, `${field}[${i}]`));
}
function oneOf<T extends string>(v: unknown, opts: readonly T[], field: string): T {
  if (typeof v === 'string' && (opts as readonly string[]).includes(v)) return v as T;
  throw new BadInput('bad_request', field + ' 값');
}
const bool = (v: unknown) => v === true;

/* ---------- 요청 모양 ---------- */
export type Mode = 'exam' | 'pro';
export type InterpretBase = {
  kind: 'interpret';
  mode: Mode;
  input: { text: string; work: string; part: boolean; mine: string; char: string; deep?: boolean; view?: View };
  last: boolean;
};
export type MonoCtx = {
  pro: boolean;
  kw: {
    mtype: string;
    writer: string;
    emotion: string[];
    situation: string[];
    listener: string[];
    mood: string[];
    temper: string[];
    hide: string;
    length: string;
  };
  story: string;
  draft: string;
  memo: string;
  src: string;
  srcFrom: string;
  mat: string;
};
export type QA = { q: string; a: string };
export type MonoBase = { kind: 'mono'; c: MonoCtx; qa: QA[] | null; mMode: 'new' | 'refine' | 'adapt'; hist: string[] };
export type ImageBase = {
  kind: 'image';
  input: {
    f: { self: string; char: string; look: string; strength: string; others: string; want: string };
    purpose: string;
    answers: string[];
  };
};
export type DesignBase = { kind: 'design'; d: Record<string, string> };
export type Base = InterpretBase | MonoBase | ImageBase | DesignBase;

/** 서버가 할 일 하나 */
export type Job = {
  feature: string; // 기록용 이름
  tier: 'main' | 'light';
  messages: Anthropic.Beta.BetaMessageParam[];
  counter: { key: CounterKey; kind: 'run' | 'follow'; limit: number } | null;
  /** 이어서 묻기에 쓸 수 있도록 브라우저에 돌려줄 원래 요청(서버가 정한 값 포함) */
  base: Base | null;
  /** [확인]·[모름] 답이면 횟수를 돌려줄지 */
  refundMeta: boolean;
  /** 검수 기준 (있으면 1차 답을 이 기준으로 검수·수정한 최종본을 보냄) */
  review?: string;
  /** 해석에 쓴 검수된 작품 노트 제목 (화면에 표시) */
  note?: string;
  /** 시스템 프롬프트 (11-28: 기능별로 조합한 원문 지침 모듈 + 앱 규칙). 사용자 입력과 분리 (구현 가이드 05절) */
  system?: string;
  /** 독백 파이프라인 단계 (가짜 AI가 단계별로 답하게) */
  stage?: Stage;
  /** 독백 생성 → 평가 → 수정 (구현 가이드 10절). 있으면 서버가 단계별로 따로 부름 */
  pipeline?: PipelineSpec;
  /** 기록용 프롬프트 버전 (예: 서비스철학V1.0·독백제작V2.1) */
  promptVersion?: string;
};

/** 오늘 남은 횟수를 알려 주는 함수 (전문 해석의 "오늘 마지막 답" 판단에 씀) */
/** 스위치 (monoPipeline이 없으면 켜짐으로) */
export type Sw = Omit<PromptSwitches, 'monoPipeline'> & { monoPipeline?: boolean };

export type LeftFn = (key: CounterKey) => number;

/* ---------- 입력 정리 ---------- */
function interpretInput(v: unknown) {
  const o = isObj(v) ? v : {};
  return {
    text: str(o.text, LIMITS.maxText, '본문', true),
    work: str(o.work, 200, '작품명'),
    part: bool(o.part),
    mine: str(o.mine, 3000, '내 생각'),
    char: str(o.char, 200, '인물'),
    /** 전문 해석 '깊은 분석' (배우가 켰을 때만) */
    deep: bool(o.deep),
    /** 전문 해석 관점 (11-28, 대본 분석 V1.0 §32): 배우 / 감독(영화·드라마) / 연출(연극) */
    view: o.view === 'film' || o.view === 'theatre' ? (o.view as View) : 'actor',
  };
}
function monoCtx(v: unknown): MonoCtx {
  if (!isObj(v)) throw new BadInput('bad_request', '독백 재료');
  const kw = isObj(v.kw) ? v.kw : {};
  return {
    pro: bool(v.pro),
    kw: {
      mtype: str(kw.mtype, 40, '독백 종류') || '입시 독백',
      writer: str(kw.writer, 40, '쓰는 형식') || '희곡 작가',
      emotion: strArr(kw.emotion, 2, 30, '감정'),
      situation: strArr(kw.situation, 1, 30, '상황'),
      listener: strArr(kw.listener, 2, 30, '상대'),
      mood: strArr(kw.mood, 1, 30, '분위기'),
      temper: strArr(kw.temper, 2, 30, '기질'),
      hide: str(kw.hide, 40, '숨기는 방식'),
      length: str(kw.length, 10, '길이') || '1분',
    },
    story: str(v.story, 10000, '내 이야기'),
    draft: str(v.draft, 10000, '초안'),
    memo: str(v.memo, 1500, '내 이미지 메모'),
    src: str(v.src, LIMITS.adaptText, '번안 원문', true),
    srcFrom: str(v.srcFrom, 200, '출처'),
    mat: str(v.mat, 3000, '재료'),
  };
}
function qaList(v: unknown): QA[] | null {
  if (v == null) return null;
  if (!Array.isArray(v) || v.length > 3) throw new BadInput('bad_request', '답 목록');
  return v.map((x, i) => {
    const o = isObj(x) ? x : {};
    return { q: str(o.q, 300, `질문${i}`), a: str(o.a, 500, `답${i}`) };
  });
}
function imageInput(v: unknown): ImageBase['input'] {
  const o = isObj(v) ? v : {};
  const f = isObj(o.f) ? o.f : {};
  return {
    f: {
      self: str(f.self, 3000, '내 이미지'),
      char: str(f.char, 3000, '성격'),
      look: str(f.look, 3000, '외적 매력'),
      strength: str(f.strength, 3000, '장점'),
      others: str(f.others, 3000, '들은 이야기'),
      want: str(f.want, 3000, '하고 싶은 역'),
    },
    purpose: str(o.purpose, 60, '찾는 것') || '그냥 나를 알아보기',
    answers: strArr(o.answers, 10, 300, '고른 답'),
  };
}
const DESIGN_KEYS = ['form', 'work', 'premise', 'theme', 'characters', 'conflict', 'setting', 'events', 'material', 'plants'];
function designInput(v: unknown) {
  const o = isObj(v) ? v : {};
  const d: Record<string, string> = {};
  for (const k of DESIGN_KEYS) d[k] = str(o[k], 5000, k);
  return d;
}

/** 이어서 묻기의 바탕이 되는 원래 요청을 검사한다 (브라우저가 서버에게 받았던 base를 그대로 돌려보냄) */
function parseBase(v: unknown): Base {
  if (!isObj(v)) throw new BadInput('bad_request', '바탕 요청');
  switch (v.kind) {
    case 'interpret':
      return { kind: 'interpret', mode: oneOf(v.mode, ['exam', 'pro'] as const, '모드'), input: interpretInput(v.input), last: bool(v.last) };
    case 'mono':
      return {
        kind: 'mono',
        c: monoCtx(v.c),
        qa: qaList(v.qa),
        mMode: oneOf(v.mMode, ['new', 'refine', 'adapt'] as const, '독백 방식'),
        hist: strArr(v.hist, 4, 240, '이전 설계'),
      };
    case 'image':
      return { kind: 'image', input: imageInput(v.input) };
    case 'design':
      return { kind: 'design', d: designInput(v.d) };
    default:
      throw new BadInput('bad_request', '알 수 없는 기능');
  }
}

/* ---------- 프롬프트 조립 ---------- */
export function basePrompt(b: Base, sw: Sw = DEFAULT_SWITCHES, guide: MonoGuide = EMPTY_GUIDE, note: WorkNote | null = null, mods: ModuleSet = EMPTY_MODULES): string {
  switch (b.kind) {
    case 'interpret':
    {
      // 11-28: 대본 분석 V1.0 모듈이 있으면 전문 해석은 관점별 분석 요청으로 (입시는 기존 형식 + 시스템에 분석 기준)
      const analysisOn = hasMods(mods, ...analysisModules(b.input.view || 'actor'));
      const raw =
        b.mode === 'exam'
          ? P.examPromptOf({ text: b.input.text, work: b.input.work, part: b.input.part, mine: b.input.mine })
          : analysisOn
            ? analysisPrompt({ view: b.input.view || 'actor', deep: !!b.input.deep, text: b.input.text, work: b.input.work, char: b.input.char, mine: b.input.mine })
            : P.proPromptOf({ ...b.input, last: b.last });
      const extra = b.mode === 'exam' ? guide.exam : b.input.deep && guide.proDeep ? guide.proDeep : guide.pro;
      return appendGuide(appendNote(raw, note), extra);
    }
    case 'mono':
      // 11-28 송무: 독백 지침 전부 뺌 (기본 7줄·송무 예시 5편·SOKMAL 약속 줄). 재료·결과 형식만 + 관리자 제작 기준(넣었을 때만)
      return applyMakeGuide(bareMono(P.monoPrompt(b.c, b.qa, b.mMode, b.hist)), guide.make, b.c.kw.mtype);
    case 'image':
      return appendGuide(P.imagePromptOf(b.input), guide.image);
    case 'design':
      return P.designPromptOf(b.d);
  }
}

function checkInterpret(b: InterpretBase) {
  if (b.mode === 'exam' && !b.input.text && !b.input.work) throw new BadInput('bad_request', '본문 또는 작품명');
  if (b.mode === 'pro' && !b.input.text) throw new BadInput('bad_request', '본문');
}
function checkMono(b: MonoBase) {
  if (b.mMode === 'refine' && !b.c.draft) throw new BadInput('bad_request', '초안');
  if (b.mMode === 'adapt' && !b.c.src) throw new BadInput('bad_request', '번안 원문');
}

const MAX_CHAT_TURNS = 40;

/** 요청 하나를 서버가 할 일로 바꾼다 */
/** 기능별 시스템 프롬프트 (구현 가이드 05·06절). 모듈이 하나도 없으면 undefined (예전과 같음) */
export function systemFor(b: Base | 'talk' | 'light', mods: ModuleSet): { system?: string; promptVersion?: string } {
  let ids: string[];
  let tail: string[] = [APP_RULES];
  if (b === 'talk') {
    ids = ['master-philosophy'];
    tail = [TALK_SCOPE, APP_RULES];
  } else if (b === 'light') ids = ['master-philosophy'];
  else if (b.kind === 'interpret') ids = analysisModules(b.mode === 'exam' ? 'exam' : b.input.view || 'actor');
  else if (b.kind === 'mono') ids = monoModules(b.c.kw.mtype);
  else ids = ['master-philosophy'];
  if (!ids.some((id) => mods.byId[id])) return {};
  const c = compose(mods, ids, tail);
  return { system: c.text, promptVersion: versionTag(mods, c.used) };
}

export function buildJob(body: unknown, left: LeftFn, sw: Sw = DEFAULT_SWITCHES, guide: MonoGuide = EMPTY_GUIDE, notes: WorkNote[] = [], mods: ModuleSet = EMPTY_MODULES): Job {
  const noteOf = (b: InterpretBase) => matchNote(notes, b.input.work, b.input.text);
  const tag = guide.make ? ' [제작 기준]' : ' [지침 없음]';
  const vtag = (v?: string) => (v ? ' [' + v + ']' : '');
  if (!isObj(body)) throw new BadInput('bad_request', '요청');
  const user = (content: string): Anthropic.Beta.BetaMessageParam => ({ role: 'user', content });

  switch (body.kind) {
    case 'interpret': {
      const mode = oneOf(body.mode, ['exam', 'pro'] as const, '모드');
      const b: InterpretBase = { kind: 'interpret', mode, input: interpretInput(body.input), last: false };
      checkInterpret(b);
      // 원본과 같은 판단: 이번이 오늘 마지막 1번이면 마무리 답으로 (전문 모드)
      if (mode === 'pro') b.last = left('pro') === 1;
      const note = noteOf(b);
      const sys = systemFor(b, mods);
      return {
        ...(note ? { note: note.title } : {}),
        ...sys,
        feature: '해석·' + mode + (mode === 'pro' && sys.system ? '·' + VIEWS[b.input.view || 'actor'].label : '') + (mode === 'pro' && b.input.deep ? ' [깊게]' : '') + (note ? ' [작품 노트]' : '') + vtag(sys.promptVersion),
        tier: 'main',
        messages: [user(basePrompt(b, sw, guide, note, mods))],
        counter: { key: mode, kind: 'run', limit: LIMITS.daily[mode] },
        base: b,
        refundMeta: true,
      };
    }
    case 'mono': {
      const b = parseBase({ ...body, kind: 'mono' }) as MonoBase;
      checkMono(b);
      // 갈래 보기 (11-28): 새로 쓰기에서만. 짧은 버전 2~3개, 검수는 하지 않음(고른 갈래로 완성할 때 검수)
      const variants = b.mMode === 'new' && (body.variants === 2 || body.variants === 3) ? body.variants : 0;
      const sys = systemFor(b, mods);
      // 11-28 생성 → 평가 → 수정 (독백 제작 V2.1 §38~44): 원문 모듈이 다 있고 새로 쓰기일 때
      if (!variants && b.mMode === 'new' && pipelineReady(mods, b.c.kw.mtype)) {
        const m = modeOf(b.c.kw.mtype);
        const critic = compose(mods, criticModules(b.c.kw.mtype), [APP_RULES]);
        const version = versionTag(mods, [...monoModules(b.c.kw.mtype), ...criticModules(b.c.kw.mtype)]);
        return {
          feature: '독백·new·' + m.mode + (sw.monoPipeline !== false ? '' : ' (평가 끔)') + vtag(version),
          tier: 'main',
          messages: [],
          system: sys.system,
          promptVersion: version,
          counter: { key: 'mono', kind: 'run', limit: LIMITS.daily.mono },
          base: b,
          refundMeta: false,
          pipeline: {
            req: { mtype: b.c.kw.mtype, length: b.c.kw.length, mat: b.c.mat, story: b.c.story, qa: b.qa, memo: b.c.memo, hist: b.hist },
            rubric: m.rubric,
            system: { creator: sys.system || '', critic: critic.text },
            version,
            evaluate: sw.monoPipeline !== false,
          },
        };
      }
      if (variants) {
        return {
          ...sys,
          feature: '독백·갈래' + (sys.system ? '' : tag) + vtag(sys.promptVersion),
          tier: 'main',
          messages: [user(basePrompt(b, sw, guide) + '\n\n' + variantsWrap(variants))],
          counter: { key: 'mono', kind: 'run', limit: LIMITS.daily.mono },
          base: b,
          refundMeta: true,
        };
      }
      return {
        ...sys,
        feature: '독백·' + b.mMode + (sys.system ? '' : tag) + vtag(sys.promptVersion),
        tier: 'main',
        messages: [user(basePrompt(b, sw, guide))],
        counter: { key: 'mono', kind: 'run', limit: LIMITS.daily.mono },
        base: b,
        refundMeta: true,
        ...(guide.reviewOn && guide.review ? { review: guide.review } : {}),
      };
    }
    case 'talk': {
      // 연기 대화 (11-28): 첫 메시지에 규칙(+관리자 기준, 붙인 기록)을 싣고 질문·답을 이어 쌓는다. 하루 'talk' 횟수
      const q = str(body.q, 2000, '질문').trim();
      if (!q) throw new BadInput('bad_request', '질문');
      const rawTurns = Array.isArray(body.turns) ? body.turns : [];
      if (rawTurns.length >= MAX_CHAT_TURNS) throw new BadInput('prompt_too_large', '대화 길이');
      const turns = rawTurns.map((t, i) => {
        const o = isObj(t) ? t : {};
        return { q: str(o.q, 2000, `질문${i}`), a: str(o.a, 20000, `답${i}`) };
      });
      const at = isObj(body.attach) ? body.attach : null;
      const attach = at ? { title: str(at.title, 200, '붙인 기록 제목'), body: str(at.body, 8000, '붙인 기록') } : null;
      const sys = appendGuide(talkPrompt(P.EXPERT, attach && attach.body ? attach : null), guide.talk);
      const all = [...turns.map((t) => t.q), q];
      const msgs: Anthropic.Beta.BetaMessageParam[] = [user(`${sys}\n\n[배우의 말]\n${all[0]}`)];
      turns.forEach((t, i) => {
        msgs.push({ role: 'assistant', content: t.a });
        msgs.push(user(all[i + 1]));
      });
      const tsys = systemFor('talk', mods);
      return {
        ...tsys,
        feature: '연기 대화' + vtag(tsys.promptVersion),
        tier: 'main',
        messages: msgs,
        counter: { key: 'talk', kind: turns.length ? 'follow' : 'run', limit: LIMITS.daily.talk },
        base: null,
        refundMeta: false,
      };
    }
    case 'mono_line': {
      // 내 말로 고치기 (11-28): 한 줄을 다른 말 3가지로. 가벼운 모델, 하루 'line' 횟수
      const text = str(body.text, 6000, '독백').trim();
      const line = str(body.line, 500, '고칠 줄').trim();
      if (!text || !line) throw new BadInput('bad_request', '독백과 고칠 줄');
      return {
        ...systemFor('light', mods),
        feature: '독백·줄 고치기',
        tier: 'light',
        messages: [user(linePrompt(text, line))],
        counter: { key: 'line', kind: 'run', limit: LIMITS.daily.line },
        base: null,
        refundMeta: false,
      };
    }
    case 'mono_ask': {
      const c = monoCtx(body.c);
      return { ...systemFor('light', mods), feature: '독백·질문', tier: 'light', messages: [user(P.askPrompt(c))], counter: null, base: null, refundMeta: false };
    }
    case 'image': {
      const b = parseBase({ ...body, kind: 'image' }) as ImageBase;
      const written = [b.input.f.self, b.input.f.char, b.input.f.look, b.input.f.strength].filter(Boolean).length;
      if (written === 0 && b.input.answers.length < 5) throw new BadInput('bad_request', '내 이미지 입력');
      const isys = systemFor(b, mods);
      return { ...isys, feature: '내 이미지' + vtag(isys.promptVersion), tier: 'main', messages: [user(basePrompt(b, sw, guide))], counter: null, base: b, refundMeta: false };
    }
    case 'design': {
      const b = parseBase({ ...body, kind: 'design' }) as DesignBase;
      return { ...systemFor(b, mods), feature: '설계 점검', tier: 'main', messages: [user(basePrompt(b))], counter: null, base: b, refundMeta: false };
    }
    case 'chat': {
      const base = parseBase(body.base);
      const first = str(body.first, 40000, '첫 답');
      const q = str(body.q, 2000, '질문').trim();
      if (!q || !first) throw new BadInput('bad_request', '질문');
      if (!Array.isArray(body.turns) || body.turns.length >= MAX_CHAT_TURNS) throw new BadInput('prompt_too_large', '대화 길이');
      const turns = body.turns.map((t, i) => {
        const o = isObj(t) ? t : {};
        return { q: str(o.q, 2000, `질문${i}`), a: str(o.a, 40000, `답${i}`) };
      });

      let wrap: (q: string, info: { turn: number; last: boolean }) => string;
      let counter: Job['counter'] = null;
      if (base.kind === 'interpret') {
        checkInterpret(base);
        counter = { key: base.mode, kind: 'follow', limit: LIMITS.daily[base.mode] };
        wrap = base.mode === 'exam' ? (x) => P.examFollowWrap(x) : (x, info) => P.proFollowWrap(x, info);
      } else if (base.kind === 'mono' && base.c.pro) {
        wrap = (x) => P.monoChatWrap(x).replace(/ 처음 받은 \[규칙\]을 그대로 지킵니다\([^)]*\)\./, ''); // 11-28 독백 지침 뺌
      } else {
        throw new BadInput('bad_request', '이 결과는 이어서 묻기를 쓰지 않음');
      }
      // 원본 브라우저 코드와 같은 순서로 대화를 다시 쌓는다
      const chatNote = base.kind === 'interpret' ? noteOf(base) : null;
      const msgs: Anthropic.Beta.BetaMessageParam[] = [user(basePrompt(base, sw, guide, chatNote, mods)), { role: 'assistant', content: first }];
      turns.forEach((t, i) => {
        msgs.push(user(wrap(t.q, { turn: i + 2, last: false })));
        msgs.push({ role: 'assistant', content: t.a });
      });
      const last = base.kind === 'interpret' && base.mode === 'pro' ? left('pro') === 1 : false;
      msgs.push(user(wrap(q, { turn: turns.length + 2, last })));
      const csys = systemFor(base, mods);
      return {
        ...csys,
        feature: (base.kind === 'interpret' ? '해석·' + base.mode + '·이어서' : '독백·대화' + (csys.system ? '' : tag)) + vtag(csys.promptVersion),
        tier: 'main',
        messages: msgs,
        counter,
        base,
        refundMeta: true,
      };
    }
    default:
      throw new BadInput('bad_request', '알 수 없는 기능');
  }
}

/** 공개 저장소의 예시 프롬프트로 돌고 있는지 (원문이 없을 때) */
export const usingExamplePrompts = P.IS_EXAMPLE === true;

export const isMetaReply = (t: string) => /^\s*\[(확인|모름)\]/.test(String(t));

/** 독백 원문 프롬프트에서 기본 '쓰는 기준'·예시를 빼고, [설계] 줄의 기승전결 틀도 뺀다 (11-28) */
export function bareMono(text: string): string {
  return applyMonoSwitches(text, { monoRules: false, monoExamples: false }).replace('[설계] 한 줄(말하려는 것 ｜ 기 ｜ 승 ｜ 전 ｜ 결, 짧게. 화면에는 보이지 않습니다)', '[설계] 한 줄(짧게. 화면에는 보이지 않습니다)');
}
