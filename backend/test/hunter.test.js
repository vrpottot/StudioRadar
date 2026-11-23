import test from 'node:test';
import assert from 'node:assert/strict';
import { executeAiHunt } from '../src/services/hunterService.js';

function fixture(hunt) {
  const writes=[],runs=[],events=[];
  return {writes,runs,events,dependencies:{hunt,check:async()=>({ok:true}),notify:event=>events.push(event),schedule:()=>{},database:{
    startSearchRun:async()=> 'fixture-run',getSettings:async()=>({}),getStoredLeads:async()=>[],
    saveCandidate:async()=>{},addLead:async lead=>{writes.push(lead);return lead;},
    finishSearchRun:async(id,result)=>{runs.push({id,...result});}
  }}};
}

test('confirmed orders persist when a later qualification fails',async()=>{
  const lead={id:'one',company:'Fixture',url:'https://hh.ru/vacancy/123'};
  const f=fixture(async({onLead,onDiagnostics})=>{
    onDiagnostics({checked:2,accepted:1});
    await onLead(lead);
    const error=new Error('Gemini HTTP 503: overloaded');error.code='AI_PROVIDER_ERROR';throw error;
  });
  await assert.rejects(executeAiHunt({},f.dependencies),error=>{
    assert.equal(error.partial_result.new_leads_found,1);assert.equal(error.partial_result.found_count,1);return true;
  });
  assert.deepEqual(f.writes,[lead]);assert.equal(f.runs[0].status,'failed');assert.equal(f.runs[0].added,1);
  assert.equal(f.events.filter(event=>event.type==='new_lead_detected').length,1);
});

test('streamed orders are not inserted a second time after successful completion',async()=>{
  const lead={id:'one',company:'Fixture',url:'https://hh.ru/vacancy/123'};
  const f=fixture(async({onLead,onDiagnostics})=>{
    onDiagnostics({retrieved:1,candidates:1,checked:1,accepted:1,rejected:{},search_errors:[]});
    await onLead(lead);return [lead];
  });
  const result=await executeAiHunt({},f.dependencies);
  assert.equal(f.writes.length,1);assert.equal(result.new_leads_found,1);assert.equal(f.runs[0].status,'completed');
});

test('a failed database write is never reported as a saved order',async()=>{
  const f=fixture(async({onLead})=>{await onLead({id:'one'});return [];});
  f.dependencies.database.addLead=async()=>{throw new Error('database unavailable');};
  await assert.rejects(executeAiHunt({},f.dependencies),error=>error.partial_result.new_leads_found===0);
  assert.equal(f.runs[0].added,0);assert.equal(f.runs[0].status,'failed');
  assert.equal(f.events.filter(event=>event.type==='new_lead_detected').length,0);
});

test('the normal hunt continues with a changed query round and stops at the company target',async()=>{
  const calls=[];
  const f=fixture(async options=>{
    calls.push(options);
    const index=calls.length;
    const lead={id:`lead-${index}`,company:`Customer ${index}`,url:`https://hh.ru/vacancy/${index}`};
    options.onDiagnostics({checked:1,candidates:1,retrieved:1,rejected:{},search_errors:[]});
    await options.onCandidate({url:lead.url,evaluation:{isOrder:true}});
    await options.onLead(lead);
    return [lead];
  });
  f.dependencies.database.getLatestSearchFeedback=async()=>({checked:8,rejected:{staff:8}});
  const result=await executeAiHunt({limit:2,searchRound:0},f.dependencies);
  assert.equal(calls.length,2);assert.deepEqual(calls.map(x=>x.searchRound),[0,1]);
  assert.deepEqual(calls.map(x=>x.limit),[2,1]);
  assert.ok(calls[1].excludeUrls.includes('https://hh.ru/vacancy/1'));
  assert.ok(calls[1].excludeCompanies.includes('customer 1'));
  assert.equal(calls[1].feedback.checked,1);
  assert.equal(calls[0].feedback.checked,8);
  assert.equal(result.target_reached,true);assert.equal(result.new_leads_found,2);
});

