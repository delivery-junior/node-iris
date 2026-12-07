/**
 * TypeScript port of iris.bot._internal.iris
 *
 * irispy-client 의 IrisAPI(reply / reply_media / decrypt / query / get_info /
 * get_aot)를 그대로 옮기고, Iris HTTP API(openapi.json)가 제공하는 조회
 * 엔드포인트(방·멤버·사용자·채팅 로그)를 추가로 감쌉니다.
 */

import type {
  IIrisAPI,
  IrisChatFrame,
  IrisConfigName,
  IrisConfigRequest,
  IrisChatMessagesOptions,
  IrisChatMessagesPage,
  IrisDeletedChat,
  IrisFileInput,
  IrisFileKind,
  IrisMediaData,
  IrisMediaInput,
  IrisMember,
  IrisQueryRequest,
  IrisReaction,
  IrisReplyOptions,
  IrisReplyResult,
  IrisReplyStatus,
  IrisRoomInfo,
  IrisRoomLink,
  IrisRoomSummary,
  IrisSearchHit,
  IrisSearchOptions,
  IrisSendHealth,
  IrisSendPathInfo,
  IrisServerConfig,
  IrisServerInfo,
  IrisUserProfile,
  ResolveUserNameOptions,
} from '@/types';
import { parseIrisJson, trimTrailingSlashes } from '@/utils';
import { Logger } from '@/utils/logger';
import axios, { AxiosInstance } from 'axios';
import { promises as fs } from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import {
  IrisEndpointOptions,
  resolveIrisTransport,
  unauthorizedMessage,
} from './IrisEndpoint';

export interface IrisRequest {
  raw: Record<string, any>;
  room: string;
  sender: string;
}

export interface IrisAPIOptions extends IrisEndpointOptions {
  /** HTTP 요청 타임아웃 (ms). 기본 30000 */
  timeout?: number;
  /** 방 멤버 목록 캐시 유지 시간 (ms). 0 이면 캐시하지 않음. 기본 30000 */
  memberCacheTtlMs?: number;
}

/**
 * Iris 가 오류를 돌려줬을 때 던지는 예외.
 * HTTP 상태가 2xx 가 아니거나, 200 이면서 `{ success: false }` 인 경우 모두 포함합니다.
 */
export class IrisApiError extends Error {
  public readonly status: number;
  public readonly endpoint: string;
  public readonly body?: any;

  constructor(message: string, status: number, endpoint: string, body?: any) {
    super(message);
    this.name = 'IrisApiError';
    this.status = status;
    this.endpoint = endpoint;
    this.body = body;
  }
}

/**
 * `confirm: true` 로 보낸 답장이 방에 나가지 않았을 때 던지는 예외.
 * - `failed`: Iris-EX 가 보내다 실패했다고 알림 (`reason` 에 이유)
 * - `timeout`: 시간 안에 확인되지 않음. **나중에 나갈 수도 있으므로** 그대로 다시 보내면 두 번 갈 수 있습니다.
 *   `requestId` 로 `getReplyStatus()` 를 다시 조회할 수 있습니다
 */
export class IrisReplyError extends Error {
  public readonly state: 'failed' | 'timeout';
  /** Iris-EX 가 알려 준 이유 (`error` 필드). 없으면 null */
  public readonly reason: string | null;
  /** `/reply` 응답의 `ex_request_id` */
  public readonly requestId: string;
  /** 마지막으로 받은 `GET /ex/reply/{id}` 응답 */
  public readonly replyStatus: IrisReplyStatus | null;

  constructor(
    state: 'failed' | 'timeout',
    reason: string | null,
    requestId: string,
    replyStatus: IrisReplyStatus | null = null
  ) {
    super(
      `Iris reply ${state === 'failed' ? 'failed' : 'not confirmed (timeout)'}` +
        `${reason ? `: ${reason}` : ''} (request ${requestId})`
    );
    this.name = 'IrisReplyError';
    this.state = state;
    this.reason = reason;
    this.requestId = requestId;
    this.replyStatus = replyStatus;
  }
}

/** `confirm: true` 의 기본 대기 시간 (ms) */
const DEFAULT_CONFIRM_TIMEOUT_MS = 15000;
/** 결과 조회 간격 기본값·최솟값 (ms) */
const DEFAULT_CONFIRM_POLL_MS = 500;
const MIN_CONFIRM_POLL_MS = 100;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 유한한 양수면 그 값, 아니면 기본값 */
function positiveOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

interface RequestOptions {
  body?: any;
  /** 이미 직렬화된 JSON 본문 (body 대신 사용) */
  rawBody?: string;
  params?: Record<string, any>;
  /** true 면 `{ success: false }` 응답을 예외로 바꾸지 않고 그대로 돌려줌 */
  allowUnsuccessful?: boolean;
}

interface MemberCacheEntry {
  at: number;
  members: IrisMember[];
  byId: Map<string, IrisMember>;
}

type IdLike = string | number | bigint;

const NOT_FOUND_PATTERN = /not found|not a deleted/i;

function idOf(value: IdLike): string {
  return typeof value === 'string' ? value.trim() : String(value);
}

function strOrNull(value: any): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value);
  return s === '' ? null : s;
}

