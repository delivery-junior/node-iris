/**
 * Iris 에서 받은 요청을 ChatContext 로 바꿔 이벤트(chat·message·new_member 등)로 나눠 보냄
 */

import { IrisAPI } from '@/services/core/IrisAPI';
import { IrisRequest } from '@/types/models/base';
import { ChatContext } from '@/types/models/classes';
import { Logger } from '@/utils/logger';
import { EventManager } from './EventManager';

export type ApiResolver = (connectionId: string) => IrisAPI | undefined;
export type BotIdResolver = (connectionId?: string) => string | undefined;

export class MessageProcessor {
  private eventManager: EventManager;
  private defaultApi: IrisAPI;
  private apiResolver?: ApiResolver;
  private botId?: string;
  private botIdResolver?: BotIdResolver;
  private logger: Logger;

  constructor(eventManager: EventManager, api: IrisAPI) {
    this.eventManager = eventManager;
    this.defaultApi = api;
    this.logger = new Logger('MessageProcessor');
  }

  /**
   * Set bot ID
   */
  setBotId(botId: string): void {
    this.botId = botId;
  }

  /**
   * Set bot ID resolver.
   * 봇 ID 는 연결이 맺어진 뒤에야 알 수 있고 연결마다 다를 수 있으므로,
   * 메시지를 처리할 때마다 최신 값을 물어봅니다.
   */
  setBotIdResolver(resolver: BotIdResolver): void {
    this.botIdResolver = resolver;
  }

  private getBotId(connectionId?: string): string | undefined {
    return this.botIdResolver?.(connectionId) || this.botId;
  }

  /**
   * Set API resolver for multi-connection support
   * @param resolver - Function that returns API instance for given connection ID
   */
  setApiResolver(resolver: ApiResolver): void {
    this.apiResolver = resolver;
  }

  /**
   * Get appropriate API for the given connection ID
   */
  private getApi(connectionId?: string): IrisAPI {
    if (connectionId && this.apiResolver) {
      const api = this.apiResolver(connectionId);
      if (api) return api;
    }
    return this.defaultApi;
  }

  /**
   * Process incoming Iris request
   */
  async processIrisRequest(req: IrisRequest): Promise<void> {
    // 채팅 이벤트가 아닌 프레임(상태 응답 등)은 처리하지 않음
    if (!req || !req.raw || typeof req.raw !== 'object') {
      this.logger.debug('Ignoring non-chat frame');
      return;
    }
    if (req.raw.chat_id === undefined || req.raw.user_id === undefined) {
      this.logger.debug('Ignoring frame without chat_id/user_id');
      return;
    }

    // Get the connection ID from the request (added by MultiConnectionManager)
    const connectionId = (req as any)._connectionId as string | undefined;

    // Get the appropriate API for this connection
    const api = this.getApi(connectionId);

    // Create ChatContext with the correct API, bot ID and connection ID
    const chat = ChatContext.fromFrame(
      {
        room: req.room,
        sender: req.sender,
        json: req.raw,
        extension: req.extension,
      },
      api,
      { botId: this.getBotId(connectionId), connectionId }
    );

    // 긴 메시지는 본문을 다 내려받은 뒤에 핸들러로 넘김 (irispy-client 와 동일)
    await chat.message.ready;

    await this.processChat(chat);
  }

  /**
   * Process chat context and emit appropriate events
   */
  private async processChat(chat: ChatContext): Promise<void> {
    this.eventManager.emit('chat', [chat]);

    const origin = chat.message.v?.origin;
    const messageType = chat.message.type;
    const isFeedMessage = chat.message.isFeedMessage();

    this.logger.debug('Processing chat message', {
      origin,
      messageType,
      isFeedMessage,
      rawMessage: chat.message.msg,
      vField: chat.message.v,
    });

    switch (origin) {
      case 'MSG':
      case 'WRITE':
        this.logger.debug('Emitting message event');
        this.eventManager.emit('message', [chat]);
        break;
      case 'NEWMEM':
        this.logger.debug('Emitting new_member event');
        this.eventManager.emit('new_member', [chat]);
        break;
      case 'DELMEM':
        this.logger.debug('Emitting del_member event');
        this.eventManager.emit('del_member', [chat]);
        break;
      // Feed message origins
      case 'SYNCDLMSG':
      case 'SYNCMODMSG':
      case 'JOINLINK':
      case 'SYNCJOIN': // 봇 계정 자신의 입장 (다른 기기에서 동기화)
      case 'KICKED':
      case 'SYNCMEMT':
      case 'SYNCREWR':
      case 'FEED':
        this.logger.debug('Emitting feed event', { origin, isFeedMessage });
        this.eventManager.emit('feed', [chat]);
        break;
      default:
        this.logger.debug('Emitting unknown event', { origin });
        this.eventManager.emit('unknown', [chat]);
        break;
    }
  }
}
