/**
 * KakaoLink(IrisLink): 카카오 서버 대신 가짜 HTTP 클라이언트로 흐름을 확인합니다.
 * AOT 토큰은 로컬 HTTP 서버(Iris 흉내)에서 받습니다. 외부 네트워크에는 요청하지 않습니다.
 * (모든 키·토큰·이름은 임의의 예시 값입니다.)
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import {
  IrisLink,
  KakaoLink,
  KakaoLink2FAException,
  KakaoLinkException,
  KakaoLinkLoginException,
  KakaoLinkReceiverNotFoundException,
  KakaoLinkSendException,
} from '../dist';

// ---------------------------------------------------------------------------
// 로컬 Iris (AOT) 서버
// ---------------------------------------------------------------------------

let server: http.Server;
let irisAddr: string;
let aotRequests = 0;
const cookieRequests: Array<string | undefined> = [];

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/aot') {
      aotRequests++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          aot: { access_token: 'ACCESS', d_id: 'DEVICE' },
        })
      );
      return;
    }
    if (req.url === '/cookie') {
      cookieRequests.push(req.headers.cookie);
      res.writeHead(200, {
        'set-cookie': ['_kawlt=abc; Path=/; HttpOnly', 'empty=', 'x=y'],
      });
      res.end('ok');
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  irisAddr = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

// ---------------------------------------------------------------------------
// 가짜 got 클라이언트
// ---------------------------------------------------------------------------

interface Call {
  method: 'GET' | 'POST';
  url: string;
  options: any;
}

interface FakeRes {
  statusCode?: number;
  headers?: Record<string, string>;
  body?: string;
  url?: string;
}

type Handler = (call: Call) => FakeRes | Promise<FakeRes>;

function fakeClient(handler: Handler) {
  const calls: Call[] = [];
  const run = async (method: Call['method'], url: string, options: any) => {
    const call = { method, url, options: options ?? {} };
    calls.push(call);
    const r = await handler(call);
    return {
      statusCode: r.statusCode ?? 200,
      headers: r.headers ?? {},
      body: r.body ?? '',
      url: r.url ?? url,
    };
  };
  return {
    calls,
    client: {
      get: (url: string, options?: any) => run('GET', url, options),
      post: (url: string, options?: any) => run('POST', url, options),
    },
  };
}

function quietLink(appKey?: string, origin?: string): KakaoLink {
  const link = new KakaoLink(irisAddr, appKey, origin);
  (link as any).logger = {
    error: () => undefined,
    warn: () => undefined,
    info: () => undefined,
    debug: () => undefined,
  };
  return link;
}

function withClient(link: KakaoLink, handler: Handler) {
  const fake = fakeClient(handler);
  (link as any)._createHttpClient = () => fake.client;
  return fake.calls;
}

const serverData = (data: unknown) =>
  `<script>window.serverData = "${Buffer.from(JSON.stringify({ data })).toString('base64url')}";</script>`;

const PICKER = {
  checksum: 'CHK',
  csrfToken: 'CSRF',
  shortKey: 'SK',
  chats: [
    { title: '개발방', chat_room_type: 'MultiChat', id: 'c1' },
    { title: '오픈 개발방', chat_room_type: 'OpenMultiChat', id: 'c2' },
    { title: '', chat_room_type: 'DirectChat', id: 'c3' },
  ],
  friends: [{ profile_nickname: '개발방', id: 'f1' }],
};

const decodeReceiver = (call: Call) =>
  JSON.parse(Buffer.from(call.options.form.receiver, 'base64url').toString());

/** 로그인 흐름을 처리하는 기본 핸들러 (authorized 가 false 면 TGT 로 로그인) */
function kakaoHandler(opts: {
  picker?: Handler;
  authorized?: () => boolean;
  tgt?: object;
  submitStatus?: number;
  sendStatus?: number;
}): Handler {
  return (call) => {
    const { method, url } = call;
    if (url === 'https://e.kakao.com/api/v1/users/me') {
      const ok = opts.authorized ? opts.authorized() : true;
      return {
        body: JSON.stringify(ok ? { result: { status: 'VALID' } } : {}),
      };
    }
    if (url === 'https://api-account.kakao.com/v1/auth/tgt') {
      return { body: JSON.stringify(opts.tgt ?? { code: 0, token: 'TGT' }) };
    }
    if (url === 'https://e.kakao.com') {
      return { statusCode: opts.submitStatus ?? 200 };
    }
    if (method === 'POST' && url === 'https://sharer.kakao.com/picker/send') {
      return { statusCode: opts.sendStatus ?? 200 };
    }
    if (opts.picker) return opts.picker(call);
    if (url === 'https://sharer.kakao.com/picker/link') {
      return { body: serverData(PICKER) };
    }
    throw new Error(`예상하지 못한 요청: ${method} ${url}`);
  };
}

