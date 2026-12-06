/**
 * Validation decorators for parameter, role, and permission checking
 */

import { ChatContext } from '@/types/models';
import type { DecoratorHandler } from './base';
import { decoratorMetadata, throttleStorage } from './base';

/**
 * Decorator that only executes if message has parameters
 */
export function HasParam(
  target: any,
  propertyKey: string,
  descriptor: PropertyDescriptor
) {
  const originalMethod = descriptor.value;

  descriptor.value = async function (context: ChatContext) {
    if (!context.message.hasParam) {
      return;
    }

    return originalMethod.call(this, context);
  };

  return descriptor;
}

/**
 * Decorator that only executes if message is a reply
 */
export function IsReply(
  target: any,
  propertyKey: string,
  descriptor: PropertyDescriptor
) {
  const originalMethod = descriptor.value;

  descriptor.value = async function (context: ChatContext) {
    if (!context.message.isReplyMessage()) {
      return;
    }

    return originalMethod.call(this, context);
  };

  return descriptor;
}

/**
 * Decorator that only executes if user has specific roles or passes custom validation
 * @param allowedRolesOrValidator - 허용된 역할 배열 또는 커스텀 검증 함수
 * @param callbackOrLabel - 권한이 없을 때 실행될 콜백 함수 또는 커스텀 검증 함수의 레이블 텍스트
 * @param callback - 권한이 없을 때 실행될 콜백 함수 (커스텀 레이블 사용 시)
 */
export function HasRole(
  allowedRolesOrValidator:
    | string[]
    | ((context: ChatContext) => Promise<boolean> | boolean),
  callbackOrLabel?:
    | string
    | ((
        context: ChatContext,
        allowedRoles: string[] | undefined,
        userRole: string | null
      ) => Promise<void>),
  callback?: (
    context: ChatContext,
    allowedRoles: string[] | undefined,
    userRole: string | null
  ) => Promise<void>
) {
  return function (
    target: any,
    propertyKey: string,
    descriptor: PropertyDescriptor
  ) {
    const originalMethod = descriptor.value;

    // Parse parameters based on types
    let actualCallback: typeof callback | undefined;
    let customLabel: string | undefined;

    if (typeof callbackOrLabel === 'string') {
      // Second parameter is a label, third parameter is callback
      customLabel = callbackOrLabel;
      actualCallback = callback;
    } else if (typeof callbackOrLabel === 'function') {
      // Second parameter is a callback
      actualCallback = callbackOrLabel as typeof callback;
    }

    const wrappedMethod = async function (this: any, context: ChatContext) {
      let isAllowed = false;
      const userType = await context.sender.getType();

      // 커스텀 검증 함수인 경우
      if (typeof allowedRolesOrValidator === 'function') {
        isAllowed = await allowedRolesOrValidator(context);
      }
      // 역할 배열인 경우
      else if (Array.isArray(allowedRolesOrValidator)) {
        isAllowed = !!(userType && allowedRolesOrValidator.includes(userType));
      }

      if (!isAllowed) {
        if (actualCallback) {
          const allowedRoles = Array.isArray(allowedRolesOrValidator)
            ? allowedRolesOrValidator
            : undefined;
          await actualCallback(context, allowedRoles, userType);
          return;
        }
        // 콜백이 없으면 기존 동작 유지 (아무것도 하지 않음)
        return;
      }

      return originalMethod.call(this, context);
    };

    // Store role validator in metadata for HelpCommand filtering
    const existingMetadata = decoratorMetadata.get(originalMethod) || {
      commands: [],
      hasDecorators: false,
    };
    decoratorMetadata.set(originalMethod, {
      ...existingMetadata,
      roleValidator: allowedRolesOrValidator,
      roleLabel: customLabel,
    });

    // Store in original method property
    (originalMethod as any).__roleValidator = allowedRolesOrValidator;
    if (customLabel) {
      (originalMethod as any).__roleLabel = customLabel;
    }

    // CRITICAL: Also store in wrapped method so BotCommand can access it
    (wrappedMethod as any).__roleValidator = allowedRolesOrValidator;
    if (customLabel) {
      (wrappedMethod as any).__roleLabel = customLabel;
    }

    descriptor.value = wrappedMethod;

    return descriptor;
  };
}

