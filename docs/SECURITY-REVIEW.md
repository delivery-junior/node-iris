# 보안 검토 기록 (Security review)

이 문서는 node-iris 에 대해 수행한 보안 검토의 기록입니다. 보안 요구 사항·위협 모델은
[SECURITY-ASSURANCE.md](./SECURITY-ASSURANCE.md), 취약점 제보 절차는 [SECURITY.md](../SECURITY.md) 를 보세요.

## 2026-12-06 검토

### 개요

| 항목 | 내용 |
|---|---|
| 날짜 | 2026-12-06 |
| 검토자 | 메인테이너(`delivery-jr` 계정)가 AI 도구(Claude Code)의 도움을 받아 수행하고, 결과를 메인테이너가 확인함. **독립된 제3자 감사가 아닙니다.** |
| 대상 | `delivery-junior/node-iris` `main` 커밋 `1fff14908312d607bdf43c5d2314dda425575081` (버전 1.8.3) |
| 범위 | `src/` 전체(런타임 코드), 런타임 의존성(`package.json`·`pnpm-lock.yaml`), 보안 문서(SECURITY.md, SECURITY-ASSURANCE.md, ARCHITECTURE.md) |
| 범위 밖 | Iris 서버 자체, 카카오 서버, 사용자 봇 코드, CI 워크플로(별도로 Scorecard·CodeQL 이 검사) |

### 방법

1. **요구 사항 대조**: SECURITY-ASSURANCE.md 의 요구 사항(R1–R6)과 비목표(N1–N5), 신뢰 경계 1–5 를 기준으로,
   경계를 넘는 입력이 코드에서 어떻게 쓰이는지 따라가며 읽었습니다.
2. **수동 코드 검토**: 다음 영역을 한 줄씩 읽었습니다.
   - Iris WebSocket 프레임·웹훅 본문 파싱(`ConnectionManager`, `MultiConnectionManager`, `WebhookManager`, `parseIrisFrame`, `utils`)
   - 메시지·첨부 모델(`types/models/message.ts`, `classes.ts`, `utils.ts`) — 메시지 유래 URL 로 하는 네트워크 요청
   - 명령 분배·권한 데코레이터(`EventManager`, `decorators/`)
   - Iris HTTP API 클라이언트(`IrisAPI`) — 요청 조립, SQL 인자 바인딩, 미디어 입력 처리
   - 카카오링크(`IrisLink`) — 인증 토큰·쿠키 취급, 리다이렉트 처리, 응답 파싱
   - 로거(`utils/logger.ts`) — 비밀값·대화 내용 기록 여부
   - 메시지 큐·스케줄러의 처리되지 않은 Promise 거부와 자원 제한
3. **약점 유형 점검**: SSRF(CWE-918), 경로 조작(CWE-22), 명령·코드 주입(CWE-78/94), SQL 주입(CWE-89),
   ReDoS(CWE-1333, 라이브러리의 모든 정규식 확인), 프로토타입 오염(CWE-1321), 처리 안 된 예외·자원 고갈(CWE-248/400),
   비밀 노출(CWE-532), 크로스 사이트 요청 위조(CWE-352).
4. **동적 확인**: 의심 지점은 로컬 HTTP 서버를 띄워 실제 요청이 나가는지 짧은 스크립트로 확인했습니다(저장소에 넣지 않음).
5. **의존성 점검**: `pnpm audit --prod`(알려진 취약점 0건), 런타임 의존성 13개 목록과 버전 확인.
   `lossless-json` 4.3.4 가 `__proto__` 키를 일반 속성으로 만들고 프로토타입을 바꾸지 않는 것을 소스로 확인.
   express 5 의 `urlencoded({ extended: true })`(qs)는 기본값 `allowPrototypes: false`.
   got 11 의 오류 객체는 요청 옵션(헤더 포함)을 열거되지 않는 속성으로 두어 로그 직렬화에 토큰이 실리지 않음을 확인.

### 고려한 보안 요구 사항과 경계

- **경계 1 (카카오톡 메시지 ↔ 라이브러리)**: 가장 신뢰하지 않는 입력. 메시지 본문·첨부 JSON 은 다른 사용자가 만든 값이므로,
  여기서 나온 문자열이 코드 실행·셸·파일 경로·SQL·네트워크 요청 대상이 되는지 확인했습니다(R1, R2).
