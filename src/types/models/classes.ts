/**
 * Core classes for node-iris: Room, User, Avatar, ChatContext, ErrorContext
 */

import type {
  IIrisAPI,
  IrisFileInput,
  IrisFileKind,
  IrisMediaInput,
  IrisReplyOptions,
} from '@/types';
import { idToString, safeJsonParseWithReviver, toSafeId } from '@/utils';
import { Logger } from '@/utils/logger';
import axios from 'axios';
import type { IrisExtension, IrisRawData, SafeId, VField } from './base';
import { Message } from './message';

const avatarLogger = new Logger('Avatar');
const contextLogger = new Logger('ChatContext');

function hasId(value: unknown): value is number | string | bigint {
  return value !== undefined && value !== null && value !== '';
}

function nonEmpty(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export class Room {
  public id: SafeId;
  public name: string;
  private _api: IIrisAPI;
  private _type?: string | null;

  constructor(id: number | string | bigint, name: string, api: IIrisAPI) {
    this.id = toSafeId(id);
    this.name = name;
    this._api = api;
  }

  /**
   * Get ID as string for API compatibility
   */
  getIdAsString(): string {
    return idToString(this.id);
  }

  /**
   * Get ID as BigInt for numeric operations
   */
  getIdAsBigInt(): bigint {
    return this.id;
  }

  async getType(): Promise<string | null> {
    if (this._type !== undefined) {
      return this._type as string | null;
    }

    try {
      const results = await this._api.query(
        'SELECT type FROM chat_rooms WHERE id = ?',
        [this.getIdAsString()]
      );

      if (results && results[0]) {
        this._type = results[0].type;
        return this._type as string | null;
      }

      this._type = null;
      return null;
    } catch (error) {
      this._type = null;
      return null;
    }
  }

  toString(): string {
    return `Room(id=${this.getIdAsString()}, name=${this.name})`;
  }
}

export class Avatar {
  private _id: SafeId;
  private _chatId: SafeId;
  private _api: IIrisAPI;
  private _botId?: SafeId;
  private _url?: string | null;
  private _img?: Buffer | null;

  constructor(
    id: number | string | bigint,
    chatId: number | string | bigint,
    api: IIrisAPI,
    botId?: number | string | bigint
  ) {
    this._id = toSafeId(id);
    this._chatId = toSafeId(chatId);
    this._api = api;
    this._botId = hasId(botId) ? toSafeId(botId) : undefined;
  }

  getIdAsString(): string {
    return idToString(this._id);
  }

  getChatIdAsString(): string {
    return idToString(this._chatId);
  }

  getIdAsBigInt(): bigint {
    return this._id;
  }

  /**
   * 프로필 이미지 주소.
   * 오픈채팅 멤버는 방에서 쓰는 프로필, 그 외에는 Iris 가 아는 프로필을 돌려줍니다.
   */
  async getUrl(): Promise<string | null> {
    if (this._url !== undefined) {
      return this._url as string | null;
    }

    const userId = this.getIdAsString();
    const chatId = this.getChatIdAsString();
    let url: string | null = null;

    try {
      if (this._botId !== undefined && this._id === this._botId) {
        // 봇 자신: 이 방(오픈채팅)에서 쓰는 프로필
        const rows = await this._api.query(
          'SELECT T2.o_profile_image_url FROM chat_rooms AS T1 JOIN db2.open_profile AS T2 ON T1.link_id = T2.link_id WHERE T1.id = ?',
          [chatId]
        );
        url = nonEmpty(rows[0]?.o_profile_image_url);
      } else {
        const rows = await this._api.query(
          'SELECT original_profile_image_url, enc FROM db2.open_chat_member WHERE user_id = ? ORDER BY (involved_chat_id = ?) DESC LIMIT 1',
          [userId, chatId]
        );
        url = nonEmpty(rows[0]?.original_profile_image_url);
      }
    } catch {
      // 아래 조회로 넘어감
    }

    if (!url) {
      try {
        const member = await this._api.getRoomMember(chatId, userId);
        url = member?.profileImageUrl ?? null;
        if (!url) {
          url = (await this._api.getUser(userId))?.profileImageUrl ?? null;
        }
      } catch {
        url = null;
      }
    }

    this._url = url;
    return url;
  }

  async getImg(): Promise<Buffer | null> {
    if (this._img !== undefined) {
      return this._img;
    }

    const url = await this.getUrl();

    if (!url) {
      this._img = null;
      return null;
    }

    // 프로필 이미지 URL 은 http(s) 만 받음 (file:, data: 등은 내려받지 않음)
    if (!/^https?:\/\//i.test(url)) {
      this._img = null;
      return null;
    }

    try {
      // Semgrep rules_lgpl_javascript_ssrf_rule-node-ssrf 오탐: 카카오톡 DB 의 프로필 이미지 URL(http/https 만)
      // nosemgrep
      const response = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 15000,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; node-iris)' },
      });
      this._img = Buffer.from(response.data);
      return this._img;
    } catch (error) {
      avatarLogger.error('Failed to load avatar image:', error);
      this._img = null;
      return null;
    }
  }

  toString(): string {
    return `Avatar(url=${this._url})`;
  }
}

