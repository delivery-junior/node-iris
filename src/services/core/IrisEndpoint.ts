/**
 * Iris 주소·토큰·TLS 지문을 HTTP/WebSocket 접속 설정으로 바꿉니다.
 *
 * - 주소: `host:port`(→ http/ws), `http://host:port`, `https://host:port`(→ https/wss).
 *   이전 버전과 같이 `ws://`·`wss://` 와 끝의 `/` 하나도 받습니다. 경로·계정 정보가 든 주소는 거절합니다.
 * - 토큰: `Authorization: Bearer` 헤더로만 보냅니다 (주소·쿼리에 넣지 않음).
 * - TLS 지문: 서버 인증서(leaf)의 SHA-256 지문이 같을 때만 연결합니다 (Iris-EX 의 자체 서명 인증서용).
 */

import https from 'https';
import net from 'net';
import tls from 'tls';

export interface IrisEndpointOptions {
  /**
   * Iris-EX 접속 토큰. 모든 HTTP 요청과 WebSocket 연결에 `Authorization: Bearer` 헤더로 보냅니다.
   * upstream Iris 는 토큰이 없으므로 지정하지 않습니다.
   */
  token?: string;
  /**
   * 서버 인증서의 SHA-256 지문 (`AB:CD:…` 또는 콜론 없는 16진수 64자, 대소문자 무관).
   * Iris-EX 의 `GET /ex/info` → `tls.fingerprint_sha256` 값입니다. `https://` 주소에서만 쓸 수 있고,
   * 지정하면 CA 검증 대신 이 지문과 같은 인증서만 받아들입니다 (다르면 연결 실패).
   * 지정하지 않으면 `https://` 는 일반 CA 검증을 합니다.
   */
  tlsFingerprint?: string;
}

/** 토큰 헤더와 TLS 설정 (HTTP·WebSocket 공통) */
export interface IrisTransport {
  /** 요청마다 붙일 헤더. 토큰이 있으면 `Authorization` 하나 */
  headers: Record<string, string>;
  /** 토큰을 보내는지 */
  hasToken: boolean;
  tls: {
    /** 고정한 인증서 지문 (`AB:CD:…` 형식). 없으면 일반 CA 검증 */
    fingerprint?: string;
    /** 지문을 확인한 연결만 내주는 에이전트. 지문이 없으면 undefined */
    agent?: https.Agent;
  };
}

export interface IrisEndpoint extends IrisTransport {
  /** `host:port` */
  address: string;
  /** https/wss 인지 */
  secure: boolean;
  /** 예: `http://127.0.0.1:3000` */
  httpBase: string;
  /** 예: `ws://127.0.0.1:3000/ws` */
  wsUrl: string;
}

/** Iris 가 401 을 돌려줬을 때 (WebSocket 연결). HTTP 요청은 `IrisApiError`(status 401)로 나옵니다 */
export class IrisAuthError extends Error {
  public readonly status = 401;

  constructor(hasToken: boolean) {
    super(unauthorizedMessage(hasToken));
    this.name = 'IrisAuthError';
  }
}

/** 401 응답을 설명하는 오류 메시지 (토큰 값은 넣지 않음) */
export function unauthorizedMessage(hasToken: boolean): string {
  return hasToken
    ? 'Iris token rejected (HTTP 401). Check the token option (IRIS_TOKEN) against the token of the Iris-EX daemon.'
    : 'Iris token missing (HTTP 401). This Iris requires a token (Iris-EX): set the token option (IRIS_TOKEN).';
}

/** 오류가 Iris 의 401 응답에서 나온 것인지 (`IrisAuthError`, `IrisApiError` status 401) */
export function isUnauthorizedError(error: unknown): boolean {
  return (error as { status?: unknown } | null)?.status === 401;
}

/** 주소 앞에 붙일 수 있는 스킴 → https(wss) 인지 */
const SCHEMES: ReadonlyArray<[prefix: string, secure: boolean]> = [
  ['http://', false],
  ['https://', true],
  ['ws://', false],
  ['wss://', true],
];
const HOST_PORT = /^[A-Za-z0-9.-]+:\d{1,5}$/;
const FINGERPRINT_HEX = /^[0-9A-F]{64}$/;
/** 지문 고정 연결의 TCP 접속 + TLS 핸드셰이크 제한 시간 (ms) */
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 10000;

/**
 * SHA-256 지문을 `AB:CD:…` (대문자, 콜론 구분) 형식으로 맞춥니다. 형식이 틀리면 예외.
 */
export function normalizeTlsFingerprint(value: string): string {
  const hex = String(value).replace(/[:\s]/g, '').toUpperCase();
  if (!FINGERPRINT_HEX.test(hex)) {
    throw new Error(
      'Iris tlsFingerprint must be a SHA-256 fingerprint: 64 hex digits, optionally separated by colons. ex) AB:CD:…'
    );
  }
  return (hex.match(/.{2}/g) as string[]).join(':');
}

/**
 * 지문이 같은 인증서의 연결만 내주는 https 에이전트.
 *
 * 자체 서명 인증서는 CA 검증을 통과할 수 없으므로 검증을 지문 비교로 **대체**합니다.
 * 연결은 에이전트가 직접 맺고, 핸드셰이크가 끝나 지문이 같은 것을 확인한 뒤에야 소켓을 요청에 넘깁니다.
 * 그 전에는 요청이 소켓을 갖지 못하므로 헤더(Authorization)·본문이 한 바이트도 나가지 않습니다.
 * 지문이 다르거나 인증서를 읽지 못하면 소켓을 끊고 오류를 냅니다 (검증 없이 이어 가는 경로 없음).
 */
