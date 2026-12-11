export { PlatformModule } from './platform.module';
export { OutboxService, type DomainEvent } from './outbox.service';
export { OutboxRelay, type RelayRunResult } from './outbox-relay.service';
export {
  EVENT_PUBLISHER,
  InProcessEventPublisher,
  type EventPublisher,
  type OutboxMessage,
} from './event-publisher';