export class User {
  public id: SafeId;
  public avatar: Avatar;
  private _chatId: SafeId;
  private _api: IIrisAPI;
  private _name?: string | null;
  private _namePromise?: Promise<string | null>;
  private _botId?: SafeId;
  private _type?: string | null;

  constructor(
    id: number | string | bigint,
    chatId: number | string | bigint,
    api: IIrisAPI,
    name?: string | null,
    botId?: number | string | bigint
  ) {
    this.id = toSafeId(id);
    this._chatId = toSafeId(chatId);
    this._api = api;
    // 빈 이름은 "모름"으로 보고 getName() 에서 다시 찾음 (irispy-client 와 동일)
    this._name = nonEmpty(name) !== null ? (name as string) : undefined;
    this._botId = hasId(botId) ? toSafeId(botId) : undefined;
    this.avatar = new Avatar(this.id, this._chatId, api, this._botId);
  }

  getIdAsString(): string {
    return idToString(this.id);
  }

  getChatIdAsString(): string {
    return idToString(this._chatId);
  }

  getIdAsBigInt(): bigint {
    return this.id;
  }

  /** 이 사용자가 봇 자신인지 */
  isBot(): boolean {
    return this._botId !== undefined && this.id === this._botId;
  }

  /**
   * 표시 이름. 이벤트에 이름이 실려 왔으면 그 값을, 없으면 Iris 에서 찾습니다.
   * `{ refresh: true }` 를 주면 받아 둔 값을 버리고 다시 조회합니다.
   */
  async getName(options: { refresh?: boolean } = {}): Promise<string | null> {
    if (!options.refresh && this._name !== undefined) {
      return this._name as string | null;
    }

    if (!options.refresh && this._namePromise) {
      return this._namePromise;
    }

    const task = this.lookupName(!!options.refresh)
      .catch(() => null)
      .then((name) => {
        this._name = name;
        return name;
      });
    this._namePromise = task;

    try {
      return await task;
    } finally {
      if (this._namePromise === task) this._namePromise = undefined;
    }
  }

  private async lookupName(refresh: boolean): Promise<string | null> {
    const userId = this.getIdAsString();
    const chatId = this.getChatIdAsString();

    if (this.isBot()) {
      // 봇 자신: 이 방(오픈채팅)에서 쓰는 프로필 이름
      try {
        const rows = await this._api.query(
          'SELECT T2.nickname FROM chat_rooms AS T1 JOIN db2.open_profile AS T2 ON T1.link_id = T2.link_id WHERE T1.id = ?',
          [chatId]
        );
        const name = nonEmpty(rows[0]?.nickname);
        if (name) return name;
      } catch {
        // 아래 공통 조회로 넘어감
      }
    }

    return this._api.resolveUserName(userId, chatId, { refresh });
  }

