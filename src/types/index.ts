/**
 * Common type definitions for the iris application
 */

// Base interfaces
export interface IrisConfig {
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  timeout: number;
  retryAttempts: number;
}

export interface ProcessingOptions {
  async?: boolean;
  timeout?: number;
  retries?: number;
}

export interface ProcessingResult<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  timestamp: Date;
}

// Data types that might be commonly used when porting from Python
export interface DataPoint {
  id: string | number;
  value: any;
  metadata?: Record<string, any>;
}

export interface ProcessingContext {
  requestId: string;
  startTime: Date;
  options: ProcessingOptions;
}

// Utility types
export type AsyncFunction<T = any, R = any> = (input: T) => Promise<R>;
export type SyncFunction<T = any, R = any> = (input: T) => R;
export type ProcessingFunction<T = any, R = any> =
  AsyncFunction<T, R> | SyncFunction<T, R>;

// Event types (useful for porting event-driven Python code)
export interface EventData {
  type: string;
  payload: any;
  timestamp: Date;
}

export type EventHandler<T = any> = (data: T) => void | Promise<void>;

type IrisId = string | number | bigint;

/** 파일 내용으로 쓸 수 있는 입력: Buffer, http(s) 주소, data URI, 파일 경로 */
export type IrisMediaData = Buffer | Uint8Array | string;

/** 이름을 붙여 보내는 이미지 */
export interface IrisNamedImage {
  name: string;
  data: IrisMediaData;
  mime?: string;
}

/** 이미지로 보낼 수 있는 입력: 파일 내용, 또는 이름을 붙인 이미지 */
export type IrisMediaInput = IrisMediaData | IrisNamedImage;

/** Iris `/reply` 의 단일 파일 전송 종류 */
export type IrisFileKind = 'media' | 'video' | 'audio' | 'file';

export interface IrisFileInput {
  /** 카카오톡 첨부 화면에 표시될 파일 이름 */
  name: string;
  data: IrisMediaData;
  mime?: string;
}

/** `GET /config` 응답 */
export interface IrisServerConfig {
  bot_name: string;
  bot_http_port: number;
  web_server_endpoint?: string;
  /** DB 폴링 주기 (ms) */
  db_polling_rate: number;
  /** 메시지 전송 간격 (ms) */
  message_send_rate: number;
  bot_id: number | string;
  /** 이벤트 종류 필터를 설정했을 때만 존재 */
  broadcast_types?: string[] | null;
  [key: string]: any;
}

/** `GET /ex/info` 응답 (Iris-EX 전용. upstream Iris 에는 없음) */
export interface IrisServerInfo {
  /** 예: "Iris-EX" */
  name: string;
  version?: string;
  auth?: {
    enabled: boolean;
    /** env | file | generated | none */
    source?: string;
  };
  tls?: {
    enabled: boolean;
    /** files | self-signed */
    source?: string;
    /** 서버 인증서 SHA-256 지문 (`AB:CD:…`). `tlsFingerprint` 옵션에 넣는 값 */
    fingerprint_sha256?: string;
    not_after_ms?: number;
  };
  realtime?: {
    /** inotify | polling */
    mode?: string;
    active?: boolean;
    [key: string]: any;
  };
  query_write_enabled?: boolean;
  [key: string]: any;
}

/** `POST /config/{name}` 의 name */
export type IrisConfigName =
  | 'endpoint'
  | 'botname'
  | 'dbrate'
  | 'sendrate'
  | 'botport'
  | 'types'
  | 'extension'
  | 'systemevents';

/** `POST /config/{name}` 본문. name 에 맞는 키만 사용됩니다 */
export interface IrisConfigRequest {
  /** name=endpoint */
  endpoint?: string | null;
  /** name=botname (공백 불가) */
  botname?: string | null;
  /** name=dbrate | sendrate (ms) */
  rate?: number | null;
  /** name=botport (1–65535) */
  port?: number | null;
  /** name=types. 빈 배열이면 필터 해제 */
  types?: string[] | null;
  /** name=extension 등 켜고 끄는 항목 */
  enable?: boolean | null;
  [key: string]: any;
}

export interface IrisQueryRequest {
  query: string;
  bind?: any[];
}

export interface IrisRoomSummary {
  id: string;
  name: string | null;
  updatedAt: string | null;
}

