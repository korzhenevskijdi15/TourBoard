"use strict";

const assert = require("node:assert/strict");
const {
  CRITICAL_EVENTS, creatorNotificationPreferences, creatorNotificationMessage,
  createCreatorNotificationService
} = require("../creator-notifications");

function createPool() {
  const rows = new Map();
  return {
    rows,
    async query(sql, params = []) {
      if (sql.startsWith("INSERT INTO notification_deliveries")) {
        const [id, dedupeKey, organizationId, recipient, notificationType, , payload] = params;
        if (![...rows.values()].some(row => row.dedupe_key === dedupeKey)) {
          rows.set(id, {id,dedupe_key:dedupeKey,organization_id:organizationId,recipient,notification_type:notificationType,payload:JSON.parse(payload),status:"pending",attempts:0});
        }
        return {rowCount:1,rows:[]};
      }
      if (sql.startsWith("SELECT id FROM notification_deliveries")) {
        return {rows:[...rows.values()].filter(row=>row.notification_type.startsWith("creator_event_")&&["pending","failed"].includes(row.status)).map(row=>({id:row.id}))};
      }
      if (sql.includes("RETURNING id,organization_id,recipient,notification_type,payload")) {
        const row=rows.get(params[0]);
        if(!row||!["pending","failed"].includes(row.status))return {rowCount:0,rows:[]};
        row.status="sending";row.attempts++;
        return {rowCount:1,rows:[row]};
      }
      if (sql.includes("SET status='sent'")) {
        const row=rows.get(params[0]);if(row){row.status="sent";row.recipient=params[1]}
        return {rowCount:row?1:0,rows:[]};
      }
      if (sql.includes("SET status='cancelled'")) {
        const row=rows.get(params[0]);if(row)row.status="cancelled";
        return {rowCount:row?1:0,rows:[]};
      }
      if (sql.includes("SET status=$2")) {
        const row=rows.get(params[0]);if(row)row.status=params[1];
        return {rowCount:row?1:0,rows:[]};
      }
      return {rowCount:0,rows:[]};
    }
  };
}

async function main() {
  const creator={role:"creator",settings:{notificationEmail:"owner@example.com",creatorNotifications:{paidPeriodEnded:false,paymentFailed:true}}};
  assert.deepEqual(creatorNotificationPreferences(creator),{email:"owner@example.com",paidPeriodEnded:false,paymentFailed:true});
  assert.equal(CRITICAL_EVENTS.has("organization_deleted"),true);
  assert.match(creatorNotificationMessage("organization_deleted","Альфа").html,/Альфа/);
  assert.match(creatorNotificationMessage("organization_deleted",'<script>').html,/&lt;script&gt;/);

  const pool=createPool(),sent=[],events=[];
  const service=createCreatorNotificationService({
    pool,
    read:()=>({users:{creator}}),
    resetMailTransport:()=>({sendMail:async message=>{sent.push(message)}}),
    recordSystemEvent:async (...args)=>events.push(args),
    logger:{error(){}}
  });
  const skipped=await service.enqueue("paid_period_ended",{organizationId:"org1",organizationName:"Альфа",eventKey:"expiry-1"});
  assert.equal(skipped,false);
  assert.equal(pool.rows.size,0);

  const critical=await service.enqueue("organization_deleted",{organizationId:"org1",organizationName:"Альфа",eventKey:"delete-1"});
  assert.equal(critical,true);
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,"owner@example.com");
  assert.match(sent[0].subject,/Удаление организации/);
  assert.equal([...pool.rows.values()][0].status,"sent");
  assert.equal(events.length,1);

  creator.settings.creatorNotifications.paidPeriodEnded=true;
  await service.enqueue("paid_period_ended",{organizationId:"org1",organizationName:"Альфа",eventKey:"expiry-2"});
  assert.equal(sent.length,2);
  assert.equal([...pool.rows.values()].filter(row=>row.status==="sent").length,2);

  console.log("Creator notification tests passed");
}

main().catch(error=>{console.error(error);process.exitCode=1});
