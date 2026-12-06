# 시작하기

Iris 를 준비하고 첫 봇을 실행하기까지의 과정입니다.

## 1. 구조 이해하기

```
┌──────────────── 안드로이드 기기 ────────────────┐        ┌──────── 봇 서버 ────────┐
│ 카카오톡 (봇 계정으로 로그인)                    │        │                          │
│   └─ Iris : 카카오톡 DB 를 읽어 이벤트를 내보내고 │◀──────▶│ node-iris (이 라이브러리)│
│            HTTP 로 받은 답장을 보냄               │  3000  │   └─ 여러분의 봇 코드    │
└──────────────────────────────────────────────────┘        └──────────────────────────┘
```

- **Iris** 는 기기 안에서 돌면서 새 메시지를 WebSocket(`/ws`)으로 알려 주고, `POST /reply` 같은 HTTP
  요청을 받아 카카오톡으로 메시지를 보냅니다.
- **node-iris** 는 Iris 에 접속해 이벤트를 `ChatContext` 로 바꾸고, 여러분이 등록한 핸들러·컨트롤러를
  실행합니다. 답장은 다시 Iris HTTP API 로 보냅니다.

## 2. Iris 준비

1. [Iris 저장소](https://github.com/dolidolih/Iris)의 안내에 따라 봇 계정으로 로그인한 카카오톡이 있는
   안드로이드 기기(또는 에뮬레이터)에서 Iris 를 실행합니다.
2. 봇을 돌릴 컴퓨터에서 Iris 의 HTTP 포트(기본 `3000`)에 접근할 수 있어야 합니다.
   - 같은 기기·에뮬레이터라면 `adb forward tcp:3000 tcp:3000` 후 `127.0.0.1:3000`
   - 같은 네트워크라면 `기기IP:3000`
3. 연결을 확인합니다.

```bash
curl http://127.0.0.1:3000/config
# {"bot_name":"...","bot_http_port":3000,"bot_id":...}
```

> Iris 포트는 인증 없이 카카오톡 계정을 조작할 수 있습니다. 인터넷에 그대로 열지 마세요.
> 원격에서 접속해야 한다면 VPN·SSH 터널 등을 쓰세요.

## 3. 프로젝트 만들기

### 생성기 사용 (권장)

```bash
npm create @delivery-junior/node-iris-app
```

(생성기 패키지: `@delivery-junior/create-node-iris-app`)

질문에 답하면 TypeScript 설정, `.env`, 예제 컨트롤러가 들어 있는 프로젝트가 만들어집니다.

### 직접 만들기

```bash
mkdir my-bot && cd my-bot
npm init -y
npm i @delivery-junior/node-iris
npm i -D typescript ts-node @types/node
npx tsc --init
```

`tsconfig.json` 에서 아래 옵션을 확인합니다.

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "commonjs",
    "rootDir": "src",
    "outDir": "dist",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "experimentalDecorators": true
  }
}
```

> `experimentalDecorators` 가 없으면 `@BotCommand` 같은 데코레이터가 컴파일되지 않습니다.
> TypeScript 5 의 새 표준 데코레이터와는 호환되지 않습니다.

`.env`

```bash
IRIS_URL=127.0.0.1:3000
```

패키지를 불러오면 현재 작업 폴더의 `.env` 를 자동으로 읽습니다.

## 4. 첫 봇

`src/controllers/HelloController.ts`

```ts
import {
  BaseController,
  BotCommand,
  ChatContext,
  HasParam,
  HelpCommand,
  MessageController,
  Prefix,
} from '@delivery-junior/node-iris';

@MessageController
@Prefix('!')
export class HelloController extends BaseController {
  @BotCommand('안녕', '인사하기')
  async hello(context: ChatContext) {
    const name = await context.sender.getName();
    await context.reply(`${name ?? '익명'}님, 안녕하세요!`);
  }

  @BotCommand('에코', '받은 말 그대로 돌려주기')
  @HasParam
  async echo(context: ChatContext) {
    await context.reply(context.message.param!);
  }

  @HelpCommand('도움말')
  async help() {}
}
```

`src/index.ts`

```ts
import { Bot } from '@delivery-junior/node-iris';
import { HelloController } from './controllers/HelloController';

const bot = new Bot('HelloBot', process.env.IRIS_URL ?? '127.0.0.1:3000', {
  autoRegisterControllers: false,
});
bot.registerControllers([HelloController]);

bot.run().catch((error) => {
  console.error(error);
  process.exit(1);
});

process.once('SIGINT', () => {
  bot.stop();
  process.exit(0);
});
```

실행:

```bash
npx ts-node src/index.ts
# 또는
npx tsc && node dist/index.js
```

`Starting in WebSocket mode` 로그가 보이면 연결된 것입니다. 봇 계정이 들어 있는 방에서 `!안녕`,
`!에코 테스트`, `!도움말` 을 보내 보세요.

## 5. 다음 단계

- [컨트롤러와 데코레이터](./controllers-and-decorators.md) — 명령어, 권한, 사용 제한, 메시지 종류별 처리
- [메시지·미디어 보내기](./messages-and-media.md)
- [배치·스케줄](./batch-and-schedule.md)
- [API 레퍼런스](./api-reference.md)
- 문제가 생기면 [FAQ](./faq.md)
