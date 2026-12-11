import { Temporal } from '@js-temporal/polyfill';
export const BROADCAST_INTERVAL_MS = 1000; // Deliberately conservative, shared across worker instances.
export const MAX_ATTEMPTS = 4;
export function botEligible(user) {
 return Boolean(user && Number.isSafeInteger(user.telegram_id) && user.telegram_id > 0 && user.botContactAllowed === true && user.bot_contact_verified_at && user.botBlocked !== true && user.account_status !== 'banned' && user.account_status !== 'disabled');
}
export function recoverRecipient(status) { return status === 'sending' ? 'unknown' : status === 'claimed' ? 'pending' : status; }
export function deliveryOutcome(result, attempts) {
 if (result?.ok === true && Number.isSafeInteger(result.result?.message_id) && result.result.message_id > 0) return {status:'sent',retryable:false,waitMs:0,error:''};
 const code = Number(result?.error_code);
 if (code === 429 && Number(result?.parameters?.retry_after) > 0) return {status:attempts < MAX_ATTEMPTS ? 'retry' : 'failed',retryable:true,waitMs:Math.ceil(result.parameters.retry_after)*1000,error:'Telegram rate limit'};
 if (code === 403) return {status:'failed',retryable:false,waitMs:0,error:'Bot blocked or contact unavailable'};
 if (code === 400) return {status:'failed',retryable:attempts < MAX_ATTEMPTS,waitMs:0,error:'Telegram rejected the message or chat'};
 if (code === 401 || code === 404) return {status:'failed',retryable:attempts < MAX_ATTEMPTS,waitMs:0,error:'Bot authentication or configuration failed'};
 // Timeouts, HTTP 5xx and malformed acknowledgements may have sent. Bot API has no idempotency key.
 return {status:'unknown',retryable:false,waitMs:0,error:'Delivery outcome uncertain; inspect before any new send'};
}
export function scheduleInstant(local, timezone) {
 return Temporal.PlainDateTime.from(local).toZonedDateTime(timezone, {disambiguation:'reject'}).toInstant().toString();
}
export function localSchedule(iso, timezone) {
 if (!iso) return '';
 return Temporal.Instant.from(iso).toZonedDateTimeISO(timezone).toPlainDateTime().toString().slice(0,16);
}
export function nextOccurrence(iso, timezone, repeat, now) {
 let date=Temporal.Instant.from(iso).toZonedDateTimeISO(timezone);
 const days=repeat==='Weekly'?7:1;
 const bound=Temporal.Instant.fromEpochMilliseconds(now);
 do { date=date.add({days}); } while (Temporal.Instant.compare(date.toInstant(),bound)<=0);
 return date.toInstant().toString();
}

export function broadcastEligibleFilter(){return{telegram_id:{$gt:0},botContactAllowed:true,bot_contact_verified_at:{$type:'date'},botBlocked:{$ne:true},account_status:{$nin:['banned','disabled']}};}
export function broadcastAudienceFilter(draft,now=new Date()){
 const extra={},activeSince=new Date(now.getTime()-7*86400000);
 switch(draft.audience){
 case 'Selected Users':extra.telegram_id={$in:[...new Set(draft.selectedIds.map(Number))]};break;
 case 'Free':case 'Basic':case 'Pro':case 'Premium':case 'Ultra':extra.subscription_id=draft.audience.toLowerCase();break;
 case 'Active Users':extra.account_status='active';extra.last_active={$gte:activeSince};break;
 case 'Inactive Users':extra.$or=[{account_status:'inactive'},{last_active:{$lt:activeSince}},{last_active:null}];break;
 case 'Recently Registered Users':extra.registration_date={$gte:activeSince};break;
 case 'Expired Subscription Users':extra.subscription_expires_at={$lte:now,$type:'date'};break;
 }
 return{$and:[broadcastEligibleFilter(),extra]};
}
