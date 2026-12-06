/**
 * Bot 의 실행 모드별 세부 동작: 웹훅 + 다중 연결, 큐 없이 받는 웹훅, 시작 중 stop(),
 * 부트스트랩·예약 메시지 실패, 연결 통계 로깅, 컨트롤러 자동 등록.
 * 127.0.0.1 의 가짜 Iris 만 씁니다. (모든 ID·이름은 임의의 예시 값입니다.)
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { afterEach, test } from 'node:test';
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
  ScheduleMessage,
  scheduleMessage,
} from '../dist';
import { ControllerManager } from '../dist/services/bot/ControllerManager';
import { cleanupAll, freePort, startFakeIris, waitFor } from './fake-iris';

afterEach(cleanupAll);

const replies = (iris: { requests: any[] }) =>
  iris.requests.filter((r) => r.path === '/reply').map((r) => r.body);

function post(port: number, path: string, body: unknown): Promise<number> {
  const text = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path,
        agent: false,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(text),
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      }
    );
    req.on('error', reject);
    req.end(text);
  });
}

/** 웹훅 서버가 /health 에 답할 때까지 기다림 (부하가 큰 CI 를 생각해 넉넉히 5초) */
async function waitForHealth(port: number) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await healthy(port)) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('webhook server did not start');
}

