/**
 * Message class and related types
 */

import { idToString, safeJsonParseWithReviver, toSafeId } from '@/utils';
import { Logger } from '@/utils/logger';
import axios from 'axios';
import type { ParsedAttachmentType } from './attachment-types';
import type { SafeId, VField } from './base';
import type { ParsedMessageType } from './feed-types';
import {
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
  safeParseMessage,
} from './utils';

// 메시지마다 Logger 를 새로 만들지 않도록 모듈에서 한 번만 생성
const attachmentLogger = new Logger('Models: safeParseAttachment');
const replyLogger = new Logger('validateReplyAttachment');
const messageLogger = new Logger('Message');
const chatImageLogger = new Logger('ChatImage');

/**
 * 카카오톡 메시지 타입에 붙는 16384 비트(오픈채팅 등)를 뗀 기본 타입.
 * 예: 16385 → 1(텍스트), 16386 → 2(사진)
 */
export const MESSAGE_TYPE_FLAG = 16384;

export function baseMessageType(type: number): number {
  return Number.isFinite(type) && type >= MESSAGE_TYPE_FLAG
    ? type & ~MESSAGE_TYPE_FLAG
    : type;
}

/** 3900자를 넘는 긴 메시지 본문을 내려주는 카카오 서버 */
const LONG_MESSAGE_HOST = 'dn-m.talk.kakao.com';

/**
 * 긴 메시지 첨부의 `path` 로 본문 URL 을 만듭니다. `path` 는 메시지에 실려 오는 값이므로
 * 결과가 항상 `https://dn-m.talk.kakao.com/` 아래가 되도록 확인하고, 아니면 null.
 */
export function longMessageUrl(path: unknown): string | null {
  if (typeof path !== 'string' || path === '') return null;
  let url: URL;
  try {
    // 앞의 '/' 를 떼서 `//다른호스트/...` 처럼 호스트가 바뀌지 않게 함
    url = new URL(path.replace(/^[/\\]+/, ''), `https://${LONG_MESSAGE_HOST}/`);
  } catch {
    return null;
  }
  return url.protocol === 'https:' && url.host === LONG_MESSAGE_HOST
    ? url.href
    : null;
}

// 첨부파일 파싱 함수들

// bigint ID를 안전하게 검증하는 헬퍼 함수
function isValidId(value: any): boolean {
  // null 또는 undefined 체크
  if (value === null || value === undefined) {
    return false;
  }

  // BigInt 타입 처리 (lossless-json에서 정수를 BigInt로 파싱함)
  if (typeof value === 'bigint') {
    return true; // 모든 BigInt 값(0n 포함)을 유효한 것으로 간주
  }

  // 문자열 타입 처리
  if (typeof value === 'string') {
    return value !== ''; // 빈 문자열이 아니면 유효
  }

  // 숫자 타입 처리 (0 포함)
  if (typeof value === 'number') {
    return true; // 모든 숫자 값(0, NaN 포함)을 유효한 것으로 간주
  }

  // 기타 truthy 값들
  return !!value;
}

function validateMentionListAttachment(obj: any): boolean {
  if (!obj || !Array.isArray(obj.mentions)) {
    return false;
  }

  // mentions 배열의 각 요소가 유효한 user_id를 가지는지 확인
  return obj.mentions.every(
    (mention: any) => mention && isValidId(mention.user_id)
  );
}

function validatePhotoAttachment(obj: any): boolean {
  return obj && ((obj.url && obj.w && obj.h) || obj.imageUrl);
}

function validateVideoAttachment(obj: any): boolean {
  return obj && obj.url && obj.d;
}

function validateAudioAttachment(obj: any): boolean {
  return obj && obj.url && obj.d && obj.s;
}

