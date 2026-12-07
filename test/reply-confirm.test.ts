/**
 * 보낸 결과 확인 (Iris-EX `ex_request_id` → `GET /ex/reply/{id}`)과 `getSendHealth()` (`/ex/info` 의 `send`).
 * 127.0.0.1 의 가짜 Iris 만 씁니다. 실제 Iris·카카오톡에는 연결하지 않습니다. (모든 ID 는 임의의 예시 값입니다.)
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { Bot, IrisAPI, IrisApiError, IrisReplyError, Logger } from '../dist';
import { cleanupAll, FakeIris, startFakeIris } from './fake-iris';

const TOKEN = 'example-token-0123456789abcdef';
const ID = '5f0c0000-0000-4000-8000-000000000001';

afterEach(async () => {
  await cleanupAll();
});

/** 답장 실패 로그가 테스트 출력에 섞이지 않게 */
function quiet(api: IrisAPI): IrisAPI {
  const logger = new Logger('test');
  logger.error = () => undefined;
  (api as any).logger = logger;
  return api;
}

/**
 * `/reply` 는 `ex_request_id` 를 붙여 답하고, `/ex/reply/{id}` 는 states 를 차례로 돌려줌
 * (마지막 값은 계속 반복). 각 값은 응답 본문, 또는 `{ status, body }`.
 */
async function exIris(
  states: Array<Record<string, any> | { status: number; body: any }>,
  replyBody: Record<string, any> = {
    success: true,
    message: 'Enqueued',
    ex_request_id: ID,
  }
): Promise<{ iris: FakeIris; api: IrisAPI; polls: () => number }> {
  const iris = await startFakeIris({ token: TOKEN });
  iris.routes.set('POST /reply', () => ({ body: replyBody }));
  let index = 0;
  iris.routes.set(`GET /ex/reply/${ID}`, () => {
    const state = states[Math.min(index++, states.length - 1)];
    return 'status' in state && typeof state.status === 'number'
      ? { status: state.status, body: state.body }
      : { body: state };
  });
  const api = quiet(new IrisAPI(`http://${iris.address}`, { token: TOKEN }));
  const polls = () =>
    iris.requests.filter((r) => r.path === `/ex/reply/${ID}`).length;
  return { iris, api, polls };
}

const pending = { id: ID, type: 'text', room: '100', state: 'pending' };
const delivered = {
  ...pending,
  state: 'delivered',
  log_id: '3712345678901234567',
  resolved_at_ms: 1796551234400,
};

test('confirm 을 주지 않으면 이전과 같이 /reply 응답을 그대로 돌려주고 결과를 조회하지 않는다', async () => {
  const { api, polls } = await exIris([delivered]);
  assert.deepEqual(await api.reply('100', 'hi'), {
    success: true,
    message: 'Enqueued',
    ex_request_id: ID,
  });
  assert.deepEqual(
    await api.reply('100', 'hi', null, { confirm: false }),
    await api.reply('100', 'hi')
  );
  assert.equal(polls(), 0);
});

test('confirm: pending 이 delivered 가 될 때까지 토큰을 붙여 조회하고 logId 를 돌려준다', async () => {
  const { iris, api, polls } = await exIris([pending, pending, delivered]);
  const res = await api.reply('100', 'hi', '55', {
    confirm: true,
    pollIntervalMs: 100,
  });
  assert.equal(res.confirmed, 'delivered');
  assert.equal(res.logId, '3712345678901234567');
  assert.equal(res.success, true);
  assert.equal(res.ex_request_id, ID);
  assert.deepEqual(res.replyStatus, delivered);
  assert.equal(polls(), 3);
  for (const r of iris.requests) {
    assert.equal(r.headers.authorization, `Bearer ${TOKEN}`);
  }
  // 보낸 것은 한 번뿐
  const posts = iris.requests.filter((r) => r.path === '/reply');
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].body, {
    type: 'text',
    room: '100',
    data: 'hi',
    threadId: '55',
  });
});

test('confirm: delivered 인데 log_id 가 없으면 logId 는 null', async () => {
  const { api } = await exIris([{ ...pending, state: 'delivered' }]);
  const res = await api.reply('100', 'hi', null, {
    confirm: true,
    pollIntervalMs: 100,
  });
  assert.equal(res.confirmed, 'delivered');
  assert.equal(res.logId, null);
});

