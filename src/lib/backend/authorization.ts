import { z } from "zod";

export const authorizationStatuses = ["pending", "approved", "rejected", "revoked"] as const;
export type AuthorizationStatus = (typeof authorizationStatuses)[number];

export const authorizationActionInput = z.object({
  action: z.enum(["approve", "reject", "revoke"]),
  reason: z.string().trim().max(300).optional(),
}).strict();

export const accountAssignmentsInput = z.object({
  account_ids: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(1000),
}).strict().refine((v) => new Set(v.account_ids.map((id) => id.toLowerCase())).size === v.account_ids.length, "Duplicate Telegram account IDs are not allowed");

export const authorizationStatusText: Record<AuthorizationStatus, string> = {
  pending: "Owner authorization is Pending; ask the Owner to approve your profile",
  approved: "Approved",
  rejected: "Owner authorization was Rejected; ask the Owner to review your profile",
  revoked: "Owner authorization was Revoked; protected account features are blocked",
};