  /**
   * 오픈채팅 권한: HOST / MANAGER / NORMAL / BOT / UNKNOWN.
   * 오픈채팅 프로필이 아니면 REAL_PROFILE.
   */
  async getType(): Promise<string | null> {
    if (this._type !== undefined) {
      return this._type;
    }

    try {
      let results: any[];

      if (this.isBot()) {
        results = await this._api.query(
          'SELECT T2.link_member_type FROM chat_rooms AS T1 INNER JOIN db2.open_profile AS T2 ON T1.link_id = T2.link_id WHERE T1.id = ?',
          [this.getChatIdAsString()]
        );
      } else {
        results = await this._api.query(
          'SELECT link_member_type FROM db2.open_chat_member WHERE user_id = ? ORDER BY (involved_chat_id = ?) DESC LIMIT 1',
          [this.getIdAsString(), this.getChatIdAsString()]
        );
      }

      const rawType = results[0]?.link_member_type;
      if (rawType === undefined || rawType === null || rawType === '') {
        // 오픈채팅 멤버로 등록돼 있지 않음 = 실제 프로필
        this._type = 'REAL_PROFILE';
        return this._type;
      }

      switch (parseInt(String(rawType), 10)) {
        case 1:
          this._type = 'HOST';
          break;
        case 2:
          this._type = 'NORMAL';
          break;
        case 4:
          this._type = 'MANAGER';
          break;
        case 8:
          this._type = 'BOT';
          break;
        default:
          this._type = 'UNKNOWN';
      }

      return this._type;
    } catch (error) {
      this._type = 'REAL_PROFILE';
      return this._type;
    }
  }

  toString(): string {
    return `User(name=${this._name})`;
  }
}

/** `/ws` 프레임·`api.getChat()` 결과처럼 ChatContext 로 바꿀 수 있는 값 */
export interface ChatFrameLike {
  room?: string;
  sender?: string;
  json: IrisRawData;
  extension?: IrisExtension;
}

export interface ChatContextFrameOptions {
  botId?: number | string | bigint;
  connectionId?: string;
}

export class ChatContext {
  public room: Room;
  public sender: User;
  public message: Message;
  public raw: IrisRawData;
  public api: IIrisAPI;

  /**
   * Connection ID for multi-connection support
   * Identifies which WebSocket connection this message came from
   */
  public connectionId?: string;

  /**
   * Iris 확장 정보. Iris 설정에서 extension 을 켰을 때만 값이 있습니다.
   */
  public extension?: IrisExtension;

  private _botId?: SafeId;

  constructor(
    room: Room,
    sender: User,
    message: Message,
    raw: IrisRawData,
    api: IIrisAPI,
    connectionId?: string,
    botId?: number | string | bigint
  ) {
    this.room = room;
    this.sender = sender;
    this.message = message;
    this.raw = raw;
    this.api = api;
    this.connectionId = connectionId;
    this._botId = hasId(botId) ? toSafeId(botId) : undefined;
  }

  /**
   * Iris 이벤트(`/ws` 프레임, `/chat/{id}` 응답)로 ChatContext 를 만듭니다.
   */
  static fromFrame(
    frame: ChatFrameLike,
    api: IIrisAPI,
    options: ChatContextFrameOptions = {}
  ): ChatContext {
    const raw = frame.json;

    let v: VField = {};
    try {
      if (typeof raw.v === 'string') {
        v = (safeJsonParseWithReviver(raw.v) as VField) || {};
      } else if (typeof raw.v === 'object' && raw.v !== null) {
        v = raw.v as VField;
      }
    } catch {
      // v 가 깨져 있어도 메시지 자체는 처리함
    }

    const room = new Room(toSafeId(raw.chat_id), frame.room ?? '', api);
    const sender = new User(
      toSafeId(raw.user_id),
      room.id,
      api,
      frame.sender,
      options.botId
    );
    const message = new Message(
      toSafeId(raw.id),
      parseInt(String(raw.type), 10),
      raw.message || '',
      raw.attachment || '',
      v
    );

    const chat = new ChatContext(
      room,
      sender,
      message,
      raw,
      api,
      options.connectionId,
      options.botId
    );
    if (frame.extension && typeof frame.extension === 'object') {
      chat.extension = frame.extension;
    }
    return chat;
  }

