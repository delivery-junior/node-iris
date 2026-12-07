/**
 * Iris-EX 지원: 접속 토큰(Authorization: Bearer), HTTPS/WSS, 인증서 지문 고정, /ex/info, 401 처리.
 * 127.0.0.1 의 가짜 Iris(HTTP·HTTPS + WebSocket)만 씁니다. 인증서와 키는 실행할 때 만들어 메모리에만 둡니다.
 * (모든 토큰·ID 는 임의의 예시 값입니다.)
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import net, { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { afterEach, test } from 'node:test';
import tls from 'node:tls';
import util from 'node:util';
import winston from 'winston';
import {
  Bot,
  IrisAPI,
  IrisApiError,
  IrisAuthError,
  KakaoLink,
  KakaoLinkException,
  Logger,
  MultiConnectionManager,
} from '../dist';
import { ConnectionManager } from '../dist/services/bot/ConnectionManager';
import {
  createPinnedAgent,
  isUnauthorizedError,
  normalizeTlsFingerprint,
  resolveIrisEndpoint,
  resolveIrisTransport,
} from '../dist/services/core/IrisEndpoint';
import { Config } from '../dist/utils/config';
import {
  chatFrame,
  cleanupAll,
  freePort,
  startFakeIris,
  track,
  waitFor,
} from './fake-iris';
import { selfSignedCertificate } from './self-signed';

const TOKEN = 'example-token-0123456789abcdef';
const WRONG_PIN = 'AB:'.repeat(31) + 'AB';

/** 테스트가 연 서버·에이전트 (실패해도 닫히게) */
const disposers: Array<() => unknown> = [];
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose();
  await cleanupAll();
});

/** 로그를 출력하지 않고 기록만 하는 로거 */
function quietLogger() {
  const lines: Record<'debug' | 'info' | 'warn' | 'error', string[]> = {
    debug: [],
    info: [],
    warn: [],
    error: [],
  };
  const record =
    (level: keyof typeof lines) =>
    (message: string, ...rest: unknown[]) =>
      lines[level].push(
        [message, ...rest.map((r) => util.inspect(r, { depth: 10 }))].join(' ')
      );
  const logger: any = {
    lines,
    debug: record('debug'),
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
  };
  return logger;
}

/**
 * TLS 핸드셰이크만 하고, 그 뒤에 받은 평문 바이트를 그대로 기록하는 서버.
 * HTTP 파서를 거치지 않으므로 요청이 일부라도 왔으면 received 에 남습니다.
 */
async function startRawTlsServer() {
  const certificate = selfSignedCertificate();
  const state = { connections: 0, received: Buffer.alloc(0) };
  const sockets = new Set<tls.TLSSocket>();
  const server = tls.createServer(
    { key: certificate.key, cert: certificate.cert },
    (socket) => {
      sockets.add(socket);
      socket.on('data', (chunk) => {
        state.received = Buffer.concat([state.received, chunk]);
      });
      socket.on('error', () => undefined);
      socket.on('close', () => sockets.delete(socket));
    }
  );
  server.on('connection', () => state.connections++);
  server.on('tlsClientError', () => undefined);
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  disposers.push(
    () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      })
  );
  return {
    state,
    fingerprint: certificate.fingerprint,
    address: `127.0.0.1:${(server.address() as AddressInfo).port}`,
  };
}

/** 지문 고정 에이전트를 닫을 목록에 올림 */
function disposeAgentOf(owner: any): void {
  const agent =
    owner?.tls?.agent ??
    owner?.endpoint?.tls?.agent ??
    owner?.httpClient?.defaults?.httpsAgent;
  disposers.push(() => agent?.destroy());
}

// ---------------------------------------------------------------------------
// 주소·토큰·지문 해석 (IrisEndpoint)
// ---------------------------------------------------------------------------

test('resolveIrisEndpoint: host:port / http:// 는 http·ws, https:// 는 https·wss 로 바꾼다', () => {
  const plain = resolveIrisEndpoint('127.0.0.1:3000');
  assert.equal(plain.address, '127.0.0.1:3000');
  assert.equal(plain.secure, false);
  assert.equal(plain.httpBase, 'http://127.0.0.1:3000');
  assert.equal(plain.wsUrl, 'ws://127.0.0.1:3000/ws');
  assert.deepEqual(plain.headers, {});
  assert.equal(plain.hasToken, false);
  assert.deepEqual(plain.tls, {});

  assert.equal(
    resolveIrisEndpoint(' http://iris.local:3000/ ').httpBase,
    'http://iris.local:3000'
  );
  // 이전 버전이 받던 ws:// 도 그대로 받음
  assert.equal(
    resolveIrisEndpoint('ws://iris.local:3000').wsUrl,
    'ws://iris.local:3000/ws'
  );

  for (const address of ['https://iris.local:3443', 'WSS://iris.local:3443/']) {
    const secure = resolveIrisEndpoint(address);
    assert.equal(secure.secure, true);
    assert.equal(secure.address, 'iris.local:3443');
    assert.equal(secure.httpBase, 'https://iris.local:3443');
    assert.equal(secure.wsUrl, 'wss://iris.local:3443/ws');
    assert.equal(secure.tls.agent, undefined, '지문이 없으면 일반 CA 검증');
  }
});

test('resolveIrisEndpoint: 포트 없는 주소, 경로·쿼리·계정 정보가 든 주소, 다른 스킴은 거절한다', () => {
  for (const address of [
    '',
    '127.0.0.1',
    'https://iris.local',
    'http://127.0.0.1:3000/ws',
    'http://127.0.0.1:3000//',
    'http://127.0.0.1:3000?token=abc',
    'http://user:pass@127.0.0.1:3000',
    'token@127.0.0.1:3000',
    'ftp://127.0.0.1:3000',
    'http://http://127.0.0.1:3000',
    '127.0.0.1:port',
    '127.0.0.1:123456',
  ]) {
    assert.throws(
      () => resolveIrisEndpoint(address),
      /IP:PORT format/,
      `거절해야 하는 주소: ${address}`
    );
  }
  assert.throws(() => resolveIrisEndpoint(undefined as any), /IP:PORT/);
});