- **경계 2 (Iris ↔ node-iris, 평문)**: Iris 와 그 망을 신뢰한다는 전제(N1, N2)를 유지하되, 그 전제가 깨질 때 무엇이 노출되는지 적었습니다.
- **경계 3 (node-iris ↔ 카카오, HTTPS)**: 인증서 검증을 끄는 코드가 없는지, 요청 대상이 고정 호스트인지 확인했습니다(R3).
- **경계 4 (라이브러리 ↔ 사용자 코드)**: 공개 API 가 위험한 입력을 받았을 때의 동작(사용자 책임 N4 와의 경계)을 확인했습니다.
- **R4 (예외 격리)**, **R5 (비밀값)**: 핸들러·내부 Promise 거부 처리, 로그에 남는 값 확인.

### 발견 사항

심각도는 CVSS 를 엄밀히 계산한 값이 아니라, 전제 조건과 영향을 보고 매긴 정성 평가입니다.

| ID | 영역 | 심각도 | 상태 |
|---|---|---|---|
| NI-2026-01 | 메시지·첨부 처리 | 보통 (Medium) | 메인테이너에게 비공개로 보고함. 수정 배포 후 GitHub 보안 권고(GHSA)로 공개 예정 |
| NI-2026-02 | 웹훅 모드(`httpMode`) 요청 수용 | 낮음 (Low) | 메인테이너에게 비공개로 보고함. 수정 배포 후 GHSA 로 공개 예정 |
| NI-2026-03 | Iris 평문 통신 구간의 카카오 인증 정보 | 낮음 (Low, 알려진 제한) | 문서화된 제한(N1). 아래 잔여 위험에 구체적으로 적음 |
| NI-2026-04 | 카카오링크 리다이렉트 처리 | 낮음 (Low) | 미수정(권고). 절대 주소 `Location` 은 호스트 확인 없이 따라감. 응답은 TLS 로 검증된 카카오 서버에서 오고 쿠키 저장소는 도메인별이라 영향은 작음. SECURITY-ASSURANCE 위협 모델의 "리다이렉트는 `sharer.kakao.com` 기준으로만 조립"은 상대 주소에만 해당 |
| NI-2026-05 | 미디어 답장 API(`replyMedia`·`replyImageUrl` 등) | 정보 (Info) | 미수정(문서화 권고). 문자열 입력은 http(s) 주소면 호스트·크기 제한 없이 내려받고, 그 밖에는 로컬 파일 경로로 읽음(문서화된 동작). 사용자 핸들러가 메시지 텍스트를 그대로 넘기면 파일 읽기·SSRF 가 되므로 N4 범위로 사용 문서에 경고를 더할 것 |
| NI-2026-06 | 카카오링크 동시 전송 잠금 | 정보 (Info) | 미수정. 바쁜 대기(boolean) 잠금이라 동시에 깨어난 두 호출이 겹칠 수 있음. 보안 영향은 없고 신뢰성 문제 |
| NI-2026-07 | 웹훅 오류 응답 | 정보 (Info) | 미수정. 500 응답에 내부 오류 메시지(`details`)를 그대로 돌려줌. 사설망 전제(N1)라 영향 작음 |
| NI-2026-08 | 다중 연결 주소 확인 | 정보 (Info) | 미수정. `Bot` 은 Iris 주소를 `HOST:PORT` 정규식으로 확인하지만 다중 연결 설정은 같은 확인을 하지 않음. 주소는 개발자 설정값이라 영향 없음, 일관성 권고 |
| NI-2026-09 | 로그 | 정보 (Info) | 미수정. 대화 내용이 그대로 로그에 남아 줄바꿈으로 로그 줄을 꾸밀 수 있음(로그 위조). N5 범위 |

문제가 없다고 확인한 항목:

