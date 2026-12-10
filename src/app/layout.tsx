import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "@/components/providers";
import { Header } from "@/components/header";

const title = "Rumor Simulator";

export const metadata: Metadata = {
  title,
  description: "AI-powered information propagation and distortion simulator for media literacy education.",
  openGraph: { title },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-Hant"><body><Providers><Header />{children}</Providers></body></html>;
}
