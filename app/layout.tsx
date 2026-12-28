import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import { getCurrentOperator } from "@/lib/db/tenant";
import FestiveTheme from "@/components/FestiveTheme";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const op = await getCurrentOperator();
  return {
    title: op?.name ?? "Chandni Cable Network",
    // Home screen name on iPhone
    appleWebApp: { title: (op?.subdomain ?? "ccn") === "ccn" ? "CCN Networks" : op!.name },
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
        {/* Keep the browser's install prompt for components/InstallApp.tsx */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              addEventListener('beforeinstallprompt', function (e) {
                e.preventDefault();
                window.ccnInstallPrompt = e;
                dispatchEvent(new Event('ccn-install-change'));
              });
              addEventListener('appinstalled', function () {
                window.ccnInstallPrompt = null;
                dispatchEvent(new Event('ccn-install-change'));
              });
            `,
          }}
        />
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
