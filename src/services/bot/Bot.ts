/**
 * Refactored Bot class using manager pattern
 * 다중 WebSocket 연결 및 메시지 큐 지원
 */

import { BaseController } from '@/controllers/BaseController';
import {
  parseBannedUsers,
  setBannedUsers,
  setGlobalDebugLogger,
} from '@/decorators';
import { setCurrentBot } from '@/decorators/core/base';
import {
  BatchScheduler,
  ScheduledMessage,
} from '@/services/core/BatchScheduler';
import { IrisAPI } from '@/services/core/IrisAPI';
import {
  IrisEndpoint,
  resolveIrisEndpoint,
} from '@/services/core/IrisEndpoint';
import type { IrisSendHealth, IrisServerInfo } from '@/types';
import { IrisRequest } from '@/types/models/base';
import { EventEmitter, EventEmitterOptions } from '@/utils/event-emitter';
import { Logger } from '@/utils/logger';
import { AsyncMessageQueue, MessageQueueOptions } from './AsyncMessageQueue';
import { ConnectionManager } from './ConnectionManager';
import { ControllerManager } from './ControllerManager';
import { EventManager } from './EventManager';
import { MessageProcessor } from './MessageProcessor';
import {
  MultiConnectionManager,
  ConnectionConfig,
  MultiConnectionManagerOptions,
} from './MultiConnectionManager';
import { WebhookManager } from './WebhookManager';

export type EventHandler = (context: any) => void | Promise<void>;
export type ErrorHandler = (context: any) => void | Promise<void>;

export interface BotOptions {
  maxWorkers?: number;
  saveChatLogs?: boolean;
  autoRegisterControllers?: boolean;
  httpMode?: boolean; // HTTP 웹훅 모드 활성화
  webhookPort?: number; // 웹훅 서버 포트 (기본: 3001)
  webhookPath?: string; // 웹훅 엔드포인트 경로 (기본: /webhook/message)
  logLevel?: 'error' | 'warn' | 'info' | 'debug'; // 로그 레벨 설정

  /**
   * Iris-EX 접속 토큰. 모든 HTTP 요청과 WebSocket 연결에 `Authorization: Bearer` 헤더로 보냅니다
   * (주소에 넣지 않고 로그에 남기지 않음). upstream Iris 에는 지정하지 않습니다.
   * 다중 연결의 `connections` 에는 적용되지 않으므로 연결마다 따로 적습니다.
   */
  token?: string;
  /**
   * `https://` 주소로 접속할 때 받아들일 서버 인증서의 SHA-256 지문 (`AB:CD:…`, 콜론 없이도 가능, 대소문자 무관).
   * Iris-EX 의 자체 서명 인증서용이며 `GET /ex/info` 의 `tls.fingerprint_sha256` 값입니다.
   * 지문이 다르면 연결하지 않습니다. 지정하지 않으면 일반 CA 검증을 합니다.
   */
  tlsFingerprint?: string;

  // 다중 연결 옵션
  multiConnection?: boolean; // 다중 연결 모드 활성화
  connections?: ConnectionConfig[]; // 연결 설정 목록
  connectionOptions?: MultiConnectionManagerOptions; // 연결 관리자 옵션 (단일 연결에도 적용: 재연결·연결 확인)

  // 메시지 큐 옵션
  useMessageQueue?: boolean; // 메시지 큐 사용 여부
  messageQueueOptions?: MessageQueueOptions; // 메시지 큐 옵션

  // 이벤트 처리 옵션
  parallelEventHandling?: boolean; // 이벤트 핸들러 병렬 실행 여부
  eventTimeout?: number; // 이벤트 핸들러 타임아웃 (ms)

  /**
   * 봇 자신이 보낸 메시지에는 컨트롤러의 명령어·메시지 핸들러를 실행하지 않음.
   * 기본값 true. @AllowOwnMessage 를 붙인 핸들러만 예외로 실행됩니다.
   * (false 로 두면 1.6 이하처럼 봇 자신의 메시지도 모두 처리)
   */
  ignoreOwnMessages?: boolean;

  /**
   * @IsNotBanned 가 막을 사용자 ID 목록.
   * 지정하지 않으면 환경 변수 BANNED_USERS(쉼표 구분)를 읽고, 그것도 없으면 빈 목록입니다.
   * 빈 목록은 "아무도 차단하지 않음" 입니다. 목록은 프로세스 전체에서 공유됩니다.
   * 실행 중에는 setBannedUsers / addBannedUser / removeBannedUser 로 바꿀 수 있습니다.
   */
  bannedUsers?: Array<string | number | bigint>;
}