test('confirm: failed 면 IrisReplyError(state=failed, reason) 를 던진다', async () => {
  const failed = {
    ...pending,
    state: 'failed',
    error: 'notification reply service refused',
  };
  const { api } = await exIris([failed]);
  await assert.rejects(
    api.reply('100', 'hi', null, { confirm: true, pollIntervalMs: 100 }),
    (error: any) => {
      assert.ok(error instanceof IrisReplyError);
      assert.ok(error instanceof Error);
      assert.equal(error.name, 'IrisReplyError');
      assert.equal(error.state, 'failed');
      assert.equal(error.reason, 'notification reply service refused');
      assert.equal(error.requestId, ID);
      assert.deepEqual(error.replyStatus, failed);
      assert.match(error.message, /failed: notification reply service refused/);
      assert.ok(error.message.includes(ID));
      return true;
    }
  );

  // 이유가 없는 failed
  const bare = await exIris([{ ...pending, state: 'failed' }]);
  await assert.rejects(
    bare.api.reply('100', 'hi', null, { confirm: true, pollIntervalMs: 100 }),
    (error: any) => {
      assert.equal(error.reason, null);
      assert.equal(error.message, `Iris reply failed (request ${ID})`);
      return true;
    }
  );
});

test('confirm: 서버가 timeout 이라 하면 기본은 던지고, throwOnTimeout: false 면 돌려준다', async () => {
  const timedOut = {
    ...pending,
    state: 'timeout',
    error: 'no confirming row within 10000ms',
  };
  const { api } = await exIris([pending, timedOut]);
  await assert.rejects(
    api.reply('100', 'hi', null, { confirm: true, pollIntervalMs: 100 }),
    (error: any) => {
      assert.ok(error instanceof IrisReplyError);
      assert.equal(error.state, 'timeout');
      assert.equal(error.reason, 'no confirming row within 10000ms');
      assert.match(error.message, /not confirmed \(timeout\)/);
      return true;
    }
  );

  const res = await api.reply('100', 'hi', null, {
    confirm: true,
    pollIntervalMs: 100,
    throwOnTimeout: false,
  });
  assert.equal(res.confirmed, 'timeout');
  assert.deepEqual(res.replyStatus, timedOut);
  assert.equal(res.logId, undefined);

  // 이유가 없는 timeout
  const bare = await exIris([{ ...pending, state: 'timeout' }]);
  await assert.rejects(
    bare.api.reply('100', 'hi', null, { confirm: true, pollIntervalMs: 100 }),
    (error: any) => error.reason === null
  );
});

test('confirm: timeoutMs 안에 pending 이 끝나지 않으면 timeout (조회는 시간 안에서만)', async () => {
  const { api, polls } = await exIris([pending]);
  const started = Date.now();
  await assert.rejects(
    api.reply('100', 'hi', null, {
      confirm: true,
      timeoutMs: 350,
      pollIntervalMs: 100,
    }),
    (error: any) => {
      assert.ok(error instanceof IrisReplyError);
      assert.equal(error.state, 'timeout');
      assert.equal(error.reason, 'still pending after 350ms');
      assert.equal(error.replyStatus?.state, 'pending');
      return true;
    }
  );
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 340, `시간을 다 기다림 (${elapsed}ms)`);
  assert.ok(elapsed < 2000, `시간이 지나면 멈춤 (${elapsed}ms)`);
  assert.ok(polls() >= 2 && polls() <= 5, `조회 ${polls()}번`);

  const res = await api.reply('100', 'hi', null, {
    confirm: true,
    timeoutMs: 150,
    pollIntervalMs: 100,
    throwOnTimeout: false,
  });
  assert.equal(res.confirmed, 'timeout');
  assert.equal(res.replyStatus.state, 'pending');
});

test('confirm: 조회 간격은 최소 100ms, 이상한 timeoutMs·pollIntervalMs 는 기본값', async () => {
  const { api, polls } = await exIris([pending, delivered]);
  const started = Date.now();
  const res = await api.reply('100', 'hi', null, {
    confirm: true,
    pollIntervalMs: 1,
    timeoutMs: Number.NaN,
  });
  assert.equal(res.confirmed, 'delivered');
  assert.equal(polls(), 2);
  assert.ok(Date.now() - started >= 190, '간격 1ms 는 100ms 로 올림');

  const other = await exIris([delivered]);
  const res2 = await other.api.reply('100', 'hi', null, {
    confirm: true,
    pollIntervalMs: -5,
    timeoutMs: -1,
  });
  assert.equal(res2.confirmed, 'delivered');
});