// ---------------------------------------------------------------------------

test('IrisLink 는 KakaoLink 의 별칭이고, 예외는 KakaoLinkException 을 잇는다', () => {
  assert.equal(IrisLink, KakaoLink);
  for (const [E, msg] of [
    [KakaoLinkReceiverNotFoundException, 'Receiver not found'],
    [KakaoLinkLoginException, 'Login failed'],
    [KakaoLink2FAException, '2FA failed'],
    [KakaoLinkSendException, 'Send failed'],
  ] as const) {
    const e = new E();
    assert.ok(e instanceof KakaoLinkException);
    assert.ok(e instanceof Error);
    assert.equal(e.message, msg);
    assert.equal(e.name, E.name);
  }
});

test('send: app_key·origin 이 없으면 요청하지 않고 예외', async () => {
  const link = quietLink();
  const calls = withClient(link, kakaoHandler({}));
  await assert.rejects(
    link.send('개발방', 1, {}),
    /app_key or origin cannot be empty/
  );
  await assert.rejects(link.send('개발방', 1, {}, 'KEY'), KakaoLinkException);
  assert.equal(calls.length, 0);
});

test('send: picker/link 에 템플릿을 보내고, 찾은 방을 picker/send 로 보낸다', async () => {
  const link = quietLink('DEFAULT_KEY', 'https://default.example');
  const calls = withClient(link, kakaoHandler({}));

  await link.send(
    '개발방',
    1234,
    { NAME: '값' },
    'KEY',
    'https://a.example/b c'
  );

  const [linkCall, sendCall] = calls;
  assert.equal(linkCall.method, 'POST');
  assert.equal(linkCall.url, 'https://sharer.kakao.com/picker/link');
  assert.equal(linkCall.options.form.app_key, 'KEY');
  assert.equal(linkCall.options.form.validation_action, 'custom');
  assert.equal(
    linkCall.options.form.ka,
    'sdk/1.43.5 os/javascript sdk_type/javascript lang/ko-KR device/Linux armv7l origin/' +
      encodeURIComponent('https://a.example/b c')
  );
  assert.deepEqual(JSON.parse(linkCall.options.form.validation_params), {
    link_ver: '4.0',
    template_id: 1234,
    template_args: { NAME: '값' },
  });
  assert.equal(linkCall.options.headers['X-Requested-With'], 'com.kakao.talk');
  assert.match(linkCall.options.headers['User-Agent'], /KAKAOTALK\/25\.2\.1/);

  assert.equal(sendCall.url, 'https://sharer.kakao.com/picker/send');
  assert.deepEqual(
    {
      app_key: sendCall.options.form.app_key,
      short_key: sendCall.options.form.short_key,
      checksum: sendCall.options.form.checksum,
      _csrf: sendCall.options.form._csrf,
    },
    { app_key: 'KEY', short_key: 'SK', checksum: 'CHK', _csrf: 'CSRF' }
  );
  // 방 목록이 친구보다 먼저 검색된다
  assert.equal(decodeReceiver(sendCall).id, 'c1');
  assert.equal(calls.length, 2);

  // 기본 app_key·origin 사용
  calls.length = 0;
  await link.send('개발방', 1, {});
  assert.equal(calls[0].options.form.app_key, 'DEFAULT_KEY');
  assert.match(
    calls[0].options.form.ka,
    /origin\/https%3A%2F%2Fdefault\.example$/
  );
});

test('send: 받는 사람 검색 (정확/부분 일치, 친구/방, 방 종류)', async () => {
  const link = quietLink('KEY', 'https://o.example');
  const calls = withClient(link, kakaoHandler({}));
  const receiverFor = async (...args: any[]) => {
    calls.length = 0;
    await (link.send as any)(
      args[0],
      1,
      {},
      undefined,
      undefined,
      ...args.slice(1)
    );
    return decodeReceiver(calls[calls.length - 1]).id;
  };

  assert.equal(await receiverFor('개발방', true, 'FRIENDS'), 'f1');
  assert.equal(await receiverFor('개발방', true, 'CHATROOMS'), 'c1');
  assert.equal(await receiverFor('개발', false), 'c1');
  assert.equal(await receiverFor('개발', false, 'ALL', 'OpenMultiChat'), 'c2');
  // 방 종류 필터는 친구(채팅방 종류 없음)에는 적용되지 않는다
  assert.equal(await receiverFor('개발방', true, 'ALL', 'DirectChat'), 'f1');

  calls.length = 0;
  await assert.rejects(
    link.send('오픈', 1, {}, undefined, undefined, true),
    KakaoLinkReceiverNotFoundException
  );
  await assert.rejects(
    link.send(
      '개발방',
      1,
      {},
      undefined,
      undefined,
      true,
      'CHATROOMS',
      'DirectChat'
    ),
    KakaoLinkReceiverNotFoundException
  );
  // 받는 사람을 못 찾으면 전송 요청은 하지 않는다
  assert.ok(!calls.some((c) => c.url.endsWith('/picker/send')));
});

