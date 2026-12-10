import { EventEmitter } from 'node:events';
import { Injectable, Logger } from '@nestjs/common';

/** One outbox row as handed to the event bus. Consumers must de-duplicate by `id`. */
export interface OutboxMessage {
  id: string;
  tenantId: string;
  seq: number;
  topic: string;
  aggregateType: string;
  aggregateId: string;
  payload: unknown;
  createdAt: Date;
}

/**
 * Where relayed events go. The default keeps them in this process (enough for one server);
 * a NATS JetStream adapter (see ADR 0001, attached services) implements the same interface.
 * `publish` must throw if the message was not accepted, so the relay retries it.
 */
export interface EventPublisher {
  publish(message: OutboxMessage): Promise<void>;
}

export const EVENT_PUBLISHER = Symbol('EVENT_PUBLISHER');

export type EventHandler = (message: OutboxMessage) => void | Promise<void>;

/** In-process event bus: subscribers in this Node.js process receive events by topic. */
@Injectable()
export class InProcessEventPublisher implements EventPublisher {
  private readonly logger = new Logger('EventBus');
  private readonly emitter = new EventEmitter();

  async publish(message: OutboxMessage): Promise<void> {
    this.logger.debug(
      { id: message.id, topic: message.topic, tenantId: message.tenantId },
      'event',
    );
    const handlers = [...this.emitter.listeners(message.topic), ...this.emitter.listeners('*')];
    for (const handler of handlers) {
      await (handler as EventHandler)(message);
    }
  }

  /** Subscribe to one topic, or to every topic with '*'. Returns an unsubscribe function. */
  subscribe(topic: string, handler: EventHandler): () => void {
    this.emitter.on(topic, handler);
    return () => this.emitter.off(topic, handler);
  }
}

// TODO(#2): NatsEventPublisher using JetStream with msgID = message.id for broker-side
// de-duplication, once the event bus is part of the deployment.