test('토큰은 Authorization: Bearer 헤더가 되고, 헤더에 넣을 수 없는 값은 값 노출 없이 거절한다', () => {
  const endpoint = resolveIrisEndpoint('127.0.0.1:3000', {
    token: `  ${TOKEN}\n`,
  });
  assert.deepEqual(endpoint.headers, { Authorization: `Bearer ${TOKEN}` });
  assert.equal(endpoint.hasToken, true);
  assert.ok(!endpoint.httpBase.includes(TOKEN));
  assert.ok(!endpoint.wsUrl.includes(TOKEN), '토큰은 주소에 넣지 않는다');

  // 빈 값(설정하지 않은 환경 변수 등)은 토큰 없음
  for (const token of ['', '   ', undefined, 123 as any]) {
    const none = resolveIrisTransport(false, { token });
    assert.deepEqual(none.headers, {});
    assert.equal(none.hasToken, false);
  }

  for (const bad of ['line\r\nX-Injected: 1', 'two words', '토큰']) {
    assert.throws(
      () => resolveIrisTransport(false, { token: `secret-${bad}` }),
      (error: Error) => {
        assert.match(error.message, /printable ASCII/);
        assert.ok(!error.message.includes('secret-'), '토큰 값을 넣지 않는다');
        return true;
      }
    );
  }
});

test('tlsFingerprint: 콜론 유무·대소문자를 가리지 않고, 형식이 틀리거나 https 가 아니면 거절한다', () => {
  const hex = 'ab'.repeat(32);
  const colon = 'AB:'.repeat(31) + 'AB';
  assert.equal(normalizeTlsFingerprint(hex), colon);
  assert.equal(normalizeTlsFingerprint(colon.toLowerCase()), colon);
  assert.equal(normalizeTlsFingerprint(` ${colon} `), colon);

  for (const bad of [
    '',
    'AB:CD',
    'zz'.repeat(32),
    'ab'.repeat(33),
    hex + ':',
  ]) {
    if (bad === hex + ':') {
      // 끝의 콜론은 구분자일 뿐이라 받아들임
      assert.equal(normalizeTlsFingerprint(bad), colon);
      continue;
    }
    assert.throws(() => normalizeTlsFingerprint(bad), /SHA-256 fingerprint/);
  }
  assert.throws(() => normalizeTlsFingerprint(undefined as any), /SHA-256/);

  const pinned = resolveIrisEndpoint('https://127.0.0.1:3443', {
    tlsFingerprint: hex,
  });
  disposeAgentOf(pinned);
  assert.equal(pinned.tls.fingerprint, colon);
  assert.ok(pinned.tls.agent, '지문을 확인하는 에이전트');

  // 평문 주소에 지문을 주면 "고정된 줄 알았는데 평문" 이 되지 않게 거절
  assert.throws(
    () => resolveIrisEndpoint('127.0.0.1:3000', { tlsFingerprint: hex }),
    /only be used with an https:\/\/ address/
  );
  assert.throws(
    () => new IrisAPI('http://127.0.0.1:3000', { tlsFingerprint: hex }),
    /https:\/\//
  );
  assert.throws(
    () => new Bot('B', '127.0.0.1:3000', { tlsFingerprint: 'nope' }),
    /SHA-256 fingerprint/
  );
  // 빈 값은 지문 없음 (일반 CA 검증)
  for (const tlsFingerprint of ['', '  ', undefined, 1 as any]) {
    assert.deepEqual(resolveIrisTransport(true, { tlsFingerprint }).tls, {});
  }
});

test('isUnauthorizedError / IrisAuthError: 401 만 가려내고, 토큰 유무에 따라 문구가 다르다', () => {
  const rejected = new IrisAuthError(true);
  const missing = new IrisAuthError(false);
  assert.equal(rejected.name, 'IrisAuthError');
  assert.equal(rejected.status, 401);
  assert.match(rejected.message, /Iris token rejected/);
  assert.match(missing.message, /Iris token missing/);
  assert.equal(isUnauthorizedError(rejected), true);
  assert.equal(
    isUnauthorizedError(new IrisApiError('x', 401, '/config')),
    true
  );
  assert.equal(
    isUnauthorizedError(new IrisApiError('x', 500, '/config')),
    false
  );
  assert.equal(isUnauthorizedError(new Error('x')), false);
  assert.equal(isUnauthorizedError(null), false);
  assert.equal(isUnauthorizedError(undefined), false);
});

// ---------------------------------------------------------------------------
// HTTP (IrisAPI): 토큰, HTTPS, 지문 고정
// ---------------------------------------------------------------------------

test('IrisAPI: 토큰을 모든 요청의 Authorization 헤더로 보내고 주소에는 넣지 않는다', async () => {
  const iris = await startFakeIris({ token: TOKEN });
  const api = new IrisAPI(`http://${iris.address}`, { token: TOKEN });

  assert.deepEqual(await api.getInfo(), { bot_id: 999 });
  await api.reply('100', '안녕');
  await api.query('SELECT 1');
  assert.equal(iris.requests.length, 3);
  for (const request of iris.requests) {
    assert.equal(request.headers.authorization, `Bearer ${TOKEN}`);
    assert.ok(!request.url.includes(TOKEN), '쿼리에 토큰이 없어야 함');
  }
});