/** 이름으로 쓸 수 있는 값이면 다듬어서, 아니면 null */
function usableName(value: any): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export class IrisAPI implements IIrisAPI {
  private httpClient: AxiosInstance;
  private irisEndpoint: string;
  private logger: Logger = new Logger('IrisAPI');
  private memberCacheTtlMs: number;
  private memberCache = new Map<string, MemberCacheEntry>();
  private memberInflight = new Map<string, Promise<MemberCacheEntry>>();
  /** 구버전 Iris 에 없는 엔드포인트는 한 번 404 를 받으면 다시 부르지 않음 */
  private unsupported = new Set<string>();
  /** 토큰을 보내는지 (401 메시지와 오류 객체 정리에 씀) */
  private hasToken: boolean;

  constructor(irisEndpoint: string, options: IrisAPIOptions = {}) {
    this.irisEndpoint = trimTrailingSlashes(irisEndpoint);
    this.memberCacheTtlMs = options.memberCacheTtlMs ?? 30000;
    // 토큰(Authorization 헤더)과 인증서 지문 고정 (Iris-EX). 둘 다 없으면 이전과 같음
    const transport = resolveIrisTransport(
      /^https:\/\//i.test(this.irisEndpoint),
      options
    );
    this.hasToken = transport.hasToken;
    // Semgrep rules_lgpl_javascript_ssrf_rule-node-ssrf 오탐: 봇을 만드는 개발자가 설정한 Iris 주소로만 요청
    this.httpClient = axios.create({
      baseURL: this.irisEndpoint, // nosemgrep
      timeout: options.timeout ?? 30000,
      headers: {
        'Content-Type': 'application/json',
        ...transport.headers,
      },
      // 연결 재사용: 메시지마다 새 TCP 연결을 맺지 않도록 함
      httpAgent: new http.Agent({ keepAlive: true, maxSockets: 32 }),
      // 지문을 고정했으면 지문을 확인한 연결만 내주는 에이전트를 씀
      httpsAgent:
        transport.tls.agent ??
        new https.Agent({ keepAlive: true, maxSockets: 32 }),
      // 이미지·파일(base64)은 본문이 크므로 제한을 풀어 둠
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      // 큰 정수(user_id 등)가 깨지지 않도록 본문을 직접 파싱함
      responseType: 'text',
      transformResponse: [(data) => data],
      // 오류 응답의 message 를 읽기 위해 상태 코드는 직접 확인함
      validateStatus: () => true,
      // 토큰을 보낼 때는 리디렉션을 따르지 않음 (Authorization 헤더가 다른 주소로 넘어가지 않게).
      // Iris 는 API 를 리디렉션하지 않으며, 토큰이 없으면 이전과 같이 axios 기본값을 씀
      ...(transport.hasToken ? { maxRedirects: 0 } : {}),
    });
  }

  // ---------------------------------------------------------------------
  // 공통 요청 처리
  // ---------------------------------------------------------------------

  private async request<T = any>(
    method: 'GET' | 'POST' | 'DELETE',
    endpoint: string,
    options: RequestOptions = {}
  ): Promise<T> {
    const response = await this.httpClient
      .request({
        method,
        url: endpoint,
        params: options.params,
        data:
          options.rawBody !== undefined
            ? options.rawBody
            : options.body === undefined
              ? undefined
              : JSON.stringify(this.sanitizeForJSON(options.body)),
      })
      .catch((error) => {
        // 연결 실패 오류(AxiosError)에는 요청 설정(Authorization 헤더)이 딸려 있음.
        // 오류를 그대로 출력해도 토큰이 드러나지 않게 떼어 냄 (메시지·code 는 그대로)
        if (this.hasToken) {
          delete error.config;
          delete error.request;
        }
        throw error;
      });

    // Iris-EX: 토큰이 없거나 틀림
    if (response.status === 401) {
      throw new IrisApiError(unauthorizedMessage(this.hasToken), 401, endpoint);
    }

    const text =
      typeof response.data === 'string'
        ? response.data
        : response.data === undefined || response.data === null
          ? ''
          : String(response.data);

    let data: any;
    try {
      data = text.trim() === '' ? null : parseIrisJson(text);
    } catch {
      if (response.status < 200 || response.status >= 300) {
        throw new IrisApiError(
          `Iris error: HTTP ${response.status} (${method} ${endpoint})`,
          response.status,
          endpoint
        );
      }
      throw new IrisApiError(
        `Iris response JSON parsing error: ${text.slice(0, 200)}`,
        response.status,
        endpoint
      );
    }

    if (response.status < 200 || response.status >= 300) {
      throw new IrisApiError(
        `Iris error: ${data?.message || data?.error || `HTTP ${response.status}`}`,
        response.status,
        endpoint,
        data
      );
    }

    if (
      !options.allowUnsuccessful &&
      data !== null &&
      typeof data === 'object' &&
      data.success === false
    ) {
      throw new IrisApiError(
        `Iris error: ${data.message || 'Unknown error'}`,
        response.status,
        endpoint,
        data
      );
    }

    return data as T;
  }

  /** `{ payload, error }` 응답에서 payload 만 꺼냄 */
  private async getPayload<T = any>(
    endpoint: string,
    params?: Record<string, any>
  ): Promise<T | null> {
    const data = await this.request<any>('GET', endpoint, { params });
    if (data === null || typeof data !== 'object') return null;
    if (
      (data.payload === null || data.payload === undefined) &&
      typeof data.error === 'string' &&
      data.error
    ) {
      throw new IrisApiError(`Iris error: ${data.error}`, 200, endpoint, data);
    }
    return (data.payload ?? null) as T | null;
  }

  /**
   * "찾지 못함"은 null 로, 구버전 Iris 에 없는 엔드포인트(404)는 표시해 두고 null 로 돌려줌.
   * 그 밖의 오류는 그대로 던집니다.
   */
  private async optional<T>(
    feature: string,
    run: () => Promise<T | null>
  ): Promise<T | null> {
    if (this.unsupported.has(feature)) return null;
    try {
      return await run();
    } catch (error) {
      if (error instanceof IrisApiError) {
        if (error.status === 404) {
          this.unsupported.add(feature);
          this.logger.debug(
            `Iris endpoint not available (${feature}); falling back`
          );
          return null;
        }
        if (NOT_FOUND_PATTERN.test(error.message)) return null;
      }
      throw error;
    }
  }

  /**
   * BigInt 값을 문자열로 변환하여 JSON 직렬화 문제를 해결
   */
  private sanitizeForJSON(value: any): any {
    if (typeof value === 'bigint') {
      return value.toString();
    }

    if (Array.isArray(value)) {
      return value.map((item) => this.sanitizeForJSON(item));
    }

    if (value !== null && typeof value === 'object') {
      const sanitized: any = {};
      for (const [key, val] of Object.entries(value)) {
        sanitized[key] = this.sanitizeForJSON(val);
      }
      return sanitized;
    }

    return value;
  }

  // ---------------------------------------------------------------------
  // irispy-client 와 같은 메서드
  // ---------------------------------------------------------------------

  /**
   * 텍스트 답장. `threadId` 를 주면 해당 스레드에 답장합니다.
   *
   * Iris 의 응답("Enqueued")은 큐에 넣었다는 뜻일 뿐 방에 나갔다는 뜻이 아닙니다.
   * `options.confirm: true` 면 Iris-EX 의 `GET /ex/reply/{id}` 로 확인한 결과(`IrisReplyResult`)를 돌려주고,
   * 실패하면 `IrisReplyError` 를 던집니다. 이미지·파일 답장도 마지막 인자로 같은 옵션을 받습니다.
   */
  async reply(
    roomId: IdLike,
    message: string,
    threadId?: IdLike | null,
    options?: IrisReplyOptions
  ): Promise<any> {
    try {
      const requestData: Record<string, any> = {
        type: 'text',
        room: idOf(roomId),
        data: String(message),
      };
      if (threadId !== undefined && threadId !== null && threadId !== '') {
        requestData.threadId = idOf(threadId);
      }

      const res = await this.request('POST', '/reply', { body: requestData });
      return await this.confirmReply(res, options);
    } catch (error) {
      this.logger.error('Reply failed:', error);
      throw error;
    }
  }

  /**
   * 이미지 답장. Buffer, http(s) 주소, 파일 경로를 섞어서 넘길 수 있습니다.
   * 변환에 실패한 항목은 건너뛰고(irispy-client 와 동일) 남은 것만 보냅니다.
   */
  async replyMedia(
    roomId: IdLike,
    files: IrisMediaInput | IrisMediaInput[],
    threadId?: IdLike | null,
    options?: IrisReplyOptions
  ): Promise<any> {
    try {
      const list = Array.isArray(files) ? files : [files];
      const data: Array<string | Record<string, string>> = [];

      for (const file of list) {
        try {
          if (this.isNamedImage(file)) {
            // 이름을 붙인 이미지: { name, b64[, mime] }
            const item: Record<string, string> = {
              name: file.name,
              b64: await this.toBase64(file.data),
            };
            if (file.mime) item.mime = file.mime;
            data.push(item);
          } else {
            data.push(await this.toBase64(file));
          }
        } catch (error) {
          this.logger.error('Failed to prepare media item:', error);
        }
      }

      if (data.length === 0) {
        this.logger.error(
          'Reply media failed. please check the image sending request part.'
        );
        return;
      }

      // 이름 없는 한 장은 예전과 같이 `image`, 그 밖에는 `image_multiple`
      const single = data.length === 1 && typeof data[0] === 'string';
      const requestData: Record<string, any> = {
        type: single ? 'image' : 'image_multiple',
        room: idOf(roomId),
        data: single ? data[0] : data,
      };
      if (threadId !== undefined && threadId !== null && threadId !== '') {
        requestData.threadId = idOf(threadId);
      }

      const res = await this.request('POST', '/reply', { body: requestData });
      return await this.confirmReply(res, options);
    } catch (error) {
      this.logger.error('Reply media failed:', error);
      throw error;
    }
  }

  /**
   * Reply with images from URLs - automatically downloads and converts to base64
   * 하나라도 내려받지 못하면 보내지 않고 예외를 던집니다.
   */
  async replyImageUrls(
    roomId: IdLike,
    imageUrls: string[],
    threadId?: IdLike | null,
    options?: IrisReplyOptions
  ): Promise<any> {
    try {
      if (imageUrls.length === 0) {
        this.logger.error('No image URLs provided');
        return;
      }

      this.logger.debug(`Downloading ${imageUrls.length} images from URLs`);
      const buffers = await Promise.all(
        imageUrls.map((url) => this.downloadImage(url))
      );

      const result = await this.replyMedia(roomId, buffers, threadId, options);
      this.logger.debug(
        `Successfully sent ${buffers.length} images to room ${idOf(roomId)}`
      );
      return result;
    } catch (error) {
      this.logger.error('Reply image URLs failed:', error);
      throw error;
    }
  }

  /**
   * Reply with a single image from URL
   */
  async replyImageUrl(
    roomId: IdLike,
    imageUrl: string,
    threadId?: IdLike | null,
    options?: IrisReplyOptions
  ): Promise<any> {
    return this.replyImageUrls(roomId, [imageUrl], threadId, options);
  }

  /**
   * 동영상·음성·일반 파일 답장 (Iris `media` / `video` / `audio` / `file`).
   * 한 번에 하나만 보낼 수 있습니다.
   */
  async replyFile(
    roomId: IdLike,
    file: IrisFileInput,
    kind: IrisFileKind = 'media',
    threadId?: IdLike | null,
    options?: IrisReplyOptions
  ): Promise<any> {
    try {
      const b64 = await this.toBase64(file.data);
      const item: Record<string, any> = { name: file.name, b64 };
      if (file.mime) item.mime = file.mime;

      const requestData: Record<string, any> = {
        type: kind,
        room: idOf(roomId),
        data: item,
      };
      if (threadId !== undefined && threadId !== null && threadId !== '') {
        requestData.threadId = idOf(threadId);
      }

      const res = await this.request('POST', '/reply', { body: requestData });
      return await this.confirmReply(res, options);
    } catch (error) {
      this.logger.error('Reply file failed:', error);
      throw error;
    }
  }

  // ---------------------------------------------------------------------
  // 보낸 결과 확인 (Iris-EX)
  // ---------------------------------------------------------------------

  /**
   * `/reply` 응답을 `options.confirm` 에 따라 그대로 돌려주거나, 방에 나갔는지 확인한 결과로 바꿈.
   * Iris 는 큐에 넣기만 하고 "Enqueued" 로 답하므로, 그 응답만으로는 실제로 나갔는지 알 수 없습니다.
   */
  private async confirmReply(
    res: any,
    options?: IrisReplyOptions
  ): Promise<any> {
    if (!options?.confirm) return res;
    const base: Record<string, any> =
      res !== null && typeof res === 'object' ? res : {};
    const requestId = base.ex_request_id;
    // upstream Iris·구버전 Iris-EX: 요청 ID 가 없으므로 확인할 수 없음
    if (typeof requestId !== 'string' || requestId === '') {
      return { ...base, confirmed: 'unsupported' } as IrisReplyResult;
    }

    const timeoutMs = positiveOr(options.timeoutMs, DEFAULT_CONFIRM_TIMEOUT_MS);
    const intervalMs = Math.max(
      MIN_CONFIRM_POLL_MS,
      positiveOr(options.pollIntervalMs, DEFAULT_CONFIRM_POLL_MS)
    );
    const deadline = Date.now() + timeoutMs;

    let status: IrisReplyStatus | null;
    for (;;) {
      await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
      status = await this.getReplyStatus(requestId);
      if (status === null) {
        // 404: 데몬이 다시 떴거나 기록이 지워져 서버가 이 요청을 모름
        return { ...base, confirmed: 'unknown' } as IrisReplyResult;
      }
      if (status.state !== 'pending' || Date.now() >= deadline) break;
    }

    switch (status.state) {
      case 'delivered':
        return {
          ...base,
          confirmed: 'delivered',
          logId: status.log_id ?? null,
          replyStatus: status,
        } as IrisReplyResult;
      case 'failed':
        throw new IrisReplyError(
          'failed',
          status.error ?? null,
          requestId,
          status
        );
      case 'pending':
      case 'timeout': {
        if (options.throwOnTimeout !== false) {
          throw new IrisReplyError(
            'timeout',
            status.error ??
              (status.state === 'pending'
                ? `still pending after ${timeoutMs}ms`
                : null),
            requestId,
            status
          );
        }
        return {
          ...base,
          confirmed: 'timeout',
          replyStatus: status,
        } as IrisReplyResult;
      }
      default:
        // 이 버전이 모르는 상태
        return {
          ...base,
          confirmed: 'unknown',
          replyStatus: status,
        } as IrisReplyResult;
    }
  }

  /**
   * 보낸 결과 조회 (Iris-EX `GET /ex/reply/{id}`). `id` 는 `/reply` 응답의 `ex_request_id`.
   * 서버가 모르는 ID(404: 잘못된 ID, 결과가 난 지 10분 지남, 데몬이 다시 뜸, upstream Iris)면 null.
   * `timeout` 은 최종 결과가 아닙니다 — 나중에 나가면 `delivered`(`late: true`)로 바뀝니다.
   */
  async getReplyStatus(id: string): Promise<IrisReplyStatus | null> {
    try {
      const data = await this.request<any>(
        'GET',
        `/ex/reply/${encodeURIComponent(id)}`,
        { allowUnsuccessful: true }
      );
      return data !== null &&
        typeof data === 'object' &&
        typeof data.state === 'string'
        ? (data as IrisReplyStatus)
        : null;
    } catch (error) {
      if (error instanceof IrisApiError && error.status === 404) return null;
      throw error;
    }
  }

  /**
   * 보내는 길(텍스트·미디어)의 상태 (Iris-EX `/ex/info` 의 `send`).
   * 확인된 전송 없이 timeout·failed 가 이어지면 `degraded` 입니다 — 프로세스는 살아 있는데
   * 메시지가 나가지 않는 상태를 잡는 용도. upstream Iris·구버전 Iris-EX 면
   * `{ supported: false, status: 'unknown' }`. 오류는 `getServerInfo()` 와 같이 던집니다.
   */
  async getSendHealth(): Promise<IrisSendHealth> {
    const info = await this.getServerInfo();
    const send =
      info?.send !== null && typeof info?.send === 'object' ? info.send : null;
    const path = (value: unknown): IrisSendPathInfo | null =>
      value !== null &&
      typeof value === 'object' &&
      typeof (value as IrisSendPathInfo).status === 'string'
        ? (value as IrisSendPathInfo)
        : null;
    const text = path(send?.text);
    const media = path(send?.media);
    if (!send || (!text && !media)) {
      return {
        supported: false,
        status: 'unknown',
        text: null,
        media: null,
        send,
      };
    }
    const degraded = [text, media].some((p) => p?.status === 'degraded');
    return {
      supported: true,
      status: degraded ? 'degraded' : 'ok',
      text,
      media,
      send,
    };
  }

  async decrypt(
    enc: number,
    b64Ciphertext: string,
    userId?: IdLike | null
  ): Promise<string | null> {
    try {
      const requestData: Record<string, any> = {
        enc,
        b64_ciphertext: b64Ciphertext,
      };
      // 생략하면 Iris 가 봇 ID 를 사용함
      if (userId !== undefined && userId !== null && userId !== '') {
        requestData.user_id = idOf(userId);
      }

      const result = await this.request<any>('POST', '/decrypt', {
        body: requestData,
      });
      return result?.plain_text ?? null;
    } catch (error) {
      this.logger.error('Decrypt failed:', error);
      throw error;
    }
  }

  /**
   * KakaoTalk DB 조회. SQL 오류가 나면 irispy-client 와 같이 빈 배열을 돌려주되
   * 원인을 경고 로그로 남깁니다.
   *
   * 암호화된 열(nickname, message 등)을 평문으로 받으려면 `enc`(또는 `v`,
   * `user_id`) 열을 함께 SELECT 해야 합니다.
   */
  async query(query: string, bind: any[] = []): Promise<any[]> {
    try {
      const result = await this.queryRaw(query, bind);
      if (result.error) {
        this.logger.warn(`Query returned an error: ${result.error}`);
      }
      return result.data;
    } catch (error) {
      this.logger.error('Query failed:', error);
      throw error;
    }
  }

  private async queryRaw(
    query: string,
    bind: any[] = []
  ): Promise<{ data: any[]; error: string | null }> {
    const result = await this.request<any>('POST', '/query', {
      body: { query, bind },
    });
    return {
      data: Array.isArray(result?.data) ? result.data : [],
      error: typeof result?.error === 'string' ? result.error : null,
    };
  }

  /**
   * 여러 조회를 요청 한 번으로 실행. 결과는 넘긴 순서대로 돌아옵니다.
   */
  async queryMany(queries: IrisQueryRequest[]): Promise<any[][]> {
    try {
      if (queries.length === 0) return [];
      const result = await this.request<any>('POST', '/query', {
        body: {
          queries: queries.map((q) => ({ query: q.query, bind: q.bind ?? [] })),
        },
      });
      if (result?.error) {
        this.logger.warn(`Query returned an error: ${result.error}`);
      }
      const data = Array.isArray(result?.data) ? result.data : [];
      return queries.map((_, index) =>
        Array.isArray(data[index]) ? data[index] : []
      );
    } catch (error) {
      this.logger.error('Query failed:', error);
      throw error;
    }
  }

  async getInfo(): Promise<any> {
    try {
      return await this.request('GET', '/config');
    } catch (error) {
      this.logger.error('Get info failed:', error);
      throw error;
    }
  }

  /**
   * Iris-EX 서버 정보 (`GET /ex/info`: 버전, 인증·TLS 상태, 실시간 감지 방식).
   * 이 엔드포인트가 없는 서버(upstream Iris)면 null: 404, 토큰 없이 받은 401,
   * 또는 2xx 인데 `/ex/info` 모양(`name` 이 있는 객체)이 아닌 응답.
   * 그 밖의 오류(보낸 토큰이 거절된 401, 다른 4xx·5xx, 연결 실패)는 예외로 던집니다.
   */
  async getServerInfo(): Promise<IrisServerInfo | null> {
    try {
      const data = await this.request<any>('GET', '/ex/info', {
        allowUnsuccessful: true,
      });
      return data !== null &&
        typeof data === 'object' &&
        typeof data.name === 'string'
        ? (data as IrisServerInfo)
        : null;
    } catch (error) {
      if (error instanceof IrisApiError) {
        const { status } = error;
        const notIrisEx =
          status === 404 ||
          (status === 401 && !this.hasToken) ||
          // 2xx 인데 JSON 이 아님
          (status >= 200 && status < 300);
        if (notIrisEx) return null;
      }
      throw error;
    }
  }

  /** Iris 설정 조회 (`getInfo()` 와 같은 응답, 타입만 붙임) */
  async getConfig(): Promise<IrisServerConfig> {
    return this.request<IrisServerConfig>('GET', '/config');
  }

  /**
   * Iris 설정 변경 (`POST /config/{name}`).
   * 실행 중인 Iris 의 동작이 바로 바뀌므로 주의해서 사용하세요.
   *
   * @example
   * await api.setConfig('extension', { enable: true }); // 이벤트에 extension 포함
   * await api.setConfig('types', { types: ['text', 'photo', 'feed'] });
   * await api.setConfig('sendrate', { rate: 50 });
   */
  async setConfig(
    name: IrisConfigName,
    value: IrisConfigRequest
  ): Promise<any> {
    try {
      return await this.request('POST', `/config/${encodeURIComponent(name)}`, {
        body: value,
      });
    } catch (error) {
      this.logger.error(`Set config (${name}) failed:`, error);
      throw error;
    }
  }

  async getAot(): Promise<any> {
    try {
      // 토큰을 못 얻으면 { success: false, aot: null } 이 그대로 돌아옴
      return await this.request('GET', '/aot', { allowUnsuccessful: true });
    } catch (error) {
      this.logger.error('Get AOT failed:', error);
      throw error;
    }
  }

  // ---------------------------------------------------------------------
  // 방
  // ---------------------------------------------------------------------

  /** 최근 채팅방 목록 (최신순, 최대 100) */
  async getRooms(limit?: number): Promise<IrisRoomSummary[]> {
    const data = await this.request<any>('GET', '/rooms', {
      params: limit ? { limit } : undefined,
    });
    const rooms = Array.isArray(data?.rooms) ? data.rooms : [];
    return rooms.map((room: any) => ({
      id: String(room.id),
      name: strOrNull(room.name),
      updatedAt: strOrNull(room.updated_at),
    }));
  }

  /** 방 정보. 없는 방이면 null */
  async getRoom(roomId: IdLike): Promise<IrisRoomInfo | null> {
    return this.optional('room', async () => {
      const payload = await this.getPayload<any>(`/room/${idOf(roomId)}`);
      if (!payload || payload.id === undefined || payload.id === null) {
        return null;
      }

      let activeMemberIds: string[] = [];
      const rawIds = payload.active_member_ids;
      try {
        const parsed =
          typeof rawIds === 'string' ? parseIrisJson(rawIds) : rawIds;
        if (Array.isArray(parsed)) activeMemberIds = parsed.map(String);
      } catch {
        // 형식이 달라도 방 정보 자체는 돌려줌
      }

      return {
        id: String(payload.id),
        name: strOrNull(payload.name),
        linkId: strOrNull(payload.link_id),
        isOpenChat: strOrNull(payload.link_id) !== null,
        type: payload.type ?? null,
        activeMemberIds,
        lastUpdatedAt: strOrNull(payload.last_updated_at),
        raw: payload,
      };
    });
  }

  /** 방 이름. 없으면 null */
  async getRoomName(roomId: IdLike): Promise<string | null> {
    return this.optional('roomName', async () => {
      const payload = await this.getPayload<any>(`/room/name/${idOf(roomId)}`);
      return usableName(payload?.name);
    });
  }

  /**
   * 방 멤버 목록 (오픈채팅은 방별 닉네임). 봇 자신은 포함되지 않습니다.
   * 짧은 시간 캐시하므로 최신 값이 꼭 필요하면 `{ refresh: true }` 를 넘기세요.
   */
  async getRoomMembers(
    roomId: IdLike,
    options: { refresh?: boolean } = {}
  ): Promise<IrisMember[]> {
    const entry = await this.loadRoomMembers(idOf(roomId), !!options.refresh);
    return entry ? entry.members : [];
  }

  /** 방 멤버 한 명. 방에 없으면 null */
  async getRoomMember(
    roomId: IdLike,
    userId: IdLike,
    options: { refresh?: boolean } = {}
  ): Promise<IrisMember | null> {
    const entry = await this.loadRoomMembers(idOf(roomId), !!options.refresh);
    return entry?.byId.get(idOf(userId)) ?? null;
  }

  /** 방 멤버 캐시 비우기 (roomId 를 생략하면 전체) */
  invalidateRoomMembers(roomId?: IdLike): void {
    if (roomId === undefined) {
      this.memberCache.clear();
    } else {
      this.memberCache.delete(idOf(roomId));
    }
  }

  private cachedMember(roomId: string, userId: string): IrisMember | null {
    const entry = this.memberCache.get(roomId);
    if (!entry || Date.now() - entry.at > this.memberCacheTtlMs) return null;
    return entry.byId.get(userId) ?? null;
  }

  private async loadRoomMembers(
    roomId: string,
    refresh: boolean
  ): Promise<MemberCacheEntry | null> {
    if (this.unsupported.has('roomMembers')) return null;

    if (!refresh) {
      const cached = this.memberCache.get(roomId);
      if (cached && Date.now() - cached.at <= this.memberCacheTtlMs) {
        return cached;
      }
    }

    // 같은 방을 동시에 여러 번 묻더라도 요청은 한 번만 보냄
    const pending = this.memberInflight.get(roomId);
    if (pending) return pending;

    const task = (async (): Promise<MemberCacheEntry> => {
      const payload = await this.getPayload<any>(`/room/${roomId}/members`);
      const rows = Array.isArray(payload?.members) ? payload.members : [];
      const members: IrisMember[] = [];
      const byId = new Map<string, IrisMember>();

      for (const row of rows) {
        if (!row || row.user_id === undefined || row.user_id === null) continue;
        const member: IrisMember = {
          userId: String(row.user_id),
          nickname: usableName(row.nickname),
          profileImageUrl: strOrNull(row.profile_image_url),
          raw: row,
        };
        if (row.privilege !== undefined && row.privilege !== null) {
          member.privilege = Number(row.privilege);
        }
        members.push(member);
        byId.set(member.userId, member);
      }

      const entry: MemberCacheEntry = { at: Date.now(), members, byId };
      if (this.memberCacheTtlMs > 0) {
        // 방이 아주 많은 봇에서 캐시가 끝없이 커지지 않도록 오래된 것부터 버림
        if (this.memberCache.size >= 500 && !this.memberCache.has(roomId)) {
          const oldest = this.memberCache.keys().next().value;
          if (oldest !== undefined) this.memberCache.delete(oldest);
        }
        this.memberCache.set(roomId, entry);
      }
      return entry;
    })();

    this.memberInflight.set(roomId, task);
    let entry: MemberCacheEntry | null;
    try {
      entry = await task;
    } catch (error) {
      if (!(error instanceof IrisApiError && error.status === 404)) throw error;
      this.unsupported.add('roomMembers');
      entry = null;
    } finally {
      this.memberInflight.delete(roomId);
    }
    return entry;
  }

  /** 방의 오픈링크 정보. 오픈채팅이 아니면 null */
  async getRoomLinks(roomId: IdLike): Promise<IrisRoomLink | null> {
    return this.optional('roomLinks', async () => {
      const payload = await this.getPayload<any>(`/room/${idOf(roomId)}/links`);
      if (!payload || typeof payload !== 'object') return null;
      const link = Array.isArray(payload) ? payload[0] : payload;
      if (!link) return null;
      return {
        id: strOrNull(link.id),
        name: strOrNull(link.name),
        url: strOrNull(link.url),
        imageUrl: strOrNull(link.image_url),
        description: strOrNull(link.description),
        raw: link,
      };
    });
  }

  // ---------------------------------------------------------------------
  // 사용자
  // ---------------------------------------------------------------------

  /** 사용자 프로필. 찾지 못하면 null */
  async getUser(userId: IdLike): Promise<IrisUserProfile | null> {
    return this.optional('user', async () => {
      const payload = await this.getPayload<any>(`/user/${idOf(userId)}`);
      if (!payload) return null;
      const name = usableName(payload.name);
      const profileImageUrl = strOrNull(payload.profile_image_url);
      if (!name && !profileImageUrl) return null;
      return {
        id: String(payload.id ?? idOf(userId)),
        name,
        profileImageUrl,
        raw: payload,
      };
    });
  }

  /** 사용자 이름 (Iris `/user/name/{id}`). 찾지 못하면 null */
  async getUserName(userId: IdLike): Promise<string | null> {
    return this.optional('userName', async () => {
      const payload = await this.getPayload<any>(`/user/name/${idOf(userId)}`);
      return usableName(payload?.name);
    });
  }

  /**
   * 사용자 표시 이름을 찾습니다. 조회 순서:
   *
   * 1. 이미 받아 둔 방 멤버 목록 (추가 요청 없음)
   * 2. `/user/name/{id}`
   * 3. `/room/{roomId}/members` (roomId 를 준 경우)
   * 4. DB 직접 조회 — 이 엔드포인트들이 없는 구버전 Iris 용
   *
   * 어디에서도 찾지 못하면 null.
   */
  async resolveUserName(
    userId: IdLike,
    roomId?: IdLike | null,
    options: ResolveUserNameOptions = {}
  ): Promise<string | null> {
    const uid = idOf(userId);
    const rid =
      roomId === undefined || roomId === null || roomId === ''
        ? null
        : idOf(roomId);

    if (rid && !options.refresh) {
      const cached = this.cachedMember(rid, uid)?.nickname;
      if (cached) return cached;
    }

    try {
      const name = await this.getUserName(uid);
      if (name) return name;
    } catch (error) {
      this.logger.debug('User name lookup failed:', error);
    }

    if (rid) {
      try {
        const member = await this.getRoomMember(rid, uid, {
          refresh: options.refresh,
        });
        if (member?.nickname) return member.nickname;
      } catch (error) {
        this.logger.debug('Room member lookup failed:', error);
      }
    }

    return this.resolveUserNameFromDb(uid, rid);
  }

  /**
   * DB 직접 조회로 이름 찾기 (irispy-client 방식).
   * `enc` 열을 함께 읽어야 Iris 가 닉네임을 복호화해서 돌려줍니다.
   */
  private async resolveUserNameFromDb(
    userId: string,
    roomId: string | null
  ): Promise<string | null> {
    try {
      if (roomId) {
        const scoped = await this.query(
          'SELECT nickname, enc FROM db2.open_chat_member WHERE user_id = ? AND involved_chat_id = ?',
          [userId, roomId]
        );
        const name = usableName(scoped[0]?.nickname);
        if (name) return name;
      }

      const rows = await this.query(
        'SELECT nickname, enc FROM db2.open_chat_member WHERE user_id = ?',
        [userId]
      );
      const nickname = usableName(rows[0]?.nickname);
      if (nickname) return nickname;

      // 최신 카카오톡에는 friends 테이블이 없음 → 한 번 확인되면 다시 묻지 않음
      if (this.unsupported.has('friendsTable')) return null;
      const friends = await this.queryRaw(
        'SELECT name, enc FROM db2.friends WHERE id = ?',
        [userId]
      );
      if (friends.error && /no such table/i.test(friends.error)) {
        this.unsupported.add('friendsTable');
        return null;
      }
      return usableName(friends.data[0]?.name);
    } catch (error) {
      this.logger.debug('User name DB lookup failed:', error);
      return null;
    }
  }

  // ---------------------------------------------------------------------
  // 채팅 로그
  // ---------------------------------------------------------------------

  /** 로그 한 건. 없으면 null */
  async getChat(logId: IdLike): Promise<IrisChatFrame | null> {
    return this.optional('chat', async () => {
      const payload = await this.getPayload<any>(`/chat/${idOf(logId)}`);
      return this.asFrame(payload);
    });
  }

  /**
   * 같은 방에서 n번째 이전/다음 메시지. 없으면 null
   */
  async getAdjacentChat(
    logId: IdLike,
    direction: 'prev' | 'next',
    n: number = 1
  ): Promise<IrisChatFrame | null> {
    const count = Math.max(1, Math.floor(n));
    return this.optional('adjacentChat', async () => {
      const payload = await this.getPayload<any>(
        `/chat/${idOf(logId)}/${direction}/${count}`
      );
      // 문서는 배열, 실제 서버는 한 건을 돌려주므로 둘 다 받음
      const frame = Array.isArray(payload)
        ? payload[payload.length - 1]
        : payload;
      return this.asFrame(frame);
    });
  }

  /** 방 메시지 목록 (id 커서 페이지네이션) */
  async getChatMessages(
    roomId: IdLike,
    options: IrisChatMessagesOptions = {}
  ): Promise<IrisChatMessagesPage> {
    const params: Record<string, any> = {};
    if (options.limit) params.limit = options.limit;
    if (options.before !== undefined) params.before = idOf(options.before);
    if (options.after !== undefined) params.after = idOf(options.after);
    if (options.around !== undefined) params.around = idOf(options.around);
    if (options.userId !== undefined) params.user_id = idOf(options.userId);
    if (options.types?.length) params.types = options.types.join(',');
    if (options.fromCreatedAt !== undefined) {
      params.from_created_at = options.fromCreatedAt;
    }
    if (options.toCreatedAt !== undefined) {
      params.to_created_at = options.toCreatedAt;
    }

    const payload = await this.getPayload<any>(
      `/chat/${idOf(roomId)}/messages`,
      params
    );
    const items = Array.isArray(payload?.items) ? payload.items : [];
    return {
      items: items
        .map((item: any) => this.asFrame(item))
        .filter(
          (frame: IrisChatFrame | null): frame is IrisChatFrame => !!frame
        ),
      nextCursor: strOrNull(payload?.next_cursor),
      hasMore: !!payload?.has_more,
    };
  }

  /** 삭제된 메시지 정보. 삭제된 메시지가 아니면 null */
  async getDeletedChat(logId: IdLike): Promise<IrisDeletedChat | null> {
    return this.optional('deletedChat', async () => {
      const payload = await this.getPayload<any>(
        `/chat/${idOf(logId)}/deleted`
      );
      if (!payload) return null;
      return {
        deleted: !!payload.deleted,
        who: payload.who ?? null,
        logId: strOrNull(payload.log_id),
        markerId: strOrNull(payload.marker_id),
        originalExists: !!payload.original_exists,
        original: this.asFrame(payload.original),
        raw: payload,
      };
    });
  }

  /** 메시지에 달린 리액션 */
  async getReactions(logId: IdLike): Promise<IrisReaction[]> {
    const result = await this.optional('reactions', async () => {
      const payload = await this.getPayload<any>(`/reactions/${idOf(logId)}`);
      return Array.isArray(payload?.reactions)
        ? (payload.reactions as IrisReaction[])
        : [];
    });
    return result ?? [];
  }

  /** 메시지 전문 검색 */
  async search(
    query: string,
    options: IrisSearchOptions = {}
  ): Promise<IrisSearchHit[]> {
    const body: Record<string, any> = { query };
    if (options.limit) body.limit = options.limit;
    if (options.types?.length) body.types = options.types;
    if (options.fromCreatedAt !== undefined) {
      body.from_created_at = options.fromCreatedAt;
    }
    if (options.toCreatedAt !== undefined) {
      body.to_created_at = options.toCreatedAt;
    }

    // room / user_id 는 64비트 정수라 JS number 로 옮기면 값이 바뀔 수 있으므로
    // 숫자 리터럴을 본문 문자열에 직접 붙임
    let rawBody = JSON.stringify(body);
    const bigIds: Array<[string, IdLike | undefined]> = [
      ['room', options.room],
      ['user_id', options.userId],
    ];
    for (const [key, value] of bigIds) {
      if (value === undefined || value === null) continue;
      const digits = idOf(value);
      if (!/^\d+$/.test(digits)) {
        throw new Error(`Invalid ${key}: ${digits}`);
      }
      rawBody = `${rawBody.slice(0, -1)},"${key}":${digits}}`;
    }

    const result = await this.request<any>('POST', '/search', { rawBody });
    if (result?.error) {
      this.logger.warn(`Search returned an error: ${result.error}`);
    }
    const hits = Array.isArray(result?.hits) ? result.hits : [];
    return hits.map((hit: any) => ({ ...hit, id: String(hit.id) }));
  }

  /** Iris 데몬 상태 */
  async getProcessStatus(): Promise<any> {
    return this.request('GET', '/process-status');
  }

  /**
   * Iris 데몬 제어. `stop` 은 서버까지 종료하므로 다시 켜려면 기기에서 직접
   * 실행해야 합니다.
   */
  async processCommand(command: 'stop' | 'restart'): Promise<any> {
    if (command !== 'stop' && command !== 'restart') {
      throw new Error(`Invalid process command: ${String(command)}`);
    }
    return this.request('POST', '/process-command', { body: { command } });
  }

  /**
   * `days` 일보다 오래된 채팅 로그를 카카오톡 DB 에서 **영구 삭제**합니다.
   * 되돌릴 수 없습니다. (0.5 = 12시간)
   */
  async deleteChatLogs(
    days: number
  ): Promise<{ deleted: number; cutoffDays: number; raw: any }> {
    if (typeof days !== 'number' || !Number.isFinite(days) || days <= 0) {
      throw new Error('deleteChatLogs: days must be a number greater than 0');
    }
    const data = await this.request<any>('DELETE', '/chat/logs', {
      params: { days },
    });
    if (
      data &&
      (data.payload === null || data.payload === undefined) &&
      typeof data.error === 'string' &&
      data.error
    ) {
      throw new IrisApiError(
        `Iris error: ${data.error}`,
        200,
        '/chat/logs',
        data
      );
    }
    const payload = data?.payload ?? {};
    return {
      deleted: Number(payload.deleted ?? 0),
      cutoffDays: Number(payload.cutoff_days ?? days),
      raw: payload,
    };
  }

  // ---------------------------------------------------------------------
  // 내부 도우미
  // ---------------------------------------------------------------------

  private asFrame(value: any): IrisChatFrame | null {
    if (!value || typeof value !== 'object') return null;
    const json = value.json;
    if (!json || typeof json !== 'object') return null;
    const frame: IrisChatFrame = {
      msg: typeof value.msg === 'string' ? value.msg : '',
      room: typeof value.room === 'string' ? value.room : '',
      sender: typeof value.sender === 'string' ? value.sender : '',
      json,
    };
    if (value.extension && typeof value.extension === 'object') {
      frame.extension = value.extension;
    }
    // 그 밖에 Iris 가 덧붙인 키도 잃지 않도록 보존
    for (const key of Object.keys(value)) {
      if (!(key in frame)) (frame as any)[key] = value[key];
    }
    return frame;
  }

  private isNamedImage(
    input: IrisMediaInput
  ): input is { name: string; data: IrisMediaData; mime?: string } {
    return (
      typeof input === 'object' &&
      input !== null &&
      !Buffer.isBuffer(input) &&
      !(input instanceof Uint8Array) &&
      typeof (input as any).name === 'string' &&
      (input as any).data !== undefined
    );
  }

  private async toBase64(input: IrisMediaData): Promise<string> {
    if (Buffer.isBuffer(input)) return input.toString('base64');
    if (input instanceof Uint8Array)
      return Buffer.from(input).toString('base64');
    if (typeof input === 'string') {
      if (/^https?:\/\//i.test(input)) {
        return (await this.downloadImage(input)).toString('base64');
      }
      const dataUri = /^data:[^;,]*;base64,(.*)$/s.exec(input);
      if (dataUri) return dataUri[1];
      // 개발자가 sendImage() 등에 넘긴 로컬 파일 경로 (문서화된 API)
      // nosemgrep
      return (await fs.readFile(path.resolve(input))).toString('base64');
    }
    throw new Error(`Unsupported media input: ${typeof input}`);
  }

  private async downloadImage(url: string): Promise<Buffer> {
    try {
      const urlObj = new URL(url);
      const referer = `${urlObj.protocol}//${urlObj.host}/`;

      const response = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 30000,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          Accept: 'image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
          'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8',
          'Accept-Encoding': 'gzip, deflate, br',
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
          'Sec-Fetch-Dest': 'image',
          'Sec-Fetch-Mode': 'no-cors',
          'Sec-Fetch-Site': 'cross-site',
          Referer: referer,
        },
      });

      return Buffer.from(response.data);
    } catch (error) {
      this.logger.error(`Failed to download image from ${url}:`, error);
      throw new Error(`Failed to download image from ${url}: ${error}`);
    }
  }
}
