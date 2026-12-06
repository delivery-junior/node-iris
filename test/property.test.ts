/**
 * 속성 기반 테스트 (fast-check): 메시지·명령어·ID 파싱이 임의의 입력에서도 지켜야 하는 불변식.
 * 실패하면 fast-check 가 가장 작은 반례와 seed 를 출력합니다. 네트워크 요청은 하지 않습니다.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import {
  baseMessageType,
  Message,
  MESSAGE_TYPE_FLAG,
  parseBannedUsers,
  parseIrisJson,
} from '../dist';
import { isCommandMatch } from '../dist/decorators';
import { rawDataToString } from '../dist/services/bot/ConnectionManager';
import { longMessageUrl } from '../dist/types/models/message';
import { trimTrailingSlashes } from '../dist/utils';

/** 공백이 없는 명령어 (예: "!날씨", ">>echo") */
const commandArb = fc
  .string({ unit: 'grapheme', minLength: 1, maxLength: 12 })
  .filter((s) => !s.includes(' '));
/** src/types/models/feed-types.ts 의 FEED_TYPE_MAP 키 */
const KNOWN_FEED_TYPES = new Set([1, 2, 4, 6, 11, 12, 14, 15, 25, 26, 29]);
/** 아무 유니코드 문자열 (공백·줄바꿈·이모지 포함) */
const textArb = fc.string({ unit: 'grapheme', maxLength: 60 });

test('Message: command 와 param 을 공백 하나로 이으면 원래 메시지가 된다', () => {
  fc.assert(
    fc.property(textArb, (text) => {
      const m = new Message('1', 1, text, '', {});
      assert.equal(m.msg, text);
      assert.ok(!m.command.includes(' '));
      assert.equal(m.hasParam, text.includes(' '));
      const rebuilt = m.hasParam ? `${m.command} ${m.param}` : m.command;
      assert.equal(rebuilt, text);
    })
  );
});

test('Message: 일반 대화(타입 1)에 적힌 피드 모양 JSON 은 피드로 해석하지 않는다', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 200 }),
      fc.dictionary(fc.string(), fc.jsonValue(), { maxKeys: 3 }),
      (feedType, extra) => {
        const json = JSON.stringify({ ...extra, feedType });
        // 타입 1(및 16384 비트가 붙은 16385)은 문자열 그대로
        for (const type of [1, 1 | MESSAGE_TYPE_FLAG]) {
          const m = new Message('1', type, json, '', {});
          assert.equal(m.msg, json);
        }
        // 피드(타입 0): 모르는 feedType 은 필드를 담은 일반 피드 객체로 전달되고 명령어가 없다.
        // 아는 feedType 인데 구조가 다르면 원본 문자열로 남는다 (핸들러가 없는 필드를 읽지 않도록).
        const feed = new Message('1', 0, json, '', {});
        if (KNOWN_FEED_TYPES.has(feedType)) {
          if (typeof feed.msg === 'string') assert.equal(feed.msg, json);
        } else {
          assert.equal(typeof feed.msg, 'object');
          assert.equal((feed.msg as { feedType: number }).feedType, feedType);
        }
        if (typeof feed.msg === 'object') {
          assert.equal(feed.command, '');
          assert.equal(feed.hasParam, false);
        }
      }
    )
  );
});

test('명령어 매칭: 정확히 같거나 "명령어 + 공백" 으로 시작할 때만 맞고, 파라미터는 나머지를 다듬은 값', () => {
  fc.assert(
    fc.property(commandArb, textArb, (command, rest) => {
      const withParam = `${command} ${rest}`;
      assert.equal(isCommandMatch(command, command), true);
      assert.equal(isCommandMatch(withParam, command), true);

      const m = new Message('1', 1, withParam, '', {});
      const expected = rest.trim() === '' ? undefined : rest.trim();
      assert.equal(m.getParameterForCommand(command), expected);
      assert.equal(m.hasParameterForCommand(command), expected !== undefined);
      assert.equal(
        new Message('1', 1, command, '', {}).getParameterForCommand(command),
        undefined
      );
    })
  );
});

test('명령어 매칭: "!help" 는 "!helpme" 처럼 공백 없이 이어진 다른 명령어와 맞지 않는다', () => {
  fc.assert(
    fc.property(
      commandArb,
      fc
        .string({ unit: 'grapheme', minLength: 1, maxLength: 20 })
        .filter((s) => !s.startsWith(' ')),
      (command, suffix) => {
        const text = command + suffix;
        assert.equal(isCommandMatch(text, command), false);
        assert.equal(
          new Message('1', 1, text, '', {}).getParameterForCommand(command),
          undefined
        );
      }
    )
  );
});

test('parseIrisJson: 64비트 ID 는 정밀도를 잃지 않는다 (안전한 정수는 number, 아니면 원래 숫자 문자열)', () => {
  const int64 = fc.bigInt({ min: -(2n ** 63n), max: 2n ** 64n - 1n });
  fc.assert(
    fc.property(fc.array(int64, { maxLength: 8 }), (ids) => {
      const parsed = parseIrisJson(`{"ids":[${ids.join(',')}]}`).ids;
      assert.equal(parsed.length, ids.length);
      ids.forEach((id, i) => {
        const value = parsed[i];
        if (
          id >= BigInt(Number.MIN_SAFE_INTEGER) &&
          id <= BigInt(Number.MAX_SAFE_INTEGER)
        ) {
          assert.equal(value, Number(id));
        } else {
          assert.equal(value, id.toString());
        }
      });
    })
  );
});

