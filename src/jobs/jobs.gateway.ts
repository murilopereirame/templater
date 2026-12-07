import {
  ConnectedSocket,
  MessageBody,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { AdminKeyAuth } from '../auth/admin-key.auth.js';
import { ApiKeyAuth } from '../auth/api-key.auth.js';
import type { Namespace, Socket } from 'socket.io';
import { z } from 'zod';
import type { Principal } from '../auth/principal.js';
import type { JobView } from './jobs.types.js';
import { JobsService } from './jobs.service.js';

/** `{ jobId }`; `{ token }` is still accepted from older clients. */
const subscribeSchema = z.union([
  z.object({ jobId: z.uuid() }),
  z.object({ token: z.uuid() }).transform(({ token }) => ({ jobId: token })),
]);

const room = (jobId: string) => `job:${jobId}`;

/**
 * Socket.IO namespace `/jobs`. Connect with `auth: { token: <api key> }` (or
 * an `Authorization: Bearer` header), emit `subscribe` with `{ jobId }`; the
 * ack is the job's status now, then `job` events carry every change until it
 * completes or fails.
 *
 * WebSocket transport only: Swarm's routing mesh doesn't keep a client on one
 * replica, which HTTP long-polling needs. Every replica hears every job event
 * from Redis (JobEventsListener) and tells its own sockets, so no Socket.IO
 * adapter is needed.
 */
@WebSocketGateway({ namespace: '/jobs', transports: ['websocket'], cors: true })
export class JobsGateway implements OnGatewayInit {
  private readonly logger = new Logger(JobsGateway.name);

  @WebSocketServer() private readonly server: Namespace;

  constructor(
    private readonly jobs: JobsService,
    private readonly adminAuth: AdminKeyAuth,
    private readonly apiKeyAuth: ApiKeyAuth,
  ) {}

  /**
   * Turns away sockets without a valid key during the handshake: the client
   * gets `connect_error` "Unauthorized". Messages are also checked by the
   * global authentication guard.
   */
  afterInit(namespace: Namespace) {
    namespace.use((client, next) => {
      this.isAuthenticated(client).then(
        (ok) => next(ok ? undefined : new Error('Unauthorized')),
        () => next(new Error('Unauthorized')),
      );
    });
  }

  private async isAuthenticated(client: Socket): Promise<boolean> {
    const context = new ExecutionContextHost([client, undefined]);
    context.setType('ws');
    try {
      const result =
        this.adminAuth.authenticate(context) ??
        (await this.apiKeyAuth.authenticate(context));
      return !!result;
    } catch {
      return false; // a malformed, unknown, revoked or expired key
    }
  }

  @SubscribeMessage('subscribe')
  async subscribe(
    @ConnectedSocket() client: Socket & { user?: Principal },
    @MessageBody() body: unknown,
  ): Promise<JobView> {
    const parsed = subscribeSchema.safeParse(body);
    if (!parsed.success) throw new WsException('Send { jobId: <job id> }');
    if (!client.user) throw new WsException('Unauthorized');
    const job = await this.jobs
      .findForOwner(parsed.data.jobId, client.user)
      .catch(() => {
        throw new WsException('Job not found or expired');
      });
    await client.join(room(parsed.data.jobId));
    return this.jobs.view(job);
  }

  @SubscribeMessage('unsubscribe')
  async unsubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ) {
    const parsed = subscribeSchema.safeParse(body);
    if (parsed.success) await client.leave(room(parsed.data.jobId));
    return { ok: true };
  }

  /** Sends a job's new status to the sockets on this replica that follow it. */
  async notify(jobId: string) {
    const sockets = this.server?.adapter.rooms.get(room(jobId));
    if (!sockets?.size) return;
    try {
      const view = await this.jobs.viewById(jobId);
      if (view) this.server.to(room(jobId)).emit('job', view);
    } catch (error) {
      this.logger.warn(
        `Cannot send status of ${jobId}: ${(error as Error).message}`,
      );
    }
  }
}
