# 보안 요구 사항과 보증 (Security requirements & assurance case)

이 문서는 node-iris 사용자가 보안 면에서 **기대할 수 있는 것과 없는 것**, 그리고 그 근거를 적습니다.
취약점 제보는 [SECURITY.md](../SECURITY.md), 구조는 [ARCHITECTURE.md](./ARCHITECTURE.md) 를 보세요.

## 1. 보안 요구 사항

기대할 수 있는 것:

- R1. 카카오톡 메시지 내용(다른 사용자가 보낸 텍스트·첨부)을 코드로 실행하거나 셸·파일 경로·SQL 로 쓰지 않는다.
  라이브러리는 이를 데이터로만 다루고 사용자 핸들러에 넘긴다.
- R2. 메시지에 실려 온 경로로 임의의 호스트에 요청하지 않는다: 긴 메시지 본문은 `https://dn-m.talk.kakao.com/` 아래만 요청한다(호스트 허용 목록).
  프로필 이미지(`getImg()`)는 `http`/`https` 스킴만 확인하고 **호스트는 제한하지 않는다** — URL 은 Iris 가 넘겨 준 카카오톡 DB 값이라
  Iris 를 신뢰한다는 전제(N2)에 기대며, Iris 가 조작되면 내부망 주소로 요청할 수 있는 잔여 SSRF 위험이 있다.
- R3. 카카오 서버와의 통신(카카오링크)은 HTTPS 이며, 인증서 검증을 끄지 않는다(Node.js 기본값).
- R4. 컨트롤러 핸들러가 던지거나 반환한 Promise 가 거부한 예외, 그리고 라이브러리 내부(메시지 큐·스케줄러·다중 연결 상태 확인)의
  Promise 거부는 잡아서 로그와 `error` 이벤트로 바꾸므로 프로세스를 끝내지 않는다. 사용자 코드가 기다리지 않고 따로 만든
  Promise(detached)의 거부는 라이브러리가 잡을 수 없다(N4).
