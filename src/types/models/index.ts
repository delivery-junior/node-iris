/**
 * Main export file for node-iris models
 * This file maintains backward compatibility by re-exporting all types and classes
 *
 * `export *` 대신 이름을 하나씩 적어 다시 내보냅니다. 내보내는 이름은 예전과 같습니다
 * (test/exports.test.ts 가 목록을 고정해 확인).
 */

// Base types
export type {
  IrisExtension,
  IrisRawData,
  IrisRequest,
  SafeId,
  VField,
} from './base';

// Feed types
export type {
  DeleteMessageType,
  FeedType,
  FeedUser,
  GenericFeedType,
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
export { FEED_TYPE_MAP } from './feed-types';

// Attachment types
export type {
  AudioAttachment,
  AudioChatAttachment,
  BigEmoticonAttachment,
  EmoticonAttachment,
  EmoticonChatAttachment,
  Feedattachment,
  FileAttachment,
  FileChatAttachment,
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
  ParsedAttachmentType,
  PCEmoticonAttachment,
  PhotoAttachment,
  PhotoChatAttachment,
  ProfileAttachment,
  ProfileChatAttachment,
  ReplyAttachment,
  ReplyChatAttachment,
  VFields,
  VideoAttachment,
  VideoChatAttachment,
} from './attachment-types';

// Utility functions
export {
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

// Message class and ChatImage
export {
  baseMessageType,
  ChatImage,
  longMessageUrl,
  Message,
  MESSAGE_TYPE_FLAG,
} from './message';

// Core classes
export type { ChatContextFrameOptions, ChatFrameLike } from './classes';
export { Avatar, ChatContext, ErrorContext, Room, User } from './classes';
