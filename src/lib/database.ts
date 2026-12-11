import type { BackupSettings } from "../../worker/backup-core.mjs";
export type { BackupSettings };
export interface DatabaseDashboard {
  connection: string;
  database: string;
  totalCollections: number;
  totalDocuments: number;
  storageBytes: number | null;
  storageError: string | null;
  responseMs: number;
  health: string;
  poolHealth: string;
  lastDatabaseError: string | null;
  failedOperations: number;
  backupFailures: number;
  lastBackup: string | null;
  backupStatus: string;
  storageConfigured: boolean;
  nextRun: string | null;
  settings: BackupSettings;
  collections: {
    name: string;
    count: number;
    validator: boolean;
    indexes: {
      name?: string;
      key: Record<string, unknown>;
      unique: boolean;
      expireAfterSeconds: number | null;
    }[];
  }[];
  backups: {
    _id: string;
    kind: string;
    status: string;
    bytes?: number;
    collections?: { name: string; count: number }[];
    created_at: string;
    completed_at?: string;
    error?: string;
  }[];
  jobs: {
    _id: string;
    kind: string;
    status: string;
    attempts: number;
    created_at: string;
    error?: string;
  }[];
  restores: {
    _id: string;
    backup_id: string;
    safety_backup_id?: string;
    status: string;
    created_at: string;
  }[];
}
export interface RestorePreview {
  backup_id: string;
  database: string;
  created_at: string;
  collections: { name: string; count: number }[];
  excluded: string[];
  warning: string;
}