test('parseIrisJson: 큰 정수가 없는 JSON 은 JSON.parse 와 같은 결과', () => {
  const unsafeInteger = (v: unknown): boolean =>
    (typeof v === 'number' &&
      Number.isInteger(v) &&
      !Number.isSafeInteger(v)) ||
    (typeof v === 'object' &&
      v !== null &&
      Object.values(v).some(unsafeInteger));
  fc.assert(
    fc.property(
      fc.jsonValue().filter((v) => !unsafeInteger(v)),
      (value) => {
        const text = JSON.stringify(value);
        assert.deepEqual(parseIrisJson(text), JSON.parse(text));
      }
    )
  );
});

test('baseMessageType: 16384 비트만 떼고, 두 번 적용해도 같다', () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: MESSAGE_TYPE_FLAG - 1 }), (type) => {
      assert.equal(baseMessageType(type), type);
      assert.equal(baseMessageType(type | MESSAGE_TYPE_FLAG), type);
      const once = baseMessageType(type | MESSAGE_TYPE_FLAG);
      assert.equal(baseMessageType(once), once);
    })
  );
});

test('parseBannedUsers: 쉼표 목록을 앞뒤 공백 없이, 빈 항목 없이 되돌린다', () => {
  const idArb = fc.stringMatching(/^[0-9A-Za-z_-]{1,20}$/);
  const padArb = fc.constantFrom('', ' ', '  ', '\t');
  fc.assert(
    fc.property(
      fc.array(fc.tuple(padArb, idArb, padArb), { maxLength: 10 }),
      fc.boolean(),
      (items, trailingComma) => {
        const ids = items.map(([, id]) => id);
        const env =
          items.map(([a, id, b]) => a + id + b).join(',') +
          (trailingComma ? ',' : '');
        assert.deepEqual(parseBannedUsers(env), ids);
      }
    )
  );
  fc.assert(
    fc.property(fc.string({ unit: 'grapheme', maxLength: 40 }), (env) => {
      for (const id of parseBannedUsers(env)) {
        assert.ok(id.length > 0);
        assert.equal(id, id.trim());
        assert.ok(!id.includes(','));
      }
    })
  );
});

test('trimTrailingSlashes: 끝의 "/" 만 모두 떼고, 나머지는 그대로', () => {
  fc.assert(
    fc.property(
      fc.string({ unit: fc.constantFrom('/', 'a', ':', '.', '1') }),
      fc.nat(50),
      (base, n) => {
        const input = base + '/'.repeat(n);
        const out = trimTrailingSlashes(input);
        assert.ok(!out.endsWith('/'));
        assert.ok(input.startsWith(out));
        assert.match(input.slice(out.length), /^\/*$/);
        assert.equal(trimTrailingSlashes(out), out);
      }
    )
  );
  // '/' 가 아주 많이 반복돼도 빠르게 끝난다 (이전 /\/+$/ 정규식은 O(n²))
  const many = '/'.repeat(200_000) + 'x';
  const started = Date.now();
  assert.equal(trimTrailingSlashes(many), many);
  assert.ok(Date.now() - started < 500);
});

test('longMessageUrl: 메시지에 실려 온 path 가 무엇이든 dn-m.talk.kakao.com 밖으로 요청하지 않는다', () => {
  const pathArb = fc.oneof(
    fc.string({ unit: 'binary', maxLength: 40 }),
    fc
      .tuple(
        fc.constantFrom(
          '',
          '/',
          '//',
          '\\\\',
          '../',
          'https://',
          'http://',
          '@',
          'javascript:'
        ),
        fc.webUrl()
      )
      .map(([a, b]) => a + b),
    fc.webPath()
  );
  fc.assert(
    fc.property(pathArb, (path) => {
      const url = longMessageUrl(path);
      if (url === null) return;
      const parsed = new URL(url);
      assert.equal(parsed.protocol, 'https:');
      assert.equal(parsed.host, 'dn-m.talk.kakao.com');
    })
  );
  // 일반적인 경로는 그대로 쓴다
  assert.equal(
    longMessageUrl('talkm/abc/def.txt'),
    'https://dn-m.talk.kakao.com/talkm/abc/def.txt'
  );
  assert.equal(
    longMessageUrl('//evil.example/x'),
    'https://dn-m.talk.kakao.com/evil.example/x'
  );
  assert.equal(longMessageUrl(''), null);
  assert.equal(longMessageUrl(42), null);
});

test('rawDataToString: Buffer·ArrayBuffer·조각난 Buffer[] 모두 같은 UTF-8 문자열이 된다', () => {
  fc.assert(
    fc.property(
      fc.string({ unit: 'grapheme', maxLength: 80 }),
      fc.nat(20),
      (text, cut) => {
        const buf = Buffer.from(text, 'utf8');
        const at = Math.min(cut, buf.length);
        const ab = buf.buffer.slice(
          buf.byteOffset,
          buf.byteOffset + buf.byteLength
        );
        assert.equal(rawDataToString(buf), text);
        assert.equal(rawDataToString(ab as ArrayBuffer), text);
        // 멀티바이트 문자 중간에서 잘린 조각도 합친 뒤에 디코딩
        assert.equal(
          rawDataToString([buf.subarray(0, at), buf.subarray(at)]),
          text
        );
      }
    )
  );
});
