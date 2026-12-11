import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { overview, saveBroadcast } from '@/lib/backend/broadcasts.server';
export const Route=createFileRoute('/api/admin/broadcasts/')({server:{handlers:{
GET:api(async({request})=>{const owner=await requireOwner(request);return withDb(db=>overview(db,owner.tgId,Object.fromEntries(new URL(request.url).searchParams)));}),
POST:api(async({request})=>{const owner=await requireOwner(request);const body=await readJson(request);return withDb(db=>saveBroadcast(db,owner.tgId,body));}),
}}});
