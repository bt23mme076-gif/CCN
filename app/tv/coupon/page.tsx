import type { Metadata } from 'next';
import CouponOverlay from './CouponOverlay';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'TV Coupon Overlay',
  robots: { index: false, follow: false },
};

// Browser source for the channel's playout software (e.g. OBS):
//   /tv/coupon?key=…&style=slide   full-screen slide (1920×1080)
//   /tv/coupon?key=…&style=ticker  transparent scrolling bar at the bottom
//   &lang=en                       English text instead of Hindi
export default async function TvCouponPage({
  searchParams,
}: {
  searchParams: Promise<{ key?: string; style?: string; lang?: string }>;
}) {
  const { key = '', style, lang } = await searchParams;
  return (
    <CouponOverlay
      overlayKey={key}
      style={style === 'ticker' ? 'ticker' : 'slide'}
      lang={lang === 'en' ? 'en' : 'hi'}
    />
  );
}