test('IrisAPI: 토큰을 보낼 때는 리디렉션을 따라가지 않는다 (토큰이 없으면 이전처럼 따라감)', async () => {
  const iris = await startFakeIris({ token: TOKEN });
  const other = await startFakeIris();
  iris.routes.set('GET /config', () => ({
    status: 302,
    headers: { Location: `http://${other.address}/config` },
  }));

  const api = new IrisAPI(`http://${iris.address}`, { token: TOKEN });
  await assert.rejects(api.getConfig(), (error: any) => {
    assert.ok(error instanceof IrisApiError);
    assert.equal(error.status, 302);
    return true;
  });
  assert.equal(other.requests.length, 0, '다른 서버로 요청이 가지 않아야 함');

  // 토큰이 없는 IrisAPI 는 axios 기본 동작 그대로
  const open = await startFakeIris();
  open.routes.set('GET /config', () => ({
    status: 302,
    headers: { Location: `http://${other.address}/config` },
  }));
  const plain = new IrisAPI(`http://${open.address}`);
  assert.deepEqual(await plain.getConfig(), { bot_id: 999 });
  assert.equal(other.requests.length, 1);
  assert.equal(other.requests[0].headers.authorization, undefined);
});

test('IrisAPI: 401 은 토큰이 틀렸는지·없는지 알려 주는 IrisApiError 로 나온다', async () => {
  const iris = await startFakeIris({ token: TOKEN });

  const wrong = new IrisAPI(`http://${iris.address}`, { token: 'wrong-token' });
  await assert.rejects(wrong.getConfig(), (error: any) => {
    assert.ok(error instanceof IrisApiError);
    assert.equal(error.status, 401);
    assert.equal(error.endpoint, '/config');
    assert.match(error.message, /Iris token rejected \(HTTP 401\)/);
    assert.ok(!error.message.includes('wrong-token'));
    return true;
  });

  const none = new IrisAPI(`http://${iris.address}`);
  await assert.rejects(none.getConfig(), (error: any) => {
    assert.equal(error.status, 401);
    assert.match(error.message, /Iris token missing \(HTTP 401\)/);
    return true;
  });
});

test('IrisAPI: 토큰이 있으면 연결 실패 오류에서 요청 설정(Authorization)을 떼어 낸다', async () => {
  const port = await freePort();

  const withToken = new IrisAPI(`http://127.0.0.1:${port}`, { token: TOKEN });
  await assert.rejects(withToken.getConfig(), (error: any) => {
    assert.equal(error.code, 'ECONNREFUSED', '오류 종류는 그대로');
    assert.equal(error.config, undefined);
    assert.equal(error.request, undefined);
    assert.ok(!util.inspect(error, { depth: 20 }).includes(TOKEN));
    assert.ok(!JSON.stringify(error).includes(TOKEN));
    return true;
  });

  // 토큰이 없으면 이전과 같은 오류 객체
  const plain = new IrisAPI(`http://127.0.0.1:${port}`);
  await assert.rejects(plain.getConfig(), (error: any) => {
    assert.equal(error.code, 'ECONNREFUSED');
    assert.ok(error.config, 'axios 오류 그대로');
    return true;
  });
});

test('IrisAPI: https + tlsFingerprint 로 자체 서명 인증서 서버에 접속한다 (콜론 없는 소문자 지문도 가능)', async () => {
  const iris = await startFakeIris({ tls: true, token: TOKEN });
  const fingerprint = iris.fingerprint as string;
  assert.match(fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);

  for (const tlsFingerprint of [
    fingerprint,
    fingerprint.replace(/:/g, '').toLowerCase(),
  ]) {
    const api = new IrisAPI(`https://${iris.address}`, {
      token: TOKEN,
      tlsFingerprint,
    });
    disposeAgentOf(api);
    assert.deepEqual(await api.getInfo(), { bot_id: 999 });
    // 연결 재사용(keep-alive)으로 한 번 더
    assert.deepEqual(await api.reply('100', 'hi'), { success: true });
  }
  assert.equal(iris.requests.length, 4);
  assert.ok(
    iris.requests.every((r) => r.headers.authorization === `Bearer ${TOKEN}`)
  );
});

test('IrisAPI: https 인데 지문이 없으면 일반 CA 검증을 하므로 자체 서명 인증서는 거절한다', async () => {
  const raw = await startRawTlsServer();
  const api = new IrisAPI(`https://${raw.address}`, { token: TOKEN });

  await assert.rejects(api.getConfig(), (error: any) => {
    assert.equal(error.code, 'DEPTH_ZERO_SELF_SIGNED_CERT');
    return true;
  });
  assert.equal(raw.state.received.length, 0, '요청이 나가지 않아야 함');
});

test('지문이 다르면 axios·got·ws 모두 연결을 끊고, 서버는 요청을 한 바이트도 받지 못한다', async () => {
  const raw = await startRawTlsServer();
  const options = { token: TOKEN, tlsFingerprint: WRONG_PIN };
  const mismatch = (error: any) => {
    assert.match(error.message, /Iris TLS certificate fingerprint mismatch/);
    assert.ok(error.message.includes(`expected ${WRONG_PIN}`));
    assert.ok(error.message.includes(`got ${raw.fingerprint}`));
    assert.ok(!util.inspect(error, { depth: 20 }).includes(TOKEN));
    return true;
  };

  // axios (IrisAPI): 본문이 있는 POST 도 나가지 않음
  const api = new IrisAPI(`https://${raw.address}`, options);
  disposeAgentOf(api);
  await assert.rejects(api.getConfig(), mismatch);
  await assert.rejects(api.reply('100', '비밀 메시지'), mismatch);

  // got (KakaoLink 의 /aot)
  const link = new KakaoLink(`https://${raw.address}`, 'KEY', 'o', options);
  const provider = (link as any)._authorizationProvider;
  disposeAgentOf(provider);
  await assert.rejects(provider.getAuthorization(), mismatch);

  // ws (ConnectionManager)
  const logger = quietLogger();
  const endpoint = resolveIrisEndpoint(`https://${raw.address}`, options);
  disposeAgentOf(endpoint);
  const cm = track(
    new ConnectionManager(endpoint, api, logger, {
      maxReconnectAttempts: 1,
      initialReconnectDelay: 5,
    })
  );
  await assert.rejects(cm.connectWithRetry(), mismatch);

  // 다섯 번(axios 2, got 1, ws 2) 접속해 핸드셰이크로 인증서는 받았지만, 그 뒤로 아무것도 보내지 않았다
  await waitFor(() => raw.state.connections >= 5, 3000, 'connections');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(raw.state.received.length, 0, '서버가 받은 평문 바이트');
  assert.ok(!logger.lines.error.join('\n').includes(TOKEN));
});

