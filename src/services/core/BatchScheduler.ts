/**
 * Batch Scheduler for handling scheduled tasks and message batching
 */

import { ChatContext } from '@/types/models';
import { Logger } from '@/utils/logger';
import { EventEmitter } from 'events';
import { createTask, type ScheduledTask } from 'node-cron';

export interface ScheduleTask {
  id: string;
  interval?: number;
  cronExpression?: string;
  cronJob?: ScheduledTask;
  handler: (contexts: ChatContext[]) => Promise<void>;
  lastRun: number;
  contexts: ChatContext[];
  isActive: boolean;
  /** 지금 실행 중인지 (같은 작업이 겹쳐 실행되지 않게 함) */
  isRunning?: boolean;
}

export interface ScheduledMessage {
  id: string;
  roomId: string;
  message: string;
  scheduledTime: number;
  isProcessed: boolean;
  metadata?: any;
}

export interface BootstrapHandler {
  handler: () => Promise<void>;
  priority: number;
}

// 프로세스에 하나뿐인 스케줄러 (BatchScheduler.getInstance).
// 클래스 정적 필드 대신 모듈 변수로 둡니다 (Bot.ts 의 같은 주석 참고).
let instance: BatchScheduler | null = null;

export class BatchScheduler {
  private scheduleTasks = new Map<string, ScheduleTask>();
  private scheduledMessages = new Map<string, ScheduledMessage>();
  private bootstrapHandlers: BootstrapHandler[] = [];
  private isRunning = false;
  private tickInterval = 1000; // 1초마다 체크
  private timer?: NodeJS.Timeout;
  private logger: Logger;
  private eventEmitter = new EventEmitter();

  private constructor() {
    this.logger = new Logger('BatchScheduler');
  }

  static getInstance(): BatchScheduler {
    if (!instance) {
      instance = new BatchScheduler();
    }
    return instance;
  }

  /**
   * 스케줄 태스크 등록 (인터벌 기반)
   */
  registerScheduleTask(
    id: string,
    interval: number,
    handler: (contexts: ChatContext[]) => Promise<void>
  ): void {
    const task: ScheduleTask = {
      id,
      interval,
      handler,
      lastRun: Date.now(),
      contexts: [],
      isActive: true,
    };

    // 같은 ID 의 cron 작업을 덮어쓰는 경우 이전 cron 을 멈춥니다
    this.scheduleTasks.get(id)?.cronJob?.stop();
    this.scheduleTasks.set(id, task);
    this.logger.info(
      `Registered schedule task: ${id} (interval: ${interval}ms)`
    );
  }

  /**
   * 스케줄 태스크 등록 (cron 기반)
   */
  registerCronTask(
    id: string,
    cronExpression: string,
    handler: (contexts: ChatContext[]) => Promise<void>
  ): void {
    const task: ScheduleTask = {
      id,
      cronExpression,
      handler,
      lastRun: Date.now(),
      contexts: [],
      isActive: true,
    };

    // cron 작업 생성 (바로 시작하지 않음 — start() 에서 시작)
    // 모은 메시지가 없어도 정해진 시각마다 실행합니다 (빈 배열 전달)
    task.cronJob = createTask(cronExpression, async () => {
      if (!task.isActive || task.isRunning) return;
      task.lastRun = Date.now();
      await this.runTask(task, 'Cron');
    });

    const previous = this.scheduleTasks.get(id);
    if (previous?.cronJob) previous.cronJob.stop();

    this.scheduleTasks.set(id, task);
    if (this.isRunning) task.cronJob.start();
    this.logger.info(
      `Registered cron task: ${id} (expression: ${cronExpression})`
    );
  }

  /**
   * ChatContext를 해당 스케줄 태스크에 추가
   */
  addContextToSchedule(scheduleId: string, context: ChatContext): void {
    const task = this.scheduleTasks.get(scheduleId);
    if (task) {
      task.contexts.push(context);
      this.logger.debug(
        `Added context to schedule ${scheduleId}. Total contexts: ${task.contexts.length}`
      );
    } else {
      this.logger.warn(`Schedule task not found: ${scheduleId}`);
    }
  }

  /**
   * 예약 메시지 등록
   */
  scheduleMessage(
    id: string,
    roomId: string,
    message: string,
    scheduledTime: number,
    metadata?: any
  ): void {
    const scheduledMessage: ScheduledMessage = {
      id,
      roomId,
      message,
      scheduledTime,
      isProcessed: false,
      metadata,
    };

    this.scheduledMessages.set(id, scheduledMessage);
    this.logger.info(
      `Scheduled message: ${id} for room ${roomId} at ${new Date(scheduledTime).toISOString()}`
    );
  }

  /**
   * Bootstrap 핸들러 등록
   */
  registerBootstrapHandler(
    handler: () => Promise<void>,
    priority: number = 0
  ): void {
    this.bootstrapHandlers.push({ handler, priority });
    // 우선순위순으로 정렬 (낮은 숫자가 먼저 실행, 같은 숫자는 등록 순서 — 안정 정렬)
    this.bootstrapHandlers.sort((a, b) => a.priority - b.priority);
  }

  /**
   * Bootstrap 핸들러들 실행
   */
  async runBootstrap(): Promise<void> {
    this.logger.info(
      `Running ${this.bootstrapHandlers.length} bootstrap handlers...`
    );

    for (const { handler, priority } of this.bootstrapHandlers) {
      try {
        this.logger.debug(
          `Executing bootstrap handler with priority ${priority}`
        );
        await handler();
      } catch (error) {
        this.logger.error('Bootstrap handler error:', error);
      }
    }

    this.logger.info('Bootstrap completed');
  }

