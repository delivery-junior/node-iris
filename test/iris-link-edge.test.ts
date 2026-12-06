/**
 * KakaoLink(IrisLink) 의 드문 리다이렉트·응답: 응답 URL 이 비어 있을 때, 로그인 continue 주소의
 * 리다이렉트(절대 경로·location 없음), 2단계 인증 뒤 리다이렉트(상대 경로·location 없음),
 * 저장된 쿠키 중 쓸 수 없는 값. 카카오 서버 대신 가짜 HTTP 클라이언트를 쓰고,
 * AOT 는 127.0.0.1 의 로컬 서버에서 받습니다. (모든 키·토큰·이름은 임의의 예시 값입니다.)
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { KakaoLink } from '../dist';

let server: http.Server;
let irisAddr: string;

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/aot') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          aot: { access_token: 'ACCESS', d_id: 'DEVICE' },
        })
      );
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
type Handler = (call: Call) => FakeRes;

function withClient(link: KakaoLink, handler: Handler): Call[] {
  const calls: Call[] = [];
  const run = async (method: Call['method'], url: string, options: any) => {
    const call = { method, url, options: options ?? {} };
    calls.push(call);
    const r = handler(call);
    return {
      statusCode: r.statusCode ?? 200,
      headers: r.headers ?? {},
      body: r.body ?? '',
      url: r.url ?? url,
    };
  };
  (link as any)._createHttpClient = () => ({
    get: (url: string, options?: any) => run('GET', url, options),
    post: (url: string, options?: any) => run('POST', url, options),
  });
  return calls;
}

function quietLink(): KakaoLink {
  const link = new KakaoLink(irisAddr, 'KEY', 'https://o.example');
  (link as any).logger = {
    error: () => undefined,
    warn: () => undefined,
    info: () => undefined,
    debug: () => undefined,
  };
  return link;
}

const serverData = (data: unknown) =>
  `<script>window.serverData = "${Buffer.from(JSON.stringify({ data })).toString('base64url')}";</script>`;

const PICKER = {
  checksum: 'CHK',
  csrfToken: 'CSRF',
  shortKey: 'SK',
  chats: [{ title: '개발방', chat_room_type: 'MultiChat', id: 'c1' }],
  friends: [],
};

const nextData = (context: object, commonContext: object) =>
  `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: { pageProps: { pageContext: { context, commonContext } } },
  })}</script></html>`;

/** 로그인·전송 같은 공통 요청 처리. picker 가 나머지를 맡음 */
function kakao(picker: Handler): Handler {
  return (call) => {
    const { method, url } = call;
    if (url === 'https://e.kakao.com/api/v1/users/me') {
      return { body: JSON.stringify({ result: { status: 'VALID' } }) };
    }
    if (method === 'POST' && url === 'https://sharer.kakao.com/picker/send') {
      return { statusCode: 200 };
    }
    return picker(call);
  };
}

const urls = (calls: Call[]) => calls.map((c) => `${c.method} ${c.url}`);

test('send: 응답 URL 이 비어 있으면 location 헤더로, 그것도 없으면 그대로 페이지를 읽는다', async () => {
  const link = quietLink();
  // URL 은 비었지만 location 이 있음 (리다이렉트가 아닌 상태 코드)
  withClient(
    link,
    kakao(({ url }) => {
      if (url === 'https://sharer.kakao.com/picker/link') {
        return {
          url: '',
          headers: { location: 'https://sharer.kakao.com/picker/here' },
          body: serverData(PICKER),
        };
      }
      throw new Error(url);
    })
  );
  await link.send('개발방', 1, {});

  // URL 도 location 도 없음
  const link2 = quietLink();
  withClient(
    link2,
    kakao(({ url }) => {
      if (url === 'https://sharer.kakao.com/picker/link') {
        return { url: '', body: serverData(PICKER) };
      }
      throw new Error(url);
    })
  );
  await link2.send('개발방', 1, {});
});