export interface IrisRoomInfo {
  id: string;
  name: string | null;
  /** 오픈채팅 링크 ID. 오픈채팅이 아니면 null */
  linkId: string | null;
  isOpenChat: boolean;
  type: string | number | null;
  activeMemberIds: string[];
  lastUpdatedAt: string | null;
  raw: Record<string, any>;
}

export interface IrisRoomLink {
  id: string | null;
  name: string | null;
  url: string | null;
  imageUrl: string | null;
  description: string | null;
  raw: Record<string, any>;
}

export interface IrisMember {
  /** 64비트 값이라 항상 문자열 */
  userId: string;
  /** 방에서 쓰는 이름. 비어 있으면 null */
  nickname: string | null;
  profileImageUrl: string | null;
  privilege?: number;
  raw: Record<string, any>;
}

export interface IrisUserProfile {
  id: string;
  name: string | null;
  profileImageUrl: string | null;
  raw: Record<string, any>;
}

/** `/ws` 이벤트·`/chat/{id}` 응답과 같은 구조 */
export interface IrisChatFrame {
  msg: string;
  /** 방 이름 */
  room: string;
  /** 보낸 사람 이름 */
  sender: string;
  /** chat_logs 행 (복호화됨) */
  json: Record<string, any>;
  extension?: Record<string, any>;
}

export interface IrisChatMessagesOptions {
  limit?: number;
  /** before / after / around 는 하나만 사용 */
  before?: IrisId;
  after?: IrisId;
  around?: IrisId;
  userId?: IrisId;
  /** text, photo 같은 분류 토큰 */
  types?: string[];
  /** epoch seconds */
  fromCreatedAt?: number;
  toCreatedAt?: number;
}

