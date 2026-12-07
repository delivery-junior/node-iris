/**
 * 모델(Message, ChatImage, Room, User, Avatar, ChatContext)과 피드·첨부 판별 함수.
 * 네트워크 요청은 하지 않습니다: Iris API 는 가짜 객체, 이미지·긴 메시지 내려받기는 axios.get 을 바꿔 끼웁니다.
 * (모든 ID·이름·URL 은 임의의 예시 값입니다.)
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import axios from 'axios';
import {
  Avatar,
  ChatContext,
  ErrorContext,
  getFeedLogMessage,
  isFeedMessage,
  isStringMessage,
  Message,
  Room,
  User,
} from '../dist';
import {
  hasPathProperty,
  isAudioAttachment,
  isFileAttachment,
  isMentionListAttachment,
  isMultiPhotoAttachment,
  isNewMultiPhotoAttachment,
  isPhotoAttachment,
  isReplyAttachment,
  isVideoAttachment,
  safeParseMessage,
} from '../dist/types/models';

const originalGet = axios.get;
afterEach(() => {
  (axios as any).get = originalGet;
});

/** axios.get 을 가짜로 바꾸고, 요청한 URL 을 모읍니다 */
function stubAxiosGet(
  respond: (url: string) => unknown | Promise<unknown>
): string[] {
  const urls: string[] = [];
  (axios as any).get = async (url: string) => {
    urls.push(url);
    return { data: await respond(url) };
  };
  return urls;
}

const user = (id: string, nickName: string) => ({ userId: id, nickName });
const feed = (obj: object) => new Message(1, 0, JSON.stringify(obj), '', {});

test('피드: feedType 별로 판별 함수와 로그 문구가 맞는다', () => {
  const cases: Array<[object, string, string]> = [
    [
      {
        feedType: 1,
        inviter: user('1', '가'),
        members: [user('2', '나'), user('3', '다')],
      },
      'isInviteUserFeed',
      '가님이 나, 다님을 초대했습니다. ()',
    ],
    [
      { feedType: 2, member: user('2', '나') },
      'isLeaveUserFeed',
      '나님이 나가셨습니다. ()',
    ],
    [
      { feedType: 2, member: user('2', '나'), kicked: true },
      'isLeaveUserFeed',
      '나님이 내보내기되었습니다. (KICKED)',
    ],
    [
      { feedType: 4, members: [user('2', '나')] },
      'isOpenChatJoinUserFeed',
      '나님이 입장하셨습니다.',
    ],
    [
      { feedType: 6, member: user('2', '나') },
      'isOpenChatKickedUserFeed',
      '나님이 내보내기되었습니다. (KICKED)',
    ],
    [
      { feedType: 11, member: user('2', '나') },
      'isOpenChatPromoteManagerFeed',
      '나님이 부방장(MANAGER)으로 임명되었습니다. (SYNCMEMT)',
    ],
    [
      { feedType: 12, member: user('2', '나') },
      'isOpenChatDemoteManagerFeed',
      '나님의 부방장(MANAGER) 권한이 해제되었습니다. (SYNCMEMT)',
    ],
    [
      { feedType: 14, logId: '123', hidden: false },
      'isDeleteMessageFeed',
      '메시지를 삭제되었습니다. (SYNCDLMSG)',
    ],
    [
      { feedType: 15, prevHost: user('1', '가'), newHost: user('2', '나') },
      'isOpenChatHandOverHostFeed',
      '방장(HOST)이/가 가님에서 나님으로 변경되었습니다. ()',
    ],
    [
      { feedType: 25, logId: 123 },
      'isOpenChatAdminDeleteMessageFeed',
      '관리자가 메시지를 가렸습니다. (SYNCMODMSG)',
    ],
    [
      { feedType: 26, logId: '9', hidden: true, chatLogInfos: [] },
      'isOpenChatHideMessageFeed',
      '관리자가 메시지를 숨겨졌습니다. (SYNCREWR)',
    ],
    [
      { feedType: 29, link: { id: 1 } },
      'isTalkBoardFeed',
      '게시판 알림이 등록되었습니다. (FEED)',
    ],
  ];

  const checks = cases.map(([, name]) => name);
  for (const [obj, name, log] of cases) {
    const m = feed(obj);
    assert.ok(m.isFeedMessage(), name);
    assert.ok(!m.isStringMessage());
    assert.equal(m.command, '');
    assert.equal(m.hasParam, false);
    assert.equal(m.getFeedLogMessage(), log);
    assert.equal(getFeedLogMessage(m.msg), log);
    assert.match(m.toString(), /feedType=\d+/);
    // 자기 판별 함수만 true
    for (const other of checks) {
      assert.equal((m as any)[other](), other === name, `${name} vs ${other}`);
    }
  }
});

