import type { Metadata } from "next";
import { Fira_Code, Fira_Sans } from "next/font/google";
import "./globals.css";

const firaSans = Fira_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-fira-sans",
  display: "swap",
});

const firaCode = Fira_Code({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-fira-code",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Meja Audit · CetakTepat",
  description:
    "Asisten agen AI pra-cetak dan penjadwalan multi-mesin untuk usaha fotokopi, print, dan jilid sekitar kampus.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="id"
      className={`${firaSans.variable} ${firaCode.variable}`}
      style={{ colorScheme: "light" }}
    >
      <body className="font-sans antialiased bg-[var(--color-background)] text-[var(--color-foreground)] min-h-screen">
        {children}
      </body>
    </html>
  );
}
