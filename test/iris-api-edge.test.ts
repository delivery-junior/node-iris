/**
 * IrisAPI 의 드문 응답: 본문 없는 응답, data 가 빠진 queryMany 결과, members 가 빠진 방 멤버 응답,
 * 404 가 아닌 오류, 미디어 전송 실패, 방 없이 DB 에서 찾는 이름.
 * 127.0.0.1 의 로컬 HTTP 서버로 Iris 를 흉내 냅니다. (모든 ID·이름은 임의의 예시 값입니다.)
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { IrisAPI, IrisApiError } from '../dist';

type Reply = { status?: number; body?: unknown };
const routes = new Map<string, (body: any) => Reply>();
let server: http.Server;
let base: string;

before(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      const text = Buffer.concat(chunks).toString('utf8');
      const handler = routes.get(`${req.method} ${path}`);
      const reply = handler
        ? handler(text ? JSON.parse(text) : undefined)
        : { status: 404, body: { message: 'not here' } };
      res.writeHead(reply.status ?? 200);
      res.end(
        reply.body === undefined ? undefined : JSON.stringify(reply.body)
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => routes.clear());

function createApi() {
  const api = new IrisAPI(base);
  const errors: unknown[][] = [];
  (api as any).logger = {
    error: (...a: unknown[]) => errors.push(a),
    warn: () => undefined,
    info: () => undefined,
    debug: () => undefined,
  };
  return { api, errors };
}

test('요청: HTTP 어댑터가 본문 없이(undefined) 돌려줘도 null 로 처리한다', async () => {
  const { api } = createApi();
  (api as any).httpClient.request = async () => ({
    status: 200,
    data: undefined,
  });
  assert.equal(await (api as any).request('GET', '/x'), null);
  (api as any).httpClient.request = async () => ({ status: 200, data: null });
  assert.equal(await (api as any).request('GET', '/x'), null);
});

test('queryMany: 응답에 data 가 없으면 질의마다 빈 배열', async () => {
  const { api } = createApi();
  routes.set('POST /query', () => ({ body: { success: true } }));
  assert.deepEqual(
    await api.queryMany([{ query: 'SELECT 1' }, { query: 'SELECT 2' }]),
    [[], []]
  );
});

test('getRoomMembers: members 가 없으면 빈 목록, 404 가 아닌 오류는 그대로 던진다', async () => {
  const { api } = createApi();
  routes.set('GET /room/1/members', () => ({ body: { payload: {} } }));
  assert.deepEqual(await api.getRoomMembers(1), []);

  routes.set('GET /room/2/members', () => ({
    status: 500,
    body: { message: '고장' },
  }));
  await assert.rejects(
    api.getRoomMembers(2),
    (e: any) => e instanceof IrisApiError && e.status === 500
  );
  // 실패해도 다음 요청은 다시 보냄 (진행 중 요청을 지움)
  routes.set('GET /room/2/members', () => ({
    body: { payload: { members: [{ user_id: 7, nickname: '칠' }] } },
  }));
  assert.equal((await api.getRoomMembers(2))[0].nickname, '칠');
});

test('replyMedia: /reply 가 실패하면 로그를 남기고 예외를 그대로 던진다', async () => {
  const { api, errors } = createApi();
  routes.set('POST /reply', () => ({
    status: 500,
    body: { message: '전송 실패' },
  }));
  await assert.rejects(api.replyMedia(1, Buffer.from('img')), IrisApiError);
  assert.ok(errors.some((e) => e[0] === 'Reply media failed:'));
});

test('resolveUserName: 방 없이 묻으면 /user/name 다음 DB 전체에서 이름을 찾는다', async () => {
  const { api } = createApi();
  routes.set('GET /user/name/5', () => ({ body: { payload: null } }));
  const binds: unknown[] = [];
  routes.set('POST /query', (body) => {
    binds.push(body.bind);
    return { body: { data: [{ nickname: '디비이름' }] } };
  });
  assert.equal(await api.resolveUserName(5), '디비이름');
  assert.deepEqual(binds, [['5']]);
});
