-- Sensitive live pricing and legacy booking paths must not be callable from the client.
revoke update (live_price_sar, live_duration_minutes, live_pricing_status, live_pricing_reviewed_by, live_pricing_reviewed_at, live_pricing_rejection_reason) on public.qamar_teacher_profiles from authenticated;
revoke execute on function public.request_qamar_live_session(uuid, uuid, text, text) from authenticated;