// 전역 로그 레벨 (Bot.getGlobalLogLevel). 정적 필드 초기화 코드는 컴파일하면 클래스 뒤에 붙어서
// Node 커버리지가 소스 맵으로 줄을 옮길 때 클래스 본문을 실행 범위 밖으로 세므로 모듈 변수로 둡니다.
let globalLogLevel: 'error' | 'warn' | 'info' | 'debug' = 'info';

export class Bot {
  /** 마지막으로 만든 봇. 초기값을 두지 않으며(위 주석 참고) 없으면 undefined 또는 null */
  private static instance?: Bot | null;

  // Core components
  private logger: Logger;
  private bootstrapLogger: Logger;
  public api: IrisAPI;
  public name: string;
  private irisUrl: string;
  private endpoint: IrisEndpoint;

  // Managers
  private connectionManager!: ConnectionManager;
  private multiConnectionManager?: MultiConnectionManager;
  private webhookManager!: WebhookManager;
  private eventManager!: EventManager;
  private controllerManager!: ControllerManager;
  private messageProcessor!: MessageProcessor;
  private batchScheduler!: BatchScheduler;
  private messageQueue?: AsyncMessageQueue;
  private statsTimer?: NodeJS.Timeout;
  private running = false;
  /** run() 마다 늘고 stop() 에서도 늘어남. 시작 중에 stop() 되면 남은 시작 작업을 건너뜀 */
  private runGeneration = 0;
  private scheduledMessageListenerAdded = false;

  // Configuration
  private httpMode: boolean;
  private multiConnectionMode: boolean;
  private useMessageQueue: boolean;
  private emitter: EventEmitter;

  /**
   * Get global log level for debugging
   */
  static getGlobalLogLevel(): 'error' | 'warn' | 'info' | 'debug' {
    return globalLogLevel;
  }

  /**
   * Create a logger with the global log level
   */
  static createLogger(name: string): Logger {
    return new Logger(name, { logLevel: globalLogLevel });
  }

  constructor(name: string, irisUrl: string, options: BotOptions = {}) {
    this.name = name;

    // EventEmitter 옵션 설정
    const emitterOptions: EventEmitterOptions = {
      maxWorkers: options.maxWorkers,
      parallelExecution: options.parallelEventHandling ?? true,
      timeout: options.eventTimeout ?? 30000,
    };
    this.emitter = new EventEmitter(emitterOptions);

    // EventEmitter 메모리 누수 방지를 위해 maxListeners 증가
    process.setMaxListeners(20);

    // 전역 로그 레벨 설정
    globalLogLevel = options.logLevel || 'info';
    this.logger = new Logger('Bot', {
      saveChatLogs: options.saveChatLogs,
      logLevel: globalLogLevel,
    });
    this.bootstrapLogger = new Logger('Bootstrap', {
      logLevel: globalLogLevel,
    });

    // Set global debug logger for decorators
    const debugLogger = new Logger('DecoratorMetadata', {
      logLevel: globalLogLevel,
    });
    setGlobalDebugLogger(debugLogger);

    // 차단 목록 (@IsNotBanned): 옵션 > BANNED_USERS 환경 변수(비어 있지 않을 때). 둘 다 없으면 건드리지 않음 (기본 빈 목록)
    if (options.bannedUsers) {
      setBannedUsers(options.bannedUsers);
    } else {
      const fromEnv = parseBannedUsers(process.env.BANNED_USERS);
      if (fromEnv.length > 0) setBannedUsers(fromEnv);
    }

    // Set static instance (HelpCommand 의 봇 이름용으로 decorators 에도 알림)
    Bot.instance = this;
    setCurrentBot(this);

    // HTTP 웹훅 모드 설정
    this.httpMode = options.httpMode || false;

    // 다중 연결 모드 설정
    this.multiConnectionMode = options.multiConnection || false;

    // 메시지 큐 사용 여부 (기본: true)
    this.useMessageQueue = options.useMessageQueue ?? true;

    // 주소 형식 확인 (IP:PORT 또는 HOST:PORT, 앞에 http:// · https:// 가능) + 토큰·인증서 지문
    const endpointOptions = {
      token: options.token,
      tlsFingerprint: options.tlsFingerprint,
    };
    this.endpoint = resolveIrisEndpoint(irisUrl, endpointOptions);
    this.irisUrl = this.endpoint.address;

    this.api = new IrisAPI(this.endpoint.httpBase, endpointOptions);

    // Initialize managers
    this.initializeManagers(options);
  }

