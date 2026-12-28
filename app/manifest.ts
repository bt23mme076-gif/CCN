import { MetadataRoute } from 'next';
import { getCurrentOperator } from '@/lib/db/tenant';

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const op = await getCurrentOperator();
  const isCCN = (op?.subdomain ?? 'ccn') === 'ccn';
  // The installed app is called CCN Networks; the website keeps the operator's name.
  const name = isCCN ? 'CCN Networks' : op!.name;

  return {
    id: '/',
    name,
    short_name: name,
    description: 'Fast, secure, and hassle-free cable recharge',
    start_url: '/',
    display: 'standalone',
    background_color: isCCN ? '#050507' : '#1a1a2e',
    theme_color: '#1a1a2e',
    icons: isCCN
      ? [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ]
      : [
          {
            src: op?.logo_url || '/logo.jpg',
            sizes: '192x192 512x512',
            type: 'image/jpeg',
            purpose: 'maskable',
          },
        ],
  };
}
