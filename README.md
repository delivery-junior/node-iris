<div align="center">

<img src="https://raw.githubusercontent.com/delivery-junior/node-iris/main/.github/assets/og-node-iris.png" alt="node-iris — 카카오톡 봇을 TypeScript 로" width="100%">

# node-iris

**카카오톡 봇을 TypeScript 로** — Iris 브리지 위에서 컨트롤러·데코레이터·스케줄러로

<p align="center">
  <a href="https://www.npmjs.com/package/@delivery-junior/node-iris"><img src="https://img.shields.io/npm/v/@delivery-junior/node-iris.svg" alt="npm"></a>
  <a href="./package.json"><img src="https://img.shields.io/node/v/@delivery-junior/node-iris" alt="node"></a>
  <a href="https://www.npmjs.com/package/@delivery-junior/node-iris"><img src="https://img.shields.io/npm/types/@delivery-junior/node-iris" alt="types"></a>
  <a href="https://www.npmjs.com/package/@delivery-junior/node-iris#provenance"><img src="https://img.shields.io/badge/npm-provenance-blue?logo=npm" alt="npm provenance"></a>
  <a href="https://github.com/delivery-junior/node-iris/actions/workflows/ci.yml"><img src="https://github.com/delivery-junior/node-iris/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/delivery-junior/node-iris/actions/workflows/codeql.yml"><img src="https://github.com/delivery-junior/node-iris/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="https://codecov.io/gh/delivery-junior/node-iris"><img src="https://codecov.io/gh/delivery-junior/node-iris/graph/badge.svg" alt="codecov"></a>
  <a href="https://app.codacy.com/gh/delivery-junior/node-iris/dashboard"><img src="https://app.codacy.com/project/badge/Grade/a5ecd54d901f47219fba5466bb73d4be" alt="Codacy Badge"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/delivery-junior/node-iris"><img src="https://api.scorecard.dev/projects/github.com/delivery-junior/node-iris/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/projects/17550"><img src="https://www.bestpractices.dev/projects/17550/badge" alt="OpenSSF Best Practices"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/delivery-junior/node-iris" alt="license"></a>
</p>