test('지문이 같으면 같은 서버에 요청이 실제로 도착한다 (위 테스트의 대조군)', async () => {
  const raw = await startRawTlsServer();
  const api = new IrisAPI(`https://${raw.address}`, {
    token: TOKEN,
    tlsFingerprint: raw.fingerprint,
    timeout: 300,
  });
  disposeAgentOf(api);
  // 이 서버는 응답하지 않으므로 타임아웃으로 끝남
  await assert.rejects(api.getConfig(), /timeout/);
  const text = raw.state.received.toString('latin1');
  assert.match(text, /^GET \/config HTTP\/1\.1\r\n/);
  assert.ok(text.includes(`Authorization: Bearer ${TOKEN}`));
});

test('createPinnedAgent: 연결 실패와 핸드셰이크 무응답을 오류로 돌려준다', async () => {
  // 접속 거부
  const refused = createPinnedAgent(WRONG_PIN);
  disposers.push(() => refused.destroy());
  const closed = await freePort();
  await assert.rejects(
    new Promise((resolve, reject) => {
      refused.createConnection({ host: '127.0.0.1', port: closed }, (error) =>
        error ? reject(error) : resolve(null)
      );
    }),
    (error: any) => error.code === 'ECONNREFUSED'
  );

  // TCP 는 받지만 TLS 핸드셰이크에 답하지 않는 서버
  const sockets = new Set<net.Socket>();
  const silent = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) =>
    silent.listen(0, '127.0.0.1', () => resolve())
  );
  disposers.push(
    () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        silent.close(() => resolve());
      })
  );
  const port = (silent.address() as AddressInfo).port;
  // 제한 시간은 접속 시작부터 잰 절대 시간: 서버가 조금씩 응답해도 늘어나지 않음
  const drip = setInterval(() => {
    for (const socket of sockets) socket.write(Buffer.from([0x16]));
  }, 30);
  disposers.push(() => clearInterval(drip));
  const slow = createPinnedAgent(WRONG_PIN, 80);
  disposers.push(() => slow.destroy());
  await assert.rejects(
    new Promise((resolve, reject) => {
      slow.createConnection({ host: '127.0.0.1', port }, (error) =>
        error ? reject(error) : resolve(null)
      );
    }),
    /Iris TLS handshake timed out after 80ms \(127\.0\.0\.1:\d+\)/
  );
});

test('createPinnedAgent: 호스트 이름으로 접속하면 SNI 를 보내고 지문을 확인한다', async () => {
  const certificate = selfSignedCertificate('localhost');
  const names: Array<string | false> = [];
  const server = tls.createServer(
    { key: certificate.key, cert: certificate.cert },
    (socket) => {
      names.push((socket as any).servername);
      socket.on('error', () => undefined);
      socket.end();
    }
  );
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  disposers.push(() => new Promise<void>((r) => server.close(() => r())));
  const port = (server.address() as AddressInfo).port;

  const agent = createPinnedAgent(certificate.fingerprint);
  disposers.push(() => agent.destroy());
  const socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
    // localhost 가 ::1 로 풀리는 환경에서도 127.0.0.1 서버에 닿도록 IPv4 로 고정
    agent.createConnection(
      { host: 'localhost', port, family: 4 },
      (error, s) => (error ? reject(error) : resolve(s as tls.TLSSocket))
    );
  });
  assert.equal(
    socket.getPeerCertificate().fingerprint256,
    certificate.fingerprint
  );
  await waitFor(() => names.length === 1, 3000, 'server saw the connection');
  socket.destroy();
  assert.equal(names[0], 'localhost');
});

// ---------------------------------------------------------------------------
// /ex/info
// ---------------------------------------------------------------------------

