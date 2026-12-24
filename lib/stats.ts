// Pure stats computation — shared by the server data fetch.
// Same shape the dashboard has always consumed, plus sold-by-dimension
// breakdowns (soldBy*) that previously lived as ad-hoc MOCK_LEADS.filter()
// calls inside the components.

// The subset of `leads` columns the dashboard aggregates over.
export type LeadRow = {
  stage: string | null
  track: string | null
  generation: string | null
  year_of_birth?: number | null
  tribe: string | null
  membership_interest: string | null
  lead_source: string | null
  utm_source: string | null
  utm_campaign: string | null
  heard_about: string | null
  membership_sold: boolean | null
  monthly_rate: number | string | null
  created_at: string
}

const DEFAULT_OPENING_DATE = '2027-05-03'
const DEFAULT_TARGETS = { total: 1200, community: 600, local: 600 }

export type StatsOptions = {
  targets?: { total: number; community: number; local: number }
  openingDate?: string
  spend?: SpendRow[]
}

// GHL leads at 9:00am Sydney on 23 Dec 2026, when the Meta campaigns started.
// Fixed on purpose: later deletions must not move the baseline.
export const PRE_LAUNCH_BASELINE = 133

export const ADS_LAUNCH = '2026-12-22T22:00:00Z'

// Campaigns whose audience tells us the track: Community ads went only to the
// community list, Local ads excluded it. Add new track-targeted campaigns here.
const TRACK_CAMPAIGNS: Record<string, 'community' | 'local'> = {
  community_dec26: 'community',
  local_vip_dec26: 'local',
}

// The homepage form tags everyone track::local without asking, so leads.track
// alone can't separate community from local. Only leads that arrived through a
// track-targeted campaign, after launch, count as confirmed.
function confirmedTrack(l: LeadRow): 'community' | 'local' | null {
  if (Date.parse(l.created_at) < Date.parse(ADS_LAUNCH)) return null
  return TRACK_CAMPAIGNS[l.utm_campaign ?? ''] ?? null
}

export type SpendRow = {
  campaign: string | null
  track: string | null
  spend: number | string | null
  unique_clicks?: number | null
  as_of: string | null
}

/** Ad spend against the NEW leads those campaigns brought in. Leads are counted
 *  only up to the moment spend was read, so both cover the same period. */
export type AdCost = { spend: number; leads: number; perLead: number | null; visitors: number | null; asOf: string | null }

function adCost(leads: LeadRow[], spend: SpendRow[], track: string): AdCost {
  const rows = spend.filter(r => r.track === track && r.campaign && r.as_of)
  const asOf = rows.map(r => r.as_of as string).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null
  if (!asOf) return { spend: 0, leads: 0, perLead: null, visitors: null, asOf: null }
  const campaigns = new Set(rows.map(r => r.campaign))
  const total = rows.reduce((s, r) => s + (Number(r.spend) || 0), 0)
  const n = leads.filter(l => {
    const at = Date.parse(l.created_at)
    return campaigns.has(l.utm_campaign) && at >= Date.parse(ADS_LAUNCH) && at <= Date.parse(asOf)
  }).length
  // Unique people are campaign-to-date, so take each campaign's newest row.
  const newest = [...campaigns].map(c => rows.filter(r => r.campaign === c)
    .sort((a, b) => Date.parse(b.as_of as string) - Date.parse(a.as_of as string))[0])
  const visitors = newest.every(r => r.unique_clicks != null)
    ? newest.reduce((s, r) => s + (r.unique_clicks as number), 0) : null
  return { visitors, spend: total, leads: n, perLead: n > 0 ? total / n : null, asOf }
}

// Midpoint hour of each time slot on the sign-up form (5–8am → 6:30am).
// Weekends has no time of day, so it can't be averaged.
const SLOT_MIDPOINT: Record<string, number> = {
  early_bird: 6.5, am_achiever: 9.5, lunch_legends: 12.5, afternoon: 15.5, pm_warrior: 18.5,
}

export type Top = { key: string; count: number; known: number } | null
export type TrackSummary = { avgAge: number | null; ageKnown: number; avgHour: number | null; hourKnown: number; topTribe: Top; topMembership: Top }