test('pending evidence is saved before qualification, carried forward and never reported as ten leads',async()=>{
  const pending={url:'https://hh.ru/vacancy/99',snippet:'pending request'};
  const batches=[],calls=[];
  const f=fixture(async options=>{
    calls.push(options);
    options.onDiagnostics({checked:0,candidates:1,retrieved:1,rejected:{},search_errors:[]});
    await options.onDiscovered([pending]);
    options.onDeferred([pending]);
    return [];
  });
  f.dependencies.database.getPendingCandidates=async()=>[pending];
  f.dependencies.database.saveDiscoveredCandidates=async(run,items)=>batches.push(items);
  const result=await executeAiHunt({limit:10},f.dependencies);
  assert.equal(calls.length,3);assert.equal(batches.length,3);
  assert.ok(calls.every(x=>x.seedCandidates[0]===pending));
  assert.deepEqual(calls.map(call=>call.queueOnly),[true,true,false]);
  assert.ok(calls.every(call=>call.maxSearchJobs===12));
  assert.equal(result.target_reached,false);assert.equal(result.new_leads_found,0);
  assert.equal(result.diagnostics.candidates,1);assert.match(result.message,/Цель пока не достигнута/);
});

test('unpriced candidates are saved separately and never count toward the ten-lead target', async () => {
  const f = fixture(async options => {
    options.onDiagnostics({ checked: 2, candidates: 2, llm_checks: 2 });
    await options.onLead({ id: 'review', company: 'Review Buyer', url: 'https://t.me/orders/1', budget_status: 'confirmed', review_required:true, qualification_status:'needs_review' });
    await options.onLead({ id: 'confirmed', company: 'Confirmed Buyer', url: 'https://t.me/orders/2' });
  });
  const result = await executeAiHunt({ limit: 2, maxRounds: 1, allowUnpriced: true }, f.dependencies);
  assert.equal(result.new_leads_found, 1); assert.equal(result.budget_review_found, 1); assert.equal(result.target_reached, false);
  assert.equal(result.leads[0].company, 'Confirmed Buyer'); assert.equal(result.budget_review_leads[0].company, 'Review Buyer');
  assert.equal(f.runs[0].added, 2);
});

test('Telegram rotation resumes from stored progress and advances between discovery passes', async () => {
  const offsets=[];
  const f=fixture(async options=>{
    offsets.push(options.telegramOffset);
    const next=(options.telegramOffset+8)%20;
    options.onDiagnostics({checked:0,telegram_catalog_size:20,telegram_rotation_next:next,telegram_feeds_checked:8,
      telegram_sources:Array.from({length:8},(_,index)=>({url:`https://t.me/s/source${(options.telegramOffset+index)%20}`,status:'ok',posts:1}))});
  });
  f.dependencies.database.getTelegramRotationOffset=async()=>8;
  const result=await executeAiHunt({maxRounds:2},f.dependencies);
  assert.deepEqual(offsets,[8,16]);
  assert.equal(result.diagnostics.telegram_rotation_next,4);
  assert.equal(f.runs[0].diagnostics.job.telegram_rotation_next,4);
  assert.equal(result.diagnostics.telegram_feeds_checked,16);
});

test('a qualification failure preserves the cursor of already-read Telegram sources', async () => {
  const f=fixture(async options=>{
    options.onDiagnostics({telegram_rotation_next:16,telegram_catalog_size:20,telegram_feeds_checked:8});
    options.onProgress('Telegram sources read');
    throw Object.assign(new Error('AI provider temporarily unavailable'),{code:'AI_PROVIDER_ERROR'});
  });
  await assert.rejects(executeAiHunt({maxRounds:1},f.dependencies),{code:'AI_PROVIDER_ERROR'});
  assert.equal(f.runs[0].status,'failed');assert.equal(f.runs[0].diagnostics.telegram_rotation_next,16);
});
