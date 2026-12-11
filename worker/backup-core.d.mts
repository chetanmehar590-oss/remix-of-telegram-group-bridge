import type { Document } from "mongodb";
export interface BackupSettings {
  enabled: boolean;
  frequency: "Daily" | "Weekly" | "Monthly";
  retentionDays: number;
  time: string;
  timezone: string;
  provider: "MongoDB Atlas";
  encryption: true;
  notifications: boolean;
}
export interface Snapshot {
  version: 1;
  database: string;
  createdAt: Date;
  collections: { name: string; options: Document; indexes: Document[]; documents: Document[] }[];
}
export const MAX_BACKUP_BYTES: number;
export const DEFAULT_BACKUP_SETTINGS: BackupSettings;
export function includedCollection(name: string): boolean;
export function restorableCollection(name: string): boolean;
export function redact<T>(value: T): T;
export function safeDocument(name: string, doc: Document): Document;
export function validateSettings(value: unknown): BackupSettings;
export function storedBackupSettings(value: unknown): BackupSettings;
export function nextBackupAt(settings: BackupSettings, now?: Date): Date;
export function encryptionKey(env?: Record<string, string | undefined>): Buffer;
export function encryptSnapshot(snapshot: Snapshot, key: Buffer): Buffer;
export function decryptSnapshot(bytes: Buffer, key: Buffer): Snapshot;
export function checksum(bytes: Buffer): string;
export function validateSnapshot(s: unknown): Snapshot;
export function metadataKey(c: { options: Document; indexes: Document[] }): string;
