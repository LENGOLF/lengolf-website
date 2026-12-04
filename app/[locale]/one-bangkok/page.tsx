import type { Metadata } from 'next'
import HeroVideo from '@/components/home/HeroVideo'
import { setRequestLocale } from 'next-intl/server'
import { CalendarDays, Clock, MapPin, Phone, TrainFront, PartyPopper } from 'lucide-react'
import { BOOKING_URL, BUSINESS_INFO, OBK_OPENS_AT, SITE_URL, storageUrl, storageImageUrl } from '@/lib/constants'
import { getBreadcrumbJsonLd } from '@/lib/jsonld'
import { siteOpenGraph } from '@/lib/open-graph'

// Hourly so the pre-opening banner drops itself after OBK_OPENS_AT without a deploy.
export const revalidate = 3600

const OBK = {
  name: 'LENGOLF One Bangkok',
  address: 'Unit 1225, 2nd Floor, Parade, One Bangkok, Bangkok',
  hours: '10am – 10pm, Monday – Sunday',
  // Same number as Mercury Ville for now (owner decision, 2026-12-03).
  phone: BUSINESS_INFO.phone,
  phoneRaw: BUSINESS_INFO.phoneRaw,
  mapsQuery: 'One Bangkok Parade Bangkok',
  bays: [
    { title: '4 Bravo bays', body: 'Four simulator bays for playing a round or practising with friends.' },
    { title: '2 Uneekor AI bays', body: 'Two bays with Uneekor launch-monitor tracking.' },
  ],
}

const PATH = '/one-bangkok/'
// Metadata follows the opening state (the page revalidates hourly), so search
// snippets never describe an unopened venue as open, and never keep saying
// "opens 15 December" afterwards.
const TITLE_SOON = 'LENGOLF One Bangkok: Opening Soon'
const DESCRIPTION_SOON =
  'Our second LENGOLF, at Parade (2nd floor), One Bangkok, opens 15 December 2026. Not open yet: until then visit us at The Mercury Ville @ BTS Chidlom.'
const TITLE_OPEN = 'LENGOLF One Bangkok: Indoor Golf Simulator Bays'
const DESCRIPTION_OPEN =
  'LENGOLF One Bangkok: 4 Bravo bays and 2 Uneekor AI bays at Parade, 2nd floor, One Bangkok. Open 10am – 10pm daily.'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params
  const prefix = locale === 'en' ? '' : `/${locale}`
  const notYetOpen = Date.now() < OBK_OPENS_AT.getTime()
  const title = notYetOpen ? TITLE_SOON : TITLE_OPEN
  const description = notYetOpen ? DESCRIPTION_SOON : DESCRIPTION_OPEN
  return {
    title,
    description,
    alternates: { canonical: `${SITE_URL}${prefix}${PATH}` },
    openGraph: siteOpenGraph({
      title,
      description,
      url: `${SITE_URL}${prefix}${PATH}`,
      images: [{ url: storageUrl('venue/venue-interior-01.jpg'), width: 1500, height: 1500, alt: 'LENGOLF indoor golf simulator and bar' }],
    }),
  }
}

