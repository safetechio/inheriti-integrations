import type { CustodyClaim } from '../domain/models/custody-claim.js';
import { CustodyClaimBinding } from './custody-claim-binding.js';
import { openSync, closeSync } from 'node:fs';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { CustodyInstallationScope, CustodyStore, PendingCustodyConfirmation } from '../domain/repositories/custody-store.js';
import { StoredCustodyClaim } from '../domain/models/stored-custody-claim.js';

export class SqliteCustodyStore implements CustodyStore {
  private readonly database: DatabaseSync;
  private readonly readRecord: StatementSync;
  private readonly insertRecord: StatementSync;
  private readonly confirmRecord: StatementSync;
  private readonly pendingRecords: StatementSync;

  constructor(path: string) {
    if (!path || path === ':memory:') throw new Error('A durable SQLite custody file is required');
    closeSync(openSync(path, 'a', 0o600));
    this.database = new DatabaseSync(path);
    try {
      this.database.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA synchronous = FULL;
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS custody_claim (
          record_id TEXT PRIMARY KEY,
          key_version TEXT NOT NULL,
          nonce BLOB NOT NULL,
          ciphertext BLOB NOT NULL,
          tag BLOB NOT NULL,
          acknowledgement TEXT NOT NULL CHECK (acknowledgement = 'pending'),
          acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)),
          confirmation_context TEXT
        ) STRICT;
      `);
      const columns = this.database.prepare('PRAGMA table_info(custody_claim)').all();
      if (!columns.some(column => column.name === 'acknowledged')) {
        this.database.exec(`
          ALTER TABLE custody_claim ADD COLUMN acknowledged INTEGER NOT NULL
          DEFAULT 0 CHECK (acknowledged IN (0, 1))
        `);
      }
      if (!columns.some(column => column.name === 'confirmation_context')) {
        this.database.exec('ALTER TABLE custody_claim ADD COLUMN confirmation_context TEXT');
      }
      this.database.exec(`
        CREATE INDEX IF NOT EXISTS custody_claim_pending_confirmation
        ON custody_claim(record_id) WHERE acknowledged = 0 AND confirmation_context IS NOT NULL;
        COMMIT;
      `);
      this.pendingRecords = this.database.prepare(`
        SELECT record_id, confirmation_context FROM custody_claim
        WHERE acknowledged = 0 AND confirmation_context IS NOT NULL AND record_id >= ? AND record_id < ?
      `);
      this.confirmRecord = this.database.prepare(`
        UPDATE custody_claim SET acknowledged = 1, confirmation_context = NULL WHERE record_id = ? AND acknowledged = 0
      `);
      this.readRecord = this.database.prepare(`
        SELECT key_version AS keyVersion, nonce, ciphertext, tag,
          CASE acknowledged WHEN 1 THEN 'confirmed' ELSE acknowledgement END AS confirmation
        FROM custody_claim WHERE record_id = ?
      `);
      this.insertRecord = this.database.prepare(`
        INSERT INTO custody_claim (record_id, key_version, nonce, ciphertext, tag, acknowledgement, confirmation_context)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(record_id) DO NOTHING
      `);
    } catch (error) {
      this.database.close();
      throw error;
    }
  }

  async read(claim: CustodyClaim): Promise<StoredCustodyClaim | undefined> {
    const record = this.readRecord.get(CustodyClaimBinding.forClaim(claim)) as unknown as StoredCustodyClaim | undefined;
    if (!record) return undefined;
    return new StoredCustodyClaim(record.keyVersion, record.nonce, record.ciphertext, record.tag, record.confirmation);
  }

  async insertIfAbsent(claim: CustodyClaim, record: StoredCustodyClaim, confirmationContext?: string): Promise<void> {
    if (record.confirmation !== 'pending') throw new Error('New custody records must be pending');
    this.insertRecord.run(
      CustodyClaimBinding.forClaim(claim), record.keyVersion, Buffer.from(record.nonce), Buffer.from(record.ciphertext),
      Buffer.from(record.tag), record.confirmation, confirmationContext ?? null,
    );
  }

  async pendingConfirmations(scope: CustodyInstallationScope): Promise<readonly PendingCustodyConfirmation[]> {
    const { organizationId, memberId, installationId, installationRevision } = scope;
    const prefix = JSON.stringify(['inheriti.custody.v1', organizationId, memberId, installationId]).slice(0, -1);
    // The remaining fields start with a comma, which sorts immediately before a hyphen.
    const rows = this.pendingRecords.all(`${prefix},`, `${prefix}-`) as { record_id: string; confirmation_context: string }[];
    return rows.map(row => ({ claim: CustodyClaimBinding.fromRecordId(row.record_id), context: row.confirmation_context }))
      .filter(item => item.claim.identity.installationRevision === installationRevision);
  }

  async confirm(claim: CustodyClaim): Promise<void> {
    if (this.confirmRecord.run(CustodyClaimBinding.forClaim(claim)).changes !== 0) return;
    if ((await this.read(claim))?.isConfirmed) return;
    throw new Error('Custody claim has no durable record');
  }

  close(): void {
    this.database.close();
  }
}
