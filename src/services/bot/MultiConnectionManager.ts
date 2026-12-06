import WebSocket = require('ws');
import { IrisAPI } from '@/services/core/IrisAPI';
import {
  IrisAuthError,
  IrisEndpoint,
  isUnauthorizedError,
  resolveIrisEndpoint,
} from '@/services/core/IrisEndpoint';
import { IrisRequest } from '@/types/models/base';
import { Logger } from '@/utils/logger';
import { parseIrisFrame, rawDataToString } from './ConnectionManager';

export interface ConnectionConfig {
  id: string;
  url: string;
  enabled?: boolean;
  priority?: number; // 우선순위 (낮을수록 높은 우선순위)
  /** 이 연결의 Iris-EX 접속 토큰 (`Authorization: Bearer`). `BotOptions.token` 을 물려받지 않습니다 */
  token?: string;
  /** 이 연결(`https://` 주소)에서 받아들일 서버 인증서의 SHA-256 지문 */
  tlsFingerprint?: string;
}

export interface ConnectionState {
  id: string;
  url: string;
  status:
    'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'error';
  ws?: WebSocket;
  api: IrisAPI;
  botId?: string;
  reconnectAttempts: number;
  lastError?: Error;
  lastConnectedAt?: Date;
  messageCount: number;
  /** 재연결 루프가 돌고 있는지 (같은 연결에 루프가 둘 생기면 메시지가 중복됨) */
  loopActive?: boolean;
  /** closeConnection() 으로 사람이 닫은 연결 (자동 재연결하지 않음) */
  stopped?: boolean;
  /** 마지막 ping 에 응답이 왔는지 */
  alive?: boolean;
}

export interface MultiConnectionManagerOptions {
  /**
   * 연속 재연결 실패 허용 횟수. 기본값은 무제한(연결될 때까지 계속 시도).
   */
  maxReconnectAttempts?: number;
  initialReconnectDelay?: number;
  maxReconnectDelay?: number;
  connectionTimeout?: number;
  healthCheckInterval?: number;
}

/**
 * 여러 Iris 서버에 동시에 연결을 관리하는 클래스
 */
export class MultiConnectionManager {
  private connections: Map<string, ConnectionState> = new Map();
  /** 연결별 접속 설정 (토큰 헤더가 들어 있어 ConnectionState 로 내보내지 않음) */
  private endpoints: Map<string, IrisEndpoint> = new Map();
  /** 토큰 거절(401)을 이미 알린 연결 */
  private authFailureLogged: Set<string> = new Set();
  private logger: Logger;
  private options: Required<MultiConnectionManagerOptions>;
  private onMessageCallback?: (
    data: IrisRequest,
    connectionId: string
  ) => Promise<void>;
  private healthCheckTimer?: NodeJS.Timeout;
  private isRunning = false;

  constructor(logger: Logger, options: MultiConnectionManagerOptions = {}) {
    this.logger = logger;
    this.options = {
      maxReconnectAttempts:
        options.maxReconnectAttempts && options.maxReconnectAttempts > 0
          ? options.maxReconnectAttempts
          : Infinity,
      initialReconnectDelay: options.initialReconnectDelay ?? 1000,
      maxReconnectDelay: options.maxReconnectDelay ?? 30000,
      connectionTimeout: options.connectionTimeout ?? 10000,
      healthCheckInterval: options.healthCheckInterval ?? 30000,
    };
  }

  /**
   * 연결 설정 추가
   */
  addConnection(config: ConnectionConfig): void {
    const endpointOptions = {
      token: config.token,
      tlsFingerprint: config.tlsFingerprint,
    };
    const endpoint = resolveIrisEndpoint(config.url, endpointOptions);
    const cleanUrl = endpoint.address;
    const api = new IrisAPI(endpoint.httpBase, endpointOptions);

    this.endpoints.set(config.id, endpoint);
    this.connections.set(config.id, {
      id: config.id,
      url: cleanUrl,
      status: 'disconnected',
      api,
      reconnectAttempts: 0,
      messageCount: 0,
    });

    this.logger.info(`Connection added: ${config.id} -> ${cleanUrl}`);

    // 실행 중에 추가된 연결은 바로 접속 시작
    if (this.isRunning) {
      void this.connectWithRetry(config.id);
    }
  }

