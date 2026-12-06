import {
  OnQueueEvent,
  QueueEventsHost,
  QueueEventsListener,
} from '@nestjs/bullmq';
import { RENDER_QUEUE } from './jobs.constants.js';
import { JobsGateway } from './jobs.gateway.js';

/** Every replica hears every render job's events, through Redis streams. */
@QueueEventsListener(RENDER_QUEUE)
export class JobEventsListener extends QueueEventsHost {
  constructor(private readonly gateway: JobsGateway) {
    super();
  }

  @OnQueueEvent('active')
  onActive({ jobId }: { jobId: string }) {
    return this.gateway.notify(jobId);
  }

  @OnQueueEvent('progress')
  onProgress({ jobId }: { jobId: string }) {
    return this.gateway.notify(jobId);
  }

  @OnQueueEvent('completed')
  onCompleted({ jobId }: { jobId: string }) {
    return this.gateway.notify(jobId);
  }

  @OnQueueEvent('failed')
  onFailed({ jobId }: { jobId: string }) {
    return this.gateway.notify(jobId);
  }
}
