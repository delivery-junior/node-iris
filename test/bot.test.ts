/**
 * Bot 전체 흐름: 가짜 Iris(HTTP + WebSocket)에 연결해 명령을 받고 답장하는지,
 * 다중 연결에서 받은 연결로 답장하는지, 컨트롤러 등록·예약 메시지·통계를 확인합니다.
 * 외부 네트워크에는 연결하지 않습니다. (모든 ID·이름은 임의의 예시 값입니다.)
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BaseController,
  BatchController,
  BatchScheduler,
  Bootstrap,
  BootstrapController,
  Bot,
  BotCommand,
  ChatContext,
  MessageController,
  Schedule,
  ScheduleMessage,
  scheduleMessage,
} from '../dist';
import { chatFrame, startFakeIris, waitFor } from './fake-iris';

@MessageController
class EchoController extends BaseController {
  @BotCommand('!에코')
  async echo(context: ChatContext) {
    await context.reply(`에코 ${context.message.param}`);
  }
}

const replies = (iris: { requests: any[] }) =>
  iris.requests.filter((r) => r.path === '/reply').map((r) => r.body);

test('Bot (WebSocket 단일 연결): 명령을 받아 Iris 로 답장하고, 봇 자신의 메시지는 무시한다', async () => {
  const iris = await startFakeIris({ botId: 999 });
  const bot = new Bot('WsBot', `http://${iris.address}/`, {
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  bot.addControllers(new EchoController());
  assert.equal(Bot.getInstance(), bot);
  assert.equal(Bot.requireInstance(), bot);
  assert.equal(bot.getConnectionStats(), null, '다중 연결 모드가 아님');
  assert.deepEqual(bot.getQueueStats()?.completed, 0);

  const running = bot.run();
  await waitFor(() => bot.getBotId() === '999', 3000, 'bot id');
  await waitFor(() => iris.sockets.size === 1);

  iris.broadcast(chatFrame('!에코 안녕', { id: '1' }));
  // 봇 자신(999)이 보낸 같은 명령은 실행하지 않음
  iris.broadcast(chatFrame('!에코 나', { id: '2', userId: '999' }));
  await waitFor(() => replies(iris).length >= 1);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(
    replies(iris).map((b) => b.data),
    ['에코 안녕']
  );
  assert.equal(bot.getQueueStats()!.completed, 2, '두 메시지 모두 큐를 거침');

  bot.stop();
  await running; // 단일 연결 모드는 stop() 하면 run() 이 끝난다
  assert.equal(Bot.getInstance(), null);
  assert.throws(() => Bot.requireInstance(), /not initialized/);
  await iris.close();
});

test('Bot (다중 연결): 메시지를 받은 Iris 로 답장하고, stop() 뒤 타이머를 남기지 않는다', async () => {
  const main = await startFakeIris({ botId: 1 });
  const second = await startFakeIris({ botId: 2 });
  const bot = new Bot('MultiBot', main.address, {
    logLevel: 'error',
    autoRegisterControllers: false,
    multiConnection: true,
    connections: [{ id: 'second', url: second.address }],
    connectionOptions: { healthCheckInterval: 60_000 },
    useMessageQueue: false,
  });
  bot.addController(new EchoController());
  void bot.run(); // 다중 연결 모드는 끝나지 않는 Promise
  await waitFor(() => bot.getConnectionStats()?.connected === 2, 3000);
  assert.equal(bot.getBotId('second'), '2');
  assert.equal(bot.getBotId(), '1');
  assert.equal(bot.getQueueStats(), null, '큐를 끔');

  second.broadcast(chatFrame('!에코 둘째'));
  main.broadcast(chatFrame('!에코 첫째'));
  await waitFor(
    () => replies(second).length === 1 && replies(main).length === 1
  );
  assert.equal(replies(second)[0].data, '에코 둘째');
  assert.equal(replies(main)[0].data, '에코 첫째');
  // 두 번째 연결의 봇 자신(2)의 메시지도 무시
  second.broadcast(chatFrame('!에코 봇', { userId: '2' }));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(replies(second).length, 1);
  assert.equal(bot.getConnectionStats()!.totalMessages, 3);

  bot.stop();
  await main.close();
  await second.close();
  // 여기서 테스트가 끝나도 프로세스가 끝나야 함 (연결 통계 로깅 타이머 정리)
});

test('Bot.addConnection: 다중 연결 모드가 아니면 아무 것도 하지 않는다', () => {
  const bot = new Bot('Single', '127.0.0.1:3000', {
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  bot.addConnection({ id: 'x', url: '127.0.0.1:3001' });
  assert.equal(bot.getConnectionStats(), null);
  bot.stop();
});

test('Bot.addConnection: 다중 연결 모드에서는 연결이 늘어난다', () => {
  const bot = new Bot('Multi', '127.0.0.1:3000', {
    logLevel: 'error',
    autoRegisterControllers: false,
    multiConnection: true,
  });
  assert.equal(bot.getConnectionStats()!.total, 1);
  bot.addConnection({ id: 'x', url: '127.0.0.1:3001' });
  assert.equal(bot.getConnectionStats()!.total, 2);
  assert.equal(bot.getConnectionStats()!.disconnected, 2);
  bot.stop();
});

test('Bot: 예약 메시지는 시각이 되면 한 번만 보내고(멈춘 봇·다시 run() 한 봇도 중복 없음), @ScheduleMessage 핸들러도 받는다', async () => {
  const seen: string[] = [];

  @BatchController
  class Reminder extends BaseController {
    @ScheduleMessage('alarm')
    async onAlarm(message: any) {
      seen.push(`${message.roomId}:${message.message}`);
    }

    @Schedule(60_000, 'reminder-interval')
    async every(_contexts: ChatContext[]) {}

    @Schedule('0 0 1 1 *', 'reminder-cron')
    async yearly(_contexts: ChatContext[]) {}
  }

  const iris = await startFakeIris();
  const bot = new Bot('SchedBot', iris.address, {
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  bot.registerControllers([Reminder]);
  const scheduler = BatchScheduler.getInstance();
  assert.ok(scheduler.getScheduleTaskStatus('reminder-interval'));
  assert.equal(
    scheduler.getScheduleTaskStatus('reminder-cron')?.cronExpression,
    '0 0 1 1 *'
  );

  // 한 번 실행했다 멈춘 뒤 다시 실행해도 리스너가 둘이 되지 않아야 함
  const first = bot.run();
  await waitFor(() => iris.sockets.size === 1);
  bot.stop();
  await first;
  const running = bot.run();
  scheduleMessage('m1', '300', '일어나', Date.now(), { key: 'alarm' });
  await waitFor(() => replies(iris).length === 1, 3000, 'scheduled reply');
  assert.equal(replies(iris)[0].data, '일어나');
  assert.equal(String(replies(iris)[0].room), '300');
  await waitFor(() => seen.length === 1);
  assert.deepEqual(seen, ['300:일어나']);
  // 다음 tick(1초)이 지나도 다시 보내지 않고, 앞선 테스트에서 멈춘 봇들도 보내지 않음
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(replies(iris).length, 1);

  scheduler.removeScheduleTask('reminder-interval');
  scheduler.removeScheduleTask('reminder-cron');
  bot.stop();
  await running;
  await iris.close();
});

test('Bot.registerControllers: Bootstrap 컨트롤러는 run() 때 실행하고, 생성자 예외는 건너뛴다', async () => {
  const order: string[] = [];

  @BootstrapController
  class Setup extends BaseController {
    @Bootstrap(1)
    async first() {
      order.push('bootstrap');
    }
  }

  @MessageController
  class Broken extends BaseController {
    constructor() {
      super();
      throw new Error('생성 실패');
    }
  }

  const iris = await startFakeIris();
  const bot = new Bot('BootBot', iris.address, {
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  bot.registerControllers([Setup, Broken, EchoController]);
  const running = bot.run();
  await waitFor(() => order.length === 1);
  await waitFor(() => iris.sockets.size === 1);

  iris.broadcast(chatFrame('!에코 ok'));
  await waitFor(() => replies(iris).length === 1);
  bot.stop();
  await running;
  await iris.close();
});

test('Bot.onEvent / off: 데코레이터로 등록한 핸들러와 직접 지운 핸들러', async () => {
  const iris = await startFakeIris();
  const bot = new Bot('EvBot', iris.address, {
    logLevel: 'error',
    autoRegisterControllers: false,
    useMessageQueue: false,
  });
  const seen: string[] = [];
  const handler = (ctx: ChatContext) => {
    seen.push(`off:${ctx.message.msg}`);
  };
  bot.on('message', handler);

  const decorate = bot.onEvent('chat');
  const target = {
    prefix: 'chat',
    onChat(this: { prefix: string }, ctx: ChatContext) {
      seen.push(`${this.prefix}:${ctx.message.msg}`);
    },
  };
  decorate(target, 'onChat', { value: target.onChat });

  const running = bot.run();
  await waitFor(() => iris.sockets.size === 1);
  iris.broadcast(chatFrame('1'));
  await waitFor(() => seen.length === 2);
  bot.off('message', handler);
  iris.broadcast(chatFrame('2'));
  await waitFor(() => seen.length === 3);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(seen.sort(), ['chat:1', 'chat:2', 'off:1']);
  bot.stop();
  await running;
  await iris.close();
});

test('Bot: 시작 중(Bootstrap 실행 중)에 stop() 하면 run() 이 연결하지 않고 끝난다', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let started = false;

  @BootstrapController
  class SlowSetup extends BaseController {
    @Bootstrap(0)
    async slow() {
      started = true;
      await gate;
    }
  }

  const iris = await startFakeIris();
  const bot = new Bot('StopEarlyBot', iris.address, {
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  bot.registerControllers([SlowSetup]);
  const running = bot.run();
  await waitFor(() => started);
  bot.stop();
  release();
  await running; // 이전에는 stop() 이 무시되어 계속 연결을 시도했음
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(iris.sockets.size, 0);
  assert.equal(
    iris.requests.filter((r) => r.path === '/config').length,
    0,
    '봇 정보 조회도 하지 않음'
  );
  await iris.close();
});