test('피드: 아는 feedType 인데 구조가 다르면 원래 문자열 그대로, 모르는 feedType 은 일반 피드', () => {
  const broken = JSON.stringify({
    feedType: 2,
    member: { nickName: '이름만' },
  });
  assert.equal(safeParseMessage(broken), broken);
  for (const bad of [
    { feedType: 1, inviter: user('1', '가'), members: 'x' },
    { feedType: 4, members: [{ userId: {}, nickName: 'x' }] },
    { feedType: 14, logId: '1' },
    { feedType: 15, newHost: user('1', '가') },
    { feedType: 25, logId: true },
    { feedType: 26, logId: '1', hidden: true },
    { feedType: 29, link: 'x' },
  ]) {
    const text = JSON.stringify(bad);
    assert.equal(safeParseMessage(text), text, text);
  }

  const unknown = feed({ feedType: 99, extra: 'x' });
  assert.ok(unknown.isFeedMessage());
  assert.equal((unknown.msg as any).extra, 'x');
  assert.equal(unknown.getFeedLogMessage(), '[Unknown FeedType: 99]');

  // feedType 이 없는 JSON, 깨진 JSON, 빈 값은 문자열
  assert.equal(safeParseMessage('{"a":1}'), '{"a":1}');
  assert.equal(safeParseMessage('{깨짐'), '{깨짐');
  assert.equal(safeParseMessage(''), '');
  assert.equal(safeParseMessage('  {"feedType":"1"}'), '  {"feedType":"1"}');

  // 큰 feedType 숫자(BigInt 로 파싱)도 number 로 정규화
  const big = safeParseMessage(
    '{"feedType":14,"logId":12345678901234567890,"hidden":true}'
  );
  assert.ok(isFeedMessage(big));
  assert.equal((big as any).feedType, 14);
});

