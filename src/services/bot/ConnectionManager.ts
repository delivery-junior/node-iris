/**
 * 단일 Iris WebSocket 연결: 연결·재연결(지수 백오프)·하트비트(ping)와 받은 프레임을 IrisRequest 로 바꾸기
 */

import WebSocket = require('ws');
import { IrisAPI } from '@/services/core/IrisAPI';
import {
  IrisAuthError,
  IrisEndpoint,
  isUnauthorizedError,
  resolveIrisEndpoint,
} from '@/services/core/IrisEndpoint';
import { IrisRequest } from '@/types/models/base';
import { safeJsonParseWithReviver } from '@/utils';
import { Logger } from '@/utils/logger';

export interface ConnectionManagerOptions {
  /**
   * 연속 재연결 실패 허용 횟수. 넘기면 connectWithRetry() 가 예외를 던집니다.
   * 기본값은 무제한 (irispy-client 와 같이 연결될 때까지 계속 시도).
   */
  maxReconnectAttempts?: number;
  /** 첫 재연결 대기 시간 (ms). 실패할 때마다 두 배로 늘어남. 기본 1000 */
  initialReconnectDelay?: number;
  /** 재연결 대기 시간 상한 (ms). 기본 30000 */
  maxReconnectDelay?: number;
  /** 연결 시도 제한 시간 (ms). 기본 10000 */
  connectionTimeout?: number;
  /**
   * 연결 확인(ping) 주기 (ms). 응답이 없으면 끊고 다시 연결합니다.
   * 0 이면 확인하지 않음. 기본 30000
   */
  heartbeatInterval?: number;
}

/**
 * ws 가 넘겨주는 메시지 데이터(Buffer, Buffer[], ArrayBuffer)를 UTF-8 문자열로 바꿉니다.
 * (`ArrayBuffer.toString()` 은 "[object ArrayBuffer]" 를 돌려주므로 직접 변환)
 */
export function rawDataToString(data: WebSocket.Data): string {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data as ArrayBuffer).toString('utf8');
}

/**
 * WebSocket 프레임을 IrisRequest 로 바꿉니다.
 * 채팅 이벤트가 아닌 프레임(`{ success, message }` 등)은 null.
 */
export function parseIrisFrame(recv: string): IrisRequest | null {
  const rawData = safeJsonParseWithReviver(recv);
  if (!rawData || typeof rawData !== 'object') return null;

  const json = rawData.json;
  if (!json || typeof json !== 'object') return null;

  // Restructure data similar to Python implementation
  const processedData = { ...rawData, raw: json };
  delete processedData.json;
  return processedData as IrisRequest;
}

export class ConnectionManager {
  private ws?: WebSocket;
  private reconnectAttempts = 0;
  private logger: Logger;
  private endpoint: IrisEndpoint;
  /** 토큰 거절(401)을 이미 알렸는지. 같은 오류를 재시도마다 되풀이해 적지 않음 */
  private authFailureLogged = false;
  private api: IrisAPI;
  private botId?: string;
  private maxReconnectAttempts: number;
  private initialReconnectDelay: number;
  private maxReconnectDelay: number;
  private connectionTimeout: number;
  private heartbeatInterval: number;
  private heartbeatTimer?: NodeJS.Timeout;
  private stopped = false;
  private wakeSleep?: () => void;
  private onMessageCallback?: (data: IrisRequest) => Promise<void>;

  constructor(
    irisUrl: string | IrisEndpoint,
    api: IrisAPI,
    logger: Logger,
    options: ConnectionManagerOptions = {}
  ) {
    this.endpoint =
      typeof irisUrl === 'string' ? resolveIrisEndpoint(irisUrl) : irisUrl;
    this.api = api;
    this.logger = logger;
    this.maxReconnectAttempts =
      options.maxReconnectAttempts && options.maxReconnectAttempts > 0
        ? options.maxReconnectAttempts
        : Infinity;
    this.initialReconnectDelay = options.initialReconnectDelay || 1000;
    this.maxReconnectDelay = options.maxReconnectDelay || 30000;
    this.connectionTimeout = options.connectionTimeout || 10000;
    this.heartbeatInterval = options.heartbeatInterval ?? 30000;
  }

  /**
   * Set the callback for processing incoming messages
   */
  setMessageHandler(callback: (data: IrisRequest) => Promise<void>): void {
    this.onMessageCallback = callback;
  }

  /**
   * Get bot ID
   */
  getBotId(): string | undefined {
    return this.botId;
  }

  /**
   * Connect to WebSocket and handle reconnection
   */
  async connectWithRetry(): Promise<void> {
    this.stopped = false;

    while (!this.stopped) {
      try {
        await this.connect();

        // Reset reconnect attempts on successful connection
        this.reconnectAttempts = 0;
        this.authFailureLogged = false;

        // Wait for the connection to close
        await this.waitForDisconnection();

        if (this.stopped) break;
        this.logger.warn('Connection lost. Attempting to reconnect...');
      } catch (error) {
        if (this.stopped) break;
        // 토큰 거절(401)은 고치기 전까지 계속 실패하므로 처음 한 번만 오류로 알림 (재시도 간격은 그대로 늘어남)
        const unauthorized = isUnauthorizedError(error);
        if (unauthorized && this.authFailureLogged) {
          this.logger.debug('Connection error (Iris token still rejected)');
        } else {
          this.logger.error('Connection error', error);
        }
        this.authFailureLogged = unauthorized;

        if (this.reconnectAttempts >= this.maxReconnectAttempts) {
          this.logger.error('Maximum reconnect attempts reached. Stopping.');
          throw error;
        }
      }

      this.reconnectAttempts++;
      const delay = Math.min(
        this.initialReconnectDelay * Math.pow(2, this.reconnectAttempts - 1),
        this.maxReconnectDelay
      );
      this.logger.info(`Reconnecting in ${delay}ms...`, {
        attempt: this.reconnectAttempts,
      });
      await this.sleep(delay);
    }
  }

