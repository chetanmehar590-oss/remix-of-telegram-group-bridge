export interface BackupStorage {
  put(key: string, bytes: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}
export function backupStorage(db: import("mongodb").Db): BackupStorage;
