/**
 * Utility functions for type checking and validation
 */

import { safeJsonParseWithReviver } from '@/utils';
import { Logger } from '@/utils/logger';
import type {
  AudioAttachment,
  FileAttachment,
  MentionListAttachment,
  MultiPhotoAttachment,
  NewMultiPhotoAttachment,
  ParsedAttachmentType,
  PhotoAttachment,
  ReplyAttachment,
  VideoAttachment,
} from './attachment-types';
import type {
  DeleteMessageType,
  InviteUserFeedType,
  LeaveUserFeedType,
  OpenChatAdminDeleteMessageType,
  OpenChatDemoteManagerType,
  OpenChatHandOverHostType,
  OpenChatHideMessageType,
  OpenChatJoinUserFeedType,
  OpenChatKickedUserType,
  OpenChatPromoteManagerType,
  ParsedMessageType,
  TalkBoardFeedType,
} from './feed-types';
import { FEED_TYPE_MAP } from './feed-types';

const parseLogger = new Logger('Models: safeParseMessage');

// 타입 체크 유틸리티 함수들
export function isStringMessage(msg: ParsedMessageType): msg is string {
  return typeof msg === 'string';
}

export function isFeedMessage(
  msg: ParsedMessageType
): msg is Exclude<ParsedMessageType, string> {
  return typeof msg === 'object' && msg !== null && 'feedType' in msg;
}

export function isInviteUserFeed(
  msg: ParsedMessageType
): msg is InviteUserFeedType {
  return isFeedMessage(msg) && Number(msg.feedType) === 1;
}

export function isLeaveUserFeed(
  msg: ParsedMessageType
): msg is LeaveUserFeedType {
  return isFeedMessage(msg) && Number(msg.feedType) === 2;
}

export function isOpenChatJoinUserFeed(
  msg: ParsedMessageType
): msg is OpenChatJoinUserFeedType {
  return isFeedMessage(msg) && Number(msg.feedType) === 4;
}

export function isOpenChatKickedUserFeed(
  msg: ParsedMessageType
): msg is OpenChatKickedUserType {
  return isFeedMessage(msg) && Number(msg.feedType) === 6;
}

export function isOpenChatPromoteManagerFeed(
  msg: ParsedMessageType
): msg is OpenChatPromoteManagerType {
  return isFeedMessage(msg) && Number(msg.feedType) === 11;
}

export function isOpenChatDemoteManagerFeed(
  msg: ParsedMessageType
): msg is OpenChatDemoteManagerType {
  return isFeedMessage(msg) && Number(msg.feedType) === 12;
}

export function isDeleteMessageFeed(
  msg: ParsedMessageType
): msg is DeleteMessageType {
  return isFeedMessage(msg) && Number(msg.feedType) === 14;
}

export function isOpenChatHandOverHostFeed(
  msg: ParsedMessageType
): msg is OpenChatHandOverHostType {
  return isFeedMessage(msg) && Number(msg.feedType) === 15;
}

export function isOpenChatAdminDeleteMessageFeed(
  msg: ParsedMessageType
): msg is OpenChatAdminDeleteMessageType {
  return isFeedMessage(msg) && Number(msg.feedType) === 25;
}

export function isTalkBoardFeed(
  msg: ParsedMessageType
): msg is TalkBoardFeedType {
  return isFeedMessage(msg) && Number(msg.feedType) === 29;
}

export function isOpenChatHideMessageFeed(
  msg: ParsedMessageType
): msg is OpenChatHideMessageType {
  return isFeedMessage(msg) && Number(msg.feedType) === 26;
}

// 첨부파일 타입 체크 유틸리티 함수들
export function isMentionListAttachment(
  attachment: ParsedAttachmentType
): attachment is MentionListAttachment {
  return (
    attachment !== null &&
    typeof attachment === 'object' &&
    'mentions' in attachment
  );
}

export function isPhotoAttachment(
  attachment: ParsedAttachmentType
): attachment is PhotoAttachment {
  return (
    attachment !== null &&
    typeof attachment === 'object' &&
    // 기본 형식 (url, w, h 필수)
    (('url' in attachment && 'w' in attachment && 'h' in attachment) ||
      // 레거시 호환 형식 (imageUrl만 있는 경우)
      'imageUrl' in attachment)
  );
}

export function isMultiPhotoAttachment(
  attachment: ParsedAttachmentType
): attachment is MultiPhotoAttachment {
  return (
    attachment !== null &&
    typeof attachment === 'object' &&
    'imageUrls' in attachment
  );
}