  /**
   * 봇 자신이 보낸 메시지인지 (봇 ID 를 아직 모르면 Iris 가 준 표시를 사용)
   */
  isMine(): boolean {
    if (this.sender.isBot()) return true;
    if (this.extension?.is_mine === true) return true;
    return this.message.v?.isMine === true;
  }

  /** 이 메시지가 속한 스레드 ID. 스레드가 아니면 null */
  getThreadId(): string | null {
    const threadId = this.raw?.thread_id;
    if (threadId === undefined || threadId === null || threadId === '') {
      return null;
    }
    return String(threadId);
  }

  private targetRoomId(roomId?: string | number | bigint): string {
    return roomId !== undefined && roomId !== null && roomId !== ''
      ? idToString(roomId)
      : this.room.getIdAsString();
  }

  /**
   * 텍스트 답장. 이전에는 아무것도 돌려주지 않았고, 이제 `/reply` 응답을 돌려줍니다.
   * `options.confirm` 을 주면 방에 나간 것을 확인한 결과(`IrisReplyResult`)입니다 (Iris-EX)
   */
  async reply(
    message: string,
    roomId?: string | number | bigint,
    threadId?: string | number | bigint | null,
    options?: IrisReplyOptions
  ): Promise<any> {
    return this.api.reply(
      this.targetRoomId(roomId),
      message,
      threadId,
      options
    );
  }

  async replyMedia(
    files: IrisMediaInput | IrisMediaInput[],
    roomId?: string | number | bigint,
    threadId?: string | number | bigint | null,
    options?: IrisReplyOptions
  ): Promise<any> {
    return this.api.replyMedia(
      this.targetRoomId(roomId),
      files,
      threadId,
      options
    );
  }

  /**
   * Reply with images from URLs - automatically downloads and converts to base64
   * @param imageUrls - Array of image URLs to download and send
   * @param roomId - Optional room ID (defaults to current room)
   */
  async replyImageUrls(
    imageUrls: string[],
    roomId?: string | number | bigint,
    threadId?: string | number | bigint | null,
    options?: IrisReplyOptions
  ): Promise<any> {
    return this.api.replyImageUrls(
      this.targetRoomId(roomId),
      imageUrls,
      threadId,
      options
    );
  }

  /**
   * Reply with a single image from URL
   * @param imageUrl - Image URL to download and send
   * @param roomId - Optional room ID (defaults to current room)
   */
  async replyImageUrl(
    imageUrl: string,
    roomId?: string | number | bigint,
    threadId?: string | number | bigint | null,
    options?: IrisReplyOptions
  ): Promise<any> {
    return this.api.replyImageUrl(
      this.targetRoomId(roomId),
      imageUrl,
      threadId,
      options
    );
  }

  /**
   * 동영상·음성·파일 답장 (한 번에 하나)
   */
  async replyFile(
    file: IrisFileInput,
    kind: IrisFileKind = 'media',
    roomId?: string | number | bigint,
    threadId?: string | number | bigint | null,
    options?: IrisReplyOptions
  ): Promise<any> {
    return this.api.replyFile(
      this.targetRoomId(roomId),
      file,
      kind,
      threadId,
      options
    );
  }

  /**
   * 답장 메시지라면 원본 메시지를 가져옵니다. 답장이 아니거나 원본이 없으면 null
   */
  async getSource(): Promise<ChatContext | null> {
    const sourceLogId = this.getSourceLogId();
    if (!sourceLogId) {
      return null;
    }

    try {
      const frame = await this.api.getChat(sourceLogId);
      if (frame) return this.contextFromFrame(frame);

      // 구버전 Iris: DB 에서 직접 읽음
      const rows = await this.api.query(
        'SELECT * FROM chat_logs WHERE id = ?',
        [sourceLogId]
      );
      return rows[0] ? await this.contextFromRecord(rows[0]) : null;
    } catch (error) {
      contextLogger.error('Failed to get source message:', error);
      return null;
    }
  }