function summarise(own: LeadRow[]): TrackSummary {
  const mean = (xs: number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null)
  const top = (values: (string | null)[]): Top => {
    const known = values.filter((v): v is string => v != null)
    const counts: Record<string, number> = {}
    for (const v of known) counts[v] = (counts[v] ?? 0) + 1
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
    return best ? { key: best[0], count: best[1], known: known.length } : null
  }
  // Only the year is collected, so an age can be up to one year high.
  const year = new Date().getFullYear()
  const ages = own.flatMap(l => (l.year_of_birth ? [year - l.year_of_birth] : []))
  const hours = own.flatMap(l => (l.tribe && SLOT_MIDPOINT[l.tribe] != null ? [SLOT_MIDPOINT[l.tribe]] : []))
  return {
    avgAge: mean(ages), ageKnown: ages.length, avgHour: mean(hours), hourKnown: hours.length,
    topTribe: top(own.map(l => l.tribe)), topMembership: top(own.map(l => l.membership_interest)),
  }
}

/** Both tracks together: total ÷ total, so the bigger track carries its real
 *  weight. Averaging the two rates would overstate the smaller one. Null unless
 *  both tracks have the figure, so a partial total never looks complete. */
export function blendCosts(a: AdCost, b: AdCost): AdCost {
  const leads = a.leads + b.leads
  const spend = a.spend + b.spend
  return {
    leads, spend,
    perLead: a.asOf && b.asOf && leads > 0 ? spend / leads : null,
    visitors: a.visitors != null && b.visitors != null ? a.visitors + b.visitors : null,
    asOf: a.asOf && b.asOf ? (Date.parse(a.asOf) < Date.parse(b.asOf) ? a.asOf : b.asOf) : null,
  }
}

/** How many leads have a value for a field, and how many don't. Breakdown
 *  percentages divide by `known`, never by total leads. */
export type Coverage = { known: number; unknown: number }

// The webhook files a lead with no UTM and no "how did you hear" answer under
// website_direct. That is an absence of data, not an observed channel.
function knownSource(l: LeadRow): string | null {
  if (l.lead_source === 'website_direct' && !l.utm_source && !l.heard_about) return null
  return l.lead_source
}

