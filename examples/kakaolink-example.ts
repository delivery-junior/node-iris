/**
 * 카카오링크(템플릿 메시지) 보내기 예제.
 *
 * 필요한 것:
 *  - Iris 의 /aot (봇 계정 인증 토큰) 사용 가능
 *  - Kakao Developers 앱의 JavaScript 키와, 그 앱에 등록한 사이트 도메인
 *  - 메시지 템플릿 ID
 *
 * 실행:
 *   IRIS_URL=127.0.0.1:3000 KAKAOLINK_APP_KEY=... KAKAOLINK_ORIGIN=https://example.com \
 *   KAKAOLINK_TEMPLATE_ID=12345 npx ts-node examples/kakaolink-example.ts "받을 방 이름"
 */
import {
  KakaoLink,
  KakaoLinkException,
  KakaoLinkReceiverNotFoundException,
} from '@delivery-junior/node-iris';

async function main() {
  const receiver = process.argv[2] ?? '받을 방 이름';

  // 주소는 Bot 과 같은 IP:PORT 형식 (http:// 없이)
  const link = new KakaoLink(
    process.env.IRIS_URL ?? '127.0.0.1:3000',
    process.env.KAKAOLINK_APP_KEY,
    process.env.KAKAOLINK_ORIGIN,
    // Iris-EX 라면 접속 토큰(과 https:// 주소의 인증서 지문)을 여기에도 넘깁니다. upstream Iris 에서는 비워 둡니다
    {
      token: process.env.IRIS_TOKEN,
      tlsFingerprint: process.env.IRIS_TLS_FINGERPRINT,
    }
  );

  try {
    await link.send(
      receiver, // 방 이름 또는 친구 이름
      Number(process.env.KAKAOLINK_TEMPLATE_ID ?? 0), // 템플릿 ID
      { title: '안녕하세요', description: 'node-iris 에서 보냄' } // 템플릿 인자
    );
    console.log('보냈습니다.');
  } catch (error) {
    if (error instanceof KakaoLinkReceiverNotFoundException) {
      console.error('받을 방/친구를 찾지 못했습니다:', receiver);
    } else if (error instanceof KakaoLinkException) {
      console.error('카카오링크 오류:', error.message);
    } else {
      throw error;
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