function validateReplyAttachment(obj: any): boolean {
  const result =
    obj &&
    isValidId(obj.src_logId) &&
    isValidId(obj.src_linkId) &&
    isValidId(obj.src_userId) &&
    (typeof obj.attach_type === 'number' ||
      typeof obj.src_type === 'number' ||
      !isNaN(Number(obj.attach_type)) ||
      !isNaN(Number(obj.src_type)));

  if (!result) {
    replyLogger.debug('Validation failed:', {
      hasObj: !!obj,
      srcLogId: obj?.src_logId,
      srcLinkId: obj?.src_linkId,
      srcUserId: obj?.src_userId,
      hasSrcLogId: isValidId(obj?.src_logId),
      hasSrcLinkId: isValidId(obj?.src_linkId),
      hasSrcUserId: isValidId(obj?.src_userId),
      attachType: obj?.attach_type,
      srcType: obj?.src_type,
      attachTypeIsNumber: typeof obj?.attach_type === 'number',
      srcTypeIsNumber: typeof obj?.src_type === 'number',
      attachTypeCanParse: !isNaN(Number(obj?.attach_type)),
      srcTypeCanParse: !isNaN(Number(obj?.src_type)),
    });
  }

  return result;
}

function validateFileAttachment(obj: any): boolean {
  return obj && obj.name && obj.url && obj.size;
}

function validateProfileAttachment(obj: any): boolean {
  return (
    obj &&
    isValidId(obj.accountId) &&
    isValidId(obj.userid) &&
    obj.nickName &&
    typeof obj.userType === 'number'
  );
}

function validateNewMultiPhotoAttachment(obj: any): boolean {
  return obj && obj.C;
}

function validateMultiPhotoAttachment(obj: any): boolean {
  return obj && Array.isArray(obj.imageUrls);
}

function safeParseAttachment(
  attachment: any,
  messageType: number
): ParsedAttachmentType {
  // null이거나 빈 문자열인 경우
  if (!attachment || attachment === '') {
    return null;
  }

  const logger = attachmentLogger;
  const baseType = baseMessageType(messageType);

  try {
    // 문자열인 경우 JSON 파싱 시도
    let parsed = attachment;
    if (typeof attachment === 'string') {
      logger.debug(
        `Parsing attachment string for type ${messageType}:`,
        attachment
      );
      try {
        parsed = safeJsonParseWithReviver(attachment);
        logger.debug(`Successfully parsed attachment:`, parsed);
      } catch (parseError) {
        logger.warn(`JSON parsing failed for type ${messageType}:`, parseError);
        // JSON 파싱 실패 시 원본 문자열 반환
        return attachment;
      }
    }

    // 메시지 타입에 따른 첨부파일 검증 및 타입 캐스팅
    switch (baseType) {
      case 1: // NormalChat - MentionListAttachment | null | ''
        if (!parsed || parsed === '') return null;
        if (validateMentionListAttachment(parsed)) {
          return parsed;
        }
        // 3900자를 넘는 긴 메시지는 본문 위치(path)를 첨부로 보냄
        if (parsed && typeof parsed === 'object' && 'path' in parsed) {
          return parsed;
        }
        return null;

      case 2: // PhotoChat
        if (validatePhotoAttachment(parsed)) {
          return parsed;
        }
        break;

      case 3: // VideoChat
        if (validateVideoAttachment(parsed)) {
          return parsed;
        }
        break;

      case 5: // AudioChat
        if (validateAudioAttachment(parsed)) {
          return parsed;
        }
        break;

      case 17: // ProfileChat
        if (validateProfileAttachment(parsed)) {
          return parsed;
        }
        break;

      case 18: // FileChat
        if (validateFileAttachment(parsed)) {
          return parsed;
        }
        break;

      case 26: // ReplyChat
        logger.debug(`Validating reply attachment:`, parsed);
        if (validateReplyAttachment(parsed)) {
          logger.debug(`Reply attachment validation passed`);
          return parsed;
        } else {
          logger.warn(`Reply attachment validation failed. Fields:`, {
            src_logId: parsed?.src_logId,
            src_type: parsed?.src_type,
            attach_type: parsed?.attach_type,
            hasAllFields: !!(
              parsed?.src_logId &&
              (parsed?.src_type !== undefined ||
                parsed?.attach_type !== undefined)
            ),
          });
        }
        break;

      case 27: // MultiPhotoChat (legacy)
        if (validateMultiPhotoAttachment(parsed)) {
          return parsed;
        }
        break;

      case 71: // NewMultiPhotoChat
        if (validateNewMultiPhotoAttachment(parsed)) {
          return parsed;
        }
        break;

      default:
        // 기타 메시지 타입의 경우 기본 검증 없이 반환
        return parsed;
    }

    // 검증 실패 시 원본 반환
    logger.warn(`Attachment validation failed for type ${messageType}`);
    return attachment;
  } catch (error) {
    logger.error('Failed to parse attachment:', error);
    return attachment;
  }
}

