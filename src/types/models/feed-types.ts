/**
 * Feed message types and interfaces
 */

export interface FeedUser {
  userId: string;
  nickName: string;
}

export interface FeedType {
  feedType: number;
}

export interface InviteUserFeedType extends FeedType {
  feedType: 1;
  inviter: FeedUser;
  members: FeedUser[];
  /** 링크로 들어왔는지 */
  byLink?: boolean;
}

export interface LeaveUserFeedType extends FeedType {
  feedType: 2;
  member: FeedUser;
  hidden?: boolean;
  kicked?: boolean;
}

export interface OpenChatJoinUserFeedType extends FeedType {
  feedType: 4;
  members: FeedUser[];
}

export interface OpenChatKickedUserType extends FeedType {
  feedType: 6;
  member: FeedUser;
}

export interface OpenChatPromoteManagerType extends FeedType {
  feedType: 11;
  member: FeedUser;
}

export interface OpenChatDemoteManagerType extends FeedType {
  feedType: 12;
  member: FeedUser;
}

export interface DeleteMessageType extends FeedType {
  feedType: 14;
  logId: string;
  hidden: true;
}

export interface OpenChatHandOverHostType extends FeedType {
  feedType: 15;
  newHost: FeedUser;
  prevHost: FeedUser;
}

/** 방장·부방장이 메시지를 가림 (origin: SYNCMODMSG) */
export interface OpenChatAdminDeleteMessageType extends FeedType {
  feedType: 25;
  logId: string;
  hidden: boolean;
  targetRevision?: number;
}

export interface OpenChatHideMessageType extends FeedType {
  feedType: 26;
  coverType: string;
  hidden: boolean;
  chatLogInfos: { logId: string; type: number }[];
  logId: string;
}

/** 게시판(톡게시판) 알림 (origin: FEED) */
export interface TalkBoardFeedType extends FeedType {
  feedType: 29;
  link: { WEB?: string; [key: string]: any };
}

/**
 * 위에 정의되지 않은 피드. feedType 과 원본 필드를 그대로 담습니다.
 * (카카오톡이 새 피드를 추가해도 피드 이벤트로 받을 수 있게 하기 위함)
 */
export interface GenericFeedType extends FeedType {
  [key: string]: any;
}

// Note: Feedattachment interface moved to attachment-types.ts to avoid duplication

// 피드 타입 매핑 테이블
export const FEED_TYPE_MAP = {
  1: 'InviteUserFeedType',
  2: 'LeaveUserFeedType',
  4: 'OpenChatJoinUserFeedType',
  6: 'OpenChatKickedUserType',
  11: 'OpenChatPromoteManagerType',
  12: 'OpenChatDemoteManagerType',
  14: 'DeleteMessageType',
  15: 'OpenChatHandOverHostType',
  25: 'OpenChatAdminDeleteMessageType',
  26: 'OpenChatHideMessageType',
  29: 'TalkBoardFeedType',
} as const;

// 유니온 타입 정의
export type ParsedMessageType =
  | string
  | InviteUserFeedType
  | LeaveUserFeedType
  | OpenChatJoinUserFeedType
  | OpenChatKickedUserType
  | OpenChatPromoteManagerType
  | OpenChatDemoteManagerType
  | DeleteMessageType
  | OpenChatHandOverHostType
  | OpenChatAdminDeleteMessageType
  | OpenChatHideMessageType
  | TalkBoardFeedType
  | GenericFeedType;
// | CommunityChatThreadMessageType;