  /**
   * 스케줄러 시작
   */
  start(): void {
    if (this.isRunning) {
      this.logger.warn('Scheduler is already running');
      return;
    }

    this.isRunning = true;
    this.timer = setInterval(() => {
      this.tick().catch((error) => {
        this.logger.error('Schedule tick failed:', error);
      });
    }, this.tickInterval);

    // cron 작업들 시작
    for (const task of this.scheduleTasks.values()) {
      if (task.cronJob && task.isActive) {
        task.cronJob.start();
      }
    }

    this.logger.info('Batch scheduler started');
  }

  /**
   * 스케줄러 중지
   */
  stop(): void {
    if (!this.isRunning) {
      return;
    }

    this.isRunning = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }

    // cron 작업들 중지
    for (const task of this.scheduleTasks.values()) {
      if (task.cronJob) {
        task.cronJob.stop();
      }
    }

    this.logger.info('Batch scheduler stopped');
  }

  /**
   * 스케줄러 틱 처리
   */
  /**
   * 작업 한 번 실행. 모은 메시지를 넘기고 비웁니다 (실행 중 들어온 메시지는 다음 실행으로).
   * 예외는 로그만 남기고 삼킵니다.
   */
  private async runTask(task: ScheduleTask, kind: string): Promise<void> {
    const contexts = task.contexts;
    task.contexts = [];
    task.isRunning = true;
    try {
      this.logger.debug(
        `Executing ${kind.toLowerCase()} task: ${task.id} with ${contexts.length} contexts`
      );
      await task.handler(contexts);
    } catch (error) {
      this.logger.error(`${kind} task error for ${task.id}:`, error);
    } finally {
      task.isRunning = false;
    }
  }

  private async tick(): Promise<void> {
    const now = Date.now();

    // 스케줄 태스크 처리 (인터벌 기반만)
    for (const task of this.scheduleTasks.values()) {
      if (!task.isActive || !task.interval) continue; // cron 태스크는 건너뛰기

      if (now - task.lastRun >= task.interval) {
        // 이전 실행이 아직 끝나지 않았으면 겹쳐 실행하지 않습니다
        if (task.isRunning) continue;
        task.lastRun = now;
        // 기다리지 않음: 느린 작업이 다른 작업·예약 메시지를 막지 않게 합니다
        void this.runTask(task, 'Schedule');
      }
    }

    // 예약 메시지 처리
    for (const [id, scheduledMessage] of this.scheduledMessages) {
      if (scheduledMessage.isProcessed) continue;

      if (now >= scheduledMessage.scheduledTime) {
        try {
          this.logger.debug(`Processing scheduled message: ${id}`);
          this.eventEmitter.emit('scheduled-message', scheduledMessage);
          scheduledMessage.isProcessed = true;
        } catch (error) {
          this.logger.error(`Scheduled message error for ${id}:`, error);
        }
      }
    }

    // 처리된 메시지 정리 (1시간 후)
    const oneHourAgo = now - 60 * 60 * 1000;
    for (const [id, scheduledMessage] of this.scheduledMessages) {
      if (
        scheduledMessage.isProcessed &&
        scheduledMessage.scheduledTime < oneHourAgo
      ) {
        this.scheduledMessages.delete(id);
      }
    }
  }

  /**
   * 스케줄 태스크 비활성화
   */
  disableScheduleTask(id: string): void {
    const task = this.scheduleTasks.get(id);
    if (task) {
      task.isActive = false;
      if (task.cronJob) {
        task.cronJob.stop();
      }
      this.logger.info(`Disabled schedule task: ${id}`);
    }
  }

  /**
   * 스케줄 태스크 활성화
   */
  enableScheduleTask(id: string): void {
    const task = this.scheduleTasks.get(id);
    if (task) {
      task.isActive = true;
      if (task.cronJob && this.isRunning) {
        task.cronJob.start();
      }
      this.logger.info(`Enabled schedule task: ${id}`);
    }
  }

  /**
   * 예약 메시지 이벤트 리스너 등록
   */
  onScheduledMessage(listener: (message: ScheduledMessage) => void): void {
    this.eventEmitter.on('scheduled-message', listener);
  }

  /**
   * 스케줄 태스크 상태 조회
   */
  getScheduleTaskStatus(id: string): ScheduleTask | undefined {
    return this.scheduleTasks.get(id);
  }

  /**
   * 모든 스케줄 태스크 상태 조회
   */
  getAllScheduleTaskStatus(): Map<string, ScheduleTask> {
    return new Map(this.scheduleTasks);
  }

  /**
   * 예약 메시지 상태 조회
   */
  getScheduledMessageStatus(id: string): ScheduledMessage | undefined {
    return this.scheduledMessages.get(id);
  }

  /**
   * 모든 예약 메시지 상태 조회
   */
  getAllScheduledMessageStatus(): Map<string, ScheduledMessage> {
    return new Map(this.scheduledMessages);
  }

  /**
   * 예약 메시지 취소
   */
  cancelScheduledMessage(id: string): boolean {
    return this.scheduledMessages.delete(id);
  }

  /**
   * 스케줄 태스크 제거
   */
  removeScheduleTask(id: string): boolean {
    this.scheduleTasks.get(id)?.cronJob?.stop();
    const removed = this.scheduleTasks.delete(id);
    if (removed) {
      this.logger.info(`Removed schedule task: ${id}`);
    }
    return removed;
  }
}
