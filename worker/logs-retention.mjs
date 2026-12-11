// Step 16: hourly log retention in the persistent worker. Reads logs_settings each run; never touches money or queue records.
export const DEFAULT_RETENTION={activity_logs:365,forwarding_logs:180,broadcast_logs:180,task_execution_logs:180,system_logs:90};
const FIELD={activity_logs:'createdAt',forwarding_logs:'createdAt',broadcast_logs:'created_at',task_execution_logs:'created_at',system_logs:'createdAt'};
export async function purgeLogs(db,now=new Date()){
 const s=await db.collection('logs_settings').findOne({key:'global'});const out={};
 for(const [col,def] of Object.entries(DEFAULT_RETENTION)){const n=Number(s?.retention?.[col]);const days=Number.isInteger(n)&&n>=7&&n<=730?n:def;
  const r=await db.collection(col).deleteMany({[FIELD[col]]:{$lt:new Date(now.getTime()-days*86400000)}});out[col]=r.deletedCount??0;}
 return out;
}
