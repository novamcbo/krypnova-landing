import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, ArrowRight, BrainCircuit, ShieldCheck, Sparkles } from "lucide-react";
import { buildSnapshotSummary, buildSummary } from "@/lib/analyze";
import { formatScore, signalActionLabel } from "@/lib/public-signal-presentation";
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
  en: { assessmentPrice: "Exion assessment price", marketPrice: "Market reference price", marketTime: "Market reference updated", historical: "Selected assessment", latestLink: "View latest assessment", missing: "The selected Exion assessment could not be found in this view.", empty: "No Exion assessment to display.", readFailed: "Exion assessment could not be loaded.", retry: "We couldn’t load the Exion assessment. This page will try again automatically." },
  es: { assessmentPrice: "Precio de la evaluación Exion", marketPrice: "Precio de referencia del mercado", marketTime: "Referencia de mercado actualizada", historical: "Evaluación seleccionada", latestLink: "Ver última evaluación", missing: "No se encontró la evaluación seleccionada de Exion en esta vista.", empty: "No hay una evaluación de Exion para mostrar.", readFailed: "No se pudo cargar la evaluación de Exion.", retry: "No pudimos cargar la evaluación de Exion. La página volverá a intentarlo automáticamente." },
  pt: { assessmentPrice: "Preço da avaliação Exion", marketPrice: "Preço de referência do mercado", marketTime: "Referência de mercado atualizada", historical: "Avaliação selecionada", latestLink: "Ver última avaliação", missing: "A avaliação Exion selecionada não foi encontrada nesta visualização.", empty: "Não há avaliação da Exion para exibir.", readFailed: "Não foi possível carregar a avaliação da Exion.", retry: "Não conseguimos carregar a avaliação da Exion. A página tentará novamente automaticamente." },
  fr: { assessmentPrice: "Prix de l’évaluation Exion", marketPrice: "Prix de référence du marché", marketTime: "Référence du marché actualisée", historical: "Évaluation sélectionnée", latestLink: "Voir la dernière évaluation", missing: "L’évaluation Exion sélectionnée n’a pas été trouvée dans cette vue.", empty: "Aucune évaluation Exion à afficher.", readFailed: "L’évaluation Exion n’a pas pu être chargée.", retry: "Nous n’avons pas pu charger l’évaluation Exion. La page réessaiera automatiquement." },
} as const;

const refreshCopy = {
  en: { checked: "Page checked", trade: "Last market trade", candle: "Market reference time (not a live trade)", chart: "Last candle close", stale: "No recent Exion decision. The last available decision is not a live signal.", cadence: "Checks every minute while this tab is visible." },
  es: { checked: "Página consultada", trade: "Última operación del mercado", candle: "Hora de la referencia de mercado (no es una operación en vivo)", chart: "Cierre de la última vela", stale: "No hay una decisión reciente de Exion. La última decisión disponible no es una señal en vivo.", cadence: "Consulta cada minuto mientras esta pestaña esté visible." },
  pt: { checked: "Página consultada", trade: "Última negociação do mercado", candle: "Hora da referência de mercado (não é uma negociação ao vivo)", chart: "Fechamento do último candle", stale: "Não há decisão recente da Exion. A última decisão disponível não é um sinal ao vivo.", cadence: "Consulta a cada minuto enquanto esta aba estiver visível." },
  fr: { checked: "Page consultée", trade: "Dernière transaction du marché", candle: "Heure de la référence de marché (pas une transaction en direct)", chart: "Clôture de la dernière bougie", stale: "Aucune décision récente d’Exion. La dernière décision disponible n’est pas un signal en direct.", cadence: "Vérification chaque minute tant que cet onglet est visible." },
} as const;

