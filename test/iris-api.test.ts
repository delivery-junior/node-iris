/**
 * IrisAPI: 로컬 HTTP 서버로 Iris 를 흉내 내고 요청 경로·본문과 응답 해석을 확인합니다.
 * 외부 네트워크에는 요청하지 않습니다. (모든 ID·이름은 임의의 예시 값입니다.)
 */
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { IrisAPI, IrisApiError } from '../dist';

interface Received {
  method: string;
  path: string;
  query: Record<string, string>;
  body: string;
}

interface Reply {
  status?: number;
  body?: string | object;
  headers?: Record<string, string>;
  raw?: Buffer;
}

type Route = (req: Received) => Reply;

let server: http.Server;
let base: string;
let received: Received[] = [];
const routes = new Map<string, Route>();

function route(key: string, reply: Reply | Route): void {
  routes.set(key, typeof reply === 'function' ? reply : () => reply);
}

before(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const rec: Received = {
        method: req.method ?? '',
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        body: Buffer.concat(chunks).toString('utf8'),
      };
      received.push(rec);
      // 테스트가 route() 로 등록한 키만 찾고, 없으면 404 (객체 속성 조회를 쓰지 않음)
      const handler = routes.get(`${rec.method} ${rec.path}`);
      const reply: Reply = handler
        ? handler(rec)
        : { status: 404, body: { message: 'not here' } };
      res.writeHead(reply.status ?? 200, reply.headers ?? {});
      if (reply.raw) res.end(reply.raw);
      else if (typeof reply.body === 'string') res.end(reply.body);
      else if (reply.body === undefined) res.end();
      else res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  received = [];
  routes.clear();
});

interface Logs {
  error: unknown[][];
  warn: unknown[][];
}

function createApi(options = {}): { api: IrisAPI; logs: Logs } {
  // 끝의 '/' 는 떼어 낸다
  const api = new IrisAPI(`${base}//`, options);
  const logs: Logs = { error: [], warn: [] };
  (api as any).logger = {
    error: (...a: unknown[]) => logs.error.push(a),
    warn: (...a: unknown[]) => logs.warn.push(a),
    info: () => undefined,
    debug: () => undefined,
  };
  return { api, logs };
}

const json = (r: Received) => JSON.parse(r.body);
const last = (): Received => received[received.length - 1];

test('reply: /reply 로 text 를 보내고, 방·스레드 ID 는 문자열(큰 정수 그대로)', async () => {
  route('POST /reply', { body: { success: true } });
  const { api } = createApi();

  assert.deepEqual(await api.reply(18000000000000001n, '안녕'), {
    success: true,
  });
  await api.reply(' 100 ', '두번째', 9007199254740993n);
  await api.reply(100, '세번째', '');

  assert.equal(received[0].path, '/reply');
  assert.deepEqual(json(received[0]), {
    type: 'text',
    room: '18000000000000001',
    data: '안녕',
  });
  assert.deepEqual(json(received[1]), {
    type: 'text',
    room: '100',
    data: '두번째',
    threadId: '9007199254740993',
  });
  assert.equal(json(received[2]).threadId, undefined);
});

test('요청 오류: HTTP 오류·success:false·깨진 JSON 은 IrisApiError', async () => {
  const { api, logs } = createApi();

  route('POST /reply', { status: 500, body: { message: '서버 고장' } });
  await assert.rejects(api.reply(1, 'x'), (e: any) => {
    assert.ok(e instanceof IrisApiError);
    assert.equal(e.status, 500);
    assert.equal(e.endpoint, '/reply');
    assert.equal(e.message, 'Iris error: 서버 고장');
    assert.deepEqual(e.body, { message: '서버 고장' });
    return true;
  });
  assert.equal(logs.error.length, 1);

  route('POST /reply', { status: 400, body: { error: 'bad room' } });
  await assert.rejects(api.reply(1, 'x'), /Iris error: bad room/);

  route('POST /reply', { status: 503, body: '' });
  await assert.rejects(api.reply(1, 'x'), /Iris error: HTTP 503/);

  route('POST /reply', { status: 502, body: '<html>bad gateway' });
  await assert.rejects(api.reply(1, 'x'), (e: any) => {
    assert.equal(e.status, 502);
    assert.equal(e.message, 'Iris error: HTTP 502 (POST /reply)');
    return true;
  });

  route('POST /reply', { body: 'not json' });
  await assert.rejects(
    api.reply(1, 'x'),
    /Iris response JSON parsing error: not json/
  );

  route('POST /reply', { body: { success: false, message: '전송 실패' } });
  await assert.rejects(api.reply(1, 'x'), /Iris error: 전송 실패/);

  route('POST /reply', { body: { success: false } });
  await assert.rejects(api.reply(1, 'x'), /Iris error: Unknown error/);
});

