/**
 * 1.8.0 에서 고친 동작: 차단 목록, addContextToSchedule, cron 실행, Bootstrap 순서, 예외 전달.
 * 네트워크 요청은 하지 않습니다.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addBannedUser,
  addContextToSchedule,
  BaseController,
  BatchScheduler,
  Bootstrap,
  BootstrapController,
  BotCommand,
  ChatContext,
  ErrorContext,
  ErrorController,
  getBannedUsers,
  IsNotBanned,
  isNotBanned,
  MessageController,
  OnMessage,
  removeBannedUser,
  setBanChecker,
  setBannedUsers,
} from '../dist';
import { createTestBot } from './helpers';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

@MessageController
class BanController extends BaseController {
  @BotCommand('!차단확인')
  @IsNotBanned
  async check(context: ChatContext) {
    await context.reply('통과');
  }
}

test('IsNotBanned: 설정하지 않으면(빈 목록) 아무도 막지 않는다', async () => {
  setBannedUsers([]);
  setBanChecker(null);
  const { bot, sent, push } = createTestBot();
  bot.addController(new BanController());

  await push('!차단확인', { userId: '200' });
  await push('!차단확인', { userId: '201' });
  assert.equal(sent.length, 2);
  bot.stop();
});

test('IsNotBanned: setBannedUsers / addBannedUser / removeBannedUser', async () => {
  const { bot, sent, push } = createTestBot();
  bot.addController(new BanController());

  setBannedUsers(['200', 300n]);
  assert.deepEqual(getBannedUsers(), ['200', '300']);
  await push('!차단확인', { userId: '200' });
  await push('!차단확인', { userId: '201' });
  assert.equal(sent.length, 1);

  addBannedUser(201);
  await push('!차단확인', { userId: '201' });
  assert.equal(sent.length, 1);

  assert.equal(removeBannedUser('200'), true);
  await push('!차단확인', { userId: '200' });
  assert.equal(sent.length, 2);

  setBannedUsers([]);
  bot.stop();
});

test('IsNotBanned: Bot 옵션 bannedUsers 와 BANNED_USERS 환경 변수', async () => {
  const first = createTestBot({ bannedUsers: ['200'] });
  assert.deepEqual(getBannedUsers(), ['200']);
  first.bot.stop();

  setBannedUsers([]);
  process.env.BANNED_USERS = ' 210, 211 ,';
  try {
    const second = createTestBot();
    assert.deepEqual(getBannedUsers(), ['210', '211']);
    second.bot.stop();
  } finally {
    delete process.env.BANNED_USERS;
  }

  // 옵션이 환경 변수보다 우선
  process.env.BANNED_USERS = '999';
  try {
    const third = createTestBot({ bannedUsers: [] });
    assert.deepEqual(getBannedUsers(), []);
    third.bot.stop();
  } finally {
    delete process.env.BANNED_USERS;
  }
});

test('IsNotBanned: setBanChecker 와 함수형 isNotBanned', async () => {
  setBannedUsers([]);
  setBanChecker(async (userId) => userId === '777');
  try {
    const calls: string[] = [];
    const wrapped = isNotBanned(async (context: ChatContext) => {
      calls.push(context.sender.getIdAsString());
    });
    const fake = (id: string) =>
      ({ sender: { getIdAsString: () => id } }) as unknown as ChatContext;
    await wrapped(fake('777'));
    await wrapped(fake('778'));
    assert.deepEqual(calls, ['778']);
  } finally {
    setBanChecker(null);
  }
});

test('루트 addContextToSchedule 은 BatchScheduler 에 메시지를 모은다', () => {
  const scheduler = BatchScheduler.getInstance();
  scheduler.registerScheduleTask('collect-test', 60_000, async () => {});
  const context = { tag: 'ctx' } as unknown as ChatContext;

  addContextToSchedule('collect-test', context);
  assert.deepEqual(scheduler.getScheduleTaskStatus('collect-test')!.contexts, [
    context,
  ]);
  scheduler.removeScheduleTask('collect-test');
});

test('cron 스케줄은 모은 메시지가 없어도 정해진 시각에 실행되고, start() 전에는 실행되지 않는다', async () => {
  const scheduler = BatchScheduler.getInstance();
  const received: number[] = [];
  scheduler.registerCronTask('cron-test', '* * * * * *', async (contexts) => {
    received.push(contexts.length);
  });

  await sleep(1200);
  assert.deepEqual(received, [], 'start() 전에는 실행되지 않음');

  // 겹쳐 실행 방지: 2.5초 걸리는 간격 작업은 그동안 다시 시작되지 않음
  let slowRuns = 0;
  scheduler.registerScheduleTask('slow-test', 1, async () => {
    slowRuns++;
    await sleep(2500);
  });

  scheduler.start();
  try {
    await sleep(2300);
    assert.ok(received.length >= 1, 'cron 이 한 번 이상 실행됨');
    assert.ok(
      received.every((n) => n === 0),
      '빈 배열을 받음'
    );
    assert.equal(slowRuns, 1, '실행 중인 간격 작업은 겹쳐 실행되지 않음');
  } finally {
    scheduler.stop();
    scheduler.removeScheduleTask('cron-test');
    scheduler.removeScheduleTask('slow-test');
  }
});

const bootOrder: string[] = [];

@BootstrapController
class BootOrderController {
  @Bootstrap(10)
  async late() {
    bootOrder.push('10');
  }

  @Bootstrap(0)
  async first() {
    bootOrder.push('0a');
  }

  @Bootstrap(0)
  async second() {
    bootOrder.push('0b');
  }

  @Bootstrap(-5)
  async earliest() {
    bootOrder.push('-5');
  }
}

test('Bootstrap: 숫자가 작을수록 먼저, 같으면 등록 순서', async () => {
  const { bot } = createTestBot();
  bot.registerControllers([BootOrderController]);
  await BatchScheduler.getInstance().runBootstrap();
  assert.deepEqual(bootOrder, ['-5', '0a', '0b', '10']);
  bot.stop();
});

@MessageController
class ThrowingController extends BaseController {
  @OnMessage
  async onAny(context: ChatContext) {
    if (context.message.msg === 'on-throw') throw new Error('onMessage boom');
  }

  @BotCommand('!폭발')
  async explode(_context: ChatContext) {
    throw new Error('command boom');
  }
}

const errorControllerCalls: string[] = [];

@ErrorController
class LoopingErrorController {
  @BotCommand('error')
  async onError(error: ErrorContext) {
    errorControllerCalls.push(`${error.event}:${error.exception.message}`);
    // 오류 처리기에서 다시 예외가 나도 반복되지 않아야 함
    throw new Error('error handler boom');
  }
}

test('컨트롤러 메서드 예외는 error 이벤트와 @ErrorController 로 전달되고, 반복되지 않는다', async () => {
  errorControllerCalls.length = 0;
  const { bot, push } = createTestBot();
  bot.registerControllers([ThrowingController, LoopingErrorController]);

  const seen: ErrorContext[] = [];
  bot.on('error', (error: ErrorContext) => {
    seen.push(error);
    throw new Error('listener boom');
  });

  await push('!폭발');
  await push('on-throw');
  await sleep(50);

  assert.deepEqual(
    seen.map((e) => `${e.event}:${e.exception.message}`),
    ['message:command boom', 'message:onMessage boom']
  );
  assert.ok(seen[0] instanceof ErrorContext);
  assert.equal((seen[0].args[0] as ChatContext).message.msg, '!폭발');
  assert.deepEqual(errorControllerCalls, [
    'message:command boom',
    'message:onMessage boom',
  ]);
  bot.stop();
});
