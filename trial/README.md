# SOKMAL 체험판

발표용으로 만든 한 장짜리 체험 페이지예요. SOKMAL과 배우의 저장소의 핵심 기능 세 가지를 휴대폰에서 바로 써 볼 수 있어요.

**바로 써 보기:** https://claude.ai/artifact/2h8Ugg2ZPdgqfUJKFmDvEN (링크가 있는 누구나 열 수 있어요. AI를 쓰려면 claude.ai 로그인이 필요해요.)

| 탭 | 하는 일 |
|---|---|
| ① 묻고 쓰기 | 감정·상대·상황을 고르면 AI가 질문 2개를 하고, 배우의 답으로 독백 초안을 써요. 초안에는 연기 지시를 넣지 않아요. |
| ② 사투리 변환 | 대사를 경상도 부산·경남 말로 바꿔요. 출처 있는 규칙으로 바꾼 곳은 노란색, 근거를 못 찾은 곳은 밑줄(검토 필요)로 표시해요. |
| ③ 상상 탐구 | 대본에서 장면 카드 3장을 만들어요. 각 장면이 대본에 있음 / 대본 근거 추론 / 상상 제안 중 무엇인지 표시하고, '장면 보기'로 장면 설명을 한 줄씩 띄워요. |

## AI는 어떻게 돌아가나요

- 이 페이지는 claude.ai 아티팩트로 올려서 써요. AI 답은 **페이지를 연 사람의 Claude 사용량**으로 만들어져요(처음 한 번 허용을 물어봐요). 그래서 서비스 쪽 AI 키가 필요 없어요.
- claude.ai 밖(이 저장소의 파일을 브라우저로 바로 열기 등)이나 Claude 데스크톱 앱 안에서는 AI가 꺼지고, 예시 화면만 보여요.

## 파일

- `index.html` — 완성된 체험판 (아래 두 파일로 만든 결과)
- `template.html` — 화면과 동작 코드. 고칠 때는 이 파일을 고쳐요.
- `build.js` — 사투리 규칙을 `template.html` 안에 넣어 `index.html`을 만드는 스크립트

```bash
node build.js <ko-gs-busan.json> template.html index.html <ko-user-report.json>
```

사투리 규칙 파일은 [dialect-coach](https://github.com/huhsm001lab/dialect-coach) 저장소의 `dialects/ko-gs-busan.json`과 `dialects/guides/ko-user-report.json`이에요.

## 지킨 것

- AI 지시문은 체험판용으로 새로 짧게 썼어요. SOKMAL 서비스의 비공개 지침은 들어 있지 않아요.
- 사투리 결과와 상상 장면은 AI 추정이에요. 실제 지역 출신 화자에게 확인하는 연습 도구로 써 주세요.
- 화면의 예시 독백과 장면은 이 체험판을 위해 쓴 예시예요. 실제 작품의 대사가 아니에요.