test('send: chats/friends 가 없는 응답과 picker 데이터가 없는 응답', async () => {
  const link = quietLink('KEY', 'https://o.example');
  withClient(
    link,
    kakaoHandler({
      picker: () => ({ body: serverData({ checksum: 'C' }) }),
    })
  );
  await assert.rejects(
    link.send('누구', 1, {}),
    KakaoLinkReceiverNotFoundException
  );

  withClient(
    link,
    kakaoHandler({ picker: () => ({ body: serverData(null) }) })
  );
  await assert.rejects(link.send('누구', 1, {}), KakaoLinkSendException);

  withClient(link, kakaoHandler({ picker: () => ({ body: '<html></html>' }) }));
  await assert.rejects(link.send('누구', 1, {}), /Server data not found/);
});

test('send: picker/send 가 400 이면 KakaoLinkSendException', async () => {
  const link = quietLink('KEY', 'https://o.example');
  withClient(link, kakaoHandler({ sendStatus: 400 }));
  await assert.rejects(link.send('개발방', 1, {}), KakaoLinkSendException);
  // 실패해도 잠금은 풀린다
  withClient(link, kakaoHandler({}));
  await link.send('개발방', 1, {});
});

test('send: 리다이렉트를 직접 따라가며 상대 경로를 sharer.kakao.com 기준으로 바꾼다', async () => {
  const link = quietLink('KEY', 'https://o.example');
  const calls = withClient(
    link,
    kakaoHandler({
      picker: ({ url }) => {
        if (url === 'https://sharer.kakao.com/picker/link') {
          return { statusCode: 302, headers: { location: '/step1' } };
        }
        if (url === 'https://sharer.kakao.com/step1') {
          return { statusCode: 301, headers: { location: 'step2' } };
        }
        if (url === 'https://sharer.kakao.com/step2') {
          return {
            statusCode: 302,
            headers: { location: 'https://sharer.kakao.com/final' },
          };
        }
        if (url === 'https://sharer.kakao.com/final') {
          return { body: serverData(PICKER) };
        }
        throw new Error(url);
      },
    })
  );
  await link.send('개발방', 1, {});
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url}`),
    [
      'POST https://sharer.kakao.com/picker/link',
      'GET https://sharer.kakao.com/step1',
      'GET https://sharer.kakao.com/step2',
      'GET https://sharer.kakao.com/final',
      'POST https://sharer.kakao.com/picker/send',
    ]
  );
});

test('send: 리다이렉트는 10번까지만 따라간다', async () => {
  const link = quietLink('KEY', 'https://o.example');
  const calls = withClient(link, () => ({
    statusCode: 302,
    headers: { location: '/loop' },
  }));
  await assert.rejects(link.send('개발방', 1, {}), /Server data not found/);
  assert.equal(calls.length, 11);

  // location 이 없으면 멈춘다
  const calls2 = withClient(link, () => ({ statusCode: 302 }));
  await assert.rejects(link.send('개발방', 1, {}), /Server data not found/);
  assert.equal(calls2.length, 1);
});

test('send: 로그인 페이지로 가면 AOT 로 로그인하고 continue 주소로 돌아간다', async () => {
  const link = quietLink('KEY', 'https://o.example');
  const before = aotRequests;
  const calls = withClient(
    link,
    kakaoHandler({
      // TGT 를 제출(GET https://e.kakao.com)한 뒤부터 로그인된 것으로
      authorized: () => calls.some((c) => c.url === 'https://e.kakao.com'),
      picker: ({ url, options }) => {
        if (url === 'https://sharer.kakao.com/picker/link') {
          return {
            statusCode: 302,
            headers: {
              location:
                'https://accounts.kakao.com/login?continue=' +
                encodeURIComponent('https://sharer.kakao.com/picker/again'),
            },
          };
        }
        if (url.startsWith('https://accounts.kakao.com/login')) {
          return { body: 'login page' };
        }
        if (url === 'https://sharer.kakao.com/picker/again') {
          return { statusCode: 302, headers: { location: 'after' } };
        }
        if (url === 'https://sharer.kakao.com/after') {
          return { body: serverData(PICKER) };
        }
        throw new Error(`${url} ${JSON.stringify(options)}`);
      },
    })
  );
  await link.send('개발방', 1, {});
  assert.equal(aotRequests, before + 1);

  const tgt = calls.find(
    (c) => c.url === 'https://api-account.kakao.com/v1/auth/tgt'
  )!;
  assert.equal(tgt.options.headers.Authorization, 'ACCESS-DEVICE');
  assert.equal(tgt.options.headers.A, 'android/25.2.1/ko');
  assert.match(tgt.options.headers.C, /^[0-9a-f-]{36}$/);
  assert.deepEqual(tgt.options.form, {
    key_type: 'talk_session_info',
    key: 'ACCESS-DEVICE',
    referer: 'talk',
  });
  const submit = calls.find((c) => c.url === 'https://e.kakao.com')!;
  assert.equal(submit.options.headers['ka-tgt'], 'TGT');

  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url.split('?')[0]}`),
    [
      'POST https://sharer.kakao.com/picker/link',
      'GET https://accounts.kakao.com/login',
      'GET https://e.kakao.com/api/v1/users/me',
      'POST https://api-account.kakao.com/v1/auth/tgt',
      'GET https://e.kakao.com',
      'GET https://e.kakao.com/api/v1/users/me',
      'GET https://sharer.kakao.com/picker/again',
      'GET https://sharer.kakao.com/after',
      'POST https://sharer.kakao.com/picker/send',
    ]
  );
});

