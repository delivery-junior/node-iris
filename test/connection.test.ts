/**
 * ConnectionManager / MultiConnectionManager: 127.0.0.1 의 가짜 Iris 서버(HTTP + WebSocket)로
 * 연결·재연결·연결 확인(ping)·메시지 전달을 확인합니다. 외부 네트워크에는 연결하지 않습니다.
 */
import assert from 'node:assert/strict';
import net from 'node:net';
import { afterEach, test } from 'node:test';
import { IrisAPI, MultiConnectionManager } from '../dist';
import { ConnectionManager } from '../dist/services/bot/ConnectionManager';
import {
  chatFrame,
  cleanupAll,
  freePort,
  startFakeIris,
  track,
  waitFor,
} from './fake-iris';

// 단언이 실패해도 서버·연결이 남아 테스트 프로세스가 멈추지 않도록
afterEach(cleanupAll);

/** 로그를 출력하지 않고 기록만 하는 로거 */
function quietLogger() {
  const lines: Record<'debug' | 'info' | 'warn' | 'error', string[]> = {
    debug: [],
    info: [],
    warn: [],
    error: [],
  };
  const logger: any = {
    lines,
    debug: (m: string) => lines.debug.push(String(m)),
    info: (m: string) => lines.info.push(String(m)),
    warn: (m: string) => lines.warn.push(String(m)),
    error: (m: string) => lines.error.push(String(m)),
  };
  return logger;
}

// ---------------------------------------------------------------------------
// ConnectionManager (단일 연결)
// ---------------------------------------------------------------------------

test('ConnectionManager: 연결되면 봇 ID 를 받고, 채팅 프레임만 핸들러로 넘긴다', async () => {
  const iris = await startFakeIris({ botId: '12345678901234567890' });
  const logger = quietLogger();
  const cm = track(
    new ConnectionManager(
      iris.address,
      new IrisAPI(`http://${iris.address}`),
      logger
    )
  );
  const received: any[] = [];
  cm.setMessageHandler(async (req) => {
    received.push(req);
    if (req.raw.message === 'fail') throw new Error('handler failed');
  });

  const running = cm.connectWithRetry();
  await waitFor(() => iris.sockets.size === 1, 3000, 'ws connection');
  await waitFor(() => cm.getBotId() !== undefined, 3000, 'bot id');
  // 64비트 ID 는 문자열로 정밀도 그대로
  assert.equal(cm.getBotId(), '12345678901234567890');

  iris.broadcast({ success: true, message: 'status' }); // 채팅 이벤트 아님
  iris.broadcast('not json at all {');
  iris.broadcast(chatFrame('안녕', { id: '1' }));
  iris.broadcast(chatFrame('fail', { id: '2' }));
  await waitFor(() => received.length === 2, 3000, 'frames');

  assert.equal(received[0].raw.message, '안녕');
  assert.equal(received[0].room, 'Test Room');
  assert.equal(received[0].json, undefined, 'json 은 raw 로 옮겨진다');
  await waitFor(() => logger.lines.error.length > 0, 3000, 'error log');
  assert.ok(logger.lines.error.some((l: string) => l.includes('processing')));

  cm.close();
  await running; // close() 하면 재연결하지 않고 끝난다
  assert.equal(iris.connections, 1);
  await iris.close();
});

test('ConnectionManager: 서버가 끊으면 다시 연결하고 계속 메시지를 받는다', async () => {
  const iris = await startFakeIris();
  const cm = track(
    new ConnectionManager(
      iris.address,
      new IrisAPI(`http://${iris.address}`),
      quietLogger(),
      { initialReconnectDelay: 20, maxReconnectDelay: 40, heartbeatInterval: 0 }
    )
  );
  const received: string[] = [];
  cm.setMessageHandler(async (req) => {
    received.push(req.raw.message);
  });

  const running = cm.connectWithRetry();
  await waitFor(() => iris.sockets.size === 1);
  iris.broadcast(chatFrame('첫 연결'));
  await waitFor(() => received.length === 1);

  iris.dropAll();
  await waitFor(() => iris.connections === 2, 3000, 'reconnect');
  await waitFor(() => iris.sockets.size === 1);
  iris.broadcast(chatFrame('다시 연결'));
  await waitFor(() => received.length === 2);
  assert.deepEqual(received, ['첫 연결', '다시 연결']);

  cm.close();
  await running;
  await iris.close();
});

