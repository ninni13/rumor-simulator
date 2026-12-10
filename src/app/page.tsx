"use client";

import Link from "next/link";
import { ArrowRight, Code2, Play, Radio } from "lucide-react";
import { useApp } from "@/components/providers";
import { Card } from "@/components/ui";
import { BRAND } from "@/lib/labels";

export default function Home() {
  const { locale } = useApp();
  const zh = locale === "zh-TW";
  const githubUrl = process.env.NEXT_PUBLIC_GITHUB_URL;
  return <main className="page">
    <section className="hero">
      <div className="hero-copy">
        <span className="badge">{zh ? "媒體識讀 × 生成式 AI" : "MEDIA LITERACY × GENERATIVE AI"}</span>
        <h1 aria-label={BRAND}>{zh ? <>以訛<br /><span>傳訛</span></> : <>Rumor<br /><span>Simulator</span></>}</h1>
        <p>{zh ? "觀察同一則訊息經過不同性格與傳播結構後，如何被保留、簡化或扭曲。這是教育模擬，不是事實查核，也不代表真實人類行為。" : "Watch one message change across personalities and propagation structures. This is an educational simulation—not fact checking or a validated model of human behavior."}</p>
        <div className="hero-actions">
          <Link className="brutal-button" href="/simulator?mode=live"><Radio size={18} /> LIVE <ArrowRight size={17} /></Link>
          <Link className="brutal-button yellow" href="/simulator?mode=demo"><Play size={18} /> DEMO</Link>
          {githubUrl ? <a className="brutal-button secondary" href={githubUrl} target="_blank" rel="noreferrer"><Code2 size={18} /> GitHub</a> : <span className="brutal-button secondary" aria-disabled="true"><Code2 size={18} /> {zh ? "GitHub 尚未連結" : "GitHub pending"}</span>}
        </div>
      </div>
      <Card className="comic" aria-label={zh ? "三個人傳遞同一則訊息" : "Three people passing a message"}>
        <div className="bubble one">{zh ? "聽說講座改期了？" : "The talk moved?"}</div>
        <div className="faces"><div className="face"><i className="mouth" /></div><div className="face"><i className="mouth" /></div><div className="face"><i className="mouth" /></div></div>
        <div className="bubble two">{zh ? "幾乎確定取消！？" : "Almost cancelled!?"}</div>
      </Card>
    </section>
    <section>
      <h2 className="section-title">{zh ? "一次傳話，三個觀察角度" : "One message, three ways to inspect it"}</h2>
      <div className="home-grid">
        {[
          ["01", zh ? "設定傳播" : "Shape the network", zh ? "選擇逐人、廣播、樹狀或網狀 DAG，再替角色設定七種行為傾向。" : "Choose chain, broadcast, tree, or network DAGs and assign seven behavior types."],
          ["02", zh ? "觀看變化" : "Watch it change", zh ? "React Flow 即時呈現每個節點的進度、直接上游訊息與實際轉述。" : "React Flow shows each node's progress, direct inputs, and actual retelling."],
          ["03", zh ? "比較失真" : "Compare distortion", zh ? "檢視語意相似度、原始事實保留與非互斥失真類型；單次結果不是因果證明。" : "Inspect similarity, source-fact retention, and non-exclusive distortion types."],
        ].map(([number, title, copy]) => <Card className="feature" key={number}><div className="number">{number}</div><h3>{title}</h3><p>{copy}</p></Card>)}
      </div>
    </section>
  </main>;
}
