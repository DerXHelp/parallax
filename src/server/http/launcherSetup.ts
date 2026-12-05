/**
 * `POST /api/launcher/setup` (WP-146, ADR-299): `parallax setup <file>` – profiles, projects,
 * favorites, folder icons, server settings and "Share" from a setup file, once per data folder
 * (setup/apply.ts). Guarded like `/api/launcher/remote` (origin.ts class `launcher`, the bearer
 * launcher token, no cookie): only a process that can read the lock file of this data folder gets here,
 * and everything runs as the local user. Runs one after another; the pictures travel as base64, hence
 * the larger body limit of this route. Env values of profiles are never logged.
 */
import type { FastifyInstance } from 'fastify';
import type { Logger } from 'pino';
import { makeError } from '@shared/errors';
import {
  API_PATHS,
  LAUNCHER_SETUP_BODY_LIMIT_BYTES,
  launcherSetupRequestSchema,
  launcherSetupResponseSchema,
  type LauncherSetupResponse,
} from '@shared/http';
import { logger as rootLogger } from '../lib/logger';
import { runSetup, type SetupDeps, type SetupTarget } from '../setup/apply';
import { CommandError } from '../sync/ports';
import type { AuthService } from './auth';
import { launcherContext } from './launcherRemote';
import { replyError, sendError } from './reply';

export interface LauncherSetupRouteOptions {
  auth: Pick<AuthService, 'verifyLauncherToken'>;
  target: SetupTarget;
  blobs: SetupDeps['blobs'];
  home: string;
  appVersion: string;
  /** Test seam (folders, `.git`); default `stat`. */
  probe?: SetupDeps['probe'];
  logger?: Logger;
}

/**
 * The answer within the contract. A run may have changed things already, so a list that does not fit
 * must not turn it into an error: the outcome stays, the lists go.
 */
function answer(result: LauncherSetupResponse, log: Logger): LauncherSetupResponse {
  const parsed = launcherSetupResponseSchema.safeParse(result);
  if (parsed.success) return parsed.data;
  log.error({ issues: parsed.error.issues.slice(0, 5).map((issue) => issue.path.join('.')) }, 'setup answer');
  return { ...result, changes: [], issues: [] };
}

export function registerLauncherSetupRoute(app: FastifyInstance, options: LauncherSetupRouteOptions): void {
  const log = options.logger ?? rootLogger;
  let queue: Promise<unknown> = Promise.resolve();
  app.post(
    API_PATHS.launcherSetup,
    {
      bodyLimit: LAUNCHER_SETUP_BODY_LIMIT_BYTES,
      // Before the body is read: without the token nobody gets the large body limit.
      onRequest: (request, reply, done) => {
        if (!options.auth.verifyLauncherToken(request.headers.authorization)) {
          replyError(reply, makeError('LAUNCHER_TOKEN_INVALID'));
          return;
        }
        // Defense in depth on top of origin.ts: a browser never gets here, not even with its cookie.
        if (request.headers.cookie !== undefined) {
          replyError(reply, makeError('ORIGIN_REJECTED', { reason: 'cookie' }));
          return;
        }
        done();
      },
    },
    async (request, reply) => {
      const body = launcherSetupRequestSchema.safeParse(request.body ?? {});
      if (!body.success) return sendError(reply, makeError('VALIDATION_FAILED', { reason: 'body' }));
      const deps: SetupDeps = {
        target: options.target,
        blobs: options.blobs,
        home: options.home,
        appVersion: options.appVersion,
        context: launcherContext,
        logger: log,
        ...(options.probe === undefined ? {} : { probe: options.probe }),
      };
      const run = queue.then(() => runSetup(body.data, deps));
      queue = run.catch(() => undefined);
      try {
        const result = answer(await run, log);
        log.info(
          {
            outcome: result.outcome,
            changes: result.changes.length,
            force: body.data.force,
            check: body.data.check,
          },
          'launcher setup',
        );
        return result;
      } catch (error) {
        if (error instanceof CommandError) {
          log.info({ code: error.error.code }, 'launcher setup stopped');
          return sendError(reply, error.error);
        }
        log.error({ err: error }, 'launcher setup failed');
        return sendError(reply, makeError('INTERNAL_ERROR'));
      }
    },
  );
}
