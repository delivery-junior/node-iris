/**
 * 빌드 결과물(dist)의 공개 API 기본 동작 확인. 네트워크 요청은 하지 않습니다.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import NodeIris, {
  Bot,
  ChatContext,
  IrisAPI,
  IrisLink,
  KakaoLink,
  Message,
  parseIrisJson,
  version,
} from '../dist';

test('기본 내보내기는 Bot 이다', () => {
  assert.equal(NodeIris, Bot);
  assert.equal(IrisLink, KakaoLink);
  assert.equal(typeof version, 'string');
});

test('Bot 은 IP:PORT / HOST:PORT 형식의 주소만 받는다', () => {
  const opts = { logLevel: 'error' as const, autoRegisterControllers: false };
  const a = new Bot('A', 'http://127.0.0.1:3000/', opts);
  assert.ok(a.api instanceof IrisAPI);
  a.stop();
  const b = new Bot('B', 'iris.local:3000', opts);
  b.stop();
  assert.throws(() => new Bot('C', '127.0.0.1', opts), /IP:PORT/);
});

test('Message 는 첫 단어를 command, 나머지를 param 으로 나눈다', () => {
  const message = new Message('1', 1, '!날씨 서울 강남', '', {});
  assert.equal(message.command, '!날씨');
  assert.equal(message.param, '서울 강남');
  assert.equal(message.hasParam, true);
  assert.equal(message.isNormalMessage(), true);
  assert.equal(message.getIdAsString(), '1');
});

test('큰 정수 ID 는 정밀도를 잃지 않는다', () => {
  const parsed = parseIrisJson('{"id": 9007199254740993123}') as any;
  assert.equal(String(parsed.id), '9007199254740993123');
});

test('ChatContext.fromFrame 으로 이벤트를 ChatContext 로 바꾼다', () => {
  const api = new IrisAPI('http://127.0.0.1:3000');
  const chat = ChatContext.fromFrame(
    {
      room: '테스트 방',
      sender: '테스터',
      json: {
        id: '10',
        chat_id: '100',
        user_id: '200',
        type: 1,
        message: '안녕',
        attachment: '',
        v: '{"origin":"MSG"}',
      },
    },
    api
  );
  assert.equal(chat.room.name, '테스트 방');
  assert.equal(chat.room.getIdAsString(), '100');
  assert.equal(chat.sender.getIdAsString(), '200');
  assert.equal(chat.message.msg, '안녕');
  assert.equal(chat.message.v?.origin, 'MSG');
  assert.equal(chat.isMine(), false);
  assert.equal(chat.getThreadId(), null);
});