test('getFeedLogMessage: 문자열은 그대로, 피드가 아니면 Unknown, 판별이 어긋나면 처리 오류', () => {
  assert.equal(getFeedLogMessage('안녕'), '안녕');
  assert.equal(getFeedLogMessage({} as any), '[Unknown FeedType]');
  // feedType 이 문자열 '1' 이면 switch 에 걸리지 않음
  assert.equal(
    getFeedLogMessage({ feedType: '7' } as any),
    '[Unknown FeedType: 7]'
  );
  // members 가 없어 map 에서 예외 → 파싱 오류 문구
  assert.match(
    getFeedLogMessage({ feedType: 1 } as any),
    /^\[Feed Message Parsing Error:/
  );
  assert.ok(isStringMessage('x'));
});

test('Message: 일반 텍스트의 타입 판별과 toString', () => {
  const m = new Message(10n, 16385, '!안녕 하세요', '', { origin: 'MSG' });
  assert.equal(m.baseType, 1);
  assert.ok(m.isNormalMessage());
  assert.ok(!m.isImageMessage());
  assert.ok(!m.isEmoticonMessage());
  assert.equal(m.getIdAsString(), '10');
  assert.equal(m.getIdAsBigInt(), 10n);
  assert.equal(m.toString(), 'Message(id=10, type=16385, msg="!안녕 하세요")');
  assert.equal(m.image, undefined);
  assert.equal(m.attachment, null);

  const typeChecks: Array<[number, string]> = [
    [2, 'isPhotoMessage'],
    [3, 'isVideoMessage'],
    [5, 'isAudioMessage'],
    [6, 'isOldEmoticonMessage'],
    [12, 'isBigEmoticonMessage'],
    [16, 'isMapMessage'],
    [17, 'isProfileMessage'],
    [18, 'isFileMessage'],
    [20, 'isMobileEmoticonMessage'],
    [25, 'isPCEmoticonMessage'],
    [26, 'isReplyMessage'],
    [27, 'isMultiPhotoMessage'],
    [71, 'isNewMultiPhotoMessage'],
  ];
  for (const [type, method] of typeChecks) {
    const msg = new Message(1, type, 'x', '', {});
    assert.ok((msg as any)[method](), method);
    for (const [, other] of typeChecks) {
      if (other !== method)
        assert.ok(!(msg as any)[other](), `${method} vs ${other}`);
    }
  }
  assert.ok(new Message(1, 6, 'x', '', {}).isEmoticonMessage());
  assert.ok(new Message(1, 25, 'x', '', {}).isEmoticonMessage());
  assert.ok(new Message(1, 71, 'x', '', {}).isImageMessage());
  // 피드 판별 메서드는 문자열 메시지에서 모두 false
  assert.ok(!m.isInviteUserFeed());
  assert.ok(!m.isTalkBoardFeed());
});

test('Message: getParameterForCommand / hasParameterForCommand', () => {
  const m = new Message(1, 1, '>>echo  안녕  ', '', {});
  assert.equal(m.getParameterForCommand('>>echo'), '안녕');
  assert.equal(m.hasParameterForCommand('>>echo'), true);
  assert.equal(m.getParameterForCommand('>>ech'), undefined);
  assert.equal(
    new Message(1, 1, '>>echo', '', {}).getParameterForCommand('>>echo'),
    undefined
  );
  assert.equal(
    new Message(1, 1, '>>echo   ', '', {}).hasParameterForCommand('>>echo'),
    false
  );
  assert.equal(feed({ feedType: 99 }).getParameterForCommand('x'), undefined);
});

test('첨부: 메시지 타입별 검증 — 맞으면 객체, 틀리면 원래 값', () => {
  const photo = { url: 'https://example.com/a.jpg', w: 10, h: 20 };
  const m2 = new Message(1, 2, '사진', JSON.stringify(photo), {});
  assert.ok(m2.hasPhotoAttachment());
  assert.deepEqual(m2.image?.url, ['https://example.com/a.jpg']);

  const legacy = new Message(
    1,
    2,
    '사진',
    { imageUrl: 'https://example.com/b.jpg' },
    {}
  );
  assert.deepEqual(legacy.image?.url, ['https://example.com/b.jpg']);

  // 검증 실패 → 원래 문자열을 그대로 보관, 이미지 URL 없음
  const badPhoto = new Message(1, 2, '사진', '{"w":1}', {});
  assert.equal(badPhoto.attachment, '{"w":1}');
  assert.deepEqual(badPhoto.image?.url, []);

  const multi = new Message(1, 27, '', { imageUrls: ['u1', 'u2'] }, {});
  assert.ok(multi.hasMultiPhotoAttachment());
  assert.deepEqual(multi.image?.url, ['u1', 'u2']);

  const newMulti = new Message(
    1,
    71,
    '',
    { C: { THL: [{ TH: { THU: 'n1' } }, { TH: {} }, { TH: { THU: 'n2' } }] } },
    {}
  );
  assert.ok(newMulti.hasNewMultiPhotoAttachment());
  assert.deepEqual(newMulti.image?.url, ['n1', 'n2']);

  const video = new Message(1, 3, '', '{"url":"v","d":3}', {});
  assert.ok(video.hasVideoAttachment());
  assert.ok(!video.hasAudioAttachment());
  const audio = new Message(1, 5, '', { url: 'a', d: 3, s: 100 }, {});
  assert.ok(audio.hasAudioAttachment());
  const file = new Message(1, 18, '', { name: 'f.txt', url: 'u', size: 3 }, {});
  assert.ok(file.hasFileAttachment());
  const profile = { accountId: 1, userid: '2', nickName: 'n', userType: 0 };
  assert.deepEqual(new Message(1, 17, '', profile, {}).attachment, profile);
  assert.deepEqual(new Message(1, 17, '', { nickName: 'n' }, {}).attachment, {
    nickName: 'n',
  });

  const reply = new Message(
    1,
    26,
    '답장',
    '{"src_logId":12345678901234567890,"src_linkId":0,"src_userId":"7","src_type":1}',
    {}
  );
  assert.ok(reply.hasReplyAttachment());
  assert.equal((reply.attachment as any).src_logId, 12345678901234567890n);
  const badReply = new Message(1, 26, '답장', { src_logId: '' }, {});
  assert.deepEqual(badReply.attachment, { src_logId: '' });

  // 텍스트: 멘션 목록만 첨부로 인정
  const mention = new Message(1, 1, '@가', { mentions: [{ user_id: 5n }] }, {});
  assert.ok(mention.hasMentionAttachment());
  assert.equal(new Message(1, 1, 'x', { mentions: [{}] }, {}).attachment, null);

  // 알 수 없는 타입은 파싱한 값 그대로, 깨진 JSON 은 원래 문자열
  assert.deepEqual(new Message(1, 16, '', '{"lat":1.5}', {}).attachment, {
    lat: 1.5,
  });
  assert.equal(new Message(1, 3, '', '{깨짐', {}).attachment, '{깨짐');
});

test('첨부 판별 함수: null 과 다른 모양을 구분한다', () => {
  for (const fn of [
    isMentionListAttachment,
    isPhotoAttachment,
    isMultiPhotoAttachment,
    isVideoAttachment,
    isAudioAttachment,
    isReplyAttachment,
    isFileAttachment,
    isNewMultiPhotoAttachment,
    hasPathProperty,
  ]) {
    assert.equal(fn(null), false, fn.name);
  }
  assert.ok(hasPathProperty({ path: 'p' } as any));
  assert.ok(!isFileAttachment({ name: 'a', url: 'b' } as any));
});

test('ChatImage.getImg: 여러 장을 내려받고 결과를 기억한다, 실패하면 null', async () => {
  const urls = stubAxiosGet((url) => Buffer.from(url));
  const m = new Message(
    1,
    27,
    '',
    { imageUrls: ['https://example.com/1', 'https://example.com/2'] },
    {}
  );
  const imgs = await m.image!.getImg();
  assert.deepEqual(
    imgs?.map((b) => b.toString()),
    ['https://example.com/1', 'https://example.com/2']
  );
  await m.image!.getImg();
  assert.equal(urls.length, 2, '두 번째 호출은 캐시');

  const empty = new Message(1, 2, '', '{"w":1}', {});
  assert.equal(await empty.image!.getImg(), null);

  stubAxiosGet(() => {
    throw new Error('network');
  });
  const failing = new Message(
    1,
    2,
    '',
    { imageUrl: 'https://example.com/x' },
    {}
  );
  assert.equal(await failing.image!.getImg(), null);
});

test('긴 메시지: 3900자 이상이고 첨부에 path 가 있으면 dn-m.talk.kakao.com 에서 본문을 받는다', async () => {
  const short = 'a'.repeat(3900);
  const full = '!전체 ' + 'b'.repeat(5000);
  const urls = stubAxiosGet(() => full);

  const m = new Message(
    1,
    1,
    short,
    JSON.stringify({ path: 'abc/def.txt', s: 1 }),
    {}
  );
  await m.ready;
  assert.deepEqual(urls, ['https://dn-m.talk.kakao.com/abc/def.txt']);
  assert.equal(m.msg, full);
  assert.equal(m.command, '!전체');
  assert.equal(m.param, 'b'.repeat(5000));

  // 다른 호스트를 가리키는 path 는 요청하지 않음
  const evil = new Message(1, 1, short, { path: 'https://evil.example/x' }, {});
  await evil.ready;
  assert.equal(urls.length, 1);
  assert.equal(evil.msg, short);

  // 내려받기 실패 → 잘린 본문 유지
  stubAxiosGet(() => {
    throw new Error('timeout');
  });
  const failed = new Message(1, 16385, short, { path: 'x' }, {});
  await failed.ready;
  assert.equal(failed.msg, short);

  // 3900자 미만이면 요청하지 않음
  const calls = stubAxiosGet(() => full);
  await new Message(1, 1, 'short', { path: 'x' }, {}).ready;
  assert.equal(calls.length, 0);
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
    getRoomMember: record('getRoomMember', null),
    getUser: record('getUser', null),
    resolveUserName: record('resolveUserName', null),
    getChat: record('getChat', null),
    getAdjacentChat: record('getAdjacentChat', null),
    reply: record('reply'),
    replyMedia: record('replyMedia'),
    replyImageUrls: record('replyImageUrls'),
    replyImageUrl: record('replyImageUrl'),
    replyFile: record('replyFile'),
  };
  for (const [k, v] of Object.entries(overrides)) api[k] = record(k, v);
  return { api, calls };
}

test('Room: getType 은 한 번만 조회하고, 결과가 없거나 실패하면 null', async () => {
  const { api, calls } = fakeApi({ query: [{ type: 'OM' }] });
  const room = new Room('12345678901234567890', '방', api);
  assert.equal(room.getIdAsString(), '12345678901234567890');
  assert.equal(room.getIdAsBigInt(), 12345678901234567890n);
  assert.equal(await room.getType(), 'OM');
  assert.equal(await room.getType(), 'OM');
  assert.equal(calls.length, 1);
  assert.equal(room.toString(), 'Room(id=12345678901234567890, name=방)');

  assert.equal(await new Room(1, 'x', fakeApi().api).getType(), null);
  const failing = fakeApi({
    query: () => {
      throw new Error('db');
    },
  });
  assert.equal(await new Room(1, 'x', failing.api).getType(), null);
});

test('User.getType: link_member_type 을 권한 이름으로 바꾼다', async () => {
  const expected: Array<[unknown, string]> = [
    [1, 'HOST'],
    [2, 'NORMAL'],
    [4, 'MANAGER'],
    ['8', 'BOT'],
    [16, 'UNKNOWN'],
    [null, 'REAL_PROFILE'],
  ];
  for (const [raw, name] of expected) {
    const { api } = fakeApi({ query: [{ link_member_type: raw }] });
    const u = new User(1, 2, api);
    assert.equal(await u.getType(), name);
  }
  const failing = fakeApi({
    query: () => {
      throw new Error('db');
    },
  });
  assert.equal(await new User(1, 2, failing.api).getType(), 'REAL_PROFILE');

  // 봇 자신은 open_profile 을 조회
  const { api, calls } = fakeApi({ query: [{ link_member_type: 8 }] });
  const bot = new User(7, 2, api, '봇', 7);
  assert.ok(bot.isBot());
  assert.equal(await bot.getType(), 'BOT');
  assert.equal(await bot.getType(), 'BOT');
  assert.equal(calls.length, 1);
  assert.match(calls[0][1][0], /open_profile/);
});

test('User.getName: 실려 온 이름 → 조회, 동시 호출은 한 번만, refresh 는 다시 조회', async () => {
  assert.equal(await new User(1, 2, fakeApi().api, '이름').getName(), '이름');

  let n = 0;
  const { api, calls } = fakeApi({ resolveUserName: () => `이름${++n}` });
  const u = new User(1, 2, api, '   ');
  const [a, b] = await Promise.all([u.getName(), u.getName()]);
  assert.equal(a, '이름1');
  assert.equal(b, '이름1');
  assert.equal(calls.length, 1);
  assert.equal(await u.getName({ refresh: true }), '이름2');
  assert.deepEqual(calls[1][1], ['1', '2', { refresh: true }]);
  assert.equal(u.toString(), 'User(name=이름2)');

  // 조회 실패는 null
  const failing = fakeApi({
    resolveUserName: () => {
      throw new Error('x');
    },
  });
  assert.equal(await new User(1, 2, failing.api).getName(), null);

  // 봇 자신: open_profile 의 nickname, 없으면 공통 조회
  const botApi = fakeApi({ query: [{ nickname: '봇프로필' }] });
  assert.equal(
    await new User(9, 2, botApi.api, null, 9n).getName(),
    '봇프로필'
  );
  const botApi2 = fakeApi({
    query: [{ nickname: ' ' }],
    resolveUserName: '공통',
  });
  assert.equal(await new User(9, 2, botApi2.api, null, '9').getName(), '공통');
  const botApi3 = fakeApi({
    query: () => {
      throw new Error('db');
    },
    resolveUserName: '공통',
  });
  assert.equal(await new User(9, 2, botApi3.api, null, 9).getName(), '공통');
});

test('Avatar.getUrl: DB → 방 멤버 → 사용자 순으로 찾고 결과를 기억한다', async () => {
  const db = fakeApi({
    query: [{ original_profile_image_url: ' https://img/1 ' }],
  });
  const a = new Avatar(1, 2, db.api);
  assert.equal(a.getIdAsString(), '1');
  assert.equal(a.getChatIdAsString(), '2');
  assert.equal(a.getIdAsBigInt(), 1n);
  assert.equal(await a.getUrl(), 'https://img/1');
  await a.getUrl();
  assert.equal(db.calls.length, 1);
  assert.equal(a.toString(), 'Avatar(url=https://img/1)');

  const member = fakeApi({
    getRoomMember: { profileImageUrl: 'https://img/m' },
  });
  assert.equal(await new Avatar(1, 2, member.api).getUrl(), 'https://img/m');

  const userOnly = fakeApi({
    query: () => {
      throw new Error('db');
    },
    getUser: { profileImageUrl: 'https://img/u' },
  });
  assert.equal(await new Avatar(1, 2, userOnly.api).getUrl(), 'https://img/u');

  const none = fakeApi({
    getRoomMember: () => {
      throw new Error('x');
    },
  });
  assert.equal(await new Avatar(1, 2, none.api).getUrl(), null);

  const bot = fakeApi({ query: [{ o_profile_image_url: 'https://img/bot' }] });
  assert.equal(await new Avatar(5, 2, bot.api, 5).getUrl(), 'https://img/bot');
  assert.match(bot.calls[0][1][0], /open_profile/);
});

test('Avatar.getImg: http(s) 만 내려받고, 실패·URL 없음은 null', async () => {
  const urls = stubAxiosGet(() => Buffer.from('png'));
  const ok = new Avatar(
    1,
    2,
    fakeApi({ query: [{ original_profile_image_url: 'https://img/1' }] }).api
  );
  assert.equal((await ok.getImg())?.toString(), 'png');
  await ok.getImg();
  assert.equal(urls.length, 1);

  const file = new Avatar(
    1,
    2,
    fakeApi({ query: [{ original_profile_image_url: 'file:///etc/passwd' }] })
      .api
  );
  assert.equal(await file.getImg(), null);
  assert.equal(urls.length, 1);

  assert.equal(await new Avatar(1, 2, fakeApi().api).getImg(), null);

  stubAxiosGet(() => {
    throw new Error('404');
  });
  const broken = new Avatar(
    1,
    2,
    fakeApi({ query: [{ original_profile_image_url: 'http://img/2' }] }).api
  );
  assert.equal(await broken.getImg(), null);
});

function frame(json: Record<string, any>, extra: Record<string, any> = {}) {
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
    ...extra,
  } as any;
}