  /** 같은 방에서 n번째 다음 메시지. 없으면 null */
  async getNextChat(n: number = 1): Promise<ChatContext | null> {
    return this.getAdjacent('next', n);
  }

  /** 같은 방에서 n번째 이전 메시지. 없으면 null */
  async getPreviousChat(n: number = 1): Promise<ChatContext | null> {
    return this.getAdjacent('prev', n);
  }

  private getSourceLogId(): string | null {
    let attachment: any = this.message.attachment;

    if (typeof attachment === 'string' && attachment.trim().startsWith('{')) {
      try {
        attachment = safeJsonParseWithReviver(attachment);
      } catch {
        return null;
      }
    }

    if (!attachment || typeof attachment !== 'object') return null;
    const source = attachment.src_logId;
    if (source === undefined || source === null || source === '') return null;

    const id = String(source);
    return /^\d+$/.test(id) && id !== '0' ? id : null;
  }

  private async getAdjacent(
    direction: 'prev' | 'next',
    n: number
  ): Promise<ChatContext | null> {
    const count = Math.floor(n);
    if (!Number.isFinite(count) || count < 1) {
      return null;
    }

    try {
      const frame = await this.api.getAdjacentChat(
        this.message.getIdAsString(),
        direction,
        count
      );
      if (frame) return this.contextFromFrame(frame);

      // 구버전 Iris: prev_id 사슬을 따라 DB 에서 직접 찾음
      const record =
        direction === 'prev'
          ? await this.queryPreviousRecord(count)
          : await this.queryNextRecord(count);
      return record ? await this.contextFromRecord(record) : null;
    } catch (error) {
      contextLogger.error(`Failed to get ${direction} chat:`, error);
      return null;
    }
  }

  private async queryPreviousRecord(n: number): Promise<IrisRawData | null> {
    const rows = await this.api.query(
      `WITH RECURSIVE ChatHistory AS (
         SELECT * FROM chat_logs WHERE id = ?
         UNION ALL
         SELECT c.* FROM chat_logs c JOIN ChatHistory h ON c.id = h.prev_id
       )
       SELECT * FROM ChatHistory LIMIT 1 OFFSET CAST(? AS INTEGER)`,
      [this.message.getIdAsString(), n]
    );
    return rows[0] ?? null;
  }

  private async queryNextRecord(n: number): Promise<IrisRawData | null> {
    const rows = await this.api.query(
      `WITH RECURSIVE ChatHistory AS (
         SELECT *, 0 AS depth FROM chat_logs WHERE id = ?
         UNION ALL
         SELECT c.*, h.depth + 1 FROM chat_logs c
         JOIN ChatHistory h ON c.prev_id = h.id
         WHERE h.depth < 100 AND c.prev_id IS NOT NULL
       )
       SELECT * FROM ChatHistory WHERE depth = CAST(? AS INTEGER) LIMIT 1`,
      [this.message.getIdAsString(), n]
    );
    return rows[0] ?? null;
  }

  private async contextFromFrame(frame: ChatFrameLike): Promise<ChatContext> {
    const chat = ChatContext.fromFrame(
      { ...frame, room: frame.room || this.room.name },
      this.api,
      { botId: this._botId, connectionId: this.connectionId }
    );
    await chat.message.ready;
    return chat;
  }

  private async contextFromRecord(record: IrisRawData): Promise<ChatContext> {
    let senderName: string | null = null;
    try {
      senderName = await this.api.resolveUserName(
        String(record.user_id),
        String(record.chat_id)
      );
    } catch {
      senderName = null;
    }

    return this.contextFromFrame({
      room: this.room.name,
      sender: senderName ?? undefined,
      json: record,
    });
  }
}

export class ErrorContext {
  public event: string;
  public func: Function;
  public exception: Error;
  public args: any[];

  constructor(event: string, func: Function, exception: Error, args: any[]) {
    this.event = event;
    this.func = func;
    this.exception = exception;
    this.args = args;
  }

  toString(): string {
    return `ErrorContext(event=${this.event}, error=${this.exception.message})`;
  }
}
