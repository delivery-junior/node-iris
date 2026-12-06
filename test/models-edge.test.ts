/**
 * 모델의 드문 경로: 잘못된 긴 메시지 path, 이상한 ID 값, 읽다 예외가 나는 첨부,
 * 피드가 아닌 객체 메시지, 검증에 실패해 문자열로 남은 답장 첨부, 이전 메시지가 없는 경우 등.
 * 네트워크 요청은 하지 않습니다 (axios.get 은 바꿔 끼움). (모든 ID·이름·URL 은 임의의 예시 값입니다.)
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import axios from 'axios';
import { ChatContext, Message, User } from '../dist';
import { longMessageUrl, safeParseMessage } from '../dist/types/models';

const originalGet = axios.get;
afterEach(() => {
  (axios as any).get = originalGet;
});

/** 호출을 기록하는 가짜 Iris API */
function fakeApi(overrides: Record<string, any> = {}) {
  const calls: Array<[string, any[]]> = [];
  const record =
    (name: string, value: any = undefined) =>
    async (...args: any[]) => {
      calls.push([name, args]);
      return typeof value === 'function' ? value(...args) : value;
    };
  const api: any = {
    query: record('query', []),
    getChat: record('getChat', null),
    getAdjacentChat: record('getAdjacentChat', null),
  };
  for (const [k, v] of Object.entries(overrides)) api[k] = record(k, v);
  return { api, calls };
}

function frame(json: Record<string, any>) {
  return {
    room: '방',
    sender: '보낸이',
    json: {
      id: '100',
      chat_id: '200',
      user_id: '300',
      type: 1,
      message: '안녕',
      attachment: '',
      ...json,
    },
  } as any;
}

test('longMessageUrl: URL 로 만들 수 없는 path 는 null', () => {
  assert.equal(longMessageUrl('http://['), null);
});

test('긴 메시지: 본문은 JSON 처럼 생겨도 변환하지 않은 문자열로 받는다', async () => {
  const body = '{"feedType":1}' + 'x'.repeat(4000);
  let config: any;
  (axios as any).get = async (_url: string, options: any) => {
    config = options;
    // axios 가 하듯 transformResponse 를 거쳐 돌려줌
    return { data: options.transformResponse[0](body) };
  };
  const m = new Message(1, 1, 'a'.repeat(3900), { path: 'p/q.txt' }, {});
  await m.ready;
  assert.equal(m.msg, body);
  assert.equal(config.responseType, 'text');
});

test('긴 메시지: 첨부에 path 가 없어졌으면 다시 내려받지 않는다', async () => {
  let requests = 0;
  (axios as any).get = async () => {
    requests++;
    return { data: 'x' };
  };
  const m = new Message(1, 1, '짧음', null, {});
  await (m as any).loadLongMessage();
  m.attachment = { s: 1 } as any;
  await (m as any).loadLongMessage();
  assert.equal(requests, 0);
});

test('첨부: 문자열 "null" 은 null, 이상한 mention ID 값도 값이 있으면 유효로 본다', () => {
  assert.equal(new Message(1, 1, 'a', 'null', {}).attachment, null);
  const mentions = { mentions: [{ user_id: true }, { user_id: { id: 1 } }] };
  assert.deepEqual(new Message(1, 1, 'a', mentions, {}).attachment, mentions);
  const empty = { mentions: [{ user_id: false }] };
  // 멘션 검증에 실패한 일반 대화 첨부는 null
  assert.equal(new Message(1, 1, 'a', empty, {}).attachment, null);
});

test('첨부: 속성을 읽을 때 예외가 나도 메시지를 만들고, 사진 주소는 빈 목록', () => {
  // 속성 접근이 실패하는 첨부 (Proxy 등으로 감싼 값)
  const hostile = new Proxy(
    {},
    {
      get() {
        throw new Error('읽을 수 없음');
      },
      has() {
        throw new Error('읽을 수 없음');
      },
    }
  );
  const m = new Message(1, 2, '', hostile, {});
  assert.equal(m.attachment, hostile);
  assert.deepEqual(m.image!.url, []);
});

test('Message.toString: 문자열도 피드도 아닌 본문은 unknown', () => {
  const m = new Message(1, 1, 'a', null, {});
  (m as any).msg = 42;
  assert.equal(m.toString(), 'Message(id=1, type=1, msg=unknown)');
});

test('safeParseMessage: { 로 시작하지 않는 글은 그대로, 정수가 아닌 feedType 도 일반 피드로 전달', () => {
  assert.equal(safeParseMessage('그냥 글'), '그냥 글');
  assert.deepEqual(safeParseMessage('{"feedType":1.5,"x":"y"}'), {
    feedType: 1.5,
    x: 'y',
  });
});

test('User.getIdAsBigInt: 사용자 ID', () => {
  const u = new User('12345678901234567890', 2, fakeApi().api);
  assert.equal(u.getIdAsBigInt(), 12345678901234567890n);
});

test('ChatContext.fromFrame: v 가 "null" 이면 빈 객체로 본다', () => {
  const chat = ChatContext.fromFrame(frame({ v: 'null' }), fakeApi().api);
  assert.deepEqual(chat.message.v, {});
});

test('getSource: 검증에 실패해 문자열로 남은 답장 첨부에서도 원본 ID 를 읽고, 깨진 첨부는 null', async () => {
  const { api, calls } = fakeApi({ query: [] });
  // src_linkId 가 없어 답장 첨부 검증은 실패 → 원본 문자열 유지
  const reply = ChatContext.fromFrame(
    frame({ type: 26, attachment: '{"src_logId":"555"}' }),
    api
  );
  assert.equal(typeof reply.message.attachment, 'string');
  assert.equal(await reply.getSource(), null);
  assert.deepEqual(calls[0], ['getChat', ['555']]);

  // 원본 ID 가 없는 첨부
  const noSource = ChatContext.fromFrame(
    frame({ type: 26, attachment: '{"src_type":1}' }),
    api
  );
  assert.equal(await noSource.getSource(), null);

  // JSON 이 아닌 문자열 첨부
  const plain = ChatContext.fromFrame(
    frame({ type: 26, attachment: '그냥 문자열' }),
    api
  );
  assert.equal(await plain.getSource(), null);

  // { 로 시작하지만 깨진 JSON
  const broken = ChatContext.fromFrame(frame({ type: 26 }), api);
  (broken.message as any).attachment = '{깨짐';
  assert.equal(await broken.getSource(), null);
  assert.equal(
    calls.length,
    2,
    '원본 ID 가 없으면 조회하지 않음 (getChat·DB 한 번씩만)'
  );
});

test('getPreviousChat: 새 API 도 DB 도 결과가 없으면 null', async () => {
  const { api, calls } = fakeApi({ getAdjacentChat: null, query: [] });
  const chat = ChatContext.fromFrame(frame({}), api);
  assert.equal(await chat.getPreviousChat(), null);
  assert.deepEqual(
    calls.map(([name]) => name),
    ['getAdjacentChat', 'query']
  );
});