test('getServerInfo: Iris-EX 면 /ex/info 를 돌려주고, upstream Iris 면 null', async () => {
  const info = {
    name: 'Iris-EX',
    version: '0.1.0',
    auth: { enabled: true, source: 'file' },
    tls: { enabled: false },
    realtime: { mode: 'inotify', active: true },
    query_write_enabled: false,
  };

  // Iris-EX
  const ex = await startFakeIris({ token: TOKEN });
  ex.routes.set('GET /ex/info', () => ({ body: info }));
  const bot = new Bot('InfoBot', ex.address, {
    token: TOKEN,
    logLevel: 'error',
    autoRegisterControllers: false,
  });
  assert.deepEqual(await bot.getServerInfo(), info);
  assert.deepEqual(await bot.api.getServerInfo(), info);
  assert.equal(
    ex.requests.filter((r) => r.path === '/ex/info').length,
    2,
    '부를 때만 요청한다 (자동 호출 없음)'
  );
  bot.stop();

  // 토큰을 보냈는데 거절되면 null 이 아니라 예외
  const wrong = new IrisAPI(`http://${ex.address}`, { token: 'wrong-token' });
  await assert.rejects(wrong.getServerInfo(), /Iris token rejected/);
  // 토큰 없이 401: Iris-EX 인지 알 수 없으므로 null
  assert.equal(await new IrisAPI(`http://${ex.address}`).getServerInfo(), null);

  // upstream Iris: 404, 또는 /ex/info 모양이 아닌 응답
  const upstream = await startFakeIris();
  const api = new IrisAPI(`http://${upstream.address}`);
  upstream.routes.set('GET /ex/info', () => ({
    status: 404,
    raw: 'Not Found',
  }));
  assert.equal(await api.getServerInfo(), null);
  upstream.routes.set('GET /ex/info', () => ({
    raw: '<html>dashboard</html>',
  }));
  assert.equal(await api.getServerInfo(), null);
  upstream.routes.set('GET /ex/info', () => ({ raw: '' }));
  assert.equal(await api.getServerInfo(), null);
  upstream.routes.set('GET /ex/info', () => ({ body: 'text' }));
  assert.equal(await api.getServerInfo(), null);
  upstream.routes.set('GET /ex/info', () => ({ body: { success: true } }));
  assert.equal(await api.getServerInfo(), null);

  // 그 밖의 4xx, 서버 오류, 연결 실패는 그대로 던짐
  upstream.routes.set('GET /ex/info', () => ({
    status: 403,
    body: { status: false, message: 'forbidden' },
  }));
  await assert.rejects(api.getServerInfo(), (error: any) => {
    assert.equal(error.status, 403);
    return true;
  });
  upstream.routes.set('GET /ex/info', () => ({
    status: 500,
    body: { status: false, message: 'boom' },
  }));
  await assert.rejects(api.getServerInfo(), /boom/);
  const dead = new IrisAPI(`http://127.0.0.1:${await freePort()}`);
  await assert.rejects(dead.getServerInfo(), /ECONNREFUSED/);
});

// ---------------------------------------------------------------------------
// KakaoLink (/aot, got)
// ---------------------------------------------------------------------------

test('KakaoLink: /aot 요청에 토큰 헤더를 보내고(https + 지문 포함), 401 은 알기 쉬운 예외로 바꾼다', async () => {
  const iris = await startFakeIris({ tls: true, token: TOKEN });
  iris.routes.set('GET /aot', () => ({
    body: { success: true, aot: { access_token: 'ACCESS', d_id: 'DEVICE' } },
  }));

  const link = new KakaoLink(`https://${iris.address}`, 'KEY', 'o', {
    token: TOKEN,
    tlsFingerprint: iris.fingerprint,
  });
  const provider = (link as any)._authorizationProvider;
  disposeAgentOf(provider);
  assert.equal(await provider.getAuthorization(), 'ACCESS-DEVICE');
  const request = iris.requests[0];
  assert.equal(request.url, '/aot', '토큰은 주소에 넣지 않는다');
  assert.equal(request.headers.authorization, `Bearer ${TOKEN}`);

  const wrong = new KakaoLink(`https://${iris.address}`, 'KEY', 'o', {
    token: 'wrong-token',
    tlsFingerprint: iris.fingerprint,
  });
  const wrongProvider = (wrong as any)._authorizationProvider;
  disposeAgentOf(wrongProvider);
  await assert.rejects(wrongProvider.getAuthorization(), (error: any) => {
    assert.ok(error instanceof KakaoLinkException);
    assert.match(error.message, /Iris token rejected/);
    assert.ok(!util.inspect(error, { depth: 20 }).includes('wrong-token'));
    return true;
  });

  // 401 이 아닌 실패는 이전과 같이 got 의 오류 그대로
  iris.routes.set('GET /aot', () => ({ status: 404, body: {} }));
  await assert.rejects(provider.getAuthorization(), (error: any) => {
    assert.equal(error.name, 'HTTPError');
    assert.ok(!util.inspect(error, { depth: 20 }).includes(TOKEN));
    return true;
  });

  // 토큰이 필요한 서버에 토큰 없이
  const plain = await startFakeIris({ token: TOKEN });
  const none = new KakaoLink(plain.address);
  await assert.rejects(
    (none as any)._authorizationProvider.getAuthorization(),
    /Iris token missing/
  );
  // 리디렉션은 따라가지 않는다 (토큰이 다른 서버로 넘어가지 않게)
  plain.routes.set('GET /aot', () => ({
    status: 302,
    headers: { Location: `http://${plain.address}/elsewhere` },
  }));
  const redirected = new KakaoLink(plain.address, 'KEY', 'o', { token: TOKEN });
  await assert.rejects(
    (redirected as any)._authorizationProvider.getAuthorization()
  );
  assert.ok(!plain.requests.some((r) => r.path === '/elsewhere'));

  // 주소·옵션 오류는 생성자가 아니라 첫 /aot 요청에서 (1.8 이하와 같이 주소 없이 만들어 둘 수 있음)
  for (const bad of [
    new KakaoLink('127.0.0.1'),
    new KakaoLink(''),
    new KakaoLink(plain.address, 'KEY', 'o', {
      tlsFingerprint: 'AA'.repeat(32),
    }),
  ]) {
    await assert.rejects(
      (bad as any)._authorizationProvider.getAuthorization(),
      /IP:PORT|https:\/\//
    );
  }
  // init() 은 /aot 부터 부르므로 다른 곳에 요청하기 전에 실패
  await assert.rejects(new KakaoLink('').init(), /IP:PORT/);
});

// ---------------------------------------------------------------------------
// WebSocket: 토큰 헤더, 401, wss
// ---------------------------------------------------------------------------

test('ConnectionManager: 토큰을 핸드셰이크 헤더로 보낸다 (주소에는 /ws 만)', async () => {
  const iris = await startFakeIris({ token: TOKEN });
  const endpoint = resolveIrisEndpoint(iris.address, { token: TOKEN });
  const cm = track(
    new ConnectionManager(
      endpoint,
      new IrisAPI(endpoint.httpBase, { token: TOKEN }),
      quietLogger()
    )
  );
  void cm.connectWithRetry();
  await waitFor(() => cm.getBotId() === '999', 3000, 'bot id');

  assert.equal(iris.upgrades.length, 1);
  assert.equal(iris.upgrades[0].url, '/ws');
  assert.equal(iris.upgrades[0].headers.authorization, `Bearer ${TOKEN}`);
  cm.close();
});

