# 컨트롤러와 데코레이터

node-iris 의 봇 코드는 보통 **컨트롤러 클래스** 에 **데코레이터** 를 붙여 작성합니다.
이 문서는 이벤트가 어떻게 흘러가는지, 그리고 각 데코레이터를 언제·어떻게 쓰는지 설명합니다.

> 데코레이터를 쓰려면 `tsconfig.json` 에 `"experimentalDecorators": true` 가 필요합니다.

## 이벤트 흐름

Iris 에서 이벤트 하나가 오면 `ChatContext` 가 만들어지고, 먼저 `chat` 이벤트가, 이어서
메시지의 `v.origin` 값에 따라 아래 이벤트 중 하나가 발생합니다.

| 이벤트 | origin | 내용 | 컨트롤러 데코레이터 |
| --- | --- | --- | --- |
| `chat` | (모두) | 모든 이벤트 | `@ChatController` (= `@Controller`) |
| `message` | `MSG`, `WRITE` | 일반 대화(텍스트, 사진, 이모티콘, 파일 …) | `@MessageController` |
| `new_member` | `NEWMEM` | 입장 | `@NewMemberController` |
| `del_member` | `DELMEM` | 퇴장 | `@DeleteMemberController` |
| `feed` | `FEED`, `SYNCDLMSG`, `SYNCMODMSG`, `JOINLINK`, `SYNCJOIN`, `KICKED`, `SYNCMEMT`, `SYNCREWR` | 피드(삭제, 가리기, 내보내기, 권한 변경 …) | `@FeedController` |
| `unknown` | 그 밖 | 알 수 없는 이벤트 | `@UnknownController` |
| `error` | — | 컨트롤러 메서드·`bot.on()` 핸들러의 예외·시간 초과 | `@ErrorController` |

## 두 가지 작성 방법

### 1) `bot.on()` — 함수 핸들러

```ts
import { Bot, ChatContext } from '@delivery-junior/node-iris';

const bot = new Bot('MyBot', '127.0.0.1:3000');

bot.on('message', async (context: ChatContext) => {
  if (context.isMine()) return; // bot.on 은 봇 자신의 메시지도 받음
  if (context.message.command === '!핑') await context.reply('퐁!');
});

bot.on('new_member', async (context) => {
  await context.reply(`${await context.sender.getName()}님 환영합니다!`);
});
```

