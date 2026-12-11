import { useEffect, useRef, useState } from 'react';
import { Play, Pause, Square, Trash2, RotateCcw, RefreshCw, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { availableActions, type useForwardingApi, type TaskActionLabel } from '@/lib/forwarding-client';
type Api = ReturnType<typeof useForwardingApi>;
const icons = {Start:Play,Resume:Play,Pause,Stop:Square,Retry:RotateCcw,Cancel:XCircle,Delete:Trash2};
export function ForwardTaskControls({api}:{api:Api}){
 const [error,setError]=useState(''),[selected,setSelected]=useState<string>(),[details,setDetails]=useState<Awaited<ReturnType<Api['detail']>>>();
 const feedback=useRef<HTMLParagraphElement>(null);
 useEffect(()=>{if(error)feedback.current?.scrollIntoView({block:'nearest'});},[error]);
 // Keep the open task's per-group results live while the Worker sends (same refresh cycle as the task list).
 useEffect(()=>{if(!selected)return;let live=true;void api.detail(selected).then(d=>{if(live)setDetails(d);}).catch(()=>{});return()=>{live=false;};},[selected,api.query.dataUpdatedAt]);
 const run=(id:string,action:TaskActionLabel)=>{if(['Stop','Cancel','Delete'].includes(action)&&!window.confirm(`${action} this forwarding task?`))return;setError('');void api.control(id,action).catch(e=>setError(e instanceof Error?e.message:'Task action failed'));};
 return <section className="space-y-3 border-t border-primary pt-3"><header className="flex items-center justify-between gap-2"><h2 className="font-bold">Forwarding Tasks & History</h2><Button size="icon" variant="ghost" aria-label="Refresh forwarding tasks" onClick={()=>void api.refresh()}><RefreshCw /></Button></header>
 {api.query.error&&<p role="alert" className="break-words text-xs text-destructive">{api.query.error.message}</p>}{error&&<p ref={feedback} role="alert" className="break-words text-xs text-destructive">{error}</p>}
 {api.tasks.map(t=><article key={t.id} className="space-y-2 rounded-lg border border-border p-3"><div className="flex items-center justify-between gap-2"><Button variant="link" className="h-auto min-w-0 whitespace-normal p-0 text-left text-sm" onClick={()=>{setSelected(t.id);void api.detail(t.id).then(setDetails).catch(e=>setError(e instanceof Error?e.message:'Details unavailable'));}}>{t.name}</Button><span className="text-xs">{t.status}</span></div><progress value={t.progress} max={100} aria-label={`${t.name} progress`} className="h-2 w-full accent-primary"/><p className="text-xs text-muted-foreground">{t.targetIds.length} groups · {t.sent} acknowledged · {t.failed} failed · {t.unknown} uncertain · {t.progress}%</p>{t.error&&<p className="break-words text-xs text-destructive">{t.error}</p>}<div className="flex flex-wrap gap-2">{availableActions(t).map(action=>{const Icon=icons[action];return <Button key={action} variant="outline" size="icon" aria-label={`${action} ${t.name}`} title={action} onClick={()=>run(t.id,action)}><Icon /></Button>;})}<Button variant="ghost" size="icon" title="Cancel" aria-label={`Cancel ${t.name}`} disabled={['Completed','Stopped','Cancelled'].includes(t.status)} onClick={()=>run(t.id,'Cancel')}><XCircle /></Button><Button variant="ghost" size="icon" title="Delete" aria-label={`Delete ${t.name}`} disabled={['Running','Queued','Scheduled'].includes(t.status)} onClick={()=>run(t.id,'Delete')}><Trash2 /></Button></div></article>)}
 {!api.tasks.length&&<p className="text-sm text-muted-foreground">{api.query.isPending?'Loading tasks…':api.query.isError?'Task history unavailable':'No forwarding tasks'}</p>}
 {selected&&details&&<section className="space-y-2 border-y border-border py-3"><h3 className="font-bold">{details.task.name}</h3>{details.jobs.map((j,i)=><p key={`${j.targetChatId}:${j.sourceMessageId}:${i}`} className="break-words text-xs">{j.targetChatId} · {j.sourceMessageId??'Text'} · {j.status}{j.error?` · ${j.error}`:''}{j.sentMessageIds.length?` · Telegram message IDs: ${j.sentMessageIds.join(', ')}`:''}</p>)}</section>}
 </section>;
}