test('ChatContext: 답장 대상 방·스레드를 정하고 API 로 전달한다', async () => {
  const { api, calls } = fakeApi();
  const chat = ChatContext.fromFrame(frame({ thread_id: 55 }), api, {
    connectionId: 'c1',
  });
  assert.equal(chat.connectionId, 'c1');
  assert.equal(chat.getThreadId(), '55');
  assert.equal(ChatContext.fromFrame(frame({}), api).getThreadId(), null);

  await chat.reply('a');
  await chat.reply('b', 999n, 7);
  await chat.replyMedia({ base64: 'x' } as any);
  await chat.replyImageUrls(['u']);
  await chat.replyImageUrl('u', '');
  await chat.replyFile({ base64: 'x' } as any);
  await chat.replyFile({ base64: 'x' } as any, 'file', 5);
  assert.deepEqual(
    calls.map(([name, args]) => [name, args[0]]),
    [
      ['reply', '200'],
      ['reply', '999'],
      ['replyMedia', '200'],
      ['replyImageUrls', '200'],
      ['replyImageUrl', '200'],
      ['replyFile', '200'],
      ['replyFile', '5'],
    ]
  );
  assert.equal(calls[1][1][2], 7);
  assert.equal(calls[5][1][2], 'media');
});

test('ChatContext: 답장 옵션(confirm)을 API 로 넘기고 API 의 결과를 돌려준다', async () => {
  const result = { success: true, confirmed: 'delivered', logId: '1' };
  const { api, calls } = fakeApi({
    reply: result,
    replyMedia: result,
    replyImageUrls: result,
    replyImageUrl: result,
    replyFile: result,
  });
  const chat = ChatContext.fromFrame(frame({}), api);
  const options = { confirm: true, timeoutMs: 1000 };
  assert.equal(await chat.reply('a', undefined, null, options), result);
  assert.equal(
    await chat.replyMedia({ base64: 'x' } as any, undefined, null, options),
    result
  );
  assert.equal(
    await chat.replyImageUrls(['u'], undefined, null, options),
    result
  );
  assert.equal(await chat.replyImageUrl('u', undefined, null, options), result);
  assert.equal(
    await chat.replyFile(
      { base64: 'x' } as any,
      'file',
      undefined,
      null,
      options
    ),
    result
  );
  for (const [, args] of calls) assert.equal(args[args.length - 1], options);
});