const decisionCopy = {
  en: {
    recorded: "Recorded assessment", historical: "Historical record", action: "Final action", currentAction: "Latest recorded Exion action", confidence: "Confidence score", finalScore: "Final score", mode: "Mode", modes: { Paper: "Paper simulation", Live: "Live record", Unknown: "Mode unknown" },
    plan: "Final entry plan", entry: "Entry", stop: "Stop loss", target: "Take profit", grossRr: "Gross reward / risk", netRr: "Net reward / risk", noPlan: "No approved entry plan", noPlanText: "This assessment does not provide an approved entry plan with valid final levels.", planNote: "These levels belong to the recorded assessment. Reward/risk ratios are not a forecast of realized returns.",
    technical: "Technical details", direction: "Direction", intent: "Intent", approved: "Approved", executed: "Executed", timeframe: "Recorded timeframe", execution: "Execution", submitted: "Submitted to exchange", paperFill: "Filled in internal paper simulator", executionRecorded: "Execution recorded", notExecuted: "Not executed", yes: "Yes", no: "No", unknown: "Unavailable", scoreNote: "Scores use a 0–100 scale. They are not probabilities of reaching a target.", missingForecast: "Target probabilities and arrival times are not provided in this public assessment.",
    states: { risk_blocked: "Entry blocked by risk controls", blocked: "Entry blocked", paper_fill: "Internal paper fill confirmed", execution_recorded: "Execution recorded", approved_plan: "Entry plan approved", position_action: "Position-management decision", rejected: "Entry rejected", waiting: "Exion recorded a waiting decision", needs_review: "Decision record needs review" },
  },
  es: {
    recorded: "Evaluación registrada", historical: "Registro histórico", action: "Acción final", currentAction: "Última acción registrada de Exion", confidence: "Puntuación de confianza", finalScore: "Puntuación final", mode: "Modo", modes: { Paper: "Simulación paper", Live: "Registro en vivo", Unknown: "Modo desconocido" },
    plan: "Plan final de entrada", entry: "Entrada", stop: "Stop loss", target: "Take profit", grossRr: "Beneficio / riesgo bruto", netRr: "Beneficio / riesgo neto", noPlan: "Sin plan de entrada aprobado", noPlanText: "Esta evaluación no proporciona un plan de entrada aprobado con niveles finales válidos.", planNote: "Estos niveles pertenecen a la evaluación registrada. Las relaciones beneficio/riesgo no son una previsión de rentabilidad realizada.",
    technical: "Detalles técnicos", direction: "Dirección", intent: "Intención", approved: "Aprobada", executed: "Ejecutada", timeframe: "Temporalidad registrada", execution: "Ejecución", submitted: "Enviada al exchange", paperFill: "Ejecutada en el simulador paper interno", executionRecorded: "Ejecución registrada", notExecuted: "Sin ejecución", yes: "Sí", no: "No", unknown: "No disponible", scoreNote: "Las puntuaciones usan una escala de 0 a 100. No son probabilidades de alcanzar un objetivo.", missingForecast: "Esta evaluación pública no proporciona probabilidades de los objetivos ni tiempos de llegada.",
    states: { risk_blocked: "Entrada bloqueada por los controles de riesgo", blocked: "Entrada bloqueada", paper_fill: "Ejecución paper interna confirmada", execution_recorded: "Ejecución registrada", approved_plan: "Plan de entrada aprobado", position_action: "Decisión de gestión de posición", rejected: "Entrada rechazada", waiting: "Exion registró una decisión de espera", needs_review: "El registro de decisión requiere revisión" },
  },
  pt: {
    recorded: "Avaliação registrada", historical: "Registro histórico", action: "Ação final", currentAction: "Última ação registrada da Exion", confidence: "Pontuação de confiança", finalScore: "Pontuação final", mode: "Modo", modes: { Paper: "Simulação paper", Live: "Registro ao vivo", Unknown: "Modo desconhecido" },
    plan: "Plano final de entrada", entry: "Entrada", stop: "Stop loss", target: "Take profit", grossRr: "Retorno / risco bruto", netRr: "Retorno / risco líquido", noPlan: "Sem plano de entrada aprovado", noPlanText: "Esta avaliação não fornece um plano de entrada aprovado com níveis finais válidos.", planNote: "Estes níveis pertencem à avaliação registrada. As relações retorno/risco não são uma previsão de retorno realizado.",
    technical: "Detalhes técnicos", direction: "Direção", intent: "Intenção", approved: "Aprovada", executed: "Executada", timeframe: "Período registrado", execution: "Execução", submitted: "Enviada à exchange", paperFill: "Executada no simulador paper interno", executionRecorded: "Execução registrada", notExecuted: "Sem execução", yes: "Sim", no: "Não", unknown: "Indisponível", scoreNote: "As pontuações usam uma escala de 0 a 100. Não são probabilidades de atingir um alvo.", missingForecast: "Esta avaliação pública não fornece probabilidades dos alvos nem tempos de chegada.",
    states: { risk_blocked: "Entrada bloqueada pelos controles de risco", blocked: "Entrada bloqueada", paper_fill: "Execução paper interna confirmada", execution_recorded: "Execução registrada", approved_plan: "Plano de entrada aprovado", position_action: "Decisão de gestão de posição", rejected: "Entrada rejeitada", waiting: "A Exion registrou uma decisão de espera", needs_review: "O registro da decisão requer revisão" },
  },
  fr: {
    recorded: "Évaluation enregistrée", historical: "Enregistrement historique", action: "Action finale", currentAction: "Dernière action Exion enregistrée", confidence: "Score de confiance", finalScore: "Score final", mode: "Mode", modes: { Paper: "Simulation paper", Live: "Enregistrement réel", Unknown: "Mode inconnu" },
    plan: "Plan d’entrée final", entry: "Entrée", stop: "Stop loss", target: "Take profit", grossRr: "Rendement / risque brut", netRr: "Rendement / risque net", noPlan: "Aucun plan d’entrée approuvé", noPlanText: "Cette évaluation ne fournit pas de plan d’entrée approuvé avec des niveaux finaux valides.", planNote: "Ces niveaux appartiennent à l’évaluation enregistrée. Les rapports rendement/risque ne prévoient pas le rendement réalisé.",
    technical: "Détails techniques", direction: "Direction", intent: "Intention", approved: "Approuvée", executed: "Exécutée", timeframe: "Période enregistrée", execution: "Exécution", submitted: "Envoyée à la plateforme", paperFill: "Exécutée dans le simulateur paper interne", executionRecorded: "Exécution enregistrée", notExecuted: "Non exécutée", yes: "Oui", no: "Non", unknown: "Indisponible", scoreNote: "Les scores utilisent une échelle de 0 à 100. Ce ne sont pas des probabilités d’atteindre un objectif.", missingForecast: "Cette évaluation publique ne fournit pas de probabilités des objectifs ni de délais d’arrivée.",
    states: { risk_blocked: "Entrée bloquée par les contrôles de risque", blocked: "Entrée bloquée", paper_fill: "Exécution paper interne confirmée", execution_recorded: "Exécution enregistrée", approved_plan: "Plan d’entrée approuvé", position_action: "Décision de gestion de position", rejected: "Entrée rejetée", waiting: "Exion a enregistré une décision d’attente", needs_review: "L’enregistrement de la décision doit être vérifié" },
  },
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
    lead: n => `Krypnova brings together market context and the latest recorded Exion assessment for ${n}, including its final action, scores, risk controls and approved plan when available.`,
    open: "Open Full Exion AI", markets: "View Live Markets", updated: "Updated", waiting: "Market data is temporarily unavailable.", monitoring: "MONITORING", unavailable: "UNAVAILABLE",
    marketContext: "MARKET CONTEXT", exionRead: "EXION AI READ", chartSource: "Market chart source", decisionSource: "Exion decision source",
    noSetup: "No Exion assessment is available for this asset right now.",
    price: "Price", change: "24h Change", aiState: "AI State", volume: "Volume", confidence: "Confidence", riskModel: "Risk Model", awaiting: "Awaiting setup", expectedRoi: "Expected net return", rr: "Gross reward / risk", riskScore: "Risk Score",
    how: "How to read this page", howTitle: "Market context and the recorded Exion decision, with their own timestamps.", stateTitle: "AI state", stateText: "The final action comes from the recorded Exion decision. WAIT remains WAIT even when its scores are zero. UNAVAILABLE means no decision is available. Historical records retain their original date.", confTitle: "Confidence & return", confText: "Confidence and final scores use a 0–100 scale, not a probability. Expected ROI is displayed only when the recorded decision provides it; unavailable values remain blank.", riskTitle: "Risk first", riskText: "Entry, stop and target levels come from an approved final plan. Risk blocks and paper execution are identified explicitly. The risk score remains visible when it is zero.", related: "More market intelligence", relatedTitle: "Explore other assets monitored by Krypnova", disclosure: "Krypnova provides market intelligence and decision-support tools, not financial advice. Trading and investing involve risk. Public signals may be delayed, incomplete or based on paper-mode analysis.",
    chart: {}, numberLocale: "en-US",
  },
  es: {
    badge: "Inteligencia de símbolo con Exion AI", latest: "Evaluación más reciente", read: s => `Lectura de Exion AI para ${s}`,
    lead: n => `Krypnova reúne el contexto de mercado y la última evaluación registrada de Exion para ${n}, con su acción final, puntuaciones, controles de riesgo y plan aprobado cuando está disponible.`,
    open: "Abrir Exion AI completo", markets: "Ver mercados en vivo", updated: "Actualizado", waiting: "Los datos de mercado no están disponibles temporalmente.", monitoring: "MONITOREANDO", unavailable: "NO DISPONIBLE",
    marketContext: "CONTEXTO DE MERCADO", exionRead: "LECTURA DE EXION AI", chartSource: "Fuente del chart", decisionSource: "Fuente de decisión de Exion",
    noSetup: "No hay una evaluación de Exion disponible para este activo en este momento.",
    price: "Precio", change: "Cambio 24h", aiState: "Estado de IA", volume: "Volumen", confidence: "Confianza", riskModel: "Modelo de riesgo", awaiting: "Esperando setup", expectedRoi: "Retorno neto esperado", rr: "Retorno / riesgo bruto", riskScore: "Puntuación de riesgo",
    how: "Cómo leer esta página", howTitle: "Contexto de mercado y decisión registrada de Exion, cada uno con su fecha.", stateTitle: "Estado de IA", stateText: "La acción final proviene de la decisión registrada por Exion. WAIT sigue siendo WAIT aunque sus puntuaciones sean cero. NO DISPONIBLE indica que no hay decisión. Los registros históricos conservan su fecha original.", confTitle: "Confianza y retorno", confText: "La confianza y la puntuación final usan una escala de 0 a 100, no una probabilidad. El ROI esperado se muestra cuando la decisión lo proporciona; los valores ausentes quedan sin completar.", riskTitle: "Riesgo primero", riskText: "La entrada, el stop y el objetivo provienen de un plan final aprobado. Los bloqueos de riesgo y las ejecuciones paper se identifican de forma explícita. Una puntuación de riesgo de cero sigue siendo visible.", related: "Más inteligencia de mercado", relatedTitle: "Explora otros activos monitoreados por Krypnova", disclosure: "Krypnova ofrece inteligencia de mercado y herramientas de apoyo a decisiones, no asesoría financiera. Operar e invertir implica riesgo. Las señales públicas pueden estar retrasadas, incompletas o basadas en análisis paper-mode.",
    chart: { subtitle: "Krypnova Smart Candles · Inteligencia Exion", monitoring: "MONITOREANDO", unavailable: "NO DISPONIBLE", emptyTitle: "El gráfico de mercado no está disponible temporalmente.", emptyText: "No hay datos de velas disponibles en este momento. Esta página vuelve a consultar cada minuto.", emptyWithSignalText: "La última evaluación publicada por Exion aparece abajo. Los datos de velas no están disponibles temporalmente.", resistance: "Resistencia", support: "Soporte", current: "Actual", volume: "Volumen", exionState: "Estado Exion", currentPrice: "Precio actual", note: "La estructura del chart es contexto público de mercado. El estado de Exion proviene del registro de decisiones publicado por Krypnova y no se genera mediante heurísticas de soporte/resistencia.", ariaDescription: "gráfico de velas con EMA 21, volumen, soporte y resistencia" }, numberLocale: "es-US",
  },
  pt: {
    badge: "Inteligência de símbolo com Exion AI", latest: "Avaliação mais recente", read: s => `Leitura da Exion AI para ${s}`,
    lead: n => `A Krypnova reúne o contexto de mercado e a última avaliação registrada da Exion para ${n}, com a ação final, pontuações, controles de risco e plano aprovado quando disponível.`,
    open: "Abrir Exion AI completo", markets: "Ver mercados ao vivo", updated: "Atualizado", waiting: "Os dados de mercado estão temporariamente indisponíveis.", monitoring: "MONITORANDO", unavailable: "INDISPONÍVEL",
    marketContext: "CONTEXTO DE MERCADO", exionRead: "LEITURA DA EXION AI", chartSource: "Fonte do gráfico", decisionSource: "Fonte da decisão Exion",
    noSetup: "Nenhuma avaliação da Exion está disponível para este ativo no momento.",
    price: "Preço", change: "Variação 24h", aiState: "Estado da IA", volume: "Volume", confidence: "Confiança", riskModel: "Modelo de risco", awaiting: "Aguardando setup", expectedRoi: "Retorno líquido esperado", rr: "Retorno / risco bruto", riskScore: "Pontuação de risco",
    how: "Como ler esta página", howTitle: "Contexto de mercado e decisão registrada da Exion, cada um com sua data.", stateTitle: "Estado da IA", stateText: "A ação final vem da decisão registrada pela Exion. WAIT permanece WAIT mesmo com pontuações zero. INDISPONÍVEL significa que não há decisão disponível. Os registros históricos mantêm a data original.", confTitle: "Confiança e retorno", confText: "Confiança e pontuação final usam uma escala de 0 a 100, não uma probabilidade. O ROI esperado aparece quando a decisão o fornece; valores ausentes permanecem em branco.", riskTitle: "Risco primeiro", riskText: "Entrada, stop e alvo vêm de um plano final aprovado. Bloqueios de risco e execuções paper são identificados explicitamente. Uma pontuação de risco zero continua visível.", related: "Mais inteligência de mercado", relatedTitle: "Explore outros ativos monitorados pela Krypnova", disclosure: "A Krypnova fornece inteligência de mercado e ferramentas de apoio à decisão, não aconselhamento financeiro. Negociar e investir envolve riscos. Sinais públicos podem estar atrasados, incompletos ou baseados em análise paper-mode.",
    chart: { subtitle: "Krypnova Smart Candles · Inteligência Exion", monitoring: "MONITORANDO", unavailable: "INDISPONÍVEL", emptyTitle: "O gráfico de mercado está temporariamente indisponível.", emptyText: "Não há dados de candles disponíveis no momento. Esta página consulta novamente a cada minuto.", emptyWithSignalText: "A última avaliação publicada pela Exion aparece abaixo. Os dados de candles estão temporariamente indisponíveis.", resistance: "Resistência", support: "Suporte", current: "Atual", volume: "Volume", exionState: "Estado Exion", currentPrice: "Preço atual", note: "A estrutura do gráfico é contexto público de mercado. O estado da Exion vem do registro de decisões publicado pela Krypnova e não é gerado por heurísticas de suporte/resistência.", ariaDescription: "gráfico de velas com EMA 21, volume, suporte e resistência" }, numberLocale: "pt-BR",
  },
  fr: {
    badge: "Intelligence de symbole avec Exion AI", latest: "Dernière évaluation", read: s => `Lecture Exion AI pour ${s}`,
    lead: n => `Krypnova réunit le contexte de marché et la dernière évaluation enregistrée par Exion pour ${n}, avec son action finale, ses scores, ses contrôles de risque et son plan approuvé lorsqu’il est disponible.`,
    open: "Ouvrir Exion AI complet", markets: "Voir les marchés en direct", updated: "Mis à jour", waiting: "Les données de marché sont temporairement indisponibles.", monitoring: "SURVEILLANCE", unavailable: "INDISPONIBLE",
    marketContext: "CONTEXTE DE MARCHÉ", exionRead: "LECTURE EXION AI", chartSource: "Source du graphique", decisionSource: "Source de décision Exion",
    noSetup: "Aucune évaluation d’Exion n’est disponible pour cet actif pour le moment.",
    price: "Prix", change: "Variation 24h", aiState: "État de l'IA", volume: "Volume", confidence: "Confiance", riskModel: "Modèle de risque", awaiting: "En attente d'un setup", expectedRoi: "Rendement net attendu", rr: "Rendement / risque brut", riskScore: "Score de risque",
    how: "Comment lire cette page", howTitle: "Le contexte de marché et la décision enregistrée par Exion, avec leurs propres horodatages.", stateTitle: "État de l'IA", stateText: "L’action finale vient de la décision enregistrée par Exion. WAIT reste WAIT même avec des scores de zéro. INDISPONIBLE indique l’absence de décision. Les enregistrements historiques gardent leur date d’origine.", confTitle: "Confiance et rendement", confText: "La confiance et le score final utilisent une échelle de 0 à 100, pas une probabilité. Le ROI attendu apparaît lorsque la décision le fournit ; les valeurs absentes restent vides.", riskTitle: "Le risque d'abord", riskText: "L’entrée, le stop et l’objectif viennent d’un plan final approuvé. Les blocages de risque et les exécutions paper sont identifiés. Un score de risque de zéro reste visible.", related: "Plus d'intelligence de marché", relatedTitle: "Explorez d'autres actifs surveillés par Krypnova", disclosure: "Krypnova fournit de l'intelligence de marché et des outils d'aide à la décision, pas de conseil financier. Le trading et l'investissement comportent des risques. Les signaux publics peuvent être retardés, incomplets ou basés sur une analyse paper-mode.",
    chart: { subtitle: "Krypnova Smart Candles · Intelligence Exion", monitoring: "SURVEILLANCE", unavailable: "INDISPONIBLE", emptyTitle: "Le graphique de marché est temporairement indisponible.", emptyText: "Aucune donnée de bougies n'est disponible pour le moment. Cette page vérifie à nouveau chaque minute.", emptyWithSignalText: "La dernière évaluation publiée par Exion apparaît ci-dessous. Les données de bougies sont temporairement indisponibles.", resistance: "Résistance", support: "Support", current: "Actuel", volume: "Volume", exionState: "État Exion", currentPrice: "Prix actuel", note: "La structure du graphique est un contexte public de marché. L'état Exion provient du registre de décisions publié par Krypnova et n'est pas généré par des heuristiques de support/résistance.", ariaDescription: "graphique en chandeliers avec EMA 21, volume, support et résistance" }, numberLocale: "fr-FR",
  },
};

