import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { controlBroadcast } from '@/lib/backend/broadcasts.server';
export const Route=createFileRoute('/api/admin/broadcasts/$id/control')({server:{handlers:{
POST:api(async({request,params})=>{const owner=await requireOwner(request);const body=await readJson(request);return withDb(db=>controlBroadcast(db,owner.tgId,params['id']??'',body));}),
}}});
