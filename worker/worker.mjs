// Persistent Koyeb Node service. Web requests never run MTProto or send messages.
import { MongoClient } from 'mongodb';
import os from 'node:os';
import { accountJobRunner } from './account-runtime.mjs';
import { dialogDiscoveryEngine, initializeDiscovery } from './dialog-discovery.mjs';
import { forwardingEngine } from './forwarding-engine.mjs';
import { broadcastEngine, telegramBroadcastSender } from './broadcast-engine.mjs';
import { notificationEngine, telegramNotificationSender } from './notification-engine.mjs';
import { schedulerEngine } from './scheduler-engine.mjs';
import { purgeLogs } from './logs-retention.mjs';
import { withTrackedTask, drainWorker } from './lifecycle.mjs';
import { backupEngine } from './backup-engine.mjs';
console.log('Yonic Forward Pro background worker starting (not the web server)');
const MONGO_URI=process.env.MONGO_URI,BOT_TOKEN=process.env.TELEGRAM_BOT_TOKEN;
const tick=Math.max(1000,Number(process.env.WORKER_TICK_MS??5000));
if(!MONGO_URI||!BOT_TOKEN){console.error('Worker not started: MONGO_URI and TELEGRAM_BOT_TOKEN must be set in Koyeb environment variables.');process.exit(1);}
{const miss=['TELEGRAM_API_ID','TELEGRAM_API_HASH','ACCOUNT_SESSION_KEY'].filter(k=>!process.env[k]);console.log(miss.length?`Worker started. Telegram account login is OFF: missing ${miss.join(', ')}`:'Worker started. Telegram account login is ready.');}
const workerId=`${os.hostname()}-${process.pid}`,client=new MongoClient(MONGO_URI,{retryWrites:true,maxPoolSize:10});
await client.connect();const fromUri=client.options.dbName,db=client.db(process.env.MONGO_DB_NAME??(fromUri&&fromUri!=='test'?fromUri:'yonic'));
let stopping=false,restorePaused=false,telegramVerifiedAt=null,currentTask=null;
// App Settings gates (Step 10): feature_flags and maintenance_settings are re-read every loop so Owner changes apply without restart.
async function appGates(){const [f,m,r]=await Promise.all([db.collection('feature_flags').findOne({key:'global'}),db.collection('maintenance_settings').findOne({key:'global'}),db.collection('backup_runtime').findOne({_id:'global'})]);const fl=f?.values?.features??{},mv=m?.values??{},now=Date.now();const maint=mv.maintenance===true&&!(mv.maintenanceStart&&now<Date.parse(mv.maintenanceStart))&&!(mv.maintenanceEnd&&now>=Date.parse(mv.maintenanceEnd));const paused=restorePaused||r?.restoring===true;return{restoring:paused,groups:fl.groups!==false&&!maint&&!paused,forwarding:fl.forwarding!==false&&!maint&&!paused,broadcasts:fl.broadcasts!==false&&!paused,notifications:fl.notifications!==false&&!paused};}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function tg(method,body){const response=await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});const result=await response.json();if(result.ok&&method==='getMe')telegramVerifiedAt=new Date();return result;}
const accounts=accountJobRunner(db,workerId),engine=forwardingEngine(db,{workerId,tg,minimumInterval:Math.max(1000,Number(process.env.WORKER_MIN_INTERVAL_MS??3000)),stopping:()=>stopping||restorePaused});
const broadcasts=broadcastEngine(db,{workerId,send:telegramBroadcastSender(BOT_TOKEN),ownerId:Number(process.env.OWNER_TELEGRAM_ID),stopping:()=>stopping||restorePaused});
let broadcastBusy=false;
const broadcastTimer=setInterval(()=>{if(broadcastBusy||stopping||restorePaused)return;broadcastBusy=true;void appGates().then(g=>g.broadcasts?broadcasts.tick():undefined).catch(async()=>{await db.collection('system_logs').insertOne({level:'error',source:'broadcast-worker',message:'Broadcast operation failed; uncertain submissions will not be resent',createdAt:new Date()}).catch(()=>{});}).finally(()=>{broadcastBusy=false;});},1500);
const notifications=notificationEngine(db,{workerId,send:telegramNotificationSender(BOT_TOKEN),stopping:()=>stopping||restorePaused});
let notifyBusy=false,notifyBeat=0;
const notifyTimer=setInterval(()=>{if(notifyBusy||stopping||restorePaused)return;notifyBusy=true;void appGates().then(async g=>{if(g.notifications)await notifications.tick();if(Date.now()-notifyBeat>15000){notifyBeat=Date.now();await notifications.heartbeat();}}).catch(async()=>{await db.collection('notification_logs').insertOne({event:'worker_error',message:'Notification operation failed; leases will be recovered',created_at:new Date()}).catch(()=>{});}).finally(()=>{notifyBusy=false;});},1200);
let schedBusy=false,schedBeat=0;const scheduler=schedulerEngine(db,{workerId,stopping:()=>stopping||restorePaused});
const schedTimer=setInterval(()=>{if(schedBusy||stopping||restorePaused)return;schedBusy=true;void appGates().then(g=>g.restoring?undefined:scheduler.tick()).then(async()=>{if(Date.now()-schedBeat>15000){schedBeat=Date.now();await scheduler.heartbeat();}}).catch(async()=>{await db.collection('system_logs').insertOne({level:'error',source:'scheduler-worker',message:'Scheduler operation failed; leases will be recovered',createdAt:new Date()}).catch(()=>{});}).finally(()=>{schedBusy=false;});},2000);
await initializeDiscovery(db);
const discovery=dialogDiscoveryEngine(db,{workerId,stopping:()=>stopping||restorePaused,allowed:async()=>(await appGates()).groups});
let discoveryBusy=false;const discoveryTimer=setInterval(()=>{if(discoveryBusy||stopping||restorePaused)return;discoveryBusy=true;void appGates().then(g=>g.groups?discovery.tick():undefined).catch(()=>{}).finally(()=>{discoveryBusy=false;});},1500);
const backups=backupEngine(db,{workerId,beforeRestore:async()=>{restorePaused=true;await drainWorker(()=>broadcastBusy||tickBusy||notifyBusy||schedBusy||purgeBusy||discoveryBusy||!!currentTask||accounts.isBusy());},afterRestore:async()=>{restorePaused=false;}});let backupBusy=false;const backupTimer=setInterval(()=>{if(backupBusy||stopping)return;backupBusy=true;void backups.tick().catch(()=>{}).finally(()=>{backupBusy=false;});},10000);
let purgeBusy=false;const purgeTimer=setInterval(()=>{if(purgeBusy||stopping||restorePaused)return;purgeBusy=true;void purgeLogs(db).catch(()=>{}).finally(()=>{purgeBusy=false;});},3600000);
let healthBusy=false;const healthTimer=setInterval(()=>{if(healthBusy||stopping||restorePaused)return;healthBusy=true;const began=Date.now();void db.command({ping:1}).then(()=>db.collection('worker_health').updateOne({_id:'database'},{$set:{kind:'database',status:'connected',response_ms:Date.now()-began,lastSeenAt:new Date()}},{upsert:true})).catch(()=>db.collection('system_logs').insertOne({level:'error',source:'database',message:'Database connectivity check failed',createdAt:new Date()}).catch(()=>{})).finally(()=>{healthBusy=false;});},60000);
let tickBusy=false;
const timer=setInterval(()=>{if(tickBusy||stopping||restorePaused)return;tickBusy=true;void appGates().then(g=>g.restoring?undefined:heartbeat()).catch(()=>{}).finally(()=>{tickBusy=false;});},1500);
// Account logins get their own fast loop so a new QR/OTP job is picked up within ~0.5s.
let accBusy=false;const accTimer=setInterval(()=>{if(accBusy||stopping||restorePaused)return;accBusy=true;void accounts.tick().catch(()=>{}).finally(()=>{accBusy=false;});},Math.max(200,Number(process.env.WORKER_ACCOUNT_TICK_MS??500)));
async function heartbeat(status=stopping?'stopping':'running'){await db.collection('worker_health').updateOne({_id:workerId},{$set:{kind:'forwarding',status,lastSeenAt:new Date(),telegramVerifiedAt,currentTask}},{upsert:true});}
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{stopping=true;});
// Legacy schedules are deliberately not auto-executed without Step 6 account/group validation.
// Step 6 schedules are durable forwarding_tasks.runAt/nextAttemptAt entries. Step 14 owns other schedule kinds.
try {
 await heartbeat();
 while(!stopping){
  try{await engine.recover();if(!(await appGates()).forwarding){await sleep(tick);continue;}const task=await engine.claimTask();if(task){await withTrackedTask(String(task._id),value=>{currentTask=value;},()=>engine.process(task));}else await sleep(tick);}
  catch{await db.collection('system_logs').insertOne({level:'error',source:'worker',message:'Forwarding worker operation failed; pending claims will be recovered',createdAt:new Date()}).catch(()=>{});await sleep(tick);}
 }
}finally{clearInterval(discoveryTimer);clearInterval(healthTimer);clearInterval(backupTimer);clearInterval(purgeTimer);clearInterval(timer);clearInterval(accTimer);clearInterval(broadcastTimer);clearInterval(notifyTimer);clearInterval(schedTimer);while(discoveryBusy||accBusy||healthBusy||backupBusy||broadcastBusy||tickBusy||notifyBusy||schedBusy)await sleep(100);await notifications.heartbeat('stopped').catch(()=>{});await scheduler.heartbeat('stopped').catch(()=>{});await broadcasts.heartbeat('stopped').catch(()=>{});await heartbeat('stopping').catch(()=>{});await accounts.close();await heartbeat('stopped').catch(()=>{});await client.close();}
