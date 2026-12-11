import { beforeEach, describe, expect, it } from "vitest";
import { audienceRecipients, broadcastRecipients, blankBroadcast, eligibleRecipient, saveBroadcast, getBroadcastDemo, resetBroadcastDemo, validateBroadcast, cancelBroadcast, saveMessageTemplate } from "./broadcast-demo";
beforeEach(resetBroadcastDemo);
const now=Date.parse("2026-12-01T12:00:00Z");
const draft=()=>({...blankBroadcast(),title:"Test broadcast",message:"Hello bot contacts"});
describe("Bot broadcast eligibility",()=>{
  it("All Users excludes users who never initiated bot contact",()=>{const users=audienceRecipients(draft(),broadcastRecipients,"2026-12-01");expect(users.some(u=>u.id==="7012345678")).toBe(false);expect(users).toHaveLength(4);});
  it("selected targeting cannot bypass valid contact",()=>{expect(audienceRecipients({...draft(),audience:"Selected Users",selectedIds:["7012345678"]},broadcastRecipients,"2026-12-01")).toHaveLength(0);});
  it("rejects invalid contact even when botStarted is true",()=>{const u=broadcastRecipients[0];if(!u)throw new Error("Missing user");expect(eligibleRecipient({...u,contactValid:false})).toBe(false);});
  it("excludes blocked and banned bot contacts",()=>{const u=broadcastRecipients[0];if(!u)throw new Error("Missing user");expect(eligibleRecipient({...u,botBlocked:true})).toBe(false);expect(eligibleRecipient({...u,banned:true})).toBe(false);});
  it.each([['Free',1],['Basic',1],['Pro',2],['Ultra',0]] as const)("targets %s eligible users",(audience,count)=>{expect(audienceRecipients({...draft(),audience},broadcastRecipients,"2026-12-01")).toHaveLength(count);});
  it("targets only active eligible users",()=>{expect(audienceRecipients({...draft(),audience:"Active Users"},broadcastRecipients,"2026-12-01").map(u=>u.id)).toEqual(["7345892010","6982347201"]);});
  it("targets only inactive eligible users",()=>{expect(audienceRecipients({...draft(),audience:"Inactive Users"},broadcastRecipients,"2026-12-01").map(u=>u.id)).toEqual(["7123456789","7564321098"]);});
  it("fails to queue an audience with no valid contacts",()=>{expect(()=>validateBroadcast({...draft(),audience:"Ultra"},"Queue",now)).toThrow("No eligible recipients");});
});
describe("Broadcast drafts and schedules",()=>{
  it("queues recipients without inventing deliveries",()=>{const b=saveBroadcast(draft(),"Queue");expect(b.status).toBe("Queued");expect(b.deliveries).toHaveLength(4);expect(b.deliveries.every(d=>d.status==="Pending")).toBe(true);});
  it("saves drafts without queued recipients",()=>{const b=saveBroadcast(draft(),"Draft");expect(b.recipientIds).toHaveLength(0);expect(b.status).toBe("Draft");});
  it("preserves silent notifications and repeat settings",()=>{const scheduleAt=new Date(Date.now()+86400000).toISOString();const b=saveBroadcast({...draft(),scheduled:true,scheduleAt,repeat:"Daily",silent:true},"Queue");expect(b.status).toBe("Scheduled");expect(b.silent).toBe(true);expect(b.repeat).toBe("Daily");expect(b.scheduleAt).toBe(scheduleAt);});
  it("rejects a past schedule",()=>{expect(()=>validateBroadcast({...draft(),scheduled:true,scheduleAt:"2026-11-30T12:00:00Z"},"Queue",now)).toThrow("future");});
  it("requires a schedule for repeat",()=>{expect(()=>validateBroadcast({...draft(),repeat:"Weekly"},"Queue",now)).toThrow("requires a schedule");});
  it("requires a text message",()=>{expect(()=>validateBroadcast({...draft(),message:" "},"Draft",now)).toThrow("text message");});
  it("requires photo attachment and rejects incorrect media",()=>{expect(()=>validateBroadcast({...draft(),type:"Photo"},"Queue",now)).toThrow("Attach");expect(()=>validateBroadcast({...draft(),type:"Photo",attachment:{name:"file.pdf",size:100,mime:"application/pdf",previewUrl:"blob:example"}},"Queue",now)).toThrow("photo");});
  it("rejects unsafe inline URLs",()=>{expect(()=>validateBroadcast({...draft(),buttons:[{text:"Open",url:"javascript:alert(1)"}]},"Queue",now)).toThrow();});
  it("preserves valid inline button links",()=>{const b=saveBroadcast({...draft(),buttons:[{text:"Bot",url:"https://t.me/AdsFarming_bot"}]},"Queue");expect(b.buttons[0]?.url).toBe("https://t.me/AdsFarming_bot");});
  it("cancels pending sample work",()=>{const b=saveBroadcast(draft(),"Queue");cancelBroadcast(b.id);expect(getBroadcastDemo().broadcasts.find(x=>x.id===b.id)?.status).toBe("Cancelled");});
  it("saves reusable message templates",()=>{saveMessageTemplate("Announcement","Hello contacts",[]);expect(getBroadcastDemo().templates.find(t=>t.name==="Announcement")?.message).toBe("Hello contacts");});
});