test('send: 로그인 뒤 continue 주소의 리다이렉트도 절대 경로를 sharer.kakao.com 기준으로 따라가고, location 이 없으면 멈춘다', async () => {
  const loginUrl =
    'https://accounts.kakao.com/login?continue=' +
    encodeURIComponent('https://sharer.kakao.com/picker/again');

  const link = quietLink();
  const calls = withClient(
    link,
    kakao(({ url }) => {
      if (url === 'https://sharer.kakao.com/picker/link') {
        return { url: loginUrl, body: 'login page' };
      }
      if (url === 'https://sharer.kakao.com/picker/again') {
        return { statusCode: 302, headers: { location: '/picker/abs' } };
      }
      if (url === 'https://sharer.kakao.com/picker/abs') {
        return { body: serverData(PICKER) };
      }
      throw new Error(url);
    })
  );
  await link.send('개발방', 1, {});
  assert.deepEqual(urls(calls).slice(-3), [
    'GET https://sharer.kakao.com/picker/again',
    'GET https://sharer.kakao.com/picker/abs',
    'POST https://sharer.kakao.com/picker/send',
  ]);

  // continue 주소가 location 없는 302 를 주면 거기서 멈추고 그 본문을 읽음
  const link2 = quietLink();
  withClient(
    link2,
    kakao(({ url }) => {
      if (url === 'https://sharer.kakao.com/picker/link') {
        return { url: loginUrl, body: 'login page' };
      }
      if (url === 'https://sharer.kakao.com/picker/again') {
        return { statusCode: 302, body: serverData(PICKER) };
      }
      throw new Error(url);
    })
  );
  await link2.send('개발방', 1, {});
});

function tfa(after: Handler): Handler {
  return kakao((call) => {
    const { url } = call;
    if (url === 'https://sharer.kakao.com/picker/link') {
      return {
        url: 'https://accounts.kakao.com/talk_tms_auth/service?x=1',
        body: nextData(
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
          '<meta name="csrf-token" content="AUTH_CSRF">' +
          '<script>var options = {"client_id":"CID","additionalAuthToken":"ADD"};</script>',
      };
    }
    if (url === 'https://auth.kakao.com/talk_tms_auth/confirm_token.json') {
      return { body: JSON.stringify({ status: 0 }) };
    }
    if (
      url ===
      'https://accounts.kakao.com/api/v2/talk_tms_auth/poll_from_service.json'
    ) {
      return { body: JSON.stringify({ status: 0 }) };
    }
    return after(call);
  });
}

test('send: 2단계 인증 뒤 리다이렉트는 상대 경로를 sharer.kakao.com 기준으로 바꾸고, location 이 없으면 멈춘다', async () => {
  const link = quietLink();
  const calls = withClient(
    link,
    tfa(({ url }) => {
      if (url === 'https://sharer.kakao.com/picker/cont') {
        return { statusCode: 302, headers: { location: 'picker/rel' } };
      }
      if (url === 'https://sharer.kakao.com/picker/rel') {
        return { body: serverData(PICKER) };
      }
      throw new Error(url);
    })
  );
  await link.send('개발방', 1, {});
  assert.deepEqual(urls(calls).slice(-3), [
    'GET https://sharer.kakao.com/picker/cont',
    'GET https://sharer.kakao.com/picker/rel',
    'POST https://sharer.kakao.com/picker/send',
  ]);

  const link2 = quietLink();
  withClient(
    link2,
    tfa(({ url }) => {
      if (url === 'https://sharer.kakao.com/picker/cont') {
        return { statusCode: 302, body: serverData(PICKER) };
      }
      throw new Error(url);
    })
  );
  await link2.send('개발방', 1, {});
});

test('HTTP 클라이언트: 저장된 쿠키 중 쿠키로 만들 수 없는 값은 건너뛴다', () => {
  const link = quietLink();
  (link as any)._cookies = {
    'a;b': 'c',
    good: '1',
    x: 'y; Domain=other.example',
  };
  const client = (link as any)._createHttpClient();
  const jar = client.defaults.options.cookieJar;
  assert.deepEqual(
    jar.getCookiesSync('https://sharer.kakao.com').map((c: any) => c.key),
    ['good']
  );
});