  /**
   * Initialize all manager instances
   */
  private initializeManagers(options: BotOptions): void {
    // Initialize BatchScheduler
    this.batchScheduler = BatchScheduler.getInstance();

    // Initialize EventManager
    this.eventManager = new EventManager(this.emitter, this.logger);
    this.eventManager.setIgnoreOwnMessages(options.ignoreOwnMessages ?? true);

    // Initialize MessageProcessor
    this.messageProcessor = new MessageProcessor(this.eventManager, this.api);

    // Initialize ControllerManager
    this.controllerManager = new ControllerManager(
      this.bootstrapLogger,
      this.batchScheduler,
      this.eventManager,
      { autoRegisterControllers: options.autoRegisterControllers }
    );

    // Initialize ConnectionManager (단일 연결용)
    this.connectionManager = new ConnectionManager(
      this.endpoint,
      this.api,
      this.logger,
      options.connectionOptions
    );

    // Initialize MultiConnectionManager (다중 연결용)
    if (this.multiConnectionMode) {
      this.multiConnectionManager = new MultiConnectionManager(
        this.logger,
        options.connectionOptions
      );

      // 기본 연결 추가
      this.multiConnectionManager.addConnection({
        id: 'default',
        url: this.endpoint.httpBase,
        token: options.token,
        tlsFingerprint: options.tlsFingerprint,
      });

      // 추가 연결 설정이 있으면 추가
      if (options.connections) {
        this.multiConnectionManager.addConnections(options.connections);
      }
    }

    // Initialize MessageQueue (메시지 큐)
    if (this.useMessageQueue) {
      this.messageQueue = new AsyncMessageQueue(this.logger, {
        maxConcurrent: options.messageQueueOptions?.maxConcurrent ?? 10,
        maxQueueSize: options.messageQueueOptions?.maxQueueSize ?? 1000,
        maxRetries: options.messageQueueOptions?.maxRetries ?? 3,
        processingTimeout:
          options.messageQueueOptions?.processingTimeout ?? 30000,
        ...options.messageQueueOptions,
      });
    }

    // Initialize WebhookManager
    this.webhookManager = new WebhookManager(this.name, this.logger, {
      port: options.webhookPort,
      path: options.webhookPath,
    });

    // Set up message handlers
    this.setupMessageHandlers();

    // Set up API resolver for multi-connection support
    this.setupApiResolver();
  }

  /**
   * Setup API resolver for multi-connection support
   * This allows MessageProcessor to route responses to the correct connection
   */
  private setupApiResolver(): void {
    this.messageProcessor.setApiResolver((connectionId: string) => {
      // webhook 연결인 경우 기본 API 사용
      if (connectionId === 'webhook') {
        return this.api;
      }

      // 다중 연결 모드인 경우 해당 연결의 API 반환
      if (this.multiConnectionManager) {
        const api = this.multiConnectionManager.getApi(connectionId);
        if (api) return api;
      }

      // 기본 API 반환
      return this.api;
    });

    // 봇 ID 는 연결된 뒤에야 알 수 있으므로 메시지를 처리할 때 조회함
    this.messageProcessor.setBotIdResolver((connectionId?: string) => {
      if (this.multiConnectionManager) {
        const botId =
          (connectionId &&
            connectionId !== 'webhook' &&
            this.multiConnectionManager.getBotId(connectionId)) ||
          this.multiConnectionManager.getBotId();
        if (botId) return botId;
      }
      return this.connectionManager.getBotId();
    });
  }

  /**
   * 봇 자신의 사용자 ID. 아직 Iris 에 연결되지 않았으면 undefined
   */
  getBotId(connectionId?: string): string | undefined {
    if (this.multiConnectionManager) {
      const botId = this.multiConnectionManager.getBotId(connectionId);
      if (botId) return botId;
    }
    return this.connectionManager.getBotId();
  }

  /**
   * Iris-EX 서버 정보 (`GET /ex/info`: 버전, 인증·TLS 상태, 실시간 감지 방식).
   * upstream Iris 처럼 이 엔드포인트가 없는 서버면 null. 필요할 때 직접 부르며, 시작할 때 자동으로 부르지 않습니다.
   */
  getServerInfo(): Promise<IrisServerInfo | null> {
    return this.api.getServerInfo();
  }

  /**
   * 보내는 길(텍스트·미디어)의 상태 (Iris-EX `/ex/info` 의 `send`). `degraded` 면 메시지가 방에 나가지 않고 있을 수 있습니다.
   * upstream Iris·구버전 Iris-EX 면 `{ supported: false, status: 'unknown' }`. 자동으로 부르지 않습니다.
   */
  getSendHealth(): Promise<IrisSendHealth> {
    return this.api.getSendHealth();
  }

