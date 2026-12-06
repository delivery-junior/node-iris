# 변경 내역

이 프로젝트는 [유의적 버전](https://semver.org/lang/ko/)을 따릅니다.

## 1.7.0 — `@delivery-junior/node-iris` 첫 공개 배포

패키지 이름을 `@delivery-junior/node-iris` 로 정했습니다. API 는 같으며 import 경로만 바꾸면 됩니다.

### 패키지

- 패키지 이름을 `@delivery-junior/node-iris` 로, 저장소를 `github.com/delivery-junior/node-iris` 로 옮기고 오픈소스로 공개했습니다.
- `exports` 필드를 추가했습니다. 패키지 루트(`@delivery-junior/node-iris`)와 `package.json` 만 불러올 수 있으며, `dist/...` 내부 경로를 직접 불러오던 코드는 루트 import 로 바꿔야 합니다.
- `engines.node` 를 `>=20.19.0` 으로 명시했습니다 (의존성 `uuid` 가 ESM 전용).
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
