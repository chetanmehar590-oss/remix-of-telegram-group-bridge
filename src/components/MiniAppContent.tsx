import { useState } from "react";
import { createPortal } from "react-dom";
import { FileText, X, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ContentPreview } from "@/components/ContentPreview";
import { useContent, contentAt, contentFor, renderVariables, type ContentItem, type ContentSlot, type Variable } from "@/lib/content-store";
import { useAppSettings } from "@/lib/app-settings-store";
import { useMe } from "@/lib/api-client";

/** Real values for content variables; anything unknown renders blank, never sample data. */
export function useContentValues(): Partial<Record<Variable, string>> {
  const me = useMe().data?.user;
  if (!me) return {};
  return { user_name: me.first_name ?? me.username ?? "", username: me.username ? `@${me.username}` : "", plan_name: me.subscription_id ?? "" };
}
function useLiveContent() { const settings = useAppSettings(); return useContent(settings.language); }

/** Owner-published content for one Mini App page placement, in display order. Renders nothing when none is live. */
export function PageContent({ slot }: { slot: ContentSlot }) {
  const settings = useAppSettings(); const values = useContentValues();
  const items = contentFor(useLiveContent(), slot).filter(i => settings.features.media || i.kind !== "Banners & Media");
  if (!items.length) return null;
  return <section className="space-y-2" aria-label={`${slot} announcements`}>{items.map(i => <ContentPreview key={i.id} item={i} links values={values} />)}</section>;
}

export function MiniAppContent() {
  const settings = useAppSettings(); const values = useContentValues();
  const items = useLiveContent(); const welcome = contentAt(items, "Welcome");
  const dashboard = contentFor(items, "Dashboard");
  const pages = dashboard.filter(i => i.kind === "Static Pages");
  const [page, setPage] = useState<ContentItem>();
  return <>
    {welcome && settings.welcomeMessage && <ContentPreview item={welcome} links values={values} />}
    {dashboard.filter(item => item.kind !== "Static Pages" && (settings.features.media || item.kind !== "Banners & Media")).map(item => <ContentPreview key={item.id} item={item} links values={values} />)}
    {pages.length > 0 && <nav className="flex flex-wrap gap-2" aria-label="App information">{pages.map(item => <Button key={item.id} size="sm" variant="ghost" onClick={() => setPage(item)}><FileText />{item.title || item.name}</Button>)}</nav>}
    {page && createPortal(<div role="dialog" aria-modal="true" aria-label={page.name} className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-background/95 p-3"><section className="w-full max-w-md space-y-3 rounded-lg border border-border bg-card p-4"><header className="flex items-center justify-between gap-2"><h2 className="font-bold">{page.title || page.name}</h2><Button variant="ghost" size="icon" aria-label="Close information" onClick={() => setPage(undefined)}><X /></Button></header><ContentPreview item={page} links values={values} /></section></div>, document.body)}
  </>;
}
export function MiniTemplatePicker({ onChoose }: { onChoose: (message: string) => void }) {
  const values = useContentValues(); const [open, setOpen] = useState(false);
  const items = useLiveContent().filter(item => item.kind === "Message Templates" && (item.slot === "Library" || item.slot === "Forwarding"));
  return <><Button size="sm" className="btn-glow" onClick={() => setOpen(true)}><Layers />Template</Button>{open && createPortal(<div role="dialog" aria-modal="true" aria-label="Message templates" className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-background/95 p-3"><section className="max-h-[85vh] w-full max-w-md space-y-3 overflow-y-auto rounded-lg border border-border bg-card p-4"><header className="flex justify-between gap-2"><h2 className="font-bold">Message Templates</h2><Button size="icon" variant="ghost" aria-label="Close templates" onClick={() => setOpen(false)}><X /></Button></header>{items.map(item => <article key={item.id} className="space-y-2 border-b border-border pb-3"><h3 className="text-sm font-semibold">{item.name}</h3><ContentPreview item={item} values={values} /><Button size="sm" onClick={() => { onChoose(renderVariables(item.text, values)); setOpen(false); }}>Use Template</Button></article>)}{!items.length && <p>No active templates</p>}</section></div>, document.body)}</>;
}