export class Message {
  public id: SafeId;
  public type: number;
  public msg: ParsedMessageType;
  public attachment: ParsedAttachmentType;
  public v: VField | null;
  public command = '';
  public param?: string;
  public hasParam = false;
  public image?: ChatImage;

  /**
   * 메시지 본문이 다 준비되면 끝나는 Promise.
   * 3900자를 넘는 긴 메시지는 본문을 따로 내려받으므로, 전체 내용이 필요하면
   * `await message.ready` 후에 `msg` 를 읽으세요. (봇 이벤트로 전달되는
   * 메시지는 이미 준비가 끝난 상태입니다.)
   */
  public ready: Promise<void> = Promise.resolve();

  constructor(
    id: number | string | bigint,
    type: number,
    msg: string,
    attachment: any,
    v: VField
  ) {
    this.id = toSafeId(id);
    this.type = type;
    // 피드는 항상 타입 0 입니다. 일반 대화(타입 1 등)에 피드처럼 생긴 JSON 을
    // 적어 보내도 피드로 해석하지 않도록 타입 0 일 때만 파싱합니다.
    const base = baseMessageType(type);
    this.msg =
      base === 0 || !Number.isFinite(base) ? safeParseMessage(msg) : msg || '';
    this.v = v;

    // Parse attachment with type-specific validation
    this.attachment = safeParseAttachment(attachment, type);

    // Parse command and param
    if (isStringMessage(this.msg)) {
      this.setText(this.msg);
    } else {
      // 피드 메시지의 경우 command는 빈 문자열
      this.command = '';
      this.hasParam = false;
      this.param = undefined;
    }

    // Check if message contains image
    const imageTypes = [71, 27, 2];
    if (imageTypes.includes(this.baseType)) {
      this.image = new ChatImage(this);
    }

    // Handle long messages with attachment path
    if (
      isStringMessage(this.msg) &&
      this.msg.length >= 3900 &&
      this.attachment &&
      hasPathProperty(this.attachment)
    ) {
      this.ready = this.loadLongMessage();
    }
  }

  /**
   * 16384 비트를 뗀 기본 메시지 타입 (1=텍스트, 2=사진 …).
   * 타입 판별 메서드(isNormalMessage 등)는 모두 이 값을 기준으로 합니다.
   */
  get baseType(): number {
    return baseMessageType(this.type);
  }

  getIdAsString(): string {
    return idToString(this.id);
  }

  getIdAsBigInt(): bigint {
    return this.id;
  }

  /** 첫 단어를 command, 나머지를 param 으로 나눕니다 */
  private setText(text: string): void {
    const parts = text.split(' ');
    this.command = parts[0] || '';
    this.hasParam = parts.length > 1;
    this.param = this.hasParam ? parts.slice(1).join(' ') : undefined;
  }

  private async loadLongMessage(): Promise<void> {
    try {
      if (!this.attachment || !hasPathProperty(this.attachment)) {
        return;
      }

      const url = longMessageUrl(this.attachment.path);
      if (!url) {
        messageLogger.warn('Ignoring long message with an invalid path');
        return;
      }
      // Semgrep rules_lgpl_javascript_ssrf_rule-node-ssrf 오탐: longMessageUrl() 가 호스트를 dn-m.talk.kakao.com 으로 고정
      // nosemgrep
      const response = await axios.get(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; node-iris)' },
        timeout: 10000,
        responseType: 'text',
        responseEncoding: 'utf8',
        // 본문이 JSON 처럼 생겨도 그대로 문자열로 받음
        transformResponse: [(data) => data],
      });

