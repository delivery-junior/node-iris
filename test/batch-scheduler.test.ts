/**
 * BatchScheduler: 타이머를 기다리지 않고 tick() 을 직접 불러 동작을 확인합니다.
 */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { BatchScheduler, ChatContext } from '../dist';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const scheduler = BatchScheduler.getInstance();
const s: any = scheduler;
const logs: Record<string, unknown[][]> = { error: [], warn: [], info: [] };
s.logger = {
  error: (...a: unknown[]) => logs.error.push(a),
  warn: (...a: unknown[]) => logs.warn.push(a),
  info: (...a: unknown[]) => logs.info.push(a),
  debug: () => undefined,
};

beforeEach(() => {
  scheduler.stop();
  for (const id of scheduler.getAllScheduleTaskStatus().keys()) {
    scheduler.removeScheduleTask(id);
  }
  for (const id of scheduler.getAllScheduledMessageStatus().keys()) {
    scheduler.cancelScheduledMessage(id);
  }
  logs.error = [];
  logs.warn = [];
  logs.info = [];
});

test('getInstance 는 항상 같은 인스턴스', () => {
  assert.equal(BatchScheduler.getInstance(), scheduler);
});

test('간격 작업: 시간이 되면 모은 메시지를 넘기고 비운다, 비활성이면 건너뛴다', async () => {
  const got: unknown[][] = [];
  scheduler.registerScheduleTask('iv', 1000, async (contexts) => {
    got.push(contexts);
  });
  const ctx = { id: 1 } as unknown as ChatContext;
  scheduler.addContextToSchedule('iv', ctx);
  scheduler.addContextToSchedule('없는작업', ctx);
  assert.match(String(logs.warn[0][0]), /Schedule task not found: 없는작업/);

  // 아직 시간이 안 됨
  await s.tick();
  assert.equal(got.length, 0);

  const task = scheduler.getScheduleTaskStatus('iv')!;
  task.lastRun = Date.now() - 1000;
  await s.tick();
  await sleep(0);
  assert.deepEqual(got, [[ctx]]);
  assert.deepEqual(task.contexts, []);
  assert.equal(task.isRunning, false);

  scheduler.disableScheduleTask('iv');
  task.lastRun = 0;
  await s.tick();
  await sleep(0);
  assert.equal(got.length, 1);

  scheduler.enableScheduleTask('iv');
  await s.tick();
  await sleep(0);
  assert.equal(got.length, 2);

  // 없는 ID 는 조용히 무시
  scheduler.disableScheduleTask('없음');
  scheduler.enableScheduleTask('없음');
});

test('간격 작업의 예외는 로그로 남기고 다음 실행을 막지 않는다', async () => {
  let runs = 0;
  scheduler.registerScheduleTask('boom', 1, async () => {
    runs++;
    throw new Error('작업 실패');
  });
  const task = scheduler.getScheduleTaskStatus('boom')!;
  task.lastRun = 0;
  await s.tick();
  await sleep(0);
  task.lastRun = 0;
  await s.tick();
  await sleep(0);
  assert.equal(runs, 2);
  assert.equal(logs.error.length, 2);
  assert.match(String(logs.error[0][0]), /Schedule task error for boom/);
  assert.equal(task.isRunning, false);
});

test('예약 메시지: 시각이 되면 한 번만 이벤트를 내고, 1시간 지난 처리분은 정리한다', async () => {
  const fired: string[] = [];
  scheduler.onScheduledMessage((m) => fired.push(m.id));

  const now = Date.now();
  scheduler.scheduleMessage('later', '1', '나중', now + 60_000);
  scheduler.scheduleMessage('now', '1', '지금', now - 1, { k: 1 });
  scheduler.scheduleMessage('old', '1', '오래됨', now - 2 * 60 * 60 * 1000);

  await s.tick();
  assert.deepEqual(fired.sort(), ['now', 'old']);
  assert.equal(scheduler.getScheduledMessageStatus('now')!.isProcessed, true);
  assert.deepEqual(scheduler.getScheduledMessageStatus('now')!.metadata, {
    k: 1,
  });
  assert.equal(
    scheduler.getScheduledMessageStatus('later')!.isProcessed,
    false
  );
  // 1시간보다 오래된 처리 완료 메시지는 지운다
  assert.equal(scheduler.getScheduledMessageStatus('old'), undefined);

  await s.tick();
  assert.equal(fired.length, 2, '다시 내지 않음');

  assert.equal(scheduler.cancelScheduledMessage('later'), true);
  assert.equal(scheduler.cancelScheduledMessage('later'), false);
  assert.deepEqual(
    [...scheduler.getAllScheduledMessageStatus().keys()],
    ['now']
  );
});

