import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { mediaResponse } from '@/lib/backend/broadcasts.server';
export const Route=createFileRoute('/api/admin/broadcasts/media/$id')({server:{handlers:{
GET:api(async({request,params})=>{const owner=await requireOwner(request);return withDb(db=>mediaResponse(db,owner.tgId,params['id']??''));}),
}}});
