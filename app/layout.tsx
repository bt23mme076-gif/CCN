import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import { getCurrentOperator } from "@/lib/db/tenant";
import FestiveTheme from "@/components/FestiveTheme";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const op = await getCurrentOperator();
  return {
    title: op?.name ?? "Chandni Cable Network",
    description: "Fast, secure, and hassle-free cable recharge with instant activation",
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content="#1a1a2e" />
      </head>
      <body className="font-sans antialiased">
        <FestiveTheme />
        {children}
        <Analytics />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', function() {
                  navigator.serviceWorker.register('/sw.js').then(
                    function(registration) { console.log('ServiceWorker registration successful'); },
                    function(err) { console.log('ServiceWorker registration failed: ', err); }
                  );
                });
              }
            `,
          }}
        />
      </body>
    </html>
  );
}