export interface IrisChatMessagesPage {
  items: IrisChatFrame[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface IrisDeletedChat {
  deleted: boolean;
  /** writer = 작성자가 삭제, admin = 방장·부방장이 가림 */
  who: 'writer' | 'admin' | string | null;
  logId: string | null;
  markerId: string | null;
  originalExists: boolean;
  original: IrisChatFrame | null;
  raw: Record<string, any>;
}

export interface IrisReaction {
  id: number;
  emotion_id: string;
  count: number;
  label: string;
  [key: string]: any;
}

export interface IrisSearchOptions {
  limit?: number;
  room?: IrisId;
  userId?: IrisId;
  types?: string[];
  fromCreatedAt?: number;
  toCreatedAt?: number;
}

export interface IrisSearchHit {
  id: string;
  preview: string;
  chat_id?: string | null;
  user_id?: string | null;
  created_at?: string | null;
  type_name?: string | null;
  room_name?: string | null;
  sender_name?: string | null;
  [key: string]: any;
}

export interface ResolveUserNameOptions {
  /** true 면 캐시를 쓰지 않고 다시 조회 */
  refresh?: boolean;
}

export interface IIrisAPI {
  // Core methods matching Python iris API
  reply(
    roomId: IrisId,
    message: string,
    threadId?: IrisId | null
  ): Promise<any>;
  replyMedia(
    roomId: IrisId,
    files: IrisMediaInput | IrisMediaInput[],
    threadId?: IrisId | null
  ): Promise<any>;

  // Enhanced image URL methods
  replyImageUrls(
    roomId: IrisId,
    imageUrls: string[],
    threadId?: IrisId | null
  ): Promise<any>;
  replyImageUrl(
    roomId: IrisId,
    imageUrl: string,
    threadId?: IrisId | null
  ): Promise<any>;
  replyFile(
    roomId: IrisId,
    file: IrisFileInput,
    kind?: IrisFileKind,
    threadId?: IrisId | null
  ): Promise<any>;

  decrypt(
    enc: number,
    b64Ciphertext: string,
    userId?: IrisId | null
  ): Promise<string | null>;
  query(query: string, bind?: any[]): Promise<any[]>;
  queryMany(queries: IrisQueryRequest[]): Promise<any[][]>;
  getInfo(): Promise<any>;
  getConfig(): Promise<IrisServerConfig>;
  setConfig(name: IrisConfigName, value: IrisConfigRequest): Promise<any>;
  getAot(): Promise<any>;

  // Iris HTTP API (rooms / users / chat logs)
  getRooms(limit?: number): Promise<IrisRoomSummary[]>;
  getRoom(roomId: IrisId): Promise<IrisRoomInfo | null>;
  getRoomName(roomId: IrisId): Promise<string | null>;
  getRoomMembers(
    roomId: IrisId,
    options?: { refresh?: boolean }
  ): Promise<IrisMember[]>;
  getRoomMember(
    roomId: IrisId,
    userId: IrisId,
    options?: { refresh?: boolean }
  ): Promise<IrisMember | null>;
  invalidateRoomMembers(roomId?: IrisId): void;
  getRoomLinks(roomId: IrisId): Promise<IrisRoomLink | null>;
  getUser(userId: IrisId): Promise<IrisUserProfile | null>;
  getUserName(userId: IrisId): Promise<string | null>;
  resolveUserName(
    userId: IrisId,
    roomId?: IrisId | null,
    options?: ResolveUserNameOptions
  ): Promise<string | null>;
  getChat(logId: IrisId): Promise<IrisChatFrame | null>;
  getAdjacentChat(
    logId: IrisId,
    direction: 'prev' | 'next',
    n?: number
  ): Promise<IrisChatFrame | null>;
  getChatMessages(
    roomId: IrisId,
    options?: IrisChatMessagesOptions
  ): Promise<IrisChatMessagesPage>;
  getDeletedChat(logId: IrisId): Promise<IrisDeletedChat | null>;
  getReactions(logId: IrisId): Promise<IrisReaction[]>;
  search(query: string, options?: IrisSearchOptions): Promise<IrisSearchHit[]>;
  getProcessStatus(): Promise<any>;
  processCommand(command: 'stop' | 'restart'): Promise<any>;
  deleteChatLogs(
    days: number
  ): Promise<{ deleted: number; cutoffDays: number; raw: any }>;
}

// Re-export models for backward compatibility
// (`export *` 대신 이름을 하나씩 적음. 목록은 ./models/index 와 같음)
export type {
  AudioAttachment,
  AudioChatAttachment,
  BigEmoticonAttachment,
  ChatContextFrameOptions,
  ChatFrameLike,
  DeleteMessageType,
  EmoticonAttachment,
  EmoticonChatAttachment,
  Feedattachment,
  FeedType,
  FeedUser,
  FileAttachment,
  FileChatAttachment,
  GenericFeedType,
  InviteUserFeedType,
  IrisExtension,
  IrisRawData,
  IrisRequest,
  LeaveUserFeedType,
  MapAttachment,
  MapChatAttachment,
  MentionAttachment,
  MentionListAttachment,
  MobileEmoticonAttachment,
  MultiPhotoAttachment,
  MultiPhotoChatAttachment,
  NewMultiPhotoAttachment,
  NormalChatAttachment,
  OldEmoticonAttachment,
  OldEmoticonChatAttachment,
  OpenChatAdminDeleteMessageType,
  OpenChatDemoteManagerType,
  OpenChatHandOverHostType,
  OpenChatHideMessageType,
  OpenChatJoinUserFeedType,
  OpenChatKickedUserType,
  OpenChatPromoteManagerType,
  ParsedAttachmentType,
  ParsedMessageType,
  PCEmoticonAttachment,
  PhotoAttachment,
  PhotoChatAttachment,
  ProfileAttachment,
  ProfileChatAttachment,
  ReplyAttachment,
  ReplyChatAttachment,
  SafeId,
  TalkBoardFeedType,
  VField,
  VFields,
  VideoAttachment,
  VideoChatAttachment,
} from './models/index';
export {
  baseMessageType,
  ChatImage,
  FEED_TYPE_MAP,
  getFeedLogMessage,
  hasPathProperty,
  isAudioAttachment,
  isDeleteMessageFeed,
  isFeedMessage,
  isFileAttachment,
  isInviteUserFeed,
  isLeaveUserFeed,
  isMentionListAttachment,
  isMultiPhotoAttachment,
  isNewMultiPhotoAttachment,
  isOpenChatAdminDeleteMessageFeed,
  isOpenChatDemoteManagerFeed,
  isOpenChatHandOverHostFeed,
  isOpenChatHideMessageFeed,
  isOpenChatJoinUserFeed,
  isOpenChatKickedUserFeed,
  isOpenChatPromoteManagerFeed,
  isPhotoAttachment,
  isReplyAttachment,
  isStringMessage,
  isTalkBoardFeed,
  isVideoAttachment,
  longMessageUrl,
  Message,
  MESSAGE_TYPE_FLAG,
  safeParseMessage,
} from './models/index';
export { Avatar, ChatContext, ErrorContext, Room, User } from './models/index';