export default async function OneBangkokPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  setRequestLocale(locale)
  const notYetOpen = Date.now() < OBK_OPENS_AT.getTime()
  const prefix = locale === 'en' ? '' : `/${locale}`

  const breadcrumbJsonLd = getBreadcrumbJsonLd([
    { name: 'Home', url: `${SITE_URL}${prefix}/` },
    { name: 'One Bangkok', url: `${SITE_URL}${prefix}${PATH}` },
  ])

  const rows = [
    { icon: MapPin, label: 'Address', value: OBK.address },
    { icon: Clock, label: 'Opening hours', value: OBK.hours },
    { icon: Phone, label: 'Phone (same number as our Chidlom location)', value: OBK.phone, href: `tel:${OBK.phoneRaw}` },
  ]

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }} />

      {notYetOpen && (
        <div role="status" data-obk-opening-banner="" className="bg-[#c8a96e] text-[#1a1a1a]">
          <div className="section-max-width section-padding flex items-start gap-3 py-4">
            <PartyPopper className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <p className="text-sm leading-relaxed md:text-base">
              <strong className="font-black uppercase">We open 15 December!</strong> LENGOLF One Bangkok is almost
              ready. Our doors aren&apos;t open just yet, so until then come play with us at our original location,{' '}
              {`${BUSINESS_INFO.addressShort} (open ${BUSINESS_INFO.hours}).`}
            </p>
          </div>
        </div>
      )}

      {/* Same looping hero as the homepage (components/home/HeroVideo). Swap the
          poster/videos for One Bangkok footage once it exists. */}
      <section className="relative flex min-h-[460px] items-center justify-center overflow-hidden py-16 text-white md:min-h-[540px]">
        <HeroVideo
          srcDesktop={storageUrl('videos/hero-loop-720p.mp4')}
          srcMobile={storageUrl('videos/hero-loop-480p.mp4')}
          poster={storageImageUrl('venue/venue-simulator-01.jpg', { width: 1280, quality: 60 })}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-black/30 to-[#005a32]/60" />
        <div className="relative z-10 mx-auto max-w-3xl px-6 text-center">
          <p className="mb-3 text-sm font-bold uppercase tracking-[0.12em] text-[#c8a96e]">
            {notYetOpen ? 'Opening 15 December' : 'Our second location'}
          </p>
          <h1 className="mb-5 text-4xl font-black uppercase leading-none md:text-5xl lg:text-6xl">
            LENGOLF One Bangkok
          </h1>
          <p className="mx-auto mb-8 max-w-xl text-lg leading-relaxed text-white/90">
            Indoor golf simulators on the 2nd floor of Parade, One Bangkok. Same LENGOLF, a second location.
          </p>
          <a
            href={BOOKING_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-14 items-center gap-3 rounded-md bg-primary px-10 text-lg font-bold uppercase text-white shadow-sm transition-colors hover:bg-primary-dark"
          >
            <CalendarDays className="h-6 w-6" aria-hidden="true" />
            Book a bay
          </a>
          {notYetOpen && (
            <p className="mt-3 text-sm text-white/85">
              Until One Bangkok opens, online bookings are for our original location at Chidlom.
            </p>
          )}
        </div>
      </section>

      <section className="py-16 lg:py-24">
        <div className="section-max-width section-padding">
          <h2 className="mb-10 text-center text-3xl font-bold italic uppercase text-foreground lg:text-4xl">Our bays</h2>
          <div className="mx-auto grid max-w-4xl gap-6 md:grid-cols-2">
            {OBK.bays.map((bay) => (
              <div key={bay.title} className="rounded-xl border border-border/60 bg-white p-6 shadow-sm">
                <h3 className="mb-2 text-lg font-bold text-foreground">{bay.title}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">{bay.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-[#F6FFFA] py-16 lg:py-24">
        <div className="section-max-width section-padding">
          <h2 className="mb-10 text-center text-3xl font-bold italic uppercase text-foreground lg:text-4xl">Find us</h2>
          <div className="mx-auto grid max-w-5xl gap-6 md:grid-cols-2">
            <ul className="space-y-5 rounded-xl border border-border/60 bg-white p-6 shadow-sm">
              {rows.map((row) => (
                <li key={row.label} className="flex gap-4">
                  <row.icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-bold text-foreground">{row.label}</p>
                    {row.href ? (
                      <a href={row.href} className="text-sm leading-relaxed text-muted-foreground underline">
                        {row.value}
                      </a>
                    ) : (
                      <p className="text-sm leading-relaxed text-muted-foreground">{row.value}</p>
                    )}
                  </div>
                </li>
              ))}
              <li className="flex gap-4">
                <TrainFront className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <div>
                  <p className="text-sm font-bold text-foreground">Looking for our original location?</p>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {BUSINESS_INFO.addressShort}, open {BUSINESS_INFO.hours}.
                  </p>
                </div>
              </li>
            </ul>
            <div className="overflow-hidden rounded-xl border border-border/60 shadow-sm">
              <iframe
                title="Map of LENGOLF One Bangkok"
                src={`https://maps.google.com/maps?q=${encodeURIComponent(OBK.mapsQuery)}&t=m&z=16&output=embed&iwloc=near`}
                className="h-full min-h-[320px] w-full border-0"
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
              />
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
