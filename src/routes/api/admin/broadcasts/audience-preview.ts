import { createFileRoute } from '@tanstack/react-router';
import { api, readJson, requireOwner } from '@/lib/backend/http.server';
import { withDb } from '@/lib/backend/mongo.server';
import { previewAudience } from '@/lib/backend/broadcasts.server';
export const Route=createFileRoute('/api/admin/broadcasts/audience-preview')({server:{handlers:{
POST:api(async({request})=>{const owner=await requireOwner(request);const body=await readJson(request);return withDb(db=>previewAudience(db,owner.tgId,body));}),
}}});