  /**
   * Setup message handlers for managers
   */
  private setupMessageHandlers(): void {
    // 공통 메시지 처리 함수
    const processMessage = async (data: IrisRequest, connectionId?: string) => {
      // 연결 ID를 데이터에 추가 (다중 연결 시 식별용)
      if (connectionId) {
        (data as any)._connectionId = connectionId;
      }
      await this.messageProcessor.processIrisRequest(data);
    };

    // 메시지 큐 사용 시
    if (this.messageQueue) {
      this.messageQueue.setMessageHandler(processMessage);

      // 큐에 메시지 추가하는 핸들러
      const queueMessage = async (
        data: IrisRequest,
        connectionId: string = 'default'
      ) => {
        this.messageQueue!.enqueue(data, connectionId);
      };

      // Setup message handler for connection manager
      this.connectionManager.setMessageHandler(async (data: IrisRequest) => {
        await queueMessage(data, 'default');
      });

      // Setup message handler for multi-connection manager
      if (this.multiConnectionManager) {
        this.multiConnectionManager.setMessageHandler(queueMessage);
      }

      // Setup message handler for webhook manager
      this.webhookManager.setMessageHandler(async (data: IrisRequest) => {
        await queueMessage(data, 'webhook');
      });
    } else {
      // 메시지 큐 미사용 시 직접 처리
      this.connectionManager.setMessageHandler(async (data: IrisRequest) => {
        await processMessage(data, 'default');
      });

      if (this.multiConnectionManager) {
        this.multiConnectionManager.setMessageHandler(processMessage);
      }

      this.webhookManager.setMessageHandler(async (data: IrisRequest) => {
        await processMessage(data, 'webhook');
      });
    }
  }

  /**
   * Get the current Bot instance
   */
  static getInstance(): Bot | null {
    return Bot.instance ?? null;
  }

  /**
   * Get the current Bot instance (throws if not initialized)
   */
  static requireInstance(): Bot {
    if (!Bot.instance) {
      throw new Error(
        'Bot instance not initialized. Create a Bot instance first.'
      );
    }
    return Bot.instance;
  }

  /**
   * Register an event handler
   */
  onEvent(
    name: string
  ): (
    target: any,
    propertyKey: string,
    descriptor: PropertyDescriptor
  ) => void {
    return (
      target: any,
      propertyKey: string,
      descriptor: PropertyDescriptor
    ) => {
      const originalMethod = descriptor.value;
      this.emitter.on(name, originalMethod.bind(target));
      return descriptor;
    };
  }

  /**
   * Register event handlers manually
   */
  on(event: 'chat', handler: EventHandler): void;
  on(event: 'message', handler: EventHandler): void;
  on(event: 'new_member', handler: EventHandler): void;
  on(event: 'del_member', handler: EventHandler): void;
  on(event: 'feed', handler: EventHandler): void;
  on(event: 'unknown', handler: EventHandler): void;
  on(event: 'error', handler: ErrorHandler): void;
  on(event: string, handler: EventHandler | ErrorHandler): void {
    this.eventManager.on(event as any, handler as any);
  }

  /**
   * Remove event handler
   */
  off(event: string, handler: EventHandler | ErrorHandler): void {
    this.eventManager.off(event, handler as any);
  }

  /**
   * Register a controller with the bot
   */
  addController(controller: BaseController): void {
    this.controllerManager.addController(controller);
  }

  /**
   * Register multiple controllers
   */
  addControllers(...controllers: BaseController[]): void {
    this.controllerManager.addControllers(...controllers);
  }

  /**
   * Register controllers from constructor classes
   */
  registerControllers(controllerClasses: Array<new () => any>): void {
    this.controllerManager.registerControllers(controllerClasses);
  }

