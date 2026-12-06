import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasMarketIdentity, isMarketSlug, parseMarketIdentity, type MarketSearch } from "@/lib/market-route";
import SymbolAnalysisContent, { assetFromSlug, seoTitle, trackedAssets } from "./SymbolAnalysisContent";
import { alternateLanguages } from "@/lib/i18n";

export const revalidate = 60;

const siteUrl = "https://www.krypnova.com";

type PageProps = { params: { symbol: string }; searchParams?: MarketSearch };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const asset = assetFromSlug(params.symbol);
  const knownAsset = Boolean(trackedAssets[params.symbol.toLowerCase()]);
  const canonical = `/markets/${params.symbol.toLowerCase()}`;
  const title = seoTitle("en", asset.name, asset.symbol);
  const description = asset.symbol === "XRP"
    ? "Track XRP price, XRP signals, market insights and sentiment analysis with Krypnova. See live chart context and Exion AI risk intelligence refreshed throughout the day."
    : `${asset.name} (${asset.symbol}) price, market analysis, trading signals and market outlook from Krypnova. View live chart context and Exion intelligence refreshed throughout the day.`;

  return {
    title,
    description,
    alternates: { canonical, languages: alternateLanguages(canonical) },
    robots: knownAsset ? { index: true, follow: true } : { index: false, follow: true },
    openGraph: { type: "article", url: `${siteUrl}${canonical}`, title: `${title} | Krypnova`, description, images: ["/krypnova-logo.jpeg"] },
    twitter: { card: "summary_large_image", title: `${title} | Krypnova`, description, images: ["/krypnova-logo.jpeg"] },
  };
}

export default function SymbolPage({ params, searchParams }: PageProps) {
  if (!isMarketSlug(params.symbol)) notFound();
  const identity = parseMarketIdentity(params.symbol, searchParams);
  if (hasMarketIdentity(searchParams) && !identity) notFound();
  return <SymbolAnalysisContent symbolSlug={params.symbol} identity={identity} locale="en" />;
}