- `eval`·`new Function`·`child_process` 사용 없음. 메시지 내용으로 파일 경로·셸 명령을 만들지 않음(R1).
- 라이브러리가 Iris `/query` 로 보내는 SQL 은 모두 고정 문자열 + 바인드 인자.
- 긴 메시지 본문 URL 은 `longMessageUrl()` 이 `https://dn-m.talk.kakao.com/` 아래로 고정(`//다른호스트`, `\` 접두사, 절대 URL 모두 막힘, 속성 테스트 있음).
- 라이브러리의 정규식은 모두 고정 패턴이며 사용자·메시지 입력으로 정규식을 만들지 않음. 중첩 반복으로 인한 다항 시간 패턴 없음.
- JSON 파싱(`lossless-json`, `JSON.parse` 대체 경로)과 객체 펼침(`{ ...rawData }`)은 전역 프로토타입을 바꾸지 않음.
- 카카오 HTTPS 요청에서 인증서 검증을 끄는 옵션(`rejectUnauthorized: false` 등) 없음(R3).
- 카카오링크 앱 키·Iris 인증 토큰·쿠키는 메모리에만 있고 로그에 기록하지 않음(R5).
- WebSocket 수신·웹훅·메시지 큐·스케줄러의 Promise 거부는 잡혀서 로그로 남음(R4). 메시지 큐는 길이(기본 1000)·처리 시간(기본 30초) 제한이 있음.
- 런타임 의존성에 알려진 취약점 없음(`pnpm audit --prod`, 2026-12-06).

### 잔여 위험

- **Iris 구간 평문(N1)**: node-iris ↔ Iris 는 `http://`·`ws://` 뿐입니다. 이 구간에는 채팅 내용뿐 아니라, 카카오링크를 쓸 때
  Iris `/aot` 가 돌려주는 **카카오톡 계정 접근 토큰**도 지나갑니다. 같은 망의 공격자가 이를 엿보면 봇 계정 세션을 가로챌 수 있으므로,
  Iris 는 같은 기기·사설망·VPN·SSH 터널 안에서만 쓰세요. Iris 가 TLS·인증을 지원하게 되면 node-iris 도 따라갈 계획입니다.
- **Iris 신뢰(N2)**: Iris(또는 그 망)가 조작되면 위조 이벤트, 프로필 이미지 URL 을 통한 내부망 요청(R2 에 적힌 잔여 SSRF)이 가능합니다.
- **웹훅 무인증(N1)**: 웹훅 서버는 인증 없이 모든 인터페이스에서 듣고 본문을 50MB 까지 받습니다. 방화벽으로 막아야 합니다.
- **권한 데코레이터(N3)**: 보안 경계가 아니라 기능 제어입니다.
- **사용자 코드(N4)**: 메시지 텍스트를 미디어 답장 API·`api.query()`·파일 경로에 그대로 넘기면 위험합니다(NI-2026-05).
- 비공개로 보고한 항목(NI-2026-01, -02)은 수정 버전이 배포될 때까지 남아 있습니다.

### 다음 검토 시점

다음 중 하나가 생기면 다시 검토하고, 그렇지 않아도 **늦어도 2027-12** 에 다시 검토합니다.

- 새 네트워크 요청 대상·새 입력 경로(새 이벤트 종류, 새 첨부 처리, 새 서버 모드)를 추가할 때
- 카카오링크 인증 흐름이나 Iris 통신 방식(예: TLS·토큰 인증 도입)이 바뀔 때
- 런타임 의존성을 추가하거나 메이저 버전을 올릴 때(예: got 11 교체)
- 외부 제보로 취약점이 확인되었을 때
- 비공개로 보고한 항목의 수정이 배포되었을 때(이 문서의 상태를 갱신)

---

## English summary

**Security review, 2026-12-06.** Performed by the maintainer (`delivery-jr`) with AI assistance (Claude Code) and checked
by the maintainer — this is **not** an independent third-party audit. Scope: all runtime code in `src/` and the runtime
dependencies at commit `1fff14908312d607bdf43c5d2314dda425575081` (v1.8.3).

**Method**: manual code review against the stated security requirements (R1–R6), non-goals (N1–N5) and trust boundaries in
[SECURITY-ASSURANCE.md](./SECURITY-ASSURANCE.md), following every value that crosses a boundary (KakaoTalk message → library,
Iris ↔ library, library ↔ Kakao, library ↔ user code); a checklist of weakness classes (SSRF, path traversal,
command/code/SQL injection, ReDoS, prototype pollution, unhandled rejections/resource exhaustion, secret logging, CSRF);
small local scripts to confirm suspected behaviour; and a dependency check (`pnpm audit --prod`: no known vulnerabilities).

**Findings**: one Medium (NI-2026-01, message/attachment handling) and one Low (NI-2026-02,
webhook mode) were reported privately to the maintainer and will be disclosed via GitHub Security Advisories after a fix
is released. Other findings are Low/Info hardening items: the plaintext Iris link also carries the KakaoTalk access token
used by KakaoLink (documented limitation N1); KakaoLink follows absolute redirects without a host check (Kakao responses
are TLS-verified); the media-reply API reads local paths/arbitrary URLs given by user code (documented, user responsibility);
a non-atomic send lock; internal error messages in webhook 500 responses; inconsistent address validation in multi-connection
mode; log forging via chat content.

**Residual risks**: the unauthenticated plaintext Iris link and webhook (N1), trust in Iris (N2), role decorators are not a
security boundary (N3), user handler code (N4), and the privately reported items until their fix ships.

**Next review**: when new network destinations or input paths are added, when the KakaoLink/Iris transport changes, on new
or major-version runtime dependencies, after a confirmed vulnerability report, and at the latest in 2027-12.
