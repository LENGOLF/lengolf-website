import { MetadataRoute } from 'next'
import { SITE_URL, CONTENT_LAST_UPDATED } from '@/lib/constants'
import { getAlternates } from '@/lib/translated-routes'
import { getPostSlugsWithDates, getPostLocalesMap } from '@/lib/blog'
import { getAllLocationSlugs } from '@/lib/locations'
import { getAllSeoPageSlugsWithDates } from '@/lib/seo-pages'
import { REGION_META, getAllCourseParams } from '@/lib/golf-courses'
import {
  getComparisonPairs,
  pairSlug,
  getStationSlugs,
  getAirportSlugs,
  getPriceTierSlugs,
} from '@/lib/golf-courses-derived'
import { USE_CASES, USE_CASES_UPDATED_AT } from '@/data/golf-courses-use-cases'
import { PRICE_TIERS_UPDATED_AT } from '@/data/price-tiers'
import { RENTAL_AGREEMENT_VERSION } from '@/data/rental-agreement/types'
import { JUNIOR_ACADEMY_UPDATED_AT } from '@/data/junior-academy'
import { LINE_PAGE_UPDATED_AT } from '@/data/line-page'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Stable "last reviewed" date for content without a real per-item edit date.
  // Using a constant (not `new Date()`) keeps <lastmod> meaningful — it changes only
  // when a human bumps CONTENT_LAST_UPDATED, not on every ISR rebuild. Blog posts
  // have a genuine DB updated_at; the six SEO-page sections have hand-pinned
  // per-entry updated_at literals (their `const now` used to be a build-time
  // `new Date()` — pinned when the sitemap started trusting them). Location,
  // course and the other derived pages have no per-entry date yet, so they stay
  // on the constant; the price-tier and use-case sections take the later of it
  // and a per-section date from their own data files.
  const reviewed = CONTENT_LAST_UPDATED

  // A section WITH a per-entry date emits it verbatim; `reviewed` is only the
  // fallback for entries that have none.
  //
  // This deliberately does NOT take the later of the two. A `<lastmod>` is a
  // last-MODIFIED claim, not a last-reviewed one, and flooring the entry date
  // to the review date broke that in both directions: it told crawlers a FAQ
  // page edited 2026-08-12 had changed on 2026-08-30, and it contradicted the
  // page's own schema.org `dateModified` (which is the raw entry date) on all
  // 78 EN FAQ + guide URLs. It also made the per-entry dates inert — measured,
  // 0 of 114 entries beat the floor — so the feature would have shipped doing
  // nothing while reading as if it worked.
  const entryDate = (date: string | undefined, fallback: string): string =>
    date || fallback

  // The two DERIVED sections that carry a section date are the one place the
  // later-of is right. The argument above is about per-entry dates, which are
  // last-modified claims matched by each page's own dateModified; these pages
  // have no dateModified, and they render course data, so a CONTENT_LAST_UPDATED
  // pass must still re-date them. ISO dates compare correctly as strings.
  const laterOf = (a: string, b: string): string => (a > b ? a : b)

  const [
    blogEntries,
    locationSlugs,
    activityEntries,
    faqEntries,
    hotelEntries,
    costEntries,
    explainerEntries,
    bestOfEntries,
    courseParams,
    comparisonPairs,
    postLocalesMap,
  ] = await Promise.all([
    getPostSlugsWithDates(),
    getAllLocationSlugs(),
    getAllSeoPageSlugsWithDates('activity_occasion'),
    getAllSeoPageSlugsWithDates('faq'),
    getAllSeoPageSlugsWithDates('hotel_concierge'),
    getAllSeoPageSlugsWithDates('price_guide'),
    getAllSeoPageSlugsWithDates('explainer'),
    getAllSeoPageSlugsWithDates('best_of_listicle'),
    getAllCourseParams(),
    getComparisonPairs(),
    getPostLocalesMap(),
  ])

  // Pages with translations — hreflang alternates sourced from translated-routes registry
  const translatedPages: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, lastModified: reviewed, changeFrequency: 'weekly', priority: 1.0, alternates: { languages: getAlternates('/') } },
    { url: `${SITE_URL}/golf/`, lastModified: reviewed, changeFrequency: 'weekly', priority: 0.9, alternates: { languages: getAlternates('/golf/') } },
    { url: `${SITE_URL}/events/`, lastModified: reviewed, changeFrequency: 'weekly', priority: 0.9, alternates: { languages: getAlternates('/events/') } },
    { url: `${SITE_URL}/golf-club-rental/`, lastModified: reviewed, changeFrequency: 'weekly', priority: 0.8, alternates: { languages: getAlternates('/golf-club-rental/') } },
    { url: `${SITE_URL}/golf-course-club-rental/`, lastModified: reviewed, changeFrequency: 'weekly', priority: 0.8, alternates: { languages: getAlternates('/golf-course-club-rental/') } },
    // Reference sheet rather than a landing page — lower priority than the two
    // rental pages it supports, and it only changes when a set changes.
    { url: `${SITE_URL}/golf-club-specs/`, lastModified: reviewed, changeFrequency: 'monthly', priority: 0.6, alternates: { languages: getAlternates('/golf-club-specs/') } },
    { url: `${SITE_URL}/lessons/`, lastModified: reviewed, changeFrequency: 'weekly', priority: 0.9, alternates: { languages: getAlternates('/lessons/') } },
    // EN + TH. Dated by its own data file, since it postdates CONTENT_LAST_UPDATED.
    { url: `${SITE_URL}/junior-golf-academy/`, lastModified: laterOf(JUNIOR_ACADEMY_UPDATED_AT, reviewed), changeFrequency: 'monthly', priority: 0.8, alternates: { languages: getAlternates('/junior-golf-academy/') } },
    // EN + TH. The LINE @lengolf contact page (data/line-page.ts).
    { url: `${SITE_URL}/line/`, lastModified: laterOf(LINE_PAGE_UPDATED_AT, reviewed), changeFrequency: 'monthly', priority: 0.5, alternates: { languages: getAlternates('/line/') } },
    { url: `${SITE_URL}/about-us/`, lastModified: reviewed, changeFrequency: 'monthly', priority: 0.7, alternates: { languages: getAlternates('/about-us/') } },
    { url: `${SITE_URL}/blog/`, lastModified: reviewed, changeFrequency: 'weekly', priority: 0.8, alternates: { languages: getAlternates('/blog/') } },
    { url: `${SITE_URL}/menu/`, lastModified: reviewed, changeFrequency: 'monthly', priority: 0.7, alternates: { languages: getAlternates('/menu/') } },
    { url: `${SITE_URL}/faq/`, lastModified: reviewed, changeFrequency: 'monthly', priority: 0.7, alternates: { languages: getAlternates('/faq/') } },
    { url: `${SITE_URL}/golf-course-club-rental-agreement/`, lastModified: laterOf(RENTAL_AGREEMENT_VERSION, reviewed), changeFrequency: 'yearly', priority: 0.3, alternates: { languages: getAlternates('/golf-course-club-rental-agreement/') } },
  ]

  // Hub / index pages for SEO section groups
  const hubPages: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/activities/`, lastModified: reviewed, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${SITE_URL}/golf-in-thailand-guide/`, lastModified: reviewed, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${SITE_URL}/hotels/`, lastModified: reviewed, changeFrequency: 'weekly', priority: 0.8 },
  ]

  // English-only pages (no Thai content yet)
  const englishOnlyPages: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/corporate-golf-packages/`, lastModified: reviewed, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${SITE_URL}/one-bangkok/`, lastModified: reviewed, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${SITE_URL}/privacy-policy/`, lastModified: reviewed, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/terms-of-service/`, lastModified: reviewed, changeFrequency: 'yearly', priority: 0.3 },
  ]

  // Blog posts — the one source with a genuine DB edit date.
  const blogPages: MetadataRoute.Sitemap = blogEntries.map((p) => {
    const locales = postLocalesMap[p.slug] ?? ['en']
    const languages = Object.fromEntries(
      locales.map((l) => [
        l,
        l === 'en' ? `${SITE_URL}/blog/${p.slug}/` : `${SITE_URL}/${l}/blog/${p.slug}/`,
      ])
    )
    return {
      url: `${SITE_URL}/blog/${p.slug}/`,
      lastModified: p.updated_at || p.published_at || reviewed,
      changeFrequency: 'monthly' as const,
      priority: 0.6,
      alternates: { languages },
    }
  })

  const locationPages: MetadataRoute.Sitemap = locationSlugs.map((slug) => ({
    url: `${SITE_URL}/location/${slug}/`,
    lastModified: reviewed,
    changeFrequency: 'monthly' as const,
    priority: 0.5,
  }))

  const activityPages: MetadataRoute.Sitemap = activityEntries.map(({ slug, updated_at }) => {
    // Emit hreflang alternates only for activities with translations
    // (registered in lib/translated-routes.ts) — EN-only pages stay plain.
    // Replaces a hand-maintained languages map that hardcoded a lone
    // self-referential `en` plus a commented-out `th` TODO: it advertised an
    // alternates cluster of one and could not track the registry.
    const languages = getAlternates(`/activities/${slug}/`)
    return {
      url: `${SITE_URL}/activities/${slug}/`,
      lastModified: entryDate(updated_at, reviewed),
      changeFrequency: 'monthly' as const,
      priority: 0.6,
      ...(Object.keys(languages).length > 1 ? { alternates: { languages } } : {}),
    }
  })

  const faqPageEntries: MetadataRoute.Sitemap = faqEntries.map(({ slug, updated_at }) => {
    // Emit hreflang alternates only for FAQs with translations
    // (registered in lib/translated-routes.ts) — EN-only FAQs stay plain.
    const languages = getAlternates(`/faq/${slug}/`)
    return {
      url: `${SITE_URL}/faq/${slug}/`,
      lastModified: entryDate(updated_at, reviewed),
      changeFrequency: 'monthly' as const,
      priority: 0.6,
      ...(Object.keys(languages).length > 1 ? { alternates: { languages } } : {}),
    }
  })

  const hotelPages: MetadataRoute.Sitemap = hotelEntries.map(({ slug, updated_at }) => {
    const languages = getAlternates(`/hotels/${slug}/`)
    return {
      url: `${SITE_URL}/hotels/${slug}/`,
      lastModified: entryDate(updated_at, reviewed),
      changeFrequency: 'monthly' as const,
      priority: 0.6,
      ...(Object.keys(languages).length > 1 ? { alternates: { languages } } : {}),
    }
  })

  const costPages: MetadataRoute.Sitemap = costEntries.map(({ slug, updated_at }) => {
    const languages = getAlternates(`/cost/${slug}/`)
    return {
      url: `${SITE_URL}/cost/${slug}/`,
      lastModified: entryDate(updated_at, reviewed),
      changeFrequency: 'monthly' as const,
      priority: 0.6,
      ...(Object.keys(languages).length > 1 ? { alternates: { languages } } : {}),
    }
  })

  const explainerPageEntries: MetadataRoute.Sitemap = explainerEntries.map(({ slug, updated_at }) => {
    // Emit hreflang alternates only for guides with translations
    // (registered in lib/translated-routes.ts) — EN-only guides stay plain.
    const languages = getAlternates(`/guide/${slug}/`)
    return {
      url: `${SITE_URL}/guide/${slug}/`,
      lastModified: entryDate(updated_at, reviewed),
      changeFrequency: 'monthly' as const,
      priority: 0.6,
      ...(Object.keys(languages).length > 1 ? { alternates: { languages } } : {}),
    }
  })

  const bestOfPageEntries: MetadataRoute.Sitemap = bestOfEntries.map(({ slug, updated_at }) => {
    const languages = getAlternates(`/best/${slug}/`)
    return {
      url: `${SITE_URL}/best/${slug}/`,
      lastModified: entryDate(updated_at, reviewed),
      changeFrequency: 'monthly' as const,
      priority: 0.6,
      ...(Object.keys(languages).length > 1 ? { alternates: { languages } } : {}),
    }
  })

  // ── Golf course section ──────────────────────────────────────────────────────
  // Emit hreflang alternates only when the hub has translations
  // (registered in lib/translated-routes.ts) — mirrors the region-hub loop
  // below and the on-page getAlternates condition in
  // app/[locale]/golf-courses/page.tsx.
  const golfCoursesHubLanguages = getAlternates('/golf-courses/')
  const golfCoursesHub: MetadataRoute.Sitemap = [
    {
      url: `${SITE_URL}/golf-courses/`,
      lastModified: reviewed,
      changeFrequency: 'weekly',
      priority: 0.8,
      ...(Object.keys(golfCoursesHubLanguages).length > 1
        ? { alternates: { languages: golfCoursesHubLanguages } }
        : {}),
    },
  ]

  const golfRegionPages: MetadataRoute.Sitemap = Object.keys(REGION_META).map((region) => {
    // Emit hreflang alternates only for hubs with translations
    // (registered in lib/translated-routes.ts) — EN-only hubs stay plain.
    const languages = getAlternates(`/golf-courses/${region}/`)
    return {
      url: `${SITE_URL}/golf-courses/${region}/`,
      lastModified: reviewed,
      changeFrequency: 'weekly' as const,
      priority: 0.7,
      ...(Object.keys(languages).length > 1 ? { alternates: { languages } } : {}),
    }
  })

  const golfCoursePages: MetadataRoute.Sitemap = courseParams.map(({ region, slug }) => {
    // Emit hreflang alternates only for course details with translations
    // (registered in lib/translated-routes.ts — the 3-course TH pilot);
    // EN-only courses stay plain. Mirrors the region-hub loop above and the
    // on-page getAlternates condition in
    // app/[locale]/golf-courses/[region]/[slug]/page.tsx, so sitemap and
    // on-page hreflang cannot contradict each other.
    const languages = getAlternates(`/golf-courses/${region}/${slug}/`)
    return {
      url: `${SITE_URL}/golf-courses/${region}/${slug}/`,
      lastModified: reviewed,
      changeFrequency: 'monthly' as const,
      priority: 0.6,
      ...(Object.keys(languages).length > 1 ? { alternates: { languages } } : {}),
    }
  })

  // ── Programmatic-SEO course pages (workstream A) ────────────────────────────
  const golfComparisonPages: MetadataRoute.Sitemap = comparisonPairs.map((p) => ({
    url: `${SITE_URL}/golf-courses/compare/${p.region}/${pairSlug(p.slugA, p.slugB)}/`,
    lastModified: reviewed,
    changeFrequency: 'monthly' as const,
    priority: 0.6,
  }))

  const golfNearStationPages: MetadataRoute.Sitemap = getStationSlugs().map((station) => ({
    url: `${SITE_URL}/golf-courses/near/${station}/`,
    lastModified: reviewed,
    changeFrequency: 'monthly' as const,
    priority: 0.7,
  }))

  const golfNearAirportPages: MetadataRoute.Sitemap = getAirportSlugs().map((airport) => ({
    url: `${SITE_URL}/golf-courses/near/${airport}/`,
    lastModified: reviewed,
    changeFrequency: 'monthly' as const,
    priority: 0.7,
  }))

  const golfPriceTierPages: MetadataRoute.Sitemap = getPriceTierSlugs().map((tier) => {
    // Emit hreflang alternates only for tiers with translations
    // (registered in lib/translated-routes.ts) — EN-only tiers stay plain.
    // Mirrors the region-hub and FAQ entries above; without this the tier
    // pages' on-page hreflang would contradict the sitemap.
    const languages = getAlternates(`/golf-courses/under/${tier}/`)
    return {
      url: `${SITE_URL}/golf-courses/under/${tier}/`,
      // A per-section date on top of `reviewed`: bumping CONTENT_LAST_UPDATED
      // for a tier-roster change would re-date every location and course page.
      lastModified: laterOf(PRICE_TIERS_UPDATED_AT, reviewed),
      changeFrequency: 'monthly' as const,
      priority: 0.7,
      ...(Object.keys(languages).length > 1 ? { alternates: { languages } } : {}),
    }
  })

  const golfBestForPages: MetadataRoute.Sitemap = USE_CASES.map((useCase) => ({
    url: `${SITE_URL}/golf-courses/best-for/${useCase}/`,
    lastModified: laterOf(USE_CASES_UPDATED_AT, reviewed),
    changeFrequency: 'monthly' as const,
    priority: 0.6,
  }))

  return [
    ...translatedPages,
    ...hubPages,
    ...englishOnlyPages,
    ...blogPages,
    ...locationPages,
    ...activityPages,
    ...faqPageEntries,
    ...hotelPages,
    ...costPages,
    ...explainerPageEntries,
    ...bestOfPageEntries,
    ...golfCoursesHub,
    ...golfRegionPages,
    ...golfCoursePages,
    ...golfComparisonPages,
    ...golfNearStationPages,
    ...golfNearAirportPages,
    ...golfPriceTierPages,
    ...golfBestForPages,
  ]
}
