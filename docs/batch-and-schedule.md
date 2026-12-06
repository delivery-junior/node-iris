# 배치·스케줄

봇이 시작될 때 한 번 하는 일, 주기적으로 하는 일, 정해진 시각에 보내는 메시지를 다룹니다.
모두 `BatchScheduler`(싱글톤) 위에서 동작하며, `bot.run()` 을 호출해야 시작됩니다.

## 시작 작업 — `@BootstrapController` + `@Bootstrap(priority)`

`bot.run()` 이 Iris 에 연결하기 **전에** 순서대로 한 번 실행됩니다.
`priority` 숫자가 **작을수록 먼저** 실행됩니다(기본 0, 음수 가능). 같은 숫자는 등록 순서대로 실행됩니다.
예외가 나도 다음 작업과 봇 시작은 계속됩니다.

```ts
import { Bootstrap, BootstrapController, Bot } from '@delivery-junior/node-iris';

@BootstrapController
export class Startup {
  @Bootstrap(0)
  async connectDatabase() {
    console.log('DB 연결');
  }

  @Bootstrap(10)
  async announce() {
    await Bot.requireInstance().api.reply('<room-id>', '봇이 켜졌습니다.');
  }
}
```

## 주기 작업 — `@BatchController` + `@Schedule`

```typescript
@Schedule(intervalMs: number, scheduleId?: string)   // 간격
@Schedule(cronExpression: string, scheduleId?: string) // cron (node-cron 문법)
```

- 메서드는 `(contexts: ChatContext[]) => Promise<void>` 입니다. `contexts` 는 지난 실행 이후
  `addContextToSchedule()` 로 모은 메시지이고, 실행 뒤 비워집니다.
- `scheduleId` 를 생략하면 `클래스이름.메서드이름` 입니다.
- **간격 방식**, **cron 방식** 모두 모은 메시지가 없어도 정해진 때마다 실행됩니다(빈 배열).
  (1.7 이하에서는 cron 방식이 모은 메시지가 있을 때만 실행됐습니다. 메시지가 없을 때 건너뛰려면
  메서드 첫 줄에 `if (contexts.length === 0) return;` 을 넣으세요.)
- cron 작업은 `bot.run()`(스케줄러 시작) 뒤에만 실행됩니다. 시간대는 봇이 도는 서버의 시간대입니다.
- 같은 작업이 아직 실행 중이면 다음 차례는 건너뜁니다(겹쳐 실행하지 않음). 실행 중에 모인 메시지는 다음 실행으로 넘어갑니다.
- 간격은 1초 단위로 확인하므로 1초보다 짧게 잡아도 1초마다 실행됩니다.

```ts
import {
  BaseController,
  BatchController,
  BatchScheduler,
  BotCommand,
  ChatContext,
  MessageController,
  Schedule,
} from '@delivery-junior/node-iris';

@BatchController
export class Digest {
  @Schedule(5 * 60_000, 'digest') // 5분마다
  async summarize(contexts: ChatContext[]) {
    if (contexts.length === 0) return;
    const first = contexts[0];
    await first.reply(`최근 5분 동안 ${contexts.length}건을 기록했어요.`);
  }
}

@MessageController
export class Collect extends BaseController {
  @BotCommand('!기록')
  async collect(context: ChatContext) {
    BatchScheduler.getInstance().addContextToSchedule('digest', context);
  }
}
```

> 패키지 루트의 `addContextToSchedule(scheduleId, context)` 도 같은 일을 합니다(1.8.0 부터. 1.7 이하에서는 로그만 남겼습니다).
> 없는 `scheduleId` 면 경고 로그만 남깁니다.

## 예약 메시지 — `scheduleMessage` + `@ScheduleMessage(key)`

```typescript
scheduleMessage(id: string, roomId: string, message: string, scheduledTime: number, metadata?: any)
```

- `scheduledTime`(밀리초 타임스탬프)이 지나면 **봇이 `roomId` 방에 `message` 를 자동으로 보냅니다.**
- `metadata.key` 가 있으면, 같은 키의 `@ScheduleMessage(key)` 메서드도 `ScheduledMessage` 를 받아 함께 실행됩니다
  (전송 뒤 추가 처리, 다음 예약 걸기 등).
- 같은 `id` 로 다시 예약하면 덮어씁니다. 취소는 `BatchScheduler.getInstance().cancelScheduledMessage(id)`.
- 예약은 메모리에만 있으므로 봇을 다시 시작하면 사라집니다.

```ts
import {
  BatchController,
  ScheduledMessage,
  ScheduleMessage,
  scheduleMessage,
} from '@delivery-junior/node-iris';

@BatchController
export class Reminders {
  @ScheduleMessage('daily')
  async afterSend(message: ScheduledMessage) {
    // 다음 날 같은 시각에 다시 예약
    scheduleMessage(message.id, message.roomId, message.message, message.scheduledTime + 86_400_000, {
      key: 'daily',
    });
  }
}

scheduleMessage('standup', '<room-id>', '스탠드업 시간입니다', Date.now() + 60_000, { key: 'daily' });
```

## 등록

`@BatchController`, `@BootstrapController` 클래스는 다른 컨트롤러와 같이 자동 등록되거나,
`bot.registerControllers([...])` 로 등록합니다. `bot.addController()` 로는 등록되지 않습니다.

## BatchScheduler 직접 쓰기

```ts
import { BatchScheduler, ChatContext } from '@delivery-junior/node-iris';

const scheduler = BatchScheduler.getInstance();

scheduler.registerScheduleTask('cleanup', 60_000, async (contexts: ChatContext[]) => {
  console.log('1분마다', contexts.length);
});
scheduler.registerCronTask('nightly', '0 3 * * *', async () => {});
scheduler.registerBootstrapHandler(async () => console.log('시작'), 0);

scheduler.disableScheduleTask('cleanup');
scheduler.enableScheduleTask('cleanup');
scheduler.removeScheduleTask('cleanup');

console.log(scheduler.getAllScheduleTaskStatus(), scheduler.getAllScheduledMessageStatus());
```

`bot.run()` 이 `start()` 를, `bot.stop()` 이 `stop()` 을 호출합니다.

## 실행 순서

1. `bot.run()`
2. 시작 작업(`@Bootstrap`, 우선순위 오름차순 — 작은 숫자 먼저)
3. 스케줄러 시작(간격·cron 작업, 예약 메시지 확인)
4. 메시지 큐 시작
5. Iris 연결 → 이벤트 처리