[시작하기](./docs/getting-started.md) · [문서](#문서) · [예제](./docs/examples.md) · [프로젝트 생성기](https://github.com/delivery-junior/create-node-iris-app) · [npm](https://www.npmjs.com/package/@delivery-junior/node-iris) · [변경 내역](./CHANGELOG.md)

</div>

> **English** — `node-iris` is a Node.js / TypeScript framework for building KakaoTalk bots on top of
> [Iris](https://github.com/dolidolih/Iris), an Android-side bridge that exposes KakaoTalk events over
> WebSocket/HTTP. It is a TypeScript port of the Python [irispy-client](https://github.com/dolidolih/irispy-client)
> with controllers, decorators (`@BotCommand`, `@HasRole`, `@Throttle`, …), scheduling, multi-device
> connections and KakaoLink support. Install with `npm i @delivery-junior/node-iris`. The rest of the
> documentation is in Korean, but issues, pull requests and security reports in English are welcome
> (see [CONTRIBUTING.md](./CONTRIBUTING.md) and [SECURITY.md](./SECURITY.md)).

**node-iris** 는 카카오톡 봇 브리지 [Iris](https://github.com/dolidolih/Iris) 에 붙어서 봇을 만드는
Node.js(TypeScript) 라이브러리입니다. Python [irispy-client](https://github.com/dolidolih/irispy-client) 를
TypeScript 로 옮기고, 컨트롤러·데코레이터·스케줄러·다중 연결 같은 기능을 더했습니다.

```
카카오톡(안드로이드 기기) ── Iris ──(WebSocket /ws, HTTP /reply …)── node-iris 봇 (Node.js)
```

- 메시지·입장·퇴장·피드(삭제, 가리기, 방장 위임 …) 이벤트 수신
- 텍스트·이미지·동영상·파일 답장, 스레드 답장, 카카오링크
- `@BotCommand`, `@HasParam`, `@HasRole`, `@Throttle`, `@AllowedRoom` 등 데코레이터로 명령어 작성
- 자동 도움말(`@HelpCommand`), 접두사(`@Prefix`)
- 시작 작업·주기 작업·cron·예약 메시지
- 여러 Iris(여러 기기) 동시 연결, 메시지 큐, 자동 재연결
- 큰 정수 ID(64비트)를 잃지 않는 JSON 처리, Iris HTTP API 전체 래퍼(`IrisAPI`)

<p align="center"><img src="https://raw.githubusercontent.com/delivery-junior/node-iris/main/.github/assets/features-node-iris.png" alt="데코레이터 명령어 · 배치·스케줄 · 다중 연결 · 답장·카카오링크" width="100%"></p>

## 목차

- [요구 사항](#요구-사항)
- [설치](#설치)
- [빠른 시작](#빠른-시작)
- [핵심 개념](#핵심-개념)
- [설정](#설정)
- [Iris-EX 와 함께 쓰기](#iris-ex-와-함께-쓰기)
- [답장 보내기](#답장-보내기)
- [이미지·파일](#이미지파일)
- [배치·스케줄](#배치스케줄)
- [오류 처리](#오류-처리)
- [이전 패키지에서 옮기기](#이전-패키지에서-옮기기)
- [배포(관리자용)](#배포관리자용)
- [문서](#문서)
- [함께 쓰는 프로젝트](#함께-쓰는-프로젝트)
- [라이선스](#라이선스)

## 요구 사항

- **Node.js 22.12 이상** (22·24·26 에서 테스트)
- 실행 중인 **Iris** — 봇 계정으로 로그인한 카카오톡이 깔린 안드로이드 기기(또는 에뮬레이터)에서
  Iris 를 실행하고, 봇을 돌릴 컴퓨터에서 Iris 의 HTTP 포트(기본 3000)에 접근할 수 있어야 합니다.
  설치 방법은 [Iris 저장소](https://github.com/dolidolih/Iris)를 보세요.
- TypeScript 로 데코레이터를 쓰려면 `tsconfig.json` 에 `"experimentalDecorators": true`

## 설치

새 프로젝트라면 **보일러플레이트 생성기로 시작하는 것을 권장**합니다.
TypeScript 설정·폴더 구조·예제 컨트롤러가 들어 있는 프로젝트를 만들어 줍니다.

```bash
npm create @delivery-junior/node-iris-app
```

(생성기 패키지: [`@delivery-junior/create-node-iris-app`](https://www.npmjs.com/package/@delivery-junior/create-node-iris-app))

이미 있는 프로젝트에 추가하려면:

```bash
npm i @delivery-junior/node-iris
# pnpm add @delivery-junior/node-iris
# yarn add @delivery-junior/node-iris
```

TypeScript 를 직접 설정한다면 `tsconfig.json` 에 최소한 아래 옵션이 필요합니다.

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "commonjs",
    "experimentalDecorators": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "strict": true
  }
}
```

## 빠른 시작

`.env`

```bash
IRIS_URL=127.0.0.1:3000
```

`src/index.ts`

```ts
import {
  BaseController,
  Bot,
  BotCommand,
  ChatContext,
  HasParam,
  HelpCommand,
  MessageController,
  Prefix,
} from '@delivery-junior/node-iris';

@MessageController
@Prefix('!')
class HelloController extends BaseController {
  @BotCommand('안녕', '인사하기')
  async hello(context: ChatContext) {
    const name = await context.sender.getName();
    await context.reply(`${name}님, 안녕하세요!`);
  }

  @BotCommand('에코', '받은 말을 그대로 돌려줌')
  @HasParam
  async echo(context: ChatContext) {
    await context.reply(context.message.param!);
  }

  @HelpCommand('도움말')
  async help() {}
}

const bot = new Bot('MyBot', process.env.IRIS_URL ?? '127.0.0.1:3000');
bot.run();
```

카카오톡 방에서 `!안녕`, `!에코 반가워`, `!도움말` 을 보내 보세요.

> 패키지를 불러오면 현재 폴더의 `.env` 를 자동으로 읽습니다(dotenv). 로그는 콘솔과 `./logs/` 에 남습니다.

데코레이터 없이 이벤트 핸들러만으로도 만들 수 있습니다.

```ts
import { Bot } from '@delivery-junior/node-iris';

const bot = new Bot('MyBot', process.env.IRIS_URL ?? '127.0.0.1:3000');

bot.on('message', async (context) => {
  if (context.isMine()) return; // 봇 자신의 메시지는 무시
  if (context.message.msg === '!핑') {
    await context.reply('퐁!');
  }
});

bot.run();
```

## 핵심 개념

| 개념 | 설명 |
| --- | --- |
| `Bot` | Iris 에 연결하고 이벤트를 나눠 주는 본체. `new Bot(이름, 'IP:PORT', 옵션)` → `run()` |
| `ChatContext` | 이벤트 하나. `room`(방), `sender`(보낸 사람), `message`(메시지), `reply()` 등 |
| 이벤트 | `chat`(모든 이벤트), `message`(대화), `new_member`, `del_member`, `feed`, `unknown`, `error` |
| 컨트롤러 | 이벤트별 클래스. `@MessageController`, `@FeedController`, `@NewMemberController` … |
| 명령어 | `@BotCommand('이름')` + `@Prefix('!')` → `!이름 인자` 형식 메시지에 실행 |
| 조건 데코레이터 | `@HasParam`, `@IsReply`, `@HasRole`, `@IsAdmin`, `@Throttle`, `@AllowedRoom` |
| 메시지 종류 | `@OnMessage`(전부), `@OnNormalMessage`, `@OnImageMessage`, `@OnDeleteMessageFeed` … |
| 배치 | `@BootstrapController`/`@Bootstrap`, `@BatchController`/`@Schedule`/`@ScheduleMessage` |
| `IrisAPI` | Iris HTTP API 래퍼. `bot.api` 또는 `context.api` |

**컨트롤러 등록.** 컨트롤러 데코레이터를 붙인 클래스는 기본적으로 `new Bot()` 할 때 자동으로 등록됩니다
(그래서 컨트롤러 파일을 `new Bot()` 보다 **먼저 import** 해야 합니다). 직접 고르려면 자동 등록을 끄고
`registerControllers` 를 쓰세요. 둘을 같이 쓰면 같은 컨트롤러가 두 번 실행됩니다.

```ts
import { Bot } from '@delivery-junior/node-iris';
import { HelloController } from './controllers/HelloController';

const bot = new Bot('MyBot', '127.0.0.1:3000', { autoRegisterControllers: false });
bot.registerControllers([HelloController]);
```

**데코레이터 순서.** TypeScript 데코레이터는 아래에서 위로 적용됩니다. 실행 조건을 거는 데코레이터
(`@HasParam`, `@HasRole`, `@Throttle` …)는 **아래**에, 등록용 데코레이터(`@BotCommand`, `@OnMessage`,
`@AllowedRoom`)는 **위**에 두세요.

**봇 자신의 메시지.** 컨트롤러의 명령어·메시지 핸들러는 봇이 보낸 메시지에 실행되지 않습니다
(자기 답장에 다시 반응하는 것을 막음). `@AllowOwnMessage` 로 예외를 둘 수 있고,
`bot.on()` 으로 직접 등록한 핸들러는 걸러 주지 않으므로 `context.isMine()` 으로 확인하세요.

자세한 내용: [컨트롤러와 데코레이터](./docs/controllers-and-decorators.md)

## 설정

`new Bot(name, irisUrl, options)`

- `irisUrl`: `IP:PORT` 또는 `HOST:PORT`. 예: `127.0.0.1:3000`. 앞에 `http://` 를 붙여도 같고, `https://` 를 붙이면 HTTPS/WSS 로 접속합니다
  ([Iris-EX](#iris-ex-와-함께-쓰기)). 경로나 계정 정보가 든 주소는 받지 않습니다.

| 옵션 | 기본값 | 설명 |
| --- | --- | --- |
| `logLevel` | `'info'` | `'error' \| 'warn' \| 'info' \| 'debug'` |
| `saveChatLogs` | `false` | 대화 로그를 `./logs/chat.log` 에 저장 |
| `autoRegisterControllers` | `true` | 데코레이터가 붙은 컨트롤러 자동 등록 |
| `ignoreOwnMessages` | `true` | 컨트롤러가 봇 자신의 메시지를 무시 |
| `useMessageQueue` | `true` | 받은 메시지를 큐에 넣어 동시 처리 수 제한 |
| `messageQueueOptions` | | `maxConcurrent`(10), `maxQueueSize`(1000), `maxRetries`(3), `retryDelay`, `processingTimeout`(30000), `priorityEnabled` |
| `parallelEventHandling` | `true` | 같은 이벤트의 핸들러를 병렬 실행 |
| `eventTimeout` | `30000` | 핸들러 제한 시간(ms). 넘기면 `error` 이벤트 |
| `maxWorkers` | | 내부 이벤트 처리기 옵션 |
| `connectionOptions` | | 재연결·연결 확인 설정 ([다중 연결](./docs/multi-connection.md)) |
| `multiConnection`, `connections` | `false` | 여러 Iris 에 동시 연결 |
| `httpMode`, `webhookPort`, `webhookPath` | `false`, `3001`, `/webhook/message` | WebSocket 대신 HTTP 웹훅으로 이벤트 받기 |
| `bannedUsers` | `BANNED_USERS` 환경 변수, 없으면 빈 목록 | `@IsNotBanned` 가 막을 사용자 ID. 빈 목록 = 아무도 막지 않음 |
| `token`, `tlsFingerprint` | | Iris-EX 접속 토큰, 인증서 지문 ([Iris-EX 와 함께 쓰기](#iris-ex-와-함께-쓰기)) |

환경 변수는 라이브러리가 강제하지 않습니다. 예제와 생성기는 `IRIS_URL` 을 씁니다
([.env.example](./.env.example)).

## Iris-EX 와 함께 쓰기

[Iris-EX](https://github.com/delivery-junior/iris-ex) 는 모든 요청에 토큰을 요구하고 HTTPS/WSS 로 열 수 있는 Iris fork 입니다.
upstream Iris 를 쓴다면 아래 옵션 없이 지금까지와 똑같이 동작합니다.

```ts
import { Bot } from '@delivery-junior/node-iris';

const bot = new Bot('MyBot', process.env.IRIS_URL ?? 'https://127.0.0.1:3000', {
  token: process.env.IRIS_TOKEN, // 기기의 /data/local/tmp/Iris.work/token
  tlsFingerprint: process.env.IRIS_TLS_FINGERPRINT, // 자체 서명 인증서일 때: /ex/info 의 tls.fingerprint_sha256
});

async function main() {
  const info = await bot.getServerInfo(); // GET /ex/info. upstream Iris 면 null
  console.log(info?.version, info?.realtime?.mode);
  await bot.run();
}

main();
```

- **토큰**(`token`): 모든 HTTP 요청과 WebSocket 연결에 `Authorization: Bearer` 헤더로 보냅니다. 주소(쿼리)에 넣지 않고 로그에 남기지 않으며, 리디렉션을 따라가지 않습니다.
  토큰이 없거나 틀리면(401) `Iris token missing` / `Iris token rejected` 오류가 납니다. WebSocket 은 간격을 늘려 가며 계속 재시도하되 오류는 한 번만 알립니다.
- **HTTPS**(`https://IP:PORT`): 데몬을 `IRIS_TLS=on` 으로 실행했을 때. 지문을 주지 않으면 일반 CA 검증을 하므로 자체 서명 인증서는 거절됩니다.
- **인증서 지문**(`tlsFingerprint`): SHA-256 지문(`AB:CD:…`, 콜론 없이도 가능, 대소문자 무관)이 같은 인증서만 받아들입니다.
  지문이 다르면 요청을 보내기 전에 연결을 끊습니다. 검증을 끄는 옵션은 없습니다. `https://` 주소에서만 쓸 수 있습니다.
- 다중 연결의 `connections` 는 `{ id, url, token, tlsFingerprint }` 로 연결마다 따로 적습니다(봇의 `token` 을 물려받지 않음).
- `IrisAPI`·`KakaoLink` 는 `Bot` 의 옵션을 물려받지 않습니다. 직접 만들 때 `new IrisAPI('https://IP:PORT', { token, tlsFingerprint })`,
  `new KakaoLink(irisUrl, appKey, origin, { token, tlsFingerprint })` 처럼 넘기세요(카카오링크의 `/aot` 요청에 필요).

## 답장 보내기

```ts
import { ChatContext } from '@delivery-junior/node-iris';

async function examples(context: ChatContext) {
  await context.reply('같은 방에 답장');
  await context.reply('다른 방으로', '<room-id>');
  await context.reply('스레드에 답장', undefined, context.getThreadId());

  // 핸들러 밖에서는 bot.api 로 보냅니다
  await context.api.reply('<room-id>', '알림');
}
```

### 실제로 나갔는지 확인하기 (Iris-EX)

Iris 의 `/reply` 응답("Enqueued")은 큐에 넣었다는 뜻일 뿐, 방에 나갔다는 뜻이 아닙니다. 보내는 길이 막혀도
Iris 는 계속 "Enqueued" 로 답합니다. 보내기 확인을 지원하는 Iris-EX 라면 `{ confirm: true }` 로 실제로 나갔는지 기다릴 수 있습니다.

```ts
import { ChatContext, IrisReplyError } from '@delivery-junior/node-iris';

async function confirmed(context: ChatContext) {
  try {
    const res = await context.reply('확인할 답장', undefined, null, { confirm: true });
    if (res.confirmed === 'delivered') console.log('보낸 메시지 ID', res.logId);
  } catch (error) {
    if (error instanceof IrisReplyError) {
      // failed: 보내지 못함. timeout: 시간 안에 확인 못 함 (나중에 나갈 수도 있음)
      console.error(error.state, error.reason, error.requestId);
    }
  }
}
```

- 옵션: `confirm`(기본 `false` — 주지 않으면 이전과 똑같이 동작), `timeoutMs`(기본 15000), `pollIntervalMs`(기본 500, 최소 100),
  `throwOnTimeout`(기본 `true`). 이미지·파일 답장(`replyMedia`·`replyImageUrl(s)`·`replyFile`)도 마지막 인자로 같은 옵션을 받습니다.
- 결과의 `confirmed`: `delivered`(확인됨, `logId` 는 보낸 메시지 ID) · `timeout`(`throwOnTimeout: false` 일 때만) ·
  `unsupported`(upstream Iris·구버전 Iris-EX 라 확인할 수 없음, 던지지 않음) · `unknown`(서버가 그 요청을 모름: 데몬이 다시 떴거나 기록이 지워짐, 던지지 않음).
- Iris-EX 가 `failed` 를 알리면 `IrisReplyError`(`state: 'failed'`)를 던집니다. 시간 안에 확인되지 않으면 기본으로 `state: 'timeout'` 을 던지는데,
  **timeout 은 최종 결과가 아닙니다** — 큐가 밀렸다가 나중에 나가면 Iris-EX 가 `delivered`(`late: true`)로 바꿉니다.
  그대로 다시 보내면 두 번 갈 수 있으니, 필요하면 `api.getReplyStatus(error.requestId)` 로 다시 확인하세요.
- 확인하는 동안 0.5초 간격으로 `GET /ex/reply/{id}` 를 부르므로 답장 하나에 수 초가 걸릴 수 있습니다. 꼭 확인이 필요한 답장에만 쓰세요.
- 보내는 길 전체의 상태는 `bot.getSendHealth()` 로 봅니다(`/ex/info` 의 `send`). 확인된 전송 없이 실패·시간 초과가 이어지면 `status: 'degraded'`,
  upstream Iris 면 `{ supported: false, status: 'unknown' }` 입니다.

```ts
import { Bot } from '@delivery-junior/node-iris';

const bot = new Bot('MyBot', '127.0.0.1:3000');

setInterval(async () => {
  const health = await bot.getSendHealth();
  if (health.status === 'degraded') {
    console.error('메시지가 나가지 않고 있음', health.text?.last_error);
  }
}, 60_000);
```

## 이미지·파일

```ts
import { readFileSync } from 'node:fs';
import { ChatContext } from '@delivery-junior/node-iris';

async function media(context: ChatContext) {
  // 이미지: Buffer, http(s) 주소, data URI, 파일 경로를 하나 또는 여러 개
  await context.replyMedia(readFileSync('./cat.png'));
  await context.replyMedia(['./a.jpg', 'https://example.com/b.jpg']);
  await context.replyImageUrl('https://example.com/c.jpg');

  // 동영상·음성·파일 (한 번에 하나)
  await context.replyFile({ name: 'report.pdf', data: './report.pdf' }, 'file');

  // 받은 사진 내려받기
  const images = await context.message.image?.getImg(); // Buffer[] | null
}
```

자세한 내용: [메시지·미디어 보내기](./docs/messages-and-media.md)

## 배치·스케줄

```ts
import {
  BatchController,
  Bootstrap,
  BootstrapController,
  ChatContext,
  Schedule,
  scheduleMessage,
} from '@delivery-junior/node-iris';

@BootstrapController
class Startup {
  @Bootstrap(0) // 숫자가 작을수록 먼저
  async init() {
    console.log('봇 시작 전에 한 번 실행');
  }
}

@BatchController
class Jobs {
  @Schedule(60_000) // 60초마다
  async everyMinute(contexts: ChatContext[]) {}

  @Schedule('0 9 * * *') // cron: 매일 09:00 (모은 메시지가 없으면 빈 배열)
  async morning(contexts: ChatContext[]) {}
}

// 10분 뒤 예약 메시지
scheduleMessage('reminder-1', '<room-id>', '회의 10분 전입니다', Date.now() + 10 * 60_000);
```

자세한 내용: [배치·스케줄](./docs/batch-and-schedule.md)

## 오류 처리

- 컨트롤러 메서드와 `bot.on()` 핸들러에서 난 예외(시간 초과 포함)는 로그로 남고, `error` 이벤트
  (`bot.on('error')`, `@ErrorController`)로 `ErrorContext` 가 전달됩니다. 다른 핸들러는 계속 실행됩니다.
- `error` 처리기 안에서 다시 난 예외는 로그로만 남기고 `error` 로 다시 보내지 않습니다(무한 반복 없음).
- Iris 가 오류를 돌려주면 `IrisApiError`(`status`, `endpoint`, `body`)를 던집니다. Iris-EX 의 토큰 오류는 `status` 가 401 입니다.
- `{ confirm: true }` 로 보낸 답장이 나가지 않았으면 `IrisReplyError`(`state`, `reason`, `requestId`)를 던집니다([실제로 나갔는지 확인하기](#실제로-나갔는지-확인하기-iris-ex)).

```ts
import { Bot, ErrorContext, IrisApiError } from '@delivery-junior/node-iris';

const bot = new Bot('MyBot', '127.0.0.1:3000');

bot.on('error', (error: ErrorContext) => {
  console.error(`[${error.event}]`, error.exception);
});

bot.on('message', async (context) => {
  try {
    await context.reply('안녕');
  } catch (error) {
    if (error instanceof IrisApiError) {
      console.error(error.status, error.endpoint, error.message);
    }
  }
});
```

## 이전 패키지에서 옮기기

예전 이름의 패키지를 쓰고 있었다면 API 는 같으므로 `@delivery-junior/node-iris` 를 설치하고 import 경로만 바꾸면 됩니다.

1.8.0 에서 바뀐 동작(컨트롤러 예외의 `error` 이벤트 전달, cron 스케줄 실행 조건, 차단 목록 등)은
[CHANGELOG](./CHANGELOG.md) 의 "동작 변경" 을 확인하세요.

## 배포(관리자용)

`v*` 태그로 GitHub 릴리스를 발행하면 [`publish.yml`](./.github/workflows/publish.yml) 이
npm **Trusted Publishing**(OIDC)으로 배포합니다. npm 토큰(`NPM_TOKEN`)은 쓰지 않으며, provenance 는 자동으로 붙습니다.
태그와 `package.json` 의 `version` 이 다르면 실패하고, 이미 배포된 버전이면 건너뜁니다.

처음 한 번만 설정:

1. 첫 배포는 직접 합니다(패키지가 npm 에 있어야 Trusted Publisher 를 등록할 수 있음): `npm publish --access public`
2. npmjs.com → 패키지 → **Settings** → **Trusted Publisher** → **GitHub Actions** 선택
3. Organization `delivery-junior`, Repository `node-iris`, Workflow filename `publish.yml` 입력 후 저장

이후에는 `package.json` 버전을 올리고 `vX.Y.Z` 릴리스를 발행하면 됩니다.

## 문서

- [시작하기](./docs/getting-started.md) — Iris 준비부터 첫 봇 실행까지
- [컨트롤러와 데코레이터](./docs/controllers-and-decorators.md)
- [메시지·미디어 보내기](./docs/messages-and-media.md) — 답장, 이미지, 파일, 스레드, 카카오링크
- [배치·스케줄](./docs/batch-and-schedule.md)
- [다중 연결·메시지 큐·웹훅](./docs/multi-connection.md)
- [API 레퍼런스](./docs/api-reference.md) — 공개 export 전체
- [예제 둘러보기](./docs/examples.md)
- [FAQ·문제 해결](./docs/faq.md)
- [구조(Architecture)](./docs/ARCHITECTURE.md) · [보안 요구 사항·보증](./docs/SECURITY-ASSURANCE.md)
- [변경 내역](./CHANGELOG.md) · [기여하기](./CONTRIBUTING.md) · [보안](./SECURITY.md) · [행동 강령](./CODE_OF_CONDUCT.md) · [운영 방식](./GOVERNANCE.md) · [로드맵](./ROADMAP.md)

## 함께 쓰는 프로젝트

```
카카오톡 앱 ← Iris-EX 데몬 ← node-iris 봇
```

- [create-node-iris-app](https://github.com/delivery-junior/create-node-iris-app) — 명령 한 줄로 node-iris 봇 프로젝트를 만드는 생성기
- [Iris-EX](https://github.com/delivery-junior/Iris-EX) — Iris 데몬 fork: 실시간 감지·토큰 인증·TLS·새 대시보드 (pre-release, 기기 검증 전)
- [Iris-Box](https://github.com/delivery-junior/Iris-Box) — 카카오톡 봇 환경을 명령 하나로 묶는 도구 (설계 단계)

## 참고

- [Iris](https://github.com/dolidolih/Iris), [irispy-client](https://github.com/dolidolih/irispy-client) by [@dolidolih](https://github.com/dolidolih)
- [IrisPy2](https://github.com/ye-seola/IrisPy2), [kakaolink-py](https://github.com/ye-seola/kakaolink-py) by [@ye-seola](https://github.com/ye-seola)

## 면책 조항

이 프로젝트는 카카오와 관련이 없는 비공식 프로젝트입니다. 사용에 따른 책임은 사용자에게 있으며,
관련 법률과 카카오 서비스 약관을 지켜 주세요.

This is an unofficial project not affiliated with Kakao Corp. Use it at your own risk and comply with
all applicable laws and terms of service.

## 라이선스

[MIT](./LICENSE)
