# FAQ·문제 해결

## 연결

**`Iris endpoint Address must be in IP:PORT format` 오류가 나요.**
`new Bot()` 의 두 번째 인자는 `127.0.0.1:3000` 처럼 `IP:PORT`(또는 `HOST:PORT`) 형식이어야 합니다.
`http://`·`https://` 는 붙여도 되지만, 포트가 없거나 경로(`/ws`)가 붙으면 안 됩니다.

**`Iris token missing (HTTP 401)` / `Iris token rejected (HTTP 401)` 오류가 나요.**
데몬이 [Iris-EX](../README.md#iris-ex-와-함께-쓰기) 라서 토큰이 필요합니다. `new Bot(name, url, { token })` 에 기기의 토큰
(`/data/local/tmp/Iris.work/token`)을 넣으세요. `rejected` 는 보낸 토큰이 데몬의 것과 다르다는 뜻입니다.

**`Iris TLS certificate fingerprint mismatch` 오류가 나요.**
`tlsFingerprint` 가 서버 인증서와 다릅니다. 데몬이 인증서를 새로 만들었다면 `/ex/info` 의 `tls.fingerprint_sha256` 을 다시 확인하세요.
확인 없이 오류 메시지의 값을 그대로 옮겨 적으면 지문을 고정하는 의미가 없습니다.

**연결이 안 되고 재연결 로그만 계속 나와요.**
- `curl http://<IRIS_URL>/config` 가 응답하는지 확인하세요. 응답이 없으면 Iris 가 꺼져 있거나 포트가 막힌 것입니다.
- 에뮬레이터·USB 기기라면 `adb forward tcp:3000 tcp:3000` 을 다시 실행해 보세요(기기를 다시 꽂으면 풀립니다).
- 봇은 연결될 때까지 계속 재시도합니다. 횟수를 제한하려면 `connectionOptions.maxReconnectAttempts`.

**Iris 포트를 외부에 열어도 되나요?**
안 됩니다. upstream Iris 의 HTTP API 는 인증 없이 메시지 전송·DB 조회·로그 삭제까지 할 수 있습니다
(Iris-EX 는 토큰과 HTTPS 를 지원하지만 그래도 필요한 곳에만 여세요).
같은 기기·사설망·VPN·SSH 터널 안에서만 접근하게 하세요. 웹훅 모드의 웹훅 서버도 마찬가지입니다.

## 명령어·핸들러

**명령어에 반응하지 않아요.**
1. 컨트롤러 클래스에 `@MessageController` 가 붙어 있나요?
2. 컨트롤러가 등록되었나요? 자동 등록이라면 컨트롤러 파일을 `new Bot()` **이전에** import 해야 합니다.
   확실하게 하려면 `autoRegisterControllers: false` + `bot.registerControllers([...])`.
3. 접두사를 확인하세요. `@Prefix('!')` 가 있으면 `!명령어` 로 보내야 하고, 명령어 바로 뒤에는 공백이 와야 합니다
   (`!날씨서울` ✗, `!날씨 서울` ○).
4. 봇 계정으로 직접 보낸 메시지는 무시됩니다(`ignoreOwnMessages`). 다른 계정으로 시험하세요.
5. `logLevel: 'debug'` 로 실행하면 이벤트 종류, 방 제한 판정 등이 로그에 나옵니다.

**답장이 두 번씩 나가요.**
같은 컨트롤러가 두 번 등록된 경우입니다. 자동 등록(기본)과 `addController`/`registerControllers` 를 같이
쓰지 마세요. 서로 다른 컨트롤러가 같은 명령어 이름을 쓰는 것도 피하세요.

**`@OnMessage` 핸들러가 실행되지 않아요 / `@AllowedRoom` 이 적용되지 않아요.**
데코레이터 순서 문제입니다. `@OnMessage`, `@On…Message`, 메서드용 `@AllowedRoom` 은 `@Throttle`,
`@HasParam` 같은 조건 데코레이터보다 **위**에 두세요. [데코레이터 순서](./controllers-and-decorators.md#데코레이터-순서)

**`addController(new X())` 에서 타입 오류가 나요.**
컨트롤러가 `BaseController` 를 상속해야 합니다.

**`bot.on('message')` 가 봇 자신의 답장에도 반응해요.**
`bot.on()` 핸들러는 걸러 주지 않습니다. `if (context.isMine()) return;` 을 넣으세요.

**`@IsNotBanned` 가 아무도 막지 않아요.**
차단 목록을 지정하지 않았기 때문입니다. 기본값은 빈 목록이고, 빈 목록은 "아무도 차단하지 않음" 입니다.
Bot 옵션 `bannedUsers`, 환경 변수 `BANNED_USERS`(쉼표 구분), 또는 아래 함수로 지정하세요.
목록은 프로세스 전체에서 하나입니다. (1.7 이하에서는 지정할 방법이 없어 항상 통과했습니다.)

```ts
import { addBannedUser, Bot, setBanChecker } from '@delivery-junior/node-iris';

const bot = new Bot('MyBot', '127.0.0.1:3000', { bannedUsers: ['1234567890'] });

addBannedUser('9876543210'); // 실행 중 추가
// DB 등으로 직접 판단하려면 (목록에 없어도 true 면 차단)
setBanChecker(async (userId) => userId.startsWith('999'));
```

**`@Schedule('0 9 * * *')` 이 실행되지 않아요.**
1.8.0 부터 cron 작업은 모은 메시지가 없어도 정해진 시각에 실행됩니다(빈 배열을 받음). 1.7 이하에서는
`addContextToSchedule()` 로 모은 메시지가 있을 때만 실행됐습니다. 그래도 실행되지 않으면 `bot.run()` 을
호출했는지(스케줄러는 `bot.run()` 에서 시작), cron 식과 서버 시간대를 확인하세요.
[배치·스케줄](./batch-and-schedule.md)

**`ErrorController` 에 컨트롤러 예외가 오나요?**
네, 1.8.0 부터 컨트롤러 메서드의 예외도 로그를 남긴 뒤 `error` 이벤트(`ErrorContext`)로 전달됩니다.
1.7 이하에서는 로그로만 남았습니다. `error` 처리기 안에서 난 예외는 다시 전달하지 않습니다.

## 데이터

**이름이 `null` 이에요.**
`getName()` 은 이벤트에 실려 온 이름 → Iris `/user/name` → 방 멤버 목록 → DB 순으로 찾습니다.
오래된 Iris 이거나 친구·오픈채팅 프로필 정보가 없으면 `null` 일 수 있습니다. Iris 를 최신으로 올려 보세요.

**ID 값이 이상하게 바뀌어요.**
카카오톡 ID 는 64비트라 `Number` 로 바꾸면 끝자리가 바뀝니다. `getIdAsString()` 을 쓰고, 비교도 문자열로 하세요.

**`api.query()` 결과의 닉네임·메시지가 암호문이에요.**
암호화된 열을 평문으로 받으려면 `enc`(또는 `v`, `user_id`) 열을 함께 SELECT 하세요.

## 개발 환경

**데코레이터 컴파일 오류 (`Unable to resolve signature of method decorator` 등).**
`tsconfig.json` 에 `"experimentalDecorators": true` 를 넣으세요. TypeScript 5 표준 데코레이터와는 호환되지 않습니다.

**타입 검사에서 `node_modules/@delivery-junior/node-iris/dist/...` 오류가 나요.**
`"esModuleInterop": true` 가 필요합니다(로거가 `winston` 을 기본 import 합니다). `"skipLibCheck": true` 도 권장합니다.

**ESM(`"type": "module"`) 프로젝트에서 쓸 수 있나요?**
이 패키지는 CommonJS 입니다. ESM 에서도 `import { Bot } from '@delivery-junior/node-iris'` 로 불러올 수 있지만,
데코레이터를 쓰려면 TypeScript 로 컴파일해야 합니다.

**`logs/` 폴더가 생겨요.**
라이브러리 로거가 현재 작업 폴더의 `logs/app.log`, `logs/error.log`(그리고 `saveChatLogs` 를 켜면 `logs/chat.log`)에
기록합니다. `.gitignore` 에 `logs/` 를 넣으세요. 로그에는 방 이름·닉네임·메시지가 들어갈 수 있습니다.

**`.env` 를 읽는다는 dotenv 메시지가 나와요.**
패키지를 불러올 때 현재 폴더의 `.env` 를 자동으로 읽습니다.

**Node.js 18 에서 오류가 나요.**
Node.js 22.12 이상이 필요합니다(의존성 `uuid` 가 ESM 전용이라 `require(esm)` 지원이 필요하고, CI 는 22·24·26 에서 돌립니다).