async function loadSignal(symbol: string, identity?: MarketIdentity | null) {
  try {
    return { assessment: await findSymbolAssessment(symbol, identity), failed: false };
  } catch {
    return { assessment: null, failed: true };
  }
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
  const decision = decisionCopy[locale];
  const defaultIdentity = slug === "btc" ? { exchange: "kraken", instrument: "BTC/USD" } : null;
  const requestIdentity = identity ?? defaultIdentity;
  const { assessment, failed: assessmentReadFailed } = await loadSignal(asset.symbol, requestIdentity);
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
  const historicalDecision = Boolean(identity?.assessmentAt || oldDecision);
  const aiState = signal ? signalActionLabel(signal) : t.unavailable;
  const updatedAt = signal?.updatedAt ?? null;
  const recentMinute = lastFreshClose(minuteCandles, now);
  const touch = observeWaitingPlan(!oldDecision && !signal?.blocked ? assessment?.plan ?? null : null, minuteCandles, now);
  const actionWords = minuteCopy[locale];
  const actionLabel = signal ? signalActionLabel(signal) : t.unavailable;
  const marketPrice = trade?.price ?? snapshot?.price ?? null;
  const marketTime = trade?.tradedAt ?? snapshot?.updatedAt;
  const summary = signal ? buildSummary(signal) : snapshot ? buildSnapshotSummary({ ...snapshot, price: null }) : null;
  const executionLabel = signal?.execution.internalPaperFill ? decision.paperFill : signal?.executed === true ? decision.executionRecorded : signal?.executed === false ? decision.notExecuted : decision.unknown;
  const flagLabel = (value: boolean | null | undefined) => value === true ? decision.yes : value === false ? decision.no : decision.unknown;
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

      <section className={styles.signalSection} data-assessment-load={assessmentReadFailed ? "failed" : signal ? "loaded" : "empty"}>
        <div className={styles.sectionHeader}><div><span className={styles.eyebrow}>{identity?.assessmentAt ? detail.historical : t.latest}</span><h2>{t.read(asset.symbol)}</h2></div><span className={styles.updated}>{updatedAt ? `${t.updated} ${formatDate(updatedAt, t.numberLocale)}` : assessmentReadFailed ? detail.readFailed : detail.empty}</span></div>
        {identity?.assessmentAt && <p><Link className={styles.backLink} href={pathForLocale(marketAnalysisPath(identity.instrument, identity.exchange), locale)}>{detail.latestLink} <ArrowRight size={15} /></Link>{!signal && !assessmentReadFailed && <span className={styles.dataNote}> {detail.missing}</span>}</p>}
        {assessmentReadFailed && <p className={styles.dataNote} role="status">{detail.retry}</p>}
        <p className={styles.dataNote}>{refresh.checked}: <time dateTime={new Date(now).toISOString()}>{formatDate(new Date(now).toISOString(), t.numberLocale)}</time>. {refresh.cadence}</p>
        {oldDecision && <p className={styles.dataNote}>{refresh.stale}</p>}
        {previewPilot && (
          <div className={styles.signalCard} aria-live="polite" data-daily-action={touch}>
            <div className={styles.metrics}>
              <Metric label={decision.currentAction} value={actionLabel} />
              <Metric label={actionWords.last} value={recentMinute ? formatPrice(recentMinute.close, t.numberLocale) : "—"} />
            </div>
            {signal && <p className={styles.dataNote}>{decision.recorded} · {signal.exchange} · <time dateTime={signal.updatedAt}>{formatDate(signal.updatedAt, t.numberLocale)}</time></p>}
            <p className={styles.dataNote}>{actionWords[touch]}{!recentMinute && touch !== "stale-market" ? ` ${actionWords["stale-market"]}` : ""}</p>
            {recentMinute && <p className={styles.dataNote}>{actionWords.last} · Kraken · BTC/USD · <time dateTime={new Date(recentMinute.end).toISOString()}>{formatDate(new Date(recentMinute.end).toISOString(), t.numberLocale)}</time></p>}
            <Link className={styles.backLink} href="https://app.krypnova.com">{actionWords.full} <ArrowRight size={15} /></Link>
          </div>
        )}
        <PublicSmartChart symbol={chartSymbol} exchange={chartExchange} candles={candles} signal={signal} historical={historicalDecision} labels={{ ...t.chart, currentPrice: refresh.chart, recorded: decision.recorded }} numberLocale={t.numberLocale} />

        {snapshot || signal || trade ? (
          <div className={styles.signalCard} data-assessment-time={signal?.updatedAt} data-assessment-exchange={signal?.exchange} data-assessment-symbol={signal?.symbol} data-assessment-action={signal?.action} data-assessment-direction={signal?.direction} data-assessment-stale={oldDecision}>
            <div className={styles.signalTop}><div><span>{signal ? `${decision.recorded} · ${signal.exchange}` : trade?.exchange ?? snapshot?.exchange}</span><strong>{formatPair(signal?.symbol ?? trade?.symbol ?? snapshot?.symbol ?? asset.symbol)}</strong></div><div className={styles.assessmentBadges}><b className={signal?.blocked ? styles.blocked : signal?.plan ? styles.direction : styles.monitoring}>{aiState}</b>{signal && <span className={styles.modeBadge}>{decision.modes[signal.mode]}</span>}{historicalDecision && <span className={styles.historicalBadge}>{decision.historical}</span>}</div></div>
            <div className={styles.analysisSummary}><span>{signal ? t.exionRead : t.marketContext}</span>{signal && <h3 className={styles.assessmentStatus}>{decision.states[signal.status]}</h3>}{summary && <p>{summary}</p>}<small>{snapshot ? `${t.chartSource}: ${snapshot.exchange}. ` : ""}{signal ? `${t.decisionSource}: ${signal.exchange}.` : assessmentReadFailed ? detail.readFailed : t.noSetup}</small>{marketTime && <small>{trade ? `${refresh.trade} · ${trade.exchange}` : refresh.candle}: <time dateTime={marketTime}>{formatDate(marketTime, t.numberLocale)}</time></small>}{trade && snapshot?.updatedAt && <small>{detail.marketTime}: {formatDate(snapshot.updatedAt, t.numberLocale)}</small>}</div>
            <div className={styles.metrics}>
              <Metric label={detail.assessmentPrice} value={formatPrice(signal?.price ?? null, t.numberLocale)} />
              <Metric label={trade ? refresh.trade : detail.marketPrice} value={formatPrice(marketPrice, t.numberLocale)} />
              <Metric label={t.change} value={formatSignedPercent(snapshot?.pctChange ?? null)} />
              <Metric label={decision.action} value={aiState} />
              <Metric label={t.volume} value={formatVolume(snapshot?.volume ?? null, t.numberLocale)} />
              <Metric label={decision.confidence} value={formatScore(signal?.confidence ?? null)} />
              <Metric label={decision.finalScore} value={formatScore(signal?.alpha ?? null)} />
              <Metric label={t.expectedRoi} value={formatSignedPercent(signal?.expectedRoi ?? null)} />
              <Metric label={t.rr} value={formatRatio(signal?.riskReward ?? null)} />
              <Metric label={t.riskScore} value={formatScore(signal?.riskScore ?? null)} />
              <Metric label={decision.execution} value={executionLabel} />
              <Metric label={decision.mode} value={signal ? decision.modes[signal.mode] : decision.unknown} />
            </div>
            {signal && <p className={styles.dataNote}>{decision.scoreNote}</p>}

            {signal && (
              <section className={styles.planSection} aria-labelledby="final-plan-heading" data-final-plan={Boolean(signal.plan)}>
                <h3 id="final-plan-heading">{signal.plan ? decision.plan : decision.noPlan}</h3>
                {signal.plan ? <>
                  <div className={styles.planLevels}>
                    <Metric label={decision.entry} value={formatPrice(signal.plan.entryPrice, t.numberLocale)} />
                    <Metric label={decision.stop} value={formatPrice(signal.plan.stopLoss, t.numberLocale)} />
                    <Metric label={decision.target} value={formatPrice(signal.plan.takeProfit, t.numberLocale)} />
                  </div>
                  <div className={styles.planRatios}>
                    <Metric label={decision.grossRr} value={formatRatio(signal.plan.grossRiskReward)} />
                    <Metric label={decision.netRr} value={formatRatio(signal.plan.netRiskReward)} />
                  </div>
                  <p className={styles.dataNote}>{decision.planNote}</p>
                </> : <p className={styles.dataNote}>{decision.noPlanText}</p>}
                <p className={styles.dataNote}>{decision.missingForecast}</p>
              </section>
            )}

            {signal && (
              <details className={styles.technicalDetails}>
                <summary>{decision.technical}</summary>
                <dl className={styles.detailGrid}>
                  <div><dt>{decision.action}</dt><dd>{signal.action ?? decision.unknown}</dd></div>
                  <div><dt>{decision.direction}</dt><dd>{signal.direction ?? decision.unknown}</dd></div>
                  <div><dt>{decision.intent}</dt><dd>{signal.intent ?? decision.unknown}</dd></div>
                  <div><dt>{decision.approved}</dt><dd>{flagLabel(signal.approved)}</dd></div>
                  <div><dt>{decision.executed}</dt><dd>{flagLabel(signal.executed)}{signal.execution.internalPaperFill ? ` · ${decision.modes.Paper}` : ""}</dd></div>
                  <div><dt>{decision.submitted}</dt><dd>{flagLabel(signal.execution.submitted)}</dd></div>
                  <div><dt>{decision.timeframe}</dt><dd>{signal.timeframe ?? decision.unknown}</dd></div>
                  <div><dt>{decision.mode}</dt><dd>{decision.modes[signal.mode]}</dd></div>
                  <div><dt>{decision.recorded}</dt><dd><time dateTime={signal.updatedAt}>{formatDate(signal.updatedAt, t.numberLocale)}</time></dd></div>
                </dl>
              </details>
            )}
          </div>
        ) : (
          <div className={styles.emptyState}><BrainCircuit size={36} /><h3>{t.read(asset.symbol)}</h3><p>{assessmentReadFailed ? detail.readFailed : t.noSetup}</p></div>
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
function formatPrice(value: number | null, locale: string) { if (value === null) return "—"; return `$${value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: value >= 1000 ? 2 : value >= 1 ? 4 : 8 })}`; }
function formatRatio(value: number | null) { return value === null ? "—" : `${value.toFixed(2)} : 1`; }
function formatSignedPercent(value: number | null) { if (value === null) return "—"; return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`; }
function formatVolume(value: number | null, locale: string) { if (value === null) return "—"; return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 2 }).format(value); }
function formatPair(value: string) { if (value.includes("/")) return value; if (value.includes("-")) return value.replace("-", "/"); const quote = ["USDT", "USDC", "USD", "EUR"].find(q => value.endsWith(q)); return quote ? `${value.slice(0, -quote.length)}/${quote}` : value; }
