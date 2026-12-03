#!/usr/bin/env tsx

/**
 * Smoke tests for lengolf-website CI pipeline.
 * Hits key routes on a running Next.js server and verifies:
 *   A) Pages return 200 with correct layout (catches middleware/routing breaks)
 *      Covered routes: core pages, best-of listicles, rent-golf-clubs (5 locales),
 *      golf-in-thailand-guide, activities hub, hotels hub, /guide/[slug] (explainer),
 *      /faq/[slug], /hotels/[slug] (hotel concierge), /activities/[slug]
 *   B) WordPress redirects return 301 with correct Location (protects SEO)
 *   C) Critical external links resolve (booking system, LINE, storage assets)
 *   D) SEO elements are present (title, meta description, canonical, JSON-LD, lang)
 *      Includes golf-in-thailand-guide, /guide/[slug], /faq/[slug]
 *   E) Untranslated Thai routes redirect to English (301)
 *   F) English pages work with NEXT_LOCALE=th cookie (no redirect loop / no 404)
 *      Includes golf-in-thailand-guide, /guide/, /faq/, /hotels/, /activities/
 *   G) WordPress admin paths return 404 (not redirect)
 *   H) LLM / AI discoverability (llms.txt is served as text, robots.txt names AI
 *      crawlers, and the LocalBusiness opening-hours schema is consistent)
 *   I) Translated-guide/FAQ registry consistency: the '/guide/...' and
 *      '/faq/...' allowlists in lib/translated-routes.ts must exactly match
 *      the locale-tagged entries in data/explainer-pages.ts and
 *      data/faq-pages.ts respectively (drift ships unreachable translations
 *      or hreflang links to 404s) — pure import check, no server needed
 *   J) Translated region-hub registry consistency (same idea, for
 *      '/golf-courses/<region>' vs data/golf-courses-i18n.ts)
 *  J2) Translated price-tier registry consistency
 *  J3) Translated course-detail registry consistency (same idea, for
 *      '/golf-courses/<region>/<slug>' vs COURSE_DETAIL_I18N in
 *      data/golf-courses-i18n.ts)
 *   K) Data-driven internal-link liveness: every related_slugs path outside
 *      the statically-validated SEO prefixes is fetched and must not 404
 *   L) Blog translated-slug registry liveness: every path registered in
 *      data/blog-translated-slugs.ts must serve 200 (catches the data file
 *      running ahead of the DB, which dynamicParams=false turns into a 404)
 *  L2) Course-detail translated registry liveness: every registered
 *      '/golf-courses/<region>/<slug>' translation must serve 200 (the
 *      dynamicParams=false hard-404 guard, like L)
 *  L3) Region-hub translated registry liveness: every registered
 *      '/golf-courses/<region>' translation must serve 200 with
 *      <main id="main-content"> (L2's guard, one level up the hub tree)
 *  L4) FAQ translated registry liveness: every registered '/faq/<slug>'
 *      translation must serve 200 with <main id="main-content"> and no
 *      unresolved {{token}} (the FAQ route resolves tokens, but a malformed
 *      one such as {{name} } matches no pattern and ships raw)
 *   M) Wayfinding copy: BTS Chidlom is Exit 4, across both the DB-driven
 *      /location/* pages and the repo's JA/KO/ZH + EN wayfinding strings
 *   N) Region-hub course-count agreement: both ICU plural branches of
 *      GolfCourseRegion.metaDescription render with the noun agreeing
 *
 * Usage: tsx scripts/smoke-test.ts [base-url]
 * Default: http://localhost:3000
 *
 * Zero dependencies beyond tsx (already a devDep) + Node.js built-in fetch.
 */

// Mark as a module so top-level declarations don't collide with other
// scripts under tsconfig.scripts.json (a file with no static imports is
// otherwise a global script to the compiler).
export {};

// Type-only, so this stays a file with no *runtime* static imports: every
// module here is still loaded lazily inside the section that needs it.
import type { GolfCourse } from "../types/golf-courses";

const BASE = process.argv[2] || "http://localhost:3000";

// ── Test definitions ────────────────────────────────────────────────

interface RouteTest {
  path: string;
  expectedStatus: number[];
  contentMarker?: string; // must appear in body
  contentAbsent?: string; // must NOT appear in body
}

interface RedirectTest {
  path: string;
  expectedStatus: number;
  expectedLocation: string;
}

interface LinkTest {
  url: string;
  label: string;
}

interface SeoTest {
  path: string;
  locale: "en" | "th" | "ja" | "ko" | "zh";
  /**
   * Optional: a substring the rendered <title> must contain, paired with the
   * reason it must. The two travel together on purpose — a bare needle invites
   * a future editor to delete it as an unexplained magic string, which is the
   * exact way the assertion below would be lost.
   *
   * Write the needle the way a HUMAN reads it: it is compared against an
   * entity-DECODED title (see decodeEntities), so an ampersand is written "&".
   */
  titleContains?: { needle: string; why: string };
}

/**
 * Decode the entities React's text escaper emits, so a `titleContains` needle
 * can be written in its human spelling.
 *
 * Load-bearing, not defensive. React escapes `&` in text, so a course title
 * containing an ampersand renders as `Golf &amp; Country Club`, and a raw
 * `includes("Golf & Country Club")` would be a guaranteed FALSE RED on correct
 * markup. Verified against the live server rather than reasoned about, because
 * this is exactly the class of "predict what the framework emits" mistake
 * CLAUDE.md records four revisions of under the validate:open-graph bullet.
 *
 * `&amp;` is decoded LAST. Decoding it first turns `&amp;lt;` into `&lt;` and
 * then into `<`, resurrecting markup the page had correctly escaped twice.
 */
function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

interface NotFoundTest {
  path: string;
  label: string;
}

// A) Route smoke tests
const routeTests: RouteTest[] = [
  // EN pages
  {
    path: "/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    // GolfFaq.a10 takes ICU values (app/[locale]/golf/page.tsx). A missing or
    // renamed value makes next-intl render the key path, e.g. "GolfFaq.a10",
    // in the accordion and the FAQPage JSON-LD without failing the build.
    contentAbsent: "GolfFaq.",
  },
  {
    path: "/lessons/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/junior-golf-academy/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // One Bangkok opens 15 Dec 2026. The page is live before then with an
  // "Opening 15 December" banner (data-obk-opening-banner). The marker is the
  // stable <main> shell on purpose: the banner removes itself after the opening
  // date, so pinning its text would turn CI red on 15 Dec.
  {
    path: "/one-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // /line/ was a 307 to lin.ee until 2026-10-18, and Google Ads disapproved the
  // LINE sitelinks that point at it ("Insufficient original content",
  // "Destination mismatch"). It must stay a real page: a redirect fails here
  // (route tests must resolve directly), the marker is the build-time QR code,
  // and a meta refresh, which Google also reads as a redirect, is forbidden.
  // contentAbsent is the bare attribute name: React always renders it as
  // lowercase http-equiv, the site emits none today, and matching the name
  // rather than the value also catches "Refresh" written in any case.
  {
    path: "/line/",
    expectedStatus: [200],
    contentMarker: "data-line-qr",
    contentAbsent: "http-equiv",
  },
  {
    path: "/events/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/corporate-golf-packages/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/about-us/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/blog/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-club-rental/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-course-club-rental/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/golf-club-rental/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/golf-course-club-rental/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/menu/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/privacy-policy/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/terms-of-service/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-course-club-rental-agreement/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // The agreement is translated in every locale (data/rental-agreement/). A
  // redirect fails a route test, so each entry also proves the route is
  // registered; contentAbsent catches a translation that silently rendered the
  // English text (the EN H1) under the locale URL.
  ...(["th", "ja", "ko", "zh"] as const).map((l) => ({
    path: `/${l}/golf-course-club-rental-agreement/`,
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: ">Golf Course Club Rental Agreement</h1>",
  })),
  // TH pages
  {
    path: "/th/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "GolfFaq.",
  },
  {
    path: "/th/lessons/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/junior-golf-academy/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/line/",
    expectedStatus: [200],
    contentMarker: "data-line-qr",
    contentAbsent: "http-equiv",
  },
  {
    path: "/th/events/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/about-us/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/blog/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/menu/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // FAQ hub page (EN + TH) — entity statement / directions must render
  {
    path: "/faq/",
    expectedStatus: [200],
    contentMarker: "Unit 407",
    // The lesson-price answer carries {{lesson…}} fact tokens (data/faq-hub.ts).
    contentAbsent: "{{",
  },
  {
    path: "/th/faq/",
    expectedStatus: [200],
    contentMarker: "ยูนิต 407",
    contentAbsent: "{{",
  },
  // /cost/golf-lesson-prices-bangkok/ prices every LENGOLF lesson row with a
  // {{lesson…}} fact token, resolved in app/[locale]/cost/[slug]/page.tsx. The
  // marker is the trial-row label (EN; in th/ja/ko/zh the same phrase also
  // appears in the intro), and no figure is pinned because the tokens follow
  // the POS catalog.
  {
    path: "/cost/golf-lesson-prices-bangkok/",
    expectedStatus: [200],
    contentMarker: "Free 1-hour trial",
    contentAbsent: "{{",
  },
  // The EN page also carries the provider comparison (data/coaching-providers.ts):
  // the at-a-glance table must render, or the comparison could vanish while the
  // trial-label marker above still passes on the LENGOLF price rows. A second
  // entry for the same path is fine: the image scan dedupes paths with a Set.
  {
    path: "/cost/golf-lesson-prices-bangkok/",
    expectedStatus: [200],
    contentMarker: 'id="prices-at-a-glance"',
    contentAbsent: "{{",
  },
  {
    path: "/th/cost/golf-lesson-prices-bangkok/",
    expectedStatus: [200],
    contentMarker: "ทดลองเรียนฟรี 1 ชั่วโมง",
    contentAbsent: "{{",
  },
  {
    path: "/ja/cost/golf-lesson-prices-bangkok/",
    expectedStatus: [200],
    contentMarker: "1時間の無料体験",
    contentAbsent: "{{",
  },
  {
    path: "/ko/cost/golf-lesson-prices-bangkok/",
    expectedStatus: [200],
    contentMarker: "1시간 무료 체험",
    contentAbsent: "{{",
  },
  {
    path: "/zh/cost/golf-lesson-prices-bangkok/",
    expectedStatus: [200],
    contentMarker: "1小时免费体验",
    contentAbsent: "{{",
  },
  // The other pages that answer "how much do lessons cost" carry the same
  // {{lesson…}} tokens: the pricing guide and the golf-cost guide (resolved in
  // app/[locale]/cost/[slug]/page.tsx), the beginner and best-way FAQ pages
  // (app/[locale]/faq/[slug]/page.tsx; their th/ja/ko/zh versions are below
  // and in L4) and the non-golfers guide. The marker is each page's trial
  // wording.
  {
    path: "/cost/lengolf-pricing-guide/",
    expectedStatus: [200],
    contentMarker: "Free 1-hour trial (golf coaching)",
    contentAbsent: "{{",
  },
  {
    path: "/th/cost/lengolf-pricing-guide/",
    expectedStatus: [200],
    contentMarker: "ทดลองเรียนฟรี 1 ชั่วโมง",
    contentAbsent: "{{",
  },
  {
    path: "/ja/cost/lengolf-pricing-guide/",
    expectedStatus: [200],
    contentMarker: "ゴルフレッスンの無料体験",
    contentAbsent: "{{",
  },
  {
    path: "/ko/cost/lengolf-pricing-guide/",
    expectedStatus: [200],
    contentMarker: "1시간 무료 체험",
    contentAbsent: "{{",
  },
  {
    path: "/zh/cost/lengolf-pricing-guide/",
    expectedStatus: [200],
    contentMarker: "1小时免费体验",
    contentAbsent: "{{",
  },
  {
    path: "/cost/how-much-does-golf-cost-bangkok/",
    expectedStatus: [200],
    contentMarker: "free 1-hour trial",
    contentAbsent: "{{",
  },
  {
    path: "/th/cost/how-much-does-golf-cost-bangkok/",
    expectedStatus: [200],
    contentMarker: "ทดลองเรียนฟรี 1 ชั่วโมง",
    contentAbsent: "{{",
  },
  {
    path: "/ja/cost/how-much-does-golf-cost-bangkok/",
    expectedStatus: [200],
    contentMarker: "1時間の無料体験",
    contentAbsent: "{{",
  },
  {
    path: "/ko/cost/how-much-does-golf-cost-bangkok/",
    expectedStatus: [200],
    contentMarker: "1시간 무료 체험",
    contentAbsent: "{{",
  },
  {
    path: "/zh/cost/how-much-does-golf-cost-bangkok/",
    expectedStatus: [200],
    contentMarker: "1小时免费体验",
    contentAbsent: "{{",
  },
  {
    path: "/faq/can-beginners-play-golf-simulators/",
    expectedStatus: [200],
    contentMarker: "free 1-hour trial",
    contentAbsent: "{{",
  },
  {
    path: "/faq/best-way-to-learn-golf-in-bangkok/",
    expectedStatus: [200],
    contentMarker: "Free 1-hour trial for new students",
    contentAbsent: "{{",
  },
  {
    path: "/guide/golf-simulator-for-non-golfers-guide/",
    expectedStatus: [200],
    contentMarker: "free 1-hour trial for new students",
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/golf-lessons-bangkok-coaches/",
    expectedStatus: [200],
    contentMarker: "ทดลองเรียนฟรี 1 ชั่วโมง",
    contentAbsent: "{{",
  },
  // Blog post detail (catches Supabase query errors on dynamic routes)
  {
    path: "/blog/golf-lessons-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Localized blog (pilot: rainy-season post translated into ko/ja/zh)
  {
    path: "/ko/blog/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/blog/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/blog/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/blog/bangkok-rainy-season-indoor-golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/blog/golf-simulator-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/blog/first-time-golf-simulator-beginners-guide/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/blog/golf-lessons-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/blog/corporate-team-building-bangkok-golf-simulator/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/blog/learn-to-golf-here-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/blog/couple-activities-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // SEO hub pages
  {
    path: "/activities/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-in-thailand-guide/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/hotels/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Best-of listicle pages
  {
    path: "/best/best-team-building-activities-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/best/best-corporate-event-venues-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // JA pages (Home/Golf/Lessons/Events/AboutUs/ClubRental/CourseClubRental translated in ja.json)
  {
    path: "/ja/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "GolfFaq.",
  },
  {
    path: "/ja/lessons/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/events/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/about-us/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/golf-club-rental/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/golf-course-club-rental/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/menu/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // KO pages (bespoke landing at '/', plus translated Golf/Lessons/Events/AboutUs/ClubRental/CourseClubRental)
  {
    path: "/ko/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "GolfFaq.",
  },
  {
    path: "/ko/lessons/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/events/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/about-us/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/golf-club-rental/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/golf-course-club-rental/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/menu/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // ZH pages (bespoke landing at '/', plus translated Golf/Lessons/Events/AboutUs/ClubRental/CourseClubRental)
  {
    path: "/zh/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "GolfFaq.",
  },
  {
    path: "/zh/lessons/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/events/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/about-us/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-club-rental/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-course-club-rental/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/menu/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Guide (explainer) pages — spot-check original + new golf-travel slugs
  {
    path: "/guide/what-is-a-golf-simulator/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/guide/best-time-play-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/guide/golf-club-baggage-fees-airlines-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/guide/best-golf-simulators-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/guide/bring-golf-clubs-thailand-or-rent/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // New EN guide (screen golf — Korean-style simulator golf)
  // contentAbsent '{{' guards fact-token interpolation completeness (lib/site-facts.ts):
  // an unresolved {{token}} must never reach rendered HTML (price literals are token-resolved).
  {
    path: "/guide/screen-golf-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  // New EN guide (golf attire / dress code — fills a prior dead-link content gap)
  {
    path: "/guide/what-to-wear-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Translated JA guides (data/explainer-pages.ts locale:'ja' + ja allowlist entries)
  {
    path: "/ja/guide/bring-golf-clubs-thailand-or-rent/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  // Translated KO guides (data/explainer-pages.ts locale:'ko' + ko allowlist entries)
  {
    path: "/ko/guide/bring-golf-clubs-thailand-or-rent/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/guide/golf-club-baggage-fees-airlines-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/guide/golf-lessons-bangkok-coaches/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/renting-golf-clubs-thai-golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/guide/screen-golf-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/round-of-golf-cost-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/guide/green-fees-bangkok-golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/guide/how-to-book-golf-tee-times-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/guide/golf-club-baggage-fees-airlines-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/guide/renting-golf-clubs-thai-golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/golf-lessons-bangkok-coaches/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/screen-golf-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/round-of-golf-cost-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/guide/green-fees-bangkok-golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/guide/how-to-book-golf-tee-times-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Translated ZH guides (data/explainer-pages.ts locale:'zh' + zh allowlist entries)
  {
    path: "/zh/guide/bring-golf-clubs-thailand-or-rent/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/golf-club-baggage-fees-airlines-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/guide/renting-golf-clubs-thai-golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/screen-golf-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/golf-lessons-bangkok-coaches/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/round-of-golf-cost-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/green-fees-bangkok-golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/how-to-book-golf-tee-times-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  // Auto-translated guide batch (ja/ko/zh/th)
  {
    path: "/ja/guide/best-golf-simulators-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/best-golf-simulators-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/best-golf-simulators-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/best-golf-simulators-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/what-is-a-golf-simulator/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/what-is-a-golf-simulator/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/what-is-a-golf-simulator/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/what-is-a-golf-simulator/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/is-indoor-golf-realistic/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/is-indoor-golf-realistic/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/is-indoor-golf-realistic/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/is-indoor-golf-realistic/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/golf-simulator-for-non-golfers-guide/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/golf-simulator-for-non-golfers-guide/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/golf-simulator-for-non-golfers-guide/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/golf-simulator-for-non-golfers-guide/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/golf-simulator-vs-real-course-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/golf-simulator-vs-real-course-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/golf-simulator-vs-real-course-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/golf-simulator-vs-real-course-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/green-fees-bangkok-golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Auto-translated guide batch (ja/ko/zh/th)
  {
    path: "/ja/guide/corporate-golf-events-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/corporate-golf-events-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/corporate-golf-events-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/corporate-golf-events-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/best-time-play-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/best-time-play-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/best-time-play-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/best-time-play-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/nikanti-golf-club-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/nikanti-golf-club-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/nikanti-golf-club-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/nikanti-golf-club-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/thailand-golf-trip-cost/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/thailand-golf-trip-cost/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/thailand-golf-trip-cost/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/thailand-golf-trip-cost/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/alpine-golf-club-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/alpine-golf-club-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/alpine-golf-club-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/alpine-golf-club-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/thai-country-club-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/thai-country-club-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/thai-country-club-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/thai-country-club-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/best-golf-courses-near-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/best-golf-courses-near-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/best-golf-courses-near-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/best-golf-courses-near-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/banyan-golf-club-hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/banyan-golf-club-hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/banyan-golf-club-hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/banyan-golf-club-hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  // Auto-translated guide batch (ja/ko/zh/th)
  {
    path: "/ja/guide/best-airlines-fly-golf-clubs-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/best-airlines-fly-golf-clubs-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/best-airlines-fly-golf-clubs-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/best-airlines-fly-golf-clubs-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/bangkok-bts-guide-golfers/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/bangkok-bts-guide-golfers/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/bangkok-bts-guide-golfers/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/bangkok-bts-guide-golfers/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/bangkok-to-hua-hin-golf-transport/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/bangkok-to-hua-hin-golf-transport/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/bangkok-to-hua-hin-golf-transport/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/bangkok-to-hua-hin-golf-transport/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/bangkok-hotels-to-golf-courses-transport/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/bangkok-hotels-to-golf-courses-transport/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/bangkok-hotels-to-golf-courses-transport/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/bangkok-hotels-to-golf-courses-transport/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/best-bangkok-hotels-golfers/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/best-bangkok-hotels-golfers/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/best-bangkok-hotels-golfers/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/best-bangkok-hotels-golfers/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/best-golf-courses-phuket/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/best-golf-courses-phuket/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/best-golf-courses-phuket/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/best-golf-courses-phuket/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/black-mountain-golf-club-hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/black-mountain-golf-club-hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/black-mountain-golf-club-hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/black-mountain-golf-club-hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/first-time-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/first-time-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/first-time-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/first-time-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/don-mueang-airport-to-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/don-mueang-airport-to-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/don-mueang-airport-to-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/don-mueang-airport-to-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/golf-bangkok-rainy-season/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/golf-bangkok-rainy-season/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/golf-bangkok-rainy-season/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/golf-bangkok-rainy-season/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/golf-club-rental-bangkok-guide/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/golf-club-rental-bangkok-guide/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/golf-club-rental-bangkok-guide/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/golf-club-rental-bangkok-guide/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/golf-courses-chiang-mai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/golf-courses-chiang-mai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/golf-courses-chiang-mai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/golf-courses-chiang-mai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/golf-hotels-near-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/golf-hotels-near-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/golf-hotels-near-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/golf-hotels-near-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/golf-thailand-beginners/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/golf-thailand-beginners/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/golf-thailand-beginners/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/golf-thailand-beginners/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/golf-tournament-packages-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/golf-tournament-packages-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/golf-tournament-packages-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/golf-tournament-packages-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/golf-weather-bangkok-by-month/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/golf-weather-bangkok-by-month/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/golf-weather-bangkok-by-month/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/golf-weather-bangkok-by-month/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/golfnow-thailand-review/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/golfnow-thailand-review/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/golfnow-thailand-review/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/golfnow-thailand-review/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/hotels-near-hua-hin-golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/hotels-near-hua-hin-golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/hotels-near-hua-hin-golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/hotels-near-hua-hin-golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/how-to-pack-golf-clubs-flight-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/how-to-pack-golf-clubs-flight-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/how-to-pack-golf-clubs-flight-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/how-to-pack-golf-clubs-flight-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/is-thailand-good-for-golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/is-thailand-good-for-golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/is-thailand-good-for-golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/is-thailand-good-for-golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/suvarnabhumi-airport-to-bangkok-golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/suvarnabhumi-airport-to-bangkok-golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/suvarnabhumi-airport-to-bangkok-golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/suvarnabhumi-airport-to-bangkok-golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/thai-golf-course-etiquette/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/thai-golf-course-etiquette/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/thai-golf-course-etiquette/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/thai-golf-course-etiquette/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  // Auto-translated guide batch (ja/ko/zh/th)
  {
    path: "/ja/guide/solo-golf-trip-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/solo-golf-trip-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/solo-golf-trip-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/solo-golf-trip-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/thailand-vs-bali-vs-vietnam-golf-holiday/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/thailand-vs-bali-vs-vietnam-golf-holiday/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/thailand-vs-bali-vs-vietnam-golf-holiday/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/thailand-vs-bali-vs-vietnam-golf-holiday/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/guide/what-to-wear-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/guide/what-to-wear-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/guide/what-to-wear-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/what-to-wear-golf-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  // FAQ pages — spot-check original + newly added slugs
  {
    path: "/faq/can-i-rent-golf-clubs-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/faq/can-you-bring-golf-clubs-as-checked-baggage-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/faq/thailand-visa-guide-golf-tourists/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/faq/how-many-golf-courses-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Translated TH FAQ pages (data/faq-pages.ts locale:'th' entries + th allowlist
  // entries in lib/translated-routes.ts). The entries that carry {{lesson…}}
  // tokens (resolved in app/[locale]/faq/[slug]/page.tsx) assert contentAbsent
  // '{{'; L4 asserts it on every registered translation.
  {
    path: "/th/faq/can-i-rent-golf-clubs-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/faq/are-rental-golf-clubs-good-enough/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/faq/how-accurate-are-golf-simulators/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/faq/do-i-need-experience-to-play-golf-simulator/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/faq/can-beginners-play-golf-simulators/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/faq/how-long-does-simulator-golf-take/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/faq/best-way-to-learn-golf-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/faq/can-kids-play-golf-simulators/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // TH FAQ catch-up — brings TH from 8 to 14 translated FAQ pages.
  {
    path: "/th/faq/how-much-does-indoor-golf-cost-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/faq/can-you-play-golf-in-bangkok-when-it-rains/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/faq/should-i-bring-golf-clubs-to-thailand-or-rent/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/faq/cost-to-fly-with-golf-clubs-to-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/faq/worth-taking-golf-lessons-bangkok-holiday/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/faq/what-golf-clubs-available-rent-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // TH indoor-practice cluster (driving-range / indoor-venue query clusters)
  {
    path: "/th/faq/practice-golf-swing-without-driving-range-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/faq/what-to-wear-to-indoor-golf-bar/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/faq/best-time-of-day-golf-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Hotel concierge pages — spot-check a few slugs
  {
    path: "/hotels/things-to-do-near-grand-hyatt-erawan/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/hotels/things-to-do-near-intercontinental-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Activities detail pages — spot-check one slug
  {
    path: "/activities/rainy-day-activities-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Golf courses hub + region index pages
  {
    path: "/golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/phuket/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Translated region hubs (data/golf-courses-i18n.ts + ja/ko/zh allowlist entries)
  {
    path: "/ja/golf-courses/bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/golf-courses/bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-courses/bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/golf-courses/phuket/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/golf-courses/phuket/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-courses/phuket/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/golf-courses/pattaya/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/golf-courses/pattaya/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-courses/pattaya/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/golf-courses/hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/golf-courses/hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-courses/hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/golf-courses/chiang-mai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/golf-courses/chiang-mai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-courses/chiang-mai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Translated TH golf-courses hub (GolfCourseHub namespace + '/golf-courses'
  // th allowlist entry in lib/translated-routes.ts) — was a 301-to-EN until
  // the hub gained a Thai translation.
  {
    path: "/th/golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Translated JA golf-courses hub (GolfCourseHub ja namespace +
  // '/golf-courses' ja allowlist entry) — was a 301-to-EN until the hub
  // gained a Japanese translation.
  {
    path: "/ja/golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Translated KO + ZH golf-courses hubs (structural-parity batch: the
  // GolfCourseHub namespace landed in messages/{ko,zh}.json and the hub was
  // added to both allowlists). All four locales now serve the hub, so the
  // former "ko must 301" canary in thaiRedirectTests is gone.
  {
    path: "/ko/golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Translated JA/KO/ZH /faq/ hubs (structural-parity batch: ja/ko/zh content
  // blocks added to data/faq-hub.ts CONTENT + '/faq' added to each allowlist).
  // The per-question FAQ pages were already translated in these locales; the
  // hub above them was still English.
  {
    path: "/ja/faq/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/faq/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/faq/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  // Translated TH region hubs (data/golf-courses-i18n.ts + th allowlist entries)
  {
    path: "/th/golf-courses/bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/golf-courses/phuket/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/golf-courses/pattaya/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/golf-courses/hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/golf-courses/chiang-mai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Translated TH price-tier pages (data/price-tiers.ts PRICE_TIER_I18N + th
  // allowlist entries) — all 5 tiers are translated in this batch.
  {
    path: "/th/golf-courses/under/1500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/golf-courses/under/2500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/golf-courses/under/3500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/golf-courses/under/5000-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/th/golf-courses/under/7500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Translated course-detail pages: one TH canary here; FULL coverage of
  // every registered course-detail translation (status + content marker) is
  // registry-derived in section L2, so new batches are covered with zero
  // routeTests edits. All other course details must keep 301ing (see the
  // untranslated-course canary in redirectTests, which must name a slug
  // absent from COURSE_DETAIL_I18N).
  {
    path: "/th/golf-courses/bangkok/sai-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // One JA course-detail canary (full registry-derived coverage in L2).
  {
    path: "/ja/golf-courses/bangkok/sai-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // One KO and one ZH course-detail canary (full registry-derived coverage in
  // L2). These two locales previously had ZERO course-detail translations
  // while their 14 region hubs were live, so every course link on a ko/zh hub
  // 301'd out of the locale; the batch that added them closed that funnel.
  {
    path: "/ko/golf-courses/bangkok/sai-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-courses/bangkok/sai-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // TH guide catch-up batch — brings TH to parity with ja/ko/zh at 46 guides.
  // contentAbsent guards unresolved {{fact tokens}} (4 of these entries use them).
  {
    path: "/th/guide/golf-club-baggage-fees-airlines-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/bring-golf-clubs-thailand-or-rent/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/how-to-book-golf-tee-times-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/renting-golf-clubs-thai-golf-courses/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/screen-golf-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/th/guide/round-of-golf-cost-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  // Translated JA/KO/ZH price-tier pages (data/price-tiers.ts PRICE_TIER_I18N
  // + per-locale allowlist entries) — all 5 tiers per locale in this batch.
  {
    path: "/ja/golf-courses/under/1500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/golf-courses/under/2500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/golf-courses/under/3500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/golf-courses/under/5000-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/golf-courses/under/7500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/golf-courses/under/1500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/golf-courses/under/2500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/golf-courses/under/3500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/golf-courses/under/5000-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/golf-courses/under/7500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-courses/under/1500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-courses/under/2500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-courses/under/3500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-courses/under/5000-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/golf-courses/under/7500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Translated JA/KO/ZH FAQ pages (data/faq-pages.ts entries with those
  // locales + per-locale allowlist entries) — the cost/rental/lessons/
  // simulator cluster; section I enforces registry <-> data sync.
  {
    path: "/ja/faq/how-much-does-indoor-golf-cost-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/faq/can-i-rent-golf-clubs-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/faq/are-rental-golf-clubs-good-enough/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/faq/best-way-to-learn-golf-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ja/faq/how-accurate-are-golf-simulators/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/faq/can-beginners-play-golf-simulators/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/faq/how-much-does-indoor-golf-cost-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/faq/can-i-rent-golf-clubs-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/faq/are-rental-golf-clubs-good-enough/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/faq/best-way-to-learn-golf-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/ko/faq/how-accurate-are-golf-simulators/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/faq/can-beginners-play-golf-simulators/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/faq/how-much-does-indoor-golf-cost-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/faq/can-i-rent-golf-clubs-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/faq/are-rental-golf-clubs-good-enough/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/faq/best-way-to-learn-golf-in-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  {
    path: "/zh/faq/how-accurate-are-golf-simulators/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/faq/can-beginners-play-golf-simulators/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
    contentAbsent: "{{",
  },
  // Batch 2: the rental/lessons FAQ cluster (JA/KO/ZH). The three rental-
  // category entries also render the course-rental CTA banner.
  {
    path: "/ja/faq/can-you-play-golf-in-bangkok-when-it-rains/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/faq/do-i-need-experience-to-play-golf-simulator/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/faq/should-i-bring-golf-clubs-to-thailand-or-rent/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/faq/cost-to-fly-with-golf-clubs-to-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/faq/worth-taking-golf-lessons-bangkok-holiday/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ja/faq/what-golf-clubs-available-rent-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/faq/can-you-play-golf-in-bangkok-when-it-rains/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/faq/do-i-need-experience-to-play-golf-simulator/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/faq/should-i-bring-golf-clubs-to-thailand-or-rent/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/faq/cost-to-fly-with-golf-clubs-to-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/faq/worth-taking-golf-lessons-bangkok-holiday/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/ko/faq/what-golf-clubs-available-rent-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/faq/can-you-play-golf-in-bangkok-when-it-rains/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/faq/do-i-need-experience-to-play-golf-simulator/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/faq/should-i-bring-golf-clubs-to-thailand-or-rent/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/faq/cost-to-fly-with-golf-clubs-to-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/faq/worth-taking-golf-lessons-bangkok-holiday/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/zh/faq/what-golf-clubs-available-rent-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // BTS_STATIONS.areaSlug targets — the near/[station] pages link
  // `/location/${areaSlug}` and nothing else validates those slugs against
  // the DB-driven location pages (validate:links excludes /location; CI
  // section K only scans data/*.ts related_slugs). A renamed or unpublished
  // location page would otherwise ship as a hard 404 from 4 station pages.
  {
    path: "/location/indoor-golf-asok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/location/indoor-golf-chidlom/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/location/indoor-golf-phrom-phong/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/location/indoor-golf-thong-lo/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Generated OG cards (lib/og-card.tsx) — the course JSON-LD references the
  // detail-page card as its schema image, so a broken OG route silently
  // breaks structured data on all 148 pages without these checks.
  {
    path: "/golf-courses/opengraph-image/",
    expectedStatus: [200],
  },
  {
    path: "/golf-courses/bangkok/opengraph-image/",
    expectedStatus: [200],
  },
  {
    path: "/golf-courses/bangkok/alpine-golf-club/opengraph-image/",
    expectedStatus: [200],
  },
  // The roundup cards. Section D also fetches these through each page's own
  // og:image; these catch a card route that breaks for a slug section D does
  // not visit (the other airport, a use case).
  {
    path: "/golf-courses/under/7500-baht/opengraph-image/",
    expectedStatus: [200],
  },
  {
    path: "/golf-courses/near/don-mueang-airport/opengraph-image/",
    expectedStatus: [200],
  },
  {
    path: "/golf-courses/best-for/tournaments/opengraph-image/",
    expectedStatus: [200],
  },
  {
    // A DERIVED pair (each region's top 3 by popularityScore), like the one in
    // seoTests: if a course edit retires it, swap in another live pair. This
    // one is #1 vs #2 in pattaya, so it retires only if two courses overtake.
    path: "/golf-courses/compare/pattaya/burapha-golf-club-vs-siam-country-club-waterside/opengraph-image/",
    expectedStatus: [200],
  },
  // Golf course detail pages — spot-check one Bangkok + two Pattaya + two Hua Hin + two Phuket
  {
    path: "/golf-courses/bangkok/nikanti-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/navatanee-golf-course/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/bangkok-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/green-valley-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/siam-country-club-bangkok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/riverdale-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/lotus-valley-golf-resort/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/the-legacy-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/royal-lakeside-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/rachakram-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/bangpoo-golf-sports-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/muang-ake-golf-course/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/northern-rangsit-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/bangpra-international-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/wangjuntr-golf-park/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/kabinburi-sportclub/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/khao-yai/rancho-charnvee-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/isan/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/isan/dancoon-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/isan/singha-park-khon-kaen/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/isan/victory-park-golf-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/isan/royal-creek-golf-club-udon-thani/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/isan/ubolratana-dam-golf-course/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/southern-thailand/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/southern-thailand/southern-hills-golf-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/southern-thailand/hat-yai-resort-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/southern-thailand/sri-trang-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/koh-samui/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/koh-samui/santiburi-samui-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/koh-samui/rajjaprabha-dam-golf-course/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/chiang-rai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/chiang-rai/santiburi-country-club-chiang-rai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/chiang-rai/happy-city-golf-resort/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/north-misc/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/north-misc/mae-moh-golf-course/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/khao-lak/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/khao-lak/katathong-golf-resort/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/krabi/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/krabi/pakasai-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/siam-country-club-old-course/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/laem-chabang-international/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/phoenix-gold-golf-club-pattaya/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/eastern-star-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/khao-kheow-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/the-emerald-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/siam-country-club-waterside/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/greenwood-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/treasure-hill-golf-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/pattaya/st-andrews-2000/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/hua-hin/black-mountain-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/hua-hin/pineapple-valley-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/hua-hin/royal-hua-hin-golf-course/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/hua-hin/lake-view-resort-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/hua-hin/kaeng-krachan-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/hua-hin/sea-pines-golf-resort/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/hua-hin/korea-golf-club-hua-hin/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/hua-hin/sawang-resort-golf-course/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/bangkok/royal-dusit-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/khao-yai/royal-hills-golf-resort/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/phuket/red-mountain-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/phuket/blue-canyon-canyon-course/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/khao-yai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/khao-yai/kirimaya-golf-course/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/chiang-mai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/chiang-mai/alpine-golf-resort-chiang-mai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/chiang-mai/chiangmai-highlands-golf/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/chiang-mai/royal-chiang-mai-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/chiang-mai/gassan-khuntan-golf-resort/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/chiang-mai/north-hill-chiang-mai/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/khao-yai/khao-yai-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/khao-yai/life-privilege-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Re-regioned Bangkok → Isan; the old URL's 308 is asserted in redirectTests.
  {
    path: "/golf-courses/isan/kumlung-ake-golf-course/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Course-detail hrefs are resolved PER COURSE by courseDetailHref: a locale
  // prefix only where that course is translated. This shipped wrong twice, in
  // opposite directions, and both times invisibly — hence a pinned pair.
  //
  // ja HAS alpine translated, so the roster link must be prefixed. The marker
  // is a course-detail path, not the region hub (/ja/golf-courses/bangkok/ is
  // a legitimate hub link and would match either way).
  {
    path: "/ja/golf-courses/bangkok/",
    expectedStatus: [200],
    contentMarker: '/ja/golf-courses/bangkok/alpine-golf-club/',
  },
  // All four locales now carry the same set of course-detail translations
  // (COURSE_DETAIL_I18N is the source of truth; no count is repeated here
  // precisely because a hardcoded one rots every batch), so the
  // NEGATIVE half of this invariant can no longer be "ko prefixes nothing" —
  // it has to name a course that is genuinely absent from COURSE_DETAIL_I18N.
  // Keeping only the positive half would leave an always-prefix regression
  // (the exact bug PR #88 fixed in HubMapExplorer) completely unguarded.
  //
  // INVARIANT, not a fixed slug: lakewood-country-club must stay OUT of
  // COURSE_DETAIL_I18N. If a future batch translates it, move these two
  // assertions to another untranslated Bangkok course rather than deleting
  // them — same rule the untranslated-course redirect canary carries.
  {
    path: "/ko/golf-courses/bangkok/",
    expectedStatus: [200],
    contentMarker: '/ko/golf-courses/bangkok/sai-golf-club/',
  },
  {
    path: "/ko/golf-courses/bangkok/",
    expectedStatus: [200],
    contentAbsent: '/ko/golf-courses/bangkok/lakewood-country-club',
  },
  {
    path: "/zh/golf-courses/bangkok/",
    expectedStatus: [200],
    contentMarker: '/zh/golf-courses/bangkok/sai-golf-club/',
  },
  {
    path: "/zh/golf-courses/bangkok/",
    expectedStatus: [200],
    contentAbsent: '/zh/golf-courses/bangkok/lakewood-country-club',
  },
  // Same invariant on the top-level hub, whose map (HubMapExplorer) links
  // 147 of the 148 courses — NOT all 148, and the difference is load-bearing:
  // HubMapExplorer.tsx drops any course failing hasTrustedCoordinates() before
  // it builds a marker, and 1 of the 148 has null coordinates
  // (kanchanaburi/woo-sung-castle-hill). 148 is the size of the `hrefs` map the
  // server hands the component, not the link count — see the same measurement
  // in lib/translated-routes.ts. The region-hub pair above only proves the
  // per-region roster; an always-prefix regression puts 147 wrong hrefs on
  // THIS page, and the four '/xx/golf-courses/' routeTests above assert only
  // <main id="main-content">, so they all still pass. Separate entries rather
  // than extra fields: RouteTest carries one marker each, and the <main>
  // assertion on those entries is still worth keeping.
  {
    path: "/ja/golf-courses/",
    expectedStatus: [200],
    contentMarker: '/ja/golf-courses/bangkok/alpine-golf-club/',
  },
  {
    path: "/ko/golf-courses/",
    expectedStatus: [200],
    contentMarker: '/ko/golf-courses/bangkok/alpine-golf-club/',
  },
  {
    path: "/ko/golf-courses/",
    expectedStatus: [200],
    contentAbsent: '/ko/golf-courses/bangkok/lakewood-country-club',
  },
  {
    path: "/zh/golf-courses/",
    expectedStatus: [200],
    contentMarker: '/zh/golf-courses/bangkok/alpine-golf-club/',
  },
  {
    path: "/zh/golf-courses/",
    expectedStatus: [200],
    contentAbsent: '/zh/golf-courses/bangkok/lakewood-country-club',
  },
  // Same invariant on the RoundupList surface (price tiers SSG th/ja/ko/zh).
  // The marker is a COURSE-DETAIL path, not the region-hub prefix: this tier
  // page renders no region-hub link at all today, so '/ko/golf-courses/bangkok/'
  // passed vacuously and would have kept passing under an always-prefix
  // regression that only touches course hrefs.
  // ko now has sai translated, so this flips from negative to positive and
  // becomes the mirror of the ja assertion below. No untranslated-course
  // negative is pinned on THIS surface on purpose: the tier roster is a
  // DERIVED top 12 (getCoursesUnderPrice(meta.thb, 12)), so naming a specific
  // untranslated course here would break on any green-fee correction that
  // reshuffles the ranking — the same fragility that retired four indexed
  // /compare/ URLs in PR #88. The always-prefix negative is asserted on the
  // two hub surfaces above instead, which render every course unranked.
  {
    path: "/ko/golf-courses/under/1500-baht/",
    expectedStatus: [200],
    contentMarker: '/ko/golf-courses/bangkok/sai-golf-club/',
  },
  // The positive half, which the tier surface was missing entirely: ja HAS sai
  // translated, so its link on the tier roster must be prefixed. Without this,
  // a never-prefix regression leaves every price-tier assertion green.
  {
    path: "/ja/golf-courses/under/1500-baht/",
    expectedStatus: [200],
    contentMarker: '/ja/golf-courses/bangkok/sai-golf-club/',
  },
  // /golf-courses/compare/<region>/<a>-vs-<b>/ — a whole page TYPE that had no
  // 200 assertion anywhere: the only compare paths in this file were the four
  // 308s for pairs the re-regions retired, so a render throw or a routing break
  // on every surviving compare page would have gone unnoticed. bangkok's top 3
  // is the stable one to pin (the retired pairs were all khao-yai/kanchanaburi,
  // whose top-3 moved). If a fee edit reshuffles bangkok's top 3, this pair
  // stops being generated and dynamicParams=false 404s it — which is the same
  // signal the redirect entries exist for, and worth failing loudly on.
  {
    path: "/golf-courses/compare/bangkok/alpine-golf-club-vs-royal-gems-golf-sports-club/",
    expectedStatus: [200],
    contentMarker: 'Golf Course Comparison',
  },
  // The four /compare/ pages the khao-yai/kanchanaburi top-3 reshuffle above
  // actually FORMED (as opposed to the four it retired, which are covered by
  // the redirect tests): Toscana Valley and Nichigo entering their region's
  // top 3 doesn't just retire two pairs each, it creates two new ones each
  // (new course vs each of the two courses it didn't displace). pr-rigor
  // review flagged that nothing asserted these actually render — dynamicParams
  // = false means a static-params miscalculation 404s them with CI otherwise
  // green.
  {
    path: "/golf-courses/compare/khao-yai/khao-yai-golf-club-vs-toscana-valley-country-club/",
    expectedStatus: [200],
    contentMarker: 'Golf Course Comparison',
  },
  {
    path: "/golf-courses/compare/khao-yai/life-privilege-country-club-vs-toscana-valley-country-club/",
    expectedStatus: [200],
    contentMarker: 'Golf Course Comparison',
  },
  {
    path: "/golf-courses/compare/kanchanaburi/dragon-hills-golf-country-club-vs-nichigo-resort-country-club/",
    expectedStatus: [200],
    contentMarker: 'Golf Course Comparison',
  },
  {
    path: "/golf-courses/compare/kanchanaburi/grand-prix-golf-club-vs-nichigo-resort-country-club/",
    expectedStatus: [200],
    contentMarker: 'Golf Course Comparison',
  },
  // The remaining two pairs in these regions — the ones the reshuffle left
  // untouched, so not "formed by" it, but the only two of the six with no 200
  // assertion. Every top-3 MEMBER is already covered by the four above, so a
  // membership change fails something either way; these close the narrower gap
  // of a render throw specific to one course combination.
  {
    path: "/golf-courses/compare/khao-yai/khao-yai-golf-club-vs-life-privilege-country-club/",
    expectedStatus: [200],
    contentMarker: 'Golf Course Comparison',
  },
  {
    path: "/golf-courses/compare/kanchanaburi/dragon-hills-golf-country-club-vs-grand-prix-golf-club/",
    expectedStatus: [200],
    contentMarker: 'Golf Course Comparison',
  },
  // Re-regioned Bangkok → Khao Yai / Kanchanaburi (same 90-minute test).
  {
    path: "/golf-courses/khao-yai/toscana-valley-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/kanchanaburi/nichigo-resort-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/phuket/mission-hills-phuket/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/khao-yai/mountain-creek-golf-resort/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/khao-yai/bonanza-golf-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/khao-yai/forest-hills-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/khao-yai/friendship-meadows-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Kanchanaburi region
  {
    path: "/golf-courses/kanchanaburi/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/kanchanaburi/river-kwai-golf-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/kanchanaburi/grand-prix-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/kanchanaburi/dragon-hills-golf-country-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/kanchanaburi/royal-ratchaburi-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/kanchanaburi/woo-sung-castle-hill/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/kanchanaburi/evergreen-hills-golf-club/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/kanchanaburi/blue-sapphire-golf-resort/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // Programmatic-SEO course pages (workstream A). Comparison routes (~42 pages)
  // are verified by `npm run build` static generation; we spot-check the
  // three deterministic page types here.
  {
    path: "/golf-courses/near/asok/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/near/suvarnabhumi-airport/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/near/don-mueang-airport/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/under/2500-baht/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  {
    path: "/golf-courses/best-for/beginners/",
    expectedStatus: [200],
    contentMarker: '<main id="main-content">',
  },
  // API routes (no Google Maps key in CI, so 500 is acceptable — just not 404)
  { path: "/api/aqi/", expectedStatus: [200, 500, 502] },
];

// B) Redirect tests (representative sample of 60+ WordPress redirects)
const redirectTests: RedirectTest[] = [
  // The slash-less /line (on posters, typed by hand) must only gain its
  // trailing slash, never go back to lin.ee: until 2026-10-18 next.config.js
  // sent both spellings to LINE, and Google Ads disapproved the sitelinks.
  { path: "/line", expectedStatus: 308, expectedLocation: "/line/" },
  // Trust-anchor aliases (trustAnchorRedirects in next.config.js). These
  // assert the STATUS, which redirectChainTests structurally cannot: that
  // runner follows the chain and checks only the landing path, so flipping
  // permanent:true -> false (308 -> 307) stays green while silently giving up
  // the link-equity consolidation these aliases exist for.
  { path: "/about/", expectedStatus: 308, expectedLocation: "/about-us/" },
  { path: "/contact/", expectedStatus: 308, expectedLocation: "/about-us/" },
  { path: "/privacy/", expectedStatus: 308, expectedLocation: "/privacy-policy/" },
  // Retired blog posts (RETIRED_BLOG_REDIRECTS in lib/blog-slugs.ts). Both
  // the WordPress root form and the /blog/ form must land on the section page
  // in ONE hop: the root form used to be caught by the generic LEGACY_BLOG_SLUGS
  // rule and would otherwise chain /x -> /blog/x/ -> /activities/. Status is
  // asserted for the same reason as the trust anchors above. While the
  // blog_posts rows are still published the page exists behind the redirect,
  // so a 200 here means the rule was deleted, not that the post came back.
  { path: "/blog/fun-activities-in-bangkok/", expectedStatus: 308, expectedLocation: "/activities/" },
  { path: "/fun-activities-in-bangkok/", expectedStatus: 308, expectedLocation: "/activities/" },
  { path: "/blog/fun-activities-in-bangkok-2/", expectedStatus: 308, expectedLocation: "/activities/" },
  // The -2 root form is the one a filter regression on that slug alone would
  // miss (review measured `slug !== 'fun-activities-in-bangkok'` GREEN
  // against the three entries above). All four generated rules are asserted.
  { path: "/fun-activities-in-bangkok-2/", expectedStatus: 308, expectedLocation: "/activities/" },
  // The locale forms must reach the LOCALISED page. Measured on prod before
  // these rules existed: /th/about/ 301'd to /about/ and would then continue
  // to a 200 ENGLISH /about-us/, even though /about-us/ is translated in all
  // four locales.
  { path: "/th/about/", expectedStatus: 308, expectedLocation: "/th/about-us/" },
  { path: "/ja/contact/", expectedStatus: 308, expectedLocation: "/ja/about-us/" },
  // ko is covered too: one probe per RULE is the right axis, but a locale
  // dropping /about-us from its registry is a per-LOCALE failure, and this
  // sample is the only place these rules are asserted.
  { path: "/ko/about/", expectedStatus: 308, expectedLocation: "/ko/about-us/" },
  // /privacy-policy/ is NOT a translated route, so this one correctly lands
  // on the unprefixed English page rather than /zh/privacy-policy/.
  // MAINTENANCE TRAP: config redirects run BEFORE middleware, so if
  // /privacy-policy ever gains locale entries in lib/translated-routes.ts,
  // that locale keeps landing on English and this assertion keeps it green.
  // Change the rule and this expectation together.
  { path: "/zh/privacy/", expectedStatus: 308, expectedLocation: "/privacy-policy/" },
  // Second-hand club sales are unlisted (unlistedPageRedirects in
  // next.config.js). 307, NOT 308: the move is deliberately temporary so the
  // page can be relisted, and a 308 would be cached by browsers. The listing,
  // a detail page and a two-segment path are asserted because the listing and
  // :path+ are separate rules; the id is a used_clubs_inventory row a customer
  // shared on 2026-11-27. Remove these three entries when relisting.
  { path: "/second-hand-golf-clubs-bangkok/", expectedStatus: 307, expectedLocation: "/golf-club-rental/" },
  { path: "/second-hand-golf-clubs-bangkok/7ca3ae10-6e49-4e0e-b13d-2b5bb33dc8ab/", expectedStatus: 307, expectedLocation: "/golf-club-rental/" },
  // Two segments: the rule is :path+, and a one-segment probe stays green if
  // it ever regresses to :id (deeper paths would 404 again).
  { path: "/second-hand-golf-clubs-bangkok/x/y/", expectedStatus: 307, expectedLocation: "/golf-club-rental/" },
  // Test with trailing slashes — trailingSlash:true causes a 308 hop first,
  // so we test the path that actually triggers the next.config.js redirect.
  // Next.js uses 308 for permanent: true redirects.
  // WordPress blog post → /blog/ prefix
  {
    path: "/bangkok-golf-centre-vs-lengolf/",
    expectedStatus: 308,
    expectedLocation: "/blog/bangkok-golf-centre-vs-lengolf/",
  },
  {
    path: "/topgolf-bangkok-vs-lengolf/",
    expectedStatus: 308,
    expectedLocation: "/blog/topgolf-bangkok-vs-lengolf/",
  },
  // Tag/category archives → /blog/
  { path: "/tag/bangkok/", expectedStatus: 308, expectedLocation: "/blog/" },
  { path: "/category/golf/", expectedStatus: 308, expectedLocation: "/blog/" },
  // Old pages
  { path: "/tournaments/", expectedStatus: 308, expectedLocation: "/events/" },
  // Location area taxonomy
  {
    path: "/location-area/chidlom/",
    expectedStatus: 308,
    expectedLocation: "/location/indoor-golf-chidlom/",
  },
  // Page type taxonomy
  {
    path: "/page-type/golf-lessons/",
    expectedStatus: 308,
    expectedLocation: "/lessons/",
  },
  // GSC 404 fixes
  {
    path: "/indoor-golf-ploenchit/",
    expectedStatus: 308,
    expectedLocation: "/location/indoor-golf-ploenchit/",
  },
  { path: "/lesson/", expectedStatus: 308, expectedLocation: "/lessons/" },
  {
    path: "/golf-lessons-ari/",
    expectedStatus: 308,
    expectedLocation: "/location/golf-lessons-ari/",
  },
  // GSC 404 fixes: root-level corporate-events pages -> /location/ prefix
  {
    path: "/corporate-events-thong-lo/",
    expectedStatus: 308,
    expectedLocation: "/location/corporate-events-thong-lo/",
  },
  {
    path: "/corporate-events-ratchadamri/",
    expectedStatus: 308,
    expectedLocation: "/location/corporate-events-ratchadamri/",
  },
  // GSC 404 fixes: content crawled under the wrong section prefix
  // (/faq/<guide-slug> and /guide/<faq-slug>) -> correct prefix
  {
    path: "/faq/what-to-wear-golf-thailand/",
    expectedStatus: 308,
    expectedLocation: "/guide/what-to-wear-golf-thailand/",
  },
  {
    path: "/guide/do-you-need-caddie-thailand-golf/",
    expectedStatus: 308,
    expectedLocation: "/faq/do-you-need-caddie-thailand-golf/",
  },
  // GSC 404 golf-near redirects (trailing slash required — trailingSlash:true fires 308 before middleware)
  {
    path: "/golf-near-thong-lo/",
    expectedStatus: 308,
    expectedLocation: "/location/golf-near-thong-lo/",
  },
  {
    path: "/golf-near-silom/",
    expectedStatus: 308,
    expectedLocation: "/location/golf-near-silom/",
  },
  {
    path: "/golf-near-sukhumvit/",
    expectedStatus: 308,
    expectedLocation: "/location/golf-near-sukhumvit/",
  },
  {
    path: "/golf-near-phaya-thai/",
    expectedStatus: 308,
    expectedLocation: "/location/golf-near-phaya-thai/",
  },
  {
    path: "/indoor-golf-thong-lo/",
    expectedStatus: 308,
    expectedLocation: "/location/indoor-golf-thong-lo/",
  },
  {
    path: "/corporate-events-asok/",
    expectedStatus: 308,
    expectedLocation: "/location/corporate-events-asok/",
  },
  {
    path: "/golf-near-ari/",
    expectedStatus: 308,
    expectedLocation: "/location/golf-near-ari/",
  },
  {
    path: "/golf-near-ekkamai/",
    expectedStatus: 308,
    expectedLocation: "/location/golf-near-ekkamai/",
  },
  // Re-regioned course redirect: Bangkok → Khao Yai
  {
    path: "/golf-courses/bangkok/life-privilege-country-club/",
    expectedStatus: 308,
    expectedLocation: "/golf-courses/khao-yai/life-privilege-country-club/",
  },
  // Re-regioned course redirect: Bangkok → Isan (Kumlung-Ake is in Loei).
  // The old URL was live and indexed, so this guards the SEO equity; the new
  // URL's 200 is asserted in routeTests.
  {
    path: "/golf-courses/bangkok/kumlung-ake-golf-course/",
    expectedStatus: 308,
    expectedLocation: "/golf-courses/isan/kumlung-ake-golf-course/",
  },
  {
    path: "/golf-courses/bangkok/toscana-valley-country-club/",
    expectedStatus: 308,
    expectedLocation: "/golf-courses/khao-yai/toscana-valley-country-club/",
  },
  {
    path: "/golf-courses/bangkok/nichigo-resort-country-club/",
    expectedStatus: 308,
    expectedLocation: "/golf-courses/kanchanaburi/nichigo-resort-country-club/",
  },
  // Duplicate-course merge (2026-08): suvarnabhumi-golf-country-club and
  // phoenix-gold-golf-country-club described the same 36-hole Nong Chok course.
  // The retired slug carried 1,792 impressions / 90d — the largest course page
  // on the site — so this 308 is load-bearing for real equity, not tidy-up.
  // Status is asserted explicitly: a drop to 307 would quietly stop
  // consolidating that equity while the landing path still looked right.
  {
    path: "/golf-courses/bangkok/suvarnabhumi-golf-country-club/",
    expectedStatus: 308,
    expectedLocation: "/golf-courses/bangkok/phoenix-gold-golf-country-club/",
  },
  // The OG-image child route is its own generateStaticParams route with
  // dynamicParams=false, so the page redirect above does NOT cover it. This
  // URL shape is the one the course page hand-builds as the GolfCourse JSON-LD
  // `image` (`${enUrl}opengraph-image/`), i.e. the one the retired page
  // published externally. The <meta og:image> is a DIFFERENT URL — Next emits
  // it locale-prefixed and content-hashed (/en/…/opengraph-image?<hash>) — and
  // no `source` targets it directly, because of the /en prefix rather than the
  // query. It is covered transitively all the same: localePrefix 'as-needed'
  // 307s /en/… to the unprefixed path, which the rule then 308s. See the
  // matching note in next.config.js; do not restate this as "uncovered".
  {
    path: "/golf-courses/bangkok/suvarnabhumi-golf-country-club/opengraph-image/",
    expectedStatus: 308,
    expectedLocation: "/golf-courses/bangkok/phoenix-gold-golf-country-club/opengraph-image/",
  },

  // Compare pairs retired by those two re-regions. The pair set is derived
  // from each region's top 3 and the route is dynamicParams=false, so without
  // these the URLs hard-404 — and they are in the sitemap.
  {
    path: "/golf-courses/compare/khao-yai/life-privilege-country-club-vs-rancho-charnvee-country-club/",
    expectedStatus: 308,
    expectedLocation: "/golf-courses/khao-yai/",
  },
  {
    path: "/golf-courses/compare/khao-yai/khao-yai-golf-club-vs-rancho-charnvee-country-club/",
    expectedStatus: 308,
    expectedLocation: "/golf-courses/khao-yai/",
  },
  {
    path: "/golf-courses/compare/kanchanaburi/blue-sapphire-golf-resort-vs-grand-prix-golf-club/",
    expectedStatus: 308,
    expectedLocation: "/golf-courses/kanchanaburi/",
  },
  {
    path: "/golf-courses/compare/kanchanaburi/blue-sapphire-golf-resort-vs-dragon-hills-golf-country-club/",
    expectedStatus: 308,
    expectedLocation: "/golf-courses/kanchanaburi/",
  },
  // Rental-page consolidation: rent-golf-clubs-bangkok → golf-course-club-rental
  // (was a duplicate; consolidated to fix self-cannibalisation in organic search)
  {
    path: "/rent-golf-clubs-bangkok/",
    expectedStatus: 308,
    expectedLocation: "/golf-course-club-rental/",
  },
  {
    path: "/th/rent-golf-clubs-bangkok/",
    expectedStatus: 308,
    expectedLocation: "/th/golf-course-club-rental/",
  },
  {
    path: "/ko/rent-golf-clubs-bangkok/",
    expectedStatus: 308,
    expectedLocation: "/ko/golf-course-club-rental/",
  },
  {
    path: "/ja/rent-golf-clubs-bangkok/",
    expectedStatus: 308,
    expectedLocation: "/ja/golf-course-club-rental/",
  },
  {
    path: "/zh/rent-golf-clubs-bangkok/",
    expectedStatus: 308,
    expectedLocation: "/zh/golf-course-club-rental/",
  },
  // Birthday-page consolidation: the /best/ listicle and the /activities/
  // page traded places for the same queries, so the listicle was retired
  // (retiredSeoPageRedirects in next.config.js). The locale rows are the
  // point: without them /th/best/... would reach the ENGLISH page in two
  // hops via the untranslated-locale 301 in middleware.ts, so each must land on its
  // own locale's twin in exactly one (from the trailing-slash form; the
  // no-slash form is covered by redirectChainTests below, which follows it).
  {
    path: "/best/best-birthday-party-venues-adults-bangkok/",
    expectedStatus: 308,
    expectedLocation: "/activities/birthday-party-venues-bangkok/",
  },
  {
    path: "/th/best/best-birthday-party-venues-adults-bangkok/",
    expectedStatus: 308,
    expectedLocation: "/th/activities/birthday-party-venues-bangkok/",
  },
  {
    path: "/ko/best/best-birthday-party-venues-adults-bangkok/",
    expectedStatus: 308,
    expectedLocation: "/ko/activities/birthday-party-venues-bangkok/",
  },
  {
    path: "/ja/best/best-birthday-party-venues-adults-bangkok/",
    expectedStatus: 308,
    expectedLocation: "/ja/activities/birthday-party-venues-bangkok/",
  },
  {
    path: "/zh/best/best-birthday-party-venues-adults-bangkok/",
    expectedStatus: 308,
    expectedLocation: "/zh/activities/birthday-party-venues-bangkok/",
  },
];

// B2) Slash-less inbound links must still land on the destination.
//
// Measured, not assumed. next.config.js registers BOTH slash variants of every
// redirect, on the stated theory that the no-slash entry avoids a 2-hop. It
// does not: with `trailingSlash: true`, Next's slash normalisation runs BEFORE
// the redirects table, so the no-slash SOURCE never matches. Probed against a
// live server:
//
//   /golf-courses/bangkok/kumlung-ake-golf-course
//     → 308 /golf-courses/bangkok/kumlung-ake-golf-course/   (normalisation)
//     → 308 /golf-courses/isan/kumlung-ake-golf-course/      (the redirect)
//
// i.e. still two hops. Be careful with the next sentence, because this comment
// asserted its OPPOSITE until 2026-08-30 and next.config.js had already
// measured the truth on prod twice: Next normalises the source PATTERN too
// (modifyRouteRegex appends an optional trailing slash), so a no-slash
// `source` matches BOTH spellings. The two forms are therefore the SAME rule
// and listing both is REDUNDANT — it is not the case that "the trailing-slash
// entry is the live one and the no-slash one is dead config".
//
// These assertions deliberately test the OUTCOME (follow to the end) rather
// than either hop, so they hold whichever way the dead entries are cleaned up,
// and they fail if someone deletes the trailing-slash entry believing the
// no-slash one covers both — the exact mistake the stale comment invites.
const redirectChainTests: { path: string; finalPath: string }[] = [
  {
    path: "/golf-courses/bangkok/kumlung-ake-golf-course",
    finalPath: "/golf-courses/isan/kumlung-ake-golf-course/",
  },
  {
    path: "/golf-courses/compare/khao-yai/khao-yai-golf-club-vs-rancho-charnvee-country-club",
    finalPath: "/golf-courses/khao-yai/",
  },
  // Trust-anchor aliases — see trustAnchorRedirects in next.config.js. Probed
  // in the no-slash form on purpose: that is the form an agent or a human
  // types, and it has to survive the trailingSlash normalisation hop before
  // the redirect table is consulted at all.
  { path: "/about", finalPath: "/about-us/" },
  { path: "/contact", finalPath: "/about-us/" },
  { path: "/privacy", finalPath: "/privacy-policy/" },
  // Retired SEO section page (retiredSeoPageRedirects): the no-slash root
  // form, and each locale followed to its FINAL page. The locale chains are
  // what prove the destination is still translated: if its registry line were
  // dropped, the first hop (redirectTests) would stay green while the chain
  // ended on the English page.
  {
    path: "/best/best-birthday-party-venues-adults-bangkok",
    finalPath: "/activities/birthday-party-venues-bangkok/",
  },
  ...(["th", "ko", "ja", "zh"] as const).map((l) => ({
    path: `/${l}/best/best-birthday-party-venues-adults-bangkok`,
    finalPath: `/${l}/activities/birthday-party-venues-bangkok/`,
  })),
];

// C) Critical external link checks
const linkTests: LinkTest[] = [
  { url: "https://booking.len.golf/", label: "Booking system" },
  { url: "https://lin.ee/uxQpIXn", label: "LINE link" },
  // Supabase Storage assets (spot-check)
  {
    url: "https://bisimqmtxjsptehhqpeg.supabase.co/storage/v1/object/public/website-assets/branding/logo.png",
    label: "Logo asset",
  },
  {
    url: "https://bisimqmtxjsptehhqpeg.supabase.co/storage/v1/object/public/website-assets/venue/venue-bar-01.jpg",
    label: "Venue image",
  },
];

// D) SEO sanity checks
const seoTests: SeoTest[] = [
  { path: "/", locale: "en" },
  { path: "/golf/", locale: "en" },
  { path: "/blog/", locale: "en" },
  { path: "/th/", locale: "th" },
  { path: "/th/golf/", locale: "th" },
  { path: "/ja/", locale: "ja" },
  { path: "/ja/golf/", locale: "ja" },
  { path: "/ja/lessons/", locale: "ja" },
  { path: "/ja/golf-course-club-rental/", locale: "ja" },
  { path: "/ko/", locale: "ko" },
  { path: "/ko/golf/", locale: "ko" },
  { path: "/ko/lessons/", locale: "ko" },
  { path: "/zh/", locale: "zh" },
  { path: "/zh/golf/", locale: "zh" },
  { path: "/zh/lessons/", locale: "zh" },
  { path: "/corporate-golf-packages/", locale: "en" },
  // One Bangkok. Asserts title, description, canonical, og:site_name and JSON-LD
  // render. Content is pinned only by the stable <main> shell in routeTests, since
  // the banner and metadata wording change on the opening date.
  { path: "/one-bangkok/", locale: "en" },
  { path: "/golf-in-thailand-guide/", locale: "en" },
  { path: "/guide/what-is-a-golf-simulator/", locale: "en" },
  { path: "/faq/can-i-rent-golf-clubs-in-bangkok/", locale: "en" },
  { path: "/faq/", locale: "en" },
  { path: "/th/faq/", locale: "th" },
  { path: "/menu/", locale: "en" },
  { path: "/th/menu/", locale: "th" },
  { path: "/ko/menu/", locale: "ko" },
  { path: "/ja/menu/", locale: "ja" },
  { path: "/zh/menu/", locale: "zh" },
  // Added with the openGraph inheritance fix. These are page families that
  // shipped with no og:type AND had no rendered assertion of any kind — six
  // of the thirteen broken pages were unreachable from this list, including
  // /about-us/, which the fix's own docblock names as a broken page.
  { path: "/about-us/", locale: "en" },
  { path: "/events/", locale: "en" },
  { path: "/golf-club-rental/", locale: "en" },
  { path: "/golf-course-club-rental/", locale: "en" },
  { path: "/golf-club-specs/", locale: "en" },
  { path: "/junior-golf-academy/", locale: "en" },
  { path: "/line/", locale: "en" },
  {
    path: "/th/line/",
    locale: "th",
    titleContains: {
      needle: "แอดไลน์",
      why:
        "The Thai LINE page reads its copy from data/line-page.ts, whose getter falls back to " +
        "ENGLISH for any locale but th. If the th block went missing or the page read the wrong " +
        "locale, /th/line/ would still 200 with lang=th, a canonical and the QR marker.",
    },
  },
  {
    path: "/th/junior-golf-academy/",
    locale: "th",
    titleContains: {
      needle: "เรียนกอล์ฟเด็ก",
      why:
        "The Thai Junior Academy page reads its copy from data/junior-academy.ts, whose getter " +
        "falls back to ENGLISH for a locale with no block. If the th block went missing or the " +
        "page read the wrong locale, /th/ would still 200 with lang=th and a canonical, and " +
        "every other check here would pass; only the Thai <title> shows it. The needle is the " +
        "query term in the TH metaTitle.",
    },
  },
  // /second-hand-golf-clubs-bangkok/ was here until 2026-11-28; it now 307s to
  // /golf-club-rental/ (unlistedPageRedirects in next.config.js, asserted in
  // redirectTests). Restore this entry when the page is relisted.
  // A blog POST, not the hub: /blog/[slug] and /guide/[slug] are the only
  // routes that emit og:type="article", so without one of them the
  // allowlist's article arm is never exercised by any real page.
  { path: "/blog/golf-simulator-in-bangkok/", locale: "en" },
  // A /location/ page. Until 2026-10-07 it was the ONLY route rendering a
  // third business node (the DB-sourced LocalBusiness from
  // location_pages.schema_markup), which is why the telephone cross-check
  // below loops over every node rather than taking the first. That node is
  // gone: the page now renders a WebPage (getLocationWebPageJsonLd) that
  // points at the layout's business by '@id', so today only the layout's
  // node carries a telephone here. The entry stays because section H pins
  // that WebPage shape on this URL, and the loop is kept for the next
  // multi-node route.
  //
  // And do not read the check as guarding display format: it parses
  // application/ld+json only. The 6 visible "096-668-2335" occurrences on this
  // page (header, CTA, footer) are correct human copy and are invisible to it.
  { path: "/location/golf-near-sathorn/", locale: "en" },
  // The first /golf-courses/<region>/<slug>/ URL in this section, and the only
  // entry anywhere in the suite that pins a specific <title> string.
  //
  // WHY A TITLE ASSERTION AT ALL. PR #120 (dda11dc) merged the duplicate
  // bangkok/suvarnabhumi-golf-country-club into this file and 308'd the retired
  // slug here. After that merge the slug, the H1 and the name all read "Phoenix
  // Gold Golf Bangkok", and getCourseDescription ALWAYS generates the EN
  // description — it never reads locales.en.meta_description — so the
  // parenthetical in the hand-written locales.en.title is the only carrier of
  // the former club name in the page's SERP METADATA: the <title>, and the
  // og:title derived from it. Per the GSC figures in that file's docblock
  // (marketing.gsc_query_daily, 90 days to 2026-08-30, NOT reproducible from
  // this tree and not to be re-quoted forward as a fact about a later window),
  // "suvarnabhumi golf and country club" is the one query that has ever
  // converted here.
  //
  // SCOPE THAT CLAIM CAREFULLY, because the first version of this comment said
  // "the last surviving carrier of the former club name ON THE PAGE" and that
  // is FALSE — caught by review, measured against rendered markup. The former
  // name also ships in visible body copy twice (prose.overview "later known as
  // Suvarnabhumi Golf & Country Club", prose.tips "older listings still use
  // …") and inside the GolfCourse JSON-LD description, which is prose.overview.
  // What the <title> uniquely holds is the SERP surface: the generated meta
  // description carries no former name (verified against the rendered page).
  // So deleting this string does not erase the term from the document. It
  // removes it from the SERP metadata — the highest-weighted surface, and the
  // one the snippet is built from. Not "the only surface matched against":
  // search engines match body copy too, and this page's body carries the term
  // twice. That weaker claim is the true one.
  //
  // WHY THIS PAGE AND NOT A GENERAL RULE. This is the argument the first draft
  // missed, and it is the strongest one. Nine of the 148 rendered EN titles
  // carry a parenthetical, but EIGHT of them carry it inside `course.name`,
  // which every branch of getCourseTitle interpolates — so for those eight the
  // parenthetical survives the package branch, the closed branch and the
  // generated fallback alike, and losing it takes a RENAME, which also moves
  // the H1, the region roster, /compare/, /near/ and the JSON-LD name. A loud
  // edit, not a silent one. phoenix-gold is the only course carrying its
  // parenthetical in the DISCARDABLE locales.en.title. So this is not one
  // instance of a class with unguarded siblings — on the EN corpus there is no
  // sibling. (There is one in the NON-EN corpus, and it is already broken:
  // /ja/golf-courses/hua-hin/pineapple-valley-golf-club/ renders （ホアヒン）
  // where th/ko/zh render their "formerly Banyan Golf Club" equivalent. Out of
  // scope here — it needs a ja translation decision and native QA — and named
  // in the PR's known gaps rather than silently fixed.)
  //
  // WHY IT NEEDED A *SMOKE* GUARD. Mutation-tested during the PR #120 review
  // and re-measured here: blanking locales.en.title drops the parenthetical
  // and every server-free check stays green. Derive that set rather than
  // trusting a number — earlier drafts of this comment said "ALL SEVEN" and
  // the lint job runs NINETEEN steps (18 runnable locally; validate:pr-rigor
  // reads the PR body from the event payload). The reason none of them catches
  // it: validate:course-slots is registry-scoped and this course is absent
  // from COURSE_DETAIL_I18N; validate:courses lints fees, rosters and the
  // package noun, never a required substring; validate:i18n reads the non-EN
  // catalogs. No routeTests or seoTests entry pinned this page either.
  //
  // BE HONEST ABOUT THE ALTERNATIVE, because the first draft said "section D
  // is the only place the assertion can live" and that is FALSE.
  // scripts/validate-courses.ts already imports getCourseTitle and calls it per
  // course in checkPackageNoun, server-free, in the fast lint job — a source
  // level variant of this assertion could live there and would catch both data
  // level deletions with ~90s feedback instead of a build plus a server. What
  // it could NOT do is prove the value still REACHES the rendered tag: if
  // generateMetadata stopped calling getCourseTitle, or the title template
  // mangled it, only a fetch notices. This is a claim about SERP metadata, so
  // it is asserted on the shipped metadata. Both would be better than one.
  //
  // SECOND-ORDER BENEFIT, stated as a side effect and not as the reason: this
  // is the first URL in seoTests under /golf-courses/. Before it, 13 of the 31
  // openGraph declarations under app/ were unreachable from this section, 8 of
  // them under /golf-courses/; after it, 12 and 7 (re-derived, not decremented
  // by hand). It closes one of those eight, not the gap.
  {
    path: "/golf-courses/bangkok/phoenix-gold-golf-country-club/",
    locale: "en",
    titleContains: {
      needle: "formerly Suvarnabhumi Golf & Country Club",
      why:
        "This page's <title> is the only carrier of the club's former name in its SERP " +
        "metadata, and per the GSC window in the course file's docblock that name is the " +
        "page's only converting query. See the comment above this entry for the evidence; " +
        "what you need in order to act is below. AT LEAST SIX edits delete this string, " +
        "and this guard catches all six because it asserts the rendered output rather " +
        "than a cause — so do not assume the two named here are what happened. The two " +
        "LIVE risks: (a) blanking locales.en.title, which falls through to the generated " +
        "'<name> — Green Fees & Guide'; and (b) setting fee_is_package, where " +
        "getCourseTitle's package branch fires on /green fee/i against the hand-written " +
        "title and returns '<name> — All-In Rates & Guide'. (b) is the one to expect: " +
        "this course sits in the open caddie-bundled-but-cart-extra owner ruling " +
        "(caddie 0, cart 600), so flagging it is a REAL trade, not a mistake — but it " +
        "costs this string. TO KEEP BOTH, give the course a hand-written EN title that " +
        "omits the words 'green fee': getCourseTitle honours such a title verbatim even " +
        "with the flag set (lib/course-seo.ts, the branch after the package guard; " +
        "verified by mutation). The other four causes, none of them named above: " +
        "operational_status 'permanently_closed'; a rewritten title that simply drops " +
        "the parenthetical; a title given the '— Green Fees, Course Guide & Golf Club " +
        "Rentals' suffix, which BOILERPLATE_TITLE then discards; and widening " +
        "BOILERPLATE_TITLE in lib/course-seo.ts — a cross-file edit nobody would make " +
        "with a Bangkok course file open. If the loss is deliberate, delete this " +
        "assertion and its REQUIRED_TITLE_ASSERTIONS entry in the same commit, with the " +
        "reason in the message.",
    },
  },
  // The four golf-course roundup families (plus the hub and a region hub,
  // below). Each page declares its own
  // `openGraph`, which REPLACES the parent segment's resolved one, hub card
  // included, so until each segment got an opengraph-image.tsx of its own they
  // shipped `twitter:card=summary_large_image` with no og:image and no
  // twitter:image (measured on prod 2026-09-24). REQUIRED_OWN_OG_CARDS pins
  // them. Both near/ variants, because the station and airport branches are two
  // separate `openGraph` declarations; the ja tier because it is the one family
  // that SSGs non-EN locales, and its card URL has to survive the untranslated-
  // route 301 to the English card. The compare pair is DERIVED (each region's
  // top 3 by popularityScore), so a course edit can retire it; if this entry
  // starts redirecting or 404ing, the page is gone, which needs a redirect in
  // next.config.js anyway. Swap in another live pair here and in the pin.
  // The hub and a region hub, which already had cards: pinned too, so every
  // golf-courses openGraph declaration is reachable from this section.
  { path: "/golf-courses/", locale: "en" },
  { path: "/golf-courses/bangkok/", locale: "en" },
  { path: "/golf-courses/under/1500-baht/", locale: "en" },
  { path: "/ja/golf-courses/under/1500-baht/", locale: "ja" },
  { path: "/golf-courses/near/asok/", locale: "en" },
  { path: "/golf-courses/near/suvarnabhumi-airport/", locale: "en" },
  { path: "/golf-courses/best-for/beginners/", locale: "en" },
  {
    path: "/golf-courses/compare/bangkok/royal-gems-golf-sports-club-vs-siam-country-club-bangkok/",
    locale: "en",
  },
];

/**
 * Anti-vacuity floor for section D. `seoTests` is a hand-maintained array
 * with no derivation behind it, so trimming or emptying it would print a
 * clean section having asserted nothing. CLAUDE.md requires "a minimum-input
 * floor with a real number, not `> 0`" for exactly this; sections L2, L3, L4,
 * L6, O and P all carry one and this section did not.
 *
 * SCOPE: this counts URLs and nothing else. Section D now has THREE floors —
 * see REQUIRED_TITLE_ASSERTIONS below for the one guarding the <title>
 * assertions, which this constant provably does not cover: deleting the
 * pinned entry and adding any other URL holds this count. Nor does it cover
 * the share-card assertions; see REQUIRED_OWN_OG_CARDS.
 */
// +1 on 2026-12-03: /one-bangkok/ added to seoTests.
// -1 on 2026-11-28: /second-hand-golf-clubs-bangkok/ left seoTests (unlisted,
// now a 307). Restore it with the seoTests entry.
const MIN_SEO_URLS = 47;

/**
 * Anti-vacuity for the `titleContains` assertions in `seoTests`. Two-sided by
 * design, in the idiom of EXPECTED_DECLARATIONS in validate-open-graph.ts:
 * weakening the guard has to be done in two places, which makes it a decision
 * rather than a slip.
 *
 * Each escalation below was found by mutation, and each one passed the guard
 * that preceded it:
 *
 *   - MIN_SEO_URLS alone does not cover this at all. It counts URLs, so
 *     deleting the phoenix-gold entry and adding any other URL in the same
 *     commit holds the count at 35 and the title assertion vanishes with
 *     section D green.
 *   - A COUNT of titleContains entries has the same hole one level down: swap
 *     the needle onto a different page.
 *   - Pinning the PATH alone still passes a needle BLANKED in place, because
 *     `includes("")` is true everywhere.
 *   - Pinning the path and requiring a non-blank needle still passes a needle
 *     WEAKENED in place. Measured: `needle: "Phoenix Gold"` goes green while
 *     the parenthetical is gone, because `course.name` is "Phoenix Gold Golf
 *     Bangkok" and EVERY getCourseTitle fallback interpolates it. That is the
 *     cheapest of the bypasses, so the needle STRING is pinned here too.
 *
 * KNOWN LIMIT, stated rather than implied: this pins what must be asserted, not
 * that the assertion is sufficient. A needle that is present but no longer
 * load-bearing (say the parenthetical is reworded and both sides updated
 * together) is a deliberate two-file edit and is out of scope by construction.
 */
const REQUIRED_TITLE_ASSERTIONS: { path: string; needle: string }[] = [
  {
    path: "/golf-courses/bangkok/phoenix-gold-golf-country-club/",
    needle: "formerly Suvarnabhumi Golf & Country Club",
  },
  { path: "/th/junior-golf-academy/", needle: "เรียนกอล์ฟเด็ก" },
  { path: "/th/line/", needle: "แอดไลน์" },
];

/**
 * ...and a floor on the floor. An emptied REQUIRED_TITLE_ASSERTIONS iterates
 * zero times and every check below passes while asserting nothing — the
 * empty-input vacuity path CLAUDE.md names explicitly, and the one shape the
 * two-sided pin above cannot catch on its own.
 */
const MIN_TITLE_ASSERTIONS = 3;

/**
 * Pages whose share card must be the opengraph-image.tsx in their OWN segment.
 * Section D applies the check to every seoTests entry under /golf-courses/,
 * and this list pins which entries those are, because a scope derived from
 * seoTests shrinks silently when an entry is deleted. Same idiom as
 * REQUIRED_TITLE_ASSERTIONS, with its own floor for the same reason.
 *
 * Why "own segment", not merely "has an og:image": the failure this guards is
 * a page whose `openGraph` replaced the parent's resolved object, card and
 * all. A check for ANY og:image would pass a page that fell back to the hub
 * card or to a hardcoded `images` argument, which is a different page's card.
 */
const REQUIRED_OWN_OG_CARDS: string[] = [
  "/golf-courses/",
  "/golf-courses/bangkok/",
  "/golf-courses/bangkok/phoenix-gold-golf-country-club/",
  "/golf-courses/under/1500-baht/",
  "/ja/golf-courses/under/1500-baht/",
  "/golf-courses/near/asok/",
  "/golf-courses/near/suvarnabhumi-airport/",
  "/golf-courses/best-for/beginners/",
  "/golf-courses/compare/bangkok/royal-gems-golf-sports-club-vs-siam-country-club-bangkok/",
];
const MIN_OWN_OG_CARDS = 9;

/** A seoTests path with its locale prefix removed (`/ja/x/` -> `/x/`). */
function stripLocalePrefix(path: string): string {
  return path.replace(/^\/(?:en|th|ja|ko|zh)(?=\/)/, "");
}

// E) Thai redirect tests (untranslated Thai routes → 301 to English)
interface ThaiRedirectTest {
  path: string;
  expectedLocation: string;
  label: string;
}

const thaiRedirectTests: ThaiRedirectTest[] = [
  {
    path: "/th/privacy-policy/",
    expectedLocation: "/privacy-policy/",
    label: "Untranslated privacy policy",
  },
  {
    path: "/th/terms-of-service/",
    expectedLocation: "/terms-of-service/",
    label: "Untranslated terms of service",
  },
  // /junior-golf-academy/ is EN + TH only (data/junior-academy.ts).
  { path: "/ja/junior-golf-academy/", expectedLocation: "/junior-golf-academy/", label: "Junior Academy, ja (EN + TH only)" },
  { path: "/ko/junior-golf-academy/", expectedLocation: "/junior-golf-academy/", label: "Junior Academy, ko (EN + TH only)" },
  { path: "/zh/junior-golf-academy/", expectedLocation: "/junior-golf-academy/", label: "Junior Academy, zh (EN + TH only)" },
  // /line/ is EN + TH only (data/line-page.ts).
  { path: "/ja/line/", expectedLocation: "/line/", label: "LINE page, ja (EN + TH only)" },
  { path: "/ko/line/", expectedLocation: "/line/", label: "LINE page, ko (EN + TH only)" },
  { path: "/zh/line/", expectedLocation: "/line/", label: "LINE page, zh (EN + TH only)" },
  // NOTE: the former "untranslated KO golf-courses hub must 301" test is gone
  // on purpose — the structural-parity batch added the GolfCourseHub namespace
  // to messages/{ko,zh}.json, so all four locales now serve the hub and no
  // untranslated locale remains to probe. Same reasoning as the removed
  // price-tier and TH-guide probes below. The hub URLs' 200s are asserted in
  // routeTests instead.
  // Regression guard — non-whitelisted /ja/, /ko/, /zh/ paths must still 301 to EN so the
  // middleware allowlist (lib/translated-routes.ts) continues to work. Particularly
  // important for ko/zh where the message files have populated (but English-stub)
  // namespaces that would render as mislabelled content without the allowlist.
  {
    path: "/ja/privacy-policy/",
    expectedLocation: "/privacy-policy/",
    label: "Untranslated JA privacy policy",
  },
  // Untranslated guide must still 301 to English. ja/ko/zh now have FULL guide
  // coverage, so the only locale with untranslated guides is th (the 8 guides
  // from PR #52 were never translated to Thai). These canaries must be guides
  // translated in ja/ko/zh but NOT th — if th ever gains them, pick others.
  // (golf-lessons-bangkok-coaches gained a th version, so this now uses
  // screen-golf-bangkok, still ja/ko/zh-only.)
  // NOTE: the former "untranslated TH guide must 301" probes are gone on
  // purpose — the TH catch-up batch translated the last 6 guides, so every
  // locale now has all 46 and no untranslated guide slug exists to probe.
  // The registry-consistency section (I) still guards allowlist ⇄ data in
  // both directions. (Same reasoning as the removed JA price-tier probe.)
  // Untranslated FAQ must still 301 to English. Only the 8 FAQ slugs in the
  // th.staticRoutes allowlist (lib/translated-routes.ts) may 200 under /th/faq/.
  // This canary is deliberately NOT one of those 8 — if it ever gains a TH
  // translation, pick another untranslated FAQ slug here instead of deleting
  // the guard (a previous batch went stale exactly this way).
  {
    // when-it-rains gained a TH translation in the catch-up batch; night-golf
    // is untranslated in every locale, so this guard stays valid for all four.
    path: "/th/faq/where-to-play-golf-at-night-in-bangkok/",
    expectedLocation: "/faq/where-to-play-golf-at-night-in-bangkok/",
    label:
      "Untranslated TH FAQ (only translated FAQ slugs may 200)",
  },
  // NOTE: the four "untranslated region hub must 301" probes (they used
  // koh-samui) are gone on purpose — the structural-parity batch translated
  // the last 9 regions, so all 14 in lib/golf-courses.ts REGIONS are
  // translated in all four locales and no untranslated region remains to
  // probe. Same reasoning as the removed price-tier and TH-guide probes.
  // Coverage did not shrink: section J still guards allowlist ⇄
  // REGION_HUB_I18N in both directions, section L3 fetches every registered
  // hub, and the near/best-for/compare canary below still proves the
  // middleware 301 works for genuinely EN-only /golf-courses/ sub-routes.
  // NOTE: the former "untranslated JA price tier must 301" test is gone on
  // purpose — every locale (th/ja/ko/zh) now has PRICE_TIER_I18N rows, so no
  // untranslated locale remains to probe. The price-tier registry-consistency
  // section still guards the allowlist ⇄ data-file sync in both directions.
  // Untranslated FAQ slugs must still 301 in the CJK locales. The registry
  // sections only compare allowlist ⇄ data; nothing else exercises the
  // middleware for /faq, so without these the allowlist could widen to an
  // untranslated slug and ship English content under a locale URL unnoticed.
  // (Replaces the price-tier negative probe removed above — every locale now
  // has price tiers, so no untranslated tier remains to test.)
  //
  // THE SLUG IS AN INVARIANT, NOT A CONSTANT — same trap as the
  // courseDetailHref negative assertion. These three probes used to point at
  // what-to-wear-to-indoor-golf-bar (ja), how-long-does-simulator-golf-take
  // (ko) and can-kids-play-golf-simulators (zh); the FAQ-completion batch
  // translated all three and every probe started 200ing. The fix is to
  // RE-ANCHOR, never to delete: dropping them leaves the /faq middleware
  // 301 with no negative coverage at all, so an allowlist that widened to an
  // untranslated slug would ship English under a locale URL unnoticed.
  //
  // where-to-play-golf-at-night-in-bangkok is the one FAQ untranslated in all
  // four locales, and deliberately so — it duplicates
  // where-play-golf-night-bangkok, which is canonical (2 inbound internal
  // links vs 0). If that duplicate is ever consolidated with a 301, or
  // translated, there is no untranslated FAQ left to probe and this block has
  // to go — say so in the commit rather than letting it silently 200.
  {
    path: "/ja/faq/where-to-play-golf-at-night-in-bangkok/",
    expectedLocation: "/faq/where-to-play-golf-at-night-in-bangkok/",
    label: "Untranslated JA FAQ (only translated slugs may 200)",
  },
  {
    path: "/ko/faq/where-to-play-golf-at-night-in-bangkok/",
    expectedLocation: "/faq/where-to-play-golf-at-night-in-bangkok/",
    label: "Untranslated KO FAQ (only translated slugs may 200)",
  },
  {
    path: "/zh/faq/where-to-play-golf-at-night-in-bangkok/",
    expectedLocation: "/faq/where-to-play-golf-at-night-in-bangkok/",
    label: "Untranslated ZH FAQ (only translated slugs may 200)",
  },
  // EN-only golf-course routes (near/best-for/compare) build no locale copies
  // (generateStaticParams emits locale: 'en' only) and have dynamicParams:false,
  // so the middleware 301 is the ONLY thing keeping their locale URLs from a
  // hard 404. This canary covers the mechanism for all three routes — if it
  // fails, the allowlist gained one of them without also emitting its params.
  {
    path: "/th/golf-courses/near/asok/",
    expectedLocation: "/golf-courses/near/asok/",
    label: "Untranslated TH near-station page (EN-only route must 301)",
  },
  // Course DETAIL pages build locale copies only for the triples in
  // COURSE_DETAIL_I18N (those triples are covered by section L2, which is
  // registry-derived, so this comment carries no count to go stale).
  // Every OTHER course detail must still 301 —
  // /th/golf-courses/bangkok/ 200s, but an untranslated 3-segment detail
  // below it may not. Canary for the [region]/[slug] locale restriction.
  //
  // INVARIANT, not a fixed slug: the canary course must be ABSENT from
  // COURSE_DETAIL_I18N. Re-check this when adding a translation batch —
  // alpine-golf-club was the canary until batch 3 registered it for th+ja,
  // which silently turned these two assertions from "must 301" into a
  // guaranteed CI failure. Do not pick a course you are about to translate.
  {
    path: "/th/golf-courses/bangkok/lakewood-country-club/",
    expectedLocation: "/golf-courses/bangkok/lakewood-country-club/",
    label: "Untranslated TH course detail (EN-only route must 301)",
  },
  {
    path: "/ja/golf-courses/bangkok/lakewood-country-club/",
    expectedLocation: "/golf-courses/bangkok/lakewood-country-club/",
    label: "Untranslated JA course detail (EN-only route must 301)",
  },
  // NOTE: the former "untranslated TH hotel-concierge page must 301" canary is
  // gone on purpose. It covered all four flat SEO families (/hotels, /cost,
  // /activities, /best) back when none of their prefixes were in
  // lib/translated-routes.ts. All four now ship in every locale, so there is
  // no untranslated page left in ANY of them to probe — the same reason the
  // price-tier and TH-guide probes above were removed.
  //
  // Coverage did not shrink. Section L5 asserts registry ⇄ data agreement in
  // BOTH directions for all four sections plus liveness of every registered
  // path, so an allowlist that widened past the data still fails. The
  // middleware-301 mechanism itself stays covered by the /faq, course-detail,
  // near-station and blog canaries below, all of which still have genuinely
  // untranslated targets.
  // Untranslated localized blog post must 301 to the English canonical — only
  // slugs in data/blog-translated-slugs.ts[locale] may 200 under /<locale>/blog/.
  // topgolf-bangkok-vs-lengolf is an EN-only post (never translated), so it is
  // the canary. Before the slug-accurate registry, the old coarse
  // '/blog/[slug]' pattern let these through to a 404 instead of redirecting;
  // pick another untranslated slug here if this one ever gains a translation.
  {
    path: "/ko/blog/topgolf-bangkok-vs-lengolf/",
    expectedLocation: "/blog/topgolf-bangkok-vs-lengolf/",
    label: "Untranslated KO blog post (only translated slugs may 200)",
  },
  {
    path: "/ja/blog/topgolf-bangkok-vs-lengolf/",
    expectedLocation: "/blog/topgolf-bangkok-vs-lengolf/",
    label: "Untranslated JA blog post (only translated slugs may 200)",
  },
  {
    path: "/ko/hotels/",
    expectedLocation: "/hotels/",
    label: "Untranslated KO hotels hub",
  },
  {
    path: "/ko/privacy-policy/",
    expectedLocation: "/privacy-policy/",
    label: "Untranslated KO privacy policy",
  },
  {
    path: "/zh/privacy-policy/",
    expectedLocation: "/privacy-policy/",
    label: "Untranslated ZH privacy policy",
  },
];

// F) Locale-cookie tests — English pages must work even with a NEXT_LOCALE
// cookie set (defaults to th; entries may override). Catches redirect loops
// and middleware bypass issues.
interface ThaiCookieTest {
  path: string;
  label: string;
  /** NEXT_LOCALE cookie value to send; defaults to "th". */
  cookie?: string;
}

const thaiCookieTests: ThaiCookieTest[] = [
  {
    path: "/blog/golf-lessons-in-bangkok/",
    label: "Blog post with Thai cookie",
  },
  {
    // Regression guard for the prod bug where a ko/ja cookie 307'd an
    // EN-only blog post to /<locale>/blog/<slug> → 404/500. The middleware
    // intl-redirect intercept must strip the cookie and serve the EN page,
    // because the slug is not in data/blog-translated-slugs.ts for that
    // locale. Must be an EN-only post (a translated one correctly 307s to
    // its /<locale>/ version).
    path: "/blog/topgolf-bangkok-vs-lengolf/",
    label: "EN-only blog post with KO cookie (no 404/redirect loop)",
    cookie: "ko",
  },
  {
    path: "/blog/topgolf-bangkok-vs-lengolf/",
    label: "EN-only blog post with JA cookie (no 404/redirect loop)",
    cookie: "ja",
  },
  { path: "/privacy-policy/", label: "Privacy policy with Thai cookie" },
  {
    path: "/golf-in-thailand-guide/",
    label: "Golf in Thailand guide with Thai cookie",
  },
  // NOTE: the former "guide (th-less) with Thai cookie" canary is gone on
  // purpose — every guide now has a TH translation, so no guide can stay
  // English under a th cookie. The FAQ canary below exercises the same
  // middleware path with a slug that remains untranslated everywhere.
  {
    // Must be an FAQ slug with NO th translation, so it stays English under a
    // th cookie (a th-translated FAQ correctly 307s to /th/ per next-intl
    // cookie behavior). when-it-rains gained a th version in the catch-up
    // batch; night-golf is untranslated in every locale.
    path: "/faq/where-to-play-golf-at-night-in-bangkok/",
    label: "FAQ page (th-less) with Thai cookie",
  },
  { path: "/hotels/", label: "Hotels hub with Thai cookie" },
  { path: "/activities/", label: "Activities hub with Thai cookie" },
];

// G) WordPress path 404 tests (prevent redirect regressions)
const notFoundTests: NotFoundTest[] = [
  { path: "/wp-admin/", label: "WordPress admin root" },
  { path: "/wp-admin/admin-ajax.php", label: "WordPress admin AJAX" },
  { path: "/wp-login.php", label: "WordPress login" },
  { path: "/xmlrpc.php", label: "WordPress XML-RPC" },
  { path: "/wp-json/", label: "WordPress JSON API root" },
  { path: "/wp-json/wp/v2/posts", label: "WordPress REST API endpoint" },
  { path: "/wp-includes/js/jquery/jquery.js", label: "WordPress includes" },
  // Golf course routes — unknown slugs must 404, not 500
  {
    path: "/golf-courses/bangkok/not-a-real-course/",
    label: "Golf course unknown slug → 404",
  },
  {
    path: "/golf-courses/not-a-real-region/",
    label: "Golf region unknown slug → 404",
  },
  // ISR dynamic routes: unknown params must 404, not 500. These 500'd on Vercel
  // before dynamicParams=false (an ISR page reaching notFound() on-demand).
  {
    path: "/location/not-a-real-location-xyz/",
    label: "Location unknown slug → 404 (not 500)",
  },
  {
    path: "/golf-courses/under/99999-baht/",
    label: "Golf price tier unknown → 404 (not 500)",
  },
  {
    path: "/golf-courses/near/not-a-real-station/",
    label: "Golf near-station unknown → 404 (not 500)",
  },
  {
    path: "/golf-courses/best-for/not-a-real-usecase/",
    label: "Golf best-for unknown → 404 (not 500)",
  },
];

// ── Runner ──────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;
const failures: string[] = [];

function pass(label: string) {
  passed++;
  console.log(`  \x1b[32m✓\x1b[0m ${label}`);
}

function fail(label: string, reason: string) {
  failed++;
  const msg = `${label} — ${reason}`;
  failures.push(msg);
  console.log(`  \x1b[31m✗\x1b[0m ${msg}`);
}

async function runRouteTests() {
  console.log("\n\x1b[1mA) Route tests\x1b[0m");
  for (const t of routeTests) {
    const label = `GET ${t.path}`;
    try {
      const res = await fetch(`${BASE}${t.path}`, { redirect: "follow" });
      const body = await res.text();

      // A redirected route test is a failure even when the destination is a
      // healthy 200: a locale route that 301s to English would otherwise
      // false-pass on the EN page's markup (observed against a server whose
      // route manifest predated newly registered locale slugs).
      const finalPath = new URL(res.url).pathname;
      if (finalPath !== t.path) {
        fail(
          label,
          `redirected to ${finalPath} — route tests must resolve directly`,
        );
        continue;
      }

      if (!t.expectedStatus.includes(res.status)) {
        fail(
          label,
          `expected ${t.expectedStatus.join("|")}, got ${res.status}`,
        );
        continue;
      }
      if (t.contentMarker && !body.includes(t.contentMarker)) {
        fail(label, `missing content marker: ${t.contentMarker}`);
        continue;
      }
      if (t.contentAbsent && body.includes(t.contentAbsent)) {
        fail(label, `unexpected content found: ${t.contentAbsent}`);
        continue;
      }
      pass(label);
    } catch (err) {
      fail(label, `fetch error: ${(err as Error).message}`);
    }
  }
}

async function runRedirectTests() {
  console.log("\n\x1b[1mB) Redirect tests\x1b[0m");
  for (const t of redirectTests) {
    const label = `${t.path} → ${t.expectedLocation}`;
    try {
      const res = await fetch(`${BASE}${t.path}`, { redirect: "manual" });
      const location = res.headers.get("location") || "";
      // Location can be absolute or relative — normalize to path
      let locationPath: string;
      try {
        locationPath = new URL(location).pathname;
      } catch {
        locationPath = location;
      }

      if (res.status !== t.expectedStatus) {
        fail(label, `expected ${t.expectedStatus}, got ${res.status}`);
        continue;
      }
      if (locationPath !== t.expectedLocation) {
        fail(
          label,
          `location: expected ${t.expectedLocation}, got ${locationPath}`,
        );
        continue;
      }
      pass(label);
    } catch (err) {
      fail(label, `fetch error: ${(err as Error).message}`);
    }
  }

  for (const t of redirectChainTests) {
    const label = `${t.path} (no trailing slash) ↠ ${t.finalPath}`;
    try {
      const res = await fetch(`${BASE}${t.path}`, { redirect: "follow" });
      const landed = new URL(res.url).pathname;
      if (res.status !== 200) {
        fail(label, `expected 200 at the end of the chain, got ${res.status}`);
      } else if (landed !== t.finalPath) {
        fail(
          label,
          `chain ended at ${landed}, expected ${t.finalPath} — a slash-less inbound link no longer reaches the destination. Check next.config.js: a no-slash source matches BOTH spellings (Next appends an optional trailing slash to the source pattern), so deleting the no-slash entry removes the rule outright rather than leaving its twin to cover it.`,
        );
      } else {
        pass(label);
      }
    } catch (err) {
      fail(label, `fetch error: ${(err as Error).message}`);
    }
  }
}

async function runLinkTests() {
  console.log("\n\x1b[1mC) Critical link checks\x1b[0m");
  for (const t of linkTests) {
    const label = `${t.label} (${t.url})`;
    try {
      const res = await fetch(t.url, {
        redirect: "follow",
        headers: { "User-Agent": "LENGOLF-SmokeTest/1.0" },
      });
      // Accept any 2xx or 3xx as "resolves" — we just need it to not be dead
      if (res.status >= 400) {
        fail(label, `status ${res.status}`);
        continue;
      }
      pass(label);
    } catch (err) {
      fail(label, `fetch error: ${(err as Error).message}`);
    }
  }
}

async function runSeoTests() {
  console.log("\n\x1b[1mD) SEO sanity checks\x1b[0m");
  if (seoTests.length < MIN_SEO_URLS) {
    fail(
      "D) seoTests corpus floor",
      `only ${seoTests.length} URL(s) in seoTests, expected at least ${MIN_SEO_URLS} — ` +
        `entries were removed, so a green section D below would be asserting less than ` +
        `it claims`,
    );
  }
  // The title-assertion floor. Checked before any fetch, so a network failure
  // cannot skip it, and `fail()` accumulates rather than throwing, so every arm
  // below reports independently.
  if (REQUIRED_TITLE_ASSERTIONS.length < MIN_TITLE_ASSERTIONS) {
    fail(
      "D) seoTests title-assertion floor",
      `REQUIRED_TITLE_ASSERTIONS holds ${REQUIRED_TITLE_ASSERTIONS.length} entr(ies), ` +
        `expected at least ${MIN_TITLE_ASSERTIONS} — an emptied list iterates zero times ` +
        `and every check below passes while asserting nothing`,
    );
  }
  for (const required of REQUIRED_TITLE_ASSERTIONS) {
    // `filter`, not `find`. `find` takes the FIRST match, so a duplicate entry
    // for the same path placed BEFORE the real one is read instead of it —
    // measured: a duplicate ahead of it false-reds, one after it goes green
    // with the assertion silently answered by the wrong object. A path in this
    // list must appear exactly once.
    const matches = seoTests.filter((t) => t.path === required.path);
    if (matches.length > 1) {
      fail(
        "D) seoTests title-assertion floor",
        `${required.path} appears ${matches.length} times in seoTests — the floor ` +
          `below resolves one of them and the others are unchecked; keep pinned ` +
          `paths unique`,
      );
    }
    const entry = matches[0];
    if (entry?.titleContains && !entry.titleContains.why.trim()) {
      // The design's premise is that needle and reason travel together, and
      // only the needle was enforced. A blank `why` leaves the failure message
      // as a bare string mismatch, which is precisely the state that gets a
      // pinned assertion deleted by the next person who trips it.
      fail(
        "D) seoTests title-assertion floor",
        `${required.path} has a blank titleContains.why — the needle survives but the ` +
          `reason a maintainer needs in order to act on the failure does not`,
      );
    }
    if (!entry) {
      fail(
        "D) seoTests title-assertion floor",
        `${required.path} is no longer in seoTests — its <title> assertion is gone, so a ` +
          `green section D below is asserting less than it claims`,
      );
    } else if (!entry.titleContains?.needle.trim()) {
      fail(
        "D) seoTests title-assertion floor",
        `${required.path} no longer carries a non-blank titleContains.needle — an empty ` +
          `needle passes includes() on every page, i.e. the assertion is vacuous`,
      );
    } else if (entry.titleContains.needle !== required.needle) {
      // The two-sided half. A needle weakened IN PLACE — e.g. to "Phoenix Gold",
      // which every getCourseTitle fallback still contains because it is part of
      // course.name — passes the non-blank check above and goes green while the
      // string this exists to protect is gone. Measured, not reasoned.
      fail(
        "D) seoTests title-assertion floor",
        `${required.path} asserts needle "${entry.titleContains.needle}" but ` +
          `REQUIRED_TITLE_ASSERTIONS pins "${required.needle}". If the change is ` +
          `deliberate, update both; if not, this is the assertion being weakened in ` +
          `place, which no other check here would catch`,
      );
    }
  }
  let titleNeedlesJudged = 0;

  // The share-card pin: same shape as the title pin above.
  if (REQUIRED_OWN_OG_CARDS.length < MIN_OWN_OG_CARDS) {
    fail(
      "D) seoTests share-card floor",
      `REQUIRED_OWN_OG_CARDS holds ${REQUIRED_OWN_OG_CARDS.length} entr(ies), expected at ` +
        `least ${MIN_OWN_OG_CARDS} — an emptied list iterates zero times and passes`,
    );
  }
  for (const required of REQUIRED_OWN_OG_CARDS) {
    if (!stripLocalePrefix(required).startsWith("/golf-courses/")) {
      fail(
        "D) seoTests share-card floor",
        `${required} is pinned but outside /golf-courses/, where the check never runs`,
      );
    }
    const n = seoTests.filter((t) => t.path === required).length;
    if (n !== 1) {
      fail(
        "D) seoTests share-card floor",
        `${required} appears ${n} time(s) in seoTests, expected exactly 1 — its share-card ` +
          `assertion is gone or duplicated`,
      );
    }
  }
  // A duplicate pin keeps the length at the floor while a real entry goes
  // unpinned (measured: pin one path twice, then re-point the other's seoTests
  // entry outside /golf-courses/, and every check above stays green).
  if (new Set(REQUIRED_OWN_OG_CARDS).size !== REQUIRED_OWN_OG_CARDS.length) {
    fail("D) seoTests share-card floor", "REQUIRED_OWN_OG_CARDS lists a path twice");
  }
  const ownOgCardScope = seoTests.filter((t) =>
    stripLocalePrefix(t.path).startsWith("/golf-courses/"),
  );
  let ownOgCardsJudged = 0;

  for (const t of seoTests) {
    const label = `SEO ${t.path}`;
    try {
      const res = await fetch(`${BASE}${t.path}`, { redirect: "follow" });
      const body = await res.text();
      const issues: string[] = [];
      // Set at the END of the share-card block, counted where the entry's
      // verdict is REPORTED (below), so a skip anywhere between the checks and
      // the report cannot keep the count.
      let ownOgCardChecked = false;

      // <html lang="..."> matches expected locale
      const langMatch = body.match(/<html[^>]*\slang="([^"]*)"/);
      if (!langMatch) {
        issues.push("missing <html lang>");
      } else if (langMatch[1] !== t.locale) {
        issues.push(`lang="${langMatch[1]}", expected "${t.locale}"`);
      }
      // <title> exists and is non-empty, no "undefined" or "404"
      const titleMatch = body.match(/<title>([^<]*)<\/title>/);
      if (!titleMatch || !titleMatch[1].trim()) {
        issues.push("missing or empty <title>");
      } else if (/undefined|404|Page Not Found/i.test(titleMatch[1])) {
        issues.push(`bad title: "${titleMatch[1]}"`);
      } else if (t.titleContains) {
        // Entity-decoded before comparing: React escapes "&" in text, so a
        // course title carrying an ampersand renders as "Golf &amp; Country
        // Club" and comparing against the raw markup would false-fail on
        // correct output. The needle is written the way a human reads it.
        const renderedTitle = decodeEntities(titleMatch[1]);
        if (!renderedTitle.includes(t.titleContains.needle)) {
          issues.push(
            `<title> no longer contains "${t.titleContains.needle}" — got ` +
              `"${renderedTitle}". ${t.titleContains.why}`,
          );
        }
        // Counted where the comparison actually HAPPENS, not where the entry is
        // read — the L6 idiom from #122. Neither floor above can see a SKIPPED
        // assertion: measured, `} else if (false && t.titleContains) {` ran zero
        // comparisons and printed a byte-identical green section, because
        // REQUIRED_TITLE_ASSERTIONS inspects the DATA and never whether the
        // check ran. The equality after the loop is what closes that.
        titleNeedlesJudged++;
      }

      // The pinned URL must be the URL asserted. This loop fetches with
      // `redirect: "follow"`, so an entry pointing at a slug that 308s asserts
      // the needle on the DESTINATION while claiming to cover the source —
      // measured: pointing this entry at the retired
      // /golf-courses/bangkok/suvarnabhumi-golf-country-club/ (which 308s here)
      // went green. Bounded damage, since the needle must still appear
      // somewhere, but it can assert about the wrong URL. Section A carries the
      // same guard at its own fetch. Scoped to titleContains entries on
      // purpose: the other 34 entries have followed redirects since they were
      // written, and silently changing that is a different PR.
      if (t.titleContains && res.redirected) {
        issues.push(
          `redirected to ${res.url} — a pinned-title entry must resolve directly, ` +
            `or it asserts its needle against a different page than the one it names`,
        );
      }

      // <meta name="description"> exists
      if (!body.includes('name="description"')) {
        issues.push("missing meta description");
      }

      // canonical link exists with www.len.golf
      const canonicalMatch = body.match(
        /<link[^>]*rel="canonical"[^>]*href="([^"]*)"/,
      );
      if (!canonicalMatch) {
        issues.push("missing canonical link");
      } else if (!canonicalMatch[1].includes("www.len.golf")) {
        issues.push(`canonical not using www.len.golf: ${canonicalMatch[1]}`);
      }

      // JSON-LD exists
      if (!body.includes("application/ld+json")) {
        issues.push("missing JSON-LD");
      }

      // og:type and og:site_name. Next merges metadata per KEY, so any route
      // segment that declares its own `openGraph` REPLACES the root layout's
      // resolved object instead of extending it — silently dropping the
      // site-wide `type` and `siteName`. All 30 page-level blocks shipped
      // with no og:site_name, and the 13 that did not restate `type`
      // themselves shipped with no og:type either (homepage, /golf/,
      // /lessons/, /events/, /about-us/, /menu/, /blog/ …).
      // lib/open-graph.ts#siteOpenGraph is the fix; this is the guard.
      //
      // These read <script>-STRIPPED markup, matching section M's convention:
      // NextIntlClientProvider is handed the whole locale catalog, so an
      // un-stripped body would let a string that never renders satisfy the
      // check. The JSON-LD parse below deliberately uses the FULL body,
      // because that node lives inside a <script> tag.
      // Scoped to <head> FIRST, then script-stripped. og: meta tags only ever
      // live in head, and bounding the search there means nothing in <body>
      // can affect this check: not the RSC flight payload (which mirrors the
      // head and duplicated og:type), and not a malformed <script> further
      // down. That matters because the strip is a text split, and an unclosed
      // or self-closing <script> makes it discard everything after — and the
      // og tags are always downstream of the first <script> in real markup, so
      // a mis-strip is a FALSE FAILURE, not a false pass.
      //
      // Unreachable today, but be precise about why: React escapes `<` in
      // text and attributes, and of the 85 dangerouslySetInnerHTML sites in
      // tracked source, 85 are JSON.stringify'd JSON-LD or DOMPurify-sanitised
      // post content. The 86th is the GTM bootstrap in app/[locale]/layout.tsx
      // — the ONLY such site inside <head>, i.e. the region this now bounds to
      // — and it is safe because its __html contains 'script' but never
      // `<script`, and strategy="lazyOnload" keeps it out of the SSR'd head.
      // Note also that JSON.stringify does NOT escape `<`, and
      // location/[slug]/page.tsx stringifies arbitrary DB JSON into a script;
      // that path is <body>-only, which is exactly what bounding removes.
      // Bounding to <head> shrinks the risk surface; it does not eliminate the
      // class, since 16 head scripts still precede the og tags.
      // ORDER IS LOAD-BEARING, and the first version had it backwards. Finding
      // "</head>" first meant a head <script> whose STRING contained "</head>"
      // truncated the bound to that point, and all five checks false-failed on
      // a correct page. Strip scripts first, then bound: the strip removes the
      // only construct that can carry a fake terminator.
      //
      // HTML comments go too. A commented-out
      // <!-- <meta name="twitter:card" ...> --> satisfied every one of these
      // checks, which is a false PASS — the one direction the rest of this
      // section is careful to avoid.
      const stripped = body
        .split("<script")
        .map((chunk, i) => {
          if (i === 0) return chunk;
          const end = chunk.indexOf("</script>");
          return end === -1 ? "" : chunk.slice(end + "</script>".length);
        })
        .join("")
        .split("<!--")
        .map((chunk, i) => {
          if (i === 0) return chunk;
          const end = chunk.indexOf("-->");
          return end === -1 ? "" : chunk.slice(end + "-->".length);
        })
        .join("");
      // If a stripped construct STRADDLES the boundary it can take the real
      // </head> with it; headEnd is then -1 and the fallback hands these
      // assertions the whole document, so a <body> tag could satisfy them.
      // Unreachable on this app's markup (no literal "<!--" anywhere under
      // app/ components/ lib/ data/, React escapes "<", and nine live pages
      // across every section-D shape produce byte-identical output under the
      // old and new orderings) — recorded because the comment above used to
      // claim flatly that nothing in <body> can affect this check, which is
      // now conditional.
      const headEnd = stripped.indexOf("</head>");
      const visible = headEnd === -1 ? stripped : stripped.slice(0, headEnd);
      const ogTag = (prop: string): string | null => {
        const tag = visible.match(new RegExp(`<meta[^>]*property="og:${prop}"[^>]*>`));
        if (!tag) return null;
        const content = tag[0].match(/content="([^"]*)"/);
        return content ? content[1] : "";
      };
      const ogType = ogTag("type");
      if (ogType === null) {
        issues.push("missing og:type");
      } else if (!["website", "article"].includes(ogType)) {
        issues.push(`unexpected og:type: "${ogType}"`);
      }
      if (!ogTag("site_name")) {
        issues.push("missing og:site_name");
      }

      // og:title carries the same needle, for the entries that pin one. The
      // `why` text asserts the <title> assertion covers "the og:title derived
      // from it" — and that derivation is real (this route passes ONE `title`
      // const to both `title` and `siteOpenGraph({ title })`) but it holds by
      // shared source, not by construction. Nothing in the suite asserted
      // og:title at all before this. One extra check on a fetch already being
      // made turns the claim into something the gate proves.
      if (t.titleContains && titleMatch) {
        const ogTitle = ogTag("title");
        if (ogTitle === null) {
          issues.push("missing og:title");
        } else if (!decodeEntities(ogTitle).includes(t.titleContains.needle)) {
          issues.push(
            `og:title no longer contains "${t.titleContains.needle}" — got ` +
              `"${decodeEntities(ogTitle)}". The <title> and og:title come from one ` +
              `source on this route, so they should fail together; only one failing ` +
              `means that shared derivation broke`,
          );
        }
      }

      // twitter:card, asserted on the RENDERED tag. This replaces the static
      // twitter/icons tripwire in validate:open-graph, which tried to predict
      // Next's resolution from source. Two of its three shapes were wrong,
      // and the third was RIGHT — say so, because an earlier version of this
      // comment wrote it off as "wrong in both directions":
      //   - FALSE RED on `twitter: { title, images }`. Next resolves
      //     `card = card || (images?.length ? 'summary_large_image' :
      //     'summary')`, so a page supplying images lands on the layout's
      //     exact value and nothing drops.
      //   - TRUE RED on `twitter: { title }` with no images: that resolves
      //     to `summary` permanently. Dropping the source rule gave up a real
      //     check on every file it audited (36 at the time).
      //   - FALSE GREEN on `icons: { icon }`, which dropped the layout's
      //     `apple` because the rule modelled one field per key.
      //
      // The layout is the SOLE supplier of `card` site-wide, so checking the
      // resolved output here is complete coverage of the SUPPLIER. It is NOT
      // complete coverage of a future page-level `twitter` declaration: 6 of
      // the 31 openGraph declarations are unreachable from any URL in this
      // section, none under /golf-courses/: activities, best, cost, hotels,
      // the second-hand listing and second-hand-club detail. (The listing
      // joined on 2026-11-28 when its seoTests entry left with the unlisting
      // 307; it goes back to 5 on relist. Was 12 and 7 until the share-card entries
      // made the hub, a region hub and under/near/best-for/compare reachable,
      // near/ counting twice for its station and airport branches; was 13 and 8 before the
      // phoenix-gold entry made the course-detail route reachable. Both
      // re-derived, not decremented by hand. That entry's own comment warns
      // about this sentence, so it was updated in the same commit — this was
      // the FIFTH site.) This was
      // the FOURTH site of that sentence, and the two commits that "fixed the
      // remaining sites" both edited this file without touching it. Grep the
      // claim, not the diff. A meta-name lookup, not property= — Twitter/X
      // tags are `name="twitter:card"`.
      // Matched the same way ogTag() does — whole tag first, then content —
      // so attribute order cannot matter. The first version required
      // name-before-content, an avoidable divergence from the idiom beside it.
      const cardTag = visible.match(/<meta[^>]*name="twitter:card"[^>]*>/);
      const cardValue = cardTag ? cardTag[0].match(/content="([^"]*)"/) : null;
      if (!cardTag) {
        issues.push("missing twitter:card");
      } else if (!cardValue || cardValue[1] !== "summary_large_image") {
        issues.push(
          `twitter:card degraded to "${cardValue ? cardValue[1] : ""}" — the layout supplies summary_large_image`,
        );
      }

      // Both icon links, for the same reason and to close the gap the static
      // rule got backwards: the layout's `icons` sets `icon` AND `apple`, but
      // the source-level rule modelled one field per key, so a page writing
      // `icons: { icon }` passed while silently dropping `apple`. Asserting
      // the rendered links needs no model of how many fields there are.
      for (const rel_ of ["icon", "apple-touch-icon"]) {
        if (!visible.match(new RegExp(`<link[^>]*rel="${rel_}"[^>]*>`))) {
          issues.push(`missing <link rel="${rel_}">`);
        }
      }

      // The share card, for /golf-courses/ pages: og:image must be the card in
      // this page's OWN segment, twitter:image must match it, and the URL must
      // serve a PNG after redirects. The layout's twitter:card is
      // summary_large_image everywhere, so a page with no image here still
      // advertises a large card; that shipped on the four roundup families
      // until each segment got an opengraph-image.tsx.
      if (stripLocalePrefix(t.path).startsWith("/golf-courses/")) {
        const ogImage = ogTag("image");
        const twTag = visible.match(/<meta[^>]*name="twitter:image"[^>]*>/);
        const twImage = twTag ? (twTag[0].match(/content="([^"]*)"/)?.[1] ?? "") : null;
        const want = `${stripLocalePrefix(t.path)}opengraph-image`;
        if (res.redirected) {
          // Otherwise a pinned page that starts redirecting fails below as
          // "another page's image", which names the wrong cause.
          issues.push(
            `redirected to ${res.url} — a share-card entry must resolve directly, or it ` +
              `asserts the destination's card`,
          );
        }
        if (!ogImage) {
          issues.push(
            `no og:image — a page-level openGraph replaces the parent's card, so this ` +
              `segment needs its own opengraph-image.tsx`,
          );
        } else {
          const card = new URL(decodeEntities(ogImage), BASE);
          if (stripLocalePrefix(card.pathname) !== want) {
            issues.push(
              `og:image is ${card.pathname}, not this page's own card (${want}) — it is ` +
                `inheriting or hardcoding another page's image`,
            );
          }
          if (twImage !== ogImage) {
            issues.push(`twitter:image "${twImage ?? "(missing)"}" does not match og:image`);
          }
          // The declared metadata must describe what is served: a card file
          // exporting the wrong contentType or size otherwise ships a PNG
          // labelled image/jpeg, or dimensions a platform crops by.
          const declaredType = ogTag("image:type");
          if (declaredType !== "image/png") {
            issues.push(`og:image:type is "${declaredType ?? "(missing)"}", expected image/png`);
          }
          if (ogTag("image:width") !== "1200" || ogTag("image:height") !== "630") {
            issues.push(
              `og:image size is ${ogTag("image:width")}x${ogTag("image:height")}, expected 1200x630`,
            );
          }
          // Fetched against BASE: the tag's host is SITE_URL (production). Its
          // own try, so a throw here reports alongside the verdicts above
          // instead of replacing them with the page's "fetch error".
          try {
            const cardRes = await fetch(`${BASE}${card.pathname}${card.search}`, {
              redirect: "follow",
            });
            const type = cardRes.headers.get("content-type") ?? "";
            await cardRes.arrayBuffer();
            if (cardRes.status !== 200 || !type.startsWith("image/png")) {
              issues.push(
                `og:image ${card.pathname} served ${cardRes.status} ${type} after redirects, ` +
                  `expected 200 image/png`,
              );
            }
            // Where the redirects END, not only that they end on a PNG: the ja
            // tier card legitimately 301s to the EN card, so following is
            // required, and a redirect to some other card would otherwise pass.
            const landed = new URL(cardRes.url).pathname;
            if (stripLocalePrefix(landed).replace(/\/$/, "") !== want) {
              issues.push(`og:image ${card.pathname} redirected to ${landed}, not this page's card`);
            }
          } catch (err) {
            issues.push(`og:image ${card.pathname} fetch error: ${(err as Error).message}`);
          }
        }
        ownOgCardChecked = true;
      }

      // The WebSite node's publisher Organization is read for entity
      // resolution, and it shipped with name/url/logo/sameAs — nothing to
      // verify the business against or contact it by. The LOCALE layout
      // (app/[locale]/layout.tsx, not the bare app/layout.tsx passthrough)
      // emits this node unconditionally, and every page.tsx in the repo lives
      // under it, so a miss here is never vacuous.
      const ldNodes = body
        .split("<script")
        .filter((chunk) => chunk.includes("application/ld+json"))
        .map((chunk) => {
          const start = chunk.indexOf(">") + 1;
          const end = chunk.indexOf("</script>");
          if (start <= 0 || end < start) return null;
          try {
            return JSON.parse(chunk.slice(start, end));
          } catch {
            return null;
          }
        })
        .filter((node) => node !== null);
      // Membership, not equality — `@type` may be an array, and applying that
      // to only one of the two lookups in this block was an inconsistency.
      const hasType = (node: Record<string, unknown>, t: string): boolean => {
        const v = node["@type"];
        return Array.isArray(v) ? v.includes(t) : v === t;
      };
      const websiteLd = ldNodes.find((node) => hasType(node, "WebSite"));
      if (!websiteLd) {
        issues.push("no parseable WebSite JSON-LD node");
      } else {
        const pub = websiteLd.publisher;
        if (!pub) {
          issues.push("WebSite JSON-LD has no publisher");
        } else {
          if (!pub.address?.streetAddress) {
            issues.push("WebSite publisher missing address.streetAddress");
          }
          // sameAs must carry all three official accounts. LINE is the
          // channel the site names FIRST in every locale, and it was absent
          // from the structured data entirely until this change -- so without
          // an assertion the one behavioural change in that commit had zero
          // coverage and could be reverted silently.
          //
          // Pinned to page.line.me, NOT the lin.ee CTA shortlink: sameAs is an
          // identity claim and the shortlink is rotatable (reissuing it is
          // routine in LINE OA Manager). If that ever legitimately changes,
          // move SOCIAL_LINKS.lineProfile and this assertion together.
          const sameAs: unknown = pub.sameAs;
          const sameAsList = Array.isArray(sameAs) ? sameAs.map(String) : [];
          for (const host of ["facebook.com", "instagram.com", "page.line.me"]) {
            if (!sameAsList.some((u) => u.includes(host))) {
              issues.push(
                `WebSite publisher sameAs is missing ${host}: ${JSON.stringify(sameAs)}`,
              );
            }
          }
          // contactPoint is an ARRAY of two nodes, split by channel: phone
          // (en/th) and email (en/th/ja/ko/zh). Normalised here rather than
          // indexed, so the assertions below survive a re-split without
          // silently reading `undefined` off an array — which is exactly what
          // `pub.contactPoint?.email` did the moment the split landed, i.e. it
          // would have gone green while asserting nothing.
          const contactPoints: Record<string, unknown>[] = Array.isArray(
            pub.contactPoint,
          )
            ? pub.contactPoint
            : pub.contactPoint
              ? [pub.contactPoint]
              : [];
          // EVERY email-bearing node, not the first -- symmetric with the
          // phone loop below. A `.find()` here passes green if a second,
          // narrower email node is ever added beside a correct one.
          const emailPoints = contactPoints.filter((c) => c.email);
          if (emailPoints.length === 0) {
            issues.push("WebSite publisher has no contactPoint carrying an email");
          } else {
            // The email channel must advertise all five site locales.
            // CourseClubRentalFaq.a11 ships as FAQPage JSON-LD on the same
            // rendered page and names EMAIL as a channel answering in the
            // reader's OWN language, in every catalog. Be precise: only en and
            // th name all three of Korean/Japanese/Chinese; ja, ko and zh each
            // promise only their own. Same union, so the five-locale claim
            // holds -- but do not restate the stronger version, which is the
            // one this split exists to retract. Listing only en+th here
            // contradicted the site's own structured data on the same page.
            for (const emailPoint of emailPoints) {
            const langs = emailPoint.availableLanguage;
            const missing = ["en", "th", "ja", "ko", "zh"].filter(
              (l) => !(Array.isArray(langs) && langs.includes(l)),
            );
            if (missing.length > 0) {
              issues.push(
                Array.isArray(langs)
                  ? `email contactPoint.availableLanguage is missing ${missing.join("/")}: ${JSON.stringify(langs)}`
                  : `email contactPoint.availableLanguage is not an array: ${JSON.stringify(langs)}`,
              );
            }
            }
          }
          // The PHONE channel must NOT claim ja/ko/zh. Nothing affirmatively
          // promises phone support in those languages and the two explicit
          // statements (CourseClubRentalFaq.a11, data/faq-hub.ts ctaSubtitle)
          // both route them to LINE/email -- but see the docblock on
          // getContactPointJsonLd: CourseClubRental.contactLanguageNote renders
          // a channel-agnostic "supported" line directly UNDER the phone row in
          // ja/ko/zh, so this encodes a best-supported reading of contradictory
          // copy, not a settled fact. If the owner rules that phone support in
          // those languages is real, widen the node and this assertion TOGETHER.
          // This is the matched half of
          // the check above: without it, "fixing" the languages by widening
          // every contactPoint would pass while inventing phone support in five
          // languages.
          // EVERY telephone-bearing point is checked, not the first. `.find()`
          // here was self-disarming in the same shape this file fixes two
          // blocks below: a pair like [{telephone, en, th}, {telephone,
          // email, ...5}] satisfied both the email arm and this one while
          // advertising five-language phone support on the second node.
          const phonePoints = contactPoints.filter((c) => c.telephone);
          if (phonePoints.length === 0) {
            issues.push("WebSite publisher has no contactPoint carrying a telephone");
          }
          for (const p of phonePoints) {
            const plangs = p.availableLanguage;
            const overclaimed = ["ja", "ko", "zh"].filter(
              (l) => Array.isArray(plangs) && plangs.includes(l),
            );
            if (overclaimed.length > 0) {
              issues.push(
                `phone contactPoint overclaims ${overclaimed.join("/")} telephone support: ${JSON.stringify(plangs)}`,
              );
            }
          }
          // Assert the SHAPE, not truthiness. PHONE_E164 in lib/constants.ts is
          // DERIVED ("+66" + phoneRaw minus its leading zero), so a change to
          // phoneRaw's format silently yields "+66+66…" or "+6666…" — both
          // truthy, both invalid E.164, and both would sail past a
          // presence-only check.
          //
          // Checked on EVERY phone node. This read `phonePoints[0]` while the
          // comment above claimed every point was checked -- true of the
          // availableLanguage loop, false two lines later. Measured: a second
          // phone node holding 'BROKEN', or reverted to the local format,
          // passed GREEN. Not reachable today (exactly one telephone-bearing
          // node ships) but it is the self-disarming shape this repo keeps
          // re-learning, and the guard's own comment overstated its coverage.
          for (const pp of phonePoints) {
          const tel: unknown = pp.telephone;
          const isThaiE164 =
            typeof tel === "string" &&
            tel.startsWith("+66") &&
            tel.length === 12 &&
            [...tel.slice(3)].every((ch) => ch >= "0" && ch <= "9");
          if (!isThaiE164) {
            issues.push(
              `WebSite publisher contactPoint.telephone is not Thai E.164: ${String(tel)}`,
            );
          }
          }
          // ...and every phone node must agree with the others. Shape-checking
          // each one individually would still pass a pair that each held a
          // DIFFERENT valid E.164 number, which is the same two-spellings
          // defect one level down.
          const telSet = new Set(phonePoints.map((p) => String(p.telephone)));
          if (telSet.size > 1) {
            issues.push(
              `contactPoint nodes disagree on telephone: ${JSON.stringify([...telSet])}`,
            );
          }
          const tel: unknown = phonePoints[0]?.telephone;
          // EVERY business node on the page that states a telephone must
          // agree with the contactPoint. Reverting
          // getLocalBusinessJsonLd().telephone to the local format restores
          // the exact two-spellings-of-one-number defect the E.164 change
          // removed, and nothing else in the suite would notice.
          //
          // Checked across ALL such nodes, not the first one found. A `.find()`
          // is document-order dependent, and the order is not stable in a way
          // worth relying on: the layout emits its EntertainmentBusiness at
          // the top of <body>, but getAggregateRatingJsonLd() emits a SECOND,
          // telephone-less EntertainmentBusiness on / and /about-us/, and
          // /location/<slug>/ pages rendered a THIRD node (the DB-sourced
          // LocalBusiness, replaced 2026-10-07 by a WebPage) which a
          // first-match check would never have compared. Nodes with no telephone
          // are skipped rather than failed, because the rating node legitimately
          // omits it. `@type` may be an array (lib/jsonld.ts:1192 writes one,
          // though nested under `provider` and so not reached from here).
          const businessNodes = ldNodes.filter(
            (node) =>
              (hasType(node, "EntertainmentBusiness") || hasType(node, "LocalBusiness")) &&
              node.telephone,
          );
          if (businessNodes.length === 0) {
            issues.push(
              "no EntertainmentBusiness/LocalBusiness JSON-LD node with a telephone to cross-check against",
            );
          } else {
            for (const b of businessNodes) {
              if (b.telephone !== tel) {
                issues.push(
                  `telephone disagrees across JSON-LD nodes: ${String(b["@type"])}="${b.telephone}" vs contactPoint="${String(tel)}"`,
                );
              }
            }
          }
        }
      }

      if (issues.length > 0) {
        fail(label, issues.join("; "));
      } else {
        pass(label);
      }
      // Counted after the report, not inside the share-card block: measured,
      // `if (issues.length > 0) continue;` placed just after an in-block
      // increment kept the count at 7 of 7 while all seven failures went
      // unreported.
      if (ownOgCardChecked) ownOgCardsJudged++;
    } catch (err) {
      fail(label, `fetch error: ${(err as Error).message}`);
    }
  }

  // Did the needle comparisons actually RUN? Neither floor above can see a
  // skipped assertion — they inspect the DATA. Measured: replacing the branch
  // condition with `false && t.titleContains` evaluated zero comparisons and
  // printed a byte-identical green section. This is the same shape #122 fixed
  // in L6 (`judged !== itemsChecked`) and that checkPackageNoun fixes with
  // `judged !== checked`.
  //
  // EQUALITY, not a floor, for the reason L6 records: a floor passes every
  // `judged > expected` state, so it cannot tell "ran more than planned" from
  // "the plan changed underneath it".
  //
  // Expected is derived from `seoTests` rather than from
  // REQUIRED_TITLE_ASSERTIONS, so it also covers an UNPINNED titleContains
  // entry. That makes it independently satisfiable at zero — drop every
  // `titleContains` and both sides are 0 — which is exactly what the
  // REQUIRED_TITLE_ASSERTIONS floor above rejects. The two compose; neither is
  // sufficient alone.
  const titleNeedlesExpected = seoTests.filter((t) => t.titleContains).length;
  if (titleNeedlesJudged !== titleNeedlesExpected) {
    fail(
      "D) seoTests title-assertion coverage",
      `${titleNeedlesExpected} entr(ies) declare a titleContains but only ` +
        `${titleNeedlesJudged} needle comparison(s) ran — the assertions were SKIPPED, ` +
        `not merely failed. Look for an early exit or a disarmed condition between the ` +
        `<title> match and the needle comparison. If the run is already red with a fetch ` +
        `error or a missing <title> on one of those URLs, prefer that diagnosis: those ` +
        `branches legitimately bypass the comparison, and they report separately.`,
    );
  } else {
    pass(
      `D) judged every one of the ${titleNeedlesExpected} pinned <title> needle(s)`,
    );
  }
  if (ownOgCardsJudged !== ownOgCardScope.length) {
    fail(
      "D) seoTests share-card coverage",
      `${ownOgCardScope.length} /golf-courses/ entr(ies) in seoTests but only ` +
        `${ownOgCardsJudged} share-card check(s) ran — skipped, not failed. A fetch error ` +
        `on one of those URLs also bypasses it, and reports separately.`,
    );
  } else {
    pass(`D) judged the share card on all ${ownOgCardScope.length} /golf-courses/ page(s)`);
  }
  seoTestsCompleted = true;
}

/**
 * Set on the LAST line of runSeoTests and checked by main(). A `return` inside
 * its loop otherwise skips both coverage checks above and exits green: measured,
 * a `return;` at the top of the share-card block printed 34 passes and exit 0.
 */
let seoTestsCompleted = false;

async function runThaiRedirectTests() {
  console.log("\n\x1b[1mE) Thai redirect tests\x1b[0m");
  for (const t of thaiRedirectTests) {
    const label = `${t.label}: ${t.path} → ${t.expectedLocation}`;
    try {
      const res = await fetch(`${BASE}${t.path}`, { redirect: "manual" });
      const location = res.headers.get("location") || "";
      let locationPath: string;
      try {
        locationPath = new URL(location).pathname;
      } catch {
        locationPath = location;
      }

      if (res.status !== 301) {
        fail(label, `expected 301, got ${res.status}`);
        continue;
      }
      if (locationPath !== t.expectedLocation) {
        fail(
          label,
          `location: expected ${t.expectedLocation}, got ${locationPath}`,
        );
        continue;
      }
      pass(label);
    } catch (err) {
      fail(label, `fetch error: ${(err as Error).message}`);
    }
  }
}

// ── F2) Accept-Language locale detection must not loop ──────────────
// Section F covers the COOKIE path only. Locale detection also reads
// Accept-Language (localeDetection defaults to true in i18n/routing.ts), and
// that path had an INFINITE REDIRECT LOOP: intlMiddleware 307'd
// /golf-in-thailand-guide/ to /ja/golf-in-thailand-guide/, the untranslated-
// route rule 301'd it back, and the loop-breaker — which deleted the
// NEXT_LOCALE cookie and re-ran detection — could not help, because the
// locale came from the HEADER, not the cookie. Real browsers showed
// ERR_TOO_MANY_REDIRECTS on a page the footer links from every page.
//
// The fix rewrites to the /en tree instead of re-running detection. Without
// this section a revert to the cookie-delete form merges CI-green and
// re-ships the loop, since nothing else sends an Accept-Language header.
const acceptLanguageTests: { path: string; lang: string; label: string }[] = [
  {
    path: "/golf-in-thailand-guide/",
    lang: "ja-JP,ja;q=0.9",
    label: "JA browser, no cookie, untranslated page (loop guard)",
  },
  {
    path: "/golf-in-thailand-guide/",
    lang: "zh-CN,zh;q=0.9",
    label: "ZH browser, no cookie, untranslated page (loop guard)",
  },
  {
    path: "/faq/where-to-play-golf-at-night-in-bangkok/",
    lang: "ko-KR,ko;q=0.9",
    label: "KO browser, no cookie, untranslated FAQ (loop guard)",
  },
  {
    path: "/hotels/",
    lang: "th-TH,th;q=0.9",
    label: "TH browser, no cookie, untranslated hub (loop guard)",
  },
];

async function runAcceptLanguageTests() {
  console.log(
    "\n\x1b[1mF2) Accept-Language detection (no redirect loop)\x1b[0m",
  );
  for (const t of acceptLanguageTests) {
    try {
      const res = await fetch(`${BASE}${t.path}`, {
        redirect: "manual",
        headers: { "Accept-Language": t.lang },
      });
      if (res.status >= 300 && res.status < 400) {
        fail(
          t.label,
          `redirected ${res.status} → ${res.headers.get("location") || ""}. The untranslated-route rule sends it straight back, so this is the ERR_TOO_MANY_REDIRECTS loop. middleware.ts must REWRITE to /en, not re-run locale detection.`,
        );
        continue;
      }
      if (res.status !== 200) {
        fail(t.label, `expected 200, got ${res.status}`);
        continue;
      }
      const body = await res.text();
      if (!body.includes('<main id="main-content">')) {
        fail(t.label, 'served 200 without <main id="main-content">');
        continue;
      }
      // The reader asked for a locale with no translation, so they must get
      // the English page — not a shell, and not a half-localized one.
      if (!/<html[^>]*lang="en"/.test(body)) {
        fail(
          t.label,
          `served 200 but not lang="en" — the fallback must serve the English page`,
        );
        continue;
      }
      pass(t.label);
    } catch (err) {
      fail(t.label, String(err));
    }
  }
}

async function runThaiCookieTests() {
  console.log(
    "\n\x1b[1mF) Thai cookie tests (no redirect loop / no 404)\x1b[0m",
  );
  for (const t of thaiCookieTests) {
    const label = t.label;
    try {
      // Send a NEXT_LOCALE cookie — simulates a user who previously picked a
      // non-English locale (defaults to th; entries may override).
      const res = await fetch(`${BASE}${t.path}`, {
        redirect: "manual",
        headers: { Cookie: `NEXT_LOCALE=${t.cookie ?? "th"}` },
      });
      // Must NOT redirect (would cause loop) and must NOT 404 (middleware bypass)
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location") || "";
        fail(
          label,
          `unexpected redirect ${res.status} → ${location} (potential loop)`,
        );
        continue;
      }
      if (res.status === 404) {
        fail(label, `got 404 — intlMiddleware likely bypassed`);
        continue;
      }
      if (res.status !== 200) {
        fail(label, `expected 200, got ${res.status}`);
        continue;
      }
      pass(label);
    } catch (err) {
      fail(label, `fetch error: ${(err as Error).message}`);
    }
  }
}

async function runNotFoundTests() {
  console.log("\n\x1b[1mG) WordPress path 404 tests\x1b[0m");
  for (const t of notFoundTests) {
    const label = `${t.label} (${t.path})`;
    try {
      // Use redirect: 'follow' because trailingSlash:true causes 308 hops before 404
      const res = await fetch(`${BASE}${t.path}`, { redirect: "follow" });
      if (res.status !== 404) {
        fail(label, `expected 404, got ${res.status}`);
        continue;
      }
      pass(label);
    } catch (err) {
      fail(label, `fetch error: ${(err as Error).message}`);
    }
  }
}

/** Route handlers under app/[locale], read from the filesystem so a new one is
 *  noticed without anyone remembering to add it. The layout's
 *  `dynamicParams = false` does not reach route handlers, so each must carry
 *  its own flag, and nothing else checks that.
 *
 *  Classified with Next's own `isMetadataRouteFile` (the rule the build uses)
 *  plus `route.*`, so numbered (`icon1.tsx`) and static (`opengraph-image.png`)
 *  variants cannot slip past a hand-rolled filename regex. Three buckets:
 *  - `localeOnly`: the handler's only param is the locale, and its URL is
 *    derivable (`remainder` = URL with the locale stripped). These get a probe.
 *  - `multiParam`: under a second dynamic segment. `template` is the URL with
 *    the locale stripped and the other params left as `[name]`; G2 fills them
 *    with a REAL value from data (MULTI_PARAM_VALUES there), because a junk
 *    locale discriminates only beside a real value for the other param.
 *  - `unsupported`: a handler whose URL this walk would guess wrong (numbered
 *    or `[]` variants, static image files, sitemaps, a metadata image under a
 *    route group or slot, where Next suffixes the URL with a hash, anything
 *    under a slot or intercepting folder). Each one fails G2 by name, so a
 *    new shape is taught here rather than silently skipped. */
async function localeRouteHandlers(): Promise<{
  localeOnly: { file: string; remainder: string; kind: "image" | "route" }[];
  multiParam: { file: string; template: string; kind: "image" | "route" }[];
  unsupported: string[];
}> {
  const fs = await import("node:fs");
  const nodePath = await import("node:path");
  // Exported at runtime but absent from Next's .d.ts; same precedent as the
  // getMiddlewareMatchers import in G2. If an upgrade moves it, this throws.
  const { isMetadataRouteFile } = (await import("next/dist/lib/metadata/is-metadata-route")) as unknown as {
    isMetadataRouteFile?: (appDirRelativePath: string, pageExtensions: string[], withExtension: boolean) => boolean;
  };
  if (typeof isMetadataRouteFile !== "function") {
    throw new Error("next/dist/lib/metadata/is-metadata-route no longer exports isMetadataRouteFile");
  }
  const PAGE_EXTENSIONS = ["tsx", "ts", "jsx", "js"];
  // Resolved from this file, not process.cwd(), for the reason singleCourseRegions gives.
  const root = nodePath.join(__dirname, "..", "app", "[locale]");
  const DERIVABLE_IMAGE = /^(?:opengraph-image|twitter-image|icon|apple-icon)\.[jt]sx?$/;
  const ROUTE_FILE = /^route\.[jt]sx?$/;
  const out = {
    localeOnly: [] as { file: string; remainder: string; kind: "image" | "route" }[],
    multiParam: [] as { file: string; template: string; kind: "image" | "route" }[],
    unsupported: [] as string[],
  };
  const walk = (dir: string, urlSegs: string[], dynamic: boolean, grouped: boolean, special: boolean) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = `app/[locale]/${nodePath.relative(root, nodePath.join(dir, entry.name)).split(nodePath.sep).join("/")}`;
      if (entry.isDirectory()) {
        const name = entry.name;
        if (name.startsWith("_")) continue; // private folder, never routed
        const intercepting = /^\(\.{1,3}\)/.test(name) || /^(?:\(\.\.\))+/.test(name);
        const group = !intercepting && /^\(.*\)$/.test(name);
        walk(
          nodePath.join(dir, name),
          group || name.startsWith("@") ? urlSegs : [...urlSegs, name],
          dynamic || name.startsWith("["),
          grouped || group,
          special || intercepting || name.startsWith("@"),
        );
        continue;
      }
      const isRoute = ROUTE_FILE.test(entry.name);
      const isMetadata = isMetadataRouteFile(`/${rel.replace(/^app\//, "")}`, PAGE_EXTENSIONS, true);
      if (!isRoute && !isMetadata) continue;
      const derivable = isRoute ? !special : DERIVABLE_IMAGE.test(entry.name) && !special && !grouped;
      if (!derivable) {
        out.unsupported.push(rel);
        continue;
      }
      const segs = isRoute ? urlSegs : [...urlSegs, entry.name.replace(/\.[jt]sx?$/, "")];
      const url = segs.length ? `/${segs.join("/")}/` : "/";
      const kind = isRoute ? "route" : "image";
      if (dynamic) out.multiParam.push({ file: rel, template: url, kind });
      else out.localeOnly.push({ file: rel, remainder: url, kind });
    }
  };
  walk(root, [], false, false, false);
  return out;
}

/**
 * G2) An unknown slug must 404 at the ROUTING layer, not render and CACHE.
 *
 * THE STATUS CODE IS NOT THE ASSERTION, and that is the whole point of this
 * section. Before `dynamicParams = false` an unknown slug ALSO returned 404 --
 * section G would have been green either way -- but Next rendered the not-found
 * path and stored it as a permanent ISR entry. Measured on prod 2026-09-04:
 * /guide/<junk>/ returned 404 carrying `X-Nextjs-Prerender: 1` and
 * `X-Nextjs-Stale-Time: 4294967294` (2^32-2, never revalidate), ~124 KB, MISS
 * then HIT forever. Every unique URL a crawler invented therefore cost one
 * invocation, one permanent cache write and 124 KB of egress, unbounded.
 *
 * So this asserts the ABSENCE of `X-Nextjs-Prerender` on a junk URL. Nothing
 * else in CI can distinguish the fixed state from the broken one, which means
 * nothing else would notice a future edit dropping the flag.
 *
 * NOTE the header is not by itself pathological -- a CORRECTLY prerendered page
 * carries `X-Nextjs-Stale-Time: 4294967294` too. What must never carry it is a
 * 404. Hence the paired control below: a real page must still be prerendered,
 * so an all-dynamic regression (which would also remove the header from the
 * junk URL) cannot make this section vacuously green.
 *
 * The LOCALE is a param too, and it was the one left unguarded. A junk first
 * segment normally never reaches `[locale]`: next-intl treats it as an
 * unprefixed path and rewrites it to `/en/<junk>/`, which matches no route and
 * falls to the static /404. But the middleware matcher skips file extensions,
 * the `images/` and `api/` prefixes, and (its name-listed alternatives being
 * unanchored) any first segment that merely starts with favicon.ico,
 * sitemap.xml, robots.txt or llms.txt, so those paths reach the page tree with
 * the junk string AS the locale. Measured on prod 2026-09-24: `/<junk>.txt`
 * (and .png/.js/.css) matched `/[locale]` at ~86 KB, and `/images/golf/` and
 * `/api/golf/` matched `/[locale]/golf` at ~132 KB, all `X-Nextjs-Prerender: 1`,
 * MISS then HIT. Fixed by `dynamicParams = false` on app/[locale]/layout.tsx,
 * which Next applies to every PAGE under it.
 *
 * ROUTE HANDLERS are not covered by that flag: they take segment config from
 * their own file only (`collectAppRouteSegments` in next/dist/build/segment-
 * config/app/app-segments.js), metadata image routes included. The seven under
 * `[locale]` are the golf-courses og-image cards. The `[region]` and `[slug]`
 * cards carried their own flag already, and the four roundup cards (under,
 * near, best-for, compare) were added with it; the hub card had none, so
 * `/images/golf-courses/opengraph-image/` rendered a fresh 200 PNG (43,596 B on
 * prod 2026-09-24) for every junk locale and every query string on a bypassed
 * path. No ISR write, so the signal header never showed it: the STATUS is the
 * assertion there, which is why that probe fails on a 200 by name. Its fix is
 * EN-only `generateStaticParams`, so the HANDLER CONTROL below follows the card
 * URL every locale's hub page emits and requires an image, pinning the premise
 * that th/ja/ko/zh reach it through the untranslated-route 301. The six cards
 * under a second param are probed too, each beside a REAL value for its other
 * params read from data (MULTI_PARAM_VALUES), since beside a junk value they
 * 404 with or without their own flag.
 *
 * The HUB card's probe does not discriminate on `next dev`: observed
 * 2026-09-24 on a Windows dev server, dev compiled `/[locale]/golf-courses/
 * [region]` for `/images/golf-courses/opengraph-image/` (region
 * `opengraph-image`) and 404'd with the fix and without it. The six
 * multi-param probes DO discriminate there (2026-09-25: deleting a card's
 * `dynamicParams = false` flipped its probe from 404 to 500, the render the
 * flag should have refused). No handler probe can PASS on Windows dev,
 * because the cards themselves 500 (@vercel/og), so the remainder check and
 * the handler control fail there. Their evidence is `next build && next
 * start` on Linux (CI) and a Vercel deploy.
 */
async function runUnknownSlugCacheTests() {
  console.log("\n\x1b[1mG2) Unknown slugs and locales must 404 without minting an ISR entry\x1b[0m");

  // One junk URL per newly-guarded segment, plus the region hub.
  const junkSlugs = [
    "/guide/zzz-smoke-not-a-real-slug/",
    "/faq/zzz-smoke-not-a-real-slug/",
    "/cost/zzz-smoke-not-a-real-slug/",
    "/activities/zzz-smoke-not-a-real-slug/",
    "/hotels/zzz-smoke-not-a-real-slug/",
    "/best/zzz-smoke-not-a-real-slug/",
    "/golf-courses/zzz-smoke-not-a-region/",
  ];

  // Junk LOCALE values, one per matcher-exclusion family measured reaching the
  // page tree on prod (the extension list, `images/`, `api/`). The .txt probe
  // lands on the root page; the two prefix probes land on a static CHILD page
  // (/[locale]/golf), so they catch the flag being moved from the layout to the
  // root page.tsx. They cannot tell the layout flag from per-page flags on `/`
  // and `/golf` alone.
  const junkLocales = [
    "/zzz-smoke-not-a-real-locale.txt",
    "/images/golf/",
    "/api/golf/",
  ];

  // Junk LOCALE values aimed at a ROUTE HANDLER, which the layout's flag does
  // not reach (see the docblock). DERIVED, one per locale-only handler file, and
  // each probe carries the remainder it was derived from, which the remainder
  // check below compares against the probe's own path, so an edited probe
  // cannot drift onto a different card. Today that is the hub card alone
  // (/images/golf-courses/opengraph-image/). `images/` is the prefix because
  // the matcher skips it (checked below).
  const HANDLER_PROBE_PREFIX = "/images";
  type HandlerProbe = { path: string; file: string; remainder: string; kind: "image" | "route" };
  let localeOnlyHandlers: HandlerProbe[] = [];
  let multiParamHandlers: { file: string; template: string; kind: "image" | "route" }[] | null = null;
  try {
    const handlers = await localeRouteHandlers();
    localeOnlyHandlers = handlers.localeOnly.map((h) => ({ ...h, path: `${HANDLER_PROBE_PREFIX}${h.remainder}` }));
    multiParamHandlers = handlers.multiParam;
    for (const file of handlers.unsupported) {
      fail(
        "G2 route-handler derivation",
        `${file} is a route handler under [locale] whose URL localeRouteHandlers() cannot derive (see its ` +
          `docblock), so no junk-locale probe exists for it. A static metadata file cannot carry ` +
          `dynamicParams at all; move it out of [locale]. Otherwise teach the walk its URL.`
      );
    }
  } catch (err) {
    fail("G2 route-handler derivation", `could not walk app/[locale]: ${(err as Error).message}`);
  }

  // Junk LOCALE values aimed at a route handler under a SECOND dynamic segment.
  // A junk locale discriminates only beside a REAL value for the other params:
  // beside a junk tier the card 404s whether or not it carries its own flag.
  // It also relies on the cards IGNORING the locale (none reads it today): a
  // card that called notFound() for a non-en locale would 404 here with or
  // without its flag.
  // Measured on PR #142: deleting `dynamicParams = false` from
  // under/[tier]/opengraph-image.tsx turned the junk-locale probe beside a real
  // tier from a 404 into a rendered card while sections D and G2 stayed green.
  //
  // So each template gets its values FROM DATA, never a hardcoded slug, because
  // several are derived and can retire (a compare pair leaves its region's top 3
  // on an unrelated fee edit). lib/golf-courses*.ts are `import 'server-only'`
  // and throw here, so the sources are the plain modules those files read:
  // data/golf-courses/<region>/index.ts (the files getAllCourseParams imports;
  // validate:courses pins REGION_META to the dirs holding course files), PRICE_TIERS, BTS_STATIONS,
  // USE_CASES, and for compare the sitemap, which the running server builds
  // from getComparisonPairs. The value must also be one the card RENDERS for
  // `en`: the remainder check below requires it to serve an image, so a stale
  // value fails by name instead of turning the probe into a 404 that passes.
  // A new multi-param handler with no entry here fails by name too.
  const MULTI_PARAM_VALUES: Record<string, () => Promise<Record<string, string>>> = {
    "/golf-courses/[region]/opengraph-image/": async () => ({ region: (await firstCourse()).region }),
    "/golf-courses/[region]/[slug]/opengraph-image/": async () => firstCourse(),
    "/golf-courses/under/[tier]/opengraph-image/": async () => {
      const { PRICE_TIERS } = await import("../data/price-tiers");
      return { tier: PRICE_TIERS[0]?.slug ?? "" };
    },
    "/golf-courses/near/[station]/opengraph-image/": async () => {
      const { BTS_STATIONS } = await import("../data/bts-stations");
      return { station: Object.keys(BTS_STATIONS)[0] ?? "" };
    },
    "/golf-courses/best-for/[useCase]/opengraph-image/": async () => {
      const { USE_CASES } = await import("../data/golf-courses-use-cases");
      return { useCase: USE_CASES[0] ?? "" };
    },
    "/golf-courses/compare/[region]/[pair]/opengraph-image/": async () => {
      const res = await fetch(`${BASE}/sitemap.xml`, { redirect: "follow" });
      if (res.status !== 200) throw new Error(`/sitemap.xml returned ${res.status}`);
      const m = (await res.text()).match(/<loc>[^<]*\/golf-courses\/compare\/([^/<]+)\/([^/<]+)\/<\/loc>/);
      if (!m) throw new Error("/sitemap.xml lists no /golf-courses/compare/<region>/<pair>/ URL");
      return { region: m[1], pair: m[2] };
    },
  };
  async function firstCourse(): Promise<{ region: string; slug: string }> {
    const fs = await import("node:fs");
    const nodePath = await import("node:path");
    const { pathToFileURL } = await import("node:url");
    // Resolved from this file, not process.cwd(), for the reason singleCourseRegions gives.
    const root = nodePath.join(__dirname, "..", "data", "golf-courses");
    for (const region of fs.readdirSync(root).sort()) {
      const abs = nodePath.join(root, region, "index.ts");
      if (!fs.existsSync(abs)) continue;
      const mod = await import(pathToFileURL(abs).href);
      const slugs: string[] = (mod.default ?? mod).slugs ?? [];
      if (slugs[0]) return { region, slug: slugs[0] };
    }
    throw new Error("no data/golf-courses/<region>/index.ts lists a slug");
  }
  const multiParamProbes: HandlerProbe[] = [];
  for (const h of multiParamHandlers ?? []) {
    const label = `G2 multi-param probe value (${h.file})`;
    const resolve = MULTI_PARAM_VALUES[h.template];
    if (!resolve) {
      fail(
        label,
        `no MULTI_PARAM_VALUES entry for ${h.template}, so no junk-locale probe exists for it. Add one ` +
          `that reads a real value for each [param] from data (not a hardcoded slug).`
      );
      continue;
    }
    try {
      const values = await resolve();
      const remainder = h.template.replace(/\[([^\]/]+)\]/g, (seg, name: string) => values[name] || seg);
      if (remainder.includes("[")) {
        fail(label, `resolved ${h.template} to ${remainder}: a param got no value (${JSON.stringify(values)})`);
        continue;
      }
      multiParamProbes.push({ file: h.file, remainder, kind: h.kind, path: `${HANDLER_PROBE_PREFIX}${remainder}` });
    } catch (err) {
      fail(label, `could not resolve a real value for ${h.template}: ${(err as Error).message}`);
    }
  }
  const junkLocaleHandlers = [...localeOnlyHandlers, ...multiParamProbes];
  const handlerPaths = junkLocaleHandlers.map((h) => h.path);
  const allJunkLocales = [...junkLocales, ...handlerPaths];
  const junk = [...junkSlugs, ...allJunkLocales];

  // Exact pins, not derived from the lists: a floor derived from a list shrinks
  // with it, so a trimmed or emptied list would pass. The anti-vacuity checks
  // compare against their SUM for the same reason. Raise a pin when adding a
  // probe; never lower one to absorb a removal. The two handler pins count what
  // the WALK found (and, for multi-param, what resolved to a real value), so
  // they also catch either degrading to zero; they move only in the commit that
  // adds or deletes a handler file, after that file carries its own
  // `dynamicParams = false` and `generateStaticParams`.
  const EXPECTED_JUNK_SLUGS = 7;
  const EXPECTED_JUNK_LOCALES = 3;
  const EXPECTED_JUNK_LOCALE_HANDLERS = 1;
  // The [region] and [slug] cards plus the four roundup cards (under/[tier],
  // near/[station], best-for/[useCase], compare/[region]/[pair]), each probed
  // beside a real value from MULTI_PARAM_VALUES.
  const EXPECTED_MULTI_PARAM_HANDLERS = 6;
  const EXPECTED_HANDLER_PROBES = EXPECTED_JUNK_LOCALE_HANDLERS + EXPECTED_MULTI_PARAM_HANDLERS;
  if (
    junkSlugs.length !== EXPECTED_JUNK_SLUGS ||
    junkLocales.length !== EXPECTED_JUNK_LOCALES ||
    localeOnlyHandlers.length !== EXPECTED_JUNK_LOCALE_HANDLERS ||
    multiParamProbes.length !== EXPECTED_MULTI_PARAM_HANDLERS
  ) {
    fail(
      "G2 probe pins",
      `expected ${EXPECTED_JUNK_SLUGS} slug + ${EXPECTED_JUNK_LOCALES} locale + ` +
        `${EXPECTED_JUNK_LOCALE_HANDLERS} locale-only handler + ${EXPECTED_MULTI_PARAM_HANDLERS} ` +
        `multi-param handler probes, found ${junkSlugs.length} + ${junkLocales.length} + ` +
        `${localeOnlyHandlers.length} + ${multiParamProbes.length}`
    );
  }
  if (multiParamHandlers && multiParamHandlers.length !== EXPECTED_MULTI_PARAM_HANDLERS) {
    fail(
      "G2 multi-param handler pin",
      `expected ${EXPECTED_MULTI_PARAM_HANDLERS} route handlers under a second dynamic segment, found ` +
        `${multiParamHandlers.length} (${multiParamHandlers.map((h) => h.file).join(", ")}). Confirm each ` +
        `carries its own dynamicParams = false and generateStaticParams, give it a MULTI_PARAM_VALUES ` +
        `entry, then update the pin.`
    );
  }

  // Each junk-locale probe tests `[locale]` ONLY while the middleware skips
  // it. If a matcher edit routed it through next-intl, it would be rewritten to
  // /en/..., 404 from the static page, and pass while probing nothing. So check
  // the matcher itself. Middleware runs when ANY entry matches, so every entry
  // is checked, compiled by Next's own getMiddlewareMatchers (the path-to-regexp
  // step the build uses) rather than a hand-rolled regex, which misread
  // `'/images/:path*'` as a literal and let that entry disarm the check. It is
  // an internal module of the pinned `next`; if an upgrade moves it, the import
  // fails loudly below. The positive control catches a compile that classifies
  // everything as skipped.
  try {
    const { config } = await import("../middleware");
    // Exported at runtime but absent from Next's .d.ts, hence the narrow cast.
    const { getMiddlewareMatchers } = (await import(
      "next/dist/build/analysis/get-page-static-info"
    )) as unknown as {
      getMiddlewareMatchers?: (matcher: unknown, nextConfig: object) => { regexp: string }[];
    };
    if (typeof getMiddlewareMatchers !== "function") {
      throw new Error("next/dist/build/analysis/get-page-static-info no longer exports getMiddlewareMatchers");
    }
    const matchers = getMiddlewareMatchers(config.matcher, {}).map((m) => new RegExp(m.regexp));
    const runsMiddleware = (path: string) => matchers.some((re) => re.test(path));
    if (!runsMiddleware("/golf/")) {
      fail("G2 matcher control", `no rebuilt matcher entry matches /golf/, so the bypass check below cannot be trusted`);
    } else {
      // Counted per verdict and compared to the pins, so this loop iterating
      // the wrong list (e.g. `junkLocales` alone) cannot drop the handler probe.
      let bypassJudged = 0;
      for (const path of allJunkLocales) {
        const remedy = handlerPaths.includes(path)
          ? `Change HANDLER_PROBE_PREFIX to a prefix the matcher still excludes (the probe is derived).`
          : `Replace it with a path the matcher still excludes AND whose remainder after the first ` +
            `segment is a real page (checked next).`;
        if (runsMiddleware(path)) {
          fail(
            `junk-locale probe still bypasses middleware (${path})`,
            `the middleware matcher now runs on this path, so next-intl rewrites it to /en/... and it no ` +
              `longer reaches the [locale] segment. ${remedy}`
          );
        } else {
          pass(`junk-locale probe still bypasses middleware (${path})`);
        }
        bypassJudged++;
      }
      if (bypassJudged !== EXPECTED_JUNK_LOCALES + EXPECTED_HANDLER_PROBES) {
        fail(
          "G2 matcher anti-vacuity",
          `checked ${bypassJudged} of ${EXPECTED_JUNK_LOCALES + EXPECTED_HANDLER_PROBES} pinned junk-locale probes`
        );
      }
    }
  } catch (err) {
    fail("G2 matcher check", `could not load middleware.ts or Next's matcher compiler: ${(err as Error).message}`);
  }

  // A junk-locale probe must also land on a REAL route. With the fix live, a
  // refused junk locale and a probe that matches no route at all return the
  // same static /404, so a probe renamed to `/images/zzz-not-a-page/` would pass
  // forever while testing nothing. Stripping the junk first segment must leave
  // a page that serves 200 for a real locale. For a route-handler probe the
  // remainder must also be the one its file was derived from, and for an image
  // handler it must serve an IMAGE: that catches a mis-derived remainder (a
  // dropped basename leaves `/golf-courses/`, a real page guarded by the layout).
  // It does NOT prove the junk-locale probe itself reaches the handler: on
  // `next dev` the hub probe is routed to the [region] PAGE instead (see
  // docblock). For a multi-param probe a failure here usually means the value
  // MULTI_PARAM_VALUES chose no longer renders (the tier and use-case cards
  // 404 when their roster is empty), not a routing problem.
  let remainderJudged = 0;
  for (const path of allJunkLocales) {
    const remainder = path.replace(/^\/[^/]+/, "") || "/";
    const handler = junkLocaleHandlers.find((h) => h.path === path);
    const label = handler
      ? `junk-locale probe targets a real ${handler.kind === "image" ? "image" : "route"} handler (${path} -> ${remainder})`
      : `junk-locale probe targets a real page (${path} -> ${remainder})`;
    try {
      if (handler && remainder !== handler.remainder) {
        fail(
          label,
          `the probe's remainder is ${remainder}, but it was derived from ${handler.file}, whose URL is ` +
            `${handler.remainder}: the probe no longer targets its own handler.`
        );
      } else {
        const res = await fetch(`${BASE}${remainder}`, { redirect: "follow" });
        const type = res.headers.get("content-type") ?? "";
        if (res.status !== 200) {
          fail(
            label,
            `${remainder} returned ${res.status} (no route, or the route errored), so ${path} cannot show ` +
              `whether the guard works: with no route it 404s from the static page with or without the fix.` +
              (multiParamProbes.some((p) => p.path === path)
                ? ` The value came from MULTI_PARAM_VALUES; if that card no longer renders it (an emptied ` +
                  `roster, a retired pair), pick a value that does, still from data.`
                : ``)
          );
        } else if (handler?.kind === "image" && !type.startsWith("image/")) {
          fail(
            label,
            `${remainder} served "${type}", not an image, so ${path} lands on a page (guarded by the ` +
              `layout) rather than on the route handler it exists to probe.`
          );
        } else {
          pass(label);
        }
      }
    } catch (err) {
      fail(label, `fetch error: ${(err as Error).message}`);
    }
    remainderJudged++;
  }
  if (remainderJudged !== EXPECTED_JUNK_LOCALES + EXPECTED_HANDLER_PROBES) {
    fail(
      "G2 remainder anti-vacuity",
      `checked ${remainderJudged} of ${EXPECTED_JUNK_LOCALES + EXPECTED_HANDLER_PROBES} pinned junk-locale probes`
    );
  }

  // HANDLER CONTROL: the guard must not cut real traffic off. Each image
  // handler's own page, in every locale that serves it, must still emit a URL
  // to the card, and that URL, followed, must end on a 200 image. This pins the
  // premise the EN-only `generateStaticParams` rests on: today th/ja/ko/zh
  // reach the card only through the middleware's untranslated-route 301, and a
  // translated-routes entry that matched the card path (a static entry, or a
  // `dynamicRoutePatterns` entry such as `/golf-courses/[slug]`, which
  // `hasTranslationForLocale` expands to `[^/]+`) would stop that 301, and the
  // card would 404 for that locale while every probe above stayed green.
  const EXPECTED_HANDLER_CARD_PAGES = 5; // /golf-courses/ in en, th, ja, ko, zh
  let cardPagesJudged = 0;
  try {
    const { hasTranslationForLocale, ALL_LOCALES } = await import("../lib/translated-routes");
    // Locale-only handlers only. For the multi-param cards, section D follows
    // one EN page per family (plus the ja tier page) through its og:image to a
    // 200 PNG. Translated region hubs and course details, whose locale-prefixed
    // og:image relies on the untranslated-route 301 to the EN card, are NOT
    // followed anywhere: a known gap, not covered here.
    for (const h of localeOnlyHandlers.filter((x) => x.kind === "image")) {
      const cardPath = h.remainder.replace(/\/$/, "");
      const pagePath = cardPath.replace(/\/[^/]+$/, "") + "/";
      const escapedCard = cardPath.slice(1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // An attribute value: optional origin, optional locale prefix, the card
      // path, optional query, then the closing quote. Backslashes are excluded
      // so the RSC payload's escaped copy (`...?<hash>\"`) does not match too.
      const cardRe = new RegExp(
        `(?:https?://[^"'\\s/]+)?/(?:(?:${ALL_LOCALES.join("|")})/)?${escapedCard}(?:\\?[^"'\\s<>\\\\]*)?(?=["'])`,
        "g"
      );
      const locales = ALL_LOCALES.filter((l) => l === "en" || hasTranslationForLocale(l, pagePath));
      for (const locale of locales) {
        const page = `${locale === "en" ? "" : `/${locale}`}${pagePath}`;
        const label = `G2 handler control: ${page} still resolves its card (${cardPath}/)`;
        try {
          const html = await (await fetch(`${BASE}${page}`, { redirect: "follow" })).text();
          const urls = [...new Set((html.match(cardRe) ?? []).map((u) => u.replace(/&amp;/g, "&")))];
          if (urls.length === 0) {
            fail(label, `${page} emits no URL to ${cardPath}; it lost its social card.`);
            continue;
          }
          const bad: string[] = [];
          let images = 0;
          for (const u of urls) {
            const target = new URL(u, BASE);
            const res = await fetch(`${BASE}${target.pathname}${target.search}`, { redirect: "follow" });
            const type = res.headers.get("content-type") ?? "";
            const isImage = res.status === 200 && type.startsWith("image/");
            if (!isImage) bad.push(`${target.pathname}${target.search} -> ${res.status} ${type}`);
            if (isImage) images++;
          }
          if (bad.length) {
            fail(
              label,
              `${bad.join("; ")}. If ${locale} now reaches the card without the untranslated-route 301, add ` +
                `it to generateStaticParams in ${h.file}.`
            );
            continue;
          }
          // Positive witness, as in the verdict loop: counted only when every
          // emitted URL was SEEN to be an image, not when `bad` merely stayed
          // empty (measured: a disarmed `bad.push` otherwise passed here).
          if (images === urls.length) cardPagesJudged++;
          pass(label);
        } catch (err) {
          fail(label, `fetch error: ${(err as Error).message}`);
        }
      }
    }
  } catch (err) {
    fail("G2 handler control", `could not load lib/translated-routes: ${(err as Error).message}`);
  }
  if (cardPagesJudged !== EXPECTED_HANDLER_CARD_PAGES) {
    fail(
      "G2 handler control anti-vacuity",
      `${cardPagesJudged} of ${EXPECTED_HANDLER_CARD_PAGES} pinned pages resolved their card`
    );
  }

  // ---------------------------------------------------------------------
  // CONTROL FIRST, and it decides how much this section can assert.
  //
  // Probe a page that IS prerendered, discover which cache signal this server
  // emits, and assert only that one. CI's `next build && next start` emits
  // `x-nextjs-prerender` (every CI log of this section shows the control
  // passing on it), so under CI a missing signal is a FAILURE: silently
  // degrading would turn every probe below into a status check, which section G
  // already covers, and exit 0. Outside CI (an arbitrary server) degrade to the
  // status check and SAY SO loudly rather than passing silently.
  // ---------------------------------------------------------------------
  const CONTROL_PATH = "/guide/thailand-golf-trip-cost/";
  const SIGNALS = ["x-nextjs-prerender", "x-nextjs-cache"] as const;
  let signal: string | null = null;

  try {
    const res = await fetch(`${BASE}${CONTROL_PATH}`, { redirect: "follow" });
    if (res.status !== 200) {
      fail("G2 control", `${CONTROL_PATH} returned ${res.status}, expected 200`);
      return;
    }
    signal = SIGNALS.find((h) => res.headers.get(h)) ?? null;
    if (signal) {
      pass(`G2 control: prerendered pages expose "${signal}" here (${CONTROL_PATH})`);
    } else if (process.env.CI) {
      fail(
        "G2 control",
        `${CONTROL_PATH} exposes neither ${SIGNALS.join(" nor ")} under CI, so every probe below ` +
          `degrades to status-only. Find the header \`next start\` emits now and add it to SIGNALS.`
      );
    } else {
      console.log(
        `\x1b[33m   NOTE\x1b[0m G2: this server exposes neither ${SIGNALS.join(" nor ")} on a ` +
          `prerendered page, so the cache-entry assertion CANNOT run and only the 404 status is ` +
          `checked below. That is strictly weaker than intended — section G already covers status. ` +
          `Under CI this is a failure instead (see above).`
      );
    }
  } catch (err) {
    fail("G2 control", `fetch error: ${(err as Error).message}`);
    return;
  }

  let checked = 0;
  for (const path of junk) {
    const handler = junkLocaleHandlers.find((h) => h.path === path);
    const param = handler ? "locale on a route handler" : allJunkLocales.includes(path) ? "locale" : "slug";
    const label = signal
      ? `unknown ${param} 404s without a cache entry (${path})`
      : `unknown ${param} 404s (${path}, status only — see NOTE)`;
    try {
      const res = await fetch(`${BASE}${path}`, { redirect: "follow" });
      if (res.status !== 404) {
        const type = res.headers.get("content-type") ?? "";
        if (handler && res.status === 200 && type.startsWith("image/")) {
          fail(
            label,
            `got a 200 ${type}: the route handler rendered its card for a junk locale, one render per ` +
              `invented URL (and per query string on a bypassed path), measured on prod at 43,596 B each. ` +
              `The layout's dynamicParams does not reach route handlers; add \`dynamicParams = false\` and ` +
              `\`generateStaticParams\` (plus \`revalidate\`, as the sibling cards do) to ${handler.file} itself.`
          );
        } else {
          fail(label, `expected 404, got ${res.status}`);
        }
        continue;
      }
      if (signal) {
        const got = res.headers.get(signal);
        if (got && handler) {
          // Not the measured failure: the unguarded card was a 200 PNG with no
          // ISR write (above). A 404 carrying the signal is a different state.
          fail(
            label,
            `the route handler's 404 carried ${signal}: ${got}, so it is rendering the junk locale and ` +
              `caching the result (a state nobody has measured). Check \`dynamicParams = false\` and ` +
              `\`generateStaticParams\` in ${handler.file}.`
          );
          continue;
        }
        if (got) {
          const where = param === "locale"
            ? "to app/[locale]/layout.tsx (the junk LOCALE is the unguarded param here)"
            : "to that segment";
          const size = param === "locale" ? "~86-132 KB" : "~124 KB";
          fail(
            label,
            `the 404 carried ${signal}: ${got} — this segment is rendering unknown params on ` +
              `demand and caching the result permanently (measured on prod at ${size} per unique ` +
              `junk URL, never revalidating). Add \`export const dynamicParams = false\` ${where}.`
          );
          continue;
        }
      }
      // A POSITIVE witness: the counter re-reads the verdict it vouches for
      // (a 404 with no signal header) instead of trusting that control reached
      // this line. Measured: with a bare `checked++`, exempting handlers from
      // the status gate (`res.status !== 404 && !handler`), loosening it to
      // `>= 500`, or downgrading the 200-image failure to a warning all reached
      // here and passed on prod, where the handler probe is a live 200.
      if (res.status === 404 && !(signal && res.headers.get(signal))) checked++;
      pass(label);
    } catch (err) {
      fail(label, `fetch error: ${(err as Error).message}`);
    }
  }

  // Counts URLs that reached a verdict, incremented AFTER the assertions above
  // rather than at the top of the loop, so a `continue` inserted between the
  // fetch and the checks cannot leave this floor satisfied at its true value.
  // Compared against the PINNED total, not `junk.length`: the pins check each
  // list, and a `junk` that quietly left one list out (measured: dropping the
  // route-handler probes from it) would shrink `junk.length` with it and pass.
  const pinnedTotal = EXPECTED_JUNK_SLUGS + EXPECTED_JUNK_LOCALES + EXPECTED_HANDLER_PROBES;
  if (checked !== pinnedTotal) {
    fail(
      "G2 anti-vacuity",
      `${checked} of ${pinnedTotal} pinned junk URLs reached a passing 404 verdict ` +
        `(${junk.length} entered the verdict loop)`
    );
  }
}

// ── H2) /lessons/ coaches: Person JSON-LD, trial callout, CTA routing ──
// The coaches are the reason /lessons/ exists for AI answer surfaces
// ("golf lessons bangkok" competitors lead with named coaches), so their
// structured data is asserted on the rendered page in every locale.
//
// EXPECTED_COACH_NAMES is pinned by hand, not imported from data/coaches.ts:
// a list derived from the same array the page renders would agree with any
// deletion. Update it deliberately when a coach joins or leaves.
const EXPECTED_COACH_NAMES = [
  "Prin Phokan",
  "Ratchavin Tanakasempipat",
  "Varuth Kjonkittiskul",
];
const LESSONS_LOCALE_PATHS = [
  "/lessons/",
  "/th/lessons/",
  "/ja/lessons/",
  "/ko/lessons/",
  "/zh/lessons/",
];
// Lessons are taught in Thai and English only. A Person claiming ja/ko/zh
// would contradict LessonsFaq.a15 on the same page, and is the overclaim
// the /ja/ title (日本語予約OK = booking, not coaching) invites.
const ALLOWED_TEACHING_LANGUAGES = new Set(["th", "en"]);
// Credential count per coach, pinned. A locale missing its `education` array
// makes t.raw return the key path as a string, so education[i] yields single
// characters ("L", "e", ...) that are non-empty and would pass a name check.
const EXPECTED_CREDENTIAL_COUNTS: Record<string, number> = {
  "Prin Phokan": 1,
  "Ratchavin Tanakasempipat": 5,
  "Varuth Kjonkittiskul": 2,
};

/** The outerHTML of the <div> whose opening tag starts at `start`, found by
 *  counting nested divs. A fixed-width slice ran past the trial callout into
 *  the intro's own LINE button, so the callout could lose its link and stay
 *  green (measured by mutation). */
function divAt(body: string, start: number): string {
  const open = body.lastIndexOf("<div", start);
  let depth = 0;
  const re = /<div\b|<\/div>/g;
  re.lastIndex = open;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    depth += m[0] === "</div>" ? -1 : 1;
    if (depth === 0) return body.slice(open, m.index + 6);
  }
  return body.slice(open);
}

async function runLessonsCoachTests() {
  console.log("\n\x1b[1mH2) /lessons/ coaches schema + trial\x1b[0m");
  for (const path of LESSONS_LOCALE_PATHS) {
    const label = `H2) ${path} coaches`;
    try {
      const res = await fetch(`${BASE}${path}`, { redirect: "manual" });
      const body = await res.text();
      const issues: string[] = [];
      if (res.status !== 200) issues.push(`expected 200, got ${res.status}`);

      const blocks = body
        .split("<script")
        .filter((chunk) => chunk.includes("application/ld+json"))
        .map((chunk) => {
          const start = chunk.indexOf(">") + 1;
          const end = chunk.indexOf("</script>");
          if (start <= 0 || end < start) return null;
          try {
            return JSON.parse(chunk.slice(start, end));
          } catch {
            return null;
          }
        })
        .filter((node) => node !== null);
      // Flatten @graph so a Person emitted inside one is found.
      const nodes: Record<string, unknown>[] = blocks.flatMap((b) =>
        Array.isArray(b["@graph"]) ? b["@graph"] : [b],
      );
      const typeIs = (n: Record<string, unknown>, t: string) =>
        Array.isArray(n["@type"]) ? (n["@type"] as unknown[]).includes(t) : n["@type"] === t;

      const businessIds = new Set(
        nodes
          .filter((n) => typeIs(n, "EntertainmentBusiness") && typeof n["@id"] === "string")
          .map((n) => n["@id"] as string),
      );
      if (businessIds.size !== 1) {
        issues.push(
          `expected exactly one EntertainmentBusiness '@id' on the page, found ${JSON.stringify([...businessIds])}`,
        );
      }

      const persons = nodes.filter((n) => typeIs(n, "Person"));
      const names = persons.map((p) => String(p.name)).sort();
      if (JSON.stringify(names) !== JSON.stringify([...EXPECTED_COACH_NAMES].sort())) {
        issues.push(`Person names ${JSON.stringify(names)} != ${JSON.stringify(EXPECTED_COACH_NAMES)}`);
      }
      for (const p of persons) {
        const who = String(p.name);
        const worksFor = p.worksFor as Record<string, unknown> | undefined;
        if (!worksFor || !businessIds.has(String(worksFor["@id"]))) {
          issues.push(`${who}: worksFor '@id' ${JSON.stringify(worksFor?.["@id"])} does not resolve to the page's business node`);
        }
        const langs = Array.isArray(p.knowsLanguage) ? (p.knowsLanguage as unknown[]) : [];
        if (!langs.includes("th") || !langs.includes("en")) {
          issues.push(`${who}: knowsLanguage ${JSON.stringify(langs)} is missing th/en`);
        }
        const extra = langs.filter((l) => !ALLOWED_TEACHING_LANGUAGES.has(String(l)));
        if (extra.length > 0) {
          issues.push(`${who}: knowsLanguage claims ${JSON.stringify(extra)}; lessons are Thai and English only`);
        }
        // An unresolved next-intl key renders as its dotted path.
        const jobTitle = String(p.jobTitle ?? "");
        if (!jobTitle.trim() || jobTitle.includes("Lessons.")) {
          issues.push(`${who}: jobTitle is empty or an unresolved key (${JSON.stringify(jobTitle)})`);
        }
        const knowsAbout = Array.isArray(p.knowsAbout) ? p.knowsAbout : [];
        const creds = Array.isArray(p.hasCredential) ? p.hasCredential : [];
        if (knowsAbout.length === 0) issues.push(`${who}: knowsAbout is empty`);
        if (creds.length === 0) issues.push(`${who}: hasCredential is empty`);
        const wantCreds = EXPECTED_CREDENTIAL_COUNTS[who];
        if (wantCreds !== undefined && creds.length !== wantCreds) {
          issues.push(`${who}: ${creds.length} credentials, expected ${wantCreds}`);
        }
        for (const c of creds as Record<string, unknown>[]) {
          if (typeof c.name !== "string" || c.name.trim().length < 3) {
            issues.push(
              `${who}: hasCredential name ${JSON.stringify(c.name)} is missing or too short ` +
                `(index drift in credentialIndices, or an untranslated education list?)`,
            );
          }
        }
        // The @id names the person and must not vary by locale.
        if (!/^https:\/\/www\.len\.golf\/lessons\/#coach-[a-z]+$/.test(String(p["@id"]))) {
          issues.push(`${who}: '@id' ${JSON.stringify(p["@id"])} is not the locale-independent coach id`);
        }
      }

      // Price structured data: the free 1-hour trial is a 0 THB Offer in the
      // OfferCatalog AND the low end of the Service's AggregateOffer. AI
      // answer surfaces banded LENGOLF at 1,500-2,500 THB/hr while both
      // carried only 1,800 (2026-10-13 AI Mode check). The trial is a
      // "trial", never a "free lesson" (owner wording rule).
      const catalog = nodes.find((n) => typeIs(n, "OfferCatalog"));
      const catalogOffers = Array.isArray(catalog?.itemListElement)
        ? (catalog!.itemListElement as Record<string, unknown>[])
        : [];
      const trialOffers = catalogOffers.filter((o) => o.price === "0" && /trial/i.test(String(o.name)));
      if (trialOffers.length !== 1) {
        issues.push(`OfferCatalog has ${trialOffers.length} 0 THB trial Offer(s), expected 1`);
      }
      const service = nodes.find((n) => typeIs(n, "Service"));
      const serviceOffers = service?.offers as Record<string, unknown> | undefined;
      if (serviceOffers?.["@type"] !== "AggregateOffer" || serviceOffers.lowPrice !== "0") {
        issues.push(
          `Service offers is not an AggregateOffer with lowPrice "0" (got ${JSON.stringify(serviceOffers?.["@type"])}, lowPrice ${JSON.stringify(serviceOffers?.lowPrice)})`,
        );
      }
      const aggOffers = Array.isArray(serviceOffers?.offers) ? (serviceOffers!.offers as Record<string, unknown>[]) : [];
      if (!aggOffers.some((o) => o.price === "0" && /trial/i.test(String(o.name)))) {
        issues.push("Service AggregateOffer does not contain the 0 THB trial Offer");
      }
      if (!(Number(serviceOffers?.highPrice) > 0) || serviceOffers?.offerCount !== aggOffers.length) {
        issues.push(
          `Service AggregateOffer highPrice ${JSON.stringify(serviceOffers?.highPrice)} / offerCount ${JSON.stringify(serviceOffers?.offerCount)} disagree with its ${aggOffers.length} offers`,
        );
      }
      for (const o of [...catalogOffers, ...((serviceOffers?.offers as Record<string, unknown>[]) ?? [])]) {
        if (/free\b[^.]{0,20}\blesson|complimentary lesson|first lesson (is )?free/i.test(`${o.name} ${o.description}`)) {
          issues.push(`Offer ${JSON.stringify(o.name)} calls the trial a "free lesson"`);
        }
      }
      // The hourly rate, machine-readable. AI Mode described LENGOLF by its
      // package totals (11,000 / 13,499) beside rivals quoted per hour
      // (2026-11-02 check), so every hour package states its rate for 1 hour
      // as a UnitPriceSpecification, and the Service carries the lowest one.
      // Each rate is pinned to the offer's own total / hours: a spec carrying
      // the total (16,000 "per hour") is exactly the misreading being fixed.
      const specList = (o: Record<string, unknown>): Record<string, unknown>[] =>
        Array.isArray(o.priceSpecification) ? (o.priceSpecification as Record<string, unknown>[]) : [];
      const oneHourSpec = (o: Record<string, unknown>) =>
        specList(o).find((sp) => (sp.referenceQuantity as Record<string, unknown> | undefined)?.value === 1);
      const hourRates: number[] = [];
      for (const o of catalogOffers) {
        const hours = Number((/^(\d+) Hour Golf Lesson/.exec(String(o.name)) ?? [])[1]);
        if (!hours) {
          if (specList(o).length > 0) issues.push(`Offer ${JSON.stringify(o.name)} has a priceSpecification but is not an hour package`);
          continue;
        }
        const sp = oneHourSpec(o);
        const want = Math.round(Number(o.price) / hours);
        if (
          !sp || sp["@type"] !== "UnitPriceSpecification" || sp.unitText !== "HOUR" || sp.unitCode !== "HUR" ||
          !(want > 0) || Number(sp.price) !== want
        ) {
          issues.push(`Offer ${JSON.stringify(o.name)} (price ${JSON.stringify(o.price)}) has no 1-hour UnitPriceSpecification at ${want}: ${JSON.stringify(sp)}`);
        } else {
          hourRates.push(want);
        }
      }
      if (hourRates.length !== 6) {
        issues.push(`OfferCatalog has ${hourRates.length} correct hourly rate(s), expected 6 (1, 5, 10, 20, 30, 50 hours)`);
      }
      const lowestHourly = hourRates.length > 0 ? Math.min(...hourRates) : NaN;
      const servicePackageRate = aggOffers.find((o) => /package hourly rate/i.test(String(o.name)));
      if (
        !Number.isFinite(lowestHourly) || !servicePackageRate ||
        Number(oneHourSpec(servicePackageRate)?.price) !== lowestHourly ||
        Number((servicePackageRate.eligibleQuantity as Record<string, unknown> | undefined)?.value) !== 50
      ) {
        issues.push(`Service AggregateOffer has no package-rate Offer at the lowest hourly rate (${lowestHourly}) for 50 hours`);
      }
      const singleHour = catalogOffers.find((o) => /^1 Hour Golf Lesson$/.test(String(o.name)));
      // LessonsFaq.a2 takes ICU price arguments; a missing argument renders
      // the raw placeholder or the key path into visible text and FAQPage.
      const faq = nodes.find((n) => typeIs(n, "FAQPage"));
      const answers = (Array.isArray(faq?.mainEntity) ? (faq!.mainEntity as Record<string, unknown>[]) : []).map(
        (q) => String((q.acceptedAnswer as Record<string, unknown> | undefined)?.text ?? ""),
      );
      if (answers.length === 0) issues.push("no FAQPage answers");
      if (answers.some((a) => /\{[a-zA-Z]+\}|LessonsFaq\./.test(a))) {
        issues.push("a FAQPage answer carries an unresolved {placeholder} or LessonsFaq key");
      }
      // The meta description and the stat chips take the same arguments;
      // LessonsFaq.a9 adds the Starter and Sim to Fairway totals.
      const unresolved = /\{(hourly|tenHourTotal|tenHourRate|fiftyHourTotal|fiftyHourRate|groupHourly|groupLow|groupHigh|starterTotal|starterTwoTotal|simToFairwayTotal|simToFairwayTwoTotal)\}|\bLessons(Faq)?\.[a-z][A-Za-z0-9]*/;
      const metaDescription = (body.match(/<meta name="description" content="([^"]*)"/) ?? [])[1] ?? "";
      if (!metaDescription || unresolved.test(metaDescription)) {
        issues.push(`meta description is missing or unresolved: ${JSON.stringify(metaDescription.slice(0, 80))}`);
      }
      if (unresolved.test(body.replace(/<script[\s\S]*?<\/script>/g, ""))) {
        issues.push("visible markup carries an unresolved price {placeholder} or Lessons key path");
      }

      // Visible: the coaches section and the trial callout, with the trial
      // booking route on LINE. Coaching cannot be booked on booking.len.golf.
      if (!body.includes('id="coaches"')) issues.push('no id="coaches" section');
      const trialStart = body.indexOf('id="free-trial"');
      if (trialStart < 0) {
        issues.push('no id="free-trial" callout');
      } else {
        const trial = divAt(body, trialStart);
        if (!trial.includes("https://lin.ee/uxQpIXn")) issues.push("free-trial callout has no LINE link");
        if (trial.includes("booking.len.golf")) issues.push("free-trial callout links booking.len.golf");
        // The callout's price line states the package rate, then the single
        // hour, in that order (read from the line's own <p>).
        const rate = Number.isFinite(lowestHourly) ? lowestHourly.toLocaleString("en-US") : "";
        const single = singleHour ? Number(singleHour.price).toLocaleString("en-US") : "";
        const hourlyAt = trial.indexOf('id="lesson-hourly-price"');
        const line = hourlyAt < 0 ? "" : trial.slice(hourlyAt, trial.indexOf("</p>", hourlyAt));
        if (!rate || !single || line.indexOf(rate) < 0 || line.indexOf(single) <= line.indexOf(rate)) {
          issues.push(`free-trial price line does not state ${rate || "?"} then ${single || "?"}: ${JSON.stringify(line.slice(0, 160))}`);
        }
        const coachesAt = body.indexOf('id="coaches"');
        if (coachesAt >= 0 && trialStart > coachesAt) issues.push("free-trial callout renders below the coaches section");
      }
      // The CTA band's BOOK A LESSON went to booking.len.golf (bays only)
      // until 2026-10-07; it must stay on LINE.
      const ctaStart = body.indexOf('id="lessons-cta"');
      if (ctaStart < 0) {
        issues.push('no id="lessons-cta" band');
      } else {
        const sectionEnd = body.indexOf("</section>", ctaStart);
        const cta = body.slice(ctaStart, sectionEnd < 0 ? undefined : sectionEnd);
        if (!cta.includes("https://lin.ee/uxQpIXn")) issues.push("CTA band has no LINE link");
        if (cta.includes("booking.len.golf")) issues.push("CTA band links booking.len.golf");
      }
      for (const key of ["boss", "ratchavin", "min"]) {
        if (!body.includes(`id="coach-${key}"`)) issues.push(`no id="coach-${key}" card for the Person @id fragment`);
      }

      if (issues.length === 0) {
        pass(`${label} (${persons.length} Person nodes linked to the business)`);
      } else {
        fail(label, issues.join("; "));
      }
    } catch (err) {
      fail(label, (err as Error).message);
    }
  }
}

// ── H3) Home page lesson Offers match /lessons/ ──
// The home OfferCatalog priced "Golf Lessons" at the single 1-hour rate
// (1,950) while /lessons/ led with the package hourly rate (1,440), so an
// answer engine reading the home page alone quoted the single hour (gap named
// in PR #187). The home catalog must state the trial, then the lowest package
// hourly rate for 50 hours, then the single hour, at the prices /lessons/
// states. The oracle is the /lessons/ OfferCatalog's own package TOTALS
// divided by their hours, not getLessonPriceFacts(), so a wrong derivation on
// the home side cannot satisfy both; a wrong POS row feeds both sides and is
// not caught here. The oracle takes the cheapest of the six packages, so if
// another package undercuts the 50-hour rate H3 goes red, correctly (the
// eligibleQuantity of 50 would then be false). Only "/" and "/th/" render this catalog:
// ja/ko/zh return a bespoke landing page first.
const HOME_LESSON_OFFER_PATHS = ["/", "/th/"];
// Set on the last line of the runner and checked in main(): a `return`
// inside its loop would otherwise skip the anti-vacuity check and exit green.
let homeLessonTestsCompleted = false;

function jsonLdNodesOf(body: string): Record<string, unknown>[] {
  return body
    .split("<script")
    .filter((chunk) => chunk.includes("application/ld+json"))
    .flatMap((chunk) => {
      const start = chunk.indexOf(">") + 1;
      const end = chunk.indexOf("</script>");
      if (start <= 0 || end < start) return [];
      try {
        const b = JSON.parse(chunk.slice(start, end));
        return Array.isArray(b["@graph"]) ? b["@graph"] : [b];
      } catch {
        return [];
      }
    });
}

async function runHomeLessonOfferTests() {
  console.log("\n\x1b[1mH3) Home page lesson Offers\x1b[0m");
  const specs = (o: Record<string, unknown>): Record<string, unknown>[] =>
    Array.isArray(o.priceSpecification) ? (o.priceSpecification as Record<string, unknown>[]) : [];
  const oneHourSpec = (o: Record<string, unknown>) =>
    specs(o).find((sp) => (sp.referenceQuantity as Record<string, unknown> | undefined)?.value === 1);
  const catalogOf = (nodes: Record<string, unknown>[]) => {
    const c = nodes.find((n) => n["@type"] === "OfferCatalog");
    return Array.isArray(c?.itemListElement) ? (c!.itemListElement as Record<string, unknown>[]) : [];
  };

  // Oracle, from the EN /lessons/ page.
  let lowestRate = NaN;
  let singleHour = NaN;
  let rateCount = 0;
  try {
    const res = await fetch(`${BASE}/lessons/`, { redirect: "manual" });
    const offers = catalogOf(jsonLdNodesOf(await res.text()));
    const rates = offers.flatMap((o) => {
      const hours = Number((/^(\d+) Hour Golf Lesson/.exec(String(o.name)) ?? [])[1]);
      return hours > 0 && Number(o.price) > 0 ? [Math.round(Number(o.price) / hours)] : [];
    });
    rateCount = rates.length;
    if (rates.length === 6) lowestRate = Math.min(...rates);
    singleHour = Number(offers.find((o) => o.name === "1 Hour Golf Lesson")?.price);
  } catch (err) {
    fail("H3) /lessons/ oracle", (err as Error).message);
    return;
  }
  if (!(lowestRate > 0) || !(singleHour > lowestRate)) {
    fail("H3) /lessons/ oracle", `could not derive the package rate and single hour (got ${lowestRate} / ${singleHour}; ${rateCount} of 6 hour packages priced)`);
    return;
  }

  let judged = 0;
  for (const path of HOME_LESSON_OFFER_PATHS) {
    const label = `H3) ${path} lesson Offers`;
    try {
      const res = await fetch(`${BASE}${path}`, { redirect: "manual" });
      const body = await res.text();
      const issues: string[] = [];
      if (res.status !== 200) issues.push(`expected 200, got ${res.status}`);
      const offers = catalogOf(jsonLdNodesOf(body));
      const isTrial = (o: Record<string, unknown>) => o.price === "0" && /trial/i.test(String(o.name));
      const trialAt = offers.findIndex(isTrial);
      const trials = offers.filter(isTrial);
      if (trials.length > 1) issues.push(`${trials.length} 0 THB trial Offers, expected 1`);
      // The trial is a "trial", never a lesson (owner wording rule).
      if (trials.some((o) => /lesson/i.test(String(o.name)))) issues.push(`trial Offer is named a lesson: ${JSON.stringify(trials.map((o) => o.name))}`);
      const rateAt = offers.findIndex((o) => /package hourly rate/i.test(String(o.name)));
      const singleAt = offers.findIndex((o) => o.name === "1 Hour Golf Lesson");
      if (trialAt < 0) issues.push("no 0 THB trial Offer");
      const rate = offers[rateAt];
      const rateSpec = rate && oneHourSpec(rate);
      if (
        !rate || Number(rate.price) !== lowestRate || !rateSpec ||
        rateSpec["@type"] !== "UnitPriceSpecification" || rateSpec.unitText !== "HOUR" ||
        rateSpec.unitCode !== "HUR" || Number(rateSpec.price) !== lowestRate
      ) {
        issues.push(`no package-rate Offer with a 1-hour UnitPriceSpecification at ${lowestRate}: ${JSON.stringify(rate)}`);
      }
      const qty = rate?.eligibleQuantity as Record<string, unknown> | undefined;
      if (Number(qty?.value) !== 50 || qty?.unitCode !== "HUR") {
        issues.push(`package-rate Offer eligibleQuantity is ${JSON.stringify(qty)}, expected 50 HUR`);
      }
      // A 1-hour duration on the package rate brings back "1,440 for a
      // 1-hour lesson"; a quantity on the single hour is the mirror.
      if (rate?.eligibleDuration !== undefined) issues.push("package-rate Offer carries an eligibleDuration");
      const singleOffer = offers[singleAt];
      if (singleOffer?.eligibleQuantity !== undefined) issues.push("1-hour lesson Offer carries an eligibleQuantity");
      const trial = offers[trialAt];
      if (trial && trial.priceCurrency !== "THB") issues.push(`trial Offer has priceCurrency ${JSON.stringify(trial.priceCurrency)}`);
      for (const o of [rate, singleOffer]) {
        if (!o) continue;
        for (const x of [o, ...specs(o)]) {
          if (x.priceCurrency !== "THB") issues.push(`${JSON.stringify(o.name)} has priceCurrency ${JSON.stringify(x.priceCurrency)}`);
        }
        const spec = oneHourSpec(o);
        const ref = spec?.referenceQuantity as Record<string, unknown> | undefined;
        if (ref?.unitCode !== "HUR") issues.push(`${JSON.stringify(o.name)} 1-hour spec referenceQuantity unitCode is ${JSON.stringify(ref?.unitCode)}`);
        if (spec?.["@type"] !== "UnitPriceSpecification" || spec?.unitText !== "HOUR" || spec?.unitCode !== "HUR") {
          issues.push(`${JSON.stringify(o.name)} 1-hour spec is not a UnitPriceSpecification in HOUR/HUR: ${JSON.stringify(spec)}`);
        }
      }
      const single = singleOffer;
      if (!single || Number(single.price) !== singleHour || Number(single && oneHourSpec(single)?.price) !== singleHour) {
        issues.push(`no 1-hour lesson Offer at ${singleHour}: ${JSON.stringify(single)}`);
      }
      if (!(trialAt >= 0 && trialAt < rateAt && rateAt < singleAt)) {
        issues.push(`lesson Offers are not in trial, package rate, single hour order (${trialAt}, ${rateAt}, ${singleAt})`);
      }
      // Any other lesson-named Offer is the pre-fix shape coming back.
      const known = new Set([trialAt, rateAt, singleAt]);
      offers.forEach((o, i) => {
        // By name or by price: the pre-fix shape renamed ("Golf Coaching" at
        // the single-hour price) must not pass either.
        // A second 0 THB Offer under another name ("Intro Session") is a
        // trial duplicate the /trial/ name match would not count.
        if (!known.has(i) && (/lesson|coach/i.test(String(o.name)) || [0, lowestRate, singleHour].includes(Number(o.price)))) {
          issues.push(`unexpected lesson or 0 THB Offer ${JSON.stringify(o.name)} at ${JSON.stringify(o.price)}`);
        }
        if (/free\b[^.]{0,20}\blesson|complimentary lesson|first lesson (is )?free/i.test(`${o.name} ${o.description}`)) {
          issues.push(`Offer ${JSON.stringify(o.name)} calls the trial a "free lesson"`);
        }
      });
      if (issues.length === 0) {
        pass(`${label} (trial, ${lowestRate}/hr for 50 hours, ${singleHour} single hour)`);
      } else {
        fail(label, issues.join("; "));
      }
      judged++;
    } catch (err) {
      fail(label, (err as Error).message);
    }
  }
  // Pinned by identity, not count: ["/", "/"] holds the length at 2.
  if (judged !== 2 || HOME_LESSON_OFFER_PATHS.join(" ") !== "/ /th/") {
    fail("H3) anti-vacuity", `${judged} of the 2 pinned home pages (/ and /th/) reached a verdict; paths ${JSON.stringify(HOME_LESSON_OFFER_PATHS)}`);
  }
  homeLessonTestsCompleted = true;
}

async function runLlmDiscoverabilityTests() {
  console.log("\n\x1b[1mH) LLM / AI discoverability\x1b[0m");

  // 1) llms.txt is served as plain text with curated content (not intercepted by i18n middleware)
  try {
    const res = await fetch(`${BASE}/llms.txt`, { redirect: "manual" });
    const body = await res.text();
    const ct = res.headers.get("content-type") || "";
    const issues: string[] = [];
    if (res.status !== 200) issues.push(`expected 200, got ${res.status}`);
    if (!ct.includes("text/plain"))
      issues.push(`content-type not text/plain: "${ct}"`);
    if (!body.includes("# LENGOLF")) issues.push('missing "# LENGOLF" heading');
    if (!body.includes("/golf-club-rental/"))
      issues.push("missing key page link");
    // Guide titles/metas may carry {{price}} tokens (lib/site-facts.ts); every
    // surface that prints entry text must interpolate them — a literal '{{'
    // here means a consumer skipped interpolateFacts (this leaked once).
    if (body.includes("{{"))
      issues.push("unresolved '{{' fact token in output");
    // The phone here must be E.164, and BOTH directions are asserted. This
    // file is a machine-readable contact record for AI agents, who are not
    // assumed to be dialling from inside Thailand, so the Thai local format
    // is undiallable and carries no country context. It shipped the local
    // format on two lines until the PHONE_E164 move, and nothing in the suite
    // would have noticed a revert: the checks above assert a heading, a link
    // and the absence of '{{'.
    //
    // The NEGATIVE half is the load-bearing one. Presence of '+66966682335'
    // alone stays green if a future edit prints BOTH forms, which is exactly
    // the drift this is meant to stop -- and 'BUSINESS_INFO.phone' is one
    // character away from PHONE_E164 at the call site. Visible on-page copy
    // deliberately keeps the local format; this rule is scoped to this file.
    if (!body.includes("+66966682335"))
      issues.push("llms.txt does not publish the phone in E.164");
    // Matches the local format in ANY spelling, not just the hyphenated one.
    // BUSINESS_INFO.phoneRaw ("0966682335") is one property access from
    // PHONE_E164 and is the other plausible mis-substitution -- equally
    // undiallable from abroad, and a literal-string check sailed past it.
    const localPhone = /0[\s.()\-–—]*9[\s.()\-–—]*6[\s.()\-–—]*668[\s.()\-–—]*2335/;
    const localHit = body.match(localPhone);
    if (localHit) {
      // Echo the offending LINE, not just the fact. This body includes
      // DB-sourced blog excerpts emitted raw, so a hit can be authored copy
      // ("call us on 096-668-2335") rather than a call-site regression -- and
      // a message naming only E.164 would send the reader to the wrong file.
      const line =
        body.split("\n").find((l) => localPhone.test(l))?.trim().slice(0, 120) ??
        localHit[0];
      issues.push(
        `llms.txt publishes the Thai LOCAL phone format; this surface is machine-readable and must be E.164 only. Offending line: "${line}"`,
      );
    }
    if (issues.length > 0) fail("GET /llms.txt", issues.join("; "));
    else pass("GET /llms.txt (served as text, curated)");
  } catch (err) {
    fail("GET /llms.txt", `fetch error: ${(err as Error).message}`);
  }

  // 1b) llms-full.txt: the long-form companion (app/llms-full.txt/route.ts).
  // The same surface rules as llms.txt (plain text, no '{{', E.164 only), plus
  // CONTENT assertions, because this body prints FAQ prose verbatim: a future
  // FAQ answer quoting "096-668-2335" lands in it with no call-site change.
  //
  // The FAQ assertion must prove every English ANSWER is present, not that N
  // headers are. A count of `Source:` markers alone stayed green under
  // mutation with every answer body dropped, printed as "undefined", or
  // swapped for another locale's text. So each published EN entry's exact
  // block (Source line, answer_intro, answer_body) must appear, AND the marker
  // count must EQUAL the corpus, which is what catches a duplicated or extra
  // block. Both sides read data/faq-pages.ts, and that is the property under
  // test: the route must print that data verbatim.
  //
  // Tables: each heading must exist and hold one row per entry of the static
  // arrays in data/pricing.ts. The getters map those arrays 1:1 (the catalog
  // only rewrites prices), so the row count does not depend on the POS.
  try {
    const { faqPages } = await import("../data/faq-pages");
    const { bayRates, monthlyPackages, lessonPricing, eventPackages } = await import("../data/pricing");
    const enFaqs = faqPages.filter((p) => p.locale === "en" && p.status === "published");
    const res = await fetch(`${BASE}/llms-full.txt`, { redirect: "manual" });
    const body = (await res.text()).replace(/\r\n/g, "\n");
    const ct = res.headers.get("content-type") || "";
    const issues: string[] = [];
    if (res.status !== 200) issues.push(`expected 200, got ${res.status}`);
    if (!ct.includes("text/plain"))
      issues.push(`content-type not text/plain: "${ct}"`);
    if (!body.includes("# LENGOLF")) issues.push('missing "# LENGOLF" heading');
    if (body.includes("{{")) issues.push("unresolved '{{' fact token in output");
    if (!body.includes("+66966682335"))
      issues.push("llms-full.txt does not publish the phone in E.164");
    // Separators include en/em dashes and parentheses, so "096–668–2335" and
    // "+66 (0)96 668 2335" are caught as well as the hyphenated form. The
    // E.164 form holds no "0" and cannot match.
    const localPhone = /0[\s.()\-–—]*9[\s.()\-–—]*6[\s.()\-–—]*668[\s.()\-–—]*2335/;
    const localLine = body.split("\n").find((l) => localPhone.test(l));
    if (localLine)
      issues.push(
        `llms-full.txt publishes the Thai LOCAL phone format; it must be E.164 only. Offending line: "${localLine.trim().slice(0, 120)}"`,
      );
    const tables: [string, number][] = [
      ["## Simulator bay rates", bayRates.length],
      ["## Monthly bay packages", monthlyPackages.length],
      ["## Golf lesson packages", lessonPricing.length],
      ["## Event and party packages", eventPackages.length],
    ];
    const lines = body.split("\n");
    for (const [heading, expectedRows] of tables) {
      const at = lines.findIndex((l) => l.startsWith(heading));
      if (at < 0) {
        issues.push(`missing table section "${heading}"`);
        continue;
      }
      let rows = 0;
      for (let i = at + 1; i < lines.length && lines[i].startsWith("|"); i++) rows++;
      // minus the header row and the |---| separator
      if (expectedRows === 0 || rows - 2 !== expectedRows)
        issues.push(`"${heading}" has ${Math.max(rows - 2, 0)} data row(s), data/pricing.ts has ${expectedRows}`);
    }
    const printed = (body.match(/^Source: https:\/\/www\.len\.golf\/faq\/[^/\s]+\/$/gm) || []).length;
    if (enFaqs.length === 0)
      issues.push("anti-vacuity: 0 published EN FAQ entries in data/faq-pages.ts");
    else if (printed !== enFaqs.length)
      issues.push(`printed ${printed} FAQ pages, data has ${enFaqs.length} published EN entries`);
    // Entries carrying {{lesson…}} fact tokens print the resolved figure, which
    // follows the POS catalog, so each token is matched as a number and every
    // other character must still match exactly. A token left unresolved fails
    // here too: "{{" is not a digit.
    const tokenSlot = /\\\{\\\{\w+\\\}\\\}/g;
    const missing = enFaqs
      .filter((p) => {
        const block = (
          `Source: https://www.len.golf/faq/${p.slug}/\n\n` +
          `${p.content.answer_intro}\n\n${p.content.answer_body}`
        ).replace(/\r\n/g, "\n");
        if (!block.includes("{{")) return !body.includes(block);
        const pattern = block
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
          .replace(tokenSlot, "\\d[\\d,]*");
        return !new RegExp(pattern).test(body);
      })
      .map((p) => p.slug);
    if (missing.length > 0)
      issues.push(
        `${missing.length} EN FAQ answer(s) not printed verbatim, e.g. ${missing.slice(0, 3).join(", ")}`,
      );
    // Discoverability: an agent that reads llms.txt must be told this exists.
    const mapBody = await fetch(`${BASE}/llms.txt`).then((r) => r.text());
    if (!mapBody.includes("https://www.len.golf/llms-full.txt"))
      issues.push("llms.txt does not link to /llms-full.txt");
    if (issues.length > 0) fail("GET /llms-full.txt", issues.join("; "));
    else pass(`GET /llms-full.txt (served as text, ${printed} FAQ answers verbatim, 4 tables)`);
  } catch (err) {
    fail("GET /llms-full.txt", `fetch error: ${(err as Error).message}`);
  }

  // 2) robots.txt explicitly names AI crawlers
  try {
    const res = await fetch(`${BASE}/robots.txt`, { redirect: "follow" });
    const body = await res.text();
    const issues: string[] = [];
    if (res.status !== 200) issues.push(`expected 200, got ${res.status}`);
    for (const bot of ["GPTBot", "PerplexityBot", "ClaudeBot"]) {
      if (!body.includes(bot)) issues.push(`missing ${bot}`);
    }
    if (issues.length > 0) fail("GET /robots.txt", issues.join("; "));
    else pass("GET /robots.txt (names AI crawlers)");
  } catch (err) {
    fail("GET /robots.txt", `fetch error: ${(err as Error).message}`);
  }

  // 3) Business hours, geo and identity agree with BUSINESS_INFO in EVERY
  // JSON-LD node, in BOTH hours spellings. This used to be a substring check
  // for '"opens":"10:00"', which only matches the openingHoursSpecification
  // form. All 85 /location/* pages shipped the TEXT form ("openingHours":
  // "Mo-Su 10:00-23:00", from location_pages.schema_markup) and stayed green
  // (measured 2026-10-07); the check also fetched only `/`, which renders no
  // DB node. Now: every node on both pages is walked, nested ones too, and
  // each hours statement in either form must say 09:00-23:00.
  //
  // The /location/ page is load-bearing: it is the only route that ever
  // rendered a DB-sourced business node. It now renders a WebPage built by
  // getLocationWebPageJsonLd, and the checks below pin that shape, so moving
  // the page back to printing the DB blob goes red on the missing WebPage
  // and on the extra id-less business node, whatever the blob says.
  {
    const { BUSINESS_INFO, SITE_URL } = await import("../lib/constants");
    const ENTITY_ID = `${SITE_URL}/#organization`;
    const OPENS = "09:00";
    const CLOSES = "23:00";
    const LOCATION_PAGE = "/location/golf-near-sathorn/";
    const HOURS_PAGES = ["/", LOCATION_PAGE];
    // Pinned by identity, not length: a counter compared to the list's own
    // length passed with the list cut to ["/"] while the /location/ page
    // rendered the DB blob (measured). The location branch is keyed on the
    // same constant and counted, so renaming its condition cannot skip it.
    for (const required of ["/", "/location/golf-near-sathorn/"]) {
      if (!HOURS_PAGES.includes(required))
        fail("Business hours/geo/identity JSON-LD", `required page ${required} is not in HOURS_PAGES`);
    }
    let pagesJudged = 0;
    let locationBranchJudged = 0;
    for (const path of HOURS_PAGES) {
      const label = `Business hours/geo/identity JSON-LD on ${path}`;
      try {
        const res = await fetch(`${BASE}${path}`, { redirect: "manual" });
        const body = await res.text();
        const issues: string[] = [];
        if (res.status !== 200) issues.push(`expected 200, got ${res.status}`);
        // Raw-string guards first: they still fire if a block fails to parse.
        if (body.includes('"opens":"10:00"')) issues.push('stale "opens":"10:00" present');
        if (/"openingHours":\s*(?:\[[^\]]*)?"[^"]*10:00/.test(body))
          issues.push('stale "openingHours" text form with 10:00 present');

        // Match on the opening TAG only. Next's inline RSC payload scripts
        // also contain the text "application/ld+json" (they serialize the
        // tree), and they are not JSON, so a body-wide match would report
        // them as unparseable blocks.
        const chunks = body
          .split("<script")
          .filter((c) => c.slice(0, c.indexOf(">")).includes("application/ld+json"));
        const blocks: unknown[] = [];
        for (const chunk of chunks) {
          const start = chunk.indexOf(">") + 1;
          const end = chunk.indexOf("</script>");
          try {
            blocks.push(JSON.parse(chunk.slice(start, end)));
          } catch {
            issues.push("an application/ld+json block does not parse");
          }
        }
        // Every object at any depth, so a nested node (a @graph member, a
        // publisher, an `about`) cannot hide a stale value.
        const objects: Record<string, unknown>[] = [];
        const walk = (v: unknown) => {
          if (Array.isArray(v)) v.forEach(walk);
          else if (v && typeof v === "object") {
            objects.push(v as Record<string, unknown>);
            Object.values(v as Record<string, unknown>).forEach(walk);
          }
        };
        blocks.forEach(walk);
        const typeIs = (n: Record<string, unknown>, t: string) =>
          Array.isArray(n["@type"]) ? (n["@type"] as unknown[]).includes(t) : n["@type"] === t;

        let hoursStatements = 0;
        for (const o of objects) {
          const text = o.openingHours;
          for (const h of Array.isArray(text) ? text : text === undefined ? [] : [text]) {
            hoursStatements++;
            // EVERY range in the string: "Mo-Fr 09:00-23:00, Sa-Su 09:00-22:00"
            // passed a first-match read (measured).
            const ranges = [...String(h).matchAll(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/g)];
            if (ranges.length === 0 || ranges.some((m) => m[1] !== OPENS || m[2] !== CLOSES))
              issues.push(`openingHours "${String(h)}" is not ${OPENS}-${CLOSES}`);
          }
          const spec = o.openingHoursSpecification;
          for (const sp of Array.isArray(spec) ? spec : spec === undefined ? [] : [spec]) {
            hoursStatements++;
            const r = sp as Record<string, unknown>;
            if (r.opens !== OPENS || r.closes !== CLOSES)
              issues.push(`openingHoursSpecification ${String(r.opens)}-${String(r.closes)} is not ${OPENS}-${CLOSES}`);
          }
          // Every coordinate pair on these two pages must be the canonical
          // point: neither page describes any other place. Read from ANY
          // object holding latitude/longitude (a GeoCoordinates, or a node
          // stating them directly), not only nodes named LENGOLF, which let a
          // nested Place with another name carry the old point (measured).
          // The DB blobs carried 13.7437,100.5436, ~59 m off.
          if (o.latitude !== undefined || o.longitude !== undefined) {
            if (Number(o.latitude) !== BUSINESS_INFO.coordinates.lat || Number(o.longitude) !== BUSINESS_INFO.coordinates.lng)
              issues.push(`coordinates ${String(o.latitude)},${String(o.longitude)} are not BUSINESS_INFO.coordinates`);
          }
          // Anything carrying the business '@id' is merged into one entity by
          // consumers, so its url must be the business URL, not a page URL.
          if (o["@id"] === ENTITY_ID && o.url !== undefined && o.url !== SITE_URL)
            issues.push(`node with '@id' ${ENTITY_ID} has url ${String(o.url)}, expected ${SITE_URL}`);
        }
        // Anti-vacuity: the layout's EntertainmentBusiness states hours on
        // every page, so zero statements means the walk saw nothing.
        if (hoursStatements === 0) issues.push("no opening-hours statement found in any JSON-LD node");
        // ...and the walk must have gone below the top level: the publisher
        // is nested under WebSite, and a top-level-only walk kept the hours
        // count at 1 while never reading it (measured).
        if (!objects.some((o) => typeIs(o, "Organization") && o["@id"] === ENTITY_ID))
          issues.push(`walk never reached the nested publisher Organization with '@id' ${ENTITY_ID}`);

        const top = blocks.filter((b): b is Record<string, unknown> => !!b && typeof b === "object" && !Array.isArray(b));
        if (!top.some((b) => typeIs(b, "EntertainmentBusiness") && b["@id"] === ENTITY_ID))
          issues.push(`no EntertainmentBusiness with '@id' ${ENTITY_ID}`);
        if (path === LOCATION_PAGE) {
          locationBranchJudged++;
          const pageUrl = `${SITE_URL}${path}`;
          const wp = top.find((b) => typeIs(b, "WebPage"));
          if (!wp) issues.push("no WebPage node (getLocationWebPageJsonLd)");
          else {
            if (wp.url !== pageUrl || wp["@id"] !== pageUrl)
              issues.push(`WebPage url/@id ${String(wp.url)} / ${String(wp["@id"])}, expected ${pageUrl}`);
            const about = wp.about as Record<string, unknown> | undefined;
            if (about?.["@id"] !== ENTITY_ID) issues.push(`WebPage.about '@id' is ${String(about?.["@id"])}, expected ${ENTITY_ID}`);
          }
          // The DB blob was an id-less LocalBusiness. Any node, at any depth,
          // NAMED as the business, other than the WebSite and this WebPage, is
          // a statement about the business and must carry the shared '@id';
          // without it it is a second, unlinked LENGOLF entity. Keyed on the
          // name, not a type list: a list of LocalBusiness/EntertainmentBusiness
          // let an id-less SportsActivityLocation through, and a top-level-only
          // read let one nested under `mentions` through (both measured).
          const stray = objects.filter(
            (b) =>
              b.name === BUSINESS_INFO.name &&
              !typeIs(b, "WebSite") &&
              !typeIs(b, "WebPage") &&
              b["@id"] !== ENTITY_ID,
          );
          if (stray.length > 0) issues.push(`${stray.length} business node(s) without '@id' ${ENTITY_ID}`);
        } else if (!body.includes(`"opens":"${OPENS}"`)) {
          issues.push(`LocalBusiness schema missing "opens":"${OPENS}"`);
        }
        if (issues.length > 0) fail(label, issues.join("; "));
        else pass(`${label} (${hoursStatements} hours statement(s), all ${OPENS}-${CLOSES})`);
      } catch (err) {
        fail(label, `fetch error: ${(err as Error).message}`);
      }
      pagesJudged++;
    }
    if (pagesJudged !== HOURS_PAGES.length)
      fail("Business hours/geo/identity JSON-LD", `judged ${pagesJudged} of ${HOURS_PAGES.length} pages`);
    if (locationBranchJudged !== 1)
      fail("Business hours/geo/identity JSON-LD", `the /location/ checks ran ${locationBranchJudged} time(s), expected 1`);
  }

  // 4) Visible FAQ copy must match the corrected hours (no stale "10 AM" opening on the blog FAQ)
  try {
    const res = await fetch(`${BASE}/blog/`, { redirect: "follow" });
    const body = await res.text();
    if (body.includes("from 10 AM to 11 PM")) {
      fail(
        "Blog FAQ opening-hours copy",
        'stale "from 10 AM to 11 PM" still rendered',
      );
    } else if (!body.includes("from 9 AM to 11 PM")) {
      fail(
        "Blog FAQ opening-hours copy",
        'expected "from 9 AM to 11 PM" not found in blog FAQ',
      );
    } else {
      pass("Blog FAQ opening-hours copy (9 AM, matches schema)");
    }
  } catch (err) {
    fail(
      "Blog FAQ opening-hours copy",
      `fetch error: ${(err as Error).message}`,
    );
  }

  // 5) Sitemap must have no duplicate <loc> URLs (guards against duplicate slugs in any page-data source)
  try {
    const res = await fetch(`${BASE}/sitemap.xml`, { redirect: "follow" });
    const body = await res.text();
    const locs = [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    const seen = new Set<string>();
    const dupes = new Set<string>();
    for (const loc of locs) {
      if (seen.has(loc)) dupes.add(loc);
      seen.add(loc);
    }
    if (dupes.size > 0) {
      fail(
        "Sitemap unique URLs",
        `${dupes.size} duplicate <loc>: ${[...dupes].slice(0, 3).join(", ")}`,
      );
    } else {
      pass(`Sitemap unique URLs (${locs.length} entries, no duplicates)`);
    }
  } catch (err) {
    fail("Sitemap unique URLs", `fetch error: ${(err as Error).message}`);
  }

  // 6) Every page advertises llms.txt via an HTTP Link header, appended in
  // middleware.ts (withLlmsLink). Middleware, not next.config headers() and
  // not metadata: page-level `alternates` (canonical) would per-key-replace a
  // layout-level alternates.types, the og:site_name failure shape. (Before
  // `alternateLinks: false`, next-intl's own hreflang `link` header also
  // replaced a config-attached Link; it no longer exists, see 6b.) Assert on
  // the homepage; every page route flows through the same middleware return.
  // TWO fetches, because middleware.ts has two decorated return paths and one
  // URL cannot cover both. `/` takes the ordinary return; an untranslated path
  // requested by a non-English browser takes the /en-fallback REWRITE branch.
  // Asserting only `/` left that branch unguarded: deleting its withLlmsLink()
  // call kept every gate green while stripping the header from every page a
  // ja/ko/zh/th browser sees on an untranslated route (measured by mutation).
  //
  // Attributes are asserted on the llms ENTRY, found by splitting the header
  // on the entry boundary. The header is now the llms entry alone, but the
  // split stays so an entry added later (a second Link) cannot hide ours.
  const llmsLinkChecks: { label: string; url: string; headers?: Record<string, string> }[] = [
    { label: "/", url: `${BASE}/` },
    {
      label: "/golf-in-thailand-guide/ (Accept-Language: ja -> /en rewrite)",
      url: `${BASE}/golf-in-thailand-guide/`,
      headers: { "Accept-Language": "ja-JP,ja;q=0.9" },
    },
  ];
  for (const check of llmsLinkChecks) {
    try {
      const res = await fetch(check.url, {
        redirect: "follow",
        headers: check.headers,
      });
      const link = res.headers.get("link") || "";
      const issues: string[] = [];
      // Split on the entry boundary: ", " only where the next entry opens "<".
      const entry = link
        .split(/,\s*(?=<)/)
        .find((e) => e.includes("/llms.txt>"));
      if (!entry) {
        issues.push(
          `no llms.txt entry in Link header (got: "${link.slice(0, 140)}")`,
        );
      } else {
        if (!entry.includes("<https://www.len.golf/llms.txt>"))
          issues.push(`llms entry points at the wrong URL: "${entry}"`);
        if (!/rel="?alternate"?/.test(entry))
          issues.push(`llms entry missing rel="alternate": "${entry}"`);
        if (!/type="?text\/plain"?/.test(entry))
          issues.push(`llms entry missing type="text/plain": "${entry}"`);
      }
      if (issues.length > 0)
        fail(`llms.txt Link header ${check.label}`, issues.join("; "));
      else pass(`llms.txt Link header ${check.label}`);
    } catch (err) {
      fail(
        `llms.txt Link header ${check.label}`,
        `fetch error: ${(err as Error).message}`,
      );
    }
  }

  // 6b) The HTTP Link header must not advertise hreflang for a locale the
  // registry does not serve. next-intl's middleware emitted `rel="alternate";
  // hreflang=...` for ALL five locales plus x-default on every non-redirect
  // page, blind to lib/translated-routes.ts, until `alternateLinks: false` in
  // i18n/routing.ts: /privacy-policy/ advertised th/ko/ja/zh URLs that 301 to
  // English. This guards "no phantom locales", NOT "header absent": a header
  // naming exactly the served locales would pass, as would no header at all.
  // Two hardcoded fixtures, an EN-only route and an EN+TH route; the served
  // set comes from getLocalesForPath (the sitemap's own source) and each
  // fixture must leave at least `minUnserved` locales unserved or the check is
  // vacuous. REQUIRED_HREFLANG_FIXTURES pins identity AND minUnserved with its
  // own length floor, because the loop compares against its own list (an
  // emptied list iterates zero times and prints nothing). Each response must
  // be the real page (200, ending at the requested path), since "no hreflang"
  // is also what a 404 looks like. An entry that mentions hreflang but cannot
  // be parsed fails rather than reading as "advertises nothing".
  {
    const { getLocalesForPath } = await import("../lib/translated-routes");
    const REQUIRED_HREFLANG_FIXTURES = [
      { path: "/privacy-policy/", minUnserved: 4 },
      { path: "/golf-club-specs/", minUnserved: 3 },
    ];
    const MIN_HREFLANG_FIXTURES = 2;
    const hreflangChecks = [
      { path: "/privacy-policy/", minUnserved: 4 },
      { path: "/golf-club-specs/", minUnserved: 3 },
    ];
    if (
      hreflangChecks.length < MIN_HREFLANG_FIXTURES ||
      JSON.stringify(hreflangChecks) !== JSON.stringify(REQUIRED_HREFLANG_FIXTURES)
    )
      fail(
        "Link header hreflang fixtures",
        `fixture list drifted from the pinned identity (${JSON.stringify(hreflangChecks)})`,
      );
    let judged = 0;
    for (const check of hreflangChecks) {
      const label = `Link header hreflang ⊆ registry ${check.path}`;
      try {
        const served = new Set<string>(getLocalesForPath(check.path));
        const unserved = ["en", "th", "ko", "ja", "zh"].filter((l) => !served.has(l));
        if (unserved.length < check.minUnserved) {
          fail(
            label,
            `fixture no longer discriminates: only ${unserved.length} unserved locale(s) (${unserved.join(",")}), expected >= ${check.minUnserved}. Pick another EN-only / EN+TH route.`,
          );
          judged++;
          continue;
        }
        const res = await fetch(`${BASE}${check.path}`, { redirect: "follow" });
        const finalPath = new URL(res.url).pathname;
        if (res.status !== 200 || finalPath !== check.path) {
          fail(
            label,
            `not the real page: status ${res.status}, ended at ${finalPath} (an absent hreflang proves nothing here)`,
          );
          judged++;
          continue;
        }
        const link = res.headers.get("link") || "";
        const issues: string[] = [];
        const advertised: string[] = [];
        for (const entry of link.split(/,\s*(?=<)/)) {
          if (!/hreflang/i.test(entry)) continue;
          const m = /hreflang="([A-Za-z0-9-]+)"/i.exec(entry);
          if (!m) issues.push(`unparsable hreflang entry: "${entry.slice(0, 120)}"`);
          else advertised.push(m[1].toLowerCase());
        }
        const leaked = advertised.filter((l) => l !== "x-default" && !served.has(l));
        if (leaked.length > 0)
          issues.push(
            `Link header advertises hreflang ${leaked.join(",")} the registry does not serve (those URLs 301 to English); got: "${link.slice(0, 200)}"`,
          );
        if (issues.length > 0) fail(label, issues.join("; "));
        else pass(label);
      } catch (err) {
        fail(label, `fetch error: ${(err as Error).message}`);
      }
      judged++;
    }
    if (judged !== hreflangChecks.length)
      fail("Link header hreflang coverage", `judged ${judged} of ${hreflangChecks.length} fixtures`);
  }

  // 7) IndexNow key file: exactly one 32-hex .txt in public/, its stem equals
  // the KEY constant in scripts/indexnow-ping.ts, and the server returns it
  // with the stem as its body (that equality is IndexNow's own ownership
  // check). Drift between the script's KEY and the served file is the silent
  // failure mode: the API accepts the ping with HTTP 200 and then discards it
  // during async key validation, so nothing else can ever go red.
  try {
    const fs = await import("fs");
    const path = await import("path");
    const pubDir = path.join(__dirname, "..", "public");
    const keyFiles = fs
      .readdirSync(pubDir)
      .filter((f) => /^[0-9a-f]{32}\.txt$/.test(f));
    const issues: string[] = [];
    if (keyFiles.length !== 1) {
      issues.push(`expected exactly 1 IndexNow key file in public/, found ${keyFiles.length}`);
    } else {
      const stem = keyFiles[0].replace(/\.txt$/, "");
      const script = fs.readFileSync(
        path.join(__dirname, "indexnow-ping.ts"),
        "utf-8",
      );
      const keyMatch = script.match(/const KEY = '([0-9a-f]{32})'/);
      if (!keyMatch) issues.push("indexnow-ping.ts KEY constant not found");
      else if (keyMatch[1] !== stem)
        issues.push(`KEY in indexnow-ping.ts (${keyMatch[1]}) != public/ key file (${stem})`);
      const res = await fetch(`${BASE}/${keyFiles[0]}`, { redirect: "manual" });
      if (res.status !== 200) issues.push(`GET /${keyFiles[0]} returned ${res.status}`);
      else if ((await res.text()).trim() !== stem)
        issues.push(`served key file body != key`);
    }
    if (issues.length > 0) fail("IndexNow key file", issues.join("; "));
    else pass("IndexNow key file (served, matches ping script)");
  } catch (err) {
    fail("IndexNow key file", `error: ${(err as Error).message}`);
  }

  // 7b) Deploy marker: /deploy-sha.txt serves the commit the build was made
  // from. deploy-check.yml's poller (scripts/wait-for-deploy.ts) reads it after
  // every push to main, and IndexNow waits on that; if it breaks (moved under
  // app/[locale], caught by the middleware matcher, stops reading the env var)
  // every push reports a missed deploy and nothing is pinged. CI builds with
  // VERCEL_GIT_COMMIT_SHA and runs this with EXPECTED_DEPLOY_SHA set to the
  // same commit, so this asserts the exact value rather than the shape. The
  // shape-only fallback exists for local runs and is refused under CI, or
  // dropping the env var from ci.yml would quietly weaken the check.
  //
  // The equality proves the route captured the SHA at build time, NOT that it
  // is static: giving "Start server" the env too, or inlining it through
  // next.config.js `env`, would let a dynamic route pass. `x-nextjs-prerender:
  // 1` closes that, because `next start` sets it only on a response served
  // from the prerender cache (base-server.js, the `isSSG` branch; the header
  // section G2 relies on). Static is what keeps the marker at zero function
  // invocations for a poller that reads it every 30s.
  try {
    const expected = process.env.EXPECTED_DEPLOY_SHA;
    const res = await fetch(`${BASE}/deploy-sha.txt`, { redirect: "manual" });
    const body = (await res.text()).trim();
    const issues: string[] = [];
    if (res.status !== 200) issues.push(`GET /deploy-sha.txt returned ${res.status}`);
    if (!(res.headers.get("content-type") ?? "").startsWith("text/plain"))
      issues.push(`content-type "${res.headers.get("content-type")}", want text/plain`);
    if (!/noindex/.test(res.headers.get("x-robots-tag") ?? ""))
      issues.push("missing X-Robots-Tag: noindex");
    if (res.headers.get("x-nextjs-prerender") !== "1")
      issues.push(
        `x-nextjs-prerender is ${JSON.stringify(res.headers.get("x-nextjs-prerender"))}, want "1": the marker is not served from the prerender cache (did it lose force-static?)`,
      );
    if (expected) {
      if (body !== expected) issues.push(`body "${body}" != EXPECTED_DEPLOY_SHA ${expected}`);
    } else if (process.env.CI) {
      issues.push("EXPECTED_DEPLOY_SHA is unset under CI (ci.yml must pass the built commit)");
    } else if (!/^([0-9a-f]{40}|unknown)$/.test(body)) {
      issues.push(`body "${body.slice(0, 60)}" is neither a commit SHA nor "unknown"`);
    }
    if (issues.length > 0) fail("Deploy marker /deploy-sha.txt", issues.join("; "));
    else pass(`Deploy marker /deploy-sha.txt (${expected ? "equals the built commit" : `shape only: ${body}`})`);
  } catch (err) {
    fail("Deploy marker /deploy-sha.txt", `error: ${(err as Error).message}`);
  }

  // 8) FAQ pages carry dateModified in their FAQPage JSON-LD — the freshness
  // signal answer engines use to trust price-sensitive Q&A. Parse the node,
  // don't substring the page: a dateModified in some OTHER node must not
  // satisfy a check about this one.
  try {
    const res = await fetch(`${BASE}/faq/can-i-rent-golf-clubs-in-bangkok/`, {
      redirect: "follow",
    });
    const body = await res.text();
    const blocks = [
      ...body.matchAll(
        /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
      ),
    ].map((m) => m[1]);
    const faqNode = blocks
      .map((b) => {
        try {
          return JSON.parse(b);
        } catch {
          return null;
        }
      })
      .find((n) => n && n["@type"] === "FAQPage");
    if (!faqNode) {
      fail("FAQ dateModified", "no FAQPage JSON-LD node found");
    } else if (
      typeof faqNode.dateModified !== "string" ||
      !/^\d{4}-\d{2}-\d{2}/.test(faqNode.dateModified)
    ) {
      fail(
        "FAQ dateModified",
        `FAQPage.dateModified missing or not ISO: ${JSON.stringify(faqNode.dateModified)}`,
      );
    } else {
      pass(`FAQ dateModified (FAQPage node dated ${faqNode.dateModified.slice(0, 10)})`);
    }
  } catch (err) {
    fail("FAQ dateModified", `fetch error: ${(err as Error).message}`);
  }
  llmTestsCompleted = true;
}

/**
 * Set on the LAST line of runLlmDiscoverabilityTests and checked by main(),
 * the seoTestsCompleted pattern. Measured: `if (issues.length > 0) return;`
 * inside the hours block skipped every later H check and exited green.
 */
let llmTestsCompleted = false;

// ── I) Translated-guide/FAQ registry consistency ─────────────────────
// The middleware allowlist (lib/translated-routes.ts) cannot import the
// content data (it's bundled into the edge middleware), so nothing at build
// time ties the two lists together. This check makes drift fail CI in both
// directions: a locale-tagged guide/FAQ missing from the registry would be
// built but 301'd away (translation silently unreachable); a registry entry
// without data would 200 through the middleware into a notFound() while
// hreflang/sitemap advertise the 404ing URL.

async function runRegistryConsistencyTests() {
  console.log("\n\x1b[1mI) Translated-guide/FAQ registry consistency\x1b[0m");
  const { explainerPages } = await import("../data/explainer-pages");
  const { getRegisteredGuidePaths, ALL_LOCALES } =
    await import("../lib/translated-routes");

  for (const locale of ALL_LOCALES) {
    if (locale === "en") continue;
    const fromData = new Set(
      explainerPages
        .filter((p) => p.locale === locale && p.status === "published")
        .map((p) => `/guide/${p.slug}`),
    );
    const fromRegistry = new Set(getRegisteredGuidePaths(locale));
    const missingInRegistry = [...fromData].filter((p) => !fromRegistry.has(p));
    const missingInData = [...fromRegistry].filter((p) => !fromData.has(p));

    if (missingInRegistry.length === 0 && missingInData.length === 0) {
      pass(
        `Registry ⇄ data in sync for '${locale}' (${fromData.size} translated guides)`,
      );
    } else {
      if (missingInRegistry.length > 0) {
        fail(
          `Registry missing '${locale}' guide(s)`,
          `${missingInRegistry.join(", ")} — add to ${locale}.staticRoutes in lib/translated-routes.ts or the translation is unreachable (middleware 301s it)`,
        );
      }
      if (missingInData.length > 0) {
        fail(
          `Registry lists '${locale}' guide(s) with no data`,
          `${missingInData.join(", ")} — remove from lib/translated-routes.ts or add a locale:'${locale}' entry in data/explainer-pages.ts (currently 404s while advertised in hreflang)`,
        );
      }
    }
  }

  // FAQ pages — same drift guard as the guide loop above, for data/faq-pages.ts
  // locale-tagged entries vs. the '/faq/...' allowlist entries in
  // lib/translated-routes.ts (getRegisteredFaqPaths).
  const { faqPages } = await import("../data/faq-pages");
  const { getRegisteredFaqPaths } = await import("../lib/translated-routes");

  for (const locale of ALL_LOCALES) {
    if (locale === "en") continue;
    const fromData = new Set(
      faqPages
        .filter((p) => p.locale === locale && p.status === "published")
        .map((p) => `/faq/${p.slug}`),
    );
    const fromRegistry = new Set(getRegisteredFaqPaths(locale));
    const missingInRegistry = [...fromData].filter((p) => !fromRegistry.has(p));
    const missingInData = [...fromRegistry].filter((p) => !fromData.has(p));

    if (missingInRegistry.length === 0 && missingInData.length === 0) {
      pass(
        `FAQ registry ⇄ data in sync for '${locale}' (${fromData.size} translated FAQs)`,
      );
    } else {
      if (missingInRegistry.length > 0) {
        fail(
          `Registry missing '${locale}' FAQ(s)`,
          `${missingInRegistry.join(", ")} — add to ${locale}.staticRoutes in lib/translated-routes.ts or the translation is unreachable (middleware 301s it)`,
        );
      }
      if (missingInData.length > 0) {
        fail(
          `Registry lists '${locale}' FAQ(s) with no data`,
          `${missingInData.join(", ")} — remove from lib/translated-routes.ts or add a locale:'${locale}' entry in data/faq-pages.ts (currently 404s while advertised in hreflang)`,
        );
      }
    }
  }
}

// ── J) Translated region-hub registry consistency ───────────────────
// Same drift guard as section I, for golf-course REGION HUBS. The middleware
// allowlist (lib/translated-routes.ts) cannot import data/golf-courses-i18n.ts
// (edge-bundled), so nothing at build time ties the two lists together. This
// fails CI in both directions: a translated hub missing from the registry is
// built but 301'd away (translation unreachable); a registry entry without a
// translation would 200 into the EN-fallback while hreflang/sitemap advertise it.

async function runRegionHubRegistryConsistencyTests() {
  console.log("\n\x1b[1mJ) Translated region-hub registry consistency\x1b[0m");
  const { getTranslatedRegionHubParams } =
    await import("../data/golf-courses-i18n");
  const { getRegisteredRegionHubPaths, ALL_LOCALES } =
    await import("../lib/translated-routes");

  // Per-locale sets of '/golf-courses/<region>' paths from the data file.
  const dataByLocale: Record<string, Set<string>> = {};
  for (const { locale, region } of getTranslatedRegionHubParams()) {
    (dataByLocale[locale] ??= new Set<string>()).add(`/golf-courses/${region}`);
  }

  for (const locale of ALL_LOCALES) {
    if (locale === "en") continue;
    const fromData = dataByLocale[locale] ?? new Set<string>();
    const fromRegistry = new Set(getRegisteredRegionHubPaths(locale));
    const missingInRegistry = [...fromData].filter((p) => !fromRegistry.has(p));
    const missingInData = [...fromRegistry].filter((p) => !fromData.has(p));

    if (missingInRegistry.length === 0 && missingInData.length === 0) {
      pass(
        `Region-hub registry ⇄ data in sync for '${locale}' (${fromData.size} translated hubs)`,
      );
    } else {
      if (missingInRegistry.length > 0) {
        fail(
          `Registry missing '${locale}' region hub(s)`,
          `${missingInRegistry.join(", ")} — add to ${locale}.staticRoutes in lib/translated-routes.ts or the translation is unreachable (middleware 301s it)`,
        );
      }
      if (missingInData.length > 0) {
        fail(
          `Registry lists '${locale}' region hub(s) with no data`,
          `${missingInData.join(", ")} — remove from lib/translated-routes.ts or add a translation in data/golf-courses-i18n.ts (currently serves EN fallback while advertised in hreflang)`,
        );
      }
    }
  }
}

// ── J2) Translated price-tier registry consistency ──────────────────
// Same drift guard as section J, for the golf-course PRICE-TIER pages. The
// middleware allowlist (lib/translated-routes.ts) cannot import
// data/price-tiers.ts (edge-bundled), so nothing at build time ties the two
// lists together. Fails CI in both directions: a translated tier missing from
// the registry is built but 301'd away (translation unreachable); a registry
// entry without a translation would 200 into the EN-fallback while
// hreflang/sitemap advertise it.

async function runPriceTierRegistryConsistencyTests() {
  console.log("\n\x1b[1mJ2) Translated price-tier registry consistency\x1b[0m");
  const { getTranslatedPriceTierParams } = await import("../data/price-tiers");
  const { getRegisteredPriceTierPaths, ALL_LOCALES } =
    await import("../lib/translated-routes");

  // Per-locale sets of '/golf-courses/under/<tier>' paths from the data file.
  const dataByLocale: Record<string, Set<string>> = {};
  for (const { locale, tier } of getTranslatedPriceTierParams()) {
    (dataByLocale[locale] ??= new Set<string>()).add(
      `/golf-courses/under/${tier}`,
    );
  }

  for (const locale of ALL_LOCALES) {
    if (locale === "en") continue;
    const fromData = dataByLocale[locale] ?? new Set<string>();
    const fromRegistry = new Set(getRegisteredPriceTierPaths(locale));
    const missingInRegistry = [...fromData].filter((p) => !fromRegistry.has(p));
    const missingInData = [...fromRegistry].filter((p) => !fromData.has(p));

    if (missingInRegistry.length === 0 && missingInData.length === 0) {
      pass(
        `Price-tier registry ⇄ data in sync for '${locale}' (${fromData.size} translated tiers)`,
      );
    } else {
      if (missingInRegistry.length > 0) {
        fail(
          `Registry missing '${locale}' price tier(s)`,
          `${missingInRegistry.join(", ")} — add to ${locale}.staticRoutes in lib/translated-routes.ts or the translation is unreachable (middleware 301s it)`,
        );
      }
      if (missingInData.length > 0) {
        fail(
          `Registry lists '${locale}' price tier(s) with no data`,
          `${missingInData.join(", ")} — remove from lib/translated-routes.ts or add a translation in data/price-tiers.ts PRICE_TIER_I18N (currently serves EN fallback while advertised in hreflang)`,
        );
      }
    }
  }
}

// ── J3) Translated course-detail registry consistency ───────────────
// Same drift guard as sections J/J2, for the golf-course DETAIL pages
// ([region]/[slug]). The middleware allowlist (lib/translated-routes.ts)
// cannot import data/golf-courses-i18n.ts (edge-bundled), so nothing at
// build time ties the two lists together. Fails CI in both directions: a
// COURSE_DETAIL_I18N triple missing from the registry is built but 301'd
// away (translation unreachable); a registry entry without a triple never
// gets generateStaticParams output, which dynamicParams=false turns into a
// HARD 404 that hreflang/sitemap advertise (worse than the hub case's
// EN-fallback 200 — see also the liveness check in section L2).

async function runCourseDetailRegistryConsistencyTests() {
  console.log(
    "\n\x1b[1mJ3) Translated course-detail registry consistency\x1b[0m",
  );
  const { getTranslatedCourseDetailPaths } =
    await import("../data/golf-courses-i18n");
  const { getRegisteredCourseDetailPaths, ALL_LOCALES } =
    await import("../lib/translated-routes");

  for (const locale of ALL_LOCALES) {
    if (locale === "en") continue;
    const fromData = new Set(getTranslatedCourseDetailPaths(locale));
    const fromRegistry = new Set(getRegisteredCourseDetailPaths(locale));
    const missingInRegistry = [...fromData].filter((p) => !fromRegistry.has(p));
    const missingInData = [...fromRegistry].filter((p) => !fromData.has(p));

    if (missingInRegistry.length === 0 && missingInData.length === 0) {
      pass(
        `Course-detail registry ⇄ data in sync for '${locale}' (${fromData.size} translated course details)`,
      );
    } else {
      if (missingInRegistry.length > 0) {
        fail(
          `Registry missing '${locale}' course detail(s)`,
          `${missingInRegistry.join(", ")} — add to ${locale}.staticRoutes in lib/translated-routes.ts or the translation is unreachable (middleware 301s it)`,
        );
      }
      if (missingInData.length > 0) {
        fail(
          `Registry lists '${locale}' course detail(s) with no data`,
          `${missingInData.join(", ")} — remove from lib/translated-routes.ts or add the triple to COURSE_DETAIL_I18N in data/golf-courses-i18n.ts (dynamicParams=false makes this a HARD 404 while advertised in hreflang)`,
        );
      }
    }
  }
}

// ── K) Data-driven internal-link liveness ───────────────────────────
// Complement to scripts/validate-internal-links.ts: the static validator
// covers the six SEO sections (/faq, /guide, /cost, /best, /activities,
// /hotels) but deliberately skips DB-driven prefixes (/location,
// /golf-courses) and core routes — the near-chidlom slug typos shipped
// through exactly that gap. This section fetches every related_slugs path
// OUTSIDE the statically-validated prefixes against the live (DB-backed)
// server and fails on 404.

async function runDataLinkLivenessTests() {
  console.log("\n\x1b[1mK) Data-driven internal-link liveness\x1b[0m");
  // Derived from the canonical section map (lib/seo-pages.ts): paths under
  // these prefixes are validated statically by validate-internal-links.ts
  // and skipped here; everything else gets a live fetch.
  const { PAGE_DATA_MAP, ROUTE_PREFIX_TO_TYPE } =
    await import("../lib/seo-pages");
  const STATIC_PREFIXES = new Set(Object.keys(ROUTE_PREFIX_TO_TYPE));

  const paths = new Set<string>();
  for (const pages of Object.values(PAGE_DATA_MAP)) {
    for (const p of pages) {
      if (p.status !== "published") continue;
      for (const link of p.related_slugs ?? []) {
        const clean = link.split(/[?#]/)[0];
        const first = clean.split("/").filter(Boolean)[0];
        if (first && !STATIC_PREFIXES.has(first)) paths.add(clean);
      }
    }
  }

  for (const path of [...paths].sort()) {
    const target = path.endsWith("/") ? path : `${path}/`;
    try {
      const res = await fetch(`${BASE}${target}`, { redirect: "follow" });
      if (res.status !== 404) {
        pass(`${path} resolves (${res.status})`);
      } else {
        fail(
          `${path} is a 404`,
          "related_slugs entry points at a missing page — fix the slug or remove the link (prefix not covered by validate-internal-links.ts)",
        );
      }
    } catch (err) {
      fail(`${path} fetch error`, String(err));
    }
  }
}

// ── L) Blog translated-slug registry liveness ───────────────────────
// data/blog-translated-slugs.ts is a committed mirror of the DB's
// blog_post_translations (the edge middleware can't query the DB). The
// dangerous drift direction is data-file-AHEAD-of-DB: the middleware lets
// /<locale>/blog/<slug> through, but generateStaticParams (DB-driven) never
// prebuilt it, and dynamicParams=false turns that into a hard 404 that
// hreflang advertises. Fetching every registered path catches that in CI
// without DB access. (The other direction — data file BEHIND the DB — is a
// graceful 301-to-EN and is caught by `npm run validate:blog-slugs`.)
async function runBlogRegistryLivenessTests() {
  console.log("\n\x1b[1mL) Blog translated-slug registry liveness\x1b[0m");
  const { getRegisteredBlogPaths, ALL_LOCALES } =
    await import("../lib/translated-routes");

  for (const locale of ALL_LOCALES) {
    if (locale === "en") continue;
    const paths = getRegisteredBlogPaths(locale);
    if (paths.length === 0) continue; // th has no blog translations
    let ok = 0;
    for (const path of paths) {
      const target = `/${locale}${path}/`;
      try {
        const res = await fetch(`${BASE}${target}`, { redirect: "manual" });
        if (res.status === 200) {
          ok++;
        } else {
          fail(
            `Registered blog translation not live: ${target}`,
            `expected 200, got ${res.status} — data/blog-translated-slugs.ts lists a '${locale}' slug the build didn't prebuild (DB missing the translation?). Run \`npm run validate:blog-slugs\` and re-sync.`,
          );
        }
      } catch (err) {
        fail(`${target} fetch error`, String(err));
      }
    }
    if (ok === paths.length) {
      pass(`All ${ok} registered '${locale}' blog translations serve 200`);
    }
  }
}

/** How many Offer names a page's GolfCourse schema actually emitted. */
function gotOffersCount(schema: Record<string, unknown>): number {
  return Array.isArray(schema.makesOffer) ? schema.makesOffer.length : 0;
}

// ── L2) Course-detail translated registry liveness ──────────────────
// Section L's shape, for the course-detail allowlist entries in
// lib/translated-routes.ts. The dangerous drift direction is
// registry-AHEAD-of-params: the middleware lets /<locale>/golf-courses/
// <region>/<slug> through, but if generateStaticParams (COURSE_DETAIL_I18N-
// driven) never prebuilt that triple, dynamicParams=false turns it into a
// hard 404 that hreflang advertises. Section J3 catches registry ⇄ data
// drift statically; this fetch additionally proves the BUILD actually
// emitted each page (e.g. a data file renaming a slug after the build, or a
// generateStaticParams regression that drops the translated spread).
async function runCourseDetailRegistryLivenessTests() {
  console.log(
    "\n\x1b[1mL2) Course-detail translated registry liveness\x1b[0m",
  );
  const { getRegisteredCourseDetailPaths, ALL_LOCALES } =
    await import("../lib/translated-routes");

  // Structured-data language, asserted on the SAME fetch. getCourseDetailJsonLd
  // set `description: c.prose.overview` unconditionally, so every one of these
  // pages shipped an ENGLISH GolfCourse description under lang="ja"/"ko"/"zh"/
  // "th" while the translated overview sat unused on disk. Nothing caught it:
  // the markup is well-formed, the page renders, and `lang` is correct — only
  // reading the emitted JSON tells you the prose is the wrong language.
  const { loadCourseFiles } = await import("./course-files");
  const { feeLabelKeys } = await import("../lib/course-fees");
  const courseByPath = new Map<string, GolfCourse>();
  for (const { course } of await loadCourseFiles()) {
    courseByPath.set(`/golf-courses/${course.region}/${course.slug}`, course);
  }
  const catalogs: Record<string, Record<string, Record<string, string>>> = {};
  for (const l of ["en", "th", "ja", "ko", "zh"]) {
    catalogs[l] = require(`../messages/${l}.json`);
  }
  // Anti-vacuity: counted separately from `covered` because a course can be
  // registered with title+meta only (prose still EN by design), and because a
  // regression in courseByPath keying would silently skip every assertion.
  let schemaChecked = 0;
  // The Offer branch needs its OWN counter: it can go vacuous independently of
  // the description branch (drop `makesOffer`, rename a catalog key) while
  // schemaChecked stays at its full count and prints a pass.
  let offerChecked = 0;
  let packageOfferSeen = 0;
  // Registered pairs whose locale ships no prose — legitimate, but counted so
  // the floor below can be exact rather than a guessed margin.
  let noProse = 0;

  function golfCourseSchema(body: string): Record<string, any> | null {
    // [\s\S] rather than the `s` flag: tsconfig.scripts.json targets below
    // es2018, where dotAll is a compile error. `[^>]*` BEFORE `type=` too —
    // pinning type as the first attribute means a future <script id=… type=…>
    // silently matches nothing, and a check that finds no schema at all is
    // indistinguishable from one that passes.
    for (const m of body.matchAll(
      /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
    )) {
      try {
        const j = JSON.parse(m[1]);
        if (j["@type"] === "GolfCourse" || j["@type"] === "Place") return j;
      } catch {
        /* not this blob */
      }
    }
    return null;
  }

  // Same anti-vacuity guard as L3/L4/L5. L2 predates them and had none: if
  // getRegisteredCourseDetailPaths regressed to [], every locale would be
  // skipped, the section would print a header, assert nothing and read as a
  // pass — leaving 60 URLs whose route has dynamicParams=false (so drift is a
  // HARD 404 advertised by hreflang) with no liveness check at all.
  let covered = 0;

  for (const locale of ALL_LOCALES) {
    if (locale === "en") continue;
    const paths = getRegisteredCourseDetailPaths(locale);
    // A locale with no course-detail translations is legitimate; the guard
    // below catches ALL of them being empty. (ko/zh were the untranslated
    // pair until the ko/zh batch — do not read this as still true.)
    if (paths.length === 0) continue;
    covered += paths.length;
    let ok = 0;
    for (const path of paths) {
      const target = `/${locale}${path}/`;
      try {
        const res = await fetch(`${BASE}${target}`, { redirect: "manual" });
        if (res.status !== 200) {
          fail(
            `Registered course-detail translation not live: ${target}`,
            `expected 200, got ${res.status} — lib/translated-routes.ts lists a '${locale}' course detail the build didn't prebuild (COURSE_DETAIL_I18N missing the triple? dynamicParams=false hard-404s it).`,
          );
          continue;
        }
        // Content check too (not just status): these registry-derived checks
        // replace per-page hardcoded routeTests, so they must assert the page
        // actually rendered — a 200 error shell would otherwise pass.
        const body = await res.text();
        if (body.includes('<main id="main-content">')) {
          ok++;
        } else {
          fail(
            `Registered course-detail translation missing main content: ${target}`,
            'served 200 without <main id="main-content">',
          );
        }

        // ── JSON-LD language ──
        const course = courseByPath.get(path);
        const schema = golfCourseSchema(body);
        if (!course) {
          fail(
            `L2 schema check could not resolve a course file for ${path}`,
            "the registry path did not match any data/golf-courses/<region>/<slug>.ts — the assertions below would silently skip.",
          );
        } else if (!schema) {
          fail(
            `No GolfCourse/Place JSON-LD on ${target}`,
            "getCourseDetailJsonLd output is missing or unparseable.",
          );
        } else {
          const wantDesc = course.locales?.[locale]?.prose?.overview;
          // Only assertable where the locale actually ships prose; a
          // title+meta-only translation legitimately falls back to EN.
          if (!wantDesc) {
            noProse++;
          } else {
            schemaChecked++;
            if (schema.description !== wantDesc) {
              fail(
                `JSON-LD description is not the '${locale}' text on ${target}`,
                schema.description === course.prose.overview
                  ? "it is the ENGLISH prose.overview — getCourseDetailJsonLd lost its locale (the defect this check exists for)."
                  : `expected locales.${locale}.prose.overview, got: ${String(schema.description).slice(0, 80)}…`,
              );
            }
          }
          // Offer labels came from feeLabelsEn, which lib/course-fees.ts
          // reserves for the EN-pinned routes. Localizing `description` without
          // `offerNames` fixes the prose and leaves these English.
          //
          // BOTH slots are asserted. Checking only makesOffer[0] would exercise
          // the pre-existing `lowerHeading` key and never touch weekendGreenFee
          // /highSeasonGreenFee — i.e. the two keys this pass ADDS would have no
          // guard at all, which is the half most likely to be wrong.
          const keys = feeLabelKeys(course);
          const cat = catalogs[locale]?.GolfCourseDetail;
          // A package course's two rates are all-in (caddie + shared cart), so
          // its Offer names must be the BASIS word wrapped in `packageHeading`
          // — "Weekday package" — not "<basis> green fee". The basis itself is
          // still real and still asserted; only the noun changes. Without this
          // branch, reverting `feeHeadings` to the old `lowerHeading` lookup
          // leaves all ten CI checks green, which is how the identical
          // `fee_is_seasonal` bug survived four rounds.
          const pkgTpl = cat?.packageHeading;
          const wantOffers = course.fee_is_package
            ? [keys.lower, keys.upper].map((k) => {
                const basis = cat?.[k];
                // Deliberately undefined rather than a partial string: the
                // `want === undefined` branch below fails loudly, whereas
                // `?? ''` would silently assert against "  package".
                return pkgTpl && basis ? pkgTpl.replace("{basis}", basis) : undefined;
              })
            : [cat?.[keys.lowerHeading], cat?.[keys.upperHeading]];
          if (course.fee_is_package) packageOfferSeen += gotOffersCount(schema);
          // A course with a null weekday fee emits NO makesOffer at all, which
          // is legitimate; one with only a weekday fee emits a single Offer.
          // Anything else must match, and the expected label must EXIST — a
          // renamed catalog key would otherwise turn `wantOffer` undefined and
          // silently disarm the comparison (the `X && compare(X)` shape).
          const gotOffers: unknown[] = Array.isArray(schema.makesOffer)
            ? schema.makesOffer.map((o: Record<string, unknown>) => o?.name)
            : [];
          for (let i = 0; i < gotOffers.length; i++) {
            const want = wantOffers[i];
            if (want === undefined) {
              fail(
                `No '${locale}' catalog label for Offer[${i}] on ${target}`,
                course.fee_is_package
                  ? `GolfCourseDetail.packageHeading or .${i === 0 ? keys.lower : keys.upper} is missing from messages/${locale}.json — the label assertion would silently skip. Naming lowerHeading/upperHeading here would send the reader to the wrong key: a package course composes its label from packageHeading + the BARE basis word.`
                  : `GolfCourseDetail.${i === 0 ? keys.lowerHeading : keys.upperHeading} is missing from messages/${locale}.json — the label assertion would silently skip. next-intl would ship the literal key string into structured data.`,
              );
              continue;
            }
            offerChecked++;
            if (gotOffers[i] !== want) {
              fail(
                `JSON-LD Offer[${i}] name is not the '${locale}' label on ${target}`,
                `expected ${JSON.stringify(want)}, got ${JSON.stringify(gotOffers[i])}`,
              );
            }
          }
        }
      } catch (err) {
        fail(`${target} fetch error`, String(err));
      }
    }
    if (ok === paths.length) {
      pass(
        `All ${ok} registered '${locale}' course-detail translations serve 200`,
      );
    }
  }

  if (covered === 0) {
    fail(
      "L2 covered zero course-detail pages",
      "getRegisteredCourseDetailPaths() returned nothing for every non-en locale — the whole section asserted nothing. Either lib/translated-routes.ts lost its course-detail entries or the helper regressed; both would otherwise show up as a silent pass.",
    );
  } else {
    pass(`L2 covered ${covered} registered course-detail path(s)`);
  }

  // Separate floors from `covered`: the liveness loop can be fully green while
  // every schema assertion is skipped (a courseByPath keying regression, or
  // golfCourseSchema failing to match the script tag). Without these, the
  // language checks degrade to a no-op that still prints a pass.
  //
  // EXACT, not a margin: every registered pair either ships localized prose
  // (asserted) or does not (counted in noProse), so the two must account for
  // all of `covered`. A guessed floor like `< 100` against a true 200 would let
  // two entire locales vanish silently.
  if (schemaChecked + noProse !== covered) {
    fail(
      `L2 description check reached only ${schemaChecked + noProse} of ${covered} registered page(s)`,
      `${schemaChecked} asserted + ${noProse} legitimately EN-fallback should equal ${covered}. A shortfall means pages are being skipped, not that they are correct.`,
    );
  } else {
    pass(
      `L2 asserted localized JSON-LD description on ${schemaChecked} course page(s)` +
        (noProse > 0 ? ` (${noProse} EN-fallback by design)` : ""),
    );
  }

  // The Offer floor cannot be exact — courses with a null weekday fee emit no
  // makesOffer, and only some have a second rate — so it is a real number
  // derived from the corpus rather than `> 0`. Measured at 888: 124 registered
  // courses x 4 locales, each emitting one Offer per non-null rate — NOT a clean
  // product. Of the 124, **eighteen** are exceptions: EIGHT emit no makesOffer at
  // all (both fees null — amata-spring-country-club, st-andrews-2000,
  // kumlung-ake-golf-course, rajpruek-club, mountain-creek-golf-resort,
  // seoul-siam-resort-country-club, river-kwai-golf-country-club,
  // mae-moh-golf-course) and TEN emit a single Offer (null weekend fee — batch 12
  // added flora-ville-golf-country-club + panya-indra-golf-club to the eight).
  // So 106*2 + 10*1 = 222 per locale, x4 = 888.
  // THIS COMMENT SHIPPED STALE ONCE: the batch-11 commit raised the constant
  // below and the fail() string beside it to 824 but left this block describing
  // 106/fourteen/SIX/768, so a reader re-deriving from the comment concluded the
  // ratchet was over-raised. Update the prose in the same edit as the number.
  // An earlier version of this comment named only rajpruek-club, which is one of
  // the exceptions — a reader re-deriving from it gets the wrong number. This sat at
  // 300 against a true 516 and then 600 — HALF the value it measured — while
  // packageOfferSeen 19 lines below was being raised in the same commit. That
  // is the "raise one ratchet, miss its sibling" shape CLAUDE.md documents,
  // reproduced inside the file that documents it. Re-derive on every batch.
  if (offerChecked < 888) {
    fail(
      `L2 Offer-label check ran on only ${offerChecked} label(s)`,
      "expected 888 (106 registered courses emit 2 Offers, 10 emit 1, and 8 emit none — 222 per locale x 4). A low count means makesOffer is absent or the catalog lookup is failing, not that the labels are correct.",
    );
  } else {
    pass(`L2 asserted localized JSON-LD Offer labels on ${offerChecked} label(s)`);
  }

    // Its own floor, because the package branch goes vacuous INDEPENDENTLY of the
    // one above: the general Offer count stays in the hundreds while the branch that
    // matters here drops to zero. Today 20 of 148 courses carry fee_is_package, but
    // this corpus is REGISTRY-derived, so only the 15 in COURSE_DETAIL_I18N reach it.
    // 14 emit 2 rates and alpine-golf-resort-chiang-mai emits 1 (null weekend fee),
    // so 14*2*4 + 1*4 = 116. Re-derive, do not assume a courses x locales x rates
    // product. (Batch 9 took this 76 -> 92 via artitaya-country-club and
    // prime-city-golf-club; batch 10 took it 92 -> 108 by REGISTERING
    // forest-hills-country-club and toscana-valley-country-club; batch 11 took it
    // 108 -> 116 by REGISTERING dragon-hills-golf-country-club — each already
    // carried the flag, so the flag count did not move, the registry did.)
    //
    // RAISE THIS when a course gains fee_is_package AND IS REGISTERED for
    // translation. That qualifier is load-bearing and the previous text lacked it:
    // the batch flagging seven UNTRANSLATED courses (12 -> 19) moved this floor by
    // ZERO, and following the old unqualified instruction would have set it above the
    // true value and turned CI red on a correct tree. A floor below the true value is
    // a slack guard; a floor above it is a false red. Derive from the registry, not
    // from the flag count.
  if (packageOfferSeen < 116) {
    fail(
      `L2 package-label check ran on only ${packageOfferSeen} Offer(s)`,
      "expected 116 (15 REGISTERED package courses x 4 locales; 14 emit 2 rates and alpine-golf-resort-chiang-mai emits 1, its weekend fee being null). Zero means no course carries fee_is_package any more, or the registry dropped them — not that the labels are right.",
    );
  } else {
    pass(`L2 asserted package (not green-fee) Offer labels on ${packageOfferSeen} Offer(s)`);
  }
}

// ── L3) Region-hub translated registry liveness ─────────────────────
// L2's shape, for the '/golf-courses/<region>' allowlist entries — but NOT
// L2's failure mode. The [region] page (unlike [region]/[slug]) does not set
// dynamicParams=false, so a registry entry with no REGION_HUB_I18N row still
// renders: on-demand, silently falling back to the EN REGION_META label and
// description under a locale URL. That drift is section J's job, and J
// catches it in both directions. What this section adds is proof each hub
// actually SERVES — a render throw, a missing GolfCourseRegion namespace, or
// a 200 error shell would all pass J and fail here.
//
// Registry-derived like L2, so future region batches are covered with zero
// routeTests edits — which is why the structural-parity batch (all 14 regions
// × 4 locales = 56 hub URLs) added no per-hub routeTests entries.
async function runRegionHubRegistryLivenessTests() {
  console.log("\n\x1b[1mL3) Region-hub translated registry liveness\x1b[0m");
  const { getRegisteredRegionHubPaths, ALL_LOCALES } = await import(
    "../lib/translated-routes"
  );

  // Every assertion here is derived from the registry, so an EMPTY registry
  // produces a section header and zero assertions — a silent no-op that reads
  // exactly like a pass. A registry-helper regression (renamed prefix, changed
  // return shape) is precisely how that happens, so prove the registry fed us
  // something before trusting the run.
  let covered = 0;

  for (const locale of ALL_LOCALES) {
    if (locale === "en") continue;
    const paths = getRegisteredRegionHubPaths(locale);
    if (paths.length === 0) continue;
    covered += paths.length;
    let ok = 0;
    for (const path of paths) {
      const target = `/${locale}${path}/`;
      try {
        const res = await fetch(`${BASE}${target}`, { redirect: "manual" });
        if (res.status !== 200) {
          fail(
            `Registered region-hub translation not live: ${target}`,
            `expected 200, got ${res.status} — lib/translated-routes.ts lists a '${locale}' region hub that doesn't serve (render throw, or a middleware/allowlist regression sending it back to EN).`,
          );
          continue;
        }
        // Content check too, for the same reason as L2: a registry-derived
        // check replaces per-page routeTests, so a 200 error shell must fail.
        const body = await res.text();
        if (body.includes('<main id="main-content">')) {
          ok++;
        } else {
          fail(
            `Registered region-hub translation missing main content: ${target}`,
            'served 200 without <main id="main-content">',
          );
        }
      } catch (err) {
        fail(`${target} fetch error`, String(err));
      }
    }
    if (ok === paths.length) {
      pass(
        `All ${ok} registered '${locale}' region-hub translations serve 200`,
      );
    }
  }

  if (covered === 0) {
    fail(
      "L3 covered zero region hubs",
      "getRegisteredRegionHubPaths() returned nothing for every non-en locale — the whole section asserted nothing. Either lib/translated-routes.ts lost its region-hub entries or the helper regressed; both would otherwise show up as a silent pass.",
    );
  } else {
    pass(`L3 covered ${covered} registered region-hub path(s)`);
  }
}

// ── L4) FAQ translated registry liveness ────────────────────────────
// The /faq/<slug> counterpart of L2/L3, and until the FAQ-completion batch
// the ONLY translated section with no liveness assertion at all: section I
// proved the registry and the data agreed, but nothing ever fetched a
// translated FAQ page. Registry ⇄ data agreement is not liveness — both
// sides can agree on a slug whose page throws at render, loses its
// FaqPage namespace, or serves a 200 error shell.
//
// generateStaticParams() returns getAllSeoPageParams('faq'), i.e. only
// locale×slug combos with published content, and the route does NOT set
// dynamicParams=false — so a registry entry with no data row renders
// on demand in English under a locale URL rather than 404ing. That drift is
// section I's job in both directions; what this adds is proof each page
// actually serves in its own locale.
//
// Registry-derived, so future FAQ batches need zero routeTests edits — which
// is why the FAQ-completion batch (71 new entries across th/ja/ko/zh) added
// none.
async function runFaqRegistryLivenessTests() {
  console.log("\n\x1b[1mL4) FAQ translated registry liveness\x1b[0m");
  const { getRegisteredFaqPaths, ALL_LOCALES } = await import(
    "../lib/translated-routes"
  );

  // Same anti-vacuity guard as L2/L3: every assertion is registry-derived, so
  // an empty registry would print a header, assert nothing, and read exactly
  // like a pass.
  let covered = 0;

  for (const locale of ALL_LOCALES) {
    if (locale === "en") continue;
    const paths = getRegisteredFaqPaths(locale);
    if (paths.length === 0) continue;
    covered += paths.length;
    let ok = 0;
    for (const path of paths) {
      const target = `/${locale}${path}/`;
      try {
        const res = await fetch(`${BASE}${target}`, { redirect: "manual" });
        if (res.status !== 200) {
          fail(
            `Registered FAQ translation not live: ${target}`,
            `expected 200, got ${res.status} — lib/translated-routes.ts lists a '${locale}' FAQ page that doesn't serve (missing data row, render throw, or a middleware/allowlist regression sending it back to EN).`,
          );
          continue;
        }
        const body = await res.text();
        if (!body.includes('<main id="main-content">')) {
          fail(
            `Registered FAQ translation missing main content: ${target}`,
            'served 200 without <main id="main-content">',
          );
          continue;
        }
        // The FAQ route resolves {{token}}s (interpolateFactsDeep), and an
        // unknown name throws at build, but a malformed token such as
        // {{name} } matches no pattern and ships raw with nothing throwing,
        // so assert its absence here.
        if (body.includes("{{")) {
          fail(
            `Unresolved fact token rendered on ${target}`,
            "body contains '{{': a malformed or unresolved {{token}} in the entry (tokens must be {{name}} with a name from getFactTokens).",
          );
          continue;
        }
        ok++;
      } catch (err) {
        fail(`${target} fetch error`, String(err));
      }
    }
    if (ok === paths.length) {
      pass(`All ${ok} registered '${locale}' FAQ translations serve 200`);
    }
  }

  if (covered === 0) {
    fail(
      "L4 covered zero FAQ pages",
      "getRegisteredFaqPaths() returned nothing for every non-en locale — the whole section asserted nothing. Either lib/translated-routes.ts lost its /faq/ entries or the helper regressed; both would otherwise show up as a silent pass.",
    );
  } else {
    pass(`L4 covered ${covered} registered FAQ path(s)`);
  }
}

// ── L5) Flat SEO-section registry consistency + liveness ────────────
// /cost, /activities, /best and /hotels render from data files through
// lib/seo-pages.ts. Until the /cost+/activities batch these four routes were
// EN-hardcoded, so no drift was possible and no guard existed; now that they
// build per-locale params they carry exactly the hazard sections I/J/J3 guard
// for guides, FAQs and course details, and L2/L3/L4 for liveness:
//   - data entry with no registry line → built, then 301'd to English. The
//     translation exists and is unreachable, silently.
//   - registry line with no data entry → hard 404 (the page component calls
//     notFound() when the lookup misses) while hreflang and the sitemap
//     advertise it. These four routes do NOT set dynamicParams = false; the
//     outcome is the same 404, the mechanism is not.
// Consistency and liveness live in one section here because these sections
// share a single shape; splitting them would triple the boilerplate for no
// extra coverage. /hotels is listed and simply contributes zero paths until
// that batch lands — which is why the anti-vacuity guard below counts SECTIONS
// checked, not paths found.
const SEO_SECTION_PREFIXES = ["cost", "activities", "best", "hotels"] as const;

async function runSeoSectionRegistryTests() {
  console.log(
    "\n\x1b[1mL5) Flat SEO-section registry consistency + liveness\x1b[0m",
  );
  const { getRegisteredSeoSectionPaths, ALL_LOCALES } = await import(
    "../lib/translated-routes"
  );
  const { PAGE_DATA_MAP, ROUTE_PREFIX_TO_TYPE } = await import(
    "../lib/seo-pages"
  );

  let sectionsChecked = 0;
  let livePaths = 0;

  for (const prefix of SEO_SECTION_PREFIXES) {
    const pageType = ROUTE_PREFIX_TO_TYPE[prefix];
    const pages = PAGE_DATA_MAP[pageType];
    if (!pages) {
      fail(
        `No data source for /${prefix}/`,
        `ROUTE_PREFIX_TO_TYPE maps it to '${pageType}' but PAGE_DATA_MAP has no entry — lib/seo-pages.ts lost a section.`,
      );
      continue;
    }
    sectionsChecked++;

    for (const locale of ALL_LOCALES) {
      if (locale === "en") continue;
      const fromData = new Set(
        pages
          .filter((p) => p.locale === locale && p.status === "published")
          .map((p) => `/${prefix}/${p.slug}`),
      );
      const fromRegistry = new Set(getRegisteredSeoSectionPaths(locale, prefix));
      const missingInRegistry = [...fromData].filter(
        (p) => !fromRegistry.has(p),
      );
      const missingInData = [...fromRegistry].filter((p) => !fromData.has(p));

      if (missingInRegistry.length > 0) {
        fail(
          `Registry missing '${locale}' /${prefix}/ page(s)`,
          `${missingInRegistry.join(", ")} — add to ${locale}.staticRoutes in lib/translated-routes.ts or the translation is unreachable (middleware 301s it)`,
        );
      }
      if (missingInData.length > 0) {
        fail(
          `Registry lists '${locale}' /${prefix}/ page(s) with no data`,
          `${missingInData.join(", ")} — remove from lib/translated-routes.ts or add a locale:'${locale}' entry to the ${pageType} data file (currently 404s while advertised in hreflang)`,
        );
      }
      if (missingInRegistry.length === 0 && missingInData.length === 0) {
        pass(
          `Registry ⇄ data in sync for '${locale}' /${prefix}/ (${fromData.size} translated)`,
        );
      }

      // Liveness — registry-derived like L2/L3/L4, so a future /hotels batch
      // needs zero routeTests edits.
      let ok = 0;
      const paths = [...fromRegistry];
      for (const path of paths) {
        const target = `/${locale}${path}/`;
        try {
          const res = await fetch(`${BASE}${target}`, { redirect: "manual" });
          if (res.status !== 200) {
            fail(
              `Registered /${prefix}/ translation not live: ${target}`,
              `expected 200, got ${res.status} — a registered '${locale}' page that doesn't serve (missing data row, render throw, or a middleware/allowlist regression sending it back to EN).`,
            );
            continue;
          }
          const body = await res.text();
          if (!body.includes('<main id="main-content">')) {
            fail(
              `Registered /${prefix}/ translation missing main content: ${target}`,
              'served 200 without <main id="main-content">',
            );
            continue;
          }
          // /cost/ resolves {{token}}s (interpolateFactsDeep); /activities/,
          // /best/ and /hotels/ do not, so a token copied in there ships raw.
          // A malformed token ships raw on /cost/ too. Assert absence on all.
          if (body.includes("{{")) {
            fail(
              `Unresolved fact token rendered on ${target}`,
              `body contains '{{': an unresolved {{token}} (/${prefix}/ resolves tokens only on /cost/, and only well-formed ones).`,
            );
            continue;
          }
          ok++;
        } catch (err) {
          fail(`${target} fetch error`, String(err));
        }
      }
      livePaths += ok;
      if (paths.length > 0 && ok === paths.length) {
        pass(`All ${ok} registered '${locale}' /${prefix}/ pages serve 200`);
      }
    }
  }

  // Anti-vacuity: counts SECTIONS, not paths. An untranslated section
  // legitimately contributes zero paths, so a path-count guard would have to
  // be relaxed to accommodate /hotels and would then never fire at all.
  if (sectionsChecked !== SEO_SECTION_PREFIXES.length) {
    fail(
      "L5 skipped a flat SEO section",
      `checked ${sectionsChecked} of ${SEO_SECTION_PREFIXES.length} — a section lost its PAGE_DATA_MAP wiring, which would otherwise read as a silent pass.`,
    );
  } else {
    pass(
      `L5 checked ${sectionsChecked} flat SEO section(s), ${livePaths} live translated path(s)`,
    );
  }
}

// ── M) Wayfinding copy consistency (BTS Chidlom exit number) ────────
// The correct exit for The Mercury Ville is Exit 4 — confirmed with the owner
// (2026-07-28) and by the on-screen Thai text in LENGOLF's own POV wayfinding
// video ("และออกทางออกที่ 4"). "Exit 1" shipped for a long time across the
// whole /location/* section and the JA/KO/ZH landing pages.
//
// Two sources feed this copy and only one of them lives in the repo:
//   - location_pages.bts_route (Supabase) — six template pages share
//     location_slug='chidlom'; a bad UPDATE there can never be caught by a
//     static lint, so it has to be a live fetch.
//   - messages/{ja,ko,zh}.json `HomeXx.accessBts` + hardcoded EN guide copy.
// Each check is a matched pair — the right string must be present AND the
// wrong-exit shape must be absent — so a page that silently drops the
// wayfinding line fails instead of passing vacuously.
//
// Both halves run against RENDERED markup, with <script> blocks stripped
// first. app/[locale]/layout.tsx hands NextIntlClientProvider the ENTIRE
// locale catalog, so next-intl serializes every namespace into the RSC flight
// payload verbatim. On /ja/ that payload alone carries FaqPage.pillLocation's
// "（4番出口）" — a string rendered only on /faq/* pages. Matching the raw body
// would let it satisfy `expect` even if accessBts stopped rendering, which is
// exactly the vacuous pass this pair exists to prevent.

/** Rendered markup only: drops <script> blocks so the serialized next-intl
 *  catalog in the RSC flight payload cannot satisfy a match. */
function renderedMarkup(html: string): string {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
}

const wayfindingTests: {
  path: string;
  expect: RegExp;
  forbid: RegExp;
  what: string;
}[] = [
  // DB-driven: location_pages.bts_route, rendered on all six chidlom templates.
  ...[
    "corporate-events-chidlom",
    "golf-club-rental-chidlom",
    "golf-lessons-chidlom",
    "golf-near-chidlom",
    "indoor-golf-chidlom",
    "things-to-do-chidlom",
  ].map((slug) => ({
    path: `/location/${slug}/`,
    expect: /Take Exit 4 and/,
    forbid: /Take Exit [0-35-9] and/,
    what: "bts_route exit number",
  })),
  // Repo-driven: messages/*.json HomeXx.accessBts on the locale landing pages.
  //
  // Anchored exactly like the faq-hub entries below, and for the same reason:
  // an UNANCHORED pair passes on the wrong exit number. Against "14番出口",
  // `expect: /4番出口/` matches the "4番出口" tail and `forbid: /[0-35-9]番出口/`
  // never fires, because the digit it inspects is the one directly before 番 —
  // which is still 4. The lookbehind kills the tail match; the `\d\d` alternative
  // is what actually reports it. The faq-hub half of this fix shipped; these
  // three landing-page entries were left behind.
  {
    path: "/ja/",
    expect: /(?<!\d)4番出口/,
    forbid: /(?<!\d)[0-35-9]番出口|\d\d番出口/,
    what: "HomeJa.accessBts exit number",
  },
  {
    path: "/ko/",
    expect: /(?<!\d)4번\s*출구/,
    forbid: /(?<!\d)[0-35-9]번\s*출구|\d\d번\s*출구/,
    what: "HomeKo.accessBts exit number",
  },
  {
    path: "/zh/",
    expect: /(?<!\d)4号出口/,
    forbid: /(?<!\d)[0-35-9]号出口|\d\d号出口/,
    what: "HomeZh.accessBts exit number",
  },
  // Repo-driven: hardcoded EN copy in the Thailand golf guide.
  //
  // EN puts the digit AFTER the keyword, so the leading-digit hole above cannot
  // occur ("Exit 14" fails `expect` outright). The TRAILING-digit one can:
  // "Exit 41" satisfies a bare /Exit 4/ and never trips /Exit [0-35-9]/. Hence
  // the negative lookahead on expect and the two-digit alternative on forbid.
  {
    path: "/golf-in-thailand-guide/",
    expect: /BTS Chidlom Exit 4(?!\d)/,
    forbid: /BTS Chidlom Exit (?:[0-35-9]|\d\d)/,
    what: "guide 'Getting around Bangkok' exit number",
  },
  // Repo-driven: data/faq-hub.ts `directions.steps[1]`. This is a SECOND,
  // independent copy of the wayfinding — the landing-page checks above assert
  // messages/*.json HomeXx.accessBts and would all still pass if this one
  // regressed. th shipped its hub earlier and was never guarded either; the
  // structural-parity batch added ja/ko/zh, so all four are covered here.
  // th reads left-to-right like EN (digit after the keyword), so it needs EN's
  // anchoring, not the CJK lookbehind: "ทางออก 41" satisfies a bare /ทางออก\s*4/
  // and never trips /ทางออก\s*[0-35-9]/. The ja/ko/zh anchoring pass skipped th
  // because th's shape made the LEADING-digit hole impossible — the trailing
  // one was left open.
  {
    path: "/th/faq/",
    expect: /ทางออก\s*4(?!\d)/,
    forbid: /ทางออก\s*(?:[0-35-9]|\d\d)/,
    what: "faq-hub th directions exit number",
  },
  {
    path: "/ja/faq/",
    expect: /(?<!\d)4番出口/,
    forbid: /(?<!\d)[0-35-9]番出口|\d\d番出口/,
    what: "faq-hub ja directions exit number",
  },
  {
    path: "/ko/faq/",
    expect: /(?<!\d)4번\s*출구/,
    forbid: /(?<!\d)[0-35-9]번\s*출구|\d\d번\s*출구/,
    what: "faq-hub ko directions exit number",
  },
  {
    path: "/zh/faq/",
    expect: /(?<!\d)4号出口/,
    forbid: /(?<!\d)[0-35-9]号出口|\d\d号出口/,
    what: "faq-hub zh directions exit number",
  },
];

// ── L6) Price-tier roundup ItemList language ─────────────────────────
// `/golf-courses/under/<tier>/` is the ONLY roundup route that SSGs non-EN
// locales, so it is the only place `golfCourseItem` emits into a translated
// page — and it had no structured-data assertion of any kind: J2 is a static
// registry set-diff and the routeTests entries check status + <main> only.
// Deleting the `offerNames` argument from that route regresses every item to an
// English `Offer.description` with every other gate green, which is exactly the
// "shipped only the cheaper half" shape this repo keeps re-learning.
//
// Asserts membership in the locale's own label SET rather than per-course
// equality: the roundup only ever emits the LOWER rate, whose basis is
// per-course, so the valid answers are that locale's two lower-basis labels.
// (No seasonally priced course lies within 90 minutes of Bangkok, so since the
// tiers became Bangkok-area bands every item resolves the day-of-week label;
// the set keeps the seasonal pair so a future one does not false-red.)
async function runPriceTierRoundupLanguageTests() {
  console.log("\n\x1b[1mL6) Price-tier roundup ItemList language\x1b[0m");
  const { getTranslatedPriceTierParams } = await import("../data/price-tiers");
  const params = getTranslatedPriceTierParams() as {
    locale: string;
    tier: string;
  }[];

  let itemsChecked = 0;
  let packageItemsSeen = 0;
  let judged = 0;
  for (const { locale, tier } of params) {
    const target = `/${locale}/golf-courses/under/${tier}/`;
    try {
      const res = await fetch(`${BASE}${target}`, { redirect: "manual" });
      if (res.status !== 200) {
        fail(`Translated price-tier page not live: ${target}`, `got ${res.status}`);
        continue;
      }
      const body = await res.text();
      let list: Record<string, any> | null = null;
      for (const m of body.matchAll(
        /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
      )) {
        try {
          const j = JSON.parse(m[1]);
          if (j["@type"] === "ItemList") list = j;
        } catch {
          /* not this blob */
        }
      }
      if (!list || !Array.isArray(list.itemListElement)) {
        fail(`No ItemList JSON-LD on ${target}`, "getCourseRoundupJsonLd output missing or unparseable.");
        continue;
      }
      const cat = (require(`../messages/${locale}.json`) as Record<string, Record<string, string>>)
        .GolfCourseDetail;
      // The roundup emits only the LOWER rate, so the valid answers are this
      // locale's two lower-basis labels — PLUS the two package forms, because
      // the tier route resolves labels through `feeHeadings`. Omitting them was
      // latent rather than harmless, and this branch decides real items: six
      // package courses sit on translated tier rosters (see the floor below).
      // It once decided ZERO, when no package course reached one. Same "fixed
      // one of two sites" shape as the defect the package work exists to close
      // — L2 got the branch, L6 did not, and L6 also went without the floor.
      // Per-COURSE, not a widened global set. The first version appended the two
      // package forms to one `allowed` array shared by every item, which accepted
      // "Weekday package" for any of the 128 NON-package courses — L2 got the
      // per-course branch in the same commit and L6 did not.
      const pkg = cat?.packageHeading;
      const allowedFor = (c: { fee_is_package?: boolean }) =>
        c.fee_is_package
          ? [
              pkg && cat?.weekday ? pkg.replace("{basis}", cat.weekday) : undefined,
              pkg && cat?.lowSeason ? pkg.replace("{basis}", cat.lowSeason) : undefined,
            ]
          : [cat?.weekdayGreenFee, cat?.lowSeasonGreenFee];
      const allowed = [cat?.weekdayGreenFee, cat?.lowSeasonGreenFee];
      const { loadCourseFiles: loadForL6 } = await import("./course-files");
      // Keyed on the item URL PATH, which carries the slug and is therefore
      // unique. This used to key on course.name with a documented hazard
      // attached: names are not unique — bangkok/phoenix-gold-golf-country-club
      // and pattaya/phoenix-gold-golf-club-pattaya both shipped the name
      // "Phoenix Gold Golf & Country Club", so flagging either fee_is_package
      // would have misclassified the OTHER and reddened this section falsely.
      // The 2026-08-30 duplicate-course merge renamed the Bangkok course to
      // "Phoenix Gold Golf Bangkok", which happens to break that specific
      // collision — but a name collision is not a property anything enforces,
      // so the guard now uses the key that cannot collide rather than relying
      // on the corpus staying lucky.
      //
      // Path, not the full URL: golfCourseItem builds it from SITE_URL, which
      // need not equal the BASE this smoke run is pointed at.
      const packageUrlPaths = new Set(
        (await loadForL6())
          .filter(({ course }) => course.fee_is_package)
          // Same expression golfCourseItem uses to build the url it emits.
          .map(({ course }) => `/golf-courses/${course.region}/${course.slug}/`),
      );
      if (allowed.some((v) => v === undefined)) {
        fail(
          `Missing '${locale}' fee labels for ${target}`,
          "GolfCourseDetail.weekdayGreenFee / lowSeasonGreenFee / packageHeading / weekday / lowSeason absent — the assertion below would compare against undefined.",
        );
        continue;
      }
      for (const el of list.itemListElement) {
        const desc = el?.item?.makesOffer?.[0]?.description;
        if (desc === undefined) continue; // course with a null weekday fee
        itemsChecked++;
        const itemPath = (() => {
          const u = el?.item?.url;
          if (typeof u !== "string") return undefined;
          try {
            return new URL(u).pathname;
          } catch {
            return undefined;
          }
        })();
        const isPackage =
          itemPath !== undefined && packageUrlPaths.has(itemPath);
        if (isPackage) packageItemsSeen++;
        const want = allowedFor({ fee_is_package: isPackage });
        const labelOk = want.includes(desc);
        // Counted AFTER the comparison actually ran. Both counters above answer
        // "how many items were VISITED", which is not the question - mutation-
        // tested during the PR #120 review, a `continue` one line below
        // `packageItemsSeen++` leaves itemsChecked at 240 and packageItemsSeen at
        // 36, evaluates ZERO label comparisons, prints both pass lines and exits
        // GREEN with byte-identical output. It also catches a PARTIAL skip that
        // neither floor can see by construction: skipping ja alone measured
        // 240 visited / 180 judged with both floors still printing their true
        // 240 and 36.
        //
        // `judged !== checked` in checkPackageNoun (scripts/validate-courses.ts)
        // is the ONE sibling in this repo that closes this hole. Do NOT read
        // validate-course-slots.ts as a second one - an earlier version of this
        // comment did, and it is backwards: that file's `checked++` is the FIRST
        // statement of its field loop (line 554) and both its oracles compare
        // visits against registry-derived expectations, so a `continue` one line
        // below it runs ZERO judges with byte-identical output and exit 0, and
        // its --self-test does not help because that exercises judge() directly
        // and never main()'s loop. Measured, not reasoned. It is an INSTANCE of
        // this hole; checkPackageNoun's own comment already calls it the victim.
        //
        // SCOPE, measured rather than asserted. This catches a skip placed
        // between `itemsChecked++` and `judged++`. It does NOT catch: a skip
        // before `itemsChecked++` (both counters stay level, the equality holds,
        // and it is the itemsChecked floor that reds); a skip between `judged++` and the
        // `if` below, which evaluates the predicate and discards it; or any
        // falsification of the predicate rather than a skip of it - pinning
        // `labelOk` true, writing `if (false && !labelOk)`, or widening `want`
        // to accept both bases all stay GREEN with a real label defect live in
        // the data. That last one is not hypothetical: the comment ~30 lines
        // above records it having shipped once. A counter can only ever prove a
        // comparison RAN, never that it discriminates; only a contract suite of
        // the kind scripts/validate-open-graph-contract.ts has can do that, and
        // nothing guards this assertion's own body either. Do not read this fix
        // as closing the class - a repo-wide sweep on 2026-08-31 found this
        // shape in a dozen-odd other gates, of which TWO are confirmed by
        // mutation: L2's `offerChecked++` (888 assertions) and
        // validate-course-slots.ts's string loop (3,472). See CLAUDE.md for the rest,
        // which are candidates rather than measurements.
        judged++;
        if (!labelOk) {
          fail(
            `ItemList Offer.description is not a '${locale}' label on ${target}`,
            `got ${JSON.stringify(desc)} for ${JSON.stringify(el?.item?.name)}, expected one of ${JSON.stringify(want)} — either the route dropped its offerNames argument and fell back to the silent EN default, or el.item.url stopped matching packageUrlPaths (check golfCourseItem's url expression in lib/jsonld-courses.ts, trailing slash included), which misclassifies every course at once.`,
          );
        }
      }
    } catch (err) {
      fail(`${target} fetch error`, String(err));
    }
  }

  // EXACT, and derived rather than hardcoded. It was a literal 240 while every
  // tier filled 12; since the tiers became Bangkok-area price BANDS they list
  // 12 / 12 / 8 / 5 / 6 courses (฿1,500 → ฿7,500), 172 items across the 20
  // translated pages on 2026-09-25, and the sparse bands move with ordinary fee
  // edits. So the expectation comes from the same course-file oracle L7 uses,
  // and an exact equality keeps what the old 240 caught: this loop dropping
  // items before `itemsChecked++`. The derived value carries its own floor,
  // only to sharpen the message: an oracle that read no course files would make
  // the equality below go red anyway (itemsChecked is counted from the pages),
  // but as "checked 172, expected 0" rather than naming the oracle.
  let expectedItems = 0;
  try {
    const oracle = await loadRosterOracle();
    for (const { tier } of params) {
      const t = oracle.PRICE_TIERS.find((x) => x.slug === tier);
      if (t) expectedItems += oracle.expectedCount(TIER_ROSTER_SIZE, oracle.bandRule(t.thb).test);
    }
  } catch (err) {
    fail("L6 roster oracle", `could not load the course files: ${String(err)}`);
  }
  if (expectedItems < 150) {
    fail(
      `L6 roster oracle expects only ${expectedItems} item(s)`,
      "the course-file oracle collapsed (derived 172 on 2026-09-25); check loadCourseFiles before trusting the count below.",
    );
  } else if (itemsChecked !== expectedItems) {
    fail(
      `L6 checked ${itemsChecked} ItemList offer(s)`,
      `expected exactly ${expectedItems} (sum over the 20 translated tier pages of min(12, eligible courses in the band)). Fewer means ItemList items went missing or were skipped before counting; more means a tier roster outgrew its Bangkok-area band. Either way it says nothing about the labels; section L7 names the page.`,
    );
  } else {
    pass(`L6 asserted localized ItemList Offer.description on ${itemsChecked} item(s)`);
  }

    // Its own floor, for the same reason L2 carries one: the package branch goes
    // vacuous INDEPENDENTLY of the count above, so itemsChecked stays at its true value while
    // the branch that matters here drops to zero.
    //
    // True value 24, derived offline from the registry on 2026-09-25: six
    // package courses hold one translated-tier slot each (artitaya in
    // under/1500; rachakram in under/2500; cascata, lam-luk-ka and
    // krungthep-kreetha in under/3500; royal-bang-pa-in in under/5000) = 6 items
    // per locale x 4. A course sits in exactly one tier now that tiers are price
    // bands, which is why the largest single contribution fell from 8 to 4. It
    // was 36 while the tiers were cumulative (CI run 33289945032 printed it);
    // re-check the next CI log.
    //
    // 20, NOT 24, and unlike every other ratchet in this repo that is deliberate.
    // The roster is a derived top 12 and CLAUDE.md warns against pinning to it: a
    // fee correction elsewhere can displace a course and red a PR that changed
    // nothing about labels. 20 = 24 minus the largest single course's
    // contribution (4 locales), so no ONE displacement can false-red it, while it
    // still asserts 83% of the derived value. Re-derive when the package set
    // changes; do not raise it to the true value.
  if (packageItemsSeen < 20) {
    fail(
      `L6 package-label branch ran on only ${packageItemsSeen} item(s)`,
      "expected 20+ (derived 24 today: six fee_is_package courses in six translated-tier slots; floored one course-contribution below true so a roster displacement cannot false-red). Zero means no package course reaches one any more, or packageUrlPaths stopped matching el.item.url's pathname — not that the labels are right.",
    );
  } else {
    pass(`L6 asserted package (not green-fee) ItemList labels on ${packageItemsSeen} item(s)`);
  }

  // Neither floor above can see a SKIPPED assertion, and that is not a
  // hypothetical: mutation-tested during the PR #120 review, a `continue` placed
  // one line below `packageItemsSeen++` left itemsChecked at its true 240 and
  // packageItemsSeen at its true 36, evaluated ZERO label comparisons, printed
  // both pass lines above and exited GREEN with byte-identical output. A floor
  // sitting outside the loop is necessary but NOT sufficient — it constrains how
  // many items were VISITED, and an item can be visited without being tested.
  //
  // EQUALITY, not a floor, and the difference is measured: giving `judged` a
  // second increment site sends it to 480 against 240, which `!==` reds and
  // `<` passes. Same reasoning as `judged !== checked` in checkPackageNoun,
  // which is likewise an unreachable-overshoot equality. Do NOT cite that
  // gate's `checked !== expectedTitles` as the precedent instead: overshoot
  // there is REACHABLE and was measured at 67 vs 63, so it is a different
  // argument for the same operator.
  //
  // THIS CHECK HAS NO TEETH OF ITS OWN: (0, 0) satisfies it. All of its
  // non-vacuity is inherited from the exact `itemsChecked` check above, so
  // lowering or deleting that floor silently degrades this to nothing. The
  // pass line is gated on a non-empty run accordingly - it otherwise printed
  // "judged every one of the 0 offer(s)" inside an already-red run, which is a
  // success line asserting nothing.
  if (judged !== itemsChecked) {
    fail(
      `L6 visited ${itemsChecked} ItemList offer(s) but judged only ${judged}`,
      "offers are being counted without being compared to a label — the two floors above are satisfied by items that were merely visited, so a shortfall here means the assertions were SKIPPED, not that the labels are wrong. Look for an early exit (`continue`/`break`/`return`/a throw) between `itemsChecked++` and `judged++` — that is the whole span this equality guards. If the run is already red with a fetch error, prefer that diagnosis: a throw landing between the two counters reaches here as well.",
    );
  } else if (itemsChecked > 0) {
    pass(`L6 judged every one of the ${itemsChecked} offer(s) it counted`);
  }
}

// ── L7) Tier and best-for rosters keep their Bangkok-area claim ──────
// `/golf-courses/under/<tier>/` and `/golf-courses/best-for/<useCase>/` are
// titled "Bangkok-Area" (the tiers in all five locales, best-for in EN) and
// three of their intros say "within 90 minutes of Bangkok", yet until
// 2026-09-25 both rosters ranked every course in
// Thailand (a 720-minute Chiang Rai course sat on the ฿1,500 page). The rule now
// lives in lib/golf-courses-derived.ts (isBangkokArea, matchesUseCase, and the
// price BAND in getCoursesUnderPrice), and before this section nothing guarded
// it: section P went red on a revert only because the courses that would come
// back happened to be translated, and a best-for revert was invisible.
//
// The ORACLE is rebuilt here from the course files, not imported, and that is
// the point. ROSTER_MAX_DRIVE_MIN is a literal 90 because the COPY says 90;
// importing BANGKOK_AREA_MAX_DRIVE_MIN would let one edit to lib satisfy both
// sides (and that module is server-only). The band edges and the use-case
// predicates ARE imported, from data/price-tiers.ts and
// data/golf-courses-use-cases.ts: those are the pages' own specification, so an
// edit there legitimately moves both sides together.
//
// Per page it asserts two things: every ItemList course is playable, within 90
// minutes, and inside the page's band or rule; and the item COUNT equals
// min(roster size, eligible courses). The count half catches a filter that got
// STRICTER, which the per-item half cannot see. A fee edit moves both halves
// together, so neither pins a derived top-N (CLAUDE.md's /compare/ warning).
//
// Anti-vacuity: REQUIRED_ROSTER_PAGES is an exact pin on pages JUDGED (the
// counter sits after the count verdict), paths must be unique, itemsJudged sits
// after each per-item verdict and must equal itemsSeen, and itemsSeen must
// EQUAL the sum of the per-page expectations (259 on 2026-09-25), which catches
// a skip placed before itemsSeen++ that the per-page checks cannot see. Derived,
// not a literal: a hand-set floor of 240 had 19 items of slack and would have
// reddened after about four ordinary course edits. Mutation-tested (L6 + L7
// together) on 2026-09-25 against a dev server, each mutant in lib/golf-courses-derived.ts: radius lifted with
// null still excluded (124 failures, the over-90 canary among them), null
// included too (157), band floor dropped (116), matchesUseCase back to the bare
// predicate (17, all three negative canaries), and isPlayable alone dropped
// from matchesUseCase (caught ONLY by the closed-course canary, because the
// roster callers already filter to playable courses; that run also hit one
// dev-server fetch flake). The unmutated control is green. KNOWN LIMITS: `<`
// for `<=` SURVIVES. Only the ฿1,500 and ฿2,500 bands hold courses at exactly
// 90 minutes and both have more eligible courses than slots, so the page still
// lists a full, valid roster; only which courses fill the lower slots changes
// (one on ฿1,500, three on ฿2,500). Seeing that would mean re-ranking with
// popularityScore here, the derived-top-N pin CLAUDE.md warns against. And a
// counter proves a comparison ran, not that it discriminates: `if (false && …)`
// over a verdict, or an early `return` after the floors, stays green. Smoke has
// no contract suite.
const ROSTER_MAX_DRIVE_MIN = 90;
// The page-side N: getCoursesUnderPrice(meta.thb, 12) in the tier page and
// getCoursesForUseCase(useCase, 8) in the best-for page.
const TIER_ROSTER_SIZE = 12;
const USE_CASE_ROSTER_SIZE = 8;
// 5 EN tiers + 20 translated tiers (getTranslatedPriceTierParams) + 6 use cases.
const REQUIRED_ROSTER_PAGES = 31;

/**
 * The roster oracle, rebuilt from the course files. Shared by L7 (per-page
 * membership and count) and L6 (its exact item total), so the two cannot
 * disagree about what a tier should list. Independent of lib by construction:
 * nothing here imports lib/golf-courses-derived.ts.
 */
async function loadRosterOracle() {
  const { PRICE_TIERS } = await import("../data/price-tiers");
  const { loadCourseFiles } = await import("./course-files");
  const courses: GolfCourse[] = (await loadCourseFiles()).map((e) => e.course);
  const byPath = new Map(courses.map((c) => [`/golf-courses/${c.region}/${c.slug}/`, c]));
  const playable = (c: GolfCourse) =>
    c.status === "published" && (!c.operational_status || c.operational_status === "open");
  const near = (c: GolfCourse) =>
    c.drive_time_from_bangkok_min !== null && c.drive_time_from_bangkok_min <= ROSTER_MAX_DRIVE_MIN;
  const ceilings = PRICE_TIERS.map((t) => t.thb);
  const bandRule = (thb: number) => {
    const floor = Math.max(0, ...ceilings.filter((x) => x < thb));
    return {
      what: `weekday fee in (${floor}, ${thb}]`,
      test: (c: GolfCourse) =>
        c.green_fee_weekday_thb !== null && c.green_fee_weekday_thb > floor && c.green_fee_weekday_thb <= thb,
    };
  };
  // What a page listing up to `size` courses matching `test` must show.
  const expectedCount = (size: number, test: (c: GolfCourse) => boolean) =>
    Math.min(size, courses.filter((c) => playable(c) && near(c) && test(c)).length);
  return { PRICE_TIERS, courses, byPath, playable, near, bandRule, expectedCount };
}

async function runRosterClaimTests() {
  console.log("\n\x1b[1mL7) Tier and best-for rosters are Bangkok-area\x1b[0m");
  const { getTranslatedPriceTierParams } = await import("../data/price-tiers");
  const { USE_CASES, USE_CASE_RULES } = await import("../data/golf-courses-use-cases");
  let oracle: Awaited<ReturnType<typeof loadRosterOracle>>;
  try {
    oracle = await loadRosterOracle();
  } catch (err) {
    fail("L7 roster oracle", `could not load the course files: ${String(err)}`);
    return;
  }
  const { PRICE_TIERS, courses, byPath, playable, near, bandRule, expectedCount } = oracle;
  type Course = GolfCourse;
  const pages: { path: string; size: number; rule: { what: string; test: (c: Course) => boolean } }[] = [];
  for (const t of PRICE_TIERS) {
    pages.push({ path: `/golf-courses/under/${t.slug}/`, size: TIER_ROSTER_SIZE, rule: bandRule(t.thb) });
  }
  for (const { locale, tier } of getTranslatedPriceTierParams()) {
    const t = PRICE_TIERS.find((x) => x.slug === tier);
    if (!t) {
      fail(`L7 translated tier ${locale}/${tier}`, "registered in PRICE_TIER_I18N but absent from PRICE_TIERS");
      continue;
    }
    pages.push({ path: `/${locale}/golf-courses/under/${tier}/`, size: TIER_ROSTER_SIZE, rule: bandRule(t.thb) });
  }
  for (const u of USE_CASES) {
    pages.push({
      path: `/golf-courses/best-for/${u}/`,
      size: USE_CASE_ROSTER_SIZE,
      rule: { what: `the ${u} predicate`, test: USE_CASE_RULES[u].predicate },
    });
  }
  if (new Set(pages.map((p) => p.path)).size !== pages.length) {
    fail("L7 page list", "duplicate paths: a duplicate can stand in for a dropped page and keep the pin satisfied");
  }

  let pagesJudged = 0;
  let itemsSeen = 0;
  let itemsJudged = 0;
  let expectedTotal = 0;
  for (const pg of pages) {
    try {
      const res = await fetch(`${BASE}${pg.path}`, { redirect: "manual" });
      if (res.status !== 200) {
        fail(`L7 ${pg.path}`, `expected 200, got ${res.status}`);
        continue;
      }
      const body = await res.text();
      let list: Record<string, any> | null = null;
      for (const m of body.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
        try {
          const j = JSON.parse(m[1]);
          if (j["@type"] === "ItemList") list = j;
        } catch {
          /* not this blob */
        }
      }
      if (!list || !Array.isArray(list.itemListElement)) {
        fail(`L7 ${pg.path}`, "no ItemList JSON-LD (getCourseRoundupJsonLd output missing or unparseable)");
        continue;
      }
      const items: any[] = list.itemListElement;
      for (const el of items) {
        itemsSeen++;
        let itemPath: string | undefined;
        try {
          // golfCourseItem builds the url from SITE_URL, which need not equal
          // BASE, and it is the EN URL even on a translated page; strip any
          // locale prefix defensively rather than depend on that.
          itemPath = new URL(el?.item?.url).pathname.replace(/^\/(?:th|ja|ko|zh)(?=\/)/, "");
        } catch {
          itemPath = undefined;
        }
        const c = itemPath ? byPath.get(itemPath) : undefined;
        const problems: string[] = [];
        if (!c) {
          problems.push(`no course file for ${JSON.stringify(el?.item?.url)}`);
        } else {
          if (!playable(c)) problems.push(`not playable (status ${c.status}, ${c.operational_status ?? "open"})`);
          if (!near(c)) {
            problems.push(
              c.drive_time_from_bangkok_min === null
                ? "no drive time (a flight, not a drive, from Bangkok)"
                : `drive time ${c.drive_time_from_bangkok_min} min, over ${ROSTER_MAX_DRIVE_MIN}`,
            );
          }
          if (!pg.rule.test(c)) problems.push(`fails ${pg.rule.what} (weekday fee ${c.green_fee_weekday_thb})`);
        }
        itemsJudged++; // after the verdict is computed, never above it
        if (problems.length > 0) {
          fail(`L7 ${pg.path} lists ${itemPath ?? "?"}`, problems.join("; "));
        }
      }
      const eligible = courses.filter((c) => playable(c) && near(c) && pg.rule.test(c)).length;
      const expected = expectedCount(pg.size, pg.rule.test);
      const countOk = items.length === expected;
      pagesJudged++; // after the count verdict
      expectedTotal += expected;
      if (!countOk) {
        fail(
          `L7 ${pg.path} lists ${items.length} course(s)`,
          `expected ${expected} = min(${pg.size}, ${eligible} playable courses within ${ROSTER_MAX_DRIVE_MIN} min matching ${pg.rule.what}). Fewer means the roster filter got stricter than the page's claim; more means it got looser.`,
        );
      }
    } catch (err) {
      fail(`L7 ${pg.path} fetch error`, String(err));
    }
  }

  if (pagesJudged !== REQUIRED_ROSTER_PAGES) {
    fail(
      `L7 judged ${pagesJudged} roster page(s)`,
      `expected exactly ${REQUIRED_ROSTER_PAGES} (5 EN tiers + 20 translated tiers + 6 use cases). A shortfall with no fetch error above means pages were skipped; a new tier, locale or use case means re-derive this pin.`,
    );
  } else {
    pass(`L7 judged all ${pagesJudged} tier and best-for roster pages`);
  }
  if (itemsJudged !== itemsSeen) {
    fail(
      `L7 saw ${itemsSeen} roster item(s) but judged ${itemsJudged}`,
      "an item was counted without being checked: look for an early exit between itemsSeen++ and itemsJudged++",
    );
  }
  if (itemsSeen !== expectedTotal) {
    fail(
      `L7 checked ${itemsSeen} roster item(s)`,
      `expected exactly ${expectedTotal}, the sum of the per-page expectations (259 on 2026-09-25). With every page's own count passing, a mismatch means items were skipped before itemsSeen++.`,
    );
  } else if (itemsJudged === itemsSeen) {
    pass(
      `L7 every one of ${itemsSeen} listed courses is playable, within ${ROSTER_MAX_DRIVE_MIN} min, and in its page's band or rule`,
    );
  }

  // The course page's "best for" cross-link, on DERIVED canaries rather than
  // pinned slugs, one per way the link can be wrong. Every canary matches at
  // least one use-case rule, so only the Bangkok-area and playable gates decide
  // whether it links:
  //   - a playable course with NO drive time (Phuket, Chiang Mai): no link;
  //   - a playable course with a REAL drive time over 90 minutes: no link
  //     (without this, a `?? 0`-style null fix-up could pass the first canary
  //     while a 120-minute course still linked);
  //   - a CLOSED course within 90 minutes: no link (its page still renders, and
  //     dropping isPlayable from matchesUseCase is invisible to the rosters,
  //     whose callers already filter to playable courses);
  //   - a playable course within 90 minutes: a link.
  // The best-for link is the only /golf-courses/best-for/ href a course page
  // renders, so each negative is clean.
  const matchesAny = (c: Course) => USE_CASES.some((u) => USE_CASE_RULES[u].predicate(c));
  const canaries: [string, Course | undefined, boolean][] = [
    ["no drive time", courses.find((c) => playable(c) && c.drive_time_from_bangkok_min === null && matchesAny(c)), false],
    ["over 90 min", courses.find((c) => playable(c) && c.drive_time_from_bangkok_min !== null && !near(c) && matchesAny(c)), false],
    ["closed, within 90 min", courses.find((c) => !playable(c) && near(c) && matchesAny(c)), false],
    ["playable, within 90 min", courses.find((c) => playable(c) && near(c) && matchesAny(c)), true],
  ];
  for (const [kind, c, wantLink] of canaries) {
    if (!c) {
      fail(
        `L7 best-for cross-link canary (${kind})`,
        "no course of this kind matches any use-case rule, so this check has no subject",
      );
      continue;
    }
    const path = `/golf-courses/${c.region}/${c.slug}/`;
    try {
      const res = await fetch(`${BASE}${path}`, { redirect: "manual" });
      if (res.status !== 200) {
        fail(`L7 ${path}`, `expected 200, got ${res.status}`);
        continue;
      }
      const hasLink = renderedMarkup(await res.text()).includes('href="/golf-courses/best-for/');
      if (hasLink !== wantLink) {
        fail(
          `L7 ${path} best-for cross-link`,
          wantLink
            ? "a playable course within 90 minutes that matches a use-case rule rendered no best-for link"
            : `${kind}, yet the course links to a Bangkok-area best-for list that cannot include it (route the link through matchesUseCase, not the bare predicate)`,
        );
      } else {
        pass(`L7 ${path} (${kind}) ${wantLink ? "links" : "does not link"} to a best-for list`);
      }
    } catch (err) {
      fail(`L7 ${path} fetch error`, String(err));
    }
  }
}

async function runWayfindingTests() {
  console.log("\n\x1b[1mM) Wayfinding copy (BTS Chidlom = Exit 4)\x1b[0m");
  for (const t of wayfindingTests) {
    const label = `${t.path} ${t.what}`;
    try {
      const res = await fetch(`${BASE}${t.path}`, { redirect: "follow" });
      if (res.status !== 200) {
        fail(label, `expected 200, got ${res.status}`);
        continue;
      }
      const body = renderedMarkup(await res.text());
      const wrong = body.match(t.forbid);
      if (wrong) {
        fail(
          label,
          `serves the wrong BTS Chidlom exit (found "${wrong[0]}") — the correct exit is 4`,
        );
      } else if (!t.expect.test(body)) {
        fail(
          label,
          `wayfinding copy missing — expected ${t.expect} on the page. If the copy moved, update this test rather than dropping it.`,
        );
      } else {
        pass(label);
      }
    } catch (err) {
      fail(`${label} fetch error`, String(err));
    }
  }
}

// ── N) Region-hub course-count agreement (ICU plural branches) ──────
// GolfCourseRegion.metaDescription is one string serving regions with 58
// courses and regions with 1, so it carries an ICU plural. Three regions sit
// on the =1 branch (north-misc, khao-lak, krabi — courseCount: 1 in
// REGION_META); everything else takes `other`. Before PR #88 there was no
// plural and the three shipped "all 1 golf courses" to Google.
//
// The =1 set is DERIVED, not hand-listed. lib/golf-courses.ts is
// `import 'server-only'` and cannot be imported here, but REGION_META.courseCount
// is not the authority anyway: validate-courses.ts fails CI unless courseCount
// equals the region's index.ts slug count, so index.ts is the file that really
// decides the plural branch — and it is a plain data module this script can
// import. A region crossing the 1-course line now moves itself in or out of
// these cases; the `other`-branch cases below are fixed and need no edit.
//
// Assertions are matched pairs (correct form present AND broken form absent),
// like section M — so copy that silently vanishes fails instead of passing
// vacuously. Both plural branches are exercised, in EN and in TH.
//
// Counts are matched with `\d+`, NOT `\d\d+`: nine of the fourteen regions have
// a single-digit courseCount, so a two-digit-minimum pattern would fail the
// moment this list grows past bangkok. The count being ≠1 in the `other` cases
// is already guaranteed by `forbid`, which runs first.
//
// TH is asserted on BOTH branches, because the structural-parity batch in this
// same PR ships th/ja/ko/zh hubs for all three single-course regions — so
// /th/golf-courses/krabi/ is a real 200, not a 301 to English. The TH =1 cases
// are additionally intersected with the TH region-hub registry: an untranslated
// hub 301s to English, and following that redirect would fail the Thai
// assertion for a reason that has nothing to do with the plural. ja/ko/zh carry
// no plural by design (no plural morphology; か所/곳/座 read correctly at 1),
// so there is no branch of theirs to exercise here.

/** Regions whose index.ts lists exactly one slug — i.e. the ones REGION_META
 *  must declare `courseCount: 1` for (validate-courses.ts enforces that
 *  equality), and therefore the ones that render the ICU `=1` branch. */
async function singleCourseRegions(): Promise<string[]> {
  const fs = await import("node:fs");
  const nodePath = await import("node:path");
  const { pathToFileURL } = await import("node:url");
  // Resolved from this file, not process.cwd(): CI invokes the script by path
  // from the repo root, but a developer running it from anywhere else must not
  // silently get an empty list (which would drop the =1 branch from the suite).
  const root = nodePath.join(__dirname, "..", "data", "golf-courses");
  const out: string[] = [];
  for (const region of fs.readdirSync(root)) {
    const abs = nodePath.join(root, region, "index.ts");
    if (!fs.existsSync(abs)) continue;
    const mod = await import(pathToFileURL(abs).href);
    // Both index shapes in the tree: `export default { slugs }` (hand-written)
    // and `const index = { slugs: [...] }; export default index` (generated).
    const slugs: string[] = (mod.default ?? mod).slugs ?? [];
    if (slugs.length === 1) out.push(region);
  }
  return out;
}

async function buildRegionCountTests(): Promise<
  { path: string; expect: RegExp; forbid: RegExp; what: string }[]
> {
  const singles = await singleCourseRegions();
  const { getRegisteredRegionHubPaths } = await import(
    "../lib/translated-routes"
  );
  const thHubs = new Set(getRegisteredRegionHubPaths("th"));

  return [
    // =1 branch — EN. These are the whole reason the plural exists.
    ...singles.map((region) => ({
      path: `/golf-courses/${region}/`,
      expect: /Our guide to \d+ golf course in /,
      forbid: /\d+ golf courses in/,
      what: "EN meta description (=1 branch)",
    })),
    // =1 branch — TH. Thai has no plural; the =1 branch exists only to drop
    // ครบทั้ง ("the complete set of"), which reads wrong applied to one item.
    ...singles
      .filter((region) => thHubs.has(`/golf-courses/${region}`))
      .map((region) => ({
        path: `/th/golf-courses/${region}/`,
        expect: /รายชื่อสนามกอล์ฟ.* \d+ แห่ง/,
        forbid: /ครบทั้ง/,
        what: "TH meta description (=1 branch)",
      })),
    // `other` branch — EN and TH, on a region that has many courses.
    {
      path: "/golf-courses/bangkok/",
      expect: /The full directory of all \d+ golf courses in /,
      forbid: /\b1 golf courses\b/,
      what: "EN meta description (other branch)",
    },
    {
      path: "/th/golf-courses/bangkok/",
      expect: /ครบทั้ง \d+ แห่ง/,
      forbid: /ครบทั้ง 1 แห่ง/,
      what: "TH meta description (other branch)",
    },
  ];
}

/** The `content` of <meta name="description"> — the string this section is about.
 *  Safe against og:/twitter: siblings: those are `property="og:description"` and
 *  `name="twitter:description"`, neither of which contains the literal
 *  `name="description"`, and `[^>]` cannot cross a tag boundary. */
function metaDescriptionOf(html: string): string | null {
  const m = html.match(
    /<meta[^>]+name="description"[^>]*\scontent="([^"]*)"/i,
  );
  return m ? m[1] : null;
}

/** Visible text: scripts/styles dropped, then tags stripped. The hub card puts
 *  the count and the noun in SEPARATE elements ("1 <span>course</span>"), so a
 *  raw-markup regex can never see the disagreement — it only exists in the
 *  rendered text. Scripts go first because NextIntlClientProvider serializes
 *  the whole message catalog into the flight payload. */
function visibleText(html: string): string {
  return renderedMarkup(html)
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    // Tags become a SPACE, not "". Dropping them outright welds neighbouring
    // elements together — "…<span>course</span></p><span>View all" collapses to
    // "courseView all", and a trailing \b in an assertion then never matches.
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

async function runRegionCountTests() {
  console.log(
    "\n\x1b[1mN) Region-hub course-count agreement (ICU plural)\x1b[0m",
  );
  const regionCountTests = await buildRegionCountTests();
  // The =1 cases are the entire point of this section, and they are derived.
  // A derivation that quietly yields nothing (moved data directory, changed
  // index.ts export shape) would leave only the `other`-branch cases running
  // and the section would still print green.
  const singleBranchCases = regionCountTests.filter((t) =>
    t.what.includes("=1"),
  );
  if (singleBranchCases.length === 0) {
    fail(
      "N derived zero =1-branch regions",
      "no data/golf-courses/<region>/index.ts lists exactly one slug — either every region genuinely grew past 1 (then delete this section and the ICU =1 branch with it), or singleCourseRegions() stopped reading the data and the plural branch is now untested.",
    );
  }
  for (const t of regionCountTests) {
    const label = `${t.path} ${t.what}`;
    try {
      const res = await fetch(`${BASE}${t.path}`, { redirect: "follow" });
      if (res.status !== 200) {
        fail(label, `expected 200, got ${res.status}`);
        continue;
      }
      const desc = metaDescriptionOf(await res.text());
      if (desc === null) {
        fail(label, "no <meta name=\"description\"> on the page");
      } else if (t.forbid.test(desc)) {
        fail(
          label,
          `count/noun disagreement in the meta description: "${desc}" — the ICU plural in messages/*.json GolfCourseRegion.metaDescription is missing or bypassed`,
        );
      } else if (!t.expect.test(desc)) {
        fail(
          label,
          `expected ${t.expect} in the meta description, got "${desc}". If the copy was reworded, update this test rather than dropping it.`,
        );
      } else {
        pass(label);
      }
    } catch (err) {
      fail(`${label} fetch error`, String(err));
    }
  }

  // The /golf-courses/ directory renders one card per region with the count
  // next to the noun. Same defect class as the meta description above, but in
  // VISIBLE body copy — it shipped "1 courses" three times in EN.
  const hubLabel = "/golf-courses/ EN region-card course count";
  try {
    const res = await fetch(`${BASE}/golf-courses/`, { redirect: "follow" });
    if (res.status !== 200) {
      fail(hubLabel, `expected 200, got ${res.status}`);
    } else {
      const text = visibleText(await res.text());
      if (/\b1 courses\b/.test(text)) {
        fail(
          hubLabel,
          "region card renders '1 courses' — GolfCourseHub.coursesCount lost its ICU plural, or the count was interpolated outside the message again",
        );
      } else if (!/\b1 course\b/.test(text)) {
        fail(
          hubLabel,
          "expected a '1 course' card (north-misc / khao-lak / krabi each hold one). If every region now has 2+, drop this assertion; otherwise the card copy moved.",
        );
      } else {
        pass(hubLabel);
      }
    }
  } catch (err) {
    fail(`${hubLabel} fetch error`, String(err));
  }
}

// ── O) Localized drive-time labels on translated hub + tier pages ────
//
// driveTimeLabel() builds its text in CODE from DRIVE_TIME_L10N rather than
// reading messages/*.json, so a caller that omits the locale argument silently
// falls back to 'en' and ships "~50 min" into Japanese chrome. That is exactly
// what RoundupList and CourseMapExplorer did, on 20 tier pages and 56 region
// hubs, and NOTHING went red: lint, typecheck, all five validators and the
// whole smoke suite passed on the bug and on each of four separate reverts of
// the fix — 35 measurements, 35 green. The locale parameter has a DEFAULT
// value, so the compiler cannot see the omission either.
//
// The negative half is the load-bearing one and it is safe precisely because
// "~50 min" is a code-generated format literal, not prose: measured 0 hits
// across all 76 translated golf-course URLs on a correct tree. It carries none
// of the risk of the checkScript cautionary tale in CLAUDE.md, which fired on
// eleven legitimately cross-script strings — there is no reason for the EN
// drive-time template to appear on a non-EN page.
//
// The positive half is a SECTION-level floor, not a per-page assertion, and
// that distinction is the whole design. Eight translated pages
// (/{th,ja,ko,zh}/golf-courses/{phuket,chiang-mai}/) legitimately show no
// drive time at all because no course in those regions carries
// drive_time_from_bangkok_min. A per-page matched pair would fire on all eight
// correct pages, and a gate that fires on correct code gets switched off.
const DRIVE_TIME_EN_LEAK = /~\d+(?:\.\d+)?\s*(?:min\b|h\b)/;
const DRIVE_TIME_OWN_MARKER: Record<string, RegExp> = {
  th: /~\d+(?:\.\d+)?\s*(?:นาที|ชม\.)/g,
  ja: /約\d+(?:\.\d+)?(?:分|時間)/g,
  ko: /약\s*\d+(?:\.\d+)?(?:분|시간)/g,
  zh: /约\d+(?:\.\d+)?(?:分钟|小时)/g,
};
// Real number, not `> 0`: the suite must fail if the derivation stops yielding
// pages rather than passing vacuously on an empty corpus.
const DRIVE_TIME_MIN_MARKERS = 300;
const DRIVE_TIME_MIN_PAGES = 60;

async function runLocalizedDriveTimeTests() {
  console.log(
    "\n\x1b[1mO) Localized drive-time labels (translated hubs + tiers)\x1b[0m",
  );
  const { getTranslatedRegionHubParams } = await import(
    "../data/golf-courses-i18n"
  );
  const { getTranslatedPriceTierParams } = await import("../data/price-tiers");

  const urls = [
    ...getTranslatedRegionHubParams().map(
      ({ locale, region }: { locale: string; region: string }) => ({
        locale,
        path: `/${locale}/golf-courses/${region}/`,
      }),
    ),
    ...getTranslatedPriceTierParams().map(
      ({ locale, tier }: { locale: string; tier: string }) => ({
        locale,
        path: `/${locale}/golf-courses/under/${tier}/`,
      }),
    ),
  ];

  if (urls.length < DRIVE_TIME_MIN_PAGES) {
    fail(
      "O derived too few translated pages",
      `only ${urls.length} URLs from the hub + tier registries (floor ${DRIVE_TIME_MIN_PAGES}) — the registries moved or the import shape changed, and this section would otherwise pass on an empty corpus`,
    );
    return;
  }

  let markerTotal = 0;
  for (const { locale, path } of urls) {
    const label = `${path} drive-time locale`;
    try {
      const res = await fetch(`${BASE}${path}`, { redirect: "follow" });
      if (res.status !== 200) {
        fail(label, `expected 200, got ${res.status}`);
        continue;
      }
      // <script> stripped: NextIntlClientProvider serializes the whole catalog
      // into the flight payload, so an un-stripped body would let a string that
      // never renders satisfy the check.
      const markup = renderedMarkup(await res.text());
      const leak = markup.match(DRIVE_TIME_EN_LEAK);
      if (leak) {
        fail(
          label,
          `English drive-time label "${leak[0]}" on a ${locale} page — a driveTimeLabel() call is missing its locale argument and defaulted to 'en' (lib/format.ts)`,
        );
        continue;
      }
      markerTotal += (markup.match(DRIVE_TIME_OWN_MARKER[locale]) ?? []).length;
      pass(label);
    } catch (err) {
      fail(`${label} fetch error`, String(err));
    }
  }

  // Anti-vacuity: without this, a change that stopped rendering drive times
  // altogether would satisfy every negative assertion above and print green.
  // The count goes in the label, not just in the failure message: a floor whose
  // margin is invisible while green tells you it was breached only after it is
  // too late to plan for. Reading "717/300" across builds shows the headroom
  // shrinking; reading "✓" does not.
  const label = `O localized drive-time markers present (${markerTotal} >= ${DRIVE_TIME_MIN_MARKERS})`;
  if (markerTotal < DRIVE_TIME_MIN_MARKERS) {
    fail(
      label,
      `only ${markerTotal} localized drive-time labels across ${urls.length} translated pages — the negative assertions above cannot distinguish "correctly localized" from "not rendered at all", so this floor is what makes them mean something`,
    );
  } else {
    pass(label);
  }
}

// ── P) EN-fallback pull quotes must match the EN page ────────────────
//
// A course with no translated `prose.overview` renders its ENGLISH overview on
// a translated tier page — the documented per-field fallback. The pull quote
// EXCERPTS that text, and excerpting is language-specific, so the excerpt must
// be taken with the language of the TEXT, not of the page. PR #97 used the page
// locale: on ja/zh (which split only on 。) English text has no terminator, so
// the whole ~800-char paragraph shipped where ~165 chars had shipped before.
//
// The assertion is EQUALITY against the EN page rather than a length threshold,
// and that choice is the whole design:
//   - The EN page is an independent oracle. localizedOverview short-circuits on
//     locale === 'en', so a locale-branch defect structurally cannot corrupt
//     both sides of the comparison.
//   - A length threshold CANNOT work. Thai correct output spans [68, 1042]
//     because Thai has no sentence-terminating punctuation and correctly
//     returns the whole overview; Thai buggy output spans [470, 1146]. The
//     ranges overlap by 572 chars — no threshold separates them, and a blanket
//     400-char rule fires on 5 of 5 correct Thai tier pages. Scoped to ja/ko/zh
//     the separating window is [373, 470], both edges owned by editorial prose,
//     which is one long English opening sentence away from firing on correct
//     code. CLAUDE.md's checkScript note is the precedent for why that gets a
//     gate switched off.
// Measured red/green: 0 mismatches of 148 on the fixed tree, 111 of 148 on the
// unfixed one — and it catches the Thai regression, which no length rule can.
// COUNTDOWN, not a ratchet — this is the one floor in the file that moves DOWN.
// It counts (course, locale) pairs on the 20 translated tier pages where the
// course has NO translated prose.overview, so the EN fallback fires and there is
// something to compare. Every translation batch REMOVES comparisons, so unlike
// MIN_COURSES/packageOfferSeen this number shrinks and the floor must be lowered
// deliberately rather than raised. It also moves whenever tier-roster
// membership changes: the roster rule itself (getCoursesUnderPrice), or a
// course edit (fee, drive time, status, a popularityScore input); either can
// move it in either direction.
//
// Today: 64, across SIXTEEN courses, one tier slot each (the bands are
// disjoint, so no course sits on two tiers). The tiers used to rank every
// course in Thailand under each ceiling; #146 made them Bangkok-area price
// bands (within 90 minutes, above the next-lower ceiling), which took it
// 72 -> 88 against the registry of the time: the courses that joined carry
// fewer translated overviews than the ones that left, and the bands list 43
// items per locale instead of 60. Batch 12 Tranche 1 (nine bangkok courses)
// then took it 88 -> 64: six of its courses sit on the banded rosters, 6 x 4
// locales = 24 retired. Derived per (tier, locale) from the registry against
// the applied tree (getCoursesUnderPrice(thb, 12) under --conditions=
// react-server), and checked by reproducing main's 88 with the same script on
// main's tree; not obtained by subtraction. Each translation batch that
// reaches a tier roster retires 4 per tier slot it occupies (one per
// translated locale).
//
// All sixteen are untranslated BANGKOK courses, so bangkok tranches 2 and 3
// take this to ZERO: the re-scope below is due within that series. The
// re-scope target named below (region hubs) does not work either: hubs render
// no pull quote (RoundupList is used only by /under/, /near/ and /best-for/,
// and the last two pin locale 'en'), and the bangkok hub keeps its closed
// courses untranslated. Once the tier rosters are fully translated no
// localized surface renders an EN-fallback pull quote at all; replace this
// section with a unit-level check of localizedOverview + firstSentence over a
// fixture course before tranche 3.
//
// Pinned AT the true value on purpose, same discipline as the ratchets above: a
// floor below the population is a guard gone slack, and here it would also hide
// the fact that this check is being consumed. The cost is that the next batch
// which translates a tier-roster course turns section P red — that is the
// intended forcing function, not a bug. Re-derive, do not guess.
//
// WHEN THIS APPROACHES ZERO: the check has run out of subjects and must be
// re-scoped, not deleted. The defect it guards (an excerpt taken with the PAGE's
// locale instead of the TEXT's) still exists; it just stops being observable on
// tier pages once every rostered course is translated. The re-scope is to point
// it at a surface that still has untranslated courses — the region hubs, whose
// rosters are the full region roster rather than a derived top-12.
const FALLBACK_MIN_COMPARISONS = 64;

async function runFallbackPullQuoteTests() {
  console.log(
    "\n\x1b[1mP) EN-fallback pull quotes match the EN page\x1b[0m",
  );
  const { getTranslatedPriceTierParams } = await import("../data/price-tiers");

  // Pull quotes keyed by the course href on the card, so the two pages can be
  // aligned per course rather than by position — the rosters are identically
  // ordered today, but that is a derived top-12 and not something to depend on.
  const quotesByCourse = async (path: string) => {
    const res = await fetch(`${BASE}${path}`, { redirect: "follow" });
    if (res.status !== 200) return null;
    const markup = renderedMarkup(await res.text());
    const out = new Map<string, string>();
    for (const li of markup.split("<li>").slice(1)) {
      const href = li.match(/href="([^"]*\/golf-courses\/[^"]+)"/)?.[1];
      const quote = li.match(/line-clamp-2"[^>]*>([\s\S]*?)<\/p>/)?.[1];
      if (!href || !quote) continue;
      // DECODE before comparing. These quotes come out of raw markup, and this
      // check does two things that entity encoding silently breaks: it measures
      // LENGTH and it compares a 40-character PREFIX. A course name containing
      // "&" renders as "&amp;", which adds 4 characters and — the part that
      // actually bit — shifts the first point of divergence past the 40-char
      // window. rancho-charnvee's zh quote opens
      // "Rancho Charnvee Resort &amp; Country Club是一座…" against EN's
      // "…Country Club is an…": decoded they diverge at index 38 and the guard
      // correctly stands down, but encoded both sides share the first 40 chars
      // ("…Country Clu") and the guard fired on correct Chinese copy.
      const decoded = quote
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#x27;|&#39;/g, "'")
        .replace(/&nbsp;/g, " ");
      // Strip any locale prefix so /ja/golf-courses/x and /golf-courses/x match.
      out.set(href.replace(/^\/[a-z]{2}(?=\/golf-courses\/)/, ""), decoded.trim());
    }
    return out;
  };

  const enCache = new Map<string, Map<string, string> | null>();
  let compared = 0;

  for (const { locale, tier } of getTranslatedPriceTierParams() as {
    locale: string;
    tier: string;
  }[]) {
    const label = `/${locale}/golf-courses/under/${tier}/ EN-fallback quote fidelity`;
    try {
      const enPath = `/golf-courses/under/${tier}/`;
      if (!enCache.has(enPath)) enCache.set(enPath, await quotesByCourse(enPath));
      const en = enCache.get(enPath);
      const loc = await quotesByCourse(`/${locale}/golf-courses/under/${tier}/`);
      if (!en || !loc) {
        fail(label, "could not fetch or parse the tier page (expected 200 + pull quotes)");
        continue;
      }
      const bad: string[] = [];
      for (const [href, enQuote] of en) {
        const locQuote = loc.get(href);
        if (locQuote === undefined) continue; // roster differs; not this check's business
        // Equal means an EN-fallback slot excerpted identically on both pages —
        // the passing case. A translated course SHOULD differ; that is the
        // feature, not a defect, and is filtered out below.
        if (locQuote === enQuote) {
          compared++;
          continue;
        }
        // Differs: either a real translation (fine) or a mis-excerpted EN
        // fallback. Distinguish by asking whether the localized text is still
        // English — an EN fallback that was excerpted with the wrong language
        // stays English but comes out longer than the EN page's excerpt.
        const asciiRatio =
          (locQuote.match(/[A-Za-z]/g) ?? []).length / Math.max(locQuote.length, 1);
        if (asciiRatio > 0.5 && locQuote.startsWith(enQuote.slice(0, 40))) {
          compared++;
          bad.push(`${href} (${locale}=${locQuote.length}ch vs en=${enQuote.length}ch)`);
        }
      }
      if (bad.length > 0) {
        fail(
          label,
          `${bad.length} English-fallback pull quote(s) differ from the EN page — the excerpt was taken with the PAGE locale instead of the text's: ${bad.slice(0, 3).join("; ")}`,
        );
      } else {
        pass(label);
      }
    } catch (err) {
      fail(`${label} fetch error`, String(err));
    }
  }

  // Anti-vacuity with a real number: as translation coverage grows the
  // EN-fallback set shrinks, and this section would otherwise pass by
  // comparing nothing at all. Same trap PR #88's courseDetailHref negative
  // assertion hit when a batch translated the course it was pinned to.
  // Count in the label — see the note on section O's floor. This one matters
  // more: the EN-fallback set SHRINKS with every translation batch, so the
  // margin here is a countdown, and a green "✓" hides how much is left.
  const label = `P compared ${compared} EN-fallback quotes (>= ${FALLBACK_MIN_COMPARISONS})`;
  if (compared < FALLBACK_MIN_COMPARISONS) {
    fail(
      label,
      `only ${compared} EN-fallback pull quotes were compared — either translation coverage grew (re-baseline this floor) or the selector stopped matching and the section is passing on an empty set`,
    );
  } else {
    pass(label);
  }
}

// ── Q) Region-hub internal links on homepage + /golf/ ───────────────
// The region hubs (/golf-courses/<region>) sit around search position 10-11
// and gain more from internal links off high-authority pages than from more
// course pages (the GSC read behind this batch). RegionHubLinks renders a link
// to EVERY region hub on the homepage and on /golf/. This section guards that a
// future refactor of either page can't silently drop the block — which would
// quietly undo the entire SEO point of the change with every other gate green.
//
// Anti-vacuity: assert the FULL region set is linked on each surface, not "at
// least one". The expected set is DERIVED from the data/golf-courses directory
// (the same source singleCourseRegions() reads, and the set validate-courses.ts
// forces REGION_META — hence RegionHubLinks' own iteration — to match), so a new
// region raises the bar automatically. A real floor (MIN_REGION_DIRS) guards the
// derivation itself: an empty readdir would otherwise make "linked ⊇ ∅" pass
// vacuously.
//
// Surface scope is deliberate and matches the render decision: the homepage body
// reaches only en/th (ja/ko/zh return bespoke landing pages BEFORE it), so only
// / and /th/ are asserted for the homepage — but /golf/ carries the block for
// all five locales, so all five /golf/ URLs are asserted. Locale prefix is ""
// for en (default locale, unprefixed) and "/<locale>" otherwise, matching how
// next-intl's Link prefixes these hrefs.
const MIN_REGION_DIRS = 14;
// Surfaces are a HARDCODED list, so they need their own floor: MIN_REGION_DIRS
// guards the region set (the inner expectation) and says nothing about how many
// PAGES were fetched. Without this, trimming or emptying `surfaces` drops the
// section to zero assertions while it still prints its header and exits 0 — the
// MIN_SEO_URLS / MIN_TITLE_ASSERTIONS shape. A floor (not an equality) because
// the list may legitimately GROW: `surfaces` has no other contributors, so
// emptying it yields 0 < 7 and fails.
const MIN_SURFACES = 7;

/**
 * ...and a pin on surface IDENTITY, because the floor above counts surfaces and
 * says nothing about WHICH ones. Measured bypass: replace ["/ja/golf/", "/ja"]
 * with a duplicate of ["/", ""] and `surfaces.length` stays 7, the floor is
 * green, `judged` reaches 7, and the section prints 7 ✓ while /ja/golf/ is never
 * fetched — GREEN with that page rendering zero region links. This is exactly
 * the hole REQUIRED_TITLE_ASSERTIONS exists for one section over (MIN_SEO_URLS
 * counts URLs, so a delete-plus-add holds the count and the assertion vanishes);
 * the first version of this section implemented the counting half only.
 *
 * Pinned as PATHS, so dropping or substituting a surface is a two-place edit.
 * The locale scope is the load-bearing decision this protects: /golf/ must be
 * asserted in all five locales while the homepage is only reachable in en/th.
 *
 * KNOWN LIMITS, stated rather than implied — neither counter nor pin can see:
 * (a) a `return` between the floor and the post-loop coverage check (0 passes,
 * 0 failures, exit 0), or (b) a disarmed verdict BODY (`if (false && ...)`, a
 * deleted fail(), a widened predicate, or linkedRegionSlugs stubbed to return
 * `regions`) — all measured GREEN with a real defect live. A counter proves a
 * comparison RAN, never that it DISCRIMINATES. Only an external contract suite
 * catches those, and smoke has none (a named repo-wide gap, not solved here).
 * On (b), note the widened predicate is WORSE than it reads: relaxing this to
 * "at least one region linked" was measured GREEN with 13 of 14 regions gone.
 *
 * (c) THE PREDICATE IS A PROXY, and this is the limit to read before trusting
 * the section. It asserts the href is PRESENT, not that it passes link equity —
 * which is the property the whole change exists for. Measured GREEN, with all
 * 14 hrefs intact and the SEO purpose entirely defeated: adding `rel="nofollow"`
 * to the region Link, wrapping the block in `hidden` / `display:none` /
 * `<template>` / `<noscript>`, or replacing the localized region label with
 * constant text (anchor text is a large part of internal-link value and nothing
 * here reads it). Rendering them inside a `<script>` IS caught, because
 * renderedMarkup() strips it. So a reviewer must read the component; a green Q
 * means "the links are in the markup", never "the links still carry weight".
 */
const REQUIRED_SURFACES: string[] = [
  "/",
  "/th/",
  "/golf/",
  "/th/golf/",
  "/ja/golf/",
  "/ko/golf/",
  "/zh/golf/",
];

/** A floor on the floor: an emptied REQUIRED_SURFACES iterates zero times and
 *  the subset check below passes while pinning nothing. */
const MIN_REQUIRED_SURFACES = 7;

/** Every RENDERED region directory under data/golf-courses — i.e. the ones
 *  holding an `index.ts`, which is the set RegionHubLinks renders via
 *  REGION_META.
 *
 *  The `index.ts` predicate is the SAME one `singleCourseRegions()` above uses,
 *  and it is load-bearing rather than defensive. Without it any subdirectory is
 *  demanded as a region: a `_shared/` or `images/` folder holding no file that
 *  exports `course` is invisible to `validate:courses` (its orphan check reads
 *  `onDisk`, which `scripts/course-files.ts` populates only from directories
 *  containing a non-index `.ts` exporting `course`), so it passes there and
 *  turns all 7 surfaces here RED on a correct tree — measured: injecting one
 *  extra directory name yields "0 passed / 7 failed … must link all 15
 *  regions". An `index.ts` is what makes a directory a rendered region, so it
 *  is the right gate. Deriving from `REGION_META` instead would be WRONG: the
 *  component iterates that same object, so the expectation would be satisfied
 *  by the code under test. The directory tree is the independent oracle. */
async function regionDirSlugs(): Promise<string[]> {
  const fs = await import("node:fs");
  const nodePath = await import("node:path");
  const root = nodePath.join(__dirname, "..", "data", "golf-courses");
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .filter((d) =>
      fs.existsSync(nodePath.join(root, d.name, "index.ts")),
    )
    .map((d) => d.name);
}

/** Region-hub slugs actually linked in the rendered markup for a given locale
 *  prefix, intersected with the real region set so sibling /golf-courses/under,
 *  /near, /compare and /best-for links are never miscounted as regions. */
function linkedRegionSlugs(
  html: string,
  prefix: string,
  regions: Set<string>,
): Set<string> {
  const re = new RegExp(
    `href="${prefix}/golf-courses/([a-z-]+)/?"`,
    "g",
  );
  const found = new Set<string>();
  const stripped = renderedMarkup(html);
  let m: RegExpExecArray | null;
  while ((m = re.exec(stripped)) !== null) {
    if (regions.has(m[1])) found.add(m[1]);
  }
  return found;
}

async function runRegionHubLinkTests() {
  console.log(
    "\n\x1b[1mQ) Region-hub internal links on homepage + /golf/\x1b[0m",
  );
  const regionList = await regionDirSlugs();
  const regions = new Set(regionList);

  if (regions.size < MIN_REGION_DIRS) {
    fail(
      "region-hub link floor",
      `only ${regions.size} region directories found (floor ${MIN_REGION_DIRS}) — the derivation is broken and every presence check below would pass vacuously`,
    );
    return;
  }

  // [path, localePrefix]. Homepage: en/th only (ja/ko/zh are bespoke). /golf/:
  // all five (it is a translated core route serving 200 in every locale).
  const surfaces: [string, string][] = [
    ["/", ""],
    ["/th/", "/th"],
    ["/golf/", ""],
    ["/th/golf/", "/th"],
    ["/ja/golf/", "/ja"],
    ["/ko/golf/", "/ko"],
    ["/zh/golf/", "/zh"],
  ];

  if (surfaces.length < MIN_SURFACES) {
    fail(
      "region-hub surface floor",
      `only ${surfaces.length} surface(s) declared (floor ${MIN_SURFACES}) — the surface list was trimmed, so this section is asserting less than it claims`,
    );
    return;
  }

  // Identity, not just count. Catches a substitution that holds the length.
  if (REQUIRED_SURFACES.length < MIN_REQUIRED_SURFACES) {
    fail(
      "region-hub required-surface floor",
      `only ${REQUIRED_SURFACES.length} required surface(s) pinned (floor ${MIN_REQUIRED_SURFACES}) — the pin was emptied, so the subset check below asserts nothing`,
    );
    return;
  }
  const declaredPaths = new Set(surfaces.map(([p]) => p));
  const unpinned = REQUIRED_SURFACES.filter((p) => !declaredPaths.has(p));
  if (unpinned.length > 0) {
    fail(
      "region-hub required surfaces",
      `surface(s) ${unpinned.join(", ")} are pinned in REQUIRED_SURFACES but absent from the fetched list — a surface was dropped or substituted while the count stayed at ${surfaces.length}`,
    );
    return;
  }

  // Counts surfaces that REACHED A VERDICT, asserted against surfaces.length
  // below. Every branch that records a pass/fail increments it, so the only way
  // to fall short is a `continue` that bypasses the verdict entirely — which is
  // exactly the L6 skip shape a length floor alone cannot see.
  let judged = 0;

  for (const [path, prefix] of surfaces) {
    const label = `${path} region-hub links`;
    try {
      const res = await fetch(`${BASE}${path}`, { redirect: "follow" });
      if (res.status !== 200) {
        fail(label, `expected 200, got ${res.status}`);
        judged++;
        continue;
      }
      const html = await res.text();
      const linked = linkedRegionSlugs(html, prefix, regions);
      const missing = regionList.filter((r) => !linked.has(r));
      // Only the PER-REGION links are asserted — deliberately NOT the block's
      // "View all" CTA. The site footer renders a locale-prefixed
      // `/golf-courses/` link on every page, so a `href="${prefix}/golf-courses/"`
      // check would pass on all seven surfaces whether or not RegionHubLinks
      // renders at all: a guard that cannot fail. The footer does NOT link the
      // individual region hubs, so the missing-regions check below genuinely
      // requires the block. Do not add a "View all" assertion here.
      if (missing.length > 0) {
        fail(
          label,
          `missing region-hub link(s): ${missing.join(", ")} — RegionHubLinks must link all ${regions.size} regions. If the block moved, update this test rather than dropping it.`,
        );
      } else {
        pass(label);
      }
      // AFTER the verdict, never beside the fetch: placed above, a `continue`
      // one line lower would keep judged === surfaces.length while evaluating
      // zero comparisons.
      judged++;
    } catch (err) {
      fail(`${label} fetch error`, String(err));
      judged++;
    }
  }

  if (judged !== surfaces.length) {
    fail(
      "region-hub surface coverage",
      `only ${judged} of ${surfaces.length} surfaces reached a verdict — a skip was introduced inside the loop`,
    );
  }
}

// ── R) Footer links the LOCALIZED rental agreement ─────────────────
//
// The defect this exists for was reported by a reader, not caught by CI: the
// footer's "Rental Agreement" label was localized in every catalog (ko
// "대여 약관") while its href went to the English-only page, so a Korean reader
// on the localized course-rental page, the one that sells the rental, landed
// on terms they could not read. The route is now translated
// (data/rental-agreement/) and Footer picks next-intl's Link from the
// registry, so the href must carry the locale prefix.
//
// Surface: /<l>/golf-course-club-rental/ in every non-EN locale, derived from
// ALL_LOCALES and pinned by IDENTITY (REQUIRED_AGREEMENT_FOOTER_LOCALES), not
// just by count: a count alone passed a list of four copies of one locale.
// Scoped to the course-rental page because it is the page that sells the
// rental. The agreement page itself would pass too: its "read the English
// version" notice uses next-intl `Link locale="en"`, which renders the
// /en/-PREFIXED href (next-intl forces a prefix whenever `locale` is passed),
// not the unprefixed one this section forbids.
//
// Each surface is a matched pair: the prefixed href present AND the unprefixed
// one absent. Measured against prod before the fix, BOTH halves were red in
// all four locales. The absent half earns its place for a footer that renders
// both links; the present half for one that drops the link entirely.
//
// KNOWN LIMITS, as for Q: this proves the href is in the rendered markup, not
// that the link is visible, and it does not read the label. `judged` proves
// each surface reached a verdict, never that the verdict discriminates; only a
// contract suite could, and smoke has none.
const REQUIRED_AGREEMENT_FOOTER_LOCALES = ["th", "ja", "ko", "zh"];

async function runAgreementFooterLinkTests() {
  console.log(
    "\n\x1b[1mR) Footer links the localized rental agreement\x1b[0m",
  );
  const { ALL_LOCALES } = await import("../lib/translated-routes");
  const locales = ALL_LOCALES.filter((l) => l !== "en");
  const same =
    locales.length === REQUIRED_AGREEMENT_FOOTER_LOCALES.length &&
    new Set(locales).size === locales.length &&
    REQUIRED_AGREEMENT_FOOTER_LOCALES.every((l) => (locales as readonly string[]).includes(l));
  if (!same) {
    fail(
      "agreement footer surfaces",
      `non-EN locales are [${locales.join(", ")}], expected exactly [${REQUIRED_AGREEMENT_FOOTER_LOCALES.join(", ")}] — update the pin if a locale was added, never trim it to make this pass`,
    );
    return;
  }

  let judged = 0;
  for (const l of locales) {
    const path = `/${l}/golf-course-club-rental/`;
    const label = `${path} footer agreement link`;
    try {
      const res = await fetch(`${BASE}${path}`, { redirect: "follow" });
      if (res.status !== 200) {
        fail(label, `expected 200, got ${res.status}`);
        judged++;
        continue;
      }
      const html = renderedMarkup(await res.text());
      const localized = new RegExp(
        `href="/${l}/golf-course-club-rental-agreement/?"`,
      ).test(html);
      const english = /href="\/golf-course-club-rental-agreement\/?"/.test(
        html,
      );
      if (!localized || english) {
        fail(
          label,
          `${localized ? "" : `no href="/${l}/golf-course-club-rental-agreement/"; `}${english ? 'still links the unprefixed EN agreement "/golf-course-club-rental-agreement/"' : ""}`,
        );
      } else {
        pass(label);
      }
      // AFTER the verdict (see Q): above it, a `continue` one line lower
      // would keep the count honest while comparing nothing.
      judged++;
    } catch (err) {
      fail(`${label} fetch error`, String(err));
      judged++;
    }
  }

  if (judged !== locales.length) {
    fail(
      "agreement footer coverage",
      `only ${judged} of ${locales.length} surfaces reached a verdict — a skip was introduced inside the loop`,
    );
  }
}

// ── S) Image optimizer allowlist ────────────────────────────────────
//
// next.config.js narrows `images` to qualities [70, 75], one Supabase pattern
// (the website-assets bucket, object endpoint, a strict per-segment character
// class, no query string, default port) and no local paths. Before that, prod
// ACCEPTED every shape in IMAGE_OFFLIST_CASES (measured 2026-09-24): any q from
// 1 to 100, any path on www.len.golf or len.golf, any relative path including a
// dynamic route, any object in the other public bucket of the shared Supabase
// project (`line-messages`), and a new key per `?query` or `%XX` spelling of a
// real object. Each accepted (url, w, q) is a billable transformation plus a
// cache entry held for minimumCacheTTL, and the caller chooses all three.
//
// Three checks:
//
// (1) Every (src, q) pair the scanned pages render must come back 200
//     image/* from THIS server's optimizer. next/image throws on an off-list
//     `quality` only in DEV (next/dist/shared/lib/image-loader.js); a
//     production build emits the URL unchanged and the image 400s in the
//     browser with build, typecheck and lint all green. So a new `quality={80}`,
//     or a src on a new host, bucket or unusual file name, fails here and
//     nowhere else in CI. Each pair is requested once, at the smallest width it
//     was rendered at: width is checked against deviceSizes/imageSizes, which
//     this change left alone.
// (2) The build's .next/images-manifest.json (what Vercel's optimizer is fed)
//     must list exactly the rendered q values, and its remote pattern must
//     reject every raw path in RAW_HOSTILE_PATHS while accepting every rendered
//     src. This is the only check here that sees VERCEL's semantics: Vercel
//     tests the pattern's regex against the RAW, still-encoded path and only
//     then fetches, and the fetch normalizes. On the PR #138 preview the plain
//     `…/website-assets/**` pattern let `%2e%2e/line-messages/<object>` through
//     to that other bucket (200). Next's own optimizer normalizes first, so the
//     fetches in (3) would pass either way; only the regex test catches it.
// (3) Every off-list case must 400 WITH Next's message for its rule, so a 400
//     for an unrelated reason (a bad width, an upstream failure) cannot stand
//     in for the rule under test; the control must 200 through the identical
//     request shape, so a dead optimizer cannot make the negatives pass. The
//     message pins make this half Next-only BY CONSTRUCTION: Vercel answers
//     every rejection, and an upstream failure too, with the same generic
//     `INVALID_IMAGE_OPTIMIZE_REQUEST`.
//
// Anti-vacuity, each guard for a hole the others cannot see:
// - every HTML page must carry at least one optimizer URL, because the header
//   logo is an <Image> on every page, so a broken extractor goes red instead
//   of reporting "0 pairs, 0 failures";
// - MIN_IMAGE_PAGES floors the listed pages, MIN_CLUB_DETAIL_PAGES the used-club
//   detail pages (0 while second-hand sales are unlisted, so no guard today), and MIN_CODE_FOLDER_PAIRS the pairs in folders only CODE
//   writes to, so DB rows cannot make up for lost code-owned images;
// - `judged` is incremented AFTER each verdict and must equal pairs + 2 +
//   cases (the L6 shape: above the verdict, a `continue` keeps the count while
//   comparing nothing);
// - REQUIRED_OFFLIST_CASES pins each case's id AND url, and every case but the
//   control must carry `rejectedWith`: an id-only pin stayed GREEN when a
//   case's url was swapped, or its `rejectedWith` deleted (which silently turns
//   a negative into a second control). Both measured by mutation.
//
// KNOWN LIMITS, stated rather than implied:
// (a) an image that exists only after a click (the lightboxes, the floor-plan
//     dialog) has no optimizer URL in server markup, so its q is not checked
//     by (1) or counted by (2). All of them leave `quality` unset today.
// (b) (1) and (3) exercise Next's optimizer under `next start`, not Vercel's.
//     Vercel's was verified once, by hand, on the PR #138 preview: all 1,694
//     distinct (url, w, q) the preview's ~1,560 pages reference returned 200,
//     and each off-list shape returned 400 against a REAL upstream object.
//     Nothing re-verifies it per deploy; (2) is the standing proxy.
// (c) the message pins are Next 15.1.11's strings (server/image-optimizer.js
//     validateParams). An upgrade that rewords them turns this red, the safe
//     direction.
// (d) as everywhere in smoke, a counter proves a comparison RAN, never that it
//     DISCRIMINATES: `if (false && …)` over a verdict, or a deleted fail(),
//     stays green (measured). There is no contract suite for smoke.
// (e) an early `return` after the floors and before the coverage check prints
//     "0 passed, 0 failed" and exits 0 (measured, the same limit as Q's (a)).
// (f) (2) reads the LOCAL .next build, so it assumes BASE serves that build, as
//     CI does. And `next dev` writes no manifest and ALWAYS accepts q=70
//     (BLUR_QUALITY is pushed into `qualities` on every dev request), so a run
//     against a dev server cannot see a dropped 70.
// (g) key-space dimensions no `images` setting can close, measured on the
//     preview: a zero-padded width or quality (`w=096`, `q=075`, `q=0075`, …
//     each a new key) and the output format negotiated from Accept. Closing
//     the first needs a Vercel Firewall rule, which was deliberately not added.

/** Real object, rendered on every page (header + footer logo). */
const OPTIMIZER_LOGO =
  "https://bisimqmtxjsptehhqpeg.supabase.co/storage/v1/object/public/website-assets/branding/logo.png";
/** In imageSizes, so every case below reaches the url/q rule under test. */
const OPTIMIZER_PROBE_WIDTH = 64;
const URL_NOT_ALLOWED = '"url" parameter is not allowed';

const IMAGE_OFFLIST_CASES: {
  id: string;
  url: string;
  q: number;
  /** undefined = the control, which must 200 image/*. */
  rejectedWith?: string;
}[] = [
  { id: "control", url: OPTIMIZER_LOGO, q: 75 },
  {
    id: "q-off-list",
    url: OPTIMIZER_LOGO,
    q: 3,
    rejectedWith: '"q" parameter (quality) of 3 is not allowed',
  },
  {
    id: "query-string",
    url: `${OPTIMIZER_LOGO}?v=1`,
    q: 75,
    rejectedWith: URL_NOT_ALLOWED,
  },
  {
    // A made-up object: the rule fires before any fetch. Were it to regress,
    // the fetch would fail upstream (Supabase answers 400 for a missing object),
    // which Next reports with a different message, so the pin still goes red.
    id: "other-public-bucket",
    url: OPTIMIZER_LOGO.replace(
      "website-assets/branding/logo.png",
      "line-messages/smoke-probe.jpg",
    ),
    q: 75,
    rejectedWith: URL_NOT_ALLOWED,
  },
  {
    id: "render-endpoint",
    url: OPTIMIZER_LOGO.replace("/object/", "/render/image/"),
    q: 75,
    rejectedWith: URL_NOT_ALLOWED,
  },
  {
    // Catches a pathname loosened to `website-assets*/…`.
    id: "bucket-name-prefix",
    url: OPTIMIZER_LOGO.replace("website-assets/", "website-assets-x/"),
    q: 75,
    rejectedWith: URL_NOT_ALLOWED,
  },
  // Other spellings of the SAME real object. Supabase serves each one, so under
  // a plain `/**` pattern each was a fresh key (measured on the preview).
  {
    id: "encoded-path-char",
    url: OPTIMIZER_LOGO.replace("logo.png", "%6Cogo.png"),
    q: 75,
    rejectedWith: URL_NOT_ALLOWED,
  },
  {
    id: "encoded-slash",
    url: OPTIMIZER_LOGO.replace("branding/", "branding%2F"),
    q: 75,
    rejectedWith: URL_NOT_ALLOWED,
  },
  {
    id: "double-slash",
    url: OPTIMIZER_LOGO.replace("website-assets/", "website-assets//"),
    q: 75,
    rejectedWith: URL_NOT_ALLOWED,
  },
  {
    // `port: ''`. Without it any port passes the pattern and costs an upstream
    // fetch that can never succeed.
    id: "explicit-port",
    url: OPTIMIZER_LOGO.replace(".supabase.co/", ".supabase.co:8443/"),
    q: 75,
    rejectedWith: URL_NOT_ALLOWED,
  },
  // The own-domain and relative cases name a STATIC file or a local route on
  // purpose: if the rule ever regresses, the probe costs a favicon fetch rather
  // than a production render.
  {
    id: "own-domain-www",
    url: "https://www.len.golf/images/favicon.png",
    q: 75,
    rejectedWith: URL_NOT_ALLOWED,
  },
  {
    id: "own-domain-apex",
    url: "https://len.golf/images/favicon.png",
    q: 75,
    rejectedWith: URL_NOT_ALLOWED,
  },
  {
    id: "relative-dynamic-route",
    url: "/golf-courses/opengraph-image/",
    q: 75,
    rejectedWith: URL_NOT_ALLOWED,
  },
  {
    id: "relative-static-file",
    url: "/images/favicon.png",
    q: 75,
    rejectedWith: URL_NOT_ALLOWED,
  },
];

/** Case identity AND content: id -> the exact url it probes. Substituting a
 *  case's url, or dropping one, is a two-place edit. */
const REQUIRED_OFFLIST_CASES: Record<string, string> = {
  control: OPTIMIZER_LOGO,
  "q-off-list": OPTIMIZER_LOGO,
  "query-string": `${OPTIMIZER_LOGO}?v=1`,
  "other-public-bucket":
    "https://bisimqmtxjsptehhqpeg.supabase.co/storage/v1/object/public/line-messages/smoke-probe.jpg",
  "render-endpoint":
    "https://bisimqmtxjsptehhqpeg.supabase.co/storage/v1/render/image/public/website-assets/branding/logo.png",
  "bucket-name-prefix":
    "https://bisimqmtxjsptehhqpeg.supabase.co/storage/v1/object/public/website-assets-x/branding/logo.png",
  "encoded-path-char":
    "https://bisimqmtxjsptehhqpeg.supabase.co/storage/v1/object/public/website-assets/branding/%6Cogo.png",
  "encoded-slash":
    "https://bisimqmtxjsptehhqpeg.supabase.co/storage/v1/object/public/website-assets/branding%2Flogo.png",
  "double-slash":
    "https://bisimqmtxjsptehhqpeg.supabase.co/storage/v1/object/public/website-assets//branding/logo.png",
  "explicit-port":
    "https://bisimqmtxjsptehhqpeg.supabase.co:8443/storage/v1/object/public/website-assets/branding/logo.png",
  "own-domain-www": "https://www.len.golf/images/favicon.png",
  "own-domain-apex": "https://len.golf/images/favicon.png",
  "relative-dynamic-route": "/golf-courses/opengraph-image/",
  "relative-static-file": "/images/favicon.png",
};
/** A floor on the pin: an emptied map subsets vacuously. */
const MIN_REQUIRED_OFFLIST_CASES = 14;

/** Raw request paths the manifest's remote pattern must NOT match, tested the
 *  way Vercel tests them (encoded, un-normalized). The first is the bypass the
 *  PR #138 preview measured against the plain `/**` pattern. */
const RAW_HOSTILE_PATHS: string[] = [
  "/storage/v1/object/public/website-assets/%2e%2e/line-messages/a/b.jpg",
  "/storage/v1/object/public/website-assets/%2E%2E/line-messages/a/b.jpg",
  "/storage/v1/object/public/website-assets/.%2e/line-messages/a/b.jpg",
  "/storage/v1/object/public/website-assets/../line-messages/a/b.jpg",
  "/storage/v1/object/public/website-assets/./branding/logo.png",
  "/storage/v1/object/public/website-assets/branding/%6Cogo.png",
  "/storage/v1/object/public/website-assets/branding%2Flogo.png",
  "/storage/v1/object/public/website-assets//branding/logo.png",
  "/storage/v1/object/public/website-assets/a/b/c/d/e.png",
  "/storage/v1/object/public/line-messages/a/b.jpg",
];
const MIN_RAW_HOSTILE_PATHS = 10;

/** HTML 200 pages scanned from routeTests ∪ seoTests (the code-owned lists;
 *  used-club detail pages are counted separately below). Measured 482 on
 *  2026-09-24. At the true value, so a filter that silently drops pages goes
 *  red. It is a floor, so a NEW routeTests/seoTests entry adds slack until
 *  this is raised with it; lower it only when an entry is removed. */
// +2 on 2026-10-11 for /junior-golf-academy/ and /th/junior-golf-academy/.
// +2 on 2026-10-18 for /line/ and /th/line/.
// +5 on 2026-10-18 for /{,th,ja,ko,zh}/cost/golf-lesson-prices-bangkok/.
// +14 on 2026-10-18 for the pricing guide and golf-cost guide in five locales,
// the EN beginner and best-way FAQ pages, the EN non-golfers guide and the
// th lessons-coaches guide.
// -1 on 2026-11-28: /second-hand-golf-clubs-bangkok/ left seoTests (unlisted,
// now a 307). Restore it with the seoTests entry.
const MIN_IMAGE_PAGES = 504;
/** Used-club detail pages reached from the listing. 0 since 2026-11-28: the
 *  listing is unlisted (307 to /golf-club-rental/), so no detail page is
 *  reachable and ClubDetailGallery is not exercised. When the page is
 *  relisted, put this back to 1 (DB rows, 43 on 2026-09-24, so a floor of one
 *  rather than an exact count) together with the seoTests entry. */
const MIN_CLUB_DETAIL_PAGES = 0;
/** Folders only CODE writes to (storageUrl() paths in app/, components/,
 *  data/). clubs/ is left out on purpose: it mixes hardcoded paths with
 *  rental_club_sets rows. used-clubs/ and promotions/ are DB-only. */
const CODE_ONLY_FOLDERS = new Set([
  "branding",
  "venue",
  "menus",
  "lessons",
  "events",
  "golf",
  "icons",
  "junior-academy",
]);
/** Distinct (src, q) pairs under CODE_ONLY_FOLDERS. Measured 98 on 2026-09-24
 *  (branding 6, venue 10, menus 4, lessons 36, events 25, golf 11, icons 6)
 *  out of 173 in total. Floored on the code-only subset because a floor on the
 *  total let up to 75 DB-driven pairs stand in for lost code-owned ones: an
 *  extractor that dropped lessons/ and events/ passed at 112 (measured).
 *  100 since 2026-10-11: junior-academy/ added the hero poster and the video
 *  poster frame, both at q=75 (its /lessons/ callout reuses
 *  lessons/student-kids-02.jpg, an existing pair). 99 since 2026-10-13: the
 *  redesign dropped the poster from the page, leaving one junior-academy/
 *  pair, the hero image (the reel's first frame, reel-hero-frame0.jpg).
 *  Its three photos are lessons/student-kids-0{1,2,3}.jpg at the default
 *  q=75, pairs the /lessons/ gallery already renders.
 *  98 since 2026-10-25: the /golf bay card dropped the Uneekor logo
 *  (branding/uneekor-logo.png), which no other page rendered. */
const MIN_CODE_FOLDER_PAIRS = 98;

/** `/_next/image/?url=…&amp;w=…&amp;q=…`, in any src, srcSet or imageSrcSet. */
const OPTIMIZER_REF_RE =
  /\/_next\/image\/?\?url=([^&"'\s]+)&(?:amp;)?w=(\d+)&(?:amp;)?q=(\d+)/g;

/** Optimizer URLs in rendered markup. Scripts are stripped (renderedMarkup) so
 *  a URL that only exists in the flight payload is not counted as rendered.
 *  A malformed escape is returned as `bad` rather than thrown, so one broken
 *  URL fails this section instead of aborting the suite's summary. */
function optimizerRefs(html: string): {
  refs: { src: string; w: number; q: number }[];
  bad: string[];
} {
  const refs: { src: string; w: number; q: number }[] = [];
  const bad: string[] = [];
  for (const m of renderedMarkup(html).matchAll(OPTIMIZER_REF_RE)) {
    try {
      refs.push({ src: decodeURIComponent(m[1]), w: Number(m[2]), q: Number(m[3]) });
    } catch {
      bad.push(m[1].slice(0, 120));
    }
  }
  return { refs, bad };
}

/** One optimizer request. `retry` re-sends once on anything but a 200 image or
 *  a 400: CI makes ~175 live Supabase fetches through the optimizer, and an
 *  upstream blip must not fail the run. A 400 is never retried, and a rule
 *  rejection is deterministic, so a retry cannot hide the thing under test. */
async function fetchOptimizer(
  src: string,
  w: number,
  q: number,
  retry = false,
): Promise<{ status: number; type: string; text: string }> {
  const once = async () => {
    try {
      const res = await fetch(
        `${BASE}/_next/image/?url=${encodeURIComponent(src)}&w=${w}&q=${q}`,
        {
          headers: { accept: "image/webp,image/*" },
          redirect: "manual",
          signal: AbortSignal.timeout(30000),
        },
      );
      const type = res.headers.get("content-type") ?? "";
      if (type.startsWith("image/")) {
        await res.arrayBuffer();
        return { status: res.status, type, text: "" };
      }
      return { status: res.status, type, text: (await res.text()).slice(0, 160) };
    } catch (err) {
      return { status: 0, type: "", text: String(err) };
    }
  };
  const first = await once();
  const settled =
    (first.status === 200 && first.type.startsWith("image/")) || first.status === 400;
  return settled || !retry ? first : once();
}

async function runImageOptimizerTests() {
  console.log("\n\x1b[1mS) Image optimizer allowlist\x1b[0m");
  const fs = await import("node:fs");
  const nodePath = await import("node:path");

  // Case identity and content, before anything is fetched.
  const requiredIds = Object.keys(REQUIRED_OFFLIST_CASES);
  if (requiredIds.length < MIN_REQUIRED_OFFLIST_CASES) {
    fail(
      "image optimizer required-case floor",
      `only ${requiredIds.length} case(s) pinned (floor ${MIN_REQUIRED_OFFLIST_CASES}) — the pin was emptied, so the identity check asserts nothing`,
    );
    return;
  }
  const caseProblems: string[] = [];
  const caseIds = new Set(IMAGE_OFFLIST_CASES.map((c) => c.id));
  if (caseIds.size !== IMAGE_OFFLIST_CASES.length)
    caseProblems.push(`${IMAGE_OFFLIST_CASES.length - caseIds.size} duplicate id(s)`);
  for (const id of requiredIds) {
    const c = IMAGE_OFFLIST_CASES.find((x) => x.id === id);
    if (!c) caseProblems.push(`missing ${id}`);
    else if (c.url !== REQUIRED_OFFLIST_CASES[id]) caseProblems.push(`${id} probes ${c.url}, pinned ${REQUIRED_OFFLIST_CASES[id]}`);
  }
  for (const c of IMAGE_OFFLIST_CASES) {
    if (!(c.id in REQUIRED_OFFLIST_CASES)) caseProblems.push(`${c.id} is not pinned`);
    if (c.id !== "control" && !c.rejectedWith) caseProblems.push(`${c.id} has no rejectedWith, so it would pass as a second control`);
  }
  if (RAW_HOSTILE_PATHS.length < MIN_RAW_HOSTILE_PATHS)
    caseProblems.push(`only ${RAW_HOSTILE_PATHS.length} raw hostile path(s) (floor ${MIN_RAW_HOSTILE_PATHS})`);
  if (caseProblems.length > 0) {
    fail("image optimizer case identity", `${caseProblems.join("; ")} — a case was dropped or substituted`);
    return;
  }

  // Collect every (src, q) the scanned pages render. routeTests alone is NOT
  // enough: /golf-club-specs/ is only in seoTests, and the used-club detail
  // pages (ClubDetailGallery, their only consumer) are in neither list because
  // their ids are DB rows. So the page set is routeTests ∪ seoTests, plus every
  // detail page the listing links to. While second-hand sales are unlisted
  // (2026-11-28) the listing is not in seoTests, so the discovery below finds
  // nothing; it is kept so relisting needs no code here.
  const pairs = new Map<string, { src: string; w: number; q: number; page: string }>();
  const pagePaths = [
    ...new Set([...routeTests.map((t) => t.path), ...seoTests.map((t) => t.path)]),
  ];
  let pagesScanned = 0;
  let clubDetailPages = 0;
  const pagesWithoutRefs: string[] = [];
  for (let i = 0; i < pagePaths.length; i++) {
    const p = pagePaths[i];
    let html: string;
    try {
      const res = await fetch(`${BASE}${p}`, { redirect: "manual" });
      // Section A owns route status. The non-HTML entries (the opengraph-image
      // routes, /api/aqi/) carry no header, so they are not pages here.
      if (
        res.status !== 200 ||
        !(res.headers.get("content-type") ?? "").startsWith("text/html")
      ) {
        await res.arrayBuffer();
        continue;
      }
      html = await res.text();
    } catch (err) {
      fail(`image refs on ${p}`, `fetch error: ${String(err)}`);
      continue;
    }
    pagesScanned++;
    if (/^\/second-hand-golf-clubs-bangkok\/[^/]+\/$/.test(p)) clubDetailPages++;
    if (p === "/second-hand-golf-clubs-bangkok/") {
      for (const m of renderedMarkup(html).matchAll(
        /href="(\/second-hand-golf-clubs-bangkok\/[^/"]+\/)"/g,
      )) {
        if (!pagePaths.includes(m[1])) pagePaths.push(m[1]);
      }
    }
    const { refs, bad } = optimizerRefs(html);
    for (const b of bad) fail(`optimizer URL on ${p}`, `malformed url escape: ${b}`);
    if (refs.length === 0) pagesWithoutRefs.push(p);
    for (const r of refs) {
      const key = `${r.src}|${r.q}`;
      const seen = pairs.get(key);
      if (!seen) pairs.set(key, { ...r, page: p });
      else if (r.w < seen.w) seen.w = r.w;
    }
  }

  const listedPagesScanned = pagesScanned - clubDetailPages;
  if (listedPagesScanned < MIN_IMAGE_PAGES) {
    fail(
      "image optimizer page floor",
      `only ${listedPagesScanned} routeTests/seoTests page(s) served HTML 200 (floor ${MIN_IMAGE_PAGES}) — the page derivation collapsed or a filter is dropping pages`,
    );
    return;
  }
  if (clubDetailPages < MIN_CLUB_DETAIL_PAGES) {
    fail(
      "used-club detail pages",
      `${clubDetailPages} detail page(s) reached from /second-hand-golf-clubs-bangkok/ (floor ${MIN_CLUB_DETAIL_PAGES}) — ClubDetailGallery's images are unchecked`,
    );
  }
  if (pagesWithoutRefs.length > 0) {
    fail(
      "optimizer URL on every page",
      `${pagesWithoutRefs.length} page(s) rendered no /_next/image URL, though the header logo is an <Image> on every page — the extractor is broken or the header stopped using next/image: ${pagesWithoutRefs.slice(0, 5).join(", ")}`,
    );
  }
  const folderOf = (src: string) =>
    (src.split("/website-assets/")[1] ?? "").split("/")[0];
  const codeFolderPairs = [...pairs.values()].filter((r) =>
    CODE_ONLY_FOLDERS.has(folderOf(r.src)),
  ).length;
  if (codeFolderPairs < MIN_CODE_FOLDER_PAIRS) {
    fail(
      "image optimizer code-owned pair floor",
      `only ${codeFolderPairs} distinct (src, q) pair(s) under ${[...CODE_ONLY_FOLDERS].join("/")} (floor ${MIN_CODE_FOLDER_PAIRS}; ${pairs.size} in total) — the extractor matched less than the site renders`,
    );
    return;
  }

  let judged = 0;

  // (1) Every rendered pair must load. A small pool: each request makes this
  // server fetch the original from Supabase and transform it.
  const queue = [...pairs.values()];
  const rejected: string[] = [];
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        const res = await fetchOptimizer(r.src, r.w, r.q, true);
        if (!(res.status === 200 && res.type.startsWith("image/"))) {
          rejected.push(
            `${r.src.replace(/^.*\/website-assets\//, "…/")} w=${r.w} q=${r.q} (rendered on ${r.page}) -> ${res.status} ${res.text}`,
          );
        }
        // AFTER the verdict (see Q).
        judged++;
      }
    }),
  );
  if (rejected.length === 0) {
    pass(
      `all ${pairs.size} rendered (src, q) pairs load through /_next/image (${pagesScanned} pages, ${codeFolderPairs} code-owned pairs)`,
    );
  } else {
    for (const r of rejected) fail("rendered image rejected by the optimizer", r);
  }

  // (2) The manifest Vercel is fed: its qualities, and its pattern's regex.
  const manifestPath = nodePath.join(__dirname, "..", ".next", "images-manifest.json");
  let images: {
    qualities?: unknown;
    remotePatterns?: { protocol?: string; port?: string; pathname?: string; search?: string }[];
  } | null = null;
  let manifestError = "";
  try {
    images = JSON.parse(fs.readFileSync(manifestPath, "utf8"))?.images ?? null;
  } catch (err) {
    manifestError =
      (err as NodeJS.ErrnoException).code === "ENOENT"
        ? `no ${manifestPath} — BASE must serve a \`next build\` (next start); \`next dev\` writes none`
        : `unreadable ${manifestPath}: ${String(err)}`;
  }
  const rendered = [...new Set([...pairs.values()].map((r) => r.q))].sort((a, b) => a - b);
  if (!images) {
    fail("images-manifest.json", manifestError || `${manifestPath} has no \`images\``);
  } else {
    const allowed = images.qualities;
    if (!Array.isArray(allowed) || allowed.length === 0) {
      fail(
        "images.qualities in the build",
        `${manifestPath} carries no images.qualities — the allowlist is gone, so every q from 1 to 100 is accepted again`,
      );
    } else {
      const listed = [...(allowed as number[])].sort((a, b) => a - b);
      if (listed.join() === rendered.join()) {
        pass(`rendered q values [${rendered}] equal images.qualities`);
      } else {
        fail(
          "rendered q values vs images.qualities",
          `rendered [${rendered}], allowlisted [${listed}] — a new quality prop needs its value in next.config.js; drop a listed value only after checking no click-only <Image> (lightbox, dialog) uses it`,
        );
      }
    }
  }
  judged++;

  if (images) {
    const problems: string[] = [];
    const patterns = images.remotePatterns ?? [];
    if (patterns.length !== 1) problems.push(`${patterns.length} remote pattern(s), expected exactly 1`);
    for (const pat of patterns) {
      if (pat.protocol !== "https") problems.push(`protocol ${pat.protocol}`);
      if (pat.port !== "") problems.push(`port ${JSON.stringify(pat.port)}, expected ''`);
      if (pat.search !== "") problems.push(`search ${JSON.stringify(pat.search)}, expected ''`);
      let re: RegExp | null = null;
      try {
        re = new RegExp(pat.pathname ?? "");
      } catch (err) {
        problems.push(`pathname is not a regex: ${String(err)}`);
      }
      if (!re || !pat.pathname) {
        problems.push("no pathname");
        continue;
      }
      for (const raw of RAW_HOSTILE_PATHS)
        if (re.test(raw)) problems.push(`pathname matches raw ${raw}`);
      const refused = [...pairs.values()].filter((r) => !re!.test(new URL(r.src).pathname));
      if (refused.length > 0)
        problems.push(`pathname refuses ${refused.length} rendered src(s), e.g. ${new URL(refused[0].src).pathname}`);
    }
    if (problems.length === 0) {
      pass(
        `manifest pattern rejects all ${RAW_HOSTILE_PATHS.length} raw hostile paths and accepts all ${pairs.size} rendered srcs`,
      );
    } else {
      for (const pr of problems) fail("images-manifest.json remote pattern", pr);
    }
  }
  judged++;

  // (3) Off-list shapes must 400 for the named rule; the control must 200.
  for (const c of IMAGE_OFFLIST_CASES) {
    const res = await fetchOptimizer(c.url, OPTIMIZER_PROBE_WIDTH, c.q, c.rejectedWith === undefined);
    const label = `optimizer ${c.id}: ${c.url.replace(/^https:\/\/bisimqmtxjsptehhqpeg\.supabase\.co/, "<supabase>")} q=${c.q}`;
    if (c.rejectedWith === undefined) {
      if (res.status === 200 && res.type.startsWith("image/")) pass(`${label} -> 200 ${res.type}`);
      else fail(label, `expected 200 image/*, got ${res.status} ${res.type} ${res.text}`);
    } else if (res.status === 400 && res.text.includes(c.rejectedWith)) {
      pass(`${label} -> 400`);
    } else {
      fail(
        label,
        `expected 400 "${c.rejectedWith}", got ${res.status} ${res.type} ${res.text}`,
      );
    }
    // AFTER the verdict (see Q).
    judged++;
  }

  const expectedJudged = pairs.size + 2 + IMAGE_OFFLIST_CASES.length;
  if (judged !== expectedJudged) {
    fail(
      "image optimizer coverage",
      `only ${judged} of ${expectedJudged} checks reached a verdict — a skip was introduced inside a loop`,
    );
  }
}

// ── Main ────────────────────────────────────────────────────────────

async function main() {
  console.log(`\x1b[1mSmoke testing: ${BASE}\x1b[0m`);

  // Verify server is reachable before running tests
  try {
    await fetch(BASE, { signal: AbortSignal.timeout(5000) });
  } catch {
    console.error(
      `\n\x1b[31mError: Cannot reach ${BASE}. Is the server running?\x1b[0m`,
    );
    console.error("Start it with: npm run build && npm run start");
    process.exit(1);
  }

  await runRouteTests();
  await runRedirectTests();
  await runLinkTests();
  await runSeoTests();
  if (!seoTestsCompleted) {
    fail("D) section completion", "runSeoTests returned before its coverage checks ran");
  }
  await runThaiRedirectTests();
  await runThaiCookieTests();
  await runAcceptLanguageTests();
  await runNotFoundTests();
  await runUnknownSlugCacheTests();
  await runLlmDiscoverabilityTests();
  if (!llmTestsCompleted) {
    fail("H) section completion", "runLlmDiscoverabilityTests returned before its last check ran");
  }
  await runLessonsCoachTests();
  await runHomeLessonOfferTests();
  if (!homeLessonTestsCompleted) {
    fail("H3) section completion", "runHomeLessonOfferTests returned before its last check ran");
  }
  await runRegistryConsistencyTests();
  await runRegionHubRegistryConsistencyTests();
  await runPriceTierRegistryConsistencyTests();
  await runCourseDetailRegistryConsistencyTests();
  await runDataLinkLivenessTests();
  await runBlogRegistryLivenessTests();
  await runCourseDetailRegistryLivenessTests();
  await runRegionHubRegistryLivenessTests();
  await runFaqRegistryLivenessTests();
  await runSeoSectionRegistryTests();
  await runPriceTierRoundupLanguageTests();
  await runRosterClaimTests();
  await runWayfindingTests();
  await runRegionCountTests();
  await runLocalizedDriveTimeTests();
  await runFallbackPullQuoteTests();
  await runRegionHubLinkTests();
  await runAgreementFooterLinkTests();
  await runImageOptimizerTests();

  console.log(`\n\x1b[1m${passed} passed, ${failed} failed\x1b[0m`);
  if (failures.length > 0) {
    console.log("\nFailed:");
    failures.forEach((f) => console.log(`  \x1b[31m•\x1b[0m ${f}`));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Smoke test crashed:", err);
  process.exit(1);
});