function healthy(port: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: '/health', agent: false },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.setTimeout(500, () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

/** promise 가 ms 안에 끝나지 않으면 실패 (회귀로 run() 이 끝나지 않아도 테스트가 멈추지 않게) */
async function within<T>(
  promise: Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} 가 ${ms}ms 안에 끝나지 않음`)),
      ms
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function hookFrame(message: string) {
  return {
    room: 'Room',
    sender: 'User',
    json: {
      id: '1',
      chat_id: '100',
      user_id: '200',
      type: 1,
      message,
      attachment: '',
      v: JSON.stringify({ origin: 'MSG' }),
    },
  };
}

@MessageController
class PingController extends BaseController {
  @BotCommand('!핑')
  async ping(context: ChatContext) {
    await context.reply('퐁');
  }
}

test('Bot 정적 도우미: 전역 로그 레벨과 그 레벨의 Logger', () => {
  const bot = new Bot('LevelBot', '127.0.0.1:3000', {
    logLevel: 'warn',
    autoRegisterControllers: false,
  });
  assert.equal(Bot.getGlobalLogLevel(), 'warn');
  const logger = Bot.createLogger('Custom');
  assert.equal((logger as any).logLevel ?? 'warn', 'warn');
  bot.stop();

  // logLevel 을 주지 않으면 info
  const plain = new Bot('PlainBot', '127.0.0.1:3000', {
    autoRegisterControllers: false,
  });
  assert.equal(Bot.getGlobalLogLevel(), 'info');
  plain.stop();
  new Bot('Quiet', '127.0.0.1:3000', {
    logLevel: 'error',
    autoRegisterControllers: false,
  }).stop();
});

test('Bot httpMode + multiConnection: 모든 연결의 봇 ID 를 받고 웹훅 명령에 답한다', async () => {
  const main = await startFakeIris({ botId: 11 });
  const second = await startFakeIris({ botId: 22 });
  const webhookPort = await freePort();
  const bot = new Bot('HookMulti', main.address, {
    httpMode: true,
    multiConnection: true,
    connections: [{ id: 'second', url: second.address }],
    webhookPort,
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  bot.addController(new PingController());
  void bot.run();
  await waitForHealth(webhookPort);
  assert.equal(bot.getBotId(), '11');
  assert.equal(bot.getBotId('second'), '22');

  assert.equal(
    await post(webhookPort, '/webhook/message', hookFrame('!핑')),
    200
  );
  await waitFor(() => replies(main).length === 1);
  assert.equal(replies(main)[0].data, '퐁');
  assert.equal(
    main.sockets.size + second.sockets.size,
    0,
    '웹훅 모드는 WebSocket 을 열지 않음'
  );

  bot.stop();
  await main.close();
  await second.close();
});

test('Bot httpMode (큐 없음): 웹훅 메시지를 바로 처리한다', async () => {
  const iris = await startFakeIris({ botId: 5 });
  const webhookPort = await freePort();
  const bot = new Bot('HookDirect', iris.address, {
    httpMode: true,
    useMessageQueue: false,
    webhookPort,
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  bot.addController(new PingController());
  void bot.run();
  await waitForHealth(webhookPort);
  assert.equal(
    await post(webhookPort, '/webhook/message', hookFrame('!핑')),
    200
  );
  await waitFor(() => replies(iris).length === 1);
  assert.equal(replies(iris)[0].data, '퐁');
  assert.equal(bot.getQueueStats(), null);
  bot.stop();
  await iris.close();
});

test('Bot httpMode: 봇 정보를 받는 중에 stop() 하면 웹훅 서버를 열지 않는다', async () => {
  for (const multiConnection of [false, true]) {
    const iris = await startFakeIris();
    const webhookPort = await freePort();
    const bot = new Bot('HookStop', iris.address, {
      httpMode: true,
      multiConnection,
      webhookPort,
      logLevel: 'error',
      autoRegisterControllers: false,
    });
    const manager: any = multiConnection
      ? (bot as any).multiConnectionManager
      : (bot as any).connectionManager;
    const original = manager.initializeBotInfo.bind(manager);
    manager.initializeBotInfo = async () => {
      await original();
      bot.stop();
    };
    try {
      // 끝나지 않는 keepAlive 대신 바로 돌아와야 함
      await within(bot.run(), 3000, 'run()');
      const started = await healthy(webhookPort);
      assert.equal(started, false, `multiConnection=${multiConnection}`);
    } finally {
      bot.stop();
      await iris.close();
    }
  }
});

test('Bot httpMode: 봇 ID 를 받지 못해도(빈 값) 웹훅은 시작한다', async () => {
  for (const multiConnection of [false, true]) {
    const iris = await startFakeIris();
    const webhookPort = await freePort();
    const bot = new Bot('HookNoId', iris.address, {
      httpMode: true,
      multiConnection,
      webhookPort,
      logLevel: 'error',
      autoRegisterControllers: false,
    });
    const manager: any = multiConnection
      ? (bot as any).multiConnectionManager
      : (bot as any).connectionManager;
    manager.initializeBotInfo = async () => {};
    manager.getBotId = () => undefined;
    void bot.run();
    await waitForHealth(webhookPort);
    bot.stop();
    await iris.close();
  }
});

test('Bot 다중 연결: 연결하는 중에 stop() 하면 run() 이 바로 끝난다', async () => {
  const iris = await startFakeIris();
  const bot = new Bot('MultiStop', iris.address, {
    multiConnection: true,
    logLevel: 'error',
    autoRegisterControllers: false,
    useMessageQueue: false,
  });
  const mcm: any = (bot as any).multiConnectionManager;
  const original = mcm.connectAll.bind(mcm);
  mcm.connectAll = async () => {
    await original();
    bot.stop();
  };
  try {
    // 끝나지 않는 Promise 대신 돌아와야 함
    await within(bot.run(), 3000, 'run()');
    assert.equal(
      (bot as any).statsTimer,
      undefined,
      '통계 타이머를 만들지 않음'
    );
  } finally {
    bot.stop();
    await iris.close();
  }
});

test('Bot: 부트스트랩 실행이 실패해도 시작은 계속한다', async () => {
  const iris = await startFakeIris();
  const bot = new Bot('BootFail', iris.address, {
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  const scheduler: any = (bot as any).batchScheduler;
  const original = scheduler.runBootstrap;
  scheduler.runBootstrap = async () => {
    throw new Error('부트스트랩 실패');
  };
  const errors: string[] = [];
  const logger: any = (bot as any).logger;
  logger.error = (m: string) => {
    errors.push(m);
  };
  try {
    const running = bot.run();
    await waitFor(() => iris.sockets.size === 1);
    assert.ok(errors.includes('Bootstrap error:'));
    bot.stop();
    await running;
  } finally {
    scheduler.runBootstrap = original;
  }
  await iris.close();
});

test('Bot: 예약 메시지 전송이 실패하면 로그만 남기고, 같은 키의 @ScheduleMessage 핸들러 예외도 삼킨다', async () => {
  const handled: string[] = [];

  @BatchController
  class FailingReminder extends BaseController {
    @ScheduleMessage('fail-key')
    async onFail(message: any) {
      handled.push(message.message);
      throw new Error('핸들러 실패');
    }
  }

  const iris = await startFakeIris();
  iris.routes.set('POST /reply', () => ({ status: 500, body: { error: 'x' } }));
  const bot = new Bot('SchedFail', iris.address, {
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  bot.registerControllers([FailingReminder]);
  const errors: string[] = [];
  for (const target of [
    (bot as any).logger,
    (bot as any).controllerManager.logger,
  ]) {
    target.error = (m: string) => {
      errors.push(m);
    };
  }
  const running = bot.run();
  await waitFor(() => iris.sockets.size === 1);
  scheduleMessage('fail-1', '300', '실패할 예약', Date.now(), {
    key: 'fail-key',
  });
  await waitFor(
    () =>
      errors.includes('Failed to send scheduled message:') &&
      errors.some((e) => e.startsWith('Schedule message handler error')),
    4000,
    'errors'
  );
  assert.deepEqual(handled, ['실패할 예약']);
  bot.stop();
  await running;
  await iris.close();
});

test('Bot: 연결 통계는 1분마다 기록하고, 다시 시작하면 이전 타이머를 지운다', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const bot = new Bot('StatsBot', '127.0.0.1:3000', {
    multiConnection: true,
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  const logged: string[] = [];
  const logger: any = (bot as any).logger;
  logger.debug = (m: string) => logged.push(m);

  (bot as any).logConnectionStats();
  (bot as any).logConnectionStats(); // 두 번째 호출은 첫 타이머를 지움
  t.mock.timers.tick(60_000);
  assert.deepEqual(logged, ['Connection stats', 'Message queue stats']);
  bot.stop();
  t.mock.timers.tick(60_000);
  assert.equal(logged.length, 2, 'stop() 뒤에는 기록하지 않음');
});

test('Bot: 연결 통계 타이머는 큐가 없으면 큐 통계를 건너뛴다', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const bot = new Bot('StatsNoQueue', '127.0.0.1:3000', {
    logLevel: 'error',
    autoRegisterControllers: false,
    useMessageQueue: false,
  });
  const logged: string[] = [];
  (bot as any).logger.debug = (m: string) => logged.push(m);
  (bot as any).logConnectionStats();
  t.mock.timers.tick(60_000);
  assert.deepEqual(logged, [], '다중 연결도 큐도 없으면 남길 것이 없음');
  bot.stop();
});

test('ControllerManager: autoRegisterControllers 는 일반·배치·부트스트랩 컨트롤러를 모두 만든다', async () => {
  const made: string[] = [];

  @MessageController
  class AutoMessage extends BaseController {
    constructor() {
      super();
      made.push('message');
    }
  }
  @BatchController
  class AutoBatch extends BaseController {
    constructor() {
      super();
      made.push('batch');
    }
  }
  @BootstrapController
  class AutoBoot extends BaseController {
    constructor() {
      super();
      made.push('bootstrap');
    }
    @Bootstrap(5)
    async init() {}
  }
  void AutoMessage;
  void AutoBatch;
  void AutoBoot;

  const logger: any = { info() {}, debug() {}, warn() {}, error() {} };
  const events: any = { registerControllerMethods() {} };
  const manager = new ControllerManager(
    logger,
    BatchScheduler.getInstance(),
    events,
    { autoRegisterControllers: true }
  );
  assert.ok(made.includes('message'));
  assert.ok(made.includes('batch'));
  assert.ok(made.includes('bootstrap'));
  assert.ok(
    manager.getControllers().some((c) => c instanceof AutoMessage),
    '일반 컨트롤러는 목록에 들어감'
  );
});