/**
 * 봇 자신이 보낸 메시지도 받도록 허용합니다.
 *
 * 기본적으로 컨트롤러의 명령어와 메시지 핸들러는 봇 자신이 보낸 메시지에는
 * 실행되지 않습니다(봇이 자기 말에 다시 답하는 것을 막기 위함). 대화 기록 저장처럼
 * **답장을 보내지 않는** 핸들러에만 이 데코레이터를 붙이세요.
 *
 * 클래스에 붙이면 그 컨트롤러의 모든 메서드에, 메서드에 붙이면 그 메서드에만 적용됩니다.
 */
export function AllowOwnMessage(
  target: any,
  propertyKey?: string | symbol,
  descriptor?: PropertyDescriptor
): any {
  if (propertyKey === undefined) {
    // Class decorator
    target.__allowOwnMessages = true;
    return target;
  }

  // Method decorator: 메서드 이름으로 기록해 두면 다른 데코레이터가 함수를
  // 감싸더라도 표시가 사라지지 않음
  const proto = target;
  const names: Set<string> = Object.prototype.hasOwnProperty.call(
    proto,
    '__allowOwnMessageMethods'
  )
    ? proto.__allowOwnMessageMethods
    : new Set<string>(proto.__allowOwnMessageMethods || []);
  names.add(String(propertyKey));
  Object.defineProperty(proto, '__allowOwnMessageMethods', {
    value: names,
    enumerable: false,
    configurable: true,
    writable: true,
  });
  return descriptor;
}

/**
 * 컨트롤러 메서드가 봇 자신의 메시지를 받도록 허용돼 있는지 확인
 */
export function allowsOwnMessage(
  controller: any,
  method: Function,
  methodName?: string
): boolean {
  if (!controller) return false;
  if (controller.constructor?.__allowOwnMessages === true) return true;

  const names: Set<string> | undefined = controller.__allowOwnMessageMethods;
  if (!names || names.size === 0) return false;
  if (methodName) return names.has(methodName);

  for (const name of names) {
    if (controller[name] === method) return true;
  }
  return false;
}

/**
 * Decorator that only executes if user is admin (HOST or MANAGER)
 */
export function IsAdmin(
  target: any,
  propertyKey: string,
  descriptor: PropertyDescriptor
) {
  const originalMethod = descriptor.value;

  descriptor.value = async function (context: ChatContext) {
    const userType = await context.sender.getType();

    if (userType !== 'HOST' && userType !== 'MANAGER') {
      return;
    }

    return originalMethod.call(this, context);
  };

  return descriptor;
}

/**
 * 차단되지 않은 사용자일 때만 실행합니다.
 * 차단 목록은 Bot 옵션 `bannedUsers`, 환경 변수 `BANNED_USERS`,
 * 또는 setBannedUsers / addBannedUser / setBanChecker 로 지정합니다.
 * 아무것도 지정하지 않으면(빈 목록) 아무도 차단하지 않습니다.
 */
export function IsNotBanned(
  target: any,
  propertyKey: string,
  descriptor: PropertyDescriptor
) {
  const originalMethod = descriptor.value;

  descriptor.value = async function (context: ChatContext) {
    const isBanned = await checkIfUserIsBanned(context);

    if (isBanned) {
      return;
    }

    return originalMethod.call(this, context);
  };

  return descriptor;
}

/**
 * Decorator for throttling commands (rate limiting)
 * @param maxCalls - 최대 호출 횟수
 * @param windowMs - 시간 창 (밀리초)
 * @param callback - 제한 시 실행될 콜백 함수
 */
