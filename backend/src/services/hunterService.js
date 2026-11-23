import { applyAiSettings, checkLlm, safeErrorMessage } from '../../../ai/llm.js';
import { huntOrders } from '../../../ai/index.js';
import { publicationKey } from '../../../ai/candidates.js';
import { isBannedLead, isReviewLead } from '../../../ai/policy.js';
import { SEARCH_MAX_AGE_DAYS } from '../../../ai/sources.js';
import { db } from '../db/index.js';
import { broadcast } from '../ws/index.js';
import { throwIfAborted } from '../../../ai/abort.js';

let huntRunning = false;
const companyKey = value => String(value || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');

/** UI, scheduler and CLI use the same bounded, resumable search. */
export async function executeAiHunt({ query = null, limit = 10, searchRound, maxRounds = 3, signal, onRunStarted, allowUnpriced = process.env.INCLUDE_UNPRICED_PROJECTS === 'true', allowIncomplete = process.env.INCLUDE_INCOMPLETE_PROJECTS === 'true' } = {}, {
  database = db, hunt = huntOrders, check = checkLlm, notify = broadcast
} = {}) {
  if (huntRunning) {
    const error = new Error('Поиск уже выполняется. Дождитесь завершения текущего запуска.');
    error.code = 'HUNT_RUNNING';
    throw error;
  }
  huntRunning = true;
  const controller = new AbortController();
  let lock, cancelPoll, cancelRequested = false, progressTimer, latestProgress;
  let progressWrite = Promise.resolve();
  const flushProgress = () => {
    if (!runId || !latestProgress || !database.updateSearchProgress) return progressWrite;
    const progress = latestProgress; latestProgress = null;
    progressWrite = progressWrite.then(() => database.updateSearchProgress(runId, progress)).catch(() => {});
    return progressWrite;
  };
  const onProgress = message => {
    notify({type:'ai_progress',message,run_id:runId});
    latestProgress={message,updated_at:new Date().toISOString(),added:addedLeads.length+reviewLeads.length,confirmed_added:addedLeads.length,review_added:reviewLeads.length,
      telegram_rotation_next:diagnostics?.telegram_rotation_next};
    if (!progressTimer) { progressTimer=setTimeout(()=>{progressTimer=null;flushProgress();},400);progressTimer.unref?.(); }
  };
  let runId, diagnostics;
  let foundCount = 0;
  const addedLeads = [], reviewLeads = [], passes = [];
  const checkedUrls = new Set(), discoveredUrls = new Set(), savedUrls = new Set(), companies = new Set();
  let deferred = [];
  const reviewCompanies = new Set();
  const refreshDiagnostics = () => {
    const totals = {target:limit,rounds:passes,completed_rounds:passes.length,rejected:{},platforms:{},search_errors:[],qualification_errors:[]};
    const telegramSources=new Map();
    for (const pass of passes) {
      for (const field of ['searches','successful_searches','retrieved','candidates','checked','llm_checks','accepted','author_checks','telegram_feeds_checked','telegram_feed_pages','telegram_posts_stale','telegram_posts_discovered']) {
        totals[field] = (totals[field] || 0) + (pass[field] || 0);
      }
      for (const field of ['rejected','platforms']) for (const [key,count] of Object.entries(pass[field] || {})) totals[field][key] = (totals[field][key] || 0) + count;
      totals.search_errors.push(...(pass.search_errors || []));
      totals.qualification_errors.push(...(pass.qualification_errors || []));
      for (const source of pass.telegram_sources || []) telegramSources.set(source.url,source);
      if (Number.isSafeInteger(pass.telegram_rotation_next)) totals.telegram_rotation_next=pass.telegram_rotation_next;
      if (Number.isSafeInteger(pass.telegram_catalog_size)) totals.telegram_catalog_size=pass.telegram_catalog_size;
    }
    totals.telegram_source_attempts=totals.telegram_feeds_checked || 0;
    if (telegramSources.size) {
      totals.telegram_sources=[...telegramSources.values()];
      totals.telegram_feeds_checked=telegramSources.size;
      totals.telegram_feeds_unavailable=totals.telegram_sources.filter(source=>['unavailable','error'].includes(source.status)).length;
    }
    if (discoveredUrls.size) totals.candidates=discoveredUrls.size;
    totals.unchecked=Math.max(0,(totals.candidates || 0)-(totals.checked || 0));
    totals.target_reached=addedLeads.length>=limit;
    totals.budget_review_added=reviewLeads.length;
    totals.geography='cis';
    totals.max_age_days=SEARCH_MAX_AGE_DAYS;
    totals.job={message:latestProgress?.message || '',updated_at:new Date().toISOString(),added:addedLeads.length};
    diagnostics=totals;
  };
  const saveLead = async lead => {
    throwIfAborted(signal);
    const url=publicationKey(lead.url),company=companyKey(lead.company);
    const isReview=isReviewLead(lead), companySet=isReview?reviewCompanies:companies;
    if (savedUrls.has(url) || companySet.has(company)) return false;
    foundCount++;
    const added=await database.addLead(lead);
    if (!added) return false;
    savedUrls.add(url);companySet.add(company);(isReview?reviewLeads:addedLeads).push(added);
    notify({type:'new_lead_detected',lead:{id:added.id,company:added.company,industry:added.industry,phone:added.phone,service:added.service,source:added.source}});
    return true;
  };
  try {
    if (!Number.isInteger(limit) || limit<1 || limit>20) throw new Error('limit: целое число от 1 до 20');
    if (!Number.isInteger(maxRounds) || maxRounds<1 || maxRounds>3) throw new Error('maxRounds: целое число от 1 до 3');
    if (searchRound!==undefined && (!Number.isInteger(searchRound) || searchRound<0 || searchRound>97)) throw new Error('searchRound: целое число от 0 до 97');
    if (query!==null && (typeof query!=='string' || query.length>500)) throw new Error('query: строка до 500 символов');
    lock = await database.tryAcquireHuntLock?.();
    if (database.tryAcquireHuntLock && !lock) throw Object.assign(new Error('Поиск уже выполняется в другом процессе.'),{code:'HUNT_RUNNING'});
    signal = AbortSignal.any([signal,controller.signal,lock?.signal].filter(Boolean));
    throwIfAborted(signal);
    await database.interruptSearchRuns?.();
    runId=await database.startSearchRun({query,limit});
    await onRunStarted?.(runId);
    if (database.getSearchRun) {
      let polling=false;
      cancelPoll=setInterval(async()=>{
        if(polling)return;polling=true;
        try { const run=await database.getSearchRun(runId); if(run?.diagnostics?.cancel_requested){cancelRequested=true;controller.abort();} }
        catch(error){controller.abort(error);} finally{polling=false;}
      },1000);cancelPoll.unref?.();
    }
    const firstRound=searchRound ?? ((Number.parseInt(runId,16) || 0)%20);
    applyAiSettings(await database.getSettings());
    onProgress('Проверка подключения к AI-квалификатору…');
    await check({onRetry:onProgress,signal});
    const stored=await database.getStoredLeads();
    stored.forEach(lead=>{savedUrls.add(publicationKey(lead.url));if (!isBannedLead(lead)) (isReviewLead(lead)?reviewCompanies:companies).add(companyKey(lead.company));});
    deferred=await database.getPendingCandidates?.(300,{includeUnpriced:allowUnpriced,includeIncomplete:allowIncomplete}) || [];
    const previousRun=await database.getLatestSearchFeedback?.() || {};
    let telegramOffset=await database.getTelegramRotationOffset?.() || 0;
    for (let pass=0;pass<maxRounds && addedLeads.length<limit;pass++) {
      throwIfAborted(signal);
      onProgress(`Поиск заказчиков: ${addedLeads.length}/${limit}. Проход ${pass+1}/${maxRounds}.`);
      const previous=diagnostics || previousRun,seeds=deferred;
      deferred=[];
      // Reserve the final pass for fresh discovery even when the backlog is large.
      await hunt({query,signal,allowUnpriced,allowIncomplete,telegramOffset,queueOnly:seeds.length>0 && pass<maxRounds-1,maxSearchJobs:Number(process.env.SEARCH_REQUESTS_PER_ROUND || 12),limit:limit-addedLeads.length,searchRound:firstRound+pass,feedback:previous,
        onProgress,excludeUrls:[...stored.map(lead=>lead.url),...checkedUrls],excludeCompanies:[...companies],seedCandidates:seeds,
        onDiagnostics:value=>{passes[pass]=value;if(Number.isSafeInteger(value.telegram_rotation_next))telegramOffset=value.telegram_rotation_next;refreshDiagnostics();},
        onDiscovered:async candidates=>{
          candidates.forEach(item=>discoveredUrls.add(publicationKey(item.url)));
          await database.saveDiscoveredCandidates?.(runId,candidates);
        },
        onDeferred:items=>{deferred=items;},
        onCandidate:async candidate=>{
          await database.saveCandidate(runId,candidate);
          if (typeof candidate.evaluation?.isOrder==='boolean') checkedUrls.add(candidate.url);
        },onLead:saveLead
      });
      refreshDiagnostics();
    }
    throwIfAborted(signal);
    const targetReached=addedLeads.length>=limit;
    const finalMessage=`Добавлено ${addedLeads.length} новых прямых заказчиков из цели ${limit}. Проверено публикаций: ${diagnostics?.checked || 0}, из них ИИ: ${diagnostics?.llm_checks || 0}.`
      +` Кандидатов для ручной проверки: ${reviewLeads.length}.`
      +` Новых поисковых запросов: ${diagnostics?.successful_searches || 0}/${diagnostics?.searches || 0}. Проверено Telegram-каналов: ${diagnostics?.telegram_feeds_checked || 0}.`
      +(targetReached?' Цель достигнута.':` Цель пока не достигнута.${deferred.length?` В очереди осталось ${deferred.length} публикаций; они сохранены для следующего запуска.`:''}`)
      +(diagnostics?.search_errors.length?` Не выполнено поисковых запросов: ${diagnostics.search_errors.length}.`:'');
    const message=finalMessage+(diagnostics?.qualification_errors.length?` Нужна повторная ИИ-проверка публикаций: ${diagnostics.qualification_errors.length}.`:'');
    clearTimeout(progressTimer);await flushProgress();
    diagnostics.job={message,updated_at:new Date().toISOString(),added:addedLeads.length+reviewLeads.length,confirmed_added:addedLeads.length,review_added:reviewLeads.length,
      telegram_rotation_next:diagnostics.telegram_rotation_next};
    await database.finishSearchRun(runId,{status:'completed',diagnostics,found:foundCount,added:addedLeads.length+reviewLeads.length});
    onProgress(message);
    return {success:true,target:limit,target_reached:targetReached,found_count:foundCount,new_leads_found:addedLeads.length,budget_review_found:reviewLeads.length,leads:addedLeads,budget_review_leads:reviewLeads,diagnostics,run_id:runId,message};
  } catch (error) {
    if (signal?.aborted) {
      const interrupted = lock?.signal?.aborted || (controller.signal.aborted && !cancelRequested && controller.signal.reason?.name !== 'AbortError');
      error.code = interrupted ? 'HUNT_INTERRUPTED' : 'HUNT_CANCELLED';
      error.message = interrupted ? 'Поиск прерван из-за потери подключения. Очередь сохранена.' : 'Поиск остановлен. Очередь сохранена.';
    }
    clearTimeout(progressTimer);await flushProgress();
    refreshDiagnostics();
    diagnostics.job_state = error.code === 'HUNT_CANCELLED' ? 'cancelled' : 'failed';
    diagnostics.job.message = safeErrorMessage(error.message);
    if (addedLeads.length) error.message=`${safeErrorMessage(error.message)} Уже сохранено новых заказов: ${addedLeads.length}.`;
    error.partial_result={run_id:runId,found_count:foundCount,new_leads_found:addedLeads.length,budget_review_found:reviewLeads.length};
    if (runId) {
      try {await database.finishSearchRun(runId,{status:'failed',diagnostics,found:foundCount,added:addedLeads.length+reviewLeads.length,error:safeErrorMessage(error.message)});}
      catch (saveError) {console.error('[SearchRun]',safeErrorMessage(saveError.message));}
    }
    console.error('[HunterService Error]',error);
    onProgress(`Ошибка ИИ-поиска: ${safeErrorMessage(error.message)}`);
    throw error;
  } finally {
    clearInterval(cancelPoll);clearTimeout(progressTimer);
    try { await progressWrite; await lock?.release(); } finally { huntRunning=false; }
  }
}
