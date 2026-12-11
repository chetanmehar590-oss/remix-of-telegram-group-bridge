import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { uploadMedia } from '@/lib/backend/broadcasts.server';
export const Route=createFileRoute('/api/admin/broadcasts/media')({server:{handlers:{
POST:api(async({request})=>{const owner=await requireOwner(request);return withDb(db=>uploadMedia(db,owner.tgId,request));}),
}}});
