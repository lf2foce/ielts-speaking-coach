import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";
import { ClaimOnLogin } from "@/components/auth/claim-on-login";
import { TenantGuard } from "@/components/auth/tenant-guard";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "TOTAL Speaking Placement",
  description: "TOTAL Speaking Placement test — 5 short parts, about 12 minutes.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {/* Clerk auth wraps the app (current guidance: provider inside <body>).
            It only supplies context — no DOM — so the body's layout still applies
            to the pages. ClaimOnLogin sits inside it to watch for sign-in. */}
        <ClerkProvider>
          {children}
          <ClaimOnLogin />
          <TenantGuard />
        </ClerkProvider>
      </body>
    </html>
  );
}
