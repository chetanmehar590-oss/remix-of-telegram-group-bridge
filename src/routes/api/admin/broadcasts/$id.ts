import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { getBroadcast, saveBroadcast, deleteBroadcast } from '@/lib/backend/broadcasts.server';
export const Route=createFileRoute('/api/admin/broadcasts/$id')({server:{handlers:{
GET:api(async({request,params})=>{const owner=await requireOwner(request);return withDb(db=>getBroadcast(db,owner.tgId,params['id']??''));}),
PATCH:api(async({request,params})=>{const owner=await requireOwner(request);const body=await readJson(request);return withDb(db=>saveBroadcast(db,owner.tgId,body,params['id']));}),
DELETE:api(async({request,params})=>{const owner=await requireOwner(request);return withDb(db=>deleteBroadcast(db,owner.tgId,params['id']??''));}),
}}});