  /**
   * Start the bot and connect to Iris server
   */
  async run(): Promise<void> {
    const generation = ++this.runGeneration;
    // 시작 중(await 사이)에 stop() 이 불렸는지
    const stoppedDuringStartup = () => generation !== this.runGeneration;

    // Run bootstrap handlers first
    try {
      this.logger.info('Running bootstrap handlers...');
      await this.batchScheduler.runBootstrap();
    } catch (error) {
      this.logger.error('Bootstrap error:', error);
    }
    if (stoppedDuringStartup()) return;

    // Start batch scheduler
    this.batchScheduler.start();
    this.logger.info('Batch scheduler started');

    // Start message queue if enabled
    if (this.messageQueue) {
      this.messageQueue.start();
      this.logger.info('Message queue started');
    }

    // Set up scheduled message handler
    // 스케줄러는 프로세스에 하나뿐이므로 리스너는 봇마다 한 번만 등록하고,
    // stop() 한 봇은 보내지 않습니다 (다시 run() 해도 예약 메시지가 두 번 가지 않게).
    this.running = true;
    if (!this.scheduledMessageListenerAdded) {
      this.scheduledMessageListenerAdded = true;
      this.batchScheduler.onScheduledMessage(
        async (scheduledMessage: ScheduledMessage) => {
          if (!this.running) return;
          try {
            await this.api.reply(
              scheduledMessage.roomId,
              scheduledMessage.message
            );
            this.logger.info(
              `Sent scheduled message to room ${scheduledMessage.roomId}: ${scheduledMessage.message}`
            );
          } catch (error) {
            this.logger.error('Failed to send scheduled message:', error);
          }
        }
      );
    }

    // HTTP 웹훅 모드인 경우
    if (this.httpMode) {
      this.logger.info('Starting in HTTP webhook mode');

      // Initialize bot info
      if (this.multiConnectionMode && this.multiConnectionManager) {
        await this.multiConnectionManager.initializeBotInfo();
        const botId = this.multiConnectionManager.getBotId();
        if (botId) {
          this.messageProcessor.setBotId(botId);
        }
      } else {
        await this.connectionManager.initializeBotInfo();
        const botId = this.connectionManager.getBotId();
        if (botId) {
          this.messageProcessor.setBotId(botId);
        }
      }
      if (stoppedDuringStartup()) return;

      // Start webhook server
      this.webhookManager.start();

      // Keep process alive
      return this.webhookManager.keepAlive();
    }

    // 다중 연결 모드인 경우
    if (this.multiConnectionMode && this.multiConnectionManager) {
      this.logger.info('Starting in Multi-WebSocket mode');

      // 모든 연결 시작 (첫 연결 시도가 끝나면 돌아옴, 재연결은 계속 유지됨)
      await this.multiConnectionManager.connectAll();
      if (stoppedDuringStartup()) return;

      // 연결 상태 주기적 로깅
      this.logConnectionStats();

      // Keep process alive
      return new Promise(() => {});
    }

    // WebSocket 모드 (기본 - 단일 연결)
    this.logger.info('Starting in WebSocket mode');

    // Start WebSocket connection with retry
    await this.connectionManager.connectWithRetry();
  }

  /**
   * 연결 상태 주기적 로깅
   */
  private logConnectionStats(): void {
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.statsTimer = setInterval(() => {
      if (this.multiConnectionManager) {
        const stats = this.multiConnectionManager.getStats();
        this.logger.debug('Connection stats', stats);
      }
      if (this.messageQueue) {
        const queueStats = this.messageQueue.getStats();
        this.logger.debug('Message queue stats', queueStats);
      }
    }, 60000); // 1분마다
  }

  /**
   * 추가 Iris 서버 연결 추가 (런타임)
   */
  addConnection(config: ConnectionConfig): void {
    if (!this.multiConnectionManager) {
      this.logger.warn(
        'Multi-connection mode is not enabled. Enable it with multiConnection: true option.'
      );
      return;
    }
    this.multiConnectionManager.addConnection(config);
  }

  /**
   * 연결 통계 가져오기
   */
  getConnectionStats(): {
    total: number;
    connected: number;
    disconnected: number;
    error: number;
    totalMessages: number;
  } | null {
    if (this.multiConnectionManager) {
      return this.multiConnectionManager.getStats();
    }
    return null;
  }

  /**
   * 메시지 큐 통계 가져오기
   */
  getQueueStats(): {
    queued: number;
    processing: number;
    completed: number;
    failed: number;
    dropped: number;
    avgProcessingTime: number;
  } | null {
    if (this.messageQueue) {
      return this.messageQueue.getStats();
    }
    return null;
  }

  /**
   * Stop the bot
   */
  stop(): void {
    this.running = false;
    this.runGeneration++;

    // Stop batch scheduler
    this.batchScheduler.stop();

    // 연결 통계 로깅 타이머 (다중 연결 모드)
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = undefined;
    }

    // Stop message queue
    if (this.messageQueue) {
      this.messageQueue.stop();
    }

    // Close connections
    this.connectionManager.close();
    if (this.multiConnectionManager) {
      this.multiConnectionManager.close();
    }
    this.webhookManager.stop();

    // Clear static instance
    if (Bot.instance === this) {
      Bot.instance = null;
      setCurrentBot(null);
    }

    this.logger.info('Bot stopped');
  }
}