export function Throttle(
  maxCalls: number,
  windowMs: number,
  callback?: (
    context: ChatContext,
    maxCalls: number,
    windowMs: number,
    msUntilNext: number
  ) => Promise<void>
) {
  return function (
    target: any,
    propertyKey: string,
    descriptor: PropertyDescriptor
  ) {
    const originalMethod = descriptor.value;

    descriptor.value = async function (context: ChatContext) {
      const userId = context.sender.getIdAsString();
      const methodKey = `room${context.room.getIdAsString()}.${target.constructor.name}.${propertyKey}`;
      const now = Date.now();

      if (!throttleStorage.has(methodKey)) {
        throttleStorage.set(methodKey, new Map<string, number[]>());
      }

      const userThrottle = throttleStorage.get(methodKey)!;
      const userCalls = userThrottle.get(userId) || [];

      // Remove calls outside the window
      const validCalls = userCalls.filter(
        (callTime) => now - callTime < windowMs
      );

      if (validCalls.length >= maxCalls) {
        // User has exceeded the limit
        if (callback) {
          const oldestCall = Math.min(...validCalls);
          const msUntilNext = windowMs - (now - oldestCall);
          await callback(context, maxCalls, windowMs, msUntilNext);
        }
        return;
      }

      // Add current call and update storage
      validCalls.push(now);
      userThrottle.set(userId, validCalls);

      return originalMethod.call(this, context);
    };

    return descriptor;
  };
}

/**
 * Room decorator for restricting execution to specific rooms
 * Can be used as both class decorator and method decorator
 * @param roomIds - 허용된 방 ID 배열
 */
export function AllowedRoom(
  roomIds: string[]
): ClassDecorator & MethodDecorator {
  return function (
    target: any,
    propertyKey?: string | symbol,
    descriptor?: PropertyDescriptor
  ): any {
    // Class decorator: target is the constructor
    if (!propertyKey && !descriptor) {
      // Store room restrictions on the class (used by EventManager)
      target.__allowedRooms = roomIds;
      target.prototype.__allowedRooms = roomIds;

      // Store metadata on all methods (for EventManager's isRoomAllowed check)
      const propertyNames = Object.getOwnPropertyNames(target.prototype);
      propertyNames.forEach((name) => {
        if (name === 'constructor') return;

        const propertyDescriptor = Object.getOwnPropertyDescriptor(
          target.prototype,
          name
        );
        if (
          !propertyDescriptor ||
          typeof propertyDescriptor.value !== 'function'
        ) {
          return;
        }

        const method = propertyDescriptor.value;

        // Skip if method already has room restrictions (method-level takes precedence)
        if ((method as any).__allowedRooms) {
          return;
        }

        // Store room restrictions as metadata (EventManager will check this)
        (method as any).__allowedRooms = roomIds;
        (method as any).__decoratorMetadata = {
          ...(method as any).__decoratorMetadata,
          allowedRooms: roomIds,
        };

        // Also store in the metadata map
        const existingMetadata = decoratorMetadata.get(method) || {
          commands: [],
          hasDecorators: false,
        };
        decoratorMetadata.set(method, {
          ...existingMetadata,
          allowedRooms: roomIds,
        });
      });

      return target;
    }

    // Method decorator: propertyKey and descriptor are provided
    if (propertyKey && descriptor) {
      const method = descriptor.value;

      // Store room restrictions in multiple ways for EventManager compatibility
      (method as any).__allowedRooms = roomIds;

      // Store in decorator metadata property
      (method as any).__decoratorMetadata = {
        ...(method as any).__decoratorMetadata,
        allowedRooms: roomIds,
      };

      // Store in the metadata map
      const existingMetadata = decoratorMetadata.get(method) || {
        commands: [],
        hasDecorators: false,
      };
      decoratorMetadata.set(method, {
        ...existingMetadata,
        allowedRooms: roomIds,
      });

      return descriptor;
    }
  };
}

/**
 * 차단 목록 (@IsNotBanned / isNotBanned 가 사용)
 *
 * 기본값은 빈 목록이며, 빈 목록은 "아무도 차단하지 않음" 입니다.
 * 설정하지 않으면 @IsNotBanned 는 항상 통과합니다.
 * 목록은 프로세스 전체에서 하나이며 Bot 인스턴스끼리 공유합니다.
 */
type BanId = string | number | bigint;
export type BanChecker = (
  userId: string,
  context: ChatContext
) => boolean | Promise<boolean>;