      if (typeof response.data === 'string' && response.data.length > 0) {
        this.msg = response.data;
        this.setText(response.data);
      }
    } catch (error) {
      // 내려받지 못하면 잘린 본문을 그대로 사용
      messageLogger.error('Failed to load long message:', error);
    }
  }

  toString(): string {
    if (isStringMessage(this.msg)) {
      return `Message(id=${this.id}, type=${this.type}, msg="${this.msg}")`;
    } else if (isFeedMessage(this.msg)) {
      return `Message(id=${this.id}, type=${this.type}, feedType=${this.msg.feedType}, msg=${getFeedLogMessage(this.msg)})`;
    } else {
      return `Message(id=${this.id}, type=${this.type}, msg=unknown)`;
    }
  }

  // 메시지 타입 확인을 위한 헬퍼 메서드들
  isStringMessage(): boolean {
    return isStringMessage(this.msg);
  }

  isFeedMessage(): boolean {
    return isFeedMessage(this.msg);
  }

  getFeedLogMessage(): string {
    return getFeedLogMessage(this.msg);
  }

  // 메시지 타입별 확인 메서드들
  isNormalMessage(): boolean {
    return this.baseType === 1; // 일반 텍스트 메시지
  }

  isPhotoMessage(): boolean {
    return this.baseType === 2; // 사진 메시지
  }

  isVideoMessage(): boolean {
    return this.baseType === 3; // 동영상 메시지
  }

  isAudioMessage(): boolean {
    return this.baseType === 5; // 오디오 메시지
  }

  isOldEmoticonMessage(): boolean {
    return this.baseType === 6; // 구 이모티콘 메시지
  }

  isBigEmoticonMessage(): boolean {
    return this.baseType === 12; // 큰 이모티콘 메시지
  }

  isMapMessage(): boolean {
    return this.baseType === 16; // 위치 메시지
  }

  isProfileMessage(): boolean {
    return this.baseType === 17; // 프로필 메시지
  }

  isFileMessage(): boolean {
    return this.baseType === 18; // 파일 메시지
  }

  isMobileEmoticonMessage(): boolean {
    return this.baseType === 20; // 모바일 이모티콘 메시지
  }

  isPCEmoticonMessage(): boolean {
    return this.baseType === 25; // PC 이모티콘 메시지
  }

  isReplyMessage(): boolean {
    return this.baseType === 26; // 답장 메시지
  }

  isMultiPhotoMessage(): boolean {
    return this.baseType === 27; // 다중 사진 메시지 (레거시)
  }

  isNewMultiPhotoMessage(): boolean {
    return this.baseType === 71; // 다중 사진 메시지 (최신)
  }

  isImageMessage(): boolean {
    return (
      this.isPhotoMessage() ||
      this.isMultiPhotoMessage() ||
      this.isNewMultiPhotoMessage()
    );
  }

  isEmoticonMessage(): boolean {
    return (
      this.isOldEmoticonMessage() ||
      this.isBigEmoticonMessage() ||
      this.isMobileEmoticonMessage() ||
      this.isPCEmoticonMessage()
    );
  }

  // 피드 타입별 확인 메서드들 (피드 메시지인 경우에만)
  isInviteUserFeed(): boolean {
    return this.isFeedMessage() && isInviteUserFeed(this.msg);
  }

  isLeaveUserFeed(): boolean {
    return this.isFeedMessage() && isLeaveUserFeed(this.msg);
  }

  isOpenChatJoinUserFeed(): boolean {
    return this.isFeedMessage() && isOpenChatJoinUserFeed(this.msg);
  }

  isOpenChatKickedUserFeed(): boolean {
    return this.isFeedMessage() && isOpenChatKickedUserFeed(this.msg);
  }

  isOpenChatPromoteManagerFeed(): boolean {
    return this.isFeedMessage() && isOpenChatPromoteManagerFeed(this.msg);
  }

  isOpenChatDemoteManagerFeed(): boolean {
    return this.isFeedMessage() && isOpenChatDemoteManagerFeed(this.msg);
  }

  isDeleteMessageFeed(): boolean {
    return this.isFeedMessage() && isDeleteMessageFeed(this.msg);
  }

  isOpenChatHandOverHostFeed(): boolean {
    return this.isFeedMessage() && isOpenChatHandOverHostFeed(this.msg);
  }

  isOpenChatHideMessageFeed(): boolean {
    return this.isFeedMessage() && isOpenChatHideMessageFeed(this.msg);
  }

  /** 게시판 알림 피드 (feedType 29) */
  isTalkBoardFeed(): boolean {
    return this.isFeedMessage() && isTalkBoardFeed(this.msg);
  }

  /** 방장·부방장이 메시지를 가린 피드 (feedType 25) */
  isOpenChatAdminDeleteMessageFeed(): boolean {
    return this.isFeedMessage() && isOpenChatAdminDeleteMessageFeed(this.msg);
  }

  // 첨부파일 타입별 확인 메서드들
  hasMentionAttachment(): boolean {
    return isMentionListAttachment(this.attachment);
  }

  hasPhotoAttachment(): boolean {
    return isPhotoAttachment(this.attachment);
  }

  hasMultiPhotoAttachment(): boolean {
    return isMultiPhotoAttachment(this.attachment);
  }

  hasNewMultiPhotoAttachment(): boolean {
    return isNewMultiPhotoAttachment(this.attachment);
  }

  hasVideoAttachment(): boolean {
    return isVideoAttachment(this.attachment);
  }

  hasAudioAttachment(): boolean {
    return isAudioAttachment(this.attachment);
  }

  hasReplyAttachment(): boolean {
    return isReplyAttachment(this.attachment);
  }

  hasFileAttachment(): boolean {
    return isFileAttachment(this.attachment);
  }

  /**
   * Extract parameters from a message for a specific command
   * @param fullCommand The full command including prefix (e.g., ">>echo", "!help")
   * @returns The parameter string or undefined if no parameters
   */
  getParameterForCommand(fullCommand: string): string | undefined {
    if (!isStringMessage(this.msg)) {
      return undefined;
    }

    // Check if message starts with the command
    if (this.msg === fullCommand) {
      return undefined; // No parameters
    }

    if (this.msg.startsWith(fullCommand + ' ')) {
      const parameterPart = this.msg.substring(fullCommand.length + 1);
      return parameterPart.trim() || undefined;
    }

    return undefined;
  }

  /**
   * Check if message has parameters for a specific command
   * @param fullCommand The full command including prefix
   * @returns True if the message has parameters for this command
   */
  hasParameterForCommand(fullCommand: string): boolean {
    const param = this.getParameterForCommand(fullCommand);
    return param !== undefined && param.length > 0;
  }
}

