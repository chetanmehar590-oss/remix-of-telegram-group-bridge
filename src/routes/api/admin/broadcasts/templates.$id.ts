import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { saveTemplate, deleteTemplate } from '@/lib/backend/broadcasts.server';
export const Route=createFileRoute('/api/admin/broadcasts/templates/$id')({server:{handlers:{
PATCH:api(async({request,params})=>{const owner=await requireOwner(request);const body=await readJson(request);return withDb(db=>saveTemplate(db,owner.tgId,body,params['id']));}),
DELETE:api(async({request,params})=>{const owner=await requireOwner(request);return withDb(db=>deleteTemplate(db,owner.tgId,params['id']??''));}),
}}});