const bannedUserIds = new Set<string>();
let banChecker: BanChecker | null = null;

/** 차단 목록을 통째로 바꿉니다 (빈 배열이면 아무도 차단하지 않음) */
export function setBannedUsers(userIds: Iterable<BanId>): void {
  bannedUserIds.clear();
  for (const id of userIds) {
    const key = String(id).trim();
    if (key) bannedUserIds.add(key);
  }
}

/** 차단 목록에 사용자 ID 를 추가합니다 */
export function addBannedUser(userId: BanId): void {
  const key = String(userId).trim();
  if (key) bannedUserIds.add(key);
}

/** 차단 목록에서 사용자 ID 를 뺍니다. 있었으면 true */
export function removeBannedUser(userId: BanId): boolean {
  return bannedUserIds.delete(String(userId).trim());
}

/** 현재 차단 목록 (복사본) */
export function getBannedUsers(): string[] {
  return [...bannedUserIds];
}

/**
 * 차단 여부를 직접 판단하는 함수를 지정합니다 (DB 조회 등).
 * 지정하면 차단 목록에 없더라도 이 함수가 true 를 돌려주면 차단됩니다.
 * null 을 넘기면 해제합니다.
 */
export function setBanChecker(checker: BanChecker | null): void {
  banChecker = checker;
}

/**
 * 쉼표로 구분된 문자열(BANNED_USERS 환경 변수 형식)을 ID 목록으로 바꿉니다
 */
export function parseBannedUsers(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

/**
 * 사용자가 차단되었는지 확인합니다 (차단 목록 → setBanChecker 순)
 */
export async function isUserBanned(
  userId: string,
  context: ChatContext
): Promise<boolean> {
  if (bannedUserIds.has(userId)) return true;
  if (banChecker) return Boolean(await banChecker(userId, context));
  return false;
}

async function checkIfUserIsBanned(context: ChatContext): Promise<boolean> {
  return isUserBanned(context.sender.getIdAsString(), context);
}

/**
 * Function-based decorators for easier use (backward compatibility)
 */
export const decorators = {
  hasParam: (handler: DecoratorHandler): DecoratorHandler => {
    return async (context: ChatContext) => {
      if (!context.message.hasParam) {
        return;
      }

      return handler(context);
    };
  },

  isReply: (handler: DecoratorHandler): DecoratorHandler => {
    return async (context: ChatContext) => {
      if (!context.message.isReplyMessage()) {
        return;
      }

      return handler(context);
    };
  },

  isAdmin: (handler: DecoratorHandler): DecoratorHandler => {
    return async (context: ChatContext) => {
      const userType = await context.sender.getType();

      if (userType !== 'HOST' && userType !== 'MANAGER') {
        return;
      }

      return handler(context);
    };
  },

  isNotBanned: (handler: DecoratorHandler): DecoratorHandler => {
    return async (context: ChatContext) => {
      const isBanned = await checkIfUserIsBanned(context);

      if (isBanned) {
        return;
      }

      return handler(context);
    };
  },
};

// Backward compatibility exports
export const hasParam = decorators.hasParam;
export const isReply = decorators.isReply;
export const isAdmin = decorators.isAdmin;
export const isNotBanned = decorators.isNotBanned;

/**
 * Debug function to check room restrictions for a method
 */
export function debugRoomRestrictions(
  method: Function,
  controllerConstructor?: Function
): void {
  console.log('=== Room Restrictions Debug ===');
  console.log('Method:', method.name);

  if ((method as any).__allowedRooms) {
    console.log('Method-level restrictions:', (method as any).__allowedRooms);
  }

  if ((method as any).__decoratorMetadata?.allowedRooms) {
    console.log(
      'Decorator metadata restrictions:',
      (method as any).__decoratorMetadata.allowedRooms
    );
  }

  if (controllerConstructor && (controllerConstructor as any).__allowedRooms) {
    console.log(
      'Controller-level restrictions:',
      (controllerConstructor as any).__allowedRooms
    );
  }

  console.log('=== End Debug ===');
}
