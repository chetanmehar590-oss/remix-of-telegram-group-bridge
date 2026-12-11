// Content & Templates client: Mini App reads live published content; the Owner panel calls protected admin APIs.
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "./api-client";
import { placementKey, type ContentItem, type ContentRecord, type ContentSlot, type ContentVersion, type MediaType } from "./backend/content";
export * from "./backend/content";

/** Live published content for the Mini App; refreshes so Owner publishes appear without a reload. */
export function useContent(lang = "en") {
  const q = useQuery({ queryKey: ["content", "published", lang], queryFn: () => apiFetch<ContentItem[]>(`/api/content/published?lang=${encodeURIComponent(lang)}`), refetchInterval: 30000, retry: false, enabled: typeof window !== "undefined" });
  return q.data ?? [];
}
export function publishedContent(items: ContentItem[]) { return items; }
export function contentAt(items: ContentItem[], slot: ContentSlot) { return items.find(i => i.slot === slot && placementKey(i)); }
export function contentFor(items: ContentItem[], slot: ContentSlot) { return items.filter(i => i.slot === slot).sort((a, b) => a.order - b.order); }
export function mediaSrc(media: NonNullable<ContentItem["media"]>, owner = false) {
  return media.source === "url" ? media.ref : `/api/${owner ? "admin/content" : "content"}/media/${media.ref}`;
}

export type ContentList = { records: ContentRecord[]; categories: { name: string; builtIn: boolean }[]; stats: { total: number; byKind: Record<string, number>; published: number; unpublished: number } };
export function useAdminContent(params: { q: string; kind: string; category: string; status: string }) {
  const s = new URLSearchParams(params);
  return useQuery({ queryKey: ["content", "admin", params], queryFn: () => apiFetch<ContentList>(`/api/admin/content?${s}`), retry: false });
}
export function useContentVersions(id: string | undefined) {
  return useQuery({ queryKey: ["content", "versions", id], queryFn: () => apiFetch<ContentVersion[]>(`/api/admin/content/${id}/versions`), enabled: !!id, retry: false });
}
const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });
export const createContent = (item: ContentItem) => apiFetch<ContentRecord>("/api/admin/content", json("POST", { item }));
export const updateContent = (id: string, item: ContentItem, expectedVersion: number) => apiFetch<ContentRecord>(`/api/admin/content/${id}`, json("PATCH", { item, expectedVersion }));
export const deleteContent = (id: string) => apiFetch<{ deleted: string }>(`/api/admin/content/${id}`, { method: "DELETE" });
export const contentAction = (id: string, action: "publish" | "unpublish" | "duplicate" | "enable" | "disable" | "restore", expectedVersion: number, version?: number) => apiFetch<ContentRecord>(`/api/admin/content/${id}/action`, json("POST", { action, expectedVersion, version }));
export const previewContent = (item: ContentItem) => apiFetch<{ item: ContentItem; rendered: { title: string; text: string } }>("/api/admin/content/preview", json("POST", { item }));
export const createCategory = (name: string) => apiFetch<ContentList["categories"]>("/api/admin/content/categories", json("POST", { name }));
export const deleteCategory = (name: string) => apiFetch<ContentList["categories"]>(`/api/admin/content/categories?name=${encodeURIComponent(name)}`, { method: "DELETE" });
export function uploadContentMedia(file: File, type: MediaType) {
  const form = new FormData(); form.set("file", file); form.set("type", type);
  return apiFetch<NonNullable<ContentItem["media"]>>("/api/admin/content/media", { method: "POST", body: form });
}
