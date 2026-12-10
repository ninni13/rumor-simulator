"use client";

import Link from "next/link";
import { Languages, MessageCircleMore } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { useApp } from "./providers";
import { Button } from "./ui";

const brandName = "Rumor Simulator";

export function Header() {
  const pathname = usePathname();
  const { locale, setLocale } = useApp();
  const zh = locale === "zh-TW";
  useEffect(() => { document.documentElement.lang = zh ? "zh-Hant" : "en"; }, [zh]);
  return <header className="site-header">
    <Link href="/" className="brand" aria-label={brandName}><span className="brand-mark"><MessageCircleMore size={21} /></span><span className="brand-name">{brandName}</span></Link>
    <nav aria-label={zh ? "主要導覽" : "Main navigation"}>
      <Link className={pathname === "/" ? "active" : ""} href="/">{zh ? "首頁" : "Home"}</Link>
      <Link className={pathname === "/simulator" ? "active" : ""} href="/simulator">{zh ? "模擬工作區" : "Simulator"}</Link>
      <Link className={pathname === "/compare" ? "active" : ""} href="/compare">{zh ? "實驗比較" : "Compare"}</Link>
    </nav>
    <Button className="locale-button" onClick={() => setLocale(zh ? "en" : "zh-TW")} aria-label={zh ? "Switch to English" : "切換至繁體中文"}>
      <Languages size={17} /> {zh ? "EN" : "繁中"}
    </Button>
  </header>;
}