  /**
   * 여러 연결 설정 한 번에 추가
   */
  addConnections(configs: ConnectionConfig[]): void {
    for (const config of configs) {
      if (config.enabled !== false) {
        this.addConnection(config);
      }
    }
  }

  /**
   * 메시지 핸들러 설정
   */
  setMessageHandler(
    callback: (data: IrisRequest, connectionId: string) => Promise<void>
  ): void {
    this.onMessageCallback = callback;
  }

  /**
   * 특정 연결의 봇 ID 가져오기
   */
  getBotId(connectionId?: string): string | undefined {
    if (connectionId) {
      return this.connections.get(connectionId)?.botId;
    }
    // 첫 번째 연결된 봇 ID 반환
    for (const conn of this.connections.values()) {
      if (conn.botId) return conn.botId;
    }
    return undefined;
  }

  /**
   * 특정 연결의 API 인스턴스 가져오기
   */
  getApi(connectionId?: string): IrisAPI | undefined {
    if (connectionId) {
      return this.connections.get(connectionId)?.api;
    }
    // 첫 번째 연결된 API 반환
    for (const conn of this.connections.values()) {
      if (conn.status === 'connected') return conn.api;
    }
    // 연결된 것이 없으면 첫 번째 API 반환
    const firstConn = this.connections.values().next().value;
    return firstConn?.api;
  }

  /**
   * 모든 연결 시작.
   * 각 연결의 첫 시도(성공 또는 실패)가 끝나면 돌아오고, 이후 재연결은
   * 백그라운드에서 계속 유지됩니다.
   */
  async connectAll(): Promise<void> {
    this.isRunning = true;
    const firstAttempts: Promise<void>[] = [];

    for (const id of this.connections.keys()) {
      firstAttempts.push(
        new Promise<void>((resolve) => {
          void this.connectWithRetry(id, resolve);
        })
      );
    }

    // 헬스 체크 시작
    this.startHealthCheck();

    await Promise.all(firstAttempts);
  }

  /**
   * 단일 연결 (재시도 포함)
   */
  private async connectWithRetry(
    connectionId: string,
    onFirstAttempt?: () => void
  ): Promise<void> {
    const state = this.connections.get(connectionId);
    const firstAttemptDone = () => {
      if (onFirstAttempt) {
        const done = onFirstAttempt;
        onFirstAttempt = undefined;
        done();
      }
    };

    if (!state) {
      this.logger.error(`Connection not found: ${connectionId}`);
      firstAttemptDone();
      return;
    }

    // 이미 이 연결을 맡은 루프가 있으면 새로 만들지 않음
    if (state.loopActive) {
      firstAttemptDone();
      return;
    }
    state.loopActive = true;
    state.stopped = false;

    try {
      while (this.isRunning && !state.stopped) {
        try {
          state.status = 'connecting';
          await this.connect(connectionId);

          // 연결 성공
          state.status = 'connected';
          state.reconnectAttempts = 0;
          state.lastConnectedAt = new Date();
          this.authFailureLogged.delete(connectionId);

          this.logger.info(`Connection established: ${connectionId}`);
          firstAttemptDone();

          // 연결이 끊어질 때까지 대기
          await this.waitForDisconnection(connectionId);

          if (!this.isRunning || state.stopped) break;

          state.status = 'reconnecting';
          this.logger.warn(
            `Connection lost: ${connectionId}. Attempting to reconnect...`
          );
        } catch (error) {
          firstAttemptDone();
          if (!this.isRunning || state.stopped) break;

          state.lastError = error as Error;
          state.status = 'error';

          // 토큰 거절(401)은 고치기 전까지 계속 실패하므로 처음 한 번만 오류로 알림 (재시도 간격은 그대로 늘어남)
          const unauthorized = isUnauthorizedError(error);
          if (unauthorized && this.authFailureLogged.has(connectionId)) {
            this.logger.debug(
              `Connection error for ${connectionId} (Iris token still rejected)`
            );
          } else {
            this.logger.error(`Connection error for ${connectionId}:`, error);
          }
          if (unauthorized) this.authFailureLogged.add(connectionId);
          else this.authFailureLogged.delete(connectionId);

          if (state.reconnectAttempts >= this.options.maxReconnectAttempts) {
            this.logger.error(
              `Max reconnect attempts reached for ${connectionId}. Will retry on next health check.`
            );
            state.status = 'disconnected';
            break;
          }
        }

        state.reconnectAttempts++;
        const delay = Math.min(
          this.options.initialReconnectDelay *
            Math.pow(2, Math.min(state.reconnectAttempts - 1, 20)),
          this.options.maxReconnectDelay
        );

        this.logger.info(`Reconnecting ${connectionId} in ${delay}ms...`, {
          attempt: state.reconnectAttempts,
        });

        await this.sleep(delay);
      }
    } finally {
      state.loopActive = false;
      if (!this.isRunning || state.stopped) {
        state.status = 'disconnected';
      }
      firstAttemptDone();
    }
  }

