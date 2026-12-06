/**
 * 테스트용 가짜 Iris 서버: 127.0.0.1 의 빈 포트에서 HTTP(/config, /reply, /query 등)와
 * WebSocket(/ws)을 흉내 냅니다. 실제 카카오·Iris 에는 연결하지 않습니다.
 * (모든 ID·이름은 임의의 예시 값입니다.)
 */
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import WebSocket, { WebSocketServer } from 'ws';
import { selfSignedCertificate } from './self-signed';

export interface RecordedRequest {
  method: string;
  path: string;
  body: any;
  /** 요청 주소 그대로 (쿼리 포함) */
  url: string;
  headers: http.IncomingHttpHeaders;
}

export type Route = (
  body: any,
  req: http.IncomingMessage
) =>
  | {
      status?: number;
      body?: unknown;
      raw?: string;
      headers?: Record<string, string>;
    }
  | undefined;

export interface FakeIris {
  /** "127.0.0.1:PORT" */
  address: string;
  port: number;
  /** tls 옵션을 켰을 때 서버 인증서의 SHA-256 지문 ("AB:CD:…") */
  fingerprint?: string;
  requests: RecordedRequest[];
  /** WebSocket 업그레이드 요청 (거절한 것 포함) */
  upgrades: Array<{ url: string; headers: http.IncomingHttpHeaders }>;
  /** 지금 연결된 WebSocket 클라이언트 */
  sockets: Set<WebSocket>;
  /** 지금까지 맺어진 WebSocket 연결 수 */
  connections: number;
  botId: string | number;
  /** "METHOD /path" 로 응답을 바꿉니다 */
  routes: Map<string, Route>;
  /** 연결된 모든 클라이언트에 프레임을 보냅니다 */
  broadcast(frame: unknown): void;
  /** 다음 WebSocket 연결이 맺어질 때까지 기다립니다 */
  waitForConnection(): Promise<WebSocket>;
  /** 모든 WebSocket 을 강제로 끊습니다 (네트워크 끊김 흉내) */
  dropAll(): void;
  close(): Promise<void>;
}

/** 채팅 이벤트 프레임 (Iris WebSocket 형식) */
export function chatFrame(
  message: string,
  extra: {
    id?: string;
    origin?: string;
    userId?: string;
    roomId?: string;
    type?: number;
    room?: string;
    sender?: string;
  } = {}
) {
  return {
    room: extra.room ?? 'Test Room',
    sender: extra.sender ?? 'Tester',
    json: {
      id: extra.id ?? '1',
      chat_id: extra.roomId ?? '100',
      user_id: extra.userId ?? '200',
      type: extra.type ?? 1,
      message,
      attachment: '',
      v: JSON.stringify({ origin: extra.origin ?? 'MSG' }),
    },
  };
}

