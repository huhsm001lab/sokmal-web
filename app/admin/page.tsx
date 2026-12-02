// 관리자 페이지 (따로 떨어진 /admin, 11-27): 테스터별 사용, AI 호출·비용, 의견·후기
// 동작은 public/admin/admin.js, 스타일은 app/globals.css (앱과 같은 모양)
// 12-02 통합 1단계: 관리자 이메일로 로그인(앱과 같은 이메일 숫자 코드). 관리자 코드는 옮기는 동안 아래에 남겨 둠
import type { Metadata } from 'next';
import Script from 'next/script';
import fs from 'node:fs';
import path from 'node:path';
import AuthBridge from '../AuthBridge';
import { authCfg, authMode } from '@/lib/auth';

export const metadata: Metadata = { title: 'SOKMAL 관리자', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const ver = fs.statSync(path.join(process.cwd(), 'public', 'admin', 'admin.js')).mtimeMs.toString(36);

export default function AdminPage() {
  const auth = authMode();
  // 로그인 설정(공개 값만) — 앱 첫 화면(app/page.tsx)과 같은 방식
  const cfg = JSON.stringify(auth === 'supabase' ? { auth, url: authCfg().url, anon: authCfg().anon } : { auth });
  const boot = `window.SOKMAL_CFG=${cfg.replace(/</g, '\\u003c')};`;
  return (
    <div className="admin-wrap">
      <script dangerouslySetInnerHTML={{ __html: boot }} />
      <header className="appbar">
        <b id="bar-title">SOKMAL 관리자</b>
        <div className="admin-top-acts">
          <button type="button" className="btn small" id="adm-refresh" hidden>
            새로고침
          </button>
          <button type="button" className="btn small" id="adm-logout" hidden>
            나가기
          </button>
        </div>
      </header>
      <main>
        <div id="adm-gate">
          <form id="adm-elogin" className="card admin-login" noValidate hidden={!auth}>
            <h3 style={{ margin: '0 0 6px' }}>관리자 이메일로 들어가기</h3>
            <p className="adm-leg" style={{ margin: '0 0 10px' }}>
              관리자로 등록된 이메일만 들어올 수 있어요. 이메일로 받은 숫자 코드를 넣어 주세요.
            </p>
            <div id="adm-e-step1">
              <label htmlFor="adm-email-in" className="adm-leg">
                이메일
              </label>
              <input type="email" id="adm-email-in" autoComplete="email" inputMode="email" maxLength={254} />
              <div className="out-acts">
                <button type="submit" className="btn primary" id="adm-email-go">
                  코드 받기
                </button>
              </div>
            </div>
            <div id="adm-e-step2" hidden>
              <label htmlFor="adm-otp-in" className="adm-leg">
                메일로 받은 숫자 코드
              </label>
              <input type="text" id="adm-otp-in" autoComplete="one-time-code" inputMode="numeric" maxLength={10} />
              <div className="out-acts">
                <button type="button" className="btn primary" id="adm-otp-go">
                  들어가기
                </button>
                <button type="button" className="btn" id="adm-otp-back">
                  이메일 다시 쓰기
                </button>
              </div>
            </div>
            <p id="adm-emsg" className="adm-msg" role="status" aria-live="polite"></p>
          </form>
          <form id="adm-login" className="card admin-login" noValidate>
            <h3 style={{ margin: '0 0 6px' }}>관리자 코드</h3>
            <p className="adm-leg" style={{ margin: '0 0 10px' }}>
              {auth ? '이메일로 들어가기로 옮기는 동안 쓰는 예전 방법이에요.' : '운영자만 들어올 수 있어요. 관리자 코드를 넣어 주세요.'}
            </p>
            <label htmlFor="adm-code" className="adm-leg">
              관리자 코드
            </label>
            <input type="password" id="adm-code" autoComplete="off" maxLength={100} />
            <div className="out-acts">
              <button type="submit" className="btn primary" id="adm-go">
                들어가기
              </button>
            </div>
            <p id="adm-msg" className="adm-msg" role="status" aria-live="polite"></p>
          </form>
        </div>
        <div id="adm-body"></div>
      </main>
      <AuthBridge />
      <Script src={'/admin/admin.js?v=' + ver} strategy="afterInteractive" />
    </div>
  );
}
