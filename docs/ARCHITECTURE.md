# 구조 (Architecture)

node-iris 는 안드로이드 기기에서 도는 [Iris](https://github.com/dolidolih/Iris) 의 API 를 쓰는 **Node.js 라이브러리**입니다.
실행 파일이나 서버 제품이 아니라, 사용자의 봇 프로그램 안에서 `import` 되어 동작합니다.

```
 카카오톡 ─ Iris (안드로이드) ──WebSocket /ws──▶ ConnectionManager ─┐
                          └──HTTP POST(웹훅)──▶ WebhookManager ───┤ (선택) AsyncMessageQueue
                                                                    ▼
                                                           MessageProcessor  (프레임 → ChatContext)
                                                                    ▼
                                                             EventManager  ─▶ 컨트롤러 메서드 / bot.on(...)
                                                                    │           (데코레이터: 명령어·권한·쓰로틀…)
 Iris HTTP API (/reply, /query, /aot …) ◀── IrisAPI ◀── ctx.reply() 등 ┘
 카카오 서버(HTTPS: sharer.kakao.com 등) ◀── IrisLink (카카오링크, 선택)
```

## 구성 요소 (`src/`)

| 경로 | 역할 |
|---|---|
| `services/bot/Bot.ts` | 진입점. 옵션을 읽고 아래 관리자들을 만들어 연결한다. Iris 주소는 `IP:PORT`/`HOST:PORT` 만 허용 |
| `services/bot/ConnectionManager.ts` | Iris `ws://<주소>/ws`(https 주소면 `wss://`) 연결, 하트비트, 자동 재연결. 받은 데이터를 UTF-8 문자열로 바꿈(`rawDataToString`) |
| `services/bot/MultiConnectionManager.ts` | 여러 Iris(여러 기기)에 동시에 연결. 연결마다 `IrisAPI` 하나 |
| `services/bot/WebhookManager.ts` | (`httpMode`) Express 로 웹훅을 받는 HTTP 서버. 인증 없음 → 사설망 전용 |
| `services/bot/AsyncMessageQueue.ts` | 동시 처리 수·큐 길이·재시도·처리 시간 제한 |
| `services/bot/MessageProcessor.ts` | Iris 프레임을 `ChatContext` 로 바꾸고 이벤트 종류(메시지·입장·퇴장·피드)를 정함 |
| `services/bot/EventManager.ts`, `ControllerManager.ts` | 컨트롤러 등록, 데코레이터 메타데이터로 명령어 매칭·검증 후 핸들러 호출. 봇 자신의 메시지는 기본으로 무시, 핸들러 예외는 `error` 이벤트로 |
| `services/core/IrisAPI.ts` | Iris HTTP API 클라이언트(axios). 답장·미디어 전송·DB 조회. 큰 정수 ID 는 `lossless-json` 으로 파싱 |
| `services/core/IrisEndpoint.ts` | Iris 주소·토큰·인증서 지문을 접속 설정(`http(s)` 기준 주소, `ws(s)` 주소, `Authorization` 헤더, 지문 고정 에이전트)으로 바꿈. Iris-EX 용 |
| `services/core/IrisLink.ts` | 카카오링크 전송(got + 쿠키). 인증 토큰은 Iris `/aot` 에서 받아 메모리에만 둠 |
| `services/core/BatchScheduler.ts` | 주기 작업·cron(node-cron)·예약 메시지. 작업이 겹치지 않게 실행 |
| `decorators/` | `@BotCommand`, `@HasRole`, `@Throttle`, `@AllowedRoom`, `@IsNotBanned`, `@Schedule` 등 |
| `types/models/` | `Message`, `ChatContext`, `Room`, `User` 등 모델과 첨부 파싱. 긴 메시지 URL 은 `dn-m.talk.kakao.com` 만 허용 |
| `utils/` | 로거(winston, `./logs/`), 설정(`.env`), 이벤트 에미터, JSON 파싱 |

## 설계 원칙

- **라이브러리는 정책을 강제하지 않는다**: 메시지 내용은 사용자 핸들러에 문자열·객체로 넘길 뿐, 실행하거나 해석하지 않는다
  (명령어 분리·매칭만 함).
- **외부 입력은 경계에서 확인한다**: Iris 주소 형식, 웹소켓 데이터 디코딩, 긴 메시지·프로필 이미지 URL 의 호스트·스킴을 확인한다.
- **한 핸들러의 실패가 봇 전체를 멈추지 않는다**: 핸들러 예외·처리 안 된 Promise 는 로그와 `error` 이벤트로 바꾼다.
- **공개 API 는 패키지 루트 export 뿐**: `docs/api-reference.md` 에 모두 적는다.

## 빌드·배포

`tsc` 로 `src/` → `dist/`(CommonJS + `.d.ts`)를 만들고, `scripts/fix-dts-aliases.js` 가 `.d.ts` 의 `@/` 경로 별칭을 상대 경로로 바꾼다.
GitHub 릴리스를 게시하면 `publish.yml` 이 npm Trusted Publishing(OIDC, provenance)으로 배포하고, `release-assets.yml` 이
tarball·SHA-256·Sigstore 출처 증명을 릴리스에 붙인다. 검증 방법은 [SECURITY.md](../SECURITY.md#배포본-검증).

보안 관점의 설명(위협 모델·신뢰 경계)은 [SECURITY-ASSURANCE.md](./SECURITY-ASSURANCE.md) 에 있습니다.