test('ConnectionManager: maxReconnectAttempts 를 넘기면 마지막 오류를 던진다', async () => {
  const port = await freePort(); // 아무도 듣지 않는 포트
  const address = `127.0.0.1:${port}`;
  const logger = quietLogger();
  const cm = track(
    new ConnectionManager(address, new IrisAPI(`http://${address}`), logger, {
      maxReconnectAttempts: 2,
      initialReconnectDelay: 5,
    })
  );

  await assert.rejects(cm.connectWithRetry(), /ECONNREFUSED/);
  // 첫 시도 + 재시도 2번 = 3번 실패를 기록하고, 대기 시간은 두 배씩 늘어난다
  assert.equal(
    logger.lines.error.filter((l: string) => l === 'Connection error').length,
    3
  );
  assert.deepEqual(
    logger.lines.info.filter((l: string) => l.startsWith('Reconnecting in')),
    ['Reconnecting in 5ms...', 'Reconnecting in 10ms...']
  );
  assert.ok(
    logger.lines.error.includes('Maximum reconnect attempts reached. Stopping.')
  );
});

test('ConnectionManager: 봇 정보(/config) 조회에 실패하면 연결 실패로 보고 다시 시도한다', async () => {
  const iris = await startFakeIris({ botId: 7 });
  let configCalls = 0;
  iris.routes.set('GET /config', () => {
    configCalls++;
    return configCalls === 1
      ? { status: 500, body: { message: 'not ready' } }
      : { body: { bot_id: 7 } };
  });
  const cm = track(
    new ConnectionManager(
      iris.address,
      new IrisAPI(`http://${iris.address}`),
      quietLogger(),
      { initialReconnectDelay: 10, heartbeatInterval: 0 }
    )
  );

  const running = cm.connectWithRetry();
  await waitFor(() => cm.getBotId() === '7', 3000, 'bot id');
  assert.equal(configCalls, 2);
  assert.equal(iris.connections, 2, '실패한 첫 소켓은 끊고 새로 연결');
  await waitFor(() => iris.sockets.size === 1, 3000, 'old socket closed');

  cm.close();
  await running;
  await iris.close();
});