test('ConnectionManager: 401 은 처음 한 번만 오류로 알리고, 재시도 간격은 계속 늘린다', async () => {
  const iris = await startFakeIris({ token: TOKEN });
  const logger = quietLogger();
  const endpoint = resolveIrisEndpoint(iris.address, { token: 'wrong-token' });
  const cm = track(
    new ConnectionManager(
      endpoint,
      new IrisAPI(endpoint.httpBase, { token: 'wrong-token' }),
      logger,
      { maxReconnectAttempts: 3, initialReconnectDelay: 20 }
    )
  );

  const started = Date.now();
  await assert.rejects(cm.connectWithRetry(), (error: any) => {
    assert.ok(error instanceof IrisAuthError);
    assert.equal(error.status, 401);
    assert.match(error.message, /Iris token rejected \(HTTP 401\)/);
    return true;
  });
  const elapsed = Date.now() - started;

  // 4번 시도, 사이에 20 + 40 + 80ms 대기 (빠르게 되풀이하지 않음)
  assert.equal(iris.upgrades.length, 4);
  assert.ok(elapsed >= 130, `백오프 유지 (${elapsed}ms)`);
  assert.deepEqual(
    logger.lines.info.filter((l: string) => l.startsWith('Reconnecting in')),
    [
      'Reconnecting in 20ms... { attempt: 1 }',
      'Reconnecting in 40ms... { attempt: 2 }',
      'Reconnecting in 80ms... { attempt: 3 }',
    ]
  );
  const connectionErrors = logger.lines.error.filter((l: string) =>
    l.startsWith('Connection error')
  );
  assert.equal(connectionErrors.length, 1, '오류 로그는 한 번');
  assert.match(connectionErrors[0], /Iris token rejected/);
  assert.equal(
    logger.lines.debug.filter((l: string) => l.includes('still rejected'))
      .length,
    3
  );
  assert.deepEqual(
    logger.lines.warn,
    [],
    '끊으면서 난 오류를 또 알리지 않는다'
  );
  const everything = Object.values(logger.lines).flat().join('\n');
  assert.ok(!everything.includes('wrong-token'), '토큰은 로그에 없다');
});

