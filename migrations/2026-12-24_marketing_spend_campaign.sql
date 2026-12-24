-- 24 Dec 2026 — cost per lead on the Community vs Local view.
--
-- One row per campaign per week; the dashboard sums a campaign's rows. `campaign`
-- matches leads.utm_campaign. `as_of` is when the spend was read from Ads
-- Manager: only leads created up to then are counted, so spend and leads always
-- cover the same period. To refresh, update the current week's row and as_of.
ALTER TABLE public.marketing_spend
  ADD COLUMN IF NOT EXISTS campaign TEXT,
  ADD COLUMN IF NOT EXISTS as_of TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS marketing_spend_campaign_week_idx
  ON public.marketing_spend (campaign, week_starting);
INSERT INTO public.marketing_spend (week_starting, channel, track, campaign, spend, impressions, as_of, notes) VALUES
  ('2026-12-21', 'meta_paid', 'local',     'local_vip_dec26', 118.39, 7506, '2026-12-24T04:07:00Z', 'Read from Ads Manager'),
  ('2026-12-21', 'meta_paid', 'community', 'community_dec26',  28.72,  619, '2026-12-24T04:07:00Z', 'Read from Ads Manager')
ON CONFLICT (campaign, week_starting) DO UPDATE
  SET spend = EXCLUDED.spend, impressions = EXCLUDED.impressions, as_of = EXCLUDED.as_of;
