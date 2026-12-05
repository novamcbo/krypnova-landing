import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, ArrowRight, BrainCircuit, ShieldCheck, Sparkles } from "lucide-react";
import { buildSnapshotSummary, buildSummary, isAssessed } from "@/lib/analyze";
import { findMarketSnapshot, findSymbolAssessment } from "@/lib/live-signals";
import { findPublicCandleFeed, snapshotFromCandleFeed } from "@/lib/public-candles";
import { findPublicCryptoSnapshot } from "@/lib/public-market-fallback";
import { pathForLocale, type Locale } from "@/lib/i18n";
import { exchangeKey, isUsdPair, marketSlug, marketAnalysisPath, type MarketIdentity } from "@/lib/market-route";
import PublicSmartChart, { type PublicSmartChartLabels } from "./PublicSmartChart";
import AutoRefresh from "./AutoRefresh";
import { unstable_noStore as noStore } from "next/cache";
import { DECISION_MAX_AGE_MS, loadPublicMarketPrice, timestampIsRecent } from "@/lib/public-market-price";
import { lastFreshClose, loadBtcMinuteCandles, observeWaitingPlan, type TouchStatus } from "@/lib/daily-action";
import styles from "./symbol.module.css";

const assessmentCopy = {
  en: { assessmentPrice: "Exion assessment price", marketPrice: "Market reference price", marketTime: "Market reference updated", historical: "Selected assessment", latestLink: "View latest assessment", missing: "The selected Exion assessment is no longer available. No replacement signal has been invented." },
  es: { assessmentPrice: "Precio de la evaluación Exion", marketPrice: "Precio de referencia del mercado", marketTime: "Referencia de mercado actualizada", historical: "Evaluación seleccionada", latestLink: "Ver última evaluación", missing: "La evaluación seleccionada de Exion ya no está disponible. No se ha inventado otra señal." },
  pt: { assessmentPrice: "Preço da avaliação Exion", marketPrice: "Preço de referência do mercado", marketTime: "Referência de mercado atualizada", historical: "Avaliação selecionada", latestLink: "Ver última avaliação", missing: "A avaliação Exion selecionada não está mais disponível. Nenhum sinal foi inventado." },
  fr: { assessmentPrice: "Prix de l’évaluation Exion", marketPrice: "Prix de référence du marché", marketTime: "Référence du marché actualisée", historical: "Évaluation sélectionnée", latestLink: "Voir la dernière évaluation", missing: "L’évaluation Exion sélectionnée n’est plus disponible. Aucun signal n’a été inventé." },
} as const;

const refreshCopy = {
  en: { checked: "Page checked", trade: "Last market trade", candle: "Market reference time (not a live trade)", chart: "Last candle close", stale: "No recent Exion decision. The last available decision is not a live signal.", cadence: "Checks every minute while this tab is visible." },
  es: { checked: "Página consultada", trade: "Última operación del mercado", candle: "Hora de la referencia de mercado (no es una operación en vivo)", chart: "Cierre de la última vela", stale: "No hay una decisión reciente de Exion. La última decisión disponible no es una señal en vivo.", cadence: "Consulta cada minuto mientras esta pestaña esté visible." },
  pt: { checked: "Página consultada", trade: "Última negociação do mercado", candle: "Hora da referência de mercado (não é uma negociação ao vivo)", chart: "Fechamento do último candle", stale: "Não há decisão recente da Exion. A última decisão disponível não é um sinal ao vivo.", cadence: "Consulta a cada minuto enquanto esta aba estiver visível." },
  fr: { checked: "Page consultée", trade: "Dernière transaction du marché", candle: "Heure de la référence de marché (pas une transaction en direct)", chart: "Clôture de la dernière bougie", stale: "Aucune décision récente d’Exion. La dernière décision disponible n’est pas un signal en direct.", cadence: "Vérification chaque minute tant que cet onglet est visible." },
} as const;

