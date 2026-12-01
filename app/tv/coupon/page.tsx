import type { Metadata } from 'next';
import CouponOverlay, { type ChromaPosition, type OverlayStyle } from './CouponOverlay';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'TV Coupon Overlay',
  robots: { index: false, follow: false },
};

const STYLES: OverlayStyle[] = ['slide', 'ticker', 'chroma'];
const POSITIONS: ChromaPosition[] = ['br', 'bl', 'tr', 'tl', 'center'];

// Browser source for the channel's playout software (e.g. OBS):
//   /tv/coupon?key=…&style=slide   full-screen slide (1920×1080)
//   /tv/coupon?key=…&style=ticker  transparent scrolling bar at the bottom
//   /tv/coupon?key=…&style=chroma  green screen with just the code box, for chroma key
//       &pos=tl|tr|bl|br|center    where the box sits (default tl = top-left; the
//                                  bottom of the screen carries the scrolling ads)
//       &label=off                 only the code, without "आज का कूपन • 5% छूट"
//   &lang=en                       English text instead of Hindi
export default async function TvCouponPage({
  searchParams,
}: {
  searchParams: Promise<{ key?: string; style?: string; lang?: string; pos?: string; label?: string }>;
}) {
  const { key = '', style, lang, pos, label } = await searchParams;
  return (
    <CouponOverlay
      overlayKey={key}
      style={STYLES.includes(style as OverlayStyle) ? (style as OverlayStyle) : 'slide'}
      lang={lang === 'en' ? 'en' : 'hi'}
      pos={POSITIONS.includes(pos as ChromaPosition) ? (pos as ChromaPosition) : 'tl'}
      showLabel={label !== 'off'}
    />
  );
}