test('send: continue 주소가 없는 로그인 페이지는 로그인만 하고 그 페이지에서 데이터를 찾는다', async () => {
  const link = quietLink('KEY', 'https://o.example');
  withClient(
    link,
    kakaoHandler({
      picker: ({ url }) => {
        if (url === 'https://sharer.kakao.com/picker/link') {
          return {
            body: serverData(PICKER),
            url: 'https://accounts.kakao.com/login',
          };
        }
        throw new Error(url);
      },
    })
  );
  await link.send('개발방', 1, {});
});

test('init: 이미 로그인되어 있으면 TGT 를 받지 않는다', async () => {
  const link = quietLink();
  const calls = withClient(link, kakaoHandler({ authorized: () => true }));
  await link.init();
  assert.deepEqual(
    calls.map((c) => c.url),
    ['https://e.kakao.com/api/v1/users/me']
  );
});

test('init: 로그인 실패 (TGT 코드 오류, 제출 오류, 끝내 인증 안 됨)', async () => {
  const link = quietLink();
  withClient(
    link,
    kakaoHandler({ authorized: () => false, tgt: { code: -1 } })
  );
  await assert.rejects(link.init(), KakaoLinkLoginException);

  withClient(
    link,
    kakaoHandler({ authorized: () => false, submitStatus: 401 })
  );
  await assert.rejects(link.init(), KakaoLinkLoginException);

  // 제출은 됐지만 여전히 인증되지 않으면 오류 로그만 남기고 끝난다
  const errors: unknown[] = [];
  (link as any).logger.error = (...a: unknown[]) => errors.push(a);
  const calls = withClient(link, kakaoHandler({ authorized: () => false }));
  await link.init();
  assert.equal(errors.length, 1);
  assert.equal(
    calls.filter((c) => c.url === 'https://e.kakao.com/api/v1/users/me').length,
    2
  );
});

// ---------------------------------------------------------------------------
// 2단계 인증
// ---------------------------------------------------------------------------

const nextData = (context: object, commonContext: object) =>
  `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: { pageProps: { pageContext: { context, commonContext } } },
  })}</script></html>`;

function tfaHandler(opts: {
  page?: string;
  faPage?: string;
  confirm?: object;
  poll?: object;
}): Handler {
  return kakaoHandler({
    picker: ({ url }) => {
      if (url === 'https://sharer.kakao.com/picker/link') {
        return {
          url: 'https://accounts.kakao.com/talk_tms_auth/service?x=1',
          body:
            opts.page ??
            nextData(
              {
                token: 'TFA_TOKEN',
                continueUrl: 'https://sharer.kakao.com/picker/cont',
              },
              { _csrf: 'TFA_CSRF' }
            ),
        };
      }
      if (url === 'https://auth.kakao.com/fa/main.html') {
        return {
          body:
            opts.faPage ??
            '<meta name="csrf-token" content=" AUTH_CSRF ">' +
              '<script>var options = {"client_id":"CID","additionalAuthToken":"ADD"};</script>',
        };
      }
      if (url === 'https://auth.kakao.com/talk_tms_auth/confirm_token.json') {
        return { body: JSON.stringify(opts.confirm ?? { status: 0 }) };
      }
      if (
        url ===
        'https://accounts.kakao.com/api/v2/talk_tms_auth/poll_from_service.json'
      ) {
        return { body: JSON.stringify(opts.poll ?? { status: 0 }) };
      }
      if (url === 'https://sharer.kakao.com/picker/cont') {
        return { statusCode: 302, headers: { location: '/picker/done' } };
      }
      if (url === 'https://sharer.kakao.com/picker/done') {
        return { body: serverData(PICKER) };
      }
      throw new Error(url);
    },
  });
}

