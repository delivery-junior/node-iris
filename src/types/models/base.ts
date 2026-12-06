/**
 * Basic interfaces and types for node-iris
 */

/**
 * ID type that uses bigint for precise numeric operations
 */
export type SafeId = bigint;

export interface IrisRawData {
  [key: string]: any;
}

/**
 * Iris 가 `POST /config/extension { enable: true }` 일 때 이벤트에 덧붙이는 정보
 */
export interface IrisExtension {
  /** 기본 타입 + 오픈채팅 비트(16384) */
  type_code?: number;
  /** type_code 에서 16384 비트를 뗀 값 */
  type_base?: number;
  is_openchat?: boolean;
  /** text, photo, feed, deleted … */
  type_name?: string;
  log_id?: string;
  /** 보낸 사람이 봇일 때만 존재 */
  is_mine?: boolean;
  reactions?: Array<{
    id: number;
    emotion_id: string;
    count: number;
    label: string;
  }>;
  /** 삭제 표시 행일 때만 존재 */
  is_deleted?: boolean;
  deleted_by?: 'writer' | 'admin';
  [key: string]: any;
}

export interface IrisRequest {
  raw: IrisRawData;
  room: string;
  sender: string;
  extension?: IrisExtension;
}

export interface VField {
  notDecoded?: boolean;
  origin?: string;
  c?: string;
  isSingleDefaultEmoticon?: boolean;
  defaultEmoticonsCount?: number;
  isMine?: boolean;
  enc?: number;
  modifyRevision?: number;
  [key: string]: any;
}

// 이 파일은 타입만 선언합니다 (컴파일된 JS 에는 실행 코드가 없음).
