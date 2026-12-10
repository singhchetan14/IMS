import { Global, Module } from '@nestjs/common';
import { EVENT_PUBLISHER, InProcessEventPublisher } from './event-publisher';
import { OutboxRelay } from './outbox-relay.service';
import { OutboxService } from './outbox.service';

@Global()
@Module({
  providers: [
    OutboxService,
    OutboxRelay,
    InProcessEventPublisher,
    { provide: EVENT_PUBLISHER, useExisting: InProcessEventPublisher },
  ],
  exports: [OutboxService, OutboxRelay, InProcessEventPublisher, EVENT_PUBLISHER],
})
export class PlatformModule {}