export function isVideoAttachment(
  attachment: ParsedAttachmentType
): attachment is VideoAttachment {
  return (
    attachment !== null &&
    typeof attachment === 'object' &&
    'url' in attachment &&
    'd' in attachment
  );
}

export function isAudioAttachment(
  attachment: ParsedAttachmentType
): attachment is AudioAttachment {
  return (
    attachment !== null &&
    typeof attachment === 'object' &&
    'url' in attachment &&
    'd' in attachment &&
    's' in attachment
  );
}

export function isReplyAttachment(
  attachment: ParsedAttachmentType
): attachment is ReplyAttachment {
  return (
    attachment !== null &&
    typeof attachment === 'object' &&
    'src_logId' in attachment
  );
}

export function isFileAttachment(
  attachment: ParsedAttachmentType
): attachment is FileAttachment {
  return (
    attachment !== null &&
    typeof attachment === 'object' &&
    'name' in attachment &&
    'url' in attachment &&
    'size' in attachment
  );
}

export function isNewMultiPhotoAttachment(
  attachment: ParsedAttachmentType
): attachment is NewMultiPhotoAttachment {
  return (
    attachment !== null && typeof attachment === 'object' && 'C' in attachment
  );
}

// 첨부파일에 path 속성이 있는지 확인하는 함수
export function hasPathProperty(
  attachment: ParsedAttachmentType
): attachment is { path: string } & ParsedAttachmentType {
  return (
    attachment !== null &&
    typeof attachment === 'object' &&
    'path' in attachment
  );
}

// 피드 타입별 로그 메시지 생성 함수
export function getFeedLogMessage(msg: ParsedMessageType): string {
  if (isStringMessage(msg)) {
    return msg;
  }

  // 타입 가드를 통해 feedType이 있는 객체임을 확인
  if (!isFeedMessage(msg)) {
    return '[Unknown FeedType]';
  }

  // case 값이 곧 feedType 이므로 각 case 에서 해당 피드 타입으로 좁혀 읽음
  // (isInviteUserFeed 같은 판별 함수는 Number(feedType) === case 값이라 여기서는 늘 참)
  try {
    const feedType = msg.feedType;

    switch (feedType) {
      case 1: {
        // 사용자 초대
        const feed = msg as InviteUserFeedType;
        const memberNames = feed.members.map((m) => m.nickName).join(', ');
        return `${feed.inviter.nickName}님이 ${memberNames}님을 초대했습니다. ()`;
      }

      case 2: {
        // 사용자 나감
        const feed = msg as LeaveUserFeedType;
        return feed.kicked
          ? `${feed.member.nickName}님이 내보내기되었습니다. (KICKED)`
          : `${feed.member.nickName}님이 나가셨습니다. ()`;
      }

      case 4: {
        // 오픈채팅 입장
        const feed = msg as OpenChatJoinUserFeedType;
        const joinNames = feed.members.map((m) => m.nickName).join(', ');
        return `${joinNames}님이 입장하셨습니다.`;
      }

      case 6: // 오픈채팅 강퇴
        return `${(msg as OpenChatKickedUserType).member.nickName}님이 내보내기되었습니다. (KICKED)`;

      case 11: // 매니저 임명
        return `${(msg as OpenChatPromoteManagerType).member.nickName}님이 부방장(MANAGER)으로 임명되었습니다. (SYNCMEMT)`;

      case 12: // 매니저 해제
        return `${(msg as OpenChatDemoteManagerType).member.nickName}님의 부방장(MANAGER) 권한이 해제되었습니다. (SYNCMEMT)`;

      case 14: // 메시지 삭제
        return '메시지를 삭제되었습니다. (SYNCDLMSG)';

      case 15: {
        // 호스트 이전
        const feed = msg as OpenChatHandOverHostType;
        return `방장(HOST)이/가 ${feed.prevHost.nickName}님에서 ${feed.newHost.nickName}님으로 변경되었습니다. ()`;
      }

      case 25: // 관리자가 메시지 가림
        return '관리자가 메시지를 가렸습니다. (SYNCMODMSG)';

      case 26: // 메시지 숨김
        return '관리자가 메시지를 숨겨졌습니다. (SYNCREWR)';

      case 29: // 게시판 알림
        return '게시판 알림이 등록되었습니다. (FEED)';

      default:
        return `[Unknown FeedType: ${feedType}]`;
    }
  } catch (error) {
    return `[Feed Message Parsing Error: ${JSON.stringify(msg)}]`;
  }
}