test('replyMedia: Buffer·Uint8Array·data URI·파일 경로·이름 붙인 이미지', async () => {
  route('POST /reply', { body: { success: true } });
  const { api, logs } = createApi();

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'iris-api-'));
  const file = path.join(dir, 'a.png');
  await fs.writeFile(file, Buffer.from('file-bytes'));
  try {
    // 한 장이면 type: image, data 는 문자열
    await api.replyMedia(5, Buffer.from('one'), 7);
    assert.deepEqual(json(received[0]), {
      type: 'image',
      room: '5',
      data: Buffer.from('one').toString('base64'),
      threadId: '7',
    });

    await api.replyMedia(5, [
      new Uint8Array([1, 2, 3]),
      'data:image/png;base64,QUJD',
      file,
      { name: 'b.jpg', data: Buffer.from('named'), mime: 'image/jpeg' },
      { name: 'c.jpg', data: Buffer.from('c') },
    ]);
    const body = json(received[1]);
    assert.equal(body.type, 'image_multiple');
    assert.equal(body.threadId, undefined);
    assert.deepEqual(body.data, [
      Buffer.from([1, 2, 3]).toString('base64'),
      'QUJD',
      Buffer.from('file-bytes').toString('base64'),
      {
        name: 'b.jpg',
        b64: Buffer.from('named').toString('base64'),
        mime: 'image/jpeg',
      },
      { name: 'c.jpg', b64: Buffer.from('c').toString('base64') },
    ]);

    // 이름 붙인 한 장은 image_multiple
    await api.replyMedia(5, { name: 'd.png', data: Buffer.from('d') });
    assert.equal(json(received[2]).type, 'image_multiple');

    // 변환에 실패한 항목은 건너뛰고 나머지만 보낸다
    await api.replyMedia(5, [
      path.join(dir, 'missing.png'),
      123 as any,
      Buffer.from('ok'),
    ]);
    assert.deepEqual(
      json(received[3]).data,
      Buffer.from('ok').toString('base64')
    );
    assert.equal(logs.error.length, 2);

    // 모두 실패하면 요청하지 않는다
    assert.equal(await api.replyMedia(5, [path.join(dir, 'x')]), undefined);
    assert.equal(received.length, 4);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('replyImageUrl(s): 이미지를 내려받아 base64 로 보내고, 하나라도 실패하면 보내지 않는다', async () => {
  route('GET /img/a.png', {
    raw: Buffer.from([0x89, 0x50]),
    headers: { 'content-type': 'image/png' },
  });
  route('GET /img/b.png', { raw: Buffer.from('bbb') });
  route('POST /reply', { body: { success: true } });
  const { api } = createApi();

  await api.replyImageUrl(1, `${base}/img/a.png`, 3);
  assert.deepEqual(json(received[1]), {
    type: 'image',
    room: '1',
    data: Buffer.from([0x89, 0x50]).toString('base64'),
    threadId: '3',
  });

  received = [];
  await api.replyImageUrls(1, [`${base}/img/a.png`, `${base}/img/b.png`]);
  const post = received.find((r) => r.method === 'POST')!;
  assert.equal(json(post).type, 'image_multiple');
  assert.equal(json(post).data.length, 2);

  // 다운로드 실패(404) → 전송 없이 예외
  received = [];
  await assert.rejects(
    api.replyImageUrls(1, [`${base}/img/a.png`, `${base}/img/none.png`]),
    /Failed to download image from/
  );
  assert.equal(
    received.filter((r) => r.method === 'POST').length,
    0,
    '전송하지 않음'
  );

  // 빈 목록은 아무것도 하지 않는다
  received = [];
  assert.equal(await api.replyImageUrls(1, []), undefined);
  assert.equal(received.length, 0);

  // replyMedia 에 http(s) 주소를 넘겨도 내려받는다
  received = [];
  await api.replyMedia(1, `${base}/img/b.png`);
  assert.equal(
    json(received.find((r) => r.method === 'POST')!).data,
    Buffer.from('bbb').toString('base64')
  );
});

test('replyFile: 종류·이름·mime 을 담아 보낸다 (기본 media)', async () => {
  route('POST /reply', { body: { success: true } });
  const { api, logs } = createApi();

  await api.replyFile(9, { name: 'v.mp4', data: Buffer.from('vid') });
  await api.replyFile(
    9,
    { name: 'a.m4a', data: Buffer.from('aud'), mime: 'audio/mp4' },
    'audio',
    11n
  );
  assert.deepEqual(json(received[0]), {
    type: 'media',
    room: '9',
    data: { name: 'v.mp4', b64: Buffer.from('vid').toString('base64') },
  });
  assert.deepEqual(json(received[1]), {
    type: 'audio',
    room: '9',
    data: {
      name: 'a.m4a',
      b64: Buffer.from('aud').toString('base64'),
      mime: 'audio/mp4',
    },
    threadId: '11',
  });

  await assert.rejects(
    api.replyFile(9, { name: 'x', data: 42 as any }),
    /Unsupported media input/
  );
  assert.equal(logs.error.length, 1);
});

test('decrypt: user_id 는 줄 때만 보내고 plain_text 를 돌려준다', async () => {
  route('POST /decrypt', (r) => ({
    body: { plain_text: `plain:${json(r).b64_ciphertext}` },
  }));
  const { api } = createApi();

  assert.equal(await api.decrypt(31, 'CIPHER'), 'plain:CIPHER');
  assert.equal(await api.decrypt(31, 'C2', 12345678901234567890n), 'plain:C2');
  assert.deepEqual(json(received[0]), { enc: 31, b64_ciphertext: 'CIPHER' });
  assert.equal(json(received[1]).user_id, '12345678901234567890');

  route('POST /decrypt', { body: {} });
  assert.equal(await api.decrypt(1, 'x'), null);

  route('POST /decrypt', { status: 500, body: { message: 'no' } });
  await assert.rejects(api.decrypt(1, 'x'), IrisApiError);
});

test('query / queryMany: 결과 배열, SQL 오류는 빈 배열 + 경고, 큰 정수 보존', async () => {
  const { api, logs } = createApi();

  route('POST /query', {
    body: '{"data":[{"user_id":9007199254740993,"name":"가"}]}',
  });
  const rows = await api.query('SELECT 1', [1n]);
  assert.deepEqual(json(received[0]), { query: 'SELECT 1', bind: ['1'] });
  assert.equal(rows[0].user_id, '9007199254740993');
  assert.equal(rows[0].name, '가');

  route('POST /query', { body: { error: 'syntax error' } });
  assert.deepEqual(await api.query('SELEC'), []);
  assert.match(String(logs.warn[0][0]), /syntax error/);

  route('POST /query', { status: 500, body: { message: 'down' } });
  await assert.rejects(api.query('SELECT 1'), /down/);

  // queryMany
  received = [];
  assert.deepEqual(await api.queryMany([]), []);
  assert.equal(received.length, 0);

  route('POST /query', {
    body: { data: [[{ a: 1 }], 'oops'], error: 'partial' },
  });
  const many = await api.queryMany([
    { query: 'A' },
    { query: 'B', bind: [2] },
    { query: 'C' },
  ]);
  assert.deepEqual(json(received[0]), {
    queries: [
      { query: 'A', bind: [] },
      { query: 'B', bind: [2] },
      { query: 'C', bind: [] },
    ],
  });
  assert.deepEqual(many, [[{ a: 1 }], [], []]);
  assert.ok(logs.warn.some((w) => /partial/.test(String(w[0]))));

  route('POST /query', { status: 500, body: {} });
  await assert.rejects(api.queryMany([{ query: 'A' }]), /HTTP 500/);
});

test('설정·AOT·프로세스: getInfo / getConfig / setConfig / getAot / processCommand', async () => {
  const { api } = createApi();
  route('GET /config', { body: { bot_name: '봇', bot_id: 1 } });
  assert.deepEqual(await api.getInfo(), { bot_name: '봇', bot_id: 1 });
  assert.deepEqual(await api.getConfig(), { bot_name: '봇', bot_id: 1 });

  route('POST /config/sendrate', { body: { success: true } });
  await api.setConfig('sendrate', { rate: 50 } as any);
  assert.equal(last().path, '/config/sendrate');
  assert.deepEqual(json(last()), { rate: 50 });

  // 없는 설정 이름 → 404 → 예외
  await assert.rejects(api.setConfig('types' as any, {} as any), IrisApiError);

  // AOT 는 success:false 도 그대로 돌려준다
  route('GET /aot', { body: { success: false, aot: null } });
  assert.deepEqual(await api.getAot(), { success: false, aot: null });
  route('GET /aot', { status: 500, body: {} });
  await assert.rejects(api.getAot(), IrisApiError);

  route('GET /config', { status: 500, body: {} });
  await assert.rejects(api.getInfo(), IrisApiError);

  route('GET /process-status', { body: { running: true } });
  assert.deepEqual(await api.getProcessStatus(), { running: true });

  route('POST /process-command', { body: { success: true } });
  await api.processCommand('restart');
  assert.deepEqual(json(last()), { command: 'restart' });
  await assert.rejects(
    api.processCommand('rm -rf' as any),
    /Invalid process command/
  );
});

test('getRooms / getRoom / getRoomName / getRoomLinks', async () => {
  const { api } = createApi();

  route('GET /rooms', {
    body: '{"rooms":[{"id":18000000000000001,"name":"","updated_at":1700000000}]}',
  });
  assert.deepEqual(await api.getRooms(5), [
    { id: '18000000000000001', name: null, updatedAt: '1700000000' },
  ]);
  assert.deepEqual(last().query, { limit: '5' });
  route('GET /rooms', { body: {} });
  assert.deepEqual(await api.getRooms(), []);
  assert.deepEqual(last().query, {});

  route('GET /room/100', {
    body: {
      payload: {
        id: 100,
        name: '방',
        link_id: 77,
        type: 'OM',
        active_member_ids: '[1,9007199254740993]',
        last_updated_at: 5,
      },
    },
  });
  const room = await api.getRoom(100);
  assert.equal(room!.id, '100');
  assert.equal(room!.isOpenChat, true);
  assert.equal(room!.linkId, '77');
  assert.deepEqual(room!.activeMemberIds, ['1', '9007199254740993']);
  assert.equal(room!.lastUpdatedAt, '5');

  // active_member_ids 가 배열이거나 깨져 있어도 방 정보는 돌려준다
  route('GET /room/101', {
    body: { payload: { id: 101, active_member_ids: [3] } },
  });
  const r101 = await api.getRoom(101);
  assert.deepEqual(r101!.activeMemberIds, ['3']);
  assert.equal(r101!.isOpenChat, false);
  assert.equal(r101!.type, null);
  route('GET /room/102', {
    body: { payload: { id: 102, active_member_ids: '[broken' } },
  });
  assert.deepEqual((await api.getRoom(102))!.activeMemberIds, []);

  // 없는 방: payload 가 비었거나 "not found" 오류
  route('GET /room/103', { body: { payload: {} } });
  assert.equal(await api.getRoom(103), null);
  route('GET /room/104', { body: { payload: null, error: 'room not found' } });
  assert.equal(await api.getRoom(104), null);
  // 그 밖의 오류는 던진다
  route('GET /room/105', { status: 500, body: { message: 'db locked' } });
  await assert.rejects(api.getRoom(105), /db locked/);

  route('GET /room/name/100', { body: { payload: { name: '  방 이름 ' } } });
  assert.equal(await api.getRoomName(100), '방 이름');
  route('GET /room/name/101', { body: { payload: { name: 3 } } });
  assert.equal(await api.getRoomName(101), null);

  route('GET /room/100/links', {
    body: {
      payload: [
        {
          id: 1,
          name: '링크',
          url: 'https://open.kakao.com/o/x',
          image_url: '',
          description: null,
        },
      ],
    },
  });
  assert.deepEqual(await api.getRoomLinks(100), {
    id: '1',
    name: '링크',
    url: 'https://open.kakao.com/o/x',
    imageUrl: null,
    description: null,
    raw: {
      id: 1,
      name: '링크',
      url: 'https://open.kakao.com/o/x',
      image_url: '',
      description: null,
    },
  });
  route('GET /room/101/links', { body: { payload: { id: 2, name: 'n' } } });
  assert.equal((await api.getRoomLinks(101))!.id, '2');
  route('GET /room/102/links', { body: { payload: [] } });
  assert.equal(await api.getRoomLinks(102), null);
  route('GET /room/103/links', { body: { payload: 'x' } });
  assert.equal(await api.getRoomLinks(103), null);
});

test('구버전 Iris: 404 를 받은 엔드포인트는 다시 부르지 않고 null', async () => {
  const { api } = createApi();
  // 라우트가 없으므로 404
  assert.equal(await api.getRoom(1), null);
  assert.equal(await api.getRoom(2), null);
  assert.equal(received.length, 1);
  assert.equal(await api.getUser(1), null);
  assert.equal(await api.getChat(1), null);
  assert.deepEqual(await api.getReactions(1), []);
  assert.equal(received.length, 4);
  assert.deepEqual(await api.getRoomMembers(1), []);
  assert.deepEqual(await api.getRoomMembers(2), []);
  assert.equal(await api.getRoomMember(2, 1), null);
  assert.equal(received.length, 5);
});

test('getRoomMembers: 캐시·동시 요청 합치기·refresh·invalidate', async () => {
  const { api } = createApi();
  let calls = 0;
  route('GET /room/100/members', () => {
    calls++;
    return {
      body:
        '{"payload":{"members":[' +
        '{"user_id":9007199254740993,"nickname":" 가 ","profile_image_url":"","privilege":"1"},' +
        '{"user_id":2,"nickname":""},null,{"nickname":"id 없음"}]}}',
    };
  });

  const [a, b] = await Promise.all([
    api.getRoomMembers(100),
    api.getRoomMembers('100'),
  ]);
  assert.equal(calls, 1, '동시 요청은 한 번');
  assert.equal(a, b);
  assert.deepEqual(
    a.map((m) => [m.userId, m.nickname, m.profileImageUrl, m.privilege]),
    [
      ['9007199254740993', '가', null, 1],
      ['2', null, null, undefined],
    ]
  );

  const m = await api.getRoomMember(100, 9007199254740993n);
  assert.equal(m!.nickname, '가');
  assert.equal(await api.getRoomMember(100, 3), null);
  assert.equal(calls, 1, '캐시 사용');

  await api.getRoomMembers(100, { refresh: true });
  assert.equal(calls, 2);
  api.invalidateRoomMembers(100);
  await api.getRoomMembers(100);
  assert.equal(calls, 3);
  api.invalidateRoomMembers();
  await api.getRoomMembers(100);
  assert.equal(calls, 4);

  // TTL 0 이면 캐시하지 않는다
  const { api: noCache } = createApi({ memberCacheTtlMs: 0 });
  await noCache.getRoomMembers(100);
  await noCache.getRoomMembers(100);
  assert.equal(calls, 6);

  // 404 가 아닌 오류는 던지고, 다음에 다시 시도한다
  route('GET /room/200/members', { status: 500, body: { message: 'busy' } });
  await assert.rejects(api.getRoomMembers(200), /busy/);
  route('GET /room/200/members', { body: { payload: { members: [] } } });
  assert.deepEqual(await api.getRoomMembers(200), []);
});

test('getRoomMembers: 캐시는 500 방을 넘으면 가장 오래된 방부터 버린다', async () => {
  const { api } = createApi();
  const cache: Map<string, unknown> = (api as any).memberCache;
  for (let i = 0; i < 500; i++) {
    cache.set(`r${i}`, { at: Date.now(), members: [], byId: new Map() });
  }
  route('GET /room/new/members', { body: { payload: { members: [] } } });
  await api.getRoomMembers('new');
  assert.equal(cache.size, 500);
  assert.equal(cache.has('r0'), false);
  assert.equal(cache.has('new'), true);
});

test('getUser / getUserName', async () => {
  const { api } = createApi();
  route('GET /user/5', {
    body: { payload: { id: 5, name: ' 철수 ', profile_image_url: 'http://p' } },
  });
  assert.deepEqual(await api.getUser(5), {
    id: '5',
    name: '철수',
    profileImageUrl: 'http://p',
    raw: { id: 5, name: ' 철수 ', profile_image_url: 'http://p' },
  });
  route('GET /user/6', {
    body: { payload: { name: '', profile_image_url: 'x' } },
  });
  const u6 = await api.getUser(6);
  assert.equal(u6!.id, '6');
  assert.equal(u6!.name, null);
  route('GET /user/7', { body: { payload: { name: ' ' } } });
  assert.equal(await api.getUser(7), null);
  route('GET /user/8', { body: { payload: null } });
  assert.equal(await api.getUser(8), null);
  route('GET /user/9', { body: 'null' });
  assert.equal(await api.getUser(9), null);
  route('GET /user/10', { body: { payload: null, error: 'user not found' } });
  assert.equal(await api.getUser(10), null);

  route('GET /user/name/5', { body: { payload: { name: '영희' } } });
  assert.equal(await api.getUserName(5), '영희');
});

test('resolveUserName: 멤버 캐시 → /user/name → 방 멤버 → DB 순서', async () => {
  const { api } = createApi();
  route('GET /room/100/members', {
    body: { payload: { members: [{ user_id: 1, nickname: '멤버닉' }] } },
  });
  await api.getRoomMembers(100);

  // 1. 캐시에 있으면 요청하지 않는다
  received = [];
  assert.equal(await api.resolveUserName(1, 100), '멤버닉');
  assert.equal(received.length, 0);

  // 2. /user/name
  route('GET /user/name/2', { body: { payload: { name: '이름API' } } });
  assert.equal(await api.resolveUserName(2, 100), '이름API');
  assert.equal(await api.resolveUserName(2, ''), '이름API');

  // refresh: 캐시를 건너뛰고 /user/name 부터
  route('GET /user/name/1', { body: { payload: { name: '새이름' } } });
  assert.equal(await api.resolveUserName(1, 100, { refresh: true }), '새이름');

  // 3. /user/name 오류 → 방 멤버 목록
  route('GET /user/name/3', { status: 500, body: {} });
  route('GET /room/300/members', {
    body: { payload: { members: [{ user_id: 3, nickname: '방닉' }] } },
  });
  assert.equal(await api.resolveUserName(3, 300), '방닉');

  // 4. DB: 방 범위 → 전체 → friends
  const queries: Array<{ query: string; bind: unknown[] }> = [];
  route('POST /query', (r) => {
    const q = json(r);
    queries.push(q);
    if (q.query.includes('involved_chat_id')) return { body: { data: [] } };
    if (q.query.includes('open_chat_member')) return { body: { data: [] } };
    return { body: { data: [{ name: '친구' }] } };
  });
  route('GET /user/name/4', { body: { payload: null } });
  route('GET /room/400/members', { body: { payload: { members: [] } } });
  assert.equal(await api.resolveUserName(4, 400), '친구');
  assert.deepEqual(
    queries.map((q) => q.bind),
    [['4', '400'], ['4'], ['4']]
  );

  // 방 범위 DB 조회에서 찾음
  route('POST /query', { body: { data: [{ nickname: '오픈닉' }] } });
  assert.equal(await api.resolveUserName(4, 400), '오픈닉');
});

test('resolveUserName: friends 테이블이 없으면 한 번만 묻고, DB 오류는 null', async () => {
  const { api } = createApi();
  route('GET /user/name/4', { body: { payload: null } });
  let friendsAsked = 0;
  route('POST /query', (r) => {
    if (json(r).query.includes('friends')) {
      friendsAsked++;
      return { body: { data: [], error: 'no such table: friends' } };
    }
    return { body: { data: [] } };
  });
  assert.equal(await api.resolveUserName(4), null);
  assert.equal(await api.resolveUserName(4, null), null);
  assert.equal(friendsAsked, 1);

  route('POST /query', { status: 500, body: {} });
  assert.equal(await api.resolveUserName(4), null);

  // 방 멤버 조회 오류도 삼키고 다음 단계로
  const { api: api2 } = createApi();
  route('GET /room/9/members', { status: 500, body: {} });
  route('POST /query', { body: { data: [{ nickname: 'db' }] } });
  assert.equal(await api2.resolveUserName(4, 9), 'db');
});

const frame = (id: number, extra: object = {}) => ({
  msg: `m${id}`,
  room: '방',
  sender: '보낸이',
  json: { _id: id, chat_id: 100 },
  ...extra,
});

test('getChat / getAdjacentChat: 프레임으로 바꾸고 덧붙은 키도 보존', async () => {
  const { api } = createApi();
  route('GET /chat/1', {
    body: { payload: frame(1, { extension: { a: 1 }, extra: 'keep' }) },
  });
  const c = await api.getChat(1);
  assert.equal(c!.msg, 'm1');
  assert.deepEqual(c!.extension, { a: 1 });
  assert.equal((c as any).extra, 'keep');

  // json 이 없으면 프레임이 아니다
  route('GET /chat/2', { body: { payload: { msg: 'x' } } });
  assert.equal(await api.getChat(2), null);
  route('GET /chat/3', {
    body: { payload: { msg: 3, json: { _id: 3 }, extension: 'no' } },
  });
  const c3 = await api.getChat(3);
  assert.deepEqual([c3!.msg, c3!.room, c3!.sender], ['', '', '']);

  route('GET /chat/1/prev/2', { body: { payload: [frame(8), frame(9)] } });
  assert.equal((await api.getAdjacentChat(1, 'prev', 2.7))!.msg, 'm9');
  route('GET /chat/1/next/1', { body: { payload: frame(2) } });
  assert.equal((await api.getAdjacentChat(1, 'next', 0))!.msg, 'm2');
  assert.equal((await api.getAdjacentChat(1, 'next'))!.msg, 'm2');
});

test('getChatMessages: 쿼리 매개변수와 페이지 정보', async () => {
  const { api } = createApi();
  route('GET /chat/100/messages', {
    body: {
      payload: {
        items: [frame(1), { bad: true }, frame(2)],
        next_cursor: 99,
        has_more: 1,
      },
    },
  });
  const page = await api.getChatMessages(100, {
    limit: 20,
    before: 9007199254740993n,
    after: 1,
    around: '5',
    userId: 7,
    types: ['text', 'photo'],
    fromCreatedAt: 10,
    toCreatedAt: 20,
  });
  assert.deepEqual(last().query, {
    limit: '20',
    before: '9007199254740993',
    after: '1',
    around: '5',
    user_id: '7',
    types: 'text,photo',
    from_created_at: '10',
    to_created_at: '20',
  });
  assert.deepEqual(
    page.items.map((f) => f.msg),
    ['m1', 'm2']
  );
  assert.equal(page.nextCursor, '99');
  assert.equal(page.hasMore, true);

  route('GET /chat/100/messages', { body: { payload: null } });
  assert.deepEqual(await api.getChatMessages(100), {
    items: [],
    nextCursor: null,
    hasMore: false,
  });
  assert.deepEqual(last().query, {});

  route('GET /chat/100/messages', { body: { payload: null, error: 'boom' } });
  await assert.rejects(api.getChatMessages(100), /Iris error: boom/);
});

test('getDeletedChat / getReactions', async () => {
  const { api } = createApi();
  route('GET /chat/5/deleted', {
    body: {
      payload: {
        deleted: 1,
        who: 'user',
        log_id: 5,
        marker_id: 6,
        original_exists: true,
        original: frame(5),
      },
    },
  });
  const d = await api.getDeletedChat(5);
  assert.equal(d!.deleted, true);
  assert.equal(d!.who, 'user');
  assert.equal(d!.logId, '5');
  assert.equal(d!.markerId, '6');
  assert.equal(d!.originalExists, true);
  assert.equal(d!.original!.msg, 'm5');

  route('GET /chat/6/deleted', { body: { payload: {} } });
  const d6 = await api.getDeletedChat(6);
  assert.deepEqual(
    [d6!.deleted, d6!.who, d6!.logId, d6!.original],
    [false, null, null, null]
  );
  route('GET /chat/7/deleted', { body: { payload: null } });
  assert.equal(await api.getDeletedChat(7), null);
  route('GET /chat/8/deleted', {
    status: 400,
    body: { message: 'not a deleted message' },
  });
  assert.equal(await api.getDeletedChat(8), null);

  route('GET /reactions/5', {
    body: { payload: { reactions: [{ type: 1, count: 2 }] } },
  });
  assert.deepEqual(await api.getReactions(5), [{ type: 1, count: 2 }]);
  route('GET /reactions/6', { body: { payload: {} } });
  assert.deepEqual(await api.getReactions(6), []);
});

test('search: room·user_id 는 큰 정수 숫자 그대로 본문에 붙인다', async () => {
  const { api, logs } = createApi();
  route('POST /search', {
    body: '{"hits":[{"id":9007199254740993,"msg":"찾음"}],"error":"slow"}',
  });
  const hits = await api.search('찾', {
    limit: 5,
    types: ['text'],
    fromCreatedAt: 1,
    toCreatedAt: 2,
    room: 18000000000000001n,
    userId: '9007199254740993',
  });
  assert.equal(
    last().body,
    '{"query":"찾","limit":5,"types":["text"],"from_created_at":1,"to_created_at":2,' +
      '"room":18000000000000001,"user_id":9007199254740993}'
  );
  assert.deepEqual(hits, [{ id: '9007199254740993', msg: '찾음' }]);
  assert.match(String(logs.warn[0][0]), /slow/);

  route('POST /search', { body: {} });
  assert.deepEqual(await api.search('x'), []);
  assert.equal(last().body, '{"query":"x"}');

  // 숫자가 아닌 ID 는 본문을 깨뜨리지 않도록 거부
  await assert.rejects(api.search('x', { room: '1,"a":2' }), /Invalid room/);
});

test('deleteChatLogs: days 검사, DELETE 요청, 결과 해석', async () => {
  const { api } = createApi();
  for (const bad of [0, -1, NaN, Infinity, '3' as any]) {
    await assert.rejects(api.deleteChatLogs(bad), /days must be a number/);
  }
  assert.equal(received.length, 0);

  route('DELETE /chat/logs', {
    body: { payload: { deleted: '12', cutoff_days: 0.5 } },
  });
  const r = await api.deleteChatLogs(0.5);
  assert.equal(received[0].method, 'DELETE');
  assert.deepEqual(received[0].query, { days: '0.5' });
  assert.deepEqual(r, {
    deleted: 12,
    cutoffDays: 0.5,
    raw: { deleted: '12', cutoff_days: 0.5 },
  });

  route('DELETE /chat/logs', { body: {} });
  assert.deepEqual(await api.deleteChatLogs(3), {
    deleted: 0,
    cutoffDays: 3,
    raw: {},
  });

  route('DELETE /chat/logs', { body: { payload: null, error: 'locked' } });
  await assert.rejects(api.deleteChatLogs(3), (e: any) => {
    assert.ok(e instanceof IrisApiError);
    assert.equal(e.endpoint, '/chat/logs');
    return true;
  });
});

test('IrisApiError 는 Error 이고 이름·상태·엔드포인트를 담는다', () => {
  const e = new IrisApiError('m', 418, '/x', { a: 1 });
  assert.ok(e instanceof Error);
  assert.equal(e.name, 'IrisApiError');
  assert.equal(e.status, 418);
  assert.equal(e.endpoint, '/x');
  assert.deepEqual(e.body, { a: 1 });
});
