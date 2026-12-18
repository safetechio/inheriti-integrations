import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { link, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { AutomationConnection, ApprovedAutomationSetup } from '@safetech/inheriti-elements-core/node-base';
import { CLI_COMMAND } from '../install-identity.js';
import { readPortableKey } from '../automation-identity.js';
import { defaultSessionPath } from '../session-store.js';

export function runnerKeyPath(connectionId: string, existingPath = process.env.INHERITI_AUTOMATION_PRIVATE_KEY_FILE) {
  return existingPath || join(dirname(defaultSessionPath(process.env)), 'runners', connectionId + '.pem');
}

export async function portableRunnerSetup(setup: Pick<ApprovedAutomationSetup, 'provider' | 'connectionId'>, deployment: string, connection?: AutomationConnection, existingPath = process.env.INHERITI_AUTOMATION_PRIVATE_KEY_FILE) {
  if (process.platform === 'win32') throw new Error('Use a Linux or macOS runner with restricted key-file permissions.');
  if (setup.provider !== 'PORTABLE' || !/^[a-f0-9-]{36}$/i.test(setup.connectionId))
    throw new Error('Invalid portable runner setup.');
  if (connection && !['VERIFIED', 'PENDING_VERIFICATION'].includes(connection.status))
    throw new Error('This runner connection is not active. Review it in Inheriti® Business.');
  const path = runnerKeyPath(setup.connectionId, existingPath);
  const directory = dirname(path);
  if (!path.startsWith('/') || /[\r\n]/.test(path)) throw new Error('Use an absolute runner key path.');
  if (!connection && !existingPath) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const info = await lstat(directory);
    if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0)
      throw new Error('Use a private runner directory owned by your account with mode 700.');
    const bytes = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    try {
      await publishNewFile(path, bytes, 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    } finally {
      if (Buffer.isBuffer(bytes)) bytes.fill(0);
    }
  }
  const key = await readPortableKey(path).catch(() => {
    throw new Error('Use the original runner and its restricted Ed25519 key. Set INHERITI_AUTOMATION_PRIVATE_KEY_FILE if needed.');
  });
  const publicKey = createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString();
  const trust = connection?.trust;
  if (connection && (connection.provider !== 'PORTABLE' || connection.environment !== deployment ||
      trust?.method !== 'PORTABLE_SIGNED_ASSERTION' || trust.publicKey.trim() !== publicKey.trim()))
    throw new Error('This runner does not match the approved connection. Use the original runner.');
  const existing = trust?.method === 'PORTABLE_SIGNED_ASSERTION' ? trust : undefined;
  const keyId = existing?.keyId ?? setup.connectionId;
  const subject = existing?.runnerSubject ?? setup.connectionId;
  const environment = existing?.environment ?? deployment;
  return {
    publicKey,
    flags: ['--key-id', keyId, '--public-key', publicKey, '--subject', subject, '--environment', environment],
    identity: {
      INHERITI_AUTOMATION_PROVIDER: 'PORTABLE',
      INHERITI_AUTOMATION_CONNECTION_ID: setup.connectionId,
      INHERITI_AUTOMATION_KEY_ID: keyId,
      INHERITI_AUTOMATION_RUNNER_SUBJECT: subject,
      INHERITI_AUTOMATION_ENVIRONMENT: environment,
      INHERITI_AUTOMATION_PRIVATE_KEY_FILE: path,
    },
  };
}

export async function saveRunnerLauncher(script: string, keyPath: string, embedded = false) {
  const path = 'inheriti-start.sh';
  const quoted = "'" + keyPath.replaceAll("'", "'\\''") + "'";
  const executable = "exec 'inheriti' 'secrets' 'exec'";
  if (!script.includes('\n' + executable)) throw new Error('Unexpected launcher command.');
  const command = embedded ? 'node /opt/inheriti/dist/runner.js' : "'" + CLI_COMMAND + "'";
  const launcher = script.replace(executable, "exec " + command + " 'secrets' 'exec'");
  const content = launcher.replace(/^#!\/bin\/sh\n/, () => '#!/bin/sh\nexport INHERITI_AUTOMATION_PRIVATE_KEY_FILE=' + quoted + '\n');
  if (content === launcher) throw new Error('Unexpected launcher format.');
  await saveRunnerFile(path, content, 0o700);
}

export async function saveRunnerFile(path: string, content: string, mode: number) {
  try {
    await publishNewFile(path, content, mode);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const file = await lstat(path);
    if (!file.isFile() || file.nlink !== 1 || file.uid !== process.getuid?.() || (file.mode & 0o777) !== mode ||
        file.size !== Buffer.byteLength(content) || await readFile(path, 'utf8') !== content)
      throw new Error(`${path} already exists. Review it or choose a clean working directory and rerun setup.`);
  }
}

async function publishNewFile(path: string, content: string | Buffer, mode: number) {
  const temporary = await mkdtemp(join(dirname(path), '.inheriti-'));
  const staged = join(temporary, 'new');
  try {
    await writeFile(staged, content, { flag: 'wx', mode });
    await link(staged, path);
  } finally {
    await rm(temporary, { recursive: true });
  }
}