test('ConnectionManager: 토큰 없이 401 이면 "missing", 그 밖의 HTTP 응답은 상태 코드를 알린다', async () => {
  const iris = await startFakeIris({ token: TOKEN });
  const cm = track(
    new ConnectionManager(
      iris.address,
      new IrisAPI(`http://${iris.address}`),
      quietLogger(),
      { maxReconnectAttempts: 1, initialReconnectDelay: 5 }
    )
  );
  await assert.rejects(
    cm.connectWithRetry(),
    /Iris token missing \(HTTP 401\)/
  );

  // upgrade 를 모르는 서버: 일반 HTTP 응답(503)이 옴
  const server = http.createServer((_req, res) => {
    res.statusCode = 503;
    res.end('unavailable');
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  disposers.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const address = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const logger = quietLogger();
  const other = track(
    new ConnectionManager(address, new IrisAPI(`http://${address}`), logger, {
      maxReconnectAttempts: 1,
      initialReconnectDelay: 5,
    })
  );
  await assert.rejects(
    other.connectWithRetry(),
    /^Error: Unexpected server response: 503$/
  );
  assert.equal(
    logger.lines.error.filter((l: string) => l.startsWith('Connection error'))
      .length,
    2,
    '401 이 아닌 오류는 매번 알린다'
  );
});

test('ConnectionManager: 401 뒤에 연결되면 다음 401 은 다시 오류로 알린다', async () => {
  const iris = await startFakeIris({ token: TOKEN });
  const logger = quietLogger();
  const endpoint = resolveIrisEndpoint(iris.address, { token: 'wrong-token' });
  const cm = track(
    new ConnectionManager(
      endpoint,
      new IrisAPI(endpoint.httpBase, { token: TOKEN }),
      logger,
      { initialReconnectDelay: 10, maxReconnectDelay: 20 }
    )
  );
  const errors = () =>
    logger.lines.error.filter((l: string) => l.startsWith('Connection error'));

  void cm.connectWithRetry();
  await waitFor(() => iris.upgrades.length >= 2, 3000, 'two rejected attempts');
  assert.equal(errors().length, 1);

  // 토큰을 고침 → 연결됨
  endpoint.headers.Authorization = `Bearer ${TOKEN}`;
  await waitFor(() => iris.sockets.size === 1, 3000, 'connected');
  await waitFor(() => cm.getBotId() === '999', 3000, 'bot id');

  // 다시 틀린 토큰으로 바꾸고 끊음 → 새 401 은 다시 오류로
  endpoint.headers.Authorization = 'Bearer wrong-token';
  iris.dropAll();
  await waitFor(() => errors().length === 2, 3000, 'second error log');
  cm.close();
});

test('MultiConnectionManager: 연결마다 토큰을 따로 쓰고, 401 은 연결별로 한 번만 오류로 알린다', async () => {
  const good = await startFakeIris({ token: TOKEN, botId: 1 });
  const locked = await startFakeIris({
    token: 'another-token-0123456789',
    botId: 2,
  });
  const deadPort = await freePort();
  const logger = quietLogger();
  const mcm = track(
    new MultiConnectionManager(logger, {
      initialReconnectDelay: 10,
      maxReconnectDelay: 20,
      healthCheckInterval: 60_000,
    })
  );
  mcm.addConnections([
    { id: 'good', url: good.address, token: TOKEN },
    { id: 'locked', url: `http://${locked.address}`, token: 'wrong-token' },
    { id: 'dead', url: `127.0.0.1:${deadPort}`, token: TOKEN },
  ]);
  assert.throws(
    () => mcm.addConnection({ id: 'bad', url: 'http://127.0.0.1:3000/path' }),
    /IP:PORT/
  );
  // 접속 설정(토큰 헤더)은 상태 객체로 내보내지 않는다
  const state = mcm.getConnectionStates().get('good') as any;
  assert.equal(state.url, good.address);
  assert.equal(state.endpoint, undefined);
  assert.equal(state.token, undefined);

  await mcm.connectAll();
  assert.equal(mcm.getBotId('good'), '1');
  assert.equal(good.upgrades[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(good.upgrades[0].url, '/ws');
  assert.equal(
    good.requests[0].headers.authorization,
    `Bearer ${TOKEN}`,
    '연결별 IrisAPI 도 토큰을 보낸다'
  );

  await waitFor(() => locked.upgrades.length >= 4, 3000, 'retries');
  const lockedErrors = () =>
    logger.lines.error.filter((l: string) =>
      l.startsWith('Connection error for locked')
    );
  assert.equal(lockedErrors().length, 1, '401 오류 로그는 한 번');
  assert.match(lockedErrors()[0], /Iris token rejected/);
  assert.ok(
    logger.lines.debug.some((l: string) =>
      l.startsWith('Connection error for locked (Iris token still rejected)')
    )
  );
  assert.equal(
    locked.upgrades[0].headers.authorization,
    'Bearer wrong-token',
    '다른 연결의 토큰을 보내지 않는다'
  );
  assert.ok(
    !logger.lines.error.some((l: string) =>
      l.startsWith('WebSocket error for locked')
    ),
    '끊으면서 난 오류를 또 알리지 않는다'
  );
  // 401 이 아닌 실패는 매번 알린다
  await waitFor(
    () =>
      logger.lines.error.filter((l: string) =>
        l.startsWith('Connection error for dead')
      ).length >= 2,
    3000,
    'dead connection errors'
  );
  assert.equal(
    mcm.getConnectionStates().get('locked')!.status !== 'connected',
    true
  );
  const lastError = mcm.getConnectionStates().get('locked')!.lastError;
  assert.ok(lastError instanceof IrisAuthError);

  // 토큰 없는 연결이 401 을 받으면 "missing", upgrade 대신 다른 응답이 오면 상태 코드
  mcm.addConnection({ id: 'anonymous', url: locked.address });
  await waitFor(
    () =>
      logger.lines.error.some(
        (l: string) =>
          l.startsWith('Connection error for anonymous') &&
          l.includes('Iris token missing')
      ),
    3000,
    'missing token error'
  );
  const everything = Object.values(logger.lines).flat().join('\n');
  assert.ok(!everything.includes(TOKEN) && !everything.includes('wrong-token'));
  mcm.close();
});

test('MultiConnectionManager: upgrade 대신 다른 HTTP 응답이 오면 상태 코드를 알린다', async () => {
  const server = http.createServer((_req, res) => {
    res.statusCode = 503;
    res.end('unavailable');
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  disposers.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const logger = quietLogger();
  const mcm = track(
    new MultiConnectionManager(logger, {
      initialReconnectDelay: 10,
      healthCheckInterval: 60_000,
    })
  );
  mcm.addConnection({
    id: 'busy',
    url: `127.0.0.1:${(server.address() as AddressInfo).port}`,
  });
  await mcm.connectAll();
  assert.ok(
    logger.lines.error.some(
      (l: string) =>
        l.startsWith('Connection error for busy') &&
        l.includes('Unexpected server response: 503')
    )
  );
  mcm.close();
});

// ---------------------------------------------------------------------------
// Bot: https + wss + 토큰 + 지문
// ---------------------------------------------------------------------------

test('Bot: https:// 주소 + token + tlsFingerprint 로 wss 이벤트를 받고 https 로 답장한다', async () => {
  const iris = await startFakeIris({ tls: true, token: TOKEN });
  const bot = new Bot('SecureBot', `https://${iris.address}`, {
    token: TOKEN,
    tlsFingerprint: iris.fingerprint,
    logLevel: 'error',
    autoRegisterControllers: false,
    connectionOptions: { initialReconnectDelay: 10 },
  });
  disposeAgentOf(bot.api);
  disposeAgentOf((bot as any).connectionManager);
  bot.on('message', async (chat: any) => {
    await chat.reply(`받음: ${chat.message.msg}`);
  });

  void bot.run();
  await waitFor(() => iris.sockets.size === 1, 3000, 'wss connection');
  await waitFor(() => bot.getBotId() === '999', 3000, 'bot id');
  iris.broadcast(chatFrame('안녕'));
  await waitFor(
    () => iris.requests.some((r) => r.path === '/reply'),
    3000,
    'reply'
  );
  bot.stop();

  const reply = iris.requests.find((r) => r.path === '/reply')!;
  assert.equal(reply.body.data, '받음: 안녕');
  assert.equal(iris.upgrades[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(iris.upgrades[0].url, '/ws');
  assert.ok(
    iris.requests.every((r) => r.headers.authorization === `Bearer ${TOKEN}`)
  );
  assert.ok(
    !iris.requests.some((r) => r.path === '/ex/info'),
    '시작할 때 /ex/info 를 부르지 않는다'
  );
});

test('Bot 다중 연결: 기본 연결은 Bot 의 토큰·https 를, 추가 연결은 자기 설정만 쓴다', async () => {
  const main = await startFakeIris({ tls: true, token: TOKEN, botId: 1 });
  const second = await startFakeIris({ botId: 2 });
  const bot = new Bot('MultiSecure', `https://${main.address}`, {
    token: TOKEN,
    tlsFingerprint: main.fingerprint,
    multiConnection: true,
    connections: [{ id: 'second', url: second.address }],
    logLevel: 'error',
    autoRegisterControllers: false,
    connectionOptions: {
      initialReconnectDelay: 10,
      healthCheckInterval: 60_000,
    },
  });
  const mcm = (bot as any).multiConnectionManager;
  disposeAgentOf(bot.api);
  disposeAgentOf((bot as any).connectionManager);
  disposers.push(() => mcm.endpoints.get('default').tls.agent.destroy());
  disposers.push(() =>
    mcm.getApi('default').httpClient.defaults.httpsAgent.destroy()
  );

  void bot.run();
  await waitFor(() => bot.getBotId('default') === '1', 3000, 'default bot id');
  await waitFor(() => bot.getBotId('second') === '2', 3000, 'second bot id');
  bot.stop();

  assert.equal(main.upgrades[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(
    second.upgrades[0].headers.authorization,
    undefined,
    'Bot 의 토큰을 다른 서버로 보내지 않는다'
  );
  assert.ok(
    second.requests.every((r) => r.headers.authorization === undefined)
  );
});

// ---------------------------------------------------------------------------
// 로그에 토큰이 남지 않는지 (실제 Logger 출력 기준)
// ---------------------------------------------------------------------------

test('연결 실패(접속 거부·401·지문 불일치·자체 서명 거절) 로그 어디에도 토큰이 없다', async () => {
  const output: string[] = [];
  const capture = () =>
    new winston.transports.Stream({
      stream: new Writable({
        write(chunk, _encoding, callback) {
          output.push(chunk.toString());
          callback();
        },
      }),
    });
  /** 실제 Logger 의 출력(형식 적용 후)을 output 에도 받음 */
  const tap = (logger: unknown) => {
    const winstonLogger = (logger as any).winstonLogger as winston.Logger;
    winstonLogger.level = 'debug';
    winstonLogger.add(capture());
  };

  const locked = await startFakeIris({ token: 'another-token-0123456789' });
  const raw = await startRawTlsServer();
  const deadPort = await freePort();
  const cases: Array<{ url: string; tlsFingerprint?: string; expect: RegExp }> =
    [
      { url: `127.0.0.1:${deadPort}`, expect: /ECONNREFUSED/ },
      { url: `http://${locked.address}`, expect: /Iris token rejected/ },
      {
        url: `https://${raw.address}`,
        tlsFingerprint: WRONG_PIN,
        expect: /fingerprint mismatch/,
      },
      { url: `https://${raw.address}`, expect: /self-signed certificate/ },
    ];

  for (const { url, tlsFingerprint, expect } of cases) {
    const before = output.length;
    const bot = new Bot('LeakBot', url, {
      token: TOKEN,
      tlsFingerprint,
      logLevel: 'debug',
      autoRegisterControllers: false,
      multiConnection: true,
      connectionOptions: {
        maxReconnectAttempts: 1,
        initialReconnectDelay: 5,
        healthCheckInterval: 60_000,
      },
    });
    const internals = bot as any;
    disposeAgentOf(bot.api);
    disposeAgentOf(internals.connectionManager);
    disposers.push(() =>
      internals.multiConnectionManager.endpoints
        .get('default')
        .tls.agent?.destroy()
    );
    disposers.push(() =>
      internals.multiConnectionManager
        .getApi('default')
        .httpClient.defaults.httpsAgent.destroy()
    );
    tap(internals.logger);
    tap(internals.api.logger);
    tap(internals.multiConnectionManager.getApi('default').logger);

    // 단일 연결 경로, 다중 연결 경로, HTTP 요청 경로를 모두 실패시킴
    await assert.rejects(internals.connectionManager.connectWithRetry());
    await internals.multiConnectionManager.connectAll();
    await assert.rejects(bot.api.getInfo());
    await assert.rejects(bot.api.reply('100', 'hello'));
    await waitFor(
      () => output.slice(before).some((line) => expect.test(line)),
      3000,
      `log line matching ${expect}`
    );
    bot.stop();
  }

  const all = output.join('');
  assert.ok(all.includes('Connection error'), '실패 로그가 실제로 찍혔다');
  assert.ok(all.includes('Get info failed'));
  assert.ok(!all.includes(TOKEN), '토큰이 로그에 없어야 함');
  assert.ok(!/Bearer/i.test(all), 'Authorization 헤더 값도 없어야 함');
  assert.ok(!/authorization/i.test(all));
});

// ---------------------------------------------------------------------------
// Config (환경 변수)
// ---------------------------------------------------------------------------

test('Config: IRIS_TOKEN · IRIS_TLS_FINGERPRINT 를 읽고, 없거나 비어 있으면 undefined', () => {
  const saved = { ...process.env };
  try {
    (Config as any).instance = undefined;
    process.env.IRIS_URL = 'https://127.0.0.1:3000';
    process.env.IRIS_TOKEN = TOKEN;
    process.env.IRIS_TLS_FINGERPRINT = WRONG_PIN;
    const config = Config.getInstance();
    assert.equal(config.irisToken, TOKEN);
    assert.equal(config.irisTlsFingerprint, WRONG_PIN);
    assert.equal(config.get('irisToken'), TOKEN);
    assert.equal(config.getAll().irisTlsFingerprint, WRONG_PIN);

    (Config as any).instance = undefined;
    process.env.IRIS_TOKEN = '';
    delete process.env.IRIS_TLS_FINGERPRINT;
    const empty = Config.getInstance();
    assert.equal(empty.irisToken, undefined);
    assert.equal(empty.irisTlsFingerprint, undefined);
  } finally {
    process.env = saved;
    (Config as any).instance = undefined;
  }
});

// Logger 는 내보내는 이름 그대로 쓰는지만 확인 (위 tap 이 기대는 내부 필드)
test('Logger 는 winston 로거를 winstonLogger 필드에 둔다', () => {
  assert.equal(typeof (new Logger('x') as any).winstonLogger.add, 'function');
});