test('ChatContext.fromFrame: v 는 문자열·객체 모두, 깨져 있어도 메시지는 만든다', () => {
  const { api } = fakeApi();
  const s = ChatContext.fromFrame(frame({ v: '{"isMine":true}' }), api);
  assert.ok(s.isMine());
  const o = ChatContext.fromFrame(frame({ v: { isMine: false } }), api);
  assert.ok(!o.isMine());
  const broken = ChatContext.fromFrame(frame({ v: '{깨짐' }), api);
  assert.deepEqual(broken.message.v, {});
  const ext = ChatContext.fromFrame(
    frame({}, { extension: { is_mine: true } }),
    api
  );
  assert.ok(ext.isMine());
  const bot = ChatContext.fromFrame(frame({}), api, { botId: '300' });
  assert.ok(bot.isMine());
  const noRoom = ChatContext.fromFrame(
    { json: frame({ message: undefined }).json } as any,
    api
  );
  assert.equal(noRoom.room.name, '');
  assert.equal(noRoom.message.msg, '');
});

test('ChatContext.getSource: 답장 원본을 /chat 또는 DB 에서 찾는다', async () => {
  const replyAttachment = JSON.stringify({
    src_logId: '77',
    src_linkId: 0,
    src_userId: 1,
    src_type: 1,
  });

  // 1) Iris 가 프레임을 돌려줌
  const viaFrame = fakeApi({
    getChat: {
      json: {
        id: '77',
        chat_id: '200',
        user_id: '1',
        type: 1,
        message: '원본',
      },
    },
  });
  const chat = ChatContext.fromFrame(
    frame({ type: 26, attachment: replyAttachment }),
    viaFrame.api,
    {
      connectionId: 'c',
    }
  );
  const src = await chat.getSource();
  assert.equal(src?.message.msg, '원본');
  assert.equal(src?.room.name, '방');
  assert.equal(src?.connectionId, 'c');

  // 2) 구버전: DB 에서 읽고 이름은 resolveUserName
  const viaDb = fakeApi({
    query: [
      { id: '77', chat_id: '200', user_id: '1', type: 1, message: 'DB원본' },
    ],
    resolveUserName: '원작자',
  });
  const src2 = await ChatContext.fromFrame(
    frame({ type: 26, attachment: replyAttachment }),
    viaDb.api
  ).getSource();
  assert.equal(src2?.message.msg, 'DB원본');
  assert.equal(await src2?.sender.getName(), '원작자');

  // 이름 조회 실패도 메시지는 돌려줌
  const nameFails = fakeApi({
    query: [{ id: '77', chat_id: '200', user_id: '1', type: 1, message: 'x' }],
    resolveUserName: () => {
      throw new Error('x');
    },
  });
  assert.ok(
    await ChatContext.fromFrame(
      frame({ type: 26, attachment: replyAttachment }),
      nameFails.api
    ).getSource()
  );

  // 원본 없음 / 답장 아님 / 잘못된 ID / 예외
  assert.equal(
    await ChatContext.fromFrame(
      frame({ type: 26, attachment: replyAttachment }),
      fakeApi().api
    ).getSource(),
    null
  );
  assert.equal(
    await ChatContext.fromFrame(frame({}), fakeApi().api).getSource(),
    null
  );
  const zero = JSON.stringify({
    src_logId: 0,
    src_linkId: 0,
    src_userId: 1,
    src_type: 1,
  });
  assert.equal(
    await ChatContext.fromFrame(
      frame({ type: 26, attachment: zero }),
      fakeApi().api
    ).getSource(),
    null
  );
  const throws = fakeApi({
    getChat: () => {
      throw new Error('net');
    },
  });
  assert.equal(
    await ChatContext.fromFrame(
      frame({ type: 26, attachment: replyAttachment }),
      throws.api
    ).getSource(),
    null
  );
});