test('confirm: ex_request_id 가 없으면(upstream Iris) unsupported 로 돌려주고 조회하지 않는다', async () => {
  const { api, polls } = await exIris([delivered], {
    success: true,
    message: 'Enqueued',
  });
  assert.deepEqual(await api.reply('100', 'hi', null, { confirm: true }), {
    success: true,
    message: 'Enqueued',
    confirmed: 'unsupported',
  });
  assert.equal(polls(), 0);

  // 문자열이 아니거나 빈 ID, 객체가 아닌 응답
  for (const body of [{ ex_request_id: 42 }, { ex_request_id: '' }]) {
    const other = await exIris([delivered], { success: true, ...body });
    const res = await other.api.reply('100', 'hi', null, { confirm: true });
    assert.equal(res.confirmed, 'unsupported');
    assert.equal(other.polls(), 0);
  }
  const iris = await startFakeIris();
  iris.routes.set('POST /reply', () => ({ raw: '' }));
  const api2 = new IrisAPI(`http://${iris.address}`);
  assert.deepEqual(await api2.reply('100', 'hi', null, { confirm: true }), {
    confirmed: 'unsupported',
  });
});

test('confirm: 서버가 요청을 모르면(404) unknown, 모르는 상태 값도 unknown', async () => {
  const { api } = await exIris([
    pending,
    {
      status: 404,
      body: { status: false, message: 'unknown or expired request id' },
    },
  ]);
  const res = await api.reply('100', 'hi', null, {
    confirm: true,
    pollIntervalMs: 100,
  });
  assert.equal(res.confirmed, 'unknown');
  assert.equal(res.success, true);

  const odd = await exIris([{ ...pending, state: 'cancelled' }]);
  const res2 = await odd.api.reply('100', 'hi', null, {
    confirm: true,
    pollIntervalMs: 100,
  });
  assert.equal(res2.confirmed, 'unknown');
  assert.equal(res2.replyStatus.state, 'cancelled');
});

test('confirm: 결과 조회의 401·서버 오류는 그대로 던진다', async () => {
  const { api } = await exIris([
    { status: 401, body: { status: false, message: 'unauthorized' } },
  ]);
  await assert.rejects(
    api.reply('100', 'hi', null, { confirm: true, pollIntervalMs: 100 }),
    (error: any) => {
      assert.ok(error instanceof IrisApiError);
      assert.equal(error.status, 401);
      assert.match(error.message, /Iris token rejected/);
      return true;
    }
  );
  const broken = await exIris([
    { status: 500, body: { status: false, message: 'boom' } },
  ]);
  await assert.rejects(
    broken.api.reply('100', 'hi', null, { confirm: true, pollIntervalMs: 100 }),
    /boom/
  );
});

test('confirm: 미디어·파일·주소 이미지 답장도 같은 옵션으로 확인한다', async () => {
  const { api } = await exIris([{ ...delivered, type: 'image' }]);
  const opts = { confirm: true, pollIntervalMs: 100 } as const;
  assert.equal(
    (await api.replyMedia('100', Buffer.from('img'), null, opts)).confirmed,
    'delivered'
  );
  assert.equal(
    (
      await api.replyFile(
        '100',
        { name: 'a.txt', data: Buffer.from('a') },
        'file',
        null,
        opts
      )
    ).confirmed,
    'delivered'
  );
  // 내려받기는 흉내만 냄 (주소로 요청하지 않음)
  const url = 'https://example.com/a.png';
  (api as any).downloadImage = async () => Buffer.from('png');
  assert.equal(
    (await api.replyImageUrl('100', url, null, opts)).confirmed,
    'delivered'
  );
  assert.equal(
    (await api.replyImageUrls('100', [url, url], null, opts)).confirmed,
    'delivered'
  );
  // confirm 없이 부르면 그대로
  assert.equal(
    (await api.replyMedia('100', Buffer.from('img'))).confirmed,
    undefined
  );
});