// 피드 구조 검증
// userId는 숫자, 문자열, bigint 모두 허용
const isValidUser = (user: any) =>
  user &&
  (typeof user.userId === 'string' ||
    typeof user.userId === 'number' ||
    typeof user.userId === 'bigint') &&
  typeof user.nickName === 'string';

const isValidLogId = (logId: any) =>
  logId &&
  (typeof logId === 'string' ||
    typeof logId === 'number' ||
    typeof logId === 'bigint');

// 아는 feedType(FEED_TYPE_MAP 의 키)마다 구조 검증 함수 하나.
// 키 목록이 FEED_TYPE_MAP 과 어긋나면 컴파일 오류가 나므로 빠진 feedType 이 없음
const FEED_VALIDATORS: Record<
  keyof typeof FEED_TYPE_MAP,
  (parsed: any) => unknown
> = {
  // InviteUserFeedType
  1: (parsed) =>
    isValidUser(parsed.inviter) &&
    Array.isArray(parsed.members) &&
    parsed.members.every(isValidUser),
  // LeaveUserFeedType
  2: (parsed) => isValidUser(parsed.member),
  // OpenChatJoinUserFeedType
  4: (parsed) =>
    Array.isArray(parsed.members) && parsed.members.every(isValidUser),
  // OpenChatKickedUserType
  6: (parsed) => isValidUser(parsed.member),
  // OpenChatPromoteManagerType
  11: (parsed) => isValidUser(parsed.member),
  // OpenChatDemoteManagerType
  12: (parsed) => isValidUser(parsed.member),
  // DeleteMessageType
  14: (parsed) =>
    isValidLogId(parsed.logId) && typeof parsed.hidden === 'boolean',
  // OpenChatHandOverHostType
  15: (parsed) => isValidUser(parsed.newHost) && isValidUser(parsed.prevHost),
  // OpenChatAdminDeleteMessageType
  25: (parsed) => isValidLogId(parsed.logId),
  // OpenChatHideMessageType
  26: (parsed) =>
    isValidLogId(parsed.logId) &&
    typeof parsed.hidden === 'boolean' &&
    Array.isArray(parsed.chatLogInfos),
  // TalkBoardFeedType
  29: (parsed) => !!parsed.link && typeof parsed.link === 'object',
};

// 메시지 파싱 함수
export function safeParseMessage(message: string): ParsedMessageType {
  // 빈 문자열이나 null 체크
  if (!message || typeof message !== 'string') {
    return message || '';
  }

  // 피드 메시지는 항상 JSON 객체이므로, '{' 로 시작하지 않는 일반 대화는
  // 파싱을 시도하지 않음 (대화 한 건마다 예외가 두 번씩 나던 비용 제거)
  if (message.charCodeAt(0) !== 123 && !message.trimStart().startsWith('{')) {
    return message;
  }

  const logger = parseLogger;

  try {
    // JSON reviver 함수를 사용하여 큰 정수를 문자열로 보존
    const parsed = safeJsonParseWithReviver(message);

    // feedType이 존재하고 숫자인지 확인 (BigInt도 허용)
    if (
      parsed &&
      typeof parsed === 'object' &&
      parsed.feedType &&
      (typeof parsed.feedType === 'number' ||
        typeof parsed.feedType === 'bigint')
    ) {
      // BigInt를 number로 변환
      const feedType =
        typeof parsed.feedType === 'bigint'
          ? Number(parsed.feedType)
          : parsed.feedType;

      // 매핑 테이블에서 지원하는 feedType인지 확인
      // feedType을 number로 정규화
      const normalizedParsed = {
        ...parsed,
        feedType: feedType,
      };

      if (feedType in FEED_TYPE_MAP) {
        // 기본적인 구조 검증
        const isValid =
          FEED_VALIDATORS[feedType as keyof typeof FEED_TYPE_MAP](
            normalizedParsed
          );
        if (isValid) {
          return normalizedParsed as ParsedMessageType;
        }

        // 아는 feedType 인데 구조가 다르면 핸들러가 없는 필드를 읽다 죽지 않도록
        // 피드로 취급하지 않고 원본 문자열을 돌려줌
        logger.warn(`Unexpected structure for feedType: ${feedType}`);
        return message;
      }

      // 정의되지 않은 feedType 은 필드를 그대로 담은 일반 피드로 전달
      logger.debug(
        `Unknown feedType passed through as generic feed: ${feedType}`
      );
      return normalizedParsed as ParsedMessageType;
    }

    // feedType이 없는 일반 JSON은 원본 문자열로 반환
    return message;
  } catch (error) {
    // JSON 파싱 실패 시 원본 문자열 반환
    return message;
  }
}