export class ChatImage {
  public url: string[];
  private _img?: Buffer[] | null;

  constructor(message: Message) {
    this.url = this.getPhotoUrl(message);
  }

  async getImg(): Promise<Buffer[] | null> {
    if (this._img !== undefined) {
      return this._img;
    }

    if (!this.url || this.url.length === 0) {
      this._img = null;
      return null;
    }

    try {
      // 여러 장은 동시에 내려받음
      const images = await Promise.all(
        this.url.map(async (url) => {
          const response = await axios.get(url, {
            responseType: 'arraybuffer',
            timeout: 30000,
            headers: { 'User-Agent': 'Mozilla/5.0 (compatible; node-iris)' },
          });
          return Buffer.from(response.data);
        })
      );

      this._img = images;
      return this._img;
    } catch (error) {
      chatImageLogger.error('Failed to load chat images:', error);
      this._img = null;
      return null;
    }
  }

  private getPhotoUrl(message: Message): string[] {
    try {
      const urls: string[] = [];
      const type = message.baseType;

      if (type === 71) {
        // 최신 멀티포토 메시지 (71번)
        if (isNewMultiPhotoAttachment(message.attachment)) {
          const thl = message.attachment.C?.THL;
          if (Array.isArray(thl)) {
            for (const item of thl) {
              if (item.TH?.THU) {
                urls.push(item.TH.THU);
              }
            }
          }
        }
      } else if (type === 27) {
        // 레거시 멀티포토 메시지 (27번)
        if (isMultiPhotoAttachment(message.attachment)) {
          const imageUrls = message.attachment.imageUrls;
          if (Array.isArray(imageUrls)) {
            urls.push(...imageUrls);
          }
        }
      } else if (type === 2) {
        // 레거시 단일 포토 메시지 (2번)
        if (isPhotoAttachment(message.attachment)) {
          // imageUrl 속성이 있는 경우 (레거시 형식)
          if ('imageUrl' in message.attachment && message.attachment.imageUrl) {
            urls.push(message.attachment.imageUrl);
          }
          // url 속성이 있는 경우 (기본 형식)
          else if ('url' in message.attachment && message.attachment.url) {
            urls.push(message.attachment.url);
          }
        }
      }

      return urls;
    } catch (error) {
      chatImageLogger.error('Failed to parse image URLs:', error);
      return [];
    }
  }
}
