/**
 * AsyncMessageQueue: 우선순위·동시 처리 수·재시도·제한 시간·가득 찬 큐. 네트워크 요청은 하지 않습니다.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AsyncMessageQueue } from '../dist';
import { waitFor } from './fake-iris';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function quietLogger(): any {
  const warn: string[] = [];
  const error: string[] = [];
  return {
    warn: (m: string) => warn.push(m),
    error: (m: string) => error.push(m),
    info() {},
    debug() {},
    warnings: warn,
    errors: error,
  };
}

const req = (message: string): any => ({
  room: 'r',
  sender: 's',
  raw: { message },
});

test('AsyncMessageQueue: start() 전에는 쌓아 두기만 하고, 시작하면 처리한다', async () => {
  const q = new AsyncMessageQueue(quietLogger());
  const seen: string[] = [];
  q.setMessageHandler(async (data, connectionId) => {
    seen.push(`${connectionId}:${data.raw.message}`);
  });

  assert.equal(q.enqueue(req('a'), 'c1'), true);
  assert.equal(q.enqueue(req('b'), 'c2'), true);
  await sleep(10);
  assert.equal(q.size, 2);
  assert.equal(q.isEmpty, false);
  assert.deepEqual(seen, []);

  q.start();
  q.start(); // 두 번 불러도 한 번만 시작
  await waitFor(() => q.isEmpty);
  assert.deepEqual(seen, ['c1:a', 'c2:b']);
  assert.equal(q.getStats().completed, 2);
  q.stop();
});

test('AsyncMessageQueue: 우선순위 값이 작은 메시지부터, 같으면 넣은 순서대로 처리한다', async () => {
  const q = new AsyncMessageQueue(quietLogger(), { maxConcurrent: 1 });
  const seen: string[] = [];
  q.setMessageHandler(async (data) => {
    seen.push(data.raw.message);
  });
  q.enqueue(req('p5-1'), 'c', 5);
  q.enqueue(req('p0-1'), 'c', 0);
  q.enqueue(req('p5-2'), 'c', 5);
  q.enqueue(req('p1'), 'c', 1);
  q.enqueue(req('p0-2'), 'c', 0);
  q.start();
  await waitFor(() => seen.length === 5);
  assert.deepEqual(seen, ['p0-1', 'p0-2', 'p1', 'p5-1', 'p5-2']);
  q.stop();
});

test('AsyncMessageQueue: priorityEnabled:false 면 우선순위와 상관없이 넣은 순서', async () => {
  const q = new AsyncMessageQueue(quietLogger(), {
    maxConcurrent: 1,
    priorityEnabled: false,
  });
  const seen: string[] = [];
  q.setMessageHandler(async (data) => {
    seen.push(data.raw.message);
  });
  q.enqueue(req('a'), 'c', 9);
  q.enqueue(req('b'), 'c', 0);
  q.enqueue(req('c'), 'c', 5);
  q.start();
  await waitFor(() => seen.length === 3);
  assert.deepEqual(seen, ['a', 'b', 'c']);
  q.stop();
});

test('AsyncMessageQueue: 동시에 처리하는 메시지 수는 maxConcurrent 를 넘지 않는다', async () => {
  const q = new AsyncMessageQueue(quietLogger(), { maxConcurrent: 3 });
  let running = 0;
  let peak = 0;
  let done = 0;
  q.setMessageHandler(async () => {
    running++;
    peak = Math.max(peak, running);
    await sleep(15);
    running--;
    done++;
  });
  q.start();
  for (let i = 0; i < 10; i++) q.enqueue(req(String(i)), 'c');
  assert.ok(q.processingCount <= 3);
  await waitFor(() => done === 10);
  assert.equal(peak, 3);
  await waitFor(() => q.isEmpty);
  const stats = q.getStats();
  assert.equal(stats.completed, 10);
  assert.ok(stats.avgProcessingTime >= 10);
  q.stop();
});

test('AsyncMessageQueue: 큐가 가득 차면 새 메시지는 버리고 dropped 를 센다', () => {
  const logger = quietLogger();
  const q = new AsyncMessageQueue(logger, { maxQueueSize: 2 });
  assert.equal(q.enqueue(req('1'), 'c'), true);
  assert.equal(q.enqueue(req('2'), 'c'), true);
  assert.equal(q.enqueue(req('3'), 'c'), false);
  assert.equal(q.getStats().dropped, 1);
  assert.equal(q.getStats().queued, 2);
  assert.ok(logger.warnings.includes('Message queue full, dropping message'));

  q.clear();
  assert.equal(q.size, 0);
  assert.equal(q.isEmpty, true);
  assert.equal(q.enqueue(req('4'), 'c'), true);
});

test('AsyncMessageQueue: 실패한 메시지는 maxRetries 번까지 다시 처리한다', async () => {
  const q = new AsyncMessageQueue(quietLogger(), {
    maxRetries: 3,
    retryDelay: 1,
  });
  let calls = 0;
  q.setMessageHandler(async () => {
    calls++;
    if (calls < 3) throw new Error('일시적 오류');
  });
  q.start();
  q.enqueue(req('x'), 'c');
  await waitFor(() => q.getStats().completed === 1);
  assert.equal(calls, 3);
  assert.equal(q.getStats().failed, 0);
  q.stop();
});

test('AsyncMessageQueue: 재시도를 모두 실패하면 failed 로 센다 (예외 아닌 값도)', async () => {
  const logger = quietLogger();
  const q = new AsyncMessageQueue(logger, { maxRetries: 2, retryDelay: 1 });
  let calls = 0;
  q.setMessageHandler(async () => {
    calls++;
    throw 'string error';
  });
  q.start();
  q.enqueue(req('x'), 'c');
  await waitFor(() => q.getStats().failed === 1);
  assert.equal(calls, 3, '첫 시도 + 재시도 2번');
  assert.equal(q.getStats().completed, 0);
  assert.ok(
    logger.errors.includes('Message processing failed after max retries')
  );
  q.stop();
});

test('AsyncMessageQueue: processingTimeout 을 넘기면 실패로 처리한다', async () => {
  const q = new AsyncMessageQueue(quietLogger(), {
    maxRetries: 0,
    processingTimeout: 20,
  });
  q.setMessageHandler(() => new Promise<void>((r) => setTimeout(r, 200)));
  q.start();
  q.enqueue(req('slow'), 'c');
  await waitFor(() => q.getStats().failed === 1);
  q.stop();
});

test('AsyncMessageQueue: 멈춘 뒤 재시도할 메시지는 큐에 되돌리지 않는다', async () => {
  const q = new AsyncMessageQueue(quietLogger(), {
    maxRetries: 1,
    retryDelay: 30,
  });
  let calls = 0;
  q.setMessageHandler(async () => {
    calls++;
    throw new Error('fail');
  });
  q.start();
  q.enqueue(req('x'), 'c');
  await waitFor(() => calls === 1);
  q.stop();
  await sleep(60);
  assert.equal(calls, 1);
  assert.equal(q.size, 0);
});

test('AsyncMessageQueue: 핸들러가 없으면 경고만 남기고 넘어간다', async () => {
  const logger = quietLogger();
  const q = new AsyncMessageQueue(logger);
  q.start();
  q.enqueue(req('x'), 'c');
  await waitFor(() => q.isEmpty);
  assert.ok(logger.warnings.includes('No message handler set'));
  assert.deepEqual(q.getStats(), {
    queued: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    dropped: 0,
    avgProcessingTime: 0,
  });
  q.stop();
});

test('AsyncMessageQueue: 처리 중 로그 기록까지 실패해도 큐는 멈추지 않고 오류를 남긴다', async () => {
  const logger = quietLogger();
  // 실패 메시지를 남기는 warn 자체가 예외를 던지는 로거
  logger.warn = () => {
    throw new Error('로그 실패');
  };
  const q = new AsyncMessageQueue(logger, { maxRetries: 1, retryDelay: 1 });
  const seen: string[] = [];
  q.setMessageHandler(async (data) => {
    seen.push(data.raw.message);
    if (data.raw.message === 'bad') throw new Error('처리 실패');
  });
  q.start();
  q.enqueue(req('bad'), 'c');
  q.enqueue(req('good'), 'c');
  await waitFor(() => seen.includes('good') && logger.errors.length > 0);
  assert.ok(logger.errors.includes('Message processing failed:'));
  q.stop();
});

test('AsyncMessageQueue: 큐 처리 루프가 예외를 던져도 처리되지 않은 거부로 남기지 않는다', async () => {
  const logger = quietLogger();
  const q = new AsyncMessageQueue(logger);
  (q as any).processQueue = async () => {
    throw new Error('루프 실패');
  };
  q.start();
  q.enqueue(req('x'), 'c');
  await waitFor(() => logger.errors.length > 0);
  assert.ok(
    logger.errors.every((e: string) => e === 'Message queue processing failed:')
  );
  q.stop();
});