test('ChatContext.getNextChat / getPreviousChat: n 검증, /chat 우선, 없으면 DB', async () => {
  const viaFrame = fakeApi({
    getAdjacentChat: (_id: string, dir: string, n: number) => ({
      json: {
        id: '1',
        chat_id: '200',
        user_id: '1',
        type: 1,
        message: `${dir}${n}`,
      },
    }),
  });
  const chat = ChatContext.fromFrame(frame({}), viaFrame.api);
  assert.equal((await chat.getNextChat())?.message.msg, 'next1');
  assert.equal((await chat.getPreviousChat(2.7))?.message.msg, 'prev2');
  assert.equal(await chat.getNextChat(0), null);
  assert.equal(await chat.getPreviousChat(Number.NaN), null);

  const viaDb = fakeApi({
    query: (sql: string) => [
      {
        id: '1',
        chat_id: '200',
        user_id: '1',
        type: 1,
        message: sql.includes('depth') ? 'db-next' : 'db-prev',
      },
    ],
  });
  const chat2 = ChatContext.fromFrame(frame({}), viaDb.api);
  assert.equal((await chat2.getNextChat())?.message.msg, 'db-next');
  assert.equal((await chat2.getPreviousChat())?.message.msg, 'db-prev');

  assert.equal(
    await ChatContext.fromFrame(frame({}), fakeApi().api).getNextChat(),
    null
  );
  const throws = fakeApi({
    getAdjacentChat: () => {
      throw new Error('net');
    },
  });
  assert.equal(
    await ChatContext.fromFrame(frame({}), throws.api).getPreviousChat(),
    null
  );
});

test('ErrorContext.toString', () => {
  const e = new ErrorContext('chat', () => {}, new Error('터짐'), []);
  assert.equal(e.toString(), 'ErrorContext(event=chat, error=터짐)');
});