test('예약 메시지: 리스너가 던지면 처리되지 않은 채로 남아 다음 tick 에 다시 시도한다', async () => {
  const fresh = new (BatchScheduler as any)();
  fresh.logger = s.logger;
  let fail = true;
  let calls = 0;
  fresh.onScheduledMessage(() => {
    calls++;
    if (fail) throw new Error('리스너 실패');
  });
  fresh.scheduleMessage('m', '1', 'x', Date.now() - 1);
  await fresh.tick();
  assert.equal(fresh.getScheduledMessageStatus('m').isProcessed, false);
  assert.equal(logs.error.length, 1);
  fail = false;
  await fresh.tick();
  assert.equal(fresh.getScheduledMessageStatus('m').isProcessed, true);
  assert.equal(calls, 2);
});

test('start/stop: 두 번 시작하면 경고, 실행 중 등록한 cron 은 바로 시작, 덮어쓰면 이전 cron 을 멈춘다', () => {
  scheduler.start();
  scheduler.start();
  assert.match(String(logs.warn[0][0]), /already running/);

  scheduler.registerCronTask('c', '0 0 1 1 *', async () => undefined);
  const first = scheduler.getScheduleTaskStatus('c')!.cronJob!;
  assert.equal(first.getStatus(), 'idle');

  // 같은 ID 로 다시 등록 → 이전 cron 은 멈춤
  scheduler.registerCronTask('c', '0 0 1 1 *', async () => undefined);
  assert.equal(first.getStatus(), 'stopped');
  const second = scheduler.getScheduleTaskStatus('c')!.cronJob!;

  scheduler.disableScheduleTask('c');
  assert.equal(second.getStatus(), 'stopped');
  scheduler.enableScheduleTask('c');
  assert.equal(second.getStatus(), 'idle');

  // 간격 작업으로 덮어써도 cron 은 멈춤
  scheduler.registerScheduleTask('c', 1000, async () => undefined);
  assert.equal(second.getStatus(), 'stopped');
  assert.equal(scheduler.getScheduleTaskStatus('c')!.cronJob, undefined);

  scheduler.stop();
  assert.equal(scheduler.removeScheduleTask('c'), true);
  assert.equal(scheduler.removeScheduleTask('c'), false);
});

test('runBootstrap: 하나가 실패해도 나머지를 실행한다', async () => {
  const fresh = new (BatchScheduler as any)();
  fresh.logger = s.logger;
  const order: string[] = [];
  fresh.registerBootstrapHandler(async () => {
    order.push('b');
    throw new Error('부트스트랩 실패');
  }, 5);
  fresh.registerBootstrapHandler(async () => {
    order.push('a');
  });
  fresh.registerBootstrapHandler(async () => {
    order.push('c');
  }, 5);
  await fresh.runBootstrap();
  assert.deepEqual(order, ['a', 'b', 'c']);
  assert.match(String(logs.error[0][0]), /Bootstrap handler error/);
});

test('cron 작업: 비활성이거나 이전 실행이 아직 돌고 있으면 이번 시각은 건너뛴다', async () => {
  let runs = 0;
  scheduler.registerCronTask('cron-guard', '0 0 1 1 *', async () => {
    runs++;
  });
  const task = scheduler.getScheduleTaskStatus('cron-guard')!;

  task.isRunning = true;
  await task.cronJob!.execute();
  assert.equal(runs, 0, '실행 중이면 겹쳐 실행하지 않음');

  task.isRunning = false;
  task.isActive = false;
  await task.cronJob!.execute();
  assert.equal(runs, 0, '비활성이면 실행하지 않음');

  task.isActive = true;
  await task.cronJob!.execute();
  assert.equal(runs, 1);
});

test('start(): 주기 처리(tick)가 예외를 던져도 로그만 남긴다', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  s.tick = async () => {
    throw new Error('tick 실패');
  };
  try {
    scheduler.start();
    t.mock.timers.tick(s.tickInterval);
  } finally {
    delete s.tick;
    scheduler.stop();
  }
  return new Promise<void>((resolve) =>
    setImmediate(() => {
      assert.ok(
        logs.error.some((e) => e[0] === 'Schedule tick failed:'),
        JSON.stringify(logs.error)
      );
      resolve();
    })
  );
});
