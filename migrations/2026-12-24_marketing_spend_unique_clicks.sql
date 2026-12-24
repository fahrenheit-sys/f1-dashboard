-- 24 Dec 2026 — form conversion rate on the Community vs Local view.
--
-- Unique people who clicked each campaign's ad (Ads Manager, "Unique link
-- clicks"). NULL means not recorded. Unique counts can't be added across weeks,
-- so hold the campaign-to-date figure on every refresh; the dashboard reads the
-- newest row per campaign and never sums this column.
ALTER TABLE public.marketing_spend ADD COLUMN IF NOT EXISTS unique_clicks INTEGER;
UPDATE public.marketing_spend SET unique_clicks = 214 WHERE campaign = 'local_vip_dec26' AND week_starting = '2026-12-21';
UPDATE public.marketing_spend SET unique_clicks = 41  WHERE campaign = 'community_dec26' AND week_starting = '2026-12-21';