test('send: 2단계 인증 페이지면 토큰 확인·폴링 후 continueUrl 로 간다', async () => {
  const link = quietLink('KEY', 'https://o.example');
  const calls = withClient(link, tfaHandler({}));
  await link.send('개발방', 1, {});

  const fa = calls.find(
    (c) => c.url === 'https://auth.kakao.com/fa/main.html'
  )!;
  assert.equal(fa.options.searchParams.additional_auth_token, 'TFA_TOKEN');
  assert.equal(fa.options.searchParams.page, 'additional_auth_with_token');

  const confirm = calls.find((c) => c.url.endsWith('/confirm_token.json'))!;
  assert.equal(confirm.options.form.client_id, 'CID');
  assert.equal(confirm.options.form.token, 'ADD');
  assert.equal(confirm.options.form.authenticity_token, 'AUTH_CSRF');

  const poll = calls.find((c) => c.url.endsWith('/poll_from_service.json'))!;
  assert.deepEqual(poll.options.json, {
    _csrf: 'TFA_CSRF',
    token: 'TFA_TOKEN',
  });

  assert.deepEqual(
    calls.slice(-3).map((c) => c.url),
    [
      'https://sharer.kakao.com/picker/cont',
      'https://sharer.kakao.com/picker/done',
      'https://sharer.kakao.com/picker/send',
    ]
  );
});

test('send: 2단계 인증이 실패하면 KakaoLink2FAException', async () => {
  const cases = [
    { page: '<html>no next data</html>' },
    { faPage: '<html>no csrf</html>' },
    { faPage: '<meta name="csrf-token" content="C">' },
    { confirm: { status: -1 } },
    { poll: { status: 1 } },
  ];
  for (const c of cases) {
    const link = quietLink('KEY', 'https://o.example');
    const calls = withClient(link, tfaHandler(c));
    await assert.rejects(link.send('개발방', 1, {}), KakaoLink2FAException);
    assert.ok(!calls.some((x) => x.url.endsWith('/picker/send')));
  }
});

// ---------------------------------------------------------------------------

test('send: 동시에 보내면 하나씩 차례로 보낸다', async () => {
  const link = quietLink('KEY', 'https://o.example');
  const log: string[] = [];
  withClient(link, async (call) => {
    log.push(`${call.method} ${call.url}`);
    await new Promise((r) => setTimeout(r, 30));
    return kakaoHandler({})(call);
  });
  await Promise.all([link.send('개발방', 1, {}), link.send('개발방', 2, {})]);
  assert.deepEqual(log, [
    'POST https://sharer.kakao.com/picker/link',
    'POST https://sharer.kakao.com/picker/send',
    'POST https://sharer.kakao.com/picker/link',
    'POST https://sharer.kakao.com/picker/send',
  ]);
});

test('HTTP 클라이언트: 저장된 쿠키를 보내지 않는 호스트에는 붙이지 않고, 응답 쿠키를 모은다', async () => {
  const link = quietLink();
  // _createHttpClient 는 메모리의 _cookies 로 쿠키 저장소를 채우고 응답 쿠키를 _cookies 에 모은다
  // (_cookieStorage 는 파일 저장용으로, 이 경로에서는 쓰이지 않음)
  (link as any)._cookies = { saved: '1' };
  const client = (link as any)._createHttpClient();
  const res = await client.get(`http://${irisAddr}/cookie`);
  assert.equal(res.statusCode, 200);
  // sharer.kakao.com 쿠키는 다른 호스트로 보내지 않는다
  assert.equal(cookieRequests[cookieRequests.length - 1], undefined);
  // 값이 있는 Set-Cookie 만 모은다
  assert.deepEqual((link as any)._cookies, {
    saved: '1',
    _kawlt: 'abc',
    x: 'y',
  });

  // 404 도 예외 없이 응답으로 돌려준다 (throwHttpErrors: false)
  const missing = await client.get(`http://${irisAddr}/none`);
  assert.equal(missing.statusCode, 404);
});
