// Bounded encrypted files in the application's MongoDB database only.
import { Binary } from "mongodb";
import { MAX_BACKUP_BYTES } from "./backup-core.mjs";
const MAX_FILE_BYTES = MAX_BACKUP_BYTES + 32;
function fileKey(key) {
  if (!/^yonic-backups\/[a-f0-9]{24}\.ybk$/.test(key)) throw new Error("Invalid backup file");
  return key;
}
export function backupStorage(db) {
  const files = db.collection("backup_files");
  return {
    async put(key, bytes) {
      fileKey(key);
      if (!Buffer.isBuffer(bytes) || bytes.length < 32 || bytes.length > MAX_FILE_BYTES)
        throw new Error("Backup file exceeds safe limit or is empty");
      // One atomic document replacement; below MongoDB's 16 MiB BSON limit.
      await files.updateOne(
        { _id: key },
        { $set: { data: new Binary(bytes), bytes: bytes.length, updated_at: new Date() } },
        { upsert: true },
      );
    },
    async get(key) {
      const file = await files.findOne({ _id: fileKey(key) });
      if (!file || !(file.data instanceof Binary))
        throw new Error("Backup file is not available in MongoDB");
      const bytes = Buffer.from(file.data.value());
      if (bytes.length < 32 || bytes.length > MAX_FILE_BYTES || bytes.length !== file.bytes)
        throw new Error("Invalid backup file size");
      return bytes;
    },
    async remove(key) {
      await files.deleteOne({ _id: fileKey(key) });
    },
  };
}