  /**
   * 단일 연결 시도
   */
  private async connect(connectionId: string): Promise<void> {
    const state = this.connections.get(connectionId);
    if (!state) throw new Error(`Connection not found: ${connectionId}`);
    // addConnection 이 연결과 접속 설정을 함께 넣으므로 연결이 있으면 설정도 있음
    const endpoint = this.endpoints.get(connectionId) as IrisEndpoint;

    return new Promise((resolve, reject) => {
      // 토큰은 주소가 아니라 핸드셰이크 헤더로 보냄. 지문을 고정했으면 지문을 확인한 연결만 씀
      const ws = new WebSocket(endpoint.wsUrl, {
        headers: endpoint.headers,
        agent: endpoint.tls.agent,
      });
      state.ws = ws;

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
        fail(new Error(`Connection timed out: ${connectionId}`));
      }, this.options.connectionTimeout);

      ws.on('open', async () => {
        this.logger.debug(`WebSocket opened: ${connectionId}`);

        try {
          const info = await state.api.getInfo();
          state.botId = String(info.bot_id);
          this.logger.info(
            `Bot ID retrieved for ${connectionId}: ${state.botId}`
          );
          clearTimeout(connectTimeout);
          if (settled) return;
          settled = true;
          state.alive = true;
          resolve();
        } catch (error) {
          fail(error as Error);
        }
      });

      ws.on('pong', () => {
        state.alive = true;
      });

      ws.on('message', (data: WebSocket.Data) => {
        this.handleMessage(connectionId, data);
      });

      // 업그레이드 대신 HTTP 응답이 온 경우 (Iris-EX: 토큰이 없거나 틀리면 401)
      ws.on('unexpected-response', (_request, response) => {
        rejected = true;
        fail(
          response.statusCode === 401
            ? new IrisAuthError(endpoint.hasToken)
            : new Error(`Unexpected server response: ${response.statusCode}`)
        );
      });

      ws.on('error', (error: Error) => {
        // 위에서 연결을 끊으면서 난 오류는 이미 알렸음
        if (rejected) return;
        this.logger.error(`WebSocket error for ${connectionId}:`, error);
        fail(error);
      });

      ws.on('close', (code, reason) => {
        this.logger.debug(
          `WebSocket closed for ${connectionId}: ${code} - ${reason.toString()}`
        );
        if (state.ws === ws) state.ws = undefined;
        fail(
          new Error(`Connection closed before it was ready: ${connectionId}`)
        );
      });
    });
  }

  /**
   * 메시지 처리
   */
  private handleMessage(connectionId: string, data: WebSocket.Data): void {
    const state = this.connections.get(connectionId);
    if (!state) return;

    try {
      const request = parseIrisFrame(rawDataToString(data));
      // 채팅 이벤트가 아닌 프레임은 무시
      if (!request) return;

      const processedData = Object.assign(request, {
        _connectionId: connectionId, // 연결 ID 추가
      });

      state.messageCount++;

      if (this.onMessageCallback) {
        // 비동기로 처리하되 에러 핸들링
        this.onMessageCallback(processedData, connectionId).catch((error) => {
          this.logger.error(
            `Error processing message from ${connectionId}:`,
            error
          );
        });
      }
    } catch (error) {
      this.logger.error(`Error parsing message from ${connectionId}:`, error);
    }
  }

  /**
   * 연결 끊김 대기
   */
  private async waitForDisconnection(connectionId: string): Promise<void> {
    const state = this.connections.get(connectionId);
    const ws = state?.ws;
    if (!ws || ws.readyState === WebSocket.CLOSED) return;

    return new Promise((resolve) => {
      ws.once('close', () => {
        resolve();
      });
    });
  }

  /**
   * 헬스 체크 시작
   */
  private startHealthCheck(): void {
    if (this.healthCheckTimer) {
      clearInterval(this.healthCheckTimer);
    }

    this.healthCheckTimer = setInterval(() => {
      this.performHealthCheck().catch((error) => {
        this.logger.error('Health check failed:', error);
      });
    }, this.options.healthCheckInterval);
  }

  /**
   * 헬스 체크 수행
   */
  private async performHealthCheck(): Promise<void> {
    for (const [id, state] of this.connections) {
      if (state.stopped) continue;

      if (!state.loopActive) {
        // 재연결 루프가 끝난 연결(최대 시도 횟수 초과 등)을 다시 시도
        this.logger.info(`Health check: Attempting to reconnect ${id}`);
        state.reconnectAttempts = 0; // 헬스 체크에서는 재시도 횟수 리셋
        void this.connectWithRetry(id);
      } else if (
        state.status === 'connected' &&
        state.ws &&
        state.ws.readyState === WebSocket.OPEN
      ) {
        // 지난 ping 에 응답이 없었으면 끊어서 재연결하게 함
        if (state.alive === false) {
          this.logger.warn(
            `Health check: no heartbeat response from ${id}. Reconnecting...`
          );
          state.ws.terminate();
          continue;
        }

        state.alive = false;
        try {
          state.ws.ping();
        } catch (error) {
          this.logger.warn(`Health check ping failed for ${id}:`, error);
          state.ws.terminate();
        }
      }
    }
  }

  /**
   * 모든 연결 상태 가져오기
   */
  getConnectionStates(): Map<string, ConnectionState> {
    return new Map(this.connections);
  }

  /**
   * 연결 통계 가져오기
   */
  getStats(): {
    total: number;
    connected: number;
    disconnected: number;
    error: number;
    totalMessages: number;
  } {
    let connected = 0;
    let disconnected = 0;
    let error = 0;
    let totalMessages = 0;

    for (const state of this.connections.values()) {
      totalMessages += state.messageCount;
      switch (state.status) {
        case 'connected':
          connected++;
          break;
        case 'disconnected':
          disconnected++;
          break;
        case 'error':
          error++;
          break;
      }
    }

    return {
      total: this.connections.size,
      connected,
      disconnected,
      error,
      totalMessages,
    };
  }

  /**
   * WebSocket 없이 봇 정보 초기화 (HTTP 모드용)
   */
  async initializeBotInfo(): Promise<void> {
    for (const [id, state] of this.connections) {
      try {
        const info = await state.api.getInfo();
        state.botId = String(info.bot_id);
        this.logger.info(`Bot ID initialized for ${id}: ${state.botId}`);
      } catch (error) {
        this.logger.error(`Failed to get bot info for ${id}:`, error);
      }
    }
  }

  /**
   * 모든 연결 종료
   */
  close(): void {
    this.isRunning = false;

    if (this.healthCheckTimer) {
      clearInterval(this.healthCheckTimer);
      this.healthCheckTimer = undefined;
    }

    for (const state of this.connections.values()) {
      if (state.ws) {
        state.ws.close();
        state.ws = undefined;
      }
      state.status = 'disconnected';
    }

    this.logger.info('All connections closed');
  }

  /**
   * 특정 연결 종료
   */
  closeConnection(connectionId: string): void {
    const state = this.connections.get(connectionId);
    if (state) {
      state.stopped = true;
      if (state.ws) {
        state.ws.close();
        state.ws = undefined;
      }
      state.status = 'disconnected';
      this.logger.info(`Connection closed: ${connectionId}`);
    }
  }

  /**
   * 특정 연결 재시작
   */
  async restartConnection(connectionId: string): Promise<void> {
    const state = this.connections.get(connectionId);
    if (state) {
      this.closeConnection(connectionId);
      // 이전 루프가 정리될 시간을 잠깐 줌
      for (let i = 0; i < 50 && state.loopActive; i++) {
        await this.sleep(20);
      }
      state.reconnectAttempts = 0;
      state.stopped = false;
      await new Promise<void>((resolve) => {
        void this.connectWithRetry(connectionId, resolve);
      });
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
