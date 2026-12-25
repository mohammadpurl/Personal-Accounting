-- Run as a trusted operator in the SQL editor. No prompts or document contents.
-- Times are grouped by Tehran calendar month. NULL cost means missing usage or unpriced model.
select date_trunc('month',created_at at time zone 'Asia/Tehran')::date as month,
  ledger_id,actor_id,operation,model,count(*) as calls,
  count(*) filter(where not succeeded) as failures,
  count(*) filter(where attempt>1) as calls_on_retried_jobs,
  sum(images) as images,sum(documents) as documents,sum(audio_seconds) as audio_seconds,
  sum(input_tokens) as input_tokens,sum(cached_tokens) as cached_tokens,sum(output_tokens) as output_tokens,
  round(avg(elapsed_ms)) as mean_ms,percentile_disc(0.95) within group(order by elapsed_ms) as p95_ms,
  count(*) filter(where estimated_usd is null) as unpriced_calls,
  sum(estimated_usd) as known_usd,
  sum(estimated_usd) filter(where operation='extract' and images=1 and documents=0) /
    nullif(count(estimated_usd) filter(where operation='extract' and images=1 and documents=0),0) as mean_single_image_usd,
  avg(estimated_usd) filter(where operation in ('transcribe','report')) as mean_audio_or_report_call_usd
from public.ai_attempts
group by 1,2,3,4,5 order by 1 desc,2,3,4,5;

-- The cohort is based on receipt time. A revised value is a proxy for correction, not an accuracy score.
select date_trunc('month',i.received_at at time zone 'Asia/Tehran')::date as month,
  i.ledger_id,i.sender_user_id,i.channel,coalesce(d.model,case when d.id is null then 'no draft' else 'manual' end) as source,
  count(distinct i.id) as messages,count(d.id) as drafts,
  count(*) filter(where d.status='accepted') as accepted,
  count(*) filter(where d.status='dropped') as dropped,
  sum(d.review_saves) as changed_saves,count(*) filter(where d.revised_value) as drafts_with_replaced_values,
  round(avg(extract(epoch from d.resolved_at-d.created_at))) as mean_seconds_to_resolution
from public.inbox_items i left join public.drafts d on d.inbox_item_id=i.id
group by 1,2,3,4,5 order by 1 desc,2,3,4,5;
