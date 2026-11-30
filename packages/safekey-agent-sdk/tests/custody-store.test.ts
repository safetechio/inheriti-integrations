import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import {
  ConfirmCustodyClaim, ConfirmCustodyClaimCommand, ConfirmCustodyClaimCommandHandler,
  CustodyClaim, CustodyMaterial, Id, NodeCustodyEncryption, StoreCustodyClaim, StoreCustodyClaimCommand, StoreCustodyClaimCommandHandler,
  type CustodyClaimPrimitives, type CustodyStore, StoredCustodyClaim,
} from '../src/index.js';
import { SqliteCustodyStore } from '../src/modules/custody/infrastructure/sqlite-custody-store.js';

const identity: CustodyClaimPrimitives = {
  organizationId: Id.generate(), memberId: Id.generate(), installationId: Id.generate(),
  installationRevision: 1, requestId: Id.generate(), materialKind: 'share', materialId: Id.generate(),
};
const inputClaim = CustodyClaim.from(identity);
const key = randomBytes(32);
const encryption = new NodeCustodyEncryption({
  current: async () => ({ version: 'v1', key }),
  byVersion: async version => version === 'v1' ? key : undefined,
});

describe('local custody', () => {
  it('retries the same identity after lost response and skips a durable confirmation on restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'safekey-ack-'));
    const path = join(dir, 'custody.sqlite');
    const client = {
      confirm: vi.fn().mockRejectedValueOnce(new Error('response lost')).mockResolvedValue(undefined),
    };
    try {
      const first = new SqliteCustodyStore(path);
      try {
        const claims = new StoreCustodyClaim(first, encryption);
        await claims.execute(inputClaim, new CustodyMaterial(Buffer.from('local-only fixture')));
        const ack = new ConfirmCustodyClaimCommandHandler(new ConfirmCustodyClaim(first, new StoreCustodyClaim(first, encryption), client));
        await expect(ack.handle(new ConfirmCustodyClaimCommand(identity))).rejects.toThrow('response lost');
        await expect(claims.execute(inputClaim)).resolves.toEqual({ confirmation: 'pending' });
        await expect(ack.handle(new ConfirmCustodyClaimCommand({ ...identity, requestId: Id.generate() }))).rejects.toThrow('no durable record');
        expect(client.confirm).toHaveBeenCalledExactlyOnceWith(inputClaim);
      } finally {
        first.close();
      }

      const second = new SqliteCustodyStore(path);
      try {
        const ack = new ConfirmCustodyClaim(second, new StoreCustodyClaim(second, encryption), client);
        await ack.execute(inputClaim);
        await expect(new StoreCustodyClaim(second, encryption).execute(inputClaim))
          .resolves.toEqual({ confirmation: 'confirmed' });
        expect(client.confirm.mock.calls).toEqual([[inputClaim], [inputClaim]]);
      } finally {
        second.close();
      }

      const restarted = new SqliteCustodyStore(path);
      try {
        await new ConfirmCustodyClaim(restarted, new StoreCustodyClaim(restarted, encryption), client).execute(inputClaim);
        expect(client.confirm).toHaveBeenCalledTimes(2);
      } finally {
        restarted.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects empty input and empty authenticated readback without confirming either', async () => {
    const insertIfAbsent = vi.fn<CustodyStore['insertIfAbsent']>();
    const record = new StoredCustodyClaim('v1', new Uint8Array(), new Uint8Array(), new Uint8Array(), 'pending');
    const store: CustodyStore = { insertIfAbsent, read: async () => record, confirm: vi.fn() };
    const readback = { seal: vi.fn(), open: vi.fn(async () => new CustodyMaterial(new Uint8Array())) };
    const claim = new StoreCustodyClaim(store, readback);

    await expect(claim.execute(inputClaim, new CustodyMaterial(new Uint8Array()))).rejects.toThrow('must not be empty');
    expect(readback.open).not.toHaveBeenCalled();
    await expect(claim.execute(inputClaim)).rejects.toThrow('must not be empty');
    expect(readback.open).toHaveBeenCalledOnce();
    expect(insertIfAbsent).not.toHaveBeenCalled();
  });

  it('recovers a committed encrypted claim after reopening and fences concurrent conflicting input', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'safekey-custody-'));
    const path = join(dir, 'custody.sqlite');
    const material = Buffer.from('synthetic fixture secret');
    try {
      const first = new SqliteCustodyStore(path);
      const second = new SqliteCustodyStore(path);
      try {
        const a = new StoreCustodyClaim(first, encryption);
        const b = new StoreCustodyClaim(second, encryption);
        const results = await Promise.allSettled([
          a.execute(inputClaim, new CustodyMaterial(material)),
          b.execute(inputClaim, new CustodyMaterial(Buffer.from('other fixture'))),
        ]);
        expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      } finally {
        first.close();
        second.close();
      }

      expect(material.toString()).toBe('synthetic fixture secret');
      expect(readFileSync(path).includes(material)).toBe(false);
      expect(readFileSync(path).includes(Buffer.from('other fixture'))).toBe(false);

      const reopened = new SqliteCustodyStore(path);
      try {
        const claim = new StoreCustodyClaim(reopened, encryption);
        await expect(claim.execute(inputClaim)).resolves.toEqual({ confirmation: 'pending' });

        const raw = new DatabaseSync(path);
        try {
          raw.exec("UPDATE custody_claim SET tag = zeroblob(16)");
        } finally {
          raw.close();
        }
        await expect(claim.execute(inputClaim)).rejects.toThrow('authentication failed');
      } finally {
        reopened.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('authenticates the complete identity through an injected store and preserves idempotent retries', async () => {
    let record: StoredCustodyClaim | undefined;
    const store: CustodyStore = {
      read: async () => record,
      insertIfAbsent: async (_id, value) => { record ??= value; },
      confirm: vi.fn(),
    };
    const claim = new StoreCustodyClaim(store, encryption);
    const material = Buffer.from('injected-store fixture');
    const handler = new StoreCustodyClaimCommandHandler(claim);
    const command = new StoreCustodyClaimCommand(identity, material);
    expect(JSON.parse(JSON.stringify(command))).toEqual({ identity });
    await expect(handler.handle(command)).resolves.toBeUndefined();
    await expect(claim.execute(inputClaim, new CustodyMaterial(material))).resolves.toEqual({ confirmation: 'pending' });
    await expect(claim.execute(CustodyClaim.from({ ...identity, requestId: Id.generate() }))).rejects.toThrow('authentication failed');
    await expect(claim.execute(CustodyClaim.from({ ...identity, installationRevision: 2 }))).rejects.toThrow('authentication failed');
  });
});