test('getReplyStatus: /ex/reply/{id} 를 돌려주고, 모르는 ID(404)나 다른 모양의 응답이면 null', async () => {
  const { iris, api } = await exIris([delivered]);
  assert.deepEqual(await api.getReplyStatus(ID), delivered);
  iris.routes.set('GET /ex/reply/a%2Fb', () => ({ body: delivered }));
  assert.deepEqual(await api.getReplyStatus('a/b'), delivered, '경로 인코딩');
  assert.equal(
    await api.getReplyStatus('missing'),
    null,
    '라우트 없음 → 기본 응답'
  );
  iris.routes.set('GET /ex/reply/gone', () => ({
    status: 404,
    body: { status: false, message: 'unknown or expired request id' },
  }));
  assert.equal(await api.getReplyStatus('gone'), null);
  iris.routes.set('GET /ex/reply/empty', () => ({ raw: '' }));
  assert.equal(await api.getReplyStatus('empty'), null);
});

// ---------------------------------------------------------------------------
// getSendHealth
// ---------------------------------------------------------------------------

const send = {
  confirm_timeout_ms: 10000,
  queue_timeout_ms: 60000,
  degraded_after: 3,
  queue_length: 0,
  text: {
    status: 'ok',
    pending: 0,
    consecutive_timeouts: 0,
    consecutive_failures: 0,
    delivered: 812,
    timeouts: 1,
    failures: 0,
  },
  media: {
    status: 'ok',
    pending: 0,
    consecutive_timeouts: 0,
    consecutive_failures: 0,
    delivered: 12,
    timeouts: 0,
    failures: 0,
  },
  unattributed_failures: 0,
};

test('getSendHealth: /ex/info 의 send 로 ok·degraded 를 알려 준다', async () => {
  const iris = await startFakeIris({ token: TOKEN });
  let info: any = { name: 'Iris-EX', version: '0.1.0', send };
  iris.routes.set('GET /ex/info', () => ({ body: info }));
  const api = new IrisAPI(`http://${iris.address}`, { token: TOKEN });

  assert.deepEqual(await api.getSendHealth(), {
    supported: true,
    status: 'ok',
    text: send.text,
    media: send.media,
    send,
  });

  info = {
    name: 'Iris-EX',
    send: {
      ...send,
      text: { ...send.text, status: 'degraded', consecutive_timeouts: 3 },
    },
  };
  const health = await api.getSendHealth();
  assert.equal(health.status, 'degraded');
  assert.equal(health.text?.consecutive_timeouts, 3);
  assert.equal(health.media?.status, 'ok');

  // 한쪽만 있어도 판단함
  info = {
    name: 'Iris-EX',
    send: { media: { ...send.media, status: 'degraded' } },
  };
  const mediaOnly = await api.getSendHealth();
  assert.equal(mediaOnly.status, 'degraded');
  assert.equal(mediaOnly.text, null);

  const bot = new Bot('HealthBot', iris.address, {
    token: TOKEN,
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  assert.equal((await bot.getSendHealth()).status, 'degraded');
  bot.stop();
});

test('getSendHealth: upstream Iris·send 가 없는 Iris-EX 면 supported: false, status: unknown', async () => {
  const iris = await startFakeIris();
  const api = new IrisAPI(`http://${iris.address}`);
  const unsupported = {
    supported: false,
    status: 'unknown',
    text: null,
    media: null,
    send: null,
  };

  iris.routes.set('GET /ex/info', () => ({
    status: 404,
    raw: 'Not Found',
  }));
  assert.deepEqual(await api.getSendHealth(), unsupported);

  iris.routes.set('GET /ex/info', () => ({ body: { name: 'Iris-EX' } }));
  assert.deepEqual(await api.getSendHealth(), unsupported);

  iris.routes.set('GET /ex/info', () => ({
    body: { name: 'Iris-EX', send: null },
  }));
  assert.deepEqual(await api.getSendHealth(), unsupported);

  iris.routes.set('GET /ex/info', () => ({
    body: { name: 'Iris-EX', send: { text: 'ok', media: { pending: 0 } } },
  }));
  assert.deepEqual(await api.getSendHealth(), {
    ...unsupported,
    send: { text: 'ok', media: { pending: 0 } },
  });

  // 보낸 토큰이 거절되면 getServerInfo 와 같이 던짐
  const ex = await startFakeIris({ token: TOKEN });
  const wrong = new IrisAPI(`http://${ex.address}`, { token: 'wrong-token' });
  await assert.rejects(wrong.getSendHealth(), /Iris token rejected/);
});
