// 실행 프롬프트 모듈 (11-28, 구현 가이드 04~06절)
// - 원문 지침(docs/, 비공개)을 절 단위로 그대로 자른 모듈을 서버 저장소(Redis 'prompt:modules')에서 읽는다.
//   로컬 개발·시험에서는 prompts-private/modules.json(비공개)을 쓴다. 둘 다 없으면 모듈 없이(예전 방식) 동작한다.
// - 어떤 모듈이 원문의 몇 절인지는 lib/prompts/module-manifest.json에 있다 (글은 공개 저장소에 없음).
import fs from 'node:fs';
import path from 'node:path';
import manifest from './module-manifest.json';

export type PromptModule = {
  id: string;
  title: string;
  doc: string;
  docFile?: string;
  docVersion: string;
  sections: string[];
  use?: string;
  text: string;
  chars?: number;
  sha: string;
  builtAt?: string;
};
export type ModuleSet = { byId: Record<string, PromptModule> };
export const EMPTY_MODULES: ModuleSet = { byId: {} };
export const MODULE_IDS = manifest.modules.map((m) => m.id);
export const MODULES_MAX = 600_000; // 글자 수 상한 (지금 약 8만 자)

/** 관리자 API로 받은 모듈 목록 검사 (모르는 id·빈 글은 버림) */
export function cleanModules(v: unknown): PromptModule[] {
  if (!Array.isArray(v)) return [];
  const ids = new Set(MODULE_IDS);
  const out: PromptModule[] = [];
  let total = 0;
  for (const x of v) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const s = (k: string, n = 200) => (typeof o[k] === 'string' ? (o[k] as string).slice(0, n) : '');
    const id = s('id', 60);
    const text = typeof o.text === 'string' ? o.text : '';
    if (!ids.has(id) || !text.trim()) continue;
    total += text.length;
    if (total > MODULES_MAX) break;
    out.push({
      id,
      title: s('title'),
      doc: s('doc', 60),
      docFile: s('docFile'),
      docVersion: s('docVersion', 20),
      sections: Array.isArray(o.sections) ? (o.sections as unknown[]).filter((y): y is string => typeof y === 'string').slice(0, 80) : [],
      use: s('use'),
      text,
      chars: text.length,
      sha: s('sha', 20),
      builtAt: s('builtAt', 40),
    });
  }
  return out;
}

export function toSet(list: PromptModule[]): ModuleSet {
  return { byId: Object.fromEntries(list.map((m) => [m.id, m])) };
}

let localCache: PromptModule[] | null | undefined;
/** 로컬 개발용 (prompts-private/modules.json). 배포 환경에는 없음 */
export function localModules(): PromptModule[] {
  if (localCache !== undefined) return localCache || [];
  try {
    if (process.env.SOKMAL_NO_LOCAL_MODULES === '1') throw new Error('off');
    const f = path.join(process.cwd(), 'prompts-private', 'modules.json');
    localCache = cleanModules(JSON.parse(fs.readFileSync(f, 'utf8')));
  } catch {
    localCache = null;
  }
  return localCache || [];
}

let cache: { at: number; set: ModuleSet } | null = null;
/** 저장소 모듈(관리자가 올림) → 없으면 로컬 파일. 1분 동안 기억 */
export async function loadModules(store: { getPromptModules(): Promise<PromptModule[]> } | null): Promise<ModuleSet> {
  if (cache && Date.now() - cache.at < 60_000) return cache.set;
  let list: PromptModule[] = [];
  try {
    if (store) list = await store.getPromptModules();
  } catch (e) {
    console.error('[sokmal] 프롬프트 모듈 읽기 실패', e);
  }
  if (!list.length) list = localModules();
  const set = toSet(list);
  cache = { at: Date.now(), set };
  return set;
}
export function clearModuleCache() {
  cache = null;
}

export const hasMods = (set: ModuleSet, ...ids: string[]) => ids.every((id) => !!set.byId[id]);

/** 모듈을 이어 붙인 시스템 프롬프트. 모듈마다 출처(문서·버전·절)를 붙여 추적할 수 있게 */
export function compose(set: ModuleSet, ids: string[], tail: string[] = []): { text: string; used: string[] } {
  const used: string[] = [];
  const parts: string[] = [];
  for (const id of ids) {
    const m = set.byId[id];
    if (!m) continue;
    used.push(id);
    parts.push(`<<<모듈 ${m.id} · ${m.doc} ${m.docVersion} §${m.sections.join(',')}>>>\n${m.text}\n<<<모듈 끝>>>`);
  }
  return { text: [...parts, ...tail.filter(Boolean)].join('\n\n'), used };
}

/** 기록용 프롬프트 버전 표시 (예: 철학V1.0·독백V2.1) */
export function versionTag(set: ModuleSet, ids: string[]): string {
  const seen = new Map<string, string>();
  for (const id of ids) {
    const m = set.byId[id];
    if (m) seen.set(m.doc, m.docVersion);
  }
  return [...seen].map(([d, v]) => d.replace(/\s/g, '') + v).join('·');
}

/** 관리자 화면에 보여 줄 모듈 정보 (글은 빼고) */
export function moduleMeta(list: PromptModule[]) {
  return list.map(({ text, ...m }) => ({ ...m, chars: text.length }));
}
