/**
 * ConnectionManager / MultiConnectionManager 의 드문 경로:
 * 연결 중 close(), 제한 시간 뒤에 도착한 봇 정보, ping·terminate 실패, 연결 확인 실패,
 * 없는 연결 ID, 재시작 중 이전 루프 대기 등. 127.0.0.1 의 가짜 서버만 씁니다.
 */
import assert from 'node:assert/strict';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { afterEach, test } from 'node:test';
import WebSocket from 'ws';
import { IrisAPI, MultiConnectionManager } from '../dist';
import {
  ConnectionManager,
  parseIrisFrame,
  rawDataToString,
} from '../dist/services/bot/ConnectionManager';
import {
  cleanupAll,
  freePort,
  startFakeIris,
  track,
  waitFor,
} from './fake-iris';

afterEach(cleanupAll);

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

/** TCP 연결은 받지만 WebSocket 업그레이드에 응답하지 않는 서버 */
async function silentServer() {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const address = `127.0.0.1:${(server.address() as net.AddressInfo).port}`;
  return {
    address,
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

/** ping/terminate 만 흉내 내는 가짜 소켓 */
function fakeSocket(readyState: number, ping: () => void) {
  const ws: any = new EventEmitter();
  ws.readyState = readyState;
  ws.ping = ping;
  ws.terminated = 0;
  ws.close = () => {};
  ws.terminate = () => {
    ws.terminated++;
  };
  return ws;
}

/** 다음 한 번의 WebSocket.terminate() 를 실패하게 합니다 */
function failNextTerminate(): () => void {
  const original = WebSocket.prototype.terminate;
  let failed = false;
  WebSocket.prototype.terminate = function (this: WebSocket) {
    original.call(this);
    if (!failed) {
      failed = true;
      throw new Error('terminate 실패');
    }
  };
  return () => {
    WebSocket.prototype.terminate = original;
  };
}

// ---------------------------------------------------------------------------
// 프레임 변환
// ---------------------------------------------------------------------------

test('rawDataToString / parseIrisFrame: 문자열은 그대로, 객체가 아닌 JSON 은 null', () => {
  assert.equal(rawDataToString('그대로' as any), '그대로');
  assert.equal(parseIrisFrame('null'), null);
  assert.equal(parseIrisFrame('42'), null);
  assert.equal(parseIrisFrame('{"json": 1}'), null);
});

// ---------------------------------------------------------------------------
// ConnectionManager
// ---------------------------------------------------------------------------

test('ConnectionManager: 연결 시도 중에 close() 하면 재시도하지 않고 끝난다', async () => {
  const server = track(await silentServer());
  const logger = quietLogger();
  const cm = track(
    new ConnectionManager(
      server.address,
      new IrisAPI(`http://${server.address}`),
      logger,
      { connectionTimeout: 5000 }
    )
  );
  const running = cm.connectWithRetry();
  await new Promise((r) => setTimeout(r, 30));
  cm.close();
  await running; // 예외 없이 끝나야 함
  assert.equal(
    logger.lines.error.length,
    0,
    '닫은 뒤의 실패는 오류로 남기지 않음'
  );
  await server.close();
});

test('ConnectionManager: 실패한 소켓을 끊다가 예외가 나도 연결 실패로 처리한다', async () => {
  const port = await freePort(); // 아무도 듣지 않는 포트
  const address = `127.0.0.1:${port}`;
  const restore = failNextTerminate();
  try {
    const cm = track(
      new ConnectionManager(
        address,
        new IrisAPI(`http://${address}`),
        quietLogger(),
        {
          maxReconnectAttempts: 1,
          initialReconnectDelay: 1,
        }
      )
    );
    await assert.rejects(cm.connectWithRetry(), /ECONNREFUSED/);
  } finally {
    restore();
  }
});

test('ConnectionManager: 제한 시간이 지난 뒤 도착한 봇 정보는 무시한다', async () => {
  const iris = await startFakeIris({ botId: 1 });
  const api = new IrisAPI(`http://${iris.address}`);
  const original = api.getInfo.bind(api);
  (api as any).getInfo = async () => {
    await new Promise((r) => setTimeout(r, 80));
    return original();
  };
  const cm = track(
    new ConnectionManager(iris.address, api, quietLogger(), {
      maxReconnectAttempts: 1,
      initialReconnectDelay: 1,
      connectionTimeout: 20,
    })
  );
  await assert.rejects(cm.connectWithRetry(), /Connection timed out/);
  // 늦게 온 봇 정보가 연결을 성공으로 바꾸지 않음
  await new Promise((r) => setTimeout(r, 120));
  assert.equal((cm as any).heartbeatTimer, undefined);
  await iris.close();
});

test('ConnectionManager 하트비트: 열려 있지 않은 소켓은 건너뛰고, ping 이 실패하면 끊는다', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const cm = new ConnectionManager(
    '127.0.0.1:1',
    new IrisAPI('http://127.0.0.1:1'),
    quietLogger(),
    { heartbeatInterval: 1000 }
  );
  let pings = 0;
  const ws = fakeSocket(WebSocket.CONNECTING, () => {
    pings++;
    throw new Error('ping 실패');
  });
  (cm as any).ws = ws;
  (cm as any).startHeartbeat(ws);

  t.mock.timers.tick(1000);
  assert.equal(pings, 0, '아직 열리지 않은 소켓에는 ping 하지 않음');

  ws.readyState = WebSocket.OPEN;
  t.mock.timers.tick(1000);
  assert.equal(pings, 1);
  assert.equal(ws.terminated, 1, 'ping 이 실패하면 끊음');

  // 다른(이전) 소켓의 close 로는 지금 하트비트를 멈추지 않음
  (cm as any).stopHeartbeat(fakeSocket(WebSocket.CLOSED, () => {}));
  assert.ok((cm as any).heartbeatTimer);
  cm.close();
  assert.equal((cm as any).heartbeatTimer, undefined);
});

test('ConnectionManager: 소켓이 없거나 이미 닫혔으면 연결 끊김을 바로 알린다', async () => {
  const cm = new ConnectionManager(
    '127.0.0.1:1',
    new IrisAPI('http://127.0.0.1:1'),
    quietLogger()
  );
  await (cm as any).waitForDisconnection();
  (cm as any).ws = fakeSocket(WebSocket.CLOSED, () => {});
  await (cm as any).waitForDisconnection();
});

// ---------------------------------------------------------------------------
// MultiConnectionManager
// ---------------------------------------------------------------------------

test('MultiConnectionManager: 없는 연결 ID 는 오류 로그만 남기고, 메시지·끊김 대기도 무시한다', async () => {
  const logger = quietLogger();
  const mcm = new MultiConnectionManager(logger);
  let resolved = false;
  await (mcm as any).connectWithRetry('없음', () => {
    resolved = true;
  });
  assert.equal(resolved, true, '첫 시도 완료를 알림');
  assert.ok(logger.lines.error.includes('Connection not found: 없음'));
  await assert.rejects((mcm as any).connect('없음'), /Connection not found/);
  (mcm as any).handleMessage('없음', '{}');
  await (mcm as any).waitForDisconnection('없음');
});

test('MultiConnectionManager: 같은 연결의 재연결 루프는 하나만 돈다', async () => {
  const iris = await startFakeIris();
  const mcm = track(
    new MultiConnectionManager(quietLogger(), { healthCheckInterval: 60_000 })
  );
  mcm.addConnection({ id: 'a', url: iris.address });
  await mcm.connectAll();
  // 이미 루프가 있으므로 바로 돌아오고 새 연결을 만들지 않음
  await new Promise<void>((resolve) => {
    void (mcm as any).connectWithRetry('a', resolve);
  });
  assert.equal(iris.connections, 1);
  // connectAll 을 다시 불러도 헬스 체크 타이머는 하나
  await mcm.connectAll();
  assert.equal(iris.connections, 1);
  mcm.close();
  await iris.close();
});

test('MultiConnectionManager: 연결 시도 중에 close() 하면 그 연결의 루프가 끝난다', async () => {
  const server = track(await silentServer());
  const logger = quietLogger();
  const mcm = track(
    new MultiConnectionManager(logger, {
      connectionTimeout: 5000,
      healthCheckInterval: 60_000,
    })
  );
  mcm.addConnection({ id: 'slow', url: server.address });
  const all = mcm.connectAll();
  await new Promise((r) => setTimeout(r, 30));
  mcm.close();
  await all;
  await waitFor(() => !mcm.getConnectionStates().get('slow')!.loopActive);
  assert.equal(mcm.getConnectionStates().get('slow')!.status, 'disconnected');
  assert.equal(
    logger.lines.error.filter((l: string) => l.startsWith('Connection error'))
      .length,
    0
  );
  await server.close();
});

test('MultiConnectionManager: 업그레이드 응답이 없으면 제한 시간 뒤 실패로 보고, 재시도 전까지 error 로 집계한다', async () => {
  const server = track(await silentServer());
  const logger = quietLogger();
  const mcm = track(
    new MultiConnectionManager(logger, {
      connectionTimeout: 30,
      healthCheckInterval: 60_000,
    })
  );
  mcm.addConnection({ id: 'slow', url: server.address });
  await mcm.connectAll();
  assert.ok(
    logger.lines.error.some((l: string) =>
      l.startsWith('Connection error for slow')
    )
  );
  const state = mcm.getConnectionStates().get('slow')!;
  assert.match(state.lastError!.message, /Connection timed out: slow/);
  // 다음 재시도를 기다리는 동안은 error 상태로 집계
  assert.equal(state.status, 'error');
  assert.equal(mcm.getStats().error, 1);
  mcm.close();
  await server.close();
});

test('MultiConnectionManager: 거부된 연결과 끊기 실패도 연결 실패로 처리한다', async () => {
  const port = await freePort();
  const logger = quietLogger();
  const restore = failNextTerminate();
  try {
    const mcm = track(
      new MultiConnectionManager(logger, {
        maxReconnectAttempts: 0,
        healthCheckInterval: 60_000,
      })
    );
    mcm.addConnection({ id: 'refused', url: `127.0.0.1:${port}` });
    await mcm.connectAll();
    assert.ok(
      logger.lines.error.includes('WebSocket error for refused:'),
      'error 이벤트를 기록함'
    );
    assert.match(
      mcm.getConnectionStates().get('refused')!.lastError!.message,
      /ECONNREFUSED/
    );
    mcm.close();
  } finally {
    restore();
  }
});

test('MultiConnectionManager: 제한 시간이 지난 뒤 도착한 봇 정보는 무시한다', async () => {
  const iris = await startFakeIris({ botId: 3 });
  const logger = quietLogger();
  const mcm = track(
    new MultiConnectionManager(logger, {
      connectionTimeout: 20,
      maxReconnectAttempts: 0,
      healthCheckInterval: 60_000,
    })
  );
  mcm.addConnection({ id: 'late', url: iris.address });
  const state: any = mcm.getConnectionStates().get('late')!;
  const original = state.api.getInfo.bind(state.api);
  state.api.getInfo = async () => {
    await new Promise((r) => setTimeout(r, 80));
    return original();
  };
  await mcm.connectAll();
  assert.match(state.lastError.message, /Connection timed out: late/);
  await new Promise((r) => setTimeout(r, 120));
  assert.notEqual(state.status, 'connected');
  mcm.close();
  await iris.close();
});

test('MultiConnectionManager 헬스 체크: ping 이 실패하면 끊고, 헬스 체크 자체의 실패는 로그로 남긴다', async (t) => {
  const logger = quietLogger();
  const mcm = new MultiConnectionManager(logger, { healthCheckInterval: 1000 });
  mcm.addConnection({ id: 'a', url: '127.0.0.1:1' });
  const state: any = (mcm as any).connections.get('a');
  const ws = fakeSocket(WebSocket.OPEN, () => {
    throw new Error('ping 실패');
  });
  Object.assign(state, {
    ws,
    status: 'connected',
    loopActive: true,
    alive: true,
  });
  await (mcm as any).performHealthCheck();
  assert.equal(ws.terminated, 1);
  assert.ok(logger.lines.warn.includes('Health check ping failed for a:'));

  t.mock.timers.enable({ apis: ['setInterval'] });
  (mcm as any).performHealthCheck = async () => {
    throw new Error('헬스 체크 실패');
  };
  (mcm as any).startHealthCheck();
  t.mock.timers.tick(1000);
  await new Promise((r) => setImmediate(r));
  assert.ok(logger.lines.error.includes('Health check failed:'));
  state.ws = undefined;
  mcm.close();
});

test('MultiConnectionManager.restartConnection: 이전 루프가 끝날 때까지 기다린 뒤 다시 연결한다', async () => {
  const iris = await startFakeIris();
  const mcm = track(
    new MultiConnectionManager(quietLogger(), { healthCheckInterval: 60_000 })
  );
  mcm.addConnection({ id: 'a', url: iris.address });
  await mcm.connectAll();
  // 연결된 상태에서 바로 재시작 (루프가 아직 살아 있음)
  await mcm.restartConnection('a');
  assert.equal(iris.connections, 2);
  assert.equal(mcm.getConnectionStates().get('a')!.status, 'connected');
  mcm.close();
  await iris.close();
});
