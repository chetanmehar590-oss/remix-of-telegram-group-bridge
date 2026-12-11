import { Send, ExternalLink, FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { mediaSrc, parseRich, renderVariables, type ContentItem, type Variable } from "@/lib/content-store";
import { useAppSettings } from "@/lib/app-settings-store";

/** Renders content safely. Owner previews use sample variables; the Mini App passes real values and blanks the rest. */
export function ContentPreview({ item, links = false, owner = false, values = {} }: { item: ContentItem; links?: boolean; owner?: boolean; values?: Partial<Record<Variable, string>> }) {
  const settings = useAppSettings();
  const vars = { app_name: settings.name, support_link: settings.supportLink, ...values };
  const text = renderVariables(item.text, vars, owner), title = renderVariables(item.title, vars, owner);
  const m = item.media;
  return <div className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-3">
    <p className="flex items-center gap-2 text-xs text-accent-foreground"><Send className="size-4" />{settings.botUsername}</p>
    {m?.type === "photo" && <img src={mediaSrc(m, owner)} alt={m.alt} loading="lazy" className="max-h-64 w-full rounded-md object-contain" />}
    {m?.type === "video" && <video src={mediaSrc(m, owner)} controls preload="metadata" aria-label={m.alt} className="max-h-64 w-full rounded-md" />}
    {m?.type === "document" && <a href={mediaSrc(m, owner)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 break-all rounded-md border border-border p-2 text-sm"><FileDown className="size-4 shrink-0" />{m.name}</a>}
    {title && <p className="break-words font-semibold">{title}</p>}
    {text && <p className="whitespace-pre-wrap break-words text-sm">{parseRich(text).map((s, i) => s.href ? <a key={i} href={s.href} target="_blank" rel="noopener noreferrer" className="text-primary underline">{s.text}</a> : s.bold ? <strong key={i}>{s.text}</strong> : s.italic ? <em key={i}>{s.text}</em> : <span key={i}>{s.text}</span>)}</p>}
    <div className="grid gap-2">{item.buttons.map((button, i) => links
      ? <Button key={i} asChild variant="outline" className="h-auto min-h-9 whitespace-normal"><a href={button.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="shrink-0" />{button.text}</a></Button>
      : <span key={i} className="flex min-h-9 items-center justify-center gap-2 rounded-md border border-border p-2 text-center text-sm"><ExternalLink className="size-4 shrink-0" /><span className="break-words">{button.text}</span></span>)}</div>
  </div>;
}