export function computeStats(leads: LeadRow[], opts: StatsOptions = {}) {
  const targets = opts.targets ?? DEFAULT_TARGETS
  const openingDate = opts.openingDate ?? DEFAULT_OPENING_DATE
  const total = leads.length
  const soldLeads = leads.filter(l => l.membership_sold)
  const sold = soldLeads.length
  const mrr = soldLeads.reduce((s, l) => s + (Number(l.monthly_rate) || 0), 0)
  const community = leads.filter(l => confirmedTrack(l) === 'community').length
  const local     = leads.filter(l => confirmedTrack(l) === 'local').length

  const byStage: Record<string, number> = {}
  const byGen:   Record<string, number> = {}
  const byTribe: Record<string, number> = {}
  const byMem:   Record<string, number> = {}
  const bySrc:   Record<string, number> = {}
  const byTrackStage: Record<string, Record<string, number>> = { community: {}, local: {} }

  // Sold-by-dimension — counts only converted leads, keyed the same way.
  const soldByTrack: Record<string, number> = { community: 0, local: 0 }
  const soldByGen:   Record<string, number> = {}
  const soldByTribe: Record<string, number> = {}
  const soldByMem:   Record<string, number> = {}
  const soldBySrc:   Record<string, number> = {}

  const bump = (map: Record<string, number>, key: string | null | undefined) => {
    if (key == null) return
    map[key] = (map[key] ?? 0) + 1
  }

  for (const l of leads) {
    bump(byStage, l.stage)
    bump(byGen, l.generation)
    bump(byTribe, l.tribe)
    bump(byMem, l.membership_interest)
    bump(bySrc, knownSource(l))
    if (l.track && byTrackStage[l.track] && l.stage) {
      byTrackStage[l.track][l.stage] = (byTrackStage[l.track][l.stage] ?? 0) + 1
    }
    if (l.membership_sold) {
      if (l.track && soldByTrack[l.track] !== undefined) soldByTrack[l.track]++
      bump(soldByGen, l.generation)
      bump(soldByTribe, l.tribe)
      bump(soldByMem, l.membership_interest)
      bump(soldBySrc, knownSource(l))
    }
  }

  const coverageOf = (map: Record<string, number>): Coverage => {
    const known = Object.values(map).reduce((s, v) => s + v, 0)
    return { known, unknown: total - known }
  }
  const coverage = {
    track:      { known: community + local, unknown: total - community - local },
    generation: coverageOf(byGen),
    tribe:      coverageOf(byTribe),
    membership: coverageOf(byMem),
    source:     coverageOf(bySrc),
  }

  // Community vs Local: the same three lenses, counted within each track.
  const trackMix = (track: string) => {
    const own = leads.filter(l => confirmedTrack(l) === track)
    const lens = (key: 'generation' | 'tribe' | 'membership_interest') => {
      const counts: Record<string, number> = {}
      for (const l of own) bump(counts, l[key])
      const known = Object.values(counts).reduce((s, v) => s + v, 0)
      return { counts, known, unknown: own.length - known }
    }
    return { total: own.length, generation: lens('generation'), tribe: lens('tribe'), membership: lens('membership_interest') }
  }
  const byTrack = { community: trackMix('community'), local: trackMix('local') }

  const spendRows = opts.spend ?? []
  const adCosts = { community: adCost(leads, spendRows, 'community'), local: adCost(leads, spendRows, 'local') }

  const summaries = {
    community: summarise(leads.filter(l => confirmedTrack(l) === 'community')),
    local: summarise(leads.filter(l => confirmedTrack(l) === 'local')),
    blended: summarise(leads.filter(l => confirmedTrack(l) !== null)),
  }

  // Cross analysis: gen × mem
  const crossGenMem: Record<string, Record<string, number>> = {}
  for (const l of leads) {
    if (l.generation == null || l.membership_interest == null) continue
    if (!crossGenMem[l.generation]) crossGenMem[l.generation] = {}
    crossGenMem[l.generation][l.membership_interest] = (crossGenMem[l.generation][l.membership_interest] ?? 0) + 1
  }

  // Cross: tribe × mem
  const crossTribeMem: Record<string, Record<string, number>> = {}
  for (const l of leads) {
    if (l.tribe == null || l.membership_interest == null) continue
    if (!crossTribeMem[l.tribe]) crossTribeMem[l.tribe] = {}
    crossTribeMem[l.tribe][l.membership_interest] = (crossTribeMem[l.tribe][l.membership_interest] ?? 0) + 1
  }

  // Weekly trend (last 12 weeks present in the data)
  const weeklyMap: Record<string, { leads: number; sold: number }> = {}
  for (const l of leads) {
    const d = new Date(l.created_at)
    if (isNaN(d.getTime())) continue
    const week = `${d.getFullYear()}-W${String(Math.ceil((d.getDate()) / 7)).padStart(2,'0')}-${String(d.getMonth()+1).padStart(2,'0')}`
    if (!weeklyMap[week]) weeklyMap[week] = { leads: 0, sold: 0 }
    weeklyMap[week].leads++
    if (l.membership_sold) weeklyMap[week].sold++
  }
  const weekly = Object.entries(weeklyMap)
    .sort(([a],[b]) => a.localeCompare(b))
    .slice(-12)
    .map(([week, v]) => ({ week: week.split('-W')[1] ?? week, ...v }))

  return {
    total, sold, mrr, community, local,
    convRate: total > 0 ? (sold / total) * 100 : 0,
    byStage, byGen, byTribe, byMem, bySrc, byTrackStage,
    soldByTrack, soldByGen, soldByTribe, soldByMem, soldBySrc,
    crossGenMem, crossTribeMem, weekly, coverage, byTrack, adCosts, summaries,
    // Month precision only: the exact opening day is not yet fixed.
    openingLabel: new Date(openingDate).toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'Australia/Sydney' }),
    daysToOpen: Math.ceil((new Date(openingDate).getTime() - Date.now()) / 86400000),
    targetTotal: targets.total,
    targetCommunity: targets.community,
    targetLocal: targets.local,
  }
}

export type Stats = ReturnType<typeof computeStats>
