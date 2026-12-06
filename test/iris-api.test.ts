/**
 * IrisAPI 테스트: 실제 Iris 에 연결하지 않고 node:http 로 가짜 Iris 서버를
 * 임의 포트에 띄워 reply·query 가 보내는 경로·본문과 응답 파싱을 확인합니다.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import '../dist'; // 경로 별칭(@/) 등록 (src/paths.ts)
import { IrisAPI } from '../dist';

interface ReceivedRequest {
  method: string;
  url: string;
  body: unknown;
}

interface FakeServer {
  port: number;
  requests: ReceivedRequest[];
  server: http.Server;
}

async function startFakeIris(responseFor: (req: ReceivedRequest) => { status?: number; body: string }): Promise<FakeServer> {
  const requests: ReceivedRequest[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString();
    });
    req.on('end', () => {
      const received: ReceivedRequest = {
        method: req.method ?? '',
        url: req.url ?? '',
        body: raw === '' ? undefined : JSON.parse(raw),
      };
      requests.push(received);
      const response = responseFor(received);
      res.writeHead(response.status ?? 200, { 'content-type': 'application/json' });
      res.end(response.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address !== null && typeof address === 'object');
  return { port: address.port, requests, server };
}

function destroyApi(api: IrisAPI): void {
  const client = (api as unknown as {
    httpClient: {
      defaults: {
        httpAgent?: { destroy(): void };
        httpsAgent?: { destroy(): void };
      };
    };
  }).httpClient;
  client.defaults.httpAgent?.destroy();
  client.defaults.httpsAgent?.destroy();
}

describe('IrisAPI', () => {
  it('reply 는 POST /reply 로 room·message 를 보낸다', async (t) => {
    const fake = await startFakeIris(() => ({ body: '{"success":true}' }));
    t.after(() => {
      fake.server.closeAllConnections?.();
      fake.server.close();
    });

    const api = new IrisAPI(`http://127.0.0.1:${fake.port}`);
    t.after(() => destroyApi(api));

    const result = await api.reply('100', 'hello');
    assert.deepEqual(result, { success: true });
    assert.equal(fake.requests.length, 1);
    assert.equal(fake.requests[0].method, 'POST');
    assert.equal(fake.requests[0].url, '/reply');
    assert.deepEqual(fake.requests[0].body, { type: 'text', room: '100', data: 'hello' });
  });

  it('query 는 POST /query 로 query·bind 를 보내고 큰 정수 ID 를 잃지 않는다', async (t) => {
    const fake = await startFakeIris((req) => {
      if (req.url === '/query') {
        // user_id 는 JSON.parse 로 읽으면 값이 바뀌는 64비트 정수
        return { body: '{"data":[{"user_id":9007199254740993,"nick":"tester"}],"error":null}' };
      }
      return { body: '{}' };
    });
    t.after(() => {
      fake.server.closeAllConnections?.();
      fake.server.close();
    });

    const api = new IrisAPI(`http://127.0.0.1:${fake.port}`);
    t.after(() => destroyApi(api));

    const rows = await api.query('SELECT * FROM users WHERE id = ?', [42]);
    assert.equal(fake.requests.length, 1);
    assert.equal(fake.requests[0].method, 'POST');
    assert.equal(fake.requests[0].url, '/query');
    assert.deepEqual(fake.requests[0].body, { query: 'SELECT * FROM users WHERE id = ?', bind: [42] });
    assert.equal(rows.length, 1);
    // 안전 범위를 넘는 정수는 문자열로 유지되어 값이 그대로다
    assert.equal(rows[0].user_id, '9007199254740993');
    assert.equal(rows[0].nick, 'tester');
  });
});
