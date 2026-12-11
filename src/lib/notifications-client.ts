// Notifications Center client: Owner panel calls protected admin APIs; the Mini App reads only the signed-in user's notifications.
import { useQuery } from "@tanstack/react-query";
import { apiFetch, telegramInitData } from "./api-client";
import type { AutoTemplate, NotificationInput, NotificationPrefs, NotificationSettings, OwnerNotification, OwnerStats, UserNotification } from "./backend/notifications";
export * from "./backend/notifications";

const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });
export type OwnerOverview = { records: OwnerNotification[]; stats: OwnerStats; worker: { status: string; lastSeenAt: string | null; alive: boolean; queuePending: number } };
export const useOwnerNotifications = (p: { q: string; status: string }) => useQuery({ queryKey: ["notifications", "owner", p], queryFn: () => apiFetch<OwnerOverview>(`/api/admin/notifications?${new URLSearchParams(p)}`), refetchInterval: 15000, retry: false });
export const useNotificationSettings = () => useQuery({ queryKey: ["notifications", "settings"], queryFn: () => apiFetch<NotificationSettings>("/api/admin/notifications/settings"), retry: false });
export const useNotificationTemplates = () => useQuery({ queryKey: ["notifications", "templates"], queryFn: () => apiFetch<AutoTemplate[]>("/api/admin/notifications/templates"), retry: false });
export const createNotificationApi = (draft: NotificationInput, mode: "draft" | "submit", requestId: string) => apiFetch<OwnerNotification>("/api/admin/notifications", json("POST", { draft, mode, requestId }));
export const updateNotificationApi = (id: string, draft: NotificationInput, revision: number) => apiFetch<OwnerNotification>(`/api/admin/notifications/${id}`, json("PATCH", { draft, revision }));
export const deleteNotificationApi = (id: string) => apiFetch<{ deleted: string; removedRecipients: number }>(`/api/admin/notifications/${id}`, { method: "DELETE" });
export const notificationActionApi = (id: string, action: "send" | "pause" | "resume" | "cancel" | "retry", revision: number) => apiFetch<OwnerNotification>(`/api/admin/notifications/${id}/action`, json("POST", { action, revision }));
export type DeliveryReport = { notification: OwnerNotification; failures: { userId: number; status: string; error: string; attempts: number }[]; logs: { event: string; at: string | null; detail: string }[] };
export const deliveryReportApi = (id: string) => apiFetch<DeliveryReport>(`/api/admin/notifications/${id}`);
export type AudiencePreview = { count: number; telegramEligible: number; sample: { id: number; name: string; username: string; plan: string }[] };
export const audiencePreviewApi = (p: { audience: string; selectedIds: number[]; channel: string; type: string }) => apiFetch<AudiencePreview>("/api/admin/notifications/audience", json("POST", p));
export const searchUsersApi = (q: string) => apiFetch<AudiencePreview["sample"]>(`/api/admin/notifications/users?q=${encodeURIComponent(q)}`);
export const saveNotificationSettingsApi = (settings: NotificationSettings) => apiFetch<NotificationSettings>("/api/admin/notifications/settings", json("PUT", { settings }));
export const saveTemplateApi = (t: { event: string; title: string; message: string; active: boolean }) => apiFetch<AutoTemplate[]>("/api/admin/notifications/templates", json("PUT", t));
export const resetTemplateApi = (event: string) => apiFetch<AutoTemplate[]>(`/api/admin/notifications/templates?event=${encodeURIComponent(event)}`, { method: "DELETE" });
export function uploadNotificationImageApi(file: File) { const f = new FormData(); f.set("file", file); return apiFetch<{ id: string; width: number; height: number }>("/api/admin/notifications/media", { method: "POST", body: f }); }

// Mini App (own notifications only)
const signedIn = () => typeof window !== "undefined" && !!telegramInitData();
export const useMyNotifications = (p: { view: string; type: string; q: string }) => useQuery({ queryKey: ["notifications", "me", p], queryFn: () => apiFetch<{ items: UserNotification[]; unread: number }>(`/api/me/notifications?${new URLSearchParams(p)}`), enabled: signedIn(), refetchInterval: 1000, retry: false });
export const useUnreadCount = () => useQuery({ queryKey: ["notifications", "unread"], queryFn: () => apiFetch<{ unread: number }>("/api/me/notifications/unread"), enabled: signedIn(), refetchInterval: 1000, retry: false });
export const markReadApi = (body: { ids: string[] } | { all: true }) => apiFetch<{ updated: number; unread: number }>("/api/me/notifications/read", json("POST", body));
export const deleteMyNotificationApi = (id: string) => apiFetch<{ deleted: string; unread: number }>(`/api/me/notifications/${id}`, { method: "DELETE" });
export const useMyNotificationPrefs = () => useQuery({ queryKey: ["notifications", "prefs"], queryFn: () => apiFetch<NotificationPrefs>("/api/me/notifications/preferences"), enabled: signedIn(), retry: false });
export const saveMyNotificationPrefsApi = (p: NotificationPrefs) => apiFetch<NotificationPrefs>("/api/me/notifications/preferences", json("PUT", p));