test('ConnectionManager: 업그레이드 응답이 없으면 connectionTimeout 뒤 실패한다', async () => {
  // TCP 연결은 받지만 아무 응답도 하지 않는 서버
  const sockets = new Set<net.Socket>();
  const server = net.createServer((s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const address = `127.0.0.1:${(server.address() as net.AddressInfo).port}`;
  const cm = track(
    new ConnectionManager(
      address,
      new IrisAPI(`http://${address}`),
      quietLogger(),
      {
        maxReconnectAttempts: 1,
        initialReconnectDelay: 1,
        connectionTimeout: 50,
      }
    )
  );

  const started = Date.now();
  await assert.rejects(cm.connectWithRetry(), /Connection timed out/);
  assert.ok(Date.now() - started >= 100, '두 번 모두 제한 시간까지 기다림');

  for (const s of sockets) s.destroy();
  await new Promise<void>((r) => server.close(() => r()));
});

test('ConnectionManager: 재연결 대기 중 close() 하면 바로 끝난다', async () => {
  const port = await freePort();
  const address = `127.0.0.1:${port}`;
  const logger = quietLogger();
  const cm = track(
    new ConnectionManager(address, new IrisAPI(`http://${address}`), logger, {
      initialReconnectDelay: 60_000,
    })
  );

  const running = cm.connectWithRetry();
  await waitFor(() =>
    logger.lines.info.some((l: string) => l.startsWith('Reconnecting in'))
  );
  const started = Date.now();
  cm.close();
  await running;
  assert.ok(Date.now() - started < 1000, '60초를 기다리지 않음');
});

test('ConnectionManager: ping 에 응답이 없으면 끊고 다시 연결한다', async () => {
  const iris = await startFakeIris({ autoPong: false });
  const logger = quietLogger();
  const cm = track(
    new ConnectionManager(
      iris.address,
      new IrisAPI(`http://${iris.address}`),
      logger,
      { heartbeatInterval: 30, initialReconnectDelay: 10 }
    )
  );

  const running = cm.connectWithRetry();
  await waitFor(() => iris.connections >= 2, 3000, 'reconnect after timeout');
  assert.ok(
    logger.lines.warn.includes(
      'No heartbeat response from Iris. Reconnecting...'
    )
  );

  cm.close();
  await running;
  await iris.close();
});

test('ConnectionManager: ping 에 응답하면 연결을 유지한다', async () => {
  const iris = await startFakeIris();
  const cm = track(
    new ConnectionManager(
      iris.address,
      new IrisAPI(`http://${iris.address}`),
      quietLogger(),
      { heartbeatInterval: 20 }
    )
  );
  const running = cm.connectWithRetry();
  await waitFor(() => iris.sockets.size === 1);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(iris.connections, 1);
  cm.close();
  await running;
  await iris.close();
});

test('ConnectionManager.initializeBotInfo: 성공하면 봇 ID 를, 실패하면 예외를 던진다', async () => {
  const iris = await startFakeIris({ botId: 42 });
  const ok = track(
    new ConnectionManager(
      iris.address,
      new IrisAPI(`http://${iris.address}`),
      quietLogger()
    )
  );
  await ok.initializeBotInfo();
  assert.equal(ok.getBotId(), '42');

  iris.routes.set('GET /config', () => ({
    status: 503,
    body: { message: 'down' },
  }));
  const logger = quietLogger();
  const bad = track(
    new ConnectionManager(
      iris.address,
      new IrisAPI(`http://${iris.address}`),
      logger
    )
  );
  await assert.rejects(bad.initializeBotInfo(), /down/);
  assert.equal(bad.getBotId(), undefined);
  assert.ok(logger.lines.error.includes('Failed to get bot info:'));
  await iris.close();
});

// ---------------------------------------------------------------------------
// MultiConnectionManager (여러 Iris 서버)
// ---------------------------------------------------------------------------

test('MultiConnectionManager: 연결마다 봇 ID·API 를 따로 두고, 메시지에 연결 ID 를 붙인다', async () => {
  const a = await startFakeIris({ botId: 1 });
  const b = await startFakeIris({ botId: 2 });
  const mcm = track(
    new MultiConnectionManager(quietLogger(), {
      healthCheckInterval: 60_000,
    })
  );
  mcm.addConnections([
    { id: 'a', url: `http://${a.address}/` },
    { id: 'b', url: `ws://${b.address}` },
    { id: 'off', url: '127.0.0.1:1', enabled: false },
  ]);
  assert.equal(mcm.getConnectionStates().size, 2, 'enabled:false 는 제외');
  assert.equal(mcm.getConnectionStates().get('a')!.url, a.address);
  assert.equal(mcm.getBotId(), undefined);

  const received: Array<[string, string, string]> = [];
  mcm.setMessageHandler(async (req, connectionId) => {
    received.push([connectionId, (req as any)._connectionId, req.raw.message]);
  });

  await mcm.connectAll();
  assert.equal(mcm.getBotId('a'), '1');
  assert.equal(mcm.getBotId('b'), '2');
  assert.equal(mcm.getBotId(), '1');
  assert.equal(mcm.getBotId('none'), undefined);
  assert.ok(mcm.getApi('b') instanceof IrisAPI);
  assert.notEqual(mcm.getApi('a'), mcm.getApi('b'));
  assert.equal(mcm.getApi(), mcm.getApi('a'));

  a.broadcast(chatFrame('from-a'));
  b.broadcast(chatFrame('from-b'));
  b.broadcast({ success: true }); // 채팅 이벤트가 아니면 세지 않음
  b.broadcast('{broken');
  await waitFor(() => received.length === 2);
  assert.deepEqual(received.sort(), [
    ['a', 'a', 'from-a'],
    ['b', 'b', 'from-b'],
  ]);

  const stats = mcm.getStats();
  assert.deepEqual(stats, {
    total: 2,
    connected: 2,
    disconnected: 0,
    error: 0,
    totalMessages: 2,
  });

  mcm.close();
  assert.equal(mcm.getStats().disconnected, 2);
  await a.close();
  await b.close();
});

test('MultiConnectionManager: 핸들러 예외는 로그로 남기고 다음 메시지는 계속 받는다', async () => {
  const iris = await startFakeIris();
  const logger = quietLogger();
  const mcm = track(
    new MultiConnectionManager(logger, {
      healthCheckInterval: 60_000,
    })
  );
  mcm.addConnection({ id: 'x', url: iris.address });
  let calls = 0;
  mcm.setMessageHandler(async () => {
    calls++;
    if (calls === 1) throw new Error('boom');
  });
  await mcm.connectAll();
  iris.broadcast(chatFrame('1'));
  iris.broadcast(chatFrame('2'));
  await waitFor(() => calls === 2);
  await waitFor(() =>
    logger.lines.error.includes('Error processing message from x:')
  );
  mcm.close();
  await iris.close();
});

test('MultiConnectionManager: 끊긴 연결은 혼자 다시 연결되고 다른 연결에는 영향이 없다', async () => {
  const a = await startFakeIris();
  const b = await startFakeIris();
  const mcm = track(
    new MultiConnectionManager(quietLogger(), {
      initialReconnectDelay: 10,
      healthCheckInterval: 60_000,
    })
  );
  mcm.addConnection({ id: 'a', url: a.address });
  mcm.addConnection({ id: 'b', url: b.address });
  const received: string[] = [];
  mcm.setMessageHandler(async (req, id) => {
    received.push(`${id}:${req.raw.message}`);
  });
  await mcm.connectAll();

  a.dropAll();
  await waitFor(() => a.connections === 2, 3000, 'a reconnect');
  await waitFor(
    () => mcm.getConnectionStates().get('a')!.status === 'connected'
  );
  assert.equal(b.connections, 1);
  a.broadcast(chatFrame('again'));
  await waitFor(() => received.length === 1);
  assert.deepEqual(received, ['a:again']);
  assert.ok(
    mcm.getConnectionStates().get('a')!.lastConnectedAt instanceof Date
  );

  mcm.close();
  await a.close();
  await b.close();
});

test('MultiConnectionManager: 첫 시도가 실패해도 connectAll 은 돌아오고, 헬스 체크가 다시 연결한다', async () => {
  const iris = await startFakeIris({ botId: 5 });
  let ready = false;
  iris.routes.set('GET /config', () =>
    ready ? { body: { bot_id: 5 } } : { status: 500, body: { error: 'boot' } }
  );
  const logger = quietLogger();
  const mcm = track(
    new MultiConnectionManager(logger, {
      maxReconnectAttempts: 1,
      initialReconnectDelay: 5,
      healthCheckInterval: 40,
    })
  );
  mcm.addConnection({ id: 'only', url: iris.address });

  await mcm.connectAll();
  const state = mcm.getConnectionStates().get('only')!;
  assert.ok(['error', 'connecting'].includes(state.status));
  assert.match(String(state.lastError?.message), /boot/);
  assert.equal(mcm.getApi(), mcm.getApi('only'), '연결된 것이 없으면 첫 API');

  // 재시도 한도를 넘기면 루프가 끝나고 disconnected 로 남는다
  await waitFor(() =>
    logger.lines.error.some((l: string) =>
      l.startsWith('Max reconnect attempts reached for only')
    )
  );

  ready = true;
  await waitFor(() => mcm.getBotId('only') === '5', 3000, 'health check');
  await waitFor(() => state.status === 'connected');
  assert.ok(
    logger.lines.info.includes('Health check: Attempting to reconnect only')
  );
  mcm.close();
  await iris.close();
});

test('MultiConnectionManager: 헬스 체크 ping 에 응답이 없으면 끊고 다시 연결한다', async () => {
  const iris = await startFakeIris({ autoPong: false });
  const logger = quietLogger();
  const mcm = track(
    new MultiConnectionManager(logger, {
      initialReconnectDelay: 5,
      healthCheckInterval: 30,
    })
  );
  mcm.addConnection({ id: 'h', url: iris.address });
  await mcm.connectAll();
  await waitFor(() => iris.connections >= 2, 3000, 'reconnect');
  assert.ok(
    logger.lines.warn.includes(
      'Health check: no heartbeat response from h. Reconnecting...'
    )
  );
  mcm.close();
  await iris.close();
});

test('MultiConnectionManager: closeConnection 은 그 연결만 멈추고 restartConnection 으로 다시 연결한다', async () => {
  const a = await startFakeIris();
  const b = await startFakeIris();
  const mcm = track(
    new MultiConnectionManager(quietLogger(), {
      initialReconnectDelay: 5,
      healthCheckInterval: 20,
    })
  );
  mcm.addConnection({ id: 'a', url: a.address });
  mcm.addConnection({ id: 'b', url: b.address });
  await mcm.connectAll();

  mcm.closeConnection('a');
  mcm.closeConnection('missing'); // 없는 ID 는 무시
  await waitFor(() => a.sockets.size === 0);
  // 헬스 체크가 몇 번 돌아도 사람이 닫은 연결은 다시 열지 않는다
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(a.connections, 1);
  assert.equal(mcm.getConnectionStates().get('a')!.status, 'disconnected');
  assert.equal(mcm.getConnectionStates().get('b')!.status, 'connected');

  await mcm.restartConnection('a');
  assert.equal(a.connections, 2);
  assert.equal(mcm.getConnectionStates().get('a')!.status, 'connected');
  await mcm.restartConnection('missing');

  mcm.close();
  await a.close();
  await b.close();
});

test('MultiConnectionManager: 실행 중에 추가한 연결은 바로 접속한다', async () => {
  const a = await startFakeIris();
  const b = await startFakeIris({ botId: 'late' });
  const mcm = track(
    new MultiConnectionManager(quietLogger(), {
      healthCheckInterval: 60_000,
    })
  );
  mcm.addConnection({ id: 'a', url: a.address });
  await mcm.connectAll();
  mcm.addConnection({ id: 'b', url: b.address });
  await waitFor(() => mcm.getBotId('b') === 'late');
  assert.equal(mcm.getStats().connected, 2);
  mcm.close();
  await a.close();
  await b.close();
});

test('MultiConnectionManager.initializeBotInfo: 실패한 연결은 로그만 남기고 나머지는 채운다', async () => {
  const ok = await startFakeIris({ botId: 11 });
  const bad = await startFakeIris();
  bad.routes.set('GET /config', () => ({ status: 500, body: {} }));
  const logger = quietLogger();
  const mcm = track(new MultiConnectionManager(logger));
  mcm.addConnection({ id: 'bad', url: bad.address });
  mcm.addConnection({ id: 'ok', url: ok.address });
  await mcm.initializeBotInfo();
  assert.equal(mcm.getBotId('ok'), '11');
  assert.equal(mcm.getBotId('bad'), undefined);
  assert.equal(mcm.getBotId(), '11');
  assert.ok(logger.lines.error.includes('Failed to get bot info for bad:'));
  await ok.close();
  await bad.close();
});