  /**
   * Connect to WebSocket (single attempt)
   */
  private async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      // 토큰은 주소가 아니라 핸드셰이크 헤더로 보냄. 지문을 고정했으면 지문을 확인한 연결만 씀
      const ws = new WebSocket(this.endpoint.wsUrl, {
        headers: this.endpoint.headers,
        agent: this.endpoint.tls.agent,
      });
      this.ws = ws;

      let settled = false;
      let rejected = false;
      const fail = (error: Error) => {
        clearTimeout(connectTimeout);
        if (settled) return;
        settled = true;
        // 실패한 소켓이 살아남아 이벤트를 중복으로 받지 않도록 확실히 끊음
        try {
          ws.terminate();
        } catch {
          // already closed
        }
        reject(error);
      };

      const connectTimeout = setTimeout(() => {
        fail(new Error('Connection timed out'));
      }, this.connectionTimeout);

      ws.on('open', async () => {
        this.logger.info('WebSocket connected');

        try {
          const info = await this.api.getInfo();
          this.botId = String(info.bot_id);
          clearTimeout(connectTimeout);
          if (settled) return;
          settled = true;
          this.startHeartbeat(ws);
          resolve();
        } catch (error) {
          fail(error as Error);
        }
      });

      ws.on('message', (data: WebSocket.Data) => {
        try {
          const request = parseIrisFrame(rawDataToString(data));
          if (!request) return;

          if (this.onMessageCallback) {
            this.onMessageCallback(request).catch((error) => {
              this.logger.error('Iris event processing error occurred:', error);
            });
          }
        } catch (error) {
          this.logger.error('Iris event processing error occurred:', error);
        }
      });

      // 업그레이드 대신 HTTP 응답이 온 경우 (Iris-EX: 토큰이 없거나 틀리면 401)
      ws.on('unexpected-response', (_request, response) => {
        rejected = true;
        fail(
          response.statusCode === 401
            ? new IrisAuthError(this.endpoint.hasToken)
            : new Error(`Unexpected server response: ${response.statusCode}`)
        );
      });

      ws.on('error', (error: Error) => {
        // 위에서 연결을 끊으면서 난 오류는 이미 알렸음
        if (rejected) return;
        if (settled) {
          this.logger.warn('WebSocket error:', error);
          return;
        }
        fail(error);
      });

      ws.on('close', () => {
        this.stopHeartbeat(ws);
        if (this.ws === ws) this.ws = undefined;
        fail(new Error('Connection closed before it was ready'));
      });
    });
  }

  /**
   * 주기적으로 ping 을 보내 연결이 살아 있는지 확인.
   * 네트워크가 조용히 끊기면 close 이벤트가 오지 않아 봇이 메시지를 못 받는 채로
   * 멈춰 있게 되므로, 응답이 없으면 직접 끊어서 재연결하게 합니다.
   */
  private startHeartbeat(ws: WebSocket): void {
    if (this.heartbeatInterval <= 0) return;
    this.stopHeartbeat();

    let alive = true;
    ws.on('pong', () => {
      alive = true;
    });

    this.heartbeatTimer = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;

      if (!alive) {
        this.logger.warn('No heartbeat response from Iris. Reconnecting...');
        ws.terminate();
        return;
      }

      alive = false;
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }, this.heartbeatInterval);

    this.heartbeatTimer.unref?.();
  }

  private stopHeartbeat(ws?: WebSocket): void {
    // 이미 새 연결로 바뀐 뒤 도착한 옛 소켓의 close 는 무시
    if (ws && this.ws && this.ws !== ws) return;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
  }

  /**
   * Wait for WebSocket disconnection
   */
  private async waitForDisconnection(): Promise<void> {
    return new Promise((resolve) => {
      const ws = this.ws;
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        resolve();
        return;
      }

      ws.once('close', () => {
        resolve();
      });
    });
  }

  /**
   * Close WebSocket connection (재연결하지 않음)
   */
  close(): void {
    this.stopped = true;
    this.stopHeartbeat();
    this.wakeSleep?.();
    if (this.ws) {
      this.ws.close();
    }
  }

  /**
   * Initialize bot info without WebSocket connection
   */
  async initializeBotInfo(): Promise<void> {
    try {
      const info = await this.api.getInfo();
      this.botId = String(info.bot_id);
      this.logger.info(`Bot initialized with ID: ${this.botId}`);
    } catch (error) {
      this.logger.error('Failed to get bot info:', error);
      throw error;
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.wakeSleep = undefined;
        resolve();
      }, ms);
      this.wakeSleep = () => {
        clearTimeout(timer);
        this.wakeSleep = undefined;
        resolve();
      };
    });
  }
}