간단한 봇에 좋지만, 명령어가 늘어나면 컨트롤러 방식이 관리하기 쉽습니다.
함수 핸들러에도 조건을 걸고 싶다면 `decorators.hasParam(fn)` 처럼 함수형 래퍼를 쓸 수 있습니다
(아래 [함수형 래퍼](#함수형-래퍼) 참고).

### 2) 컨트롤러 — 권장

```ts
import {
  BaseController,
  BotCommand,
  ChatContext,
  MessageController,
  Prefix,
} from '@delivery-junior/node-iris';

@MessageController
@Prefix('!')
export class PingController extends BaseController {
  @BotCommand('핑', '응답 확인')
  async ping(context: ChatContext) {
    await context.reply('퐁!');
  }
}
```

- 컨트롤러는 **`BaseController` 를 상속**합니다 (`bot.addController()` 의 타입이 `BaseController`).
  `@BatchController`, `@BootstrapController` 는 상속하지 않아도 됩니다.
- 클래스에 **컨트롤러 데코레이터 하나**(`@MessageController` 등)를 붙여 어떤 이벤트를 받을지 정합니다.
- 생성자 인자가 없어야 합니다(라이브러리가 `new Controller()` 로 만듭니다).

## 컨트롤러 등록

| 방법 | 설명 |
| --- | --- |
| 자동 등록 (기본) | `new Bot()` 할 때 그때까지 **정의된(import 된)** 모든 컨트롤러를 만들어 등록합니다. 컨트롤러 파일을 `new Bot()` 보다 먼저 import 하세요. |
| `registerControllers([A, B])` | 클래스 목록으로 등록. `@BatchController`/`@BootstrapController` 도 알맞게 처리합니다. |
| `addController(new A())`, `addControllers(a, b)` | 직접 만든 인스턴스를 등록 (일반 컨트롤러만). |

자동 등록과 수동 등록을 같이 쓰면 **같은 컨트롤러가 두 번** 등록되어 답장도 두 번 나갑니다.
수동으로 등록할 때는 꼭 `autoRegisterControllers: false` 를 주세요.

```ts
import { Bot } from '@delivery-junior/node-iris';
import { PingController } from './controllers/PingController';

const bot = new Bot('MyBot', '127.0.0.1:3000', { autoRegisterControllers: false });
bot.registerControllers([PingController]);
bot.run();
```

## 명령어

### `@BotCommand(commands, description?)`

```typescript
@BotCommand('날씨', '날씨 알려주기')
@BotCommand(['날씨', 'weather'], { description: '날씨', category: '정보' })
```

- 메시지가 `접두사 + 명령어` 와 **정확히 같거나**, 그 뒤에 **공백과 인자**가 올 때 실행됩니다.
  `!날씨`, `!날씨 서울` 은 실행되고 `!날씨서울` 은 실행되지 않습니다.
- 실행되는 동안 `context.message.param` 에 인자(`서울`), `context.message.hasParam` 에 인자 유무,
  `context.message.command` 에 일치한 전체 명령어(`!날씨`)가 들어 있습니다.
- 설명은 `@HelpCommand` 가 만드는 도움말에 쓰입니다.
- 명령어 이름은 봇 전체에서 하나의 표에 저장됩니다. 서로 다른 컨트롤러에서 **같은 명령어 이름**을 쓰면
  나중에 정의된 것만 남으니 이름이 겹치지 않게 하세요.

### `@Prefix(prefix)` / `@MethodPrefix(prefix)`

```ts
import { BaseController, BotCommand, ChatContext, MessageController, MethodPrefix, Prefix } from '@delivery-junior/node-iris';

@MessageController
@Prefix('!') // 이 컨트롤러의 기본 접두사
export class AdminCommands extends BaseController {
  @BotCommand('상태') // → !상태
  async status(context: ChatContext) {}

  @MethodPrefix('/') // 이 명령어만 접두사 변경 → /재시작
  @BotCommand('재시작')
  async restart(context: ChatContext) {}
}
```

`@MethodPrefix` 는 `@BotCommand` 바로 위나 아래에 두세요(사이에 다른 데코레이터가 끼면 적용되지 않습니다).
접두사가 없으면 명령어 이름 그대로 비교합니다.

### `@HelpCommand(commands)`

등록된 모든 `@BotCommand` 의 이름(접두사 포함)과 설명으로 도움말을 만들어 답장합니다.
메서드 본문은 실행되지 않으므로 비워 두면 됩니다.

```typescript
@HelpCommand(['도움말', 'help'])
async help() {}
```

`@HasRole` 이 붙은 명령어는 요청한 사람이 권한이 있을 때만 목록에 나오고, `[방장, 부방장 전용]`
같은 표시가 붙습니다. 첫 줄은 `봇이름 도움말` 이며, 카카오톡의 "전체 보기" 접기를 위해 보이지 않는
문자(U+200B)가 덧붙습니다.

### `@Command`

이벤트를 받는 메서드라는 표시만 합니다. `@NewMemberController`, `@DeleteMemberController`,
`@FeedController`, `@UnknownController`, `@ErrorController`, `@ChatController` 에서
"이 이벤트가 오면 실행할 메서드" 를 지정할 때 씁니다(`@OnMessage` 로도 됩니다).

```ts
import { BaseController, ChatContext, Command, NewMemberController } from '@delivery-junior/node-iris';

@NewMemberController
export class Welcome extends BaseController {
  @Command
  async welcome(context: ChatContext) {
    await context.reply(`${await context.sender.getName()}님 환영합니다!`);
  }
}
```

## 메시지 종류별 핸들러

명령어와 관계없이 메시지가 올 때마다 실행합니다. `@MessageController`(그리고 피드 데코레이터는
`@FeedController`)에서 씁니다.

| 데코레이터 | 실행 조건 |
| --- | --- |
| `@OnMessage` | 모든 메시지 |
| `@OnNormalMessage` | 텍스트 (타입 1) |
| `@OnPhotoMessage` | 사진 한 장 (2) |
| `@OnVideoMessage` | 동영상 (3) |
| `@OnAudioMessage` | 음성 (5) |
| `@OnEmoticonMessage` | 이모티콘 전체 |
| `@OnMapMessage` | 지도 (16) |
| `@OnProfileMessage` | 프로필 공유 (17) |
| `@OnFileMessage` | 파일 (18) |
| `@OnReplyMessage` | 답장 (26) |
| `@OnMultiPhotoMessage` | 여러 장 사진, 구형 (27) |
| `@OnNewMultiPhotoMessage` | 여러 장 사진, 신형 (71) |
| `@OnImageMessage` | 사진 전체 (2, 27, 71) |
| `@OnFeedMessage` | 피드 전체 |
| `@OnInviteUserFeed` | 초대 (feedType 1) |
| `@OnLeaveUserFeed` | 나감 (2) |
| `@OnOpenChatJoinUserFeed` | 오픈채팅 입장 (4) |
| `@OnOpenChatKickedUserFeed` | 내보내기 (6) |
| `@OnPromoteManagerFeed` / `@OnDemoteManagerFeed` | 부방장 지정 / 해제 (11 / 12) |
| `@OnDeleteMessageFeed` | 메시지 삭제 (14) |
| `@OnHandOverHostFeed` | 방장 위임 (15) |
| `@OnAdminDeleteMessageFeed` | 방장·부방장이 가림 (25) |
| `@OnHideMessageFeed` | 가리기 (25, 26) |

타입 번호는 16384 비트를 뗀 기본 타입(`message.baseType`) 기준입니다.

```ts
import {
  BaseController,
  ChatContext,
  FeedController,
  MessageController,
  OnDeleteMessageFeed,
  OnImageMessage,
  OnMessage,
} from '@delivery-junior/node-iris';

@MessageController
export class Watcher extends BaseController {
  @OnMessage
  async all(context: ChatContext) {
    console.log(context.room.name, String(context.message.msg));
  }

  @OnImageMessage
  async image(context: ChatContext) {
    const buffers = await context.message.image?.getImg();
    console.log('사진', buffers?.length);
  }
}

@FeedController
export class FeedWatcher extends BaseController {
  @OnDeleteMessageFeed
  async deleted(context: ChatContext) {
    // 피드 메시지의 msg 는 객체입니다
    console.log('삭제됨', context.message.msg);
  }
}
```

## 실행 조건 데코레이터

메서드를 감싸서 조건이 맞을 때만 실행합니다.

| 데코레이터 | 조건 |
| --- | --- |
| `@HasParam` | 명령어 뒤에 인자가 있을 때 |
| `@IsReply` | 답장 메시지일 때 |
| `@IsAdmin` | 보낸 사람이 오픈채팅 방장(`HOST`)·부방장(`MANAGER`)일 때 |
| `@HasRole(roles \| fn, label?, onDenied?)` | 역할이 목록에 있거나 검사 함수가 `true` 일 때 |
| `@Throttle(maxCalls, windowMs, onLimited?)` | 같은 방·같은 사람이 `windowMs` 안에 `maxCalls` 번 이하일 때 |
| `@IsNotBanned` | 차단 목록에 없는 사용자일 때. 목록은 Bot 옵션 `bannedUsers` / `BANNED_USERS` / `setBannedUsers()` 로 지정하며, 지정하지 않으면(빈 목록) 아무도 막지 않음 — [차단 목록](#차단-목록) |

```ts
import {
  BaseController,
  BotCommand,
  ChatContext,
  HasParam,
  HasRole,
  MessageController,
  Prefix,
  Throttle,
} from '@delivery-junior/node-iris';

@MessageController
@Prefix('!')
export class ModCommands extends BaseController {
  // 역할 목록 + 권한 없을 때 콜백
  @BotCommand('공지', '공지 올리기')
  @HasRole(['HOST', 'MANAGER'], async (context, allowedRoles, userRole) => {
    await context.reply(`권한이 없어요 (내 역할: ${userRole})`);
  })
  @HasParam
  async notice(context: ChatContext) {
    await context.reply(`[공지] ${context.message.param}`);
  }

  // 검사 함수 + 도움말에 표시할 이름
  @BotCommand('비밀', '운영진 전용')
  @HasRole((context) => context.sender.getIdAsString() === process.env.OWNER_ID, '운영자')
  async secret(context: ChatContext) {}

  // 1분에 3번까지
  @BotCommand('뽑기', '랜덤 뽑기')
  @Throttle(3, 60_000, async (context, maxCalls, windowMs, msUntilNext) => {
    await context.reply(`${Math.ceil(msUntilNext / 1000)}초 뒤에 다시 해 주세요.`);
  })
  async draw(context: ChatContext) {}
}
```

역할 값(`context.sender.getType()`): `HOST`(방장), `MANAGER`(부방장), `NORMAL`, `BOT`,
`UNKNOWN`, 오픈채팅이 아니면 `REAL_PROFILE`.

### `@AllowedRoom(roomIds)`

정해진 방에서만 실행합니다. 클래스에 붙이면 모든 메서드에, 메서드에 붙이면 그 메서드에만 적용되며
메서드 쪽이 우선합니다. 방 ID 는 문자열입니다(`context.room.getIdAsString()`).

```ts
import { AllowedRoom, BaseController, BotCommand, ChatContext, MessageController } from '@delivery-junior/node-iris';

const ADMIN_ROOM = process.env.ADMIN_ROOM_ID ?? '<room-id>';

@MessageController
@AllowedRoom([ADMIN_ROOM])
export class AdminRoomOnly extends BaseController {
  @BotCommand('!점검')
  async check(context: ChatContext) {}
}
```

### 차단 목록

`@IsNotBanned`(와 함수형 `isNotBanned`)이 쓰는 목록입니다. **기본값은 빈 목록이고, 빈 목록은 아무도 막지 않습니다**
(설정하지 않으면 동작이 바뀌지 않음). 목록은 프로세스 전체에서 하나이며 `Bot` 인스턴스끼리 공유합니다.

- `new Bot(..., { bannedUsers: [...] })`: 봇을 만들 때 목록을 이 값으로 바꿉니다.
- 옵션이 없으면 환경 변수 `BANNED_USERS`(쉼표 구분)가 비어 있지 않을 때 그 값으로 바꿉니다.
- 실행 중: `setBannedUsers(ids)`, `addBannedUser(id)`, `removeBannedUser(id)`, `getBannedUsers()`.
- `setBanChecker(fn)`: `(userId, context) => boolean | Promise<boolean>`. 목록에 없어도 `true` 면 차단. `null` 로 해제.
- ID 는 문자열로 비교합니다(`context.sender.getIdAsString()`). 숫자·`bigint` 도 넘길 수 있습니다.

```ts
import { BaseController, BotCommand, ChatContext, IsNotBanned, MessageController, setBannedUsers } from '@delivery-junior/node-iris';

setBannedUsers(['1234567890']);

@MessageController
export class Games extends BaseController {
  @BotCommand('!뽑기')
  @IsNotBanned
  async draw(context: ChatContext) {
    await context.reply('당첨!');
  }
}
```

### `@AllowOwnMessage`

기본적으로 컨트롤러의 명령어·`@On…Message` 핸들러·`@ChatController` 는 봇 자신이 보낸 메시지에
실행되지 않습니다. 대화 기록처럼 **답장을 보내지 않는** 핸들러에만 붙이세요. 클래스나 메서드에 붙입니다.
모두 받으려면 `new Bot(..., { ignoreOwnMessages: false })`.

## 데코레이터 순서

TypeScript 데코레이터는 **아래에서 위로** 적용됩니다. 그래서 다음 순서를 지키세요.

```typescript
@AllowedRoom(['<room-id>'])  // 1. 맨 위: 방 제한
@BotCommand('명령')           // 2. 등록: @BotCommand / @OnMessage / @On…Message / @HelpCommand
@HasRole(['HOST'])            // 3. 아래: 조건 (@HasRole, @Throttle, @HasParam, @IsReply …)
@HasParam
async method(context: ChatContext) {}
```

- `@OnMessage`, `@On…Message`, 메서드용 `@AllowedRoom` 은 **조건 데코레이터보다 위**에 있어야 합니다.
  아래에 두면 감싼 함수에 표시가 사라져 핸들러가 실행되지 않거나 방 제한이 풀립니다.
- 조건 데코레이터끼리는 위에 있는 것부터 검사합니다.
- `@AllowOwnMessage` 는 어디에 두어도 됩니다.

## 함수형 래퍼

`bot.on()` 핸들러에 조건을 걸 때 씁니다.

```ts
import { Bot, ChatContext, decorators } from '@delivery-junior/node-iris';

const bot = new Bot('MyBot', '127.0.0.1:3000');

const echo = decorators.hasParam(async (context: ChatContext) => {
  await context.reply(context.message.param!);
});

bot.on('message', async (context: ChatContext) => {
  if (context.message.command === '!에코') await echo(context);
});
```

`decorators.hasParam`, `decorators.isReply`, `decorators.isAdmin`, `decorators.isNotBanned` 와 같은 이름의
단독 함수(`hasParam`, `isReply`, `isAdmin`, `isNotBanned`)가 있습니다.

## 그 밖의 컨트롤러

- `@ErrorController`: 컨트롤러 메서드와 `bot.on()` 핸들러에서 난 예외(시간 초과 포함)가 `ErrorContext` 로
  전달됩니다(`event`: 이벤트 이름, `func`: 예외가 난 메서드, `exception`, `args`: `[context]`).
  예외는 먼저 로그로 남고, 여기서 다시 예외가 나도 로그만 남기고 반복 전달하지 않습니다.
- `@ChatController`(별칭 `@Controller`): 모든 이벤트를 받습니다. 봇 자신의 이벤트는 걸러집니다.
- `@BatchController`, `@BootstrapController`: [배치·스케줄](./batch-and-schedule.md)

```ts
import { BaseController, Command, ErrorContext, ErrorController } from '@delivery-junior/node-iris';

@ErrorController
export class Errors extends BaseController {
  @Command
  async onError(error: ErrorContext) {
    console.error(`[${error.event}]`, error.exception);
  }
}
```

## 디버깅

- `new Bot(..., { logLevel: 'debug' })` 로 이벤트 분류, 방 제한 판정 등을 볼 수 있습니다.
- `getRegisteredCommands()`: 등록된 명령어 표(`Map`)
- `getRegisteredControllers()`: 이벤트별 컨트롤러 클래스
- `debugDecoratorMetadata(controller)`, `debugRoomRestrictions(method)`: 메타데이터 출력
