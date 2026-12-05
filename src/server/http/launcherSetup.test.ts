import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import fastify, { type FastifyInstance } from 'fastify';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { makeError } from '@shared/errors';
import { JSON_BODY_LIMIT_BYTES } from './app';
import { launcherSetupResponseSchema } from '@shared/http';
import type { Command } from '@shared/protocol';
import { sampleBlobId, sampleHostState, sampleSettings, sampleToken } from '@shared/samples';
import { createLogger } from '../lib/logger';
import { setupMarkerPath } from '../setup/marker';
import { CommandError, type CommandContext } from '../sync/ports';
import { registerLauncherSetupRoute } from './launcherSetup';

const TOKEN = sampleToken(6);
/** A folder by the rules of this computer (the route checks with them). */
const FOLDER = process.platform === 'win32' ? 'D:\\srv\\a' : '/srv/a';
const temp = mkdtempSync(path.join(os.tmpdir(), 'parallax-setup-route-'));
afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});
let homes = 0;

interface World {
  app: FastifyInstance;
  home: string;
  calls: { cmd: Command; ctx: CommandContext }[];
  logs: string[];
}

const apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

async function world(handle?: (cmd: Command) => unknown): Promise<World> {
  // The default JSON limit like createApp – the route brings its own.
  const app = fastify({ logger: false, bodyLimit: JSON_BODY_LIMIT_BYTES });
  apps.push(app);
  homes += 1;
  const home = path.join(temp, `home-${String(homes)}`);
  const calls: World['calls'] = [];
  const logs: string[] = [];
  const logger = createLogger({ level: 'debug', destination: { write: (line: string) => logs.push(line) } });
  const state = sampleHostState({ settings: sampleSettings() });
  registerLauncherSetupRoute(app, {
    auth: { verifyLauncherToken: (authorization) => authorization === `Bearer ${TOKEN}` },
    target: {
      hostState: () => state,
      handleCommand: (cmd, ctx) => {
        calls.push({ cmd, ctx });
        try {
          return Promise.resolve(
            handle?.(cmd) ??
              (cmd.name === 'profile.validate'
                ? { issues: [] }
                : cmd.name === 'profile.save'
                  ? { profileId: 'standard' }
                  : cmd.name === 'settings.update'
                    ? { settings: state.settings }
                    : {}),
          );
        } catch (error) {
          return Promise.reject(error instanceof Error ? error : new Error(String(error)));
        }
      },
    },
    blobs: {
      put: (_data, mediaType, name) => ({
        blobId: sampleBlobId(1),
        mediaType,
        bytes: 1,
        width: null,
        height: null,
        name: name ?? null,
      }),
    },
    home,
    appVersion: '1.2.3',
    probe: () => Promise.resolve('dir'),
    logger,
  });
  await app.ready();
  return { app, home, calls, logs };
}

function post(app: FastifyInstance, body: unknown, headers: Record<string, string> = {}) {
  return app.inject({
    method: 'POST',
    url: '/api/launcher/setup',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...headers },
    payload: JSON.stringify(body),
  });
}

/** A PNG header of 16 × 16 px plus `extra` bytes of body. */
function png(extra: number): string {
  const header = Buffer.from('89504e470d0a1a0a0000000d494844520000001000000010080600000000', 'hex');
  return Buffer.concat([header, Buffer.alloc(extra, 1)]).toString('base64');
}

const SECRET = 'sk-not-for-the-log';

describe('POST /api/launcher/setup (WP-146)', () => {
  it('without the launcher token: 401; with a cookie: 403; nothing runs', async () => {
    const w = await world();
    const doc = { document: { schemaVersion: 1 } };
    expect((await post(w.app, doc, { authorization: '' })).statusCode).toBe(401);
    expect((await post(w.app, doc, { authorization: `Bearer ${sampleToken(7)}` })).json()).toMatchObject({
      code: 'LAUNCHER_TOKEN_INVALID',
    });
    const browser = await post(w.app, doc, { cookie: 'parallax_4711=x' });
    expect(browser.statusCode).toBe(403);
    // Checked before the body is read: broken JSON without the token is 401, not 400.
    const unread = await w.app.inject({
      method: 'POST',
      url: '/api/launcher/setup',
      headers: { authorization: `Bearer ${sampleToken(7)}`, 'content-type': 'application/json' },
      payload: '{ not json',
    });
    expect(unread.statusCode).toBe(401);
    expect(w.calls).toEqual([]);
    expect(existsSync(setupMarkerPath(w.home))).toBe(false);
  });

  it('a malformed body is VALIDATION_FAILED', async () => {
    const w = await world();
    const res = await post(w.app, { document: { schemaVersion: 1, favourites: [] } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED', params: { reason: 'body' } });
  });

  it('applies as the local user, once; runs one after another; env values never in the log', async () => {
    const w = await world();
    const body = {
      document: {
        schemaVersion: 1,
        profiles: [{ name: 'Standard', env: { API_TOKEN: SECRET } }],
        settings: { promptSuggestions: true },
      },
    };
    const [first, second] = await Promise.all([post(w.app, body), post(w.app, body)]);
    const outcomes = [first, second].map((res) => launcherSetupResponseSchema.parse(res.json()).outcome);
    expect(outcomes).toEqual(['applied', 'already']);
    expect(w.calls.map((call) => call.cmd.name)).toEqual([
      'profile.validate',
      'profile.save',
      'settings.update',
    ]);
    expect(w.calls.every((call) => call.ctx.access === 'local')).toBe(true);
    expect(existsSync(setupMarkerPath(w.home))).toBe(true);
    expect(w.logs.join('')).toContain('launcher setup');
    expect(w.logs.join('')).not.toContain(SECRET);
  });

  it('takes pictures beyond the JSON limit of the other routes', async () => {
    const w = await world();
    const image = png(200 * 1024);
    expect(image.length).toBeGreaterThan(JSON_BODY_LIMIT_BYTES);
    const res = await post(w.app, {
      document: { schemaVersion: 1, folderIcons: [{ path: FOLDER, image: 'a.png' }] },
      images: { 'a.png': image },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ outcome: 'applied' });
  });

  it('a command that fails while applying keeps its code; anything else is INTERNAL_ERROR', async () => {
    const refused = await world((cmd) => {
      if (cmd.name === 'multiHost.configure')
        throw new CommandError(makeError('REMOTE_KEYSTORE_UNAVAILABLE'));
      return undefined;
    });
    const res = await post(refused.app, { document: { schemaVersion: 1, share: {} } });
    expect(res.json()).toMatchObject({ code: 'REMOTE_KEYSTORE_UNAVAILABLE' });
    expect(existsSync(setupMarkerPath(refused.home))).toBe(false);
    const broken = await world(() => {
      throw new Error('boom');
    });
    const failed = await post(broken.app, {
      document: { schemaVersion: 1, settings: { promptSuggestions: true } },
    });
    expect(failed.statusCode).toBe(500);
    expect(failed.json()).toMatchObject({ code: 'INTERNAL_ERROR' });
    // The queue goes on after a failure.
    const next = await post(broken.app, { document: { schemaVersion: 1 } });
    expect(next.json()).toMatchObject({ outcome: 'applied' });
  });
});
