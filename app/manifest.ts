import { MetadataRoute } from 'next';
import { getCurrentOperator } from '@/lib/db/tenant';

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const op = await getCurrentOperator();
  const name = op?.name ?? 'Chandni Cable Network';

  return {
    name,
    short_name: name,
    description: 'Fast, secure, and hassle-free cable recharge',
    start_url: '/',
    display: 'standalone',
    // Lets components/AppDownload.tsx ask Chrome whether the CCN app is installed.
    ...((op?.subdomain ?? 'ccn') === 'ccn' && {
      related_applications: [{ platform: 'play', url: 'https://www.ccnlive.in/ccn-app.apk', id: 'in.ccnlive.app' }],
    }),
    background_color: '#1a1a2e',
    theme_color: '#1a1a2e',
    icons: [
      {
        src: op?.logo_url || '/logo.jpg',
        sizes: '192x192 512x512',
        type: 'image/jpeg',
        purpose: 'maskable',
      },
    ],
  };
}
