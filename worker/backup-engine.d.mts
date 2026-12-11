import type { Db, ObjectId } from "mongodb";
import type { BackupStorage } from "./backup-storage.mjs";
import type { Snapshot } from "./backup-core.mjs";
export function auditBackup(
  db: Db,
  actor: number,
  event: string,
  id: string | ObjectId,
  session?: import("mongodb").ClientSession,
): Promise<void>;
export function captureSnapshot(db: Db): Promise<Snapshot>;
export function createStoredBackup(
  db: Db,
  id: string | ObjectId,
  actor: number,
  kind: string,
  storage: BackupStorage,
  key: Buffer,
): Promise<unknown>;
export function loadVerifiedBackup(
  db: Db,
  id: string,
  storage: BackupStorage,
  key: Buffer,
): Promise<{ backup: import("mongodb").Document; snapshot: Snapshot }>;
export function previewRestore(
  db: Db,
  id: string,
  storage: BackupStorage,
  key: Buffer,
): Promise<{
  backup_id: string;
  database: string;
  created_at: Date;
  collections: { name: string; count: number }[];
  excluded: string[];
  warning: string;
}>;
export function restoreVerified(
  db: Db,
  id: string,
  actor: number,
  historyId: ObjectId,
  storage: BackupStorage,
  key: Buffer,
): Promise<void>;
export function backupEngine(
  db: Db,
  options: {
    workerId: string;
    clock?: () => number;
    storageFactory?: () => BackupStorage;
    keyFactory?: () => Buffer;
    notify?: (db: Db, args: unknown) => Promise<unknown>;
    beforeRestore?: () => Promise<void>;
    afterRestore?: () => Promise<void>;
  },
): { tick(): Promise<void> };
