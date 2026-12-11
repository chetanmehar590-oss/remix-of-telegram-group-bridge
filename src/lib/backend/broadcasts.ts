// Browser-safe validation and audience rules. No demo users or delivery simulation.
import { z } from 'zod';
import { broadcastEligibleFilter, broadcastAudienceFilter } from '../../../worker/broadcast-core.mjs';
export const audienceNames = ['All Eligible Bot Users','Selected Users','Free','Basic','Pro','Premium','Ultra','Active Users','Inactive Users','Recently Registered Users','Expired Subscription Users'] as const;
export const messageTypes = ['Text','Photo','Video','File','Document'] as const;
export const broadcastStatuses = ['Draft','Queued','Scheduled','Running','Paused','Completed','Cancelled'] as const;
export const inlineButtonSchema=z.object({text:z.string().trim().min(1).max(64),url:z.string().url().max(2048).refine(v=>{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password;},'Use an HTTPS link without credentials')}).strict();
export const attachmentSchema=z.object({id:z.string().regex(/^[a-f0-9]{24}$/),name:z.string().min(1).max(255),size:z.number().int().positive().max(20*1024*1024),mime:z.string().max(100)}).strict();
export const draftSchema=z.object({
 title:z.string().trim().min(1).max(100), audience:z.enum(audienceNames),selectedIds:z.array(z.string().regex(/^[1-9][0-9]{0,14}$/)).max(10000),
 type:z.enum(messageTypes),message:z.string().max(4096),attachment:attachmentSchema.nullable(),buttons:z.array(inlineButtonSchema).max(5),
 scheduled:z.boolean(),scheduleAt:z.string().max(40),timezone:z.string().max(80).refine(v=>{try{new Intl.DateTimeFormat('en',{timeZone:v});return true;}catch{return false;}},'Invalid timezone'),
 repeat:z.enum(['None','Daily','Weekly']),silent:z.boolean(),format:z.enum(['Plain','HTML','MarkdownV2']),
}).strict();
export type BroadcastInput=z.infer<typeof draftSchema>;
export type BroadcastDraft=Omit<BroadcastInput,'attachment'> & {attachment:(z.infer<typeof attachmentSchema>&{previewUrl?:string})|null};
export type Delivery={userId:string;username:string;status:string;error:string;attempts:number;sentAt:string|null;messageId:number|null;broadcastId?:string;title?:string;createdAt?:string};
export type Broadcast=BroadcastDraft & {id:string;status:typeof broadcastStatuses[number];recipientCount:number;delivered:number;failed:number;pending:number;unknown:number;skipped:number;createdAt:string;startTime:string|null;completionTime:string|null;deliveries:Delivery[];repeatStopped:boolean};
export type MessageTemplate={id:string;name:string;message:string;buttons:z.infer<typeof inlineButtonSchema>[];format:BroadcastInput['format']};
export type Recipient={id:string;name:string;username:string;plan:string;eligible:boolean};
export function blankBroadcast():BroadcastDraft{return{title:'',audience:'All Eligible Bot Users',selectedIds:[],type:'Text',message:'',attachment:null,buttons:[],scheduled:false,scheduleAt:'',timezone:'UTC',repeat:'None',silent:false,format:'Plain'};}
export function validateBroadcast(input:BroadcastDraft,mode:'Draft'|'Queue',now=Date.now()) {
 const attachment=input.attachment?{id:input.attachment.id,name:input.attachment.name,size:input.attachment.size,mime:input.attachment.mime}:null;
 const data=draftSchema.parse({...input,attachment});
 if(data.type==='Text'&&!data.message.trim())throw new Error('Enter a text message');
 if(data.type==='Text'&&data.attachment)throw new Error('Text messages cannot contain attachments');
 if(data.type!=='Text'&&data.message.length>1024)throw new Error('Media captions cannot exceed 1024 characters');
 if(data.type!=='Text'&&!data.attachment)throw new Error('Upload an attachment first');
 if(data.type==='Photo'&&data.attachment&&!/^image\/(jpeg|png|webp)$/.test(data.attachment.mime))throw new Error('Choose JPEG, PNG or WebP');
 if(data.type==='Video'&&data.attachment?.mime!=='video/mp4')throw new Error('Choose an MP4 video');
 if(data.repeat!=='None'&&!data.scheduled)throw new Error('Repeat requires a schedule');
 if(mode==='Queue'&&data.scheduled&&(!Number.isFinite(Date.parse(data.scheduleAt))||Date.parse(data.scheduleAt)<=now))throw new Error('Choose a future date and time');
 return data;
}
export const eligibleFilter=broadcastEligibleFilter;
export function audienceFilter(draft:Pick<BroadcastInput,'audience'|'selectedIds'>,now=new Date()){return broadcastAudienceFilter(draft,now);}
export function controlState(status:string,action:string){
 const allowed:Record<string,string[]>={start:['Draft'],pause:['Queued','Scheduled','Running'],resume:['Paused'],cancel:['Draft','Queued','Scheduled','Running','Paused'],retry:['Completed','Paused']};
 if(!allowed[action]?.includes(status))throw new Error(`Cannot ${action} a ${status} broadcast`);
 return action==='pause'?'Paused':action==='cancel'?'Cancelled':'Queued';
}
export function deliveryTotals(broadcasts:Broadcast[]){return broadcasts.reduce((t,b)=>({delivered:t.delivered+b.delivered,failed:t.failed+b.failed,pending:t.pending+b.pending}),{delivered:0,failed:0,pending:0});}