- R5. 비밀값을 저장소·배포본·로그에 넣지 않는다: 카카오링크 앱 키는 사용자가 넘기고(보통 `.env`), Iris 인증 토큰·쿠키는 메모리에만 둔다.
- R6. 배포본은 공개 소스에서 재현 가능하게 빌드되고 출처 증명이 붙는다([SECURITY.md](../SECURITY.md#배포본-검증)).

기대할 수 **없는** 것 (사용자 책임):

- N1. **upstream Iris 의 HTTP API 와 웹훅 서버에는 인증·암호화가 없습니다.** upstream Iris 는 평문 HTTP/WebSocket 만 제공하므로 node-iris ↔ Iris 구간은
  같은 기기·사설망·VPN·터널 안에서만 쓰세요. (Iris-EX 를 쓰면 `token`·`https://`·`tlsFingerprint` 로 이 구간을 인증·암호화할 수 있습니다.
  토큰은 `Authorization` 헤더로만 보내고 로그에 남기지 않으며, 지문이 다르면 요청을 보내기 전에 연결을 끊습니다.) 웹훅 서버(`httpMode`)는 모든 인터페이스에서 듣으므로 방화벽으로 막아야 합니다.
- N2. Iris 를 신뢰합니다. Iris(또는 Iris 와 같은 망의 공격자)가 보내는 프레임은 카카오톡 이벤트로 처리됩니다.
- N3. 권한 데코레이터(`@HasRole`, `@AllowedRoom`, `@IsNotBanned`)는 카카오톡이 알려 준 방·사용자 정보에 기반한 **봇 기능 제어**이지, 보안 경계가 아닙니다.
- N4. 사용자 핸들러 코드의 안전성(받은 텍스트를 어떻게 쓰는지, 기다리지 않는 Promise 의 예외 처리)은 사용자 책임입니다.
- N5. `saveChatLogs` 를 켜거나 debug 로그를 쓰면 `./logs/` 에 대화 내용이 남습니다.

## 2. 위협 모델

| 행위자 | 할 수 있는 것 | 대응 |
|---|---|---|
| 카카오톡 사용자(봇이 있는 방의 누구나) | 임의의 텍스트·첨부·URL 을 담은 메시지 전송 | R1, R2. fast-check 속성 테스트로 파싱 불변식 확인 |
| 같은 망의 공격자 | Iris API·웹훅에 위조 요청 | N1 로 문서화(사설망 전용). 웹훅 본문 크기 제한(50MB) |
| 카카오 서버 응답 | 예상과 다른 응답·리다이렉트 | HTTPS + 인증서 검증, 리다이렉트는 `sharer.kakao.com` 기준으로만 조립 |
| 공급망(의존성·빌드) | 악성 의존성, 배포본 변조 | lockfile, Dependabot 알림·보안 업데이트, 주간 Dependabot 버전 업데이트, OpenSSF Scorecard, CodeQL, Actions SHA 고정, OIDC 배포(토큰 없음), provenance |

## 3. 신뢰 경계

1. **카카오톡 메시지 내용 ↔ 라이브러리**: 가장 신뢰하지 않는 입력. `Message`/`ChatContext` 로 파싱만 하고 실행하지 않음.
2. **Iris ↔ node-iris** (WebSocket·HTTP, upstream 은 평문 / Iris-EX 는 토큰 + 선택적 TLS): 사설망을 전제로 Iris 를 신뢰. 주소는 `IP:PORT`/`HOST:PORT`(앞에 `http://`·`https://` 가능)만 허용.
3. **node-iris ↔ 카카오 서버** (HTTPS): 고정된 카카오 호스트로만 요청.
4. **라이브러리 ↔ 사용자 봇 코드**: 사용자 코드는 신뢰. 공개 API 로만 연결.
5. **소스 ↔ npm 배포본**: GitHub Actions(OIDC)만 배포 가능, provenance 로 연결.

## 4. 보안 설계 원칙 적용 (Saltzer & Schroeder)

- **최소 권한**: CI 워크플로 기본 권한 `contents: read`, 배포·서명 작업만 `id-token: write`. npm 토큰 없음(Trusted Publishing).
  라이브러리는 파일 시스템에 `./logs/` 만 쓴다.
- **안전한 기본값**: 차단 목록 기본은 빈 목록(아무도 막지 않음, 동작 예측 가능), 자기 메시지 무시 기본 켬, TLS 검증 끄는 옵션 없음(자체 서명 인증서는 SHA-256 지문 고정으로만 받아들임).
- **완전한 중재 / 입력 확인**: 메시지 유래 URL 은 요청 직전에 확인(긴 메시지는 호스트 허용 목록, 프로필 이미지는 스킴), Iris 주소는 정규식 허용 목록.
- **메커니즘의 경제성**: 런타임 의존성을 작게 유지(CONTRIBUTING "새 런타임 의존성은 꼭 필요할 때만").
- **공개 설계**: 소스·CI·보안 문서 모두 공개, 비밀에 기대는 보안 없음.
- **실패 격리**: 핸들러가 던지거나 반환한 Promise 의 예외를 잡아 `error` 이벤트로(R4), 스케줄 작업 겹침 방지, 큐 길이·처리 시간 제한.

## 5. 흔한 취약점과 대응

| 약점 (CWE) | 대응 |
|---|---|
| ReDoS (CWE-1333) | CodeQL `js/polynomial-redos` 지적을 고침(`trimTrailingSlashes`, 1.8.2). CodeQL 이 PR 마다 검사 |
| SSRF (CWE-918) | 긴 메시지 URL 은 호스트 허용 목록(R2, 속성 테스트 `longMessageUrl`). 프로필 이미지는 스킴만 확인 — Iris 신뢰 전제의 잔여 위험(R2) |
| 경로 조작 (CWE-22) | 메시지 내용으로 파일 경로를 만들지 않음. 로그 경로는 고정 |
| SQL 주입 (CWE-89) | 라이브러리가 Iris `/query` 로 보내는 조회는 모두 고정 SQL + 바인드 인자(`?`). 사용자가 `api.query()` 에 넘기는 SQL 은 사용자 책임 |
| 명령·코드 주입 (CWE-78/94) | `eval`·`new Function`·`child_process` 를 쓰지 않음 |
| 정수 정밀도 손실 | 64비트 ID 를 `lossless-json` 으로 파싱(속성 테스트) |
| 처리 안 된 예외로 인한 DoS (CWE-248) | 라이브러리 내부 Promise 예외 로그 처리(1.8.2), 핸들러 예외 격리(R4). 사용자 코드의 detached Promise 는 제외 |
| 비밀 노출 (CWE-798/532) | 저장소에 비밀 없음(GitHub secret scanning·push protection), 토큰은 메모리에만 |
| 취약한 의존성 (CWE-1395) | Dependabot 알림과 Dependabot 보안 업데이트(켜져 있음, 알려진 취약점이 생기면 수정 PR 자동 생성), 주간 Dependabot 버전 업데이트(npm·GitHub Actions), OpenSSF Scorecard(주간), CodeQL, SECURITY.md 의 수정 기한 |

## 6. 검증 방법

- CI: Node 22·24·26 에서 타입 검사(strict)·ESLint·Prettier·테스트(커버리지 측정 — 줄 80% 미만이면 실패, Codecov 업로드)·문서 코드 컴파일.
- 정적 분석: CodeQL(PR·main·주간), Codacy(PR), OpenSSF Scorecard(주간).
- 동적 분석: fast-check 속성 기반 테스트(무작위 입력)를 CI 에서 매번 실행.
- 이 문서는 보안 관련 동작을 바꾸는 PR 에서 함께 고칩니다. 마지막 검토: 2026-12 (메인테이너).

---

**English summary**: Security requirements (R1–R6: message content is never executed; message-derived URLs are
checked (long-message URLs host-allow-listed; profile images scheme-only, a documented residual SSRF risk that relies on trusting Iris); HTTPS with default certificate verification to Kakao; exceptions thrown/rejected by handlers and library-internal promises are isolated (detached user promises are not);
no secrets in repo/logs; reproducible, provenance-attested releases) and explicit non-goals (N1–N5: the Iris API and
webhook are unauthenticated plain HTTP and must stay on a private network; Iris is trusted; role decorators are not a
security boundary). Sections 2–5 give the threat model, trust boundaries, how secure design principles are applied,
and how common weaknesses (ReDoS, SSRF, path traversal, injection, DoS, secret leakage, vulnerable deps) are countered. Vulnerable dependencies are tracked with Dependabot alerts and
Dependabot security updates (enabled), weekly Dependabot version updates, OpenSSF Scorecard and CodeQL.