const minuteCopy: Record<Locale, Record<TouchStatus | "last" | "full", string>> = {
  en: { last: "Last closed 1-minute candle", full: "View full analysis", "no-plan": "No current published trigger is available.", "stale-market": "No recent closed 1-minute candle is available.", waiting: "Watching published levels.", "buy-touched": "Buy level touched · awaiting Exion confirmation.", "sell-touched": "Sell level touched · awaiting Exion confirmation.", "both-touched": "Both levels touched · awaiting Exion confirmation." },
  es: { last: "Última vela cerrada de 1 minuto", full: "Ver análisis completo", "no-plan": "No hay un gatillo vigente publicado.", "stale-market": "No hay una vela cerrada reciente de 1 minuto.", waiting: "Vigilando los niveles publicados.", "buy-touched": "Nivel de compra tocado · esperando confirmación de Exion.", "sell-touched": "Nivel de venta tocado · esperando confirmación de Exion.", "both-touched": "Ambos niveles tocados · esperando confirmación de Exion." },
  pt: { last: "Último candle fechado de 1 minuto", full: "Ver análise completa", "no-plan": "Não há um gatilho vigente publicado.", "stale-market": "Não há candle recente fechado de 1 minuto.", waiting: "Monitorando níveis publicados.", "buy-touched": "Nível de compra atingido · aguardando confirmação da Exion.", "sell-touched": "Nível de venda atingido · aguardando confirmação da Exion.", "both-touched": "Ambos os níveis atingidos · aguardando confirmação da Exion." },
  fr: { last: "Dernière bougie clôturée de 1 minute", full: "Voir l’analyse complète", "no-plan": "Aucun seuil en vigueur n’est publié.", "stale-market": "Aucune bougie récente clôturée de 1 minute.", waiting: "Surveillance des seuils publiés.", "buy-touched": "Seuil d’achat atteint · en attente de confirmation Exion.", "sell-touched": "Seuil de vente atteint · en attente de confirmation Exion.", "both-touched": "Deux seuils atteints · en attente de confirmation Exion." },
};

export const trackedAssets: Record<string, { symbol: string; name: string; category: "Crypto" | "Stock" }> = {
  btc: { symbol: "BTC", name: "Bitcoin", category: "Crypto" },
  eth: { symbol: "ETH", name: "Ethereum", category: "Crypto" },
  sol: { symbol: "SOL", name: "Solana", category: "Crypto" },
  xrp: { symbol: "XRP", name: "XRP", category: "Crypto" },
  aapl: { symbol: "AAPL", name: "Apple", category: "Stock" },
  nvda: { symbol: "NVDA", name: "NVIDIA", category: "Stock" },
  tsla: { symbol: "TSLA", name: "Tesla", category: "Stock" },
};

export function assetFromSlug(raw: string): { symbol: string; name: string; category: "Crypto" | "Stock" | "Market" } {
  const slug = raw.toLowerCase();
  return Object.prototype.hasOwnProperty.call(trackedAssets, slug) ? trackedAssets[slug] : { symbol: raw.toUpperCase(), name: raw.toUpperCase(), category: "Market" };
}

export function seoTitle(locale: Locale, name: string, symbol: string): string {
  const label = name === symbol ? symbol : `${name} (${symbol})`;
  if (locale === "es") return `${label} Análisis Hoy – Precio, Señales y Perspectiva del Mercado`;
  if (locale === "pt") return `${label} Análise Hoje – Preço, Sinais e Perspectiva de Mercado`;
  if (locale === "fr") return `${label} Analyse Aujourd’hui – Prix, Signaux et Perspectives du Marché`;
  return `${label} Analysis Today – Price, Signals & Market Outlook`;
}