export function createPinnedAgent(
  fingerprint: string,
  handshakeTimeoutMs: number = DEFAULT_HANDSHAKE_TIMEOUT_MS
): https.Agent {
  const expected = normalizeTlsFingerprint(fingerprint);
  const agent = new https.Agent({ keepAlive: true, maxSockets: 32 });

  agent.createConnection = (options, callback) => {
    const done = callback as (
      err: Error | null,
      socket?: tls.TLSSocket
    ) => void;
    const host = String(options.host);
    const socket = tls.connect({
      host,
      port: Number(options.port),
      // SNI 에 IP 주소는 넣을 수 없음
      servername: net.isIP(host) ? undefined : host,
      // CA 검증 대신 아래 secureConnect 에서 지문을 비교함. 비교를 통과하기 전에는 소켓을 넘기지 않음
      rejectUnauthorized: false,
    });

    // 성공이든 실패든 한 번만 불림: 여기서 세 리스너를 모두 떼어 냄
    const settle = (error: Error | null) => {
      socket.removeListener('error', fail);
      socket.removeListener('timeout', onTimeout);
      socket.removeListener('secureConnect', onSecureConnect);
      socket.setTimeout(0);
      if (error) {
        socket.destroy();
        done(error);
        return;
      }
      done(null, socket);
    };
    const fail = (error: Error) => {
      settle(error);
    };
    const onTimeout = () => {
      fail(
        new Error(
          `Iris TLS handshake timed out after ${handshakeTimeoutMs}ms (${host}:${options.port})`
        )
      );
    };
    const onSecureConnect = () => {
      const actual = socket.getPeerCertificate().fingerprint256;
      if (actual !== expected) {
        fail(
          new Error(
            `Iris TLS certificate fingerprint mismatch (${host}:${options.port}): expected ${expected}, got ${String(actual)}. ` +
              'Connection aborted before any request was sent. Compare with tls.fingerprint_sha256 of GET /ex/info on the daemon.'
          )
        );
        return;
      }
      settle(null);
    };

    socket.once('error', fail);
    socket.once('timeout', onTimeout);
    socket.once('secureConnect', onSecureConnect);
    socket.setTimeout(handshakeTimeoutMs);
    return undefined;
  };

  return agent;
}

/**
 * 토큰·지문 옵션을 헤더와 TLS 설정으로 바꿉니다. 주소를 직접 다루는 `IrisAPI` 가 씁니다.
 * @param secure 주소가 https(wss) 인지
 */
export function resolveIrisTransport(
  secure: boolean,
  options: IrisEndpointOptions = {}
): IrisTransport {
  const headers: Record<string, string> = {};
  const token = typeof options.token === 'string' ? options.token.trim() : '';
  if (token) {
    // 헤더에 넣을 수 없는 문자(줄바꿈 등). 오류 메시지에 토큰 값은 넣지 않음
    if (/[^\x21-\x7e]/.test(token)) {
      throw new Error(
        'Iris token must be printable ASCII without spaces or line breaks'
      );
    }
    headers.Authorization = `Bearer ${token}`;
  }

  const transport: IrisTransport = {
    headers,
    hasToken: token !== '',
    tls: {},
  };

  const pin =
    typeof options.tlsFingerprint === 'string'
      ? options.tlsFingerprint.trim()
      : '';
  if (pin) {
    const fingerprint = normalizeTlsFingerprint(pin);
    if (!secure) {
      throw new Error(
        'Iris tlsFingerprint can only be used with an https:// address (plain http has no certificate to check)'
      );
    }
    transport.tls = { fingerprint, agent: createPinnedAgent(fingerprint) };
  }

  return transport;
}

/**
 * 사용자가 준 Iris 주소와 옵션을 접속 설정으로 바꿉니다. 형식이 틀리면 예외.
 */
export function resolveIrisEndpoint(
  address: string,
  options: IrisEndpointOptions = {}
): IrisEndpoint {
  // 스킴(있으면)과 끝의 `/` 하나를 떼어 낸 나머지가 host:port 여야 함
  let hostPort = String(address).trim();
  let secure = false;
  const lower = hostPort.toLowerCase();
  for (const [prefix, prefixSecure] of SCHEMES) {
    if (lower.startsWith(prefix)) {
      hostPort = hostPort.slice(prefix.length);
      secure = prefixSecure;
      break;
    }
  }
  if (hostPort.endsWith('/')) hostPort = hostPort.slice(0, -1);

  if (!HOST_PORT.test(hostPort)) {
    throw new Error(
      'Iris endpoint Address must be in IP:PORT format. ex) 127.0.0.1:3000 ' +
        '(optionally prefixed with http:// or https://; no path or credentials)'
    );
  }

  return {
    address: hostPort,
    secure,
    httpBase: `${secure ? 'https' : 'http'}://${hostPort}`,
    wsUrl: `${secure ? 'wss' : 'ws'}://${hostPort}/ws`,
    ...resolveIrisTransport(secure, options),
  };
}
