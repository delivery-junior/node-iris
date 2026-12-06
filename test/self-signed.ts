/**
 * 테스트용 자체 서명 인증서를 실행할 때마다 새로 만듭니다 (개인 키를 저장소에 두지 않기 위해).
 * P-256 키로 서명한 최소한의 X.509 v3 인증서를 DER 로 직접 조립합니다. 테스트 밖에서는 쓰지 않습니다.
 */
import crypto from 'node:crypto';

export interface SelfSigned {
  /** PEM (메모리에만 있음) */
  key: string;
  cert: string;
  /** SHA-256 지문 "AB:CD:…" */
  fingerprint: string;
}

function der(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const length =
    body.length < 0x80
      ? Buffer.from([body.length])
      : body.length < 0x100
        ? Buffer.from([0x81, body.length])
        : Buffer.from([0x82, body.length >> 8, body.length & 0xff]);
  return Buffer.concat([Buffer.from([tag]), length, body]);
}

const seq = (...parts: Buffer[]) => der(0x30, ...parts);
const hex = (value: string) => Buffer.from(value, 'hex');

function utcTime(date: Date): Buffer {
  const text = date.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z';
  return der(0x17, Buffer.from(text, 'ascii'));
}

function name(commonName: string): Buffer {
  // SEQUENCE { SET { SEQUENCE { OID 2.5.4.3 (CN), UTF8String } } }
  return seq(
    der(0x31, seq(der(0x06, hex('550403')), der(0x0c, Buffer.from(commonName))))
  );
}

export function selfSignedCertificate(
  commonName = 'fake-iris.test'
): SelfSigned {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  // ecdsa-with-SHA256 (1.2.840.10045.4.3.2)
  const algorithm = seq(der(0x06, hex('2a8648ce3d040302')));
  const serial = crypto.randomBytes(8);
  serial[0] = (serial[0] & 0x7f) | 0x01; // 양수
  const day = 24 * 60 * 60 * 1000;
  const subject = name(commonName);

  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))), // version: v3
    der(0x02, serial),
    algorithm,
    subject, // issuer = subject (자체 서명)
    seq(
      utcTime(new Date(Date.now() - day)),
      utcTime(new Date(Date.now() + day))
    ),
    subject,
    publicKey.export({ type: 'spki', format: 'der' })
  );
  const signature = crypto.sign('sha256', tbs, privateKey);
  const certificate = seq(
    tbs,
    algorithm,
    der(0x03, Buffer.from([0]), signature)
  );

  const cert =
    '-----BEGIN CERTIFICATE-----\n' +
    (certificate.toString('base64').match(/.{1,64}/g) as string[]).join('\n') +
    '\n-----END CERTIFICATE-----\n';

  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert,
    fingerprint: new crypto.X509Certificate(cert).fingerprint256,
  };
}
