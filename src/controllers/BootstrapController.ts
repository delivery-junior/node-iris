/**
 * Bootstrap Controller for handling initialization tasks
 */

import { Logger } from '@/utils/logger';
import { BaseController } from './BaseController';

export class BootstrapController extends BaseController {
  private logger: Logger;

  constructor() {
    super();
    this.logger = new Logger('BootstrapController');
  }

  /**
   * 예제 Bootstrap 메서드
   * 사용자는 이런 식으로 @Bootstrap 데코레이터와 함께 구현
   */
  // @Bootstrap(100) // 높은 우선순위로 먼저 실행
  // async initializeDatabase() {
  //   this.logger.info('Initializing database...');
  //
  //   try {
  //     // 데이터베이스 초기화 로직
  //     // 예: 스케줄된 메시지들을 DB에서 로드
  //     const scheduledMessages = await myDatabase.loadScheduledMessages(); // 직접 구현
  //
  //     for (const msg of scheduledMessages) {
  //       this.scheduleMessage(
  //         msg.id,
  //         msg.roomId,
  //         msg.message,
  //         msg.scheduledTime,
  //         msg.metadata
  //       );
  //     }
  //
  //     this.logger.info(`Loaded ${scheduledMessages.length} scheduled messages from database`);
  //   } catch (error) {
  //     this.logger.error('Database initialization failed:', error);
  //   }
  // }

  // @Bootstrap(50) // 중간 우선순위
  // async loadConfiguration() {
  //   this.logger.info('Loading configuration...');
  //
  //   try {
  //     // 설정 로드 로직
  //     this.logger.info('Configuration loaded successfully');
  //   } catch (error) {
  //     this.logger.error('Configuration loading failed:', error);
  //   }
  // }
}