export async function startFakeIris(
  options: {
    botId?: string | number;
    acceptWs?: boolean;
    /** false 면 ping 에 응답하지 않음 (조용히 끊긴 연결 흉내) */
    autoPong?: boolean;
    /** Iris-EX 흉내: 이 토큰이 Authorization: Bearer 로 오지 않으면 401 (/healthz 제외) */
    token?: string;
    /** Iris-EX 흉내: 실행할 때 만든 자체 서명 인증서로 HTTPS/WSS 를 엽니다 */
    tls?: boolean;
  } = {}
): Promise<FakeIris> {
  const requests: RecordedRequest[] = [];
  const routes = new Map<string, Route>();
  const sockets = new Set<WebSocket>();
  let waiters: Array<(ws: WebSocket) => void> = [];

  const authorized = (req: http.IncomingMessage) =>
    options.token === undefined ||
    req.headers.authorization === `Bearer ${options.token}`;
  const upgrades: FakeIris['upgrades'] = [];
  const certificate = options.tls ? selfSignedCertificate() : undefined;

  const handler: http.RequestListener = (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let body: any = undefined;
      try {
        body = text ? JSON.parse(text) : undefined;
      } catch {
        body = text;
      }
      const path = (req.url ?? '/').split('?')[0];
      requests.push({
        method: req.method ?? 'GET',
        path,
        body,
        url: req.url ?? '/',
        headers: req.headers,
      });

      if (path === '/healthz') {
        res.end('ok');
        return;
      }
      if (!authorized(req)) {
        res.statusCode = 401;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ status: false, message: 'unauthorized' }));
        return;
      }

      // 테스트가 routes 에 직접 넣은 함수만 부름 (없거나 함수가 아니면 기본 응답)
      const route = routes.get(`${req.method} ${path}`);
      const result = typeof route === 'function' ? route(body, req) : undefined;
      res.setHeader('Content-Type', 'application/json');
      if (result) {
        res.statusCode = result.status ?? 200;
        for (const [name, value] of Object.entries(result.headers ?? {})) {
          res.setHeader(name, value);
        }
        res.end(result.raw ?? JSON.stringify(result.body ?? {}));
        return;
      }
      if (req.method === 'GET' && path === '/config') {
        res.end(JSON.stringify({ bot_id: fake.botId }));
        return;
      }
      if (path === '/query') {
        res.end(JSON.stringify({ data: [] }));
        return;
      }
      res.end(JSON.stringify({ success: true }));
    });
  };
  const server: http.Server | https.Server = certificate
    ? https.createServer(
        { key: certificate.key, cert: certificate.cert },
        handler
      )
    : http.createServer(handler);

  const wss = new WebSocketServer({
    noServer: true,
    autoPong: options.autoPong ?? true,
  });
  server.on('upgrade', (req, socket, head) => {
    upgrades.push({ url: req.url ?? '/', headers: req.headers });
    // 클라이언트가 응답을 다 읽지 않고 끊으면 ECONNRESET 이 남. 처리되지 않은 오류가 되지 않게 받아 둠
    socket.on('error', () => undefined);
    if (!authorized(req)) {
      socket.end(
        'HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n' +
          '{"status":false,"message":"unauthorized"}'
      );
      return;
    }
    if (options.acceptWs === false || req.url !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      fake.connections++;
      sockets.add(ws);
      ws.on('close', () => sockets.delete(ws));
      const pending = waiters;
      waiters = [];
      for (const w of pending) w(ws);
    });
  });

  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const port = (server.address() as AddressInfo).port;

  const fake: FakeIris = {
    address: `127.0.0.1:${port}`,
    port,
    fingerprint: certificate?.fingerprint,
    requests,
    upgrades,
    sockets,
    connections: 0,
    botId: options.botId ?? 999,
    routes,
    broadcast(frame) {
      const data = typeof frame === 'string' ? frame : JSON.stringify(frame);
      for (const ws of sockets) ws.send(data);
    },
    waitForConnection() {
      return new Promise((resolve) => waiters.push(resolve));
    },
    dropAll() {
      for (const ws of sockets) ws.terminate();
    },
    async close() {
      live.delete(fake);
      for (const ws of sockets) ws.terminate();
      wss.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  live.add(fake);
  return fake;
}

/** 아직 닫히지 않은 가짜 서버 (테스트가 중간에 실패해도 정리할 수 있게) */
const live = new Set<FakeIris>();
/** 닫을 것 (연결 관리자 등) — track() 으로 등록 */
const closables = new Set<{ close(): unknown }>();

/** 테스트가 끝나면(실패해도) 닫을 객체를 등록하고 그대로 돌려줍니다 */
export function track<T extends { close(): unknown }>(obj: T): T {
  closables.add(obj);
  return obj;
}

/**
 * 등록한 객체와 남은 가짜 서버를 모두 닫습니다. 테스트 파일에서 afterEach 로 부릅니다.
 * 정상 경로에서는 테스트가 직접 닫으므로 여기서는 할 일이 없습니다.
 */
export async function cleanupAll(): Promise<void> {
  for (const c of closables) c.close();
  closables.clear();
  await Promise.all([...live].map((f) => f.close()));
}

/** 조건이 참이 될 때까지 기다립니다 (최대 timeoutMs) */
export async function waitFor(
  condition: () => boolean,
  timeoutMs = 3000,
  label = 'condition'
): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`timed out waiting for ${label}`);
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** 지금 비어 있는 TCP 포트 하나 */
export async function freePort(): Promise<number> {
  const server = http.createServer();
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