const copy: Record<Locale, {
  badge: string; latest: string; read: (s: string) => string; lead: (n: string) => string;
  open: string; markets: string; updated: string; waiting: string; monitoring: string; unavailable: string;
  marketContext: string; exionRead: string; chartSource: string; decisionSource: string;
  noSetup: string; price: string; change: string; aiState: string; volume: string;
  confidence: string; riskModel: string; awaiting: string; expectedRoi: string; rr: string; riskScore: string;
  how: string; howTitle: string; stateTitle: string; stateText: string; confTitle: string; confText: string;
  riskTitle: string; riskText: string; related: string; relatedTitle: string; disclosure: string;
  chart: Partial<PublicSmartChartLabels>; numberLocale: string;
}> = {
  en: {
    badge: "Exion AI Symbol Intelligence", latest: "Latest assessment", read: s => `Exion AI read for ${s}`,
    lead: n => `Krypnova uses Exion AI to evaluate the latest public market context for ${n}. When Exion has a scored setup, this page shows the signal, confidence and risk metrics. When no setup is scored, it shows the latest market context without inventing a trade call.`,
    open: "Open Full Exion AI", markets: "View Live Markets", updated: "Updated", waiting: "Market data is temporarily unavailable.", monitoring: "MONITORING", unavailable: "UNAVAILABLE",
    marketContext: "MARKET CONTEXT", exionRead: "EXION AI READ", chartSource: "Market chart source", decisionSource: "Exion decision source",
    noSetup: "No scored Exion assessment is available for this asset right now.",
    price: "Price", change: "24h Change", aiState: "AI State", volume: "Volume", confidence: "Confidence", riskModel: "Risk Model", awaiting: "Awaiting setup", expectedRoi: "Expected ROI", rr: "Risk / Reward", riskScore: "Risk Score",
    how: "How to read this page", howTitle: "Market context first. Scored trade intelligence only when Exion has enough evidence.", stateTitle: "AI state", stateText: "MONITORING means a published Exion record has no scored setup. UNAVAILABLE means no assessment is currently available. LONG, SHORT, WATCH or REJECT appear only when a scored decision record exists.", confTitle: "Confidence & return", confText: "Confidence and expected ROI are shown only when Exion has actually scored them.", riskTitle: "Risk first", riskText: "Risk/reward and risk score remain hidden until the connected Exion assessment provides those values.", related: "More market intelligence", relatedTitle: "Explore other assets monitored by Krypnova", disclosure: "Krypnova provides market intelligence and decision-support tools, not financial advice. Trading and investing involve risk. Public signals may be delayed, incomplete or based on paper-mode analysis.",
    chart: {}, numberLocale: "en-US",
  },
  es: {
    badge: "Inteligencia de símbolo con Exion AI", latest: "Evaluación más reciente", read: s => `Lectura de Exion AI para ${s}`,
    lead: n => `Krypnova utiliza Exion AI para evaluar el contexto público más reciente de ${n}. Cuando existe un setup puntuado, esta página muestra la señal, confianza y métricas de riesgo. Cuando no existe, muestra el contexto de mercado sin inventar una operación.`,
    open: "Abrir Exion AI completo", markets: "Ver mercados en vivo", updated: "Actualizado", waiting: "Los datos de mercado no están disponibles temporalmente.", monitoring: "MONITOREANDO", unavailable: "NO DISPONIBLE",
    marketContext: "CONTEXTO DE MERCADO", exionRead: "LECTURA DE EXION AI", chartSource: "Fuente del chart", decisionSource: "Fuente de decisión de Exion",
    noSetup: "No hay una evaluación puntuada de Exion disponible para este activo en este momento.",
    price: "Precio", change: "Cambio 24h", aiState: "Estado de IA", volume: "Volumen", confidence: "Confianza", riskModel: "Modelo de riesgo", awaiting: "Esperando setup", expectedRoi: "ROI esperado", rr: "Riesgo / Retorno", riskScore: "Puntuación de riesgo",
    how: "Cómo leer esta página", howTitle: "Contexto de mercado primero. Inteligencia de trading puntuada solo cuando Exion tiene evidencia suficiente.", stateTitle: "Estado de IA", stateText: "MONITOREANDO significa que existe un registro de Exion sin un setup puntuado. NO DISPONIBLE significa que no hay una evaluación disponible en este momento. LONG, SHORT, WATCH o REJECT aparecen cuando existe una decisión puntuada de Exion.", confTitle: "Confianza y retorno", confText: "La confianza y el ROI esperado solo se muestran cuando Exion realmente los ha calculado.", riskTitle: "Riesgo primero", riskText: "El riesgo/retorno y la puntuación de riesgo permanecen sin puntuar hasta que Exion proporcione esos valores.", related: "Más inteligencia de mercado", relatedTitle: "Explora otros activos monitoreados por Krypnova", disclosure: "Krypnova ofrece inteligencia de mercado y herramientas de apoyo a decisiones, no asesoría financiera. Operar e invertir implica riesgo. Las señales públicas pueden estar retrasadas, incompletas o basadas en análisis paper-mode.",
    chart: { subtitle: "Krypnova Smart Candles · Inteligencia Exion", monitoring: "MONITOREANDO", unavailable: "NO DISPONIBLE", emptyTitle: "El gráfico de mercado no está disponible temporalmente.", emptyText: "No hay datos de velas disponibles en este momento. Esta página vuelve a consultar cada minuto.", emptyWithSignalText: "La última evaluación publicada por Exion aparece abajo. Los datos de velas no están disponibles temporalmente.", resistance: "Resistencia", support: "Soporte", current: "Actual", volume: "Volumen", exionState: "Estado Exion", currentPrice: "Precio actual", note: "La estructura del chart es contexto público de mercado. El estado de Exion proviene del registro de decisiones publicado por Krypnova y no se genera mediante heurísticas de soporte/resistencia.", ariaDescription: "gráfico de velas con EMA 21, volumen, soporte y resistencia" }, numberLocale: "es-US",
  },
  pt: {
    badge: "Inteligência de símbolo com Exion AI", latest: "Avaliação mais recente", read: s => `Leitura da Exion AI para ${s}`,
    lead: n => `A Krypnova usa a Exion AI para avaliar o contexto público mais recente de ${n}. Quando existe um setup pontuado, esta página mostra sinal, confiança e métricas de risco. Quando não existe, mostra o contexto de mercado sem inventar uma operação.`,
    open: "Abrir Exion AI completo", markets: "Ver mercados ao vivo", updated: "Atualizado", waiting: "Os dados de mercado estão temporariamente indisponíveis.", monitoring: "MONITORANDO", unavailable: "INDISPONÍVEL",
    marketContext: "CONTEXTO DE MERCADO", exionRead: "LEITURA DA EXION AI", chartSource: "Fonte do gráfico", decisionSource: "Fonte da decisão Exion",
    noSetup: "Nenhuma avaliação pontuada da Exion está disponível para este ativo no momento.",
    price: "Preço", change: "Variação 24h", aiState: "Estado da IA", volume: "Volume", confidence: "Confiança", riskModel: "Modelo de risco", awaiting: "Aguardando setup", expectedRoi: "ROI esperado", rr: "Risco / Retorno", riskScore: "Pontuação de risco",
    how: "Como ler esta página", howTitle: "Contexto de mercado primeiro. Inteligência de trading pontuada somente quando a Exion tem evidência suficiente.", stateTitle: "Estado da IA", stateText: "MONITORANDO significa que há um registro publicado da Exion sem um setup pontuado. INDISPONÍVEL significa que não há uma avaliação disponível no momento. LONG, SHORT, WATCH ou REJECT aparecem quando existe uma decisão pontuada da Exion.", confTitle: "Confiança e retorno", confText: "Confiança e ROI esperado aparecem apenas quando a Exion realmente os calculou.", riskTitle: "Risco primeiro", riskText: "Risco/retorno e pontuação de risco permanecem sem pontuação até a avaliação da Exion fornecer esses valores.", related: "Mais inteligência de mercado", relatedTitle: "Explore outros ativos monitorados pela Krypnova", disclosure: "A Krypnova fornece inteligência de mercado e ferramentas de apoio à decisão, não aconselhamento financeiro. Negociar e investir envolve riscos. Sinais públicos podem estar atrasados, incompletos ou baseados em análise paper-mode.",
    chart: { subtitle: "Krypnova Smart Candles · Inteligência Exion", monitoring: "MONITORANDO", unavailable: "INDISPONÍVEL", emptyTitle: "O gráfico de mercado está temporariamente indisponível.", emptyText: "Não há dados de candles disponíveis no momento. Esta página consulta novamente a cada minuto.", emptyWithSignalText: "A última avaliação publicada pela Exion aparece abaixo. Os dados de candles estão temporariamente indisponíveis.", resistance: "Resistência", support: "Suporte", current: "Atual", volume: "Volume", exionState: "Estado Exion", currentPrice: "Preço atual", note: "A estrutura do gráfico é contexto público de mercado. O estado da Exion vem do registro de decisões publicado pela Krypnova e não é gerado por heurísticas de suporte/resistência.", ariaDescription: "gráfico de velas com EMA 21, volume, suporte e resistência" }, numberLocale: "pt-BR",
  },
  fr: {
    badge: "Intelligence de symbole avec Exion AI", latest: "Dernière évaluation", read: s => `Lecture Exion AI pour ${s}`,
    lead: n => `Krypnova utilise Exion AI pour évaluer le contexte public le plus récent de ${n}. Lorsqu'un setup est noté, cette page affiche le signal, la confiance et les métriques de risque. Sinon, elle affiche le contexte de marché sans inventer de transaction.`,
    open: "Ouvrir Exion AI complet", markets: "Voir les marchés en direct", updated: "Mis à jour", waiting: "Les données de marché sont temporairement indisponibles.", monitoring: "SURVEILLANCE", unavailable: "INDISPONIBLE",
    marketContext: "CONTEXTE DE MARCHÉ", exionRead: "LECTURE EXION AI", chartSource: "Source du graphique", decisionSource: "Source de décision Exion",
    noSetup: "Aucune évaluation notée d'Exion n'est disponible pour cet actif pour le moment.",
    price: "Prix", change: "Variation 24h", aiState: "État de l'IA", volume: "Volume", confidence: "Confiance", riskModel: "Modèle de risque", awaiting: "En attente d'un setup", expectedRoi: "ROI attendu", rr: "Risque / Rendement", riskScore: "Score de risque",
    how: "Comment lire cette page", howTitle: "Le contexte de marché d'abord. Une intelligence de trading notée uniquement lorsque Exion dispose de suffisamment d'éléments.", stateTitle: "État de l'IA", stateText: "SURVEILLANCE signifie qu'un enregistrement publié d'Exion n'a pas de setup noté. INDISPONIBLE signifie qu'aucune évaluation n'est disponible pour le moment. LONG, SHORT, WATCH ou REJECT apparaissent lorsqu'une décision notée d'Exion existe.", confTitle: "Confiance et rendement", confText: "La confiance et le ROI attendu ne sont affichés que lorsqu'Exion les a réellement calculés.", riskTitle: "Le risque d'abord", riskText: "Le risque/rendement et le score de risque restent non notés jusqu'à ce que l'évaluation Exion fournisse ces valeurs.", related: "Plus d'intelligence de marché", relatedTitle: "Explorez d'autres actifs surveillés par Krypnova", disclosure: "Krypnova fournit de l'intelligence de marché et des outils d'aide à la décision, pas de conseil financier. Le trading et l'investissement comportent des risques. Les signaux publics peuvent être retardés, incomplets ou basés sur une analyse paper-mode.",
    chart: { subtitle: "Krypnova Smart Candles · Intelligence Exion", monitoring: "SURVEILLANCE", unavailable: "INDISPONIBLE", emptyTitle: "Le graphique de marché est temporairement indisponible.", emptyText: "Aucune donnée de bougies n'est disponible pour le moment. Cette page vérifie à nouveau chaque minute.", emptyWithSignalText: "La dernière évaluation publiée par Exion apparaît ci-dessous. Les données de bougies sont temporairement indisponibles.", resistance: "Résistance", support: "Support", current: "Actuel", volume: "Volume", exionState: "État Exion", currentPrice: "Prix actuel", note: "La structure du graphique est un contexte public de marché. L'état Exion provient du registre de décisions publié par Krypnova et n'est pas généré par des heuristiques de support/résistance.", ariaDescription: "graphique en chandeliers avec EMA 21, volume, support et résistance" }, numberLocale: "fr-FR",
  },
};

