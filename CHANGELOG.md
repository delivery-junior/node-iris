# 변경 내역

이 프로젝트는 [유의적 버전](https://semver.org/lang/ko/)을 따릅니다.

## 다음 버전 (미배포)

- 추가: **답장이 실제로 나갔는지 확인** (Iris-EX, 선택). Iris 의 `/reply` 응답("Enqueued")은 큐에 넣었다는 뜻일 뿐이라, 보내는 길이 막혀도 봇은 알 수 없었습니다.
  답장 메서드(`reply`·`replyMedia`·`replyImageUrl(s)`·`replyFile`, `IrisAPI` 와 `ChatContext` 모두)의 마지막 인자로 `{ confirm: true, timeoutMs = 15000, pollIntervalMs = 500, throwOnTimeout = true }` 를 받습니다.
  기본은 `confirm: false` 이고, 주지 않으면 요청·응답이 이전과 같습니다.
  - `/reply` 응답의 `ex_request_id` 로 `GET /ex/reply/{id}` 를 조회합니다(토큰은 다른 요청과 같은 `Authorization: Bearer`).
    `delivered` → `{ ...응답, confirmed: 'delivered', logId, replyStatus }`, `failed` → 새로 내보내는 `IrisReplyError`(`state: 'failed'`, `reason`, `requestId`) 를 던짐,
    서버가 `timeout` 이라 하거나 `timeoutMs` 안에 `pending` 이 끝나지 않으면 `IrisReplyError`(`state: 'timeout'`) — `throwOnTimeout: false` 면 `confirmed: 'timeout'` 으로 돌려줌. timeout 은 나중에 `delivered` 가 될 수 있습니다.
  - `ex_request_id` 가 없는 서버(upstream Iris, 구버전 Iris-EX)는 `confirmed: 'unsupported'`, 서버가 그 요청을 모르면(404) `confirmed: 'unknown'` 으로 돌려주고 던지지 않습니다. 401 등 그 밖의 오류는 `IrisApiError` 그대로.
  - `IrisAPI.getReplyStatus(id)`: `GET /ex/reply/{id}`, 모르는 ID 면 `null`.
  - `bot.getSendHealth()` / `IrisAPI.getSendHealth()`: `/ex/info` 의 `send` 로 보내는 길(텍스트·미디어) 상태 `ok`/`degraded` 를 알려 줌. upstream Iris 면 `{ supported: false, status: 'unknown' }`.
  - 타입: `IrisReplyOptions`, `IrisReplyResult`, `IrisReplyConfirmation`, `IrisReplyStatus`, `IrisReplyState`, `IrisSendHealth`, `IrisSendInfo`, `IrisSendPathInfo`. `IrisServerInfo` 에 `send` 추가. `IIrisAPI` 의 답장 메서드에 선택 인자 `options` 추가.
- 바뀜: `ChatContext` 의 답장 메서드가 `void` 대신 `IrisAPI` 의 결과(`/reply` 응답)를 돌려줍니다. 결과를 쓰지 않던 코드는 그대로 동작합니다.
- 테스트: 127.0.0.1 의 가짜 Iris 로 확인 흐름 전부(delivered·failed·timeout·대기 시간 초과·unsupported·404·401·미디어)를 확인합니다 (`test/reply-confirm.test.ts`). 실제 Iris 에는 보내지 않습니다. 커버리지 100% 유지.

## 1.9.0 — Iris-EX 지원 (접속 토큰, HTTPS/WSS, 인증서 지문 고정)

새 옵션(`token`·`tlsFingerprint`)과 `getServerInfo()`·`IrisAuthError` 를 더한 마이너 버전입니다. 새 옵션을 주지 않고 `IP:PORT`·`http://IP:PORT` 주소를 쓰던 봇은 그대로 동작합니다.

**확인할 점**: 주소에 `https://`(또는 `wss://`)를 붙여 upstream Iris(평문 HTTP)에 접속하던 경우, 이전에는 스킴을 떼고 평문으로 접속했지만 이제는 실제 TLS 로 접속하므로 연결에 실패합니다. upstream Iris 에는 `http://` 나 `IP:PORT` 를 쓰세요. 스킴을 조용히 떼던 것은 사용자가 요청한 암호화를 낮추는 동작이라 고친 것으로 보고 마이너 버전으로 냅니다.

- 고침: 패키지 루트에서 내보내는 `version` 상수가 `'1.8.1'` 에 머물러 있던 문제. 이제 `package.json` 의 버전과 같고, 테스트(`test/exports.test.ts`)가 둘이 같은지 확인합니다.
- 추가: **[Iris-EX](https://github.com/delivery-junior/iris-ex) 지원** — 접속 토큰, HTTPS/WSS, 인증서 지문 고정. 새 옵션을 주지 않으면 upstream Iris 에 대한 동작은 그대로입니다.
  - `BotOptions.token` / `tlsFingerprint` (다중 연결은 `ConnectionConfig` 에 연결별로, 직접 만들 때는 `IrisAPIOptions` 와 `new KakaoLink(irisUrl, appKey, origin, { token, tlsFingerprint })`). `Config` 는 `IRIS_TOKEN`·`IRIS_TLS_FINGERPRINT` 를 `irisToken`·`irisTlsFingerprint` 로 읽습니다.
  - 토큰은 모든 HTTP 요청(axios, `/aot` 의 got)과 WebSocket 핸드셰이크에 `Authorization: Bearer` 헤더로만 보냅니다. 주소에 넣지 않고 로그에 남기지 않으며, 토큰을 쓸 때는 연결 실패 오류 객체(AxiosError)에서 요청 설정을 떼어 냅니다. `/aot` 요청과, 토큰을 쓰는 `IrisAPI` 요청은 리디렉션을 따르지 않습니다.
  - 주소에 `https://IP:PORT` 를 쓰면 HTTPS/WSS 로 접속합니다(이전에는 `https://` 를 떼고 평문으로 접속). 지문이 없으면 일반 CA 검증, `tlsFingerprint`(SHA-256, `AB:CD:…` 또는 콜론 없는 16진수)를 주면 그 지문의 인증서만 받아들입니다. 지문 확인이 끝나기 전에는 요청에 소켓을 넘기지 않으므로 지문이 다르면 헤더·본문이 한 바이트도 나가지 않습니다. 검증을 끄는 옵션은 없고, 평문 주소에 지문을 주면 생성자가 예외를 던집니다.
  - `bot.getServerInfo()` / `IrisAPI.getServerInfo()`: `GET /ex/info` 를 돌려주고 upstream Iris 면 `null` (자동 호출 없음). 타입 `IrisServerInfo`, `IrisEndpointOptions`.
  - 401 은 `Iris token missing` / `Iris token rejected` 로 알립니다: HTTP 는 `IrisApiError`(status 401), `/aot` 는 `KakaoLinkException`, WebSocket 은 새로 내보내는 `IrisAuthError`. WebSocket 재연결은 기존 백오프를 그대로 쓰고 같은 401 오류는 처음 한 번만 오류로 기록합니다(이후는 debug).
  - 주소 검사를 `src/services/core/IrisEndpoint.ts` 한 곳으로 모았습니다. `MultiConnectionManager.addConnection` 도 형식이 틀린 주소(경로·계정 정보 포함, 포트 없음)를 바로 거절합니다(이전에는 연결 단계에서 실패). `KakaoLink` 는 이전과 같이 생성자에서 던지지 않고, 주소·`token`·`tlsFingerprint` 가 틀렸으면 첫 `/aot` 요청(`init()`·`send()`)에서 그 오류를 던집니다 — 환경 변수가 비어 있어도 `KakaoLink` 를 만들어 두는 코드(create-node-iris-app 2.0.3 이하의 `simple` 템플릿 등)가 계속 동작합니다.
  - 테스트: 실행할 때 만든 자체 서명 인증서(`test/self-signed.ts`, 키는 메모리에만)로 HTTPS/WSS 가짜 Iris 를 띄워 확인합니다 (`test/iris-ex.test.ts`). 커버리지 100% 유지.
- 개발: 테스트 커버리지 줄·분기·함수 모두 100% (CI 기준 줄 99.87%·분기 99.38%·함수 99.23% → 100%). 공개 API·동작 변화 없음. `types`·`types/models` 의 `export *` 를 이름을 하나씩 적는 다시 내보내기로 바꿔(내보내는 이름은 같음, `test/exports.test.ts` 가 목록을 고정) tsc 도우미 코드가 생기지 않게 하고, `HelpCommand` 는 `Bot` 을 동적 `import()` 하는 대신 `Bot` 이 만들어질 때 등록한 현재 인스턴스에서 이름을 읽습니다. `getFeedLogMessage` 의 늘 참인 판별 분기와 닿지 않는 반환, 피드 구조 검증의 닿지 않는 `default`·`catch` 를 정리하고(검증 함수 표는 `FEED_TYPE_MAP` 과 키가 어긋나면 컴파일 오류), `IrisAPI.getRoomMembers` 의 try/catch/finally 뒤 반환을 한 곳으로 모았습니다. 타입만 있는 파일 2개는 끝에 설명 주석을 달아 소스 맵이 파일 끝까지 닿게 했습니다.

## 1.8.3 — 버그 수정 7건 + 테스트 커버리지 99%

공개 API 변화는 없습니다. 테스트를 늘리면서 찾은 버그(긴 메시지 본문, `once()`, `removeAllListeners()`, 다중 연결 `stop()`, 예약 메시지 중복, 시작 중 `stop()`, `retry`)를 고쳤습니다.

- 의존성: `dotenv` 17 → 18 (이 패키지는 `config()` 만 써서 영향 없음, 로드 메시지가 stdout 대신 stderr 로 나감), `uuid` 13 → 14, 개발용 `eslint` 9 → 10. `got` 은 CommonJS 호환 때문에 11.x 를 유지합니다 (Dependabot 메이저 업데이트 제외).
- 문서: `GOVERNANCE.md`·`CONTRIBUTING.md` 를 실제 운영에 맞춤 — 두 번째 메인테이너 계정(@delivery-jr-automate, 승인은 AI 자동 검토로 표시)을 역할 표에 넣고, `main` 보호 규칙(코드 오너 승인 1건, 마지막 push 뒤 승인, 스레드 해결, 필수 검사, 관리자도 우회 없음)을 적었습니다. `ROADMAP.md` 커버리지 항목(80% 기준 달성 → 유지), `docs/SECURITY-ASSURANCE.md` 의존성 감시 설명(npm audit → Dependabot 알림·보안 업데이트, Scorecard, CodeQL)을 고쳤습니다.
- 고침: 3900자를 넘는 긴 메시지(텍스트, 타입 1)의 본문을 내려받지 않던 문제. 첨부 검증이 멘션 목록만 인정해 `path` 가 든 첨부를 버렸습니다. 이제 `path` 가 있는 첨부를 그대로 두고 `message.ready` 에서 전체 본문을 받습니다.
- 고침: `EventEmitter.once()` 로 등록한 핸들러가 한 번만이 아니라 매번 실행되던 문제.
- 고침: `EventEmitter.removeAllListeners()` 를 인자 없이 부르면 아무것도 지우지 않던 문제.
- 테스트: 모델(`Message`·`ChatContext`·`User`·`Avatar`·`Room`, 피드·첨부 판별), 유틸(`retry`·ID 변환·`Config`·`EventEmitter`·`Logger`), 데코레이터(`HasRole`·`HelpCommand`·`Throttle`·`AllowedRoom`·스케줄 메타데이터) 단위 테스트 추가 (`test/models.test.ts`, `test/utils.test.ts`, `test/decorators.test.ts`).
- 고침 (`Bot`): 다중 연결 모드(`multiConnection: true`)에서 `stop()` 뒤에도 연결 통계 로깅 타이머(1분 간격)가 남아 프로세스가 끝나지 않던 문제를 고쳤습니다.
- 고침 (`Bot`): 예약 메시지(`scheduleMessage`) 리스너를 `run()` 할 때마다 공유 스케줄러에 새로 등록해서, 봇을 멈췄다 다시 `run()` 하면 같은 예약 메시지가 두 번 이상 전송되고 `stop()` 한 봇도 계속 전송하던 문제를 고쳤습니다. 이제 봇마다 한 번만 등록하고, 멈춘 봇은 보내지 않습니다.
- 고침 (`Bot`): 시작 중(Bootstrap 실행·봇 정보 조회·다중 연결 시작을 기다리는 동안)에 `stop()` 하면 무시되고 그 뒤 연결·통계 타이머가 시작되던 문제. 이제 `run()` 이 남은 시작 작업을 건너뛰고 끝납니다.
- 테스트: 연결·재연결·연결 확인(ping)·다중 연결·메시지 큐·웹훅·이벤트 전달 단위 테스트 추가 (`test/connection.test.ts`, `queue.test.ts`, `webhook.test.ts`, `bot.test.ts`, `events.test.ts`). 127.0.0.1 의 가짜 Iris 서버(`test/fake-iris.ts`, HTTP + WebSocket)를 쓰며 외부 네트워크에는 연결하지 않습니다.
- 고침: `retry(fn, maxAttempts)` 에 0 이하나 `NaN` 을 주면 `fn` 을 한 번도 실행하지 않고 `undefined` 를 던지던 문제. 이제 최소 한 번 실행하고 실패하면 그 오류를 던집니다 (소수는 내림, 마지막 실패 뒤 불필요하게 기다리지 않음).
- 테스트: `IrisAPI`·`IrisLink`·모델(`Message`·`ChatContext`·`User`·피드 판별)·`BatchScheduler`(cron 작업 겹침 방지, tick 실패)·`Logger` 형식의 드문 경로 테스트, 패키지 진입점이 내보내는 이름이 모두 값을 갖는지 확인하는 테스트 추가 (`test/iris-api-edge.test.ts`, `iris-link-edge.test.ts`, `models-edge.test.ts`). 어디서도 쓰지 않고 패키지에서 내보내지도 않던 `IrisError`·`ValidationError`·`ProcessingError` 클래스(`src/types/index.ts`)를 지웠습니다. `node-cron` 은 이름으로 가져옵니다(`createTask`, 동작 변화 없음).
- 테스트: `EventManager`(방 제한 판단 순서, 이벤트 처리 중 예외), `Bot` 실행 모드(웹훅 + 다중 연결, 시작 중 `stop()`, 연결 통계 타이머), 연결 관리자의 드문 경로(연결 중 `close()`, 늦게 온 봇 정보, ping·terminate 실패), 메시지 종류 데코레이터·`@AllowOwnMessage`·`HelpCommand` 세부 동작 테스트 추가 (`test/event-manager.test.ts`, `bot-modes.test.ts`, `connection-edge.test.ts`, `decorators-edge.test.ts`). 호출되지 않던 내부 코드(`decorators/core/base.ts` 의 `registerBatchController`·`registerBootstrapController`, `BootstrapController` 의 비공개 예시 메서드)를 지우고, 메시지 큐의 처리 반복문은 "꺼낸 메시지가 없으면 멈춤" 한 가지 조건으로 정리했습니다 (공개 API·동작 변화 없음).
- 개발: Node 커버리지가 소스 맵으로 줄을 옮길 때 실행 코드가 아닌 줄(클래스 필드 선언·주석·import)을 미실행으로 세던 부분을 줄였습니다. `Bot`·`BatchScheduler` 의 정적 필드 초기화를 없애고(컴파일하면 클래스 뒤에 붙어 클래스 본문 전체가 실행 범위 밖으로 잡힘) 머리 주석이 없던 5개 파일에 모듈 설명 주석을 달았습니다. `KakaoLink` 의 항상 참인 조건 하나를 지웠습니다. 동작 변화 없음. 줄 커버리지 97.8% → 99.9%.
- 개발: 커버리지를 `src/`(소스 맵) 기준으로 재고 `lcov.info` 를 만들어 Codecov 에 올립니다(OIDC, 토큰 없음). 줄 커버리지 80% 미만이면 CI 가 실패합니다(`--test-coverage-lines=80`). 모든 모듈을 불러오는 테스트(`test/all-modules.test.ts`)로 테스트가 닿지 않은 파일도 계산에 넣습니다. 줄 커버리지 50.8% → 95% 대.
- 문서: README 에 CodeQL·Codecov·Node 버전·TypeScript 타입·npm provenance 배지. `GOVERNANCE.md` 연속성 절에 두 번째 메인테이너 계정(@delivery-jr-automate) 권한을 적었습니다.
- 문서: 운영 방식(`GOVERNANCE.md`), 로드맵(`ROADMAP.md`), 행동 강령(`CODE_OF_CONDUCT.md`, Contributor Covenant 2.1),
  구조(`docs/ARCHITECTURE.md`), 보안 요구 사항·보증(`docs/SECURITY-ASSURANCE.md`) 추가.
  `CONTRIBUTING.md` 에 DCO 서명·코드 리뷰 기준·코딩 스타일, `SECURITY.md` 에 배포본 검증 방법(서명·출처 증명·재현 빌드) 추가.
- 개발: CI 에서 Prettier 형식 검사(`format:check`)와 테스트 커버리지 측정(`coverage`, Node 내장) 실행. 형식만 맞춘 파일 5개.

## 1.8.2 — 버그 수정 + 속성 기반 테스트

- `IrisAPI`: 주소 끝의 `/` 를 떼던 정규식(`/\/+$/`)을 반복문으로 바꿨습니다. `/` 가 아주 많이 반복된 입력에서 느려질 수 있다는 CodeQL 경고(`js/polynomial-redos`)를 고친 것으로, 결과는 같습니다.
- 긴 메시지(3900자 초과) 본문을 받을 때 첨부의 `path` 로 만든 URL 이 `https://dn-m.talk.kakao.com/` 밖을 가리키면 요청하지 않습니다 (`//다른호스트` 같은 값 차단). 프로필 이미지(`getImg()`)는 http/https URL 만 내려받습니다.
- WebSocket 메시지가 `ArrayBuffer`·`Buffer[]` 로 오면 `"[object ArrayBuffer]"` 로 읽히던 문제를 고쳤습니다 (`rawDataToString`).
- 메시지 큐·스케줄러·다중 연결 상태 확인에서 기다리지 않는 Promise 의 예외를 로그로 남깁니다. 이전에는 처리되지 않은 rejection 으로 프로세스가 끝날 수 있었습니다.
- 테스트: [fast-check](https://fast-check.dev) 속성 기반 테스트 추가 (`test/property.test.ts` — 메시지 command/param 분리, 명령어 매칭, 64비트 ID 파싱, 메시지 타입, 차단 목록 파싱).
- 개발: ESLint 9 flat config(`eslint.config.js`)로 옮기고 CI 에서 `lint` 실행. 쓰지 않는 변수·빈 반복문 정리 (동작 변화 없음).
- 의존성 업데이트: 설치되지 않아 동작하지 않던 Renovate 설정(`renovate.json`)을 Dependabot(`.github/dependabot.yml`, github-actions·npm 주간)으로 바꿨습니다.
- 문서: `CONTRIBUTING.md` 에 코드 기준·테스트 정책, `SECURITY.md` 에 답변·수정 기한 추가.

## 1.8.1 — 배포 자동화 확인 + 보안 설정 정비

코드 동작 변화는 없습니다. GitHub Actions(npm Trusted Publishing)로 자동 배포되는 첫 버전이며, npm provenance 가 붙습니다.

- 의존성 보안 업데이트: `axios` ^1.22.0, `express` ^5.3.0, `ws` ^8.23.1 등 런타임 의존성 하한을 올려 알려진 취약점(npm audit) 0건. 기존 범위 안의 갱신이라 API 변화는 없습니다.
- CodeQL 정적 분석 워크플로 추가.
- 배포 워크플로: `npm install -g npm@latest` 대신 Node 24 내장 npm(11.5.1 이상) 확인, 릴리스 게시로만 배포(태그 push 중복 실행 제거).
- 릴리스에 npm tarball·SHA-256·Sigstore 출처 증명(`.intoto.jsonl`) 첨부.
- `main` 브랜치 규칙(강제 push·삭제 금지, 선형 기록, CI 필수), 비공개 취약점 제보 활성화.

## 1.8.0 — `@delivery-junior/node-iris` 첫 공개 배포

패키지 이름을 `@delivery-junior/node-iris` 로 정한 뒤 처음 npm 에 올리는 버전입니다.
1.7.0 은 npm 에 배포되지 않았으므로, **1.8.0 은 아래 1.7.0 항목을 모두 포함합니다.**
import 경로를 바꾸는 것 외에, 아래 "동작 변경" 을 확인하세요.

### 동작 변경 (1.8.0)

- **`error` 이벤트로 컨트롤러 예외 전달**: 컨트롤러 메서드(명령어, `@OnMessage`, 피드·입장·퇴장·`chat`·`unknown` 핸들러)에서 난 예외가 로그에 더해 `error` 이벤트(`bot.on('error')`, `@ErrorController`)로 `ErrorContext { event, func, exception, args: [context] }` 와 함께 전달됩니다. 이전에는 로그로만 남았습니다. `error` 처리기 안에서 난 예외는 로그만 남기고 다시 전달하지 않습니다(반복 없음).
- **cron `@Schedule`**: 모은 메시지가 없어도 정해진 시각마다 실행합니다(빈 배열 전달). 이전에는 `addContextToSchedule()` 로 모은 메시지가 있을 때만 실행됐습니다. 그 동작이 필요하면 메서드 첫 줄에 `if (contexts.length === 0) return;`.
- **cron 작업 시작 시점**: 등록 즉시가 아니라 스케줄러 시작(`bot.run()`) 때 시작합니다. 같은 ID 로 다시 등록하거나 `removeScheduleTask()` 하면 이전 cron 을 멈춥니다.
- **스케줄 작업 겹침 방지**: 간격·cron 작업이 아직 실행 중이면 다음 차례를 건너뜁니다. 이전에는 실행이 1초보다 오래 걸리면 끝날 때까지 1초마다 다시 실행됐습니다. 느린 작업이 다른 작업·예약 메시지 처리를 막지 않으며, 실행 중에 모인 메시지는 버려지지 않고 다음 실행으로 넘어갑니다.
- **루트 `addContextToSchedule()`**: 로그만 남기던 것을 `BatchScheduler.getInstance().addContextToSchedule()` 으로 넘겨 실제로 모읍니다.
- **`@IsNotBanned` 차단 목록**: 설정할 수 있게 했습니다 — Bot 옵션 `bannedUsers`, 환경 변수 `BANNED_USERS`(쉼표 구분, 옵션이 없을 때), `setBannedUsers` / `addBannedUser` / `removeBannedUser` / `getBannedUsers` / `setBanChecker` / `isUserBanned` / `parseBannedUsers`. **기본값은 빈 목록이고 빈 목록은 아무도 막지 않으므로**, 설정하지 않으면 동작은 이전과 같습니다. 주의: 이전에 `BANNED_USERS` 를 넣어 두었다면(이전에는 무시됨) 이제 실제로 적용됩니다.
- **`@Bootstrap` 우선순위**: 동작은 그대로(숫자가 작을수록 먼저, 같으면 등록 순서)이고, 반대로 적혀 있던 데코레이터 주석을 고쳤습니다.

### 패키지 (1.8.0)

- 쓰지 않는 의존성 `sharp`, `lodash`(`@types/lodash`)를 뺐습니다. 설치가 가벼워지고 네이티브 빌드가 필요 없습니다.
- `engines.node` 를 `>=22.12.0` 으로 올렸습니다 (Node 20 은 2026-04 지원 종료). CI 는 Node 22·24·26 에서 돌립니다.
- npm 배포를 Trusted Publishing(OIDC)으로 바꿨습니다. npm 토큰을 쓰지 않으며 provenance 가 자동으로 붙습니다.

## 1.7.0 — 배포되지 않음 (1.8.0 에 포함)

패키지 이름을 `@delivery-junior/node-iris` 로 정했습니다. API 는 같으며 import 경로만 바꾸면 됩니다.

### 패키지

- 패키지 이름을 `@delivery-junior/node-iris` 로, 저장소를 `github.com/delivery-junior/node-iris` 로 옮기고 오픈소스로 공개했습니다.
- `exports` 필드를 추가했습니다. 패키지 루트(`@delivery-junior/node-iris`)와 `package.json` 만 불러올 수 있으며, `dist/...` 내부 경로를 직접 불러오던 코드는 루트 import 로 바꿔야 합니다.
- `engines.node` 를 명시했습니다 (의존성 `uuid` 가 ESM 전용. 1.8.0 에서 `>=22.12.0`).
- 타입 선언(`.d.ts`)에 남아 있던 내부 경로 별칭(`@/…`)을 상대 경로로 바꿨습니다. 이전에는 설치한 쪽에서 `bot.api` 등 일부 타입이 `any` 로 떨어지거나, `skipLibCheck: false` 일 때 오류가 났습니다.
- 타입 선언이 참조하는 `@types/ws`, `@types/node-cron` 을 `dependencies` 로 옮겼습니다.
- `ScheduledMessage`, `ScheduleTask`, `BootstrapHandler` 타입을 패키지 루트에서 내보냅니다.
- 소스 맵이 가리키는 `src/` 를 패키지에 포함했습니다.
- 테스트(`node:test`), 문서 코드 검사, GitHub Actions CI·배포(npm provenance)를 추가했습니다.
- 문서를 새로 썼습니다 (`docs/`).

### 라이브러리 (1.7.0 기능)

- **닉네임 조회**: `getName()` 이 Iris 의 `/user/name`, `/room/{id}/members` 를 사용하고, 빈 이름이 이벤트에 실려 오면 다시 찾습니다.
- **큰 ID 정밀도**: Iris 응답의 64비트 숫자가 `JSON.parse` 로 바뀌던 문제를 고쳤습니다. 안전 범위를 넘는 정수는 문자열로 돌려줍니다.
- **봇 ID**: 단일 연결 모드에서 봇 ID 가 전달되지 않던 문제를 고쳤습니다. `bot.getBotId()` 추가.
- **연결**: 연결될 때까지 계속 재연결하고(`connectionOptions.maxReconnectAttempts` 로 제한 가능), 응답 없는 연결을 ping 으로 감지합니다. 메시지 중복, `stop()` 후 재연결 문제를 고쳤습니다.
- **답장 원본·앞뒤 메시지**: `getSource()`, `getNextChat()`, `getPreviousChat()` 이 항상 `null` 이던 문제를 고쳤습니다.
- **메시지 타입**: 16384 비트가 붙은 타입도 기본 타입으로 판별합니다. `message.baseType` 추가.
- **피드**: 피드 핸들러가 두 번 실행되던 문제 수정, `SYNCMODMSG`(feedType 25)·`SYNCJOIN` 을 `feed` 로 전달, `@OnAdminDeleteMessageFeed` 추가, 게시판 알림(feedType 29)과 정의되지 않은 feedType 지원, 타입 0 메시지만 피드로 해석.
- **봇 자신의 메시지 차단**: 컨트롤러의 명령어·메시지 핸들러는 봇이 보낸 메시지에 실행되지 않습니다. `@AllowOwnMessage`, `ignoreOwnMessages: false` 로 조절.
- **Iris 확장 정보**: `context.extension`.
- **긴 메시지**: 3900자 이상 메시지는 본문을 다 받은 뒤 핸들러로 전달합니다.
- **스레드**: `reply`, `replyMedia` 등에 `threadId` 추가.
- **오류 처리**: Iris 의 `{ success: false }` 응답도 `IrisApiError` 로 던집니다.
- **성능**: 로거·타이머 누수 제거, HTTP 연결 재사용.
- `user.getType()`: 오픈채팅 멤버가 아니면 `REAL_PROFILE`.
- Iris 주소에 `HOST:PORT` 도 사용할 수 있습니다.