async function loadSignal(symbol: string, identity?: MarketIdentity | null) {
  try { return await findSymbolAssessment(symbol, identity); } catch { return null; }
}

async function loadFallbackSnapshot(symbol: string, identity?: MarketIdentity | null) {
  try {
    const internal = await findMarketSnapshot(symbol, identity);
    if (internal) return internal;
  } catch {}
  if (identity) return null;
  try { return await findPublicCryptoSnapshot(symbol); } catch { return null; }
}

export default async function SymbolAnalysisContent({ symbolSlug, locale, identity }: { symbolSlug: string; locale: Locale; identity?: MarketIdentity | null }) {
  noStore();
  const slug = symbolSlug.toLowerCase();
  const asset = assetFromSlug(slug);
  const t = copy[locale];
  const detail = assessmentCopy[locale];
  const refresh = refreshCopy[locale];
  const defaultIdentity = slug === "btc" ? { exchange: "kraken", instrument: "BTC/USD" } : null;
  const requestIdentity = identity ?? defaultIdentity;
  const assessment = await loadSignal(asset.symbol, requestIdentity);
  const signal = assessment?.signal ?? null;
  const selectedIdentity = requestIdentity ?? (signal ? { exchange: exchangeKey(signal.exchange), instrument: signal.symbol } : null);
  const category = selectedIdentity && selectedIdentity.exchange === "alpaca" && !isUsdPair(selectedIdentity) && marketSlug(selectedIdentity.instrument, selectedIdentity.exchange).toUpperCase() === selectedIdentity.instrument.toUpperCase() ? "Stock" : selectedIdentity && isUsdPair(selectedIdentity) ? "Crypto" : asset.category;
  const checkAt = Date.now();
  const previewPilot = !identity?.assessmentAt && slug === "btc" && selectedIdentity?.exchange === "kraken" &&
    isUsdPair(selectedIdentity) && marketSlug(selectedIdentity.instrument, "kraken") === "btc" &&
    (process.env.VERCEL_ENV === "preview" || process.env.NODE_ENV === "development");
  const [feed, trade, minuteCandles] = await Promise.all([
    findPublicCandleFeed(asset.symbol, signal?.exchange ?? null, selectedIdentity).catch(() => null),
    previewPilot ? null : loadPublicMarketPrice(selectedIdentity),
    previewPilot ? loadBtcMinuteCandles(checkAt) : [],
  ]);
  const feedSnapshot = feed && category !== "Market" ? snapshotFromCandleFeed(feed, category) : null;
  const snapshot = feedSnapshot ?? (await loadFallbackSnapshot(asset.symbol, selectedIdentity));
  const candles = feed?.candles ?? [];
  const now = Date.now();
  const oldDecision = Boolean(signal && !identity?.assessmentAt && !timestampIsRecent(signal.updatedAt, now, DECISION_MAX_AGE_MS));
  const visibleSignal = oldDecision ? null : signal;
  const assessed = visibleSignal ? isAssessed(visibleSignal) : false;
  const aiState = visibleSignal ? (assessed ? visibleSignal.signal : t.monitoring) : t.unavailable;
  const updatedAt = signal?.updatedAt ?? null;
  const recentMinute = lastFreshClose(minuteCandles, now);
  const touch = observeWaitingPlan(assessment?.plan ?? null, minuteCandles, now);
  const actionWords = minuteCopy[locale];
  const actionLabel = (!oldDecision && assessment?.publishedAction) || aiState;
  const marketPrice = trade?.price ?? snapshot?.price ?? null;
  const marketTime = trade?.tradedAt ?? snapshot?.updatedAt;
  const summary = !previewPilot && assessed && visibleSignal ? buildSummary(visibleSignal) : snapshot ? buildSnapshotSummary({ ...snapshot, price: null }) : !previewPilot && visibleSignal ? buildSummary(visibleSignal) : null;
  const chartExchange = feed?.exchange ?? snapshot?.exchange ?? signal?.exchange ?? identity?.exchange ?? "Market";
  const chartSymbol = feed?.symbol ?? identity?.instrument ?? asset.symbol;
  const title = seoTitle(locale, asset.name, asset.symbol);
  const marketsHref = pathForLocale("/markets", locale);
  const homeHref = pathForLocale("/", locale);

  return (
    <main className={styles.page}>
      <AutoRefresh intervalMs={60_000} />
      <nav className={styles.nav}>
        <Link className={styles.brand} href={homeHref}><Image src="/krypnova-logo.jpeg" alt="Krypnova" width={42} height={42} priority /><span>KRYPNOVA</span></Link>
        <Link className={styles.backLink} href={marketsHref}><ArrowLeft size={16} /> {t.markets}</Link>
      </nav>

      <section className={styles.hero}>
        <div className={styles.badge}><Sparkles size={15} /> {t.badge}</div>
        <p className={styles.eyebrow}>{category} · {identity?.instrument ?? asset.symbol}</p>
        <h1>{title}</h1>
        <p className={styles.lead}>{t.lead(asset.name)}</p>
        <div className={styles.actions}>
          <Link href="https://app.krypnova.com" className={styles.primaryButton}>{t.open} <ArrowRight size={17} /></Link>
          <Link href={marketsHref} className={styles.secondaryButton}>{t.markets}</Link>
        </div>
      </section>

      <section className={styles.signalSection}>
        <div className={styles.sectionHeader}><div><span className={styles.eyebrow}>{identity?.assessmentAt ? detail.historical : t.latest}</span><h2>{t.read(asset.symbol)}</h2></div><span className={styles.updated}>{updatedAt ? `${t.updated} ${formatDate(updatedAt, t.numberLocale)}` : t.waiting}</span></div>
        {identity?.assessmentAt && <p><Link className={styles.backLink} href={pathForLocale(marketAnalysisPath(identity.instrument, identity.exchange), locale)}>{detail.latestLink} <ArrowRight size={15} /></Link>{!signal && <span className={styles.dataNote}> {detail.missing}</span>}</p>}
        <p className={styles.dataNote}>{refresh.checked}: <time dateTime={new Date(now).toISOString()}>{formatDate(new Date(now).toISOString(), t.numberLocale)}</time>. {refresh.cadence}</p>
        {oldDecision && <p className={styles.dataNote}>{refresh.stale}</p>}
        {previewPilot && (
          <div className={styles.signalCard} aria-live="polite" data-daily-action={touch}>
            <div className={styles.metrics}>
              <Metric label="Action" value={actionLabel} />
              <Metric label={actionWords.last} value={recentMinute ? formatPrice(recentMinute.close, t.numberLocale) : "—"} />
            </div>
            <p className={styles.dataNote}>{actionWords[touch]}{!recentMinute && touch !== "stale-market" ? ` ${actionWords["stale-market"]}` : ""}</p>
            {recentMinute && <p className={styles.dataNote}>Kraken · BTC/USD · <time dateTime={new Date(recentMinute.end).toISOString()}>{formatDate(new Date(recentMinute.end).toISOString(), t.numberLocale)}</time></p>}
            <Link className={styles.backLink} href="https://app.krypnova.com">{actionWords.full} <ArrowRight size={15} /></Link>
          </div>
        )}
        <PublicSmartChart symbol={chartSymbol} exchange={chartExchange} candles={candles} signal={previewPilot ? null : visibleSignal} labels={{ ...t.chart, currentPrice: refresh.chart }} numberLocale={t.numberLocale} />

        {snapshot || signal || trade ? (
          <div className={styles.signalCard} data-assessment-time={signal?.updatedAt} data-assessment-exchange={signal?.exchange} data-assessment-symbol={signal?.symbol} data-assessment-direction={signal?.signal} data-assessment-stale={oldDecision}>
            <div className={styles.signalTop}><div><span>{assessed && signal ? `${t.decisionSource} · ${signal.exchange}` : trade?.exchange ?? snapshot?.exchange ?? signal?.exchange}</span><strong>{formatPair(assessed && signal ? signal.symbol : trade?.symbol ?? snapshot?.symbol ?? signal?.symbol ?? asset.symbol)}</strong></div><b className={assessed ? styles.direction : styles.monitoring}>{aiState}</b></div>
            <div className={styles.analysisSummary}><span>{assessed ? t.exionRead : t.marketContext}</span>{summary && <p>{summary}</p>}<small>{snapshot ? `${t.chartSource}: ${snapshot.exchange}. ` : ""}{signal ? `${t.decisionSource}: ${signal.exchange}.` : t.noSetup}</small>{marketTime && <small>{trade ? `${refresh.trade} · ${trade.exchange}` : refresh.candle}: <time dateTime={marketTime}>{formatDate(marketTime, t.numberLocale)}</time></small>}{trade && snapshot?.updatedAt && <small>{detail.marketTime}: {formatDate(snapshot.updatedAt, t.numberLocale)}</small>}</div>
            <div className={styles.metrics}>
              {!previewPilot && <Metric label={detail.assessmentPrice} value={formatPrice(signal?.price ?? null, t.numberLocale)} />}
              <Metric label={trade ? refresh.trade : detail.marketPrice} value={formatPrice(marketPrice, t.numberLocale)} />
              <Metric label={t.change} value={formatSignedPercent(snapshot?.pctChange ?? null)} />
              <Metric label={t.aiState} value={aiState} />
              <Metric label={t.volume} value={formatVolume(snapshot?.volume ?? null, t.numberLocale)} />
              {!previewPilot && <Metric label={t.confidence} value={assessed && signal ? formatPercent(signal.confidence) : "—"} />}
              <Metric label="Alpha" value={assessed && signal ? formatPercent(signal.alpha) : "—"} />
              {!previewPilot && <Metric label={t.expectedRoi} value={assessed && signal ? formatSignedPercent(signal.expectedRoi) : "—"} />}
              {!previewPilot && <Metric label={t.rr} value={assessed && signal && signal.riskReward !== null ? `${signal.riskReward.toFixed(2)} : 1` : "—"} />}
              {!previewPilot && <Metric label={t.riskScore} value={visibleSignal && visibleSignal.riskScore !== null ? `${visibleSignal.riskScore.toFixed(2)} / 100` : "—"} />}
            </div>
          </div>
        ) : (
          <div className={styles.emptyState}><BrainCircuit size={36} /><h3>{t.read(asset.symbol)}</h3><p>{t.waiting}</p></div>
        )}
      </section>

      <section className={styles.explainer}><div><span className={styles.eyebrow}>{t.how}</span><h2>{t.howTitle}</h2></div><div className={styles.explainerGrid}><article><BrainCircuit size={28} /><h3>{t.stateTitle}</h3><p>{t.stateText}</p></article><article><Sparkles size={28} /><h3>{t.confTitle}</h3><p>{t.confText}</p></article><article><ShieldCheck size={28} /><h3>{t.riskTitle}</h3><p>{t.riskText}</p></article></div></section>
      <section className={styles.related}><span className={styles.eyebrow}>{t.related}</span><h2>{t.relatedTitle}</h2><div className={styles.relatedGrid}>{Object.entries(trackedAssets).filter(([key]) => key !== slug).slice(0, 6).map(([key, item]) => <Link key={key} href={pathForLocale(`/markets/${key}`, locale)}><span>{item.category}</span><strong>{item.name} ({item.symbol})</strong></Link>)}</div></section>
      <section className={styles.disclosure}><ShieldCheck size={18} /><p>{t.disclosure}</p></section>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string }) { return <div className={styles.metric}><span>{label}</span><strong>{value}</strong></div>; }
function formatDate(value: string, locale: string) { const d = new Date(value); return Number.isNaN(d.getTime()) ? value : new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" }).format(d); }
function formatPrice(value: number | null, locale: string) { if (value === null) return "—"; return `$${value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: value >= 1000 ? 2 : value >= 1 ? 4 : 6 })}`; }
function formatPercent(value: number | null) { return value === null ? "—" : `${value.toFixed(value % 1 === 0 ? 0 : 2)}%`; }
function formatSignedPercent(value: number | null) { if (value === null) return "—"; return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`; }
function formatVolume(value: number | null, locale: string) { if (value === null) return "—"; return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 2 }).format(value); }
function formatPair(value: string) { if (value.includes("/")) return value; if (value.includes("-")) return value.replace("-", "/"); const quote = ["USDT", "USDC", "USD", "EUR"].find(q => value.endsWith(q)); return quote ? `${value.slice(0, -quote.length)}/${quote}` : value; }
