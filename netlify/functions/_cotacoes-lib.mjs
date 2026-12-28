const SUPABASE_URL = "https://ixvdltjiswgcyxikxskr.supabase.co";
const YAHOO_BASE = "https://query1.finance.yahoo.com/v8/finance/chart/";

// Contratos CBOT que sabemos buscar automaticamente via Yahoo Finance.
// fatorKg = kg por bushel (soja: 27.2155kg, milho: 25.401kg) — usado pra
// converter cents/bushel em R$/saca de 60kg.
const ATIVOS = [
  { codigo: "ZSX26.CBT", produto: "Soja", mes: "Novembro", fatorKg: 27.2155 },
  { codigo: "ZSF27.CBT", produto: "Soja", mes: "Janeiro", fatorKg: 27.2155 },
  { codigo: "ZSH27.CBT", produto: "Soja", mes: "Março", fatorKg: 27.2155 },
  { codigo: "ZSK27.CBT", produto: "Soja", mes: "Maio", fatorKg: 27.2155 },
  { codigo: "ZC=F", produto: "Milho", mes: "CBOT", fatorKg: 25.401 },
];

const BCB_PTAX = "https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)";

function mmddyyyy(d) { return `${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}-${d.getUTCFullYear()}`; }

// Atualiza o dólar do painel sozinho: PTAX de venda do Banco Central (fechamento do último dia
// útil publicado) em ptax_auto, e o dólar à vista (USD/BRL, Yahoo Finance) em atual/anterior/
// variação — antes eram digitados à mão e o PTAX automático dependia de uma tarefa externa que
// parou de rodar. Também alimenta a linha "Dólar" da tabela de cotações. Cada fonte falha
// sozinha, sem derrubar a outra.
export async function atualizarDolar() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) return { ok: false, erro: "SUPABASE_SERVICE_ROLE_KEY não configurada." };
  const sbHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" };
  const patch = {};
  const resultado = { ptax: null, spot: null };

  try {
    const fim = new Date(), ini = new Date(Date.now() - 10 * 86400000);
    const url = `${BCB_PTAX}?@dataInicial='${mmddyyyy(ini)}'&@dataFinalCotacao='${mmddyyyy(fim)}'&$orderby=dataHoraCotacao%20desc&$top=1&$format=json`;
    const r = await fetch(url);
    const linha = (await r.json())?.value?.[0];
    if (r.ok && linha?.cotacaoVenda) {
      patch.ptax_auto = Number(linha.cotacaoVenda);
      patch.ptax_auto_data = String(linha.dataHoraCotacao).slice(0, 10);
      patch.ptax_auto_updated_at = new Date().toISOString();
      resultado.ptax = { valor: patch.ptax_auto, data: patch.ptax_auto_data };
    } else resultado.ptax = { erro: `BCB sem dados (HTTP ${r.status})` };
  } catch (e) { resultado.ptax = { erro: String(e) }; }

  try {
    const r = await fetch(`${YAHOO_BASE}${encodeURIComponent("BRL=X")}`, { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" } });
    const meta = (await r.json())?.chart?.result?.[0]?.meta;
    if (r.ok && meta?.regularMarketPrice != null) {
      const atual = Number(meta.regularMarketPrice);
      const anterior = Number(meta.chartPreviousClose ?? meta.previousClose ?? 0);
      patch.atual = atual;
      if (anterior) { patch.anterior = anterior; patch.variacao = atual - anterior; }
      resultado.spot = { atual, anterior };
      await fetch(`${SUPABASE_URL}/rest/v1/nexus_cotacoes?codigo=eq.${encodeURIComponent("USD/BRL")}`, {
        method: "PATCH", headers: sbHeaders,
        body: JSON.stringify({ ultima: atual, varr: anterior ? atual - anterior : 0, pct: anterior ? ((atual - anterior) / anterior) * 100 : 0, previa: anterior || atual, updated_at: new Date().toISOString() }),
      });
    } else resultado.spot = { erro: `Yahoo sem dados (HTTP ${r.status})` };
  } catch (e) { resultado.spot = { erro: String(e) }; }

  if (Object.keys(patch).length) {
    patch.updated_at = new Date().toISOString();
    const upd = await fetch(`${SUPABASE_URL}/rest/v1/nexus_dolar?id=eq.1`, { method: "PATCH", headers: sbHeaders, body: JSON.stringify(patch) });
    resultado.gravou = upd.ok;
  }
  return { ok: true, ...resultado };
}


// Milho B3 (futuro de milho da B3, R$/saca de 60 kg): o Yahoo Finance não tem esse contrato, então
// lê o fechamento do último pregão no Notícias Agrícolas (fonte: B3). Usa o vencimento mais
// próximo e escreve o mês no card ("B3 Nov/26"). É o fechamento (ajuste) do pregão anterior, não
// cotação ao vivo — muda uma vez por dia útil.
const MESES_ABREV = { janeiro: "Jan", fevereiro: "Fev", março: "Mar", abril: "Abr", maio: "Mai", junho: "Jun", julho: "Jul", agosto: "Ago", setembro: "Set", outubro: "Out", novembro: "Nov", dezembro: "Dez" };
export function lerMilhoB3(html) {
  const tabelas = html.match(/<table[^>]*class="cot-fisicas"[\s\S]*?<\/table>/g) || [];
  for (const tb of tabelas) {
    const linhas = [...tb.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(m => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(c => c[1].replace(/<[^>]+>/g, "").trim()));
    const dados = linhas.find(c => /^[A-Za-zçÇ]+\/\d{4}$/.test(c[0] || "") && c.length >= 3);
    if (!dados) continue;
    // A data "Fechamento: dd/mm/aaaa" fica ANTES da tabela do pregão (depois dela vem a do pregão anterior).
    const ini = html.indexOf(tb);
    const data = html.slice(Math.max(0, ini - 600), ini).match(/Fechamento:\s*(\d{2})\/(\d{2})\/(\d{4})(?![\s\S]*Fechamento:)/);
    const [mesNome, ano] = dados[0].split("/");
    const num = t => Number(String(t).replace(/\./g, "").replace(",", "."));
    const ultima = num(dados[1]), pct = num(dados[2]);
    if (!(ultima > 0)) continue;
    return { ultima, pct, mes: `B3 ${MESES_ABREV[mesNome.toLowerCase()] || mesNome}/${ano.slice(2)}`, data: data ? `${data[3]}-${data[2]}-${data[1]}` : null };
  }
  return null;
}
// Preço do dia (atraso de 15 min) do mesmo contrato, pelo scanner público do TradingView (dados da B3).
// Não é fonte oficial: se falhar, o card continua com o fechamento do Notícias Agrícolas.
const CODIGO_MES_B3 = { Jan: "F", Mar: "H", Mai: "K", Jul: "N", Set: "U", Nov: "X" };
export async function milhoB3AoVivo(mesRotulo) {
  const m = String(mesRotulo || "").match(/(\w{3})\/(\d{2})/);
  const letra = m && CODIGO_MES_B3[m[1]];
  if (!letra) return null;
  try {
    const r = await fetch("https://scanner.tradingview.com/futures/scan", {
      method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
      body: JSON.stringify({ symbols: { tickers: [`BMFBOVESPA:CCM${letra}20${m[2]}`] }, columns: ["close", "update_mode"] }),
    });
    const j = await r.json();
    const [close, modo] = (j.data && j.data[0] && j.data[0].d) || [];
    return close > 0 && /delayed|streaming/.test(String(modo)) ? Number(close) : null;
  } catch { return null; }
}
// Dá pra usar o preço do dia? Dia útil, pregão já aberto (B3 abre 9h de Brasília = 8h em Campo Grande) e o
// fechamento de hoje ainda não saiu no Notícias Agrícolas.
export function pregaoB3Aberto(b3, agora = new Date()) {
  const local = new Date(agora.getTime() - 4 * 3600 * 1000), dia = local.getUTCDay(), min = local.getUTCHours() * 60 + local.getUTCMinutes();
  return dia >= 1 && dia <= 5 && min >= 8 * 60 + 15 && min <= 19 * 60 && !!b3 && !!b3.data && b3.data < local.toISOString().slice(0, 10);
}
export async function lerFechamentoMilhoB3() {
  try {
    const r = await fetch("https://www.noticiasagricolas.com.br/cotacoes/milho/milho-b3-prego-regular", { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" } });
    return r.ok ? lerMilhoB3(await r.text()) : null;
  } catch { return null; }
}
// Contrato vigente do milho B3 (o vencimento mais próximo que ainda não venceu) pelo scanner público do TradingView.
const LETRAS_B3 = [["F", "Jan", 1], ["H", "Mar", 3], ["K", "Mai", 5], ["N", "Jul", 7], ["U", "Set", 9], ["X", "Nov", 11]];
export async function milhoB3VigenteTradingView(agora = new Date()) {
  const local = new Date(agora.getTime() - 4 * 3600 * 1000), ano = local.getUTCFullYear();
  const hojeNum = Number(local.toISOString().slice(0, 10).replace(/-/g, ""));
  const tickers = [ano, ano + 1].flatMap(a => LETRAS_B3.map(([l]) => `BMFBOVESPA:CCM${l}${a}`));
  const r = await fetch("https://scanner.tradingview.com/futures/scan", {
    method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
    body: JSON.stringify({ symbols: { tickers }, columns: ["close", "change", "expiration"] }),
  });
  const j = await r.json();
  const vivos = (j.data || []).map(d => ({ s: d.s, close: Number(d.d[0]), pct: Number(d.d[1]) || 0, vence: Number(d.d[2]) }))
    .filter(x => x.close > 0 && x.vence >= hojeNum).sort((a, b) => a.vence - b.vence);
  if (!vivos.length) return null;
  const v = vivos[0], m = v.s.match(/CCM([FHKNUX])(\d{4})$/), mes = LETRAS_B3.find(x => x[0] === m[1])[1];
  return { ultima: v.close, pct: v.pct, mes: `B3 ${mes}/${m[2].slice(2)}`, data: local.toISOString().slice(0, 10), hora: local.toISOString().slice(11, 16), dia: local.getUTCDay() };
}
// Cotação de um contrato na consulta aberta da própria B3 (atraso de 15 min): preço e variação % contra o ajuste anterior.
async function cotacaoB3(simbolo) {
  const r = await fetch(`https://cotacao.b3.com.br/mds/api/v1/instrumentQuotation/${simbolo}`, { headers: { "User-Agent": UA_TV }, signal: AbortSignal.timeout(5000) });
  const q = r.ok && (await r.json())?.Trad?.find(t => t?.scty?.symb === simbolo)?.scty?.SctyQtn;
  if (!q || !(q.curPrc > 0) || typeof q.prcFlcn !== "number") return null;
  return { ultima: q.curPrc, anterior: Math.round(q.curPrc / (1 + q.prcFlcn / 100) * 100) / 100 };
}
const UA_TV = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";
// Os próximos vencimentos do milho B3 que ainda não venceram, do mais perto pro mais longe, pelo mesmo scanner.
// O primeiro é sempre o mesmo contrato que o card CCM usa. "horario" é a última atualização do contrato (segundos);
// vem numa consulta à parte, pra que os preços não dependam dela.
export async function proximosMilhoB3TradingView(quantos = 2, agora = new Date()) {
  const local = new Date(agora.getTime() - 4 * 3600 * 1000), ano = local.getUTCFullYear();
  const hojeNum = Number(local.toISOString().slice(0, 10).replace(/-/g, ""));
  const pedir = async (tickers, columns) => (await (await fetch("https://scanner.tradingview.com/futures/scan", {
    method: "POST", headers: { "Content-Type": "application/json", "User-Agent": UA_TV },
    body: JSON.stringify({ symbols: { tickers }, columns }),
  })).json()).data || [];
  const todos = [ano, ano + 1].flatMap(a => LETRAS_B3.map(([l]) => `BMFBOVESPA:CCM${l}${a}`));
  const vence = Object.fromEntries((await pedir(todos, ["expiration"])).map(d => [d.s, Number(d.d?.[0])]));
  const vivos = Object.keys(vence).filter(s => vence[s] >= hojeNum).sort((a, b) => vence[a] - vence[b]).slice(0, quantos + 1);
  if (!vivos.length) return [];
  // O scanner responde ora com o ajuste, ora com o último negócio da véspera como fechamento anterior (em 28/12/26, Jan/27:
  // 67,70 ou 67,86 para o mesmo pedido). Por isso preço e variação vêm da B3 (ajuste), e o scanner fica de reserva.
  const [precos, horas] = await Promise.all([pedir(vivos, ["close", "change_abs"]), pedir(vivos, ["last_bar_update_time"]).catch(() => [])]);
  const horaDe = Object.fromEntries(horas.map(d => [d.s, Number(d.d?.[0]) || null]));
  const lista = precos.map(d => {
    const m = String(d.s).match(/CCM([FHKNUX])(\d{4})$/), mes = m && LETRAS_B3.find(x => x[0] === m[1]);
    const ultima = Number(d.d?.[0]), mudou = d.d?.[1];
    return mes && { simbolo: `CCM${m[1]}${m[2].slice(2)}`, mes: mes[1], mesNum: mes[2], ano: Number(m[2]), ultima, anterior: mudou == null ? ultima : ultima - Number(mudou), vence: vence[d.s], horario: horaDe[d.s] || null };
  }).filter(x => x && x.ultima > 0).sort((a, b) => a.vence - b.vence).slice(0, quantos);
  return Promise.all(lista.map(async c => { const b3 = await cotacaoB3(c.simbolo).catch(() => null); return b3 ? { ...c, ...b3, ajuste: true } : c; }));
}
async function atualizarMilhoB3PeloTradingView(sbHeaders, motivo) {
  const v = await milhoB3VigenteTradingView().catch(() => null);
  if (!v) return { codigo: "CCM", ok: false, erro: `${motivo}; TradingView sem dados` };
  const anterior = v.pct > -100 ? v.ultima / (1 + v.pct / 100) : v.ultima;
  const upd = await fetch(`${SUPABASE_URL}/rest/v1/nexus_cotacoes?codigo=eq.CCM`, {
    method: "PATCH", headers: sbHeaders,
    body: JSON.stringify({ ultima: v.ultima, varr: v.ultima - anterior, pct: Number(v.pct.toFixed(2)), previa: anterior, preco_saca_brl: v.ultima, mes: v.mes, observacao: `Preço do dia · atraso de 15 min · ${v.hora}`, updated_at: new Date().toISOString() }),
  });
  if (v.dia >= 1 && v.dia <= 5) await fetch(`${SUPABASE_URL}/rest/v1/nexus_cotacoes_historico?on_conflict=codigo,data`, {
    method: "POST", headers: { ...sbHeaders, Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({ codigo: "CCM", produto: "Milho", mes: "B3", data: v.data, ultima: v.ultima, preco_saca_brl: v.ultima }),
  });
  return { codigo: "CCM", produto: "Milho", mes: v.mes, ultima: v.ultima, pct: v.pct, fonte: "TradingView", motivo, ok: upd.ok, status: upd.status };
}
// Soja Paranaguá (Indicador CEPEA/ESALQ, R$/saca de 60 kg) pro basis da soja na TV. Lê a página do CEPEA (a primeira tabela,
// logo depois do título "PARANAGUÁ") e grava os últimos dias em nexus_cotacoes_historico com o código PARANAGUA.
// Se o CEPEA falhar, tenta o Notícias Agrícolas (que hoje bloqueia o Netlify, mas fica de reserva).
export function lerParanaguaCepea(html) {
  const i = html.search(/INDICADOR DA SOJA CEPEA\/ESALQ\s*-\s*PARANAGU/i);
  if (i < 0) return [];
  const tb = (html.slice(i).match(/<table[\s\S]*?<\/table>/) || [])[0] || "";
  return lerLinhasDataValor(tb);
}
function lerLinhasDataValor(tb) {
  return [...tb.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(m => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => c[1].replace(/<[^>]+>/g, "").trim()))
    .filter(c => c.length >= 2 && /^\d{2}\/\d{2}\/\d{4}$/.test(c[0]))
    .map(c => ({ data: `${c[0].slice(6)}-${c[0].slice(3, 5)}-${c[0].slice(0, 2)}`, valor: Number(c[1].replace(/\./g, "").replace(",", ".")) }))
    .filter(x => x.valor > 0);
}
export async function lerSojaParanagua() {
  const UA = { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" };
  try {
    // cepea.org.br responde 403 (Cloudflare) pro Netlify; o espelho da ESALQ responde normal.
    for (const u of ["https://www.cepea.esalq.usp.br/br/indicador/soja.aspx", "https://www.cepea.org.br/br/indicador/soja.aspx"]) {
      const r = await fetch(u, { headers: UA });
      if (r.ok) { const l = lerParanaguaCepea(await r.text()); if (l.length) return { fonte: "CEPEA", linhas: l }; }
    }
  } catch {}
  try {
    const r = await fetch("https://www.noticiasagricolas.com.br/cotacoes/soja/soja-indicador-cepea-esalq-porto-paranagua", { headers: UA });
    if (r.ok) { const html = await r.text(); const l = (html.match(/<table[^>]*class="cot-fisicas"[\s\S]*?<\/table>/g) || []).flatMap(lerLinhasDataValor); if (l.length) return { fonte: "Notícias Agrícolas", linhas: l }; }
  } catch {}
  return null;
}
export async function atualizarSojaParanagua() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const sbHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" };
  try {
    const p = await lerSojaParanagua();
    if (!p) return { codigo: "PARANAGUA", ok: false, erro: "CEPEA e Notícias Agrícolas sem dados" };
    const linhas = p.linhas.slice(0, 5).map(x => ({ codigo: "PARANAGUA", produto: "Soja", mes: "Paranaguá", data: x.data, ultima: x.valor, preco_saca_brl: x.valor }));
    const r = await fetch(`${SUPABASE_URL}/rest/v1/nexus_cotacoes_historico?on_conflict=codigo,data`, { method: "POST", headers: sbHeaders, body: JSON.stringify(linhas) });
    return { codigo: "PARANAGUA", ok: r.ok, status: r.status, fonte: p.fonte, ultimo: linhas[0] };
  } catch (e) { return { codigo: "PARANAGUA", ok: false, erro: String(e) }; }
}
export async function atualizarMilhoB3() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const sbHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" };
  try {
    const r = await fetch("https://www.noticiasagricolas.com.br/cotacoes/milho/milho-b3-prego-regular", { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" } });
    const b3 = r.ok ? lerMilhoB3(await r.text()) : null;
    // Desde 12/11/2026 o Notícias Agrícolas responde 403 pros servidores do Netlify: aí o contrato vigente vem do
    // TradingView (preço do dia, 15 min de atraso; à noite é o fechamento do pregão) e o histórico grava com a data de hoje.
    if (!b3) return await atualizarMilhoB3PeloTradingView(sbHeaders, r.ok ? "sem tabela no Notícias Agrícolas" : `Notícias Agrícolas HTTP ${r.status}`);
    let ultima = b3.ultima, pct = b3.pct, anterior = b3.pct > -100 ? b3.ultima / (1 + b3.pct / 100) : b3.ultima;
    let observacao = b3.data ? `Fechamento de ${b3.data.slice(8, 10)}/${b3.data.slice(5, 7)}` : "Fechamento do pregão anterior";

    // Pregão de hoje ainda sem fechamento publicado (Campo Grande = UTC-4): usa o preço do dia, com 15 min de atraso.
    const agoraLocal = new Date(Date.now() - 4 * 3600 * 1000);
    const hojeLocal = agoraLocal.toISOString().slice(0, 10), diaSemana = agoraLocal.getUTCDay();
    const minutos = agoraLocal.getUTCHours() * 60 + agoraLocal.getUTCMinutes();
    let aoVivo = null;
    if (diaSemana >= 1 && diaSemana <= 5 && minutos >= 8 * 60 + 15 && minutos <= 19 * 60 && b3.data && b3.data < hojeLocal) aoVivo = await milhoB3AoVivo(b3.mes);
    if (aoVivo) {
      anterior = b3.ultima; ultima = aoVivo; pct = (aoVivo / b3.ultima - 1) * 100;
      observacao = `Preço do dia · atraso de 15 min · ${String(agoraLocal.getUTCHours()).padStart(2, "0")}:${String(agoraLocal.getUTCMinutes()).padStart(2, "0")}`;
    }

    const upd = await fetch(`${SUPABASE_URL}/rest/v1/nexus_cotacoes?codigo=eq.CCM`, {
      method: "PATCH", headers: sbHeaders,
      body: JSON.stringify({ ultima, varr: ultima - anterior, pct: Number(pct.toFixed(2)), previa: anterior, preco_saca_brl: ultima, mes: b3.mes, observacao, updated_at: new Date().toISOString() }),
    });
    // O histórico guarda só o fechamento oficial (nunca o preço do dia).
    await fetch(`${SUPABASE_URL}/rest/v1/nexus_cotacoes_historico?on_conflict=codigo,data`, {
      method: "POST", headers: { ...sbHeaders, Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify({ codigo: "CCM", produto: "Milho", mes: "B3", data: b3.data || new Date().toISOString().slice(0, 10), ultima: b3.ultima, preco_saca_brl: b3.ultima }),
    });
    return { codigo: "CCM", produto: "Milho", mes: b3.mes, ultima, pct, fechamento: b3.data, aoVivo: !!aoVivo, ok: upd.ok, status: upd.status };
  } catch (e) { return { codigo: "CCM", ok: false, erro: String(e) }; }
}

// Prêmio (basis) da soja: tabela diária "Prêmio Soja Paranaguá" do Notícias Agrícolas (US$/bushel por mês de
// embarque). Cada contrato de soja (Nov/26, Mar/27…) recebe o prêmio do próprio mês; mês que o site ainda
// não publicou (ele só lista uns 4 meses à frente) mantém o último valor. Substitui o prêmio digitado à mão.
const semAcento = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
export async function atualizarPremioSoja() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const sbHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" };
  try {
    const r = await fetch("https://www.noticiasagricolas.com.br/cotacoes/soja/premio-soja-paranagua-pr", { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" } });
    if (!r.ok) return { premio: true, ok: false, erro: `HTTP ${r.status}` };
    const html = await r.text();
    const tb = (html.match(/<table[^>]*class="cot-fisicas"[\s\S]*?<\/table>/g) || [])[0];
    if (!tb) return { premio: true, ok: false, erro: "não achei a tabela de prêmios" };
    const tabela = {};
    for (const m of tb.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
      const c = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(x => x[1].replace(/<[^>]+>/g, "").trim());
      if (c.length >= 2 && /^[A-Za-zçÇãÃéÉ]+\/\d{2}$/.test(c[0])) { const v = parseFloat(c[1].replace(",", ".")); if (!isNaN(v)) tabela[semAcento(c[0])] = v; }
    }
    const lista = await (await fetch(`${SUPABASE_URL}/rest/v1/nexus_cotacoes?produto=eq.Soja&select=codigo,mes`, { headers: sbHeaders })).json();
    const aplicados = [];
    for (const c of lista) {
      const ano = /^ZS[FGHJKMNQUVXZ](\d{2})/.exec(c.codigo || "");
      const premio = ano ? tabela[`${semAcento(c.mes)}/${ano[1]}`] : undefined;
      if (premio == null) continue;
      await fetch(`${SUPABASE_URL}/rest/v1/nexus_cotacoes?codigo=eq.${encodeURIComponent(c.codigo)}`, { method: "PATCH", headers: sbHeaders, body: JSON.stringify({ premio }) });
      aplicados.push({ codigo: c.codigo, mes: c.mes, premio });
      // O prêmio geral das Configurações acompanha o contrato vigente (usado no preço da praça).
      const cfg = (await (await fetch(`${SUPABASE_URL}/rest/v1/nexus_config?id=eq.1&select=soja_contrato_vigente`, { headers: sbHeaders })).json())[0];
      if (cfg && semAcento(cfg.soja_contrato_vigente) === semAcento(c.mes)) await fetch(`${SUPABASE_URL}/rest/v1/nexus_config?id=eq.1`, { method: "PATCH", headers: sbHeaders, body: JSON.stringify({ soja_premio_basis: premio }) });
    }
    return { premio: true, ok: true, aplicados, tabela };
  } catch (e) { return { premio: true, ok: false, erro: String(e) }; }
}

export async function atualizarCotacoes() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) {
    return { ok: false, erro: "SUPABASE_SERVICE_ROLE_KEY não configurada nas variáveis de ambiente do Netlify." };
  }
  const sbHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  };

  const dolar = await atualizarDolar();
  let cambio = 5.0;
  try {
    const dolarResp = await fetch(`${SUPABASE_URL}/rest/v1/nexus_dolar?id=eq.1&select=*`, { headers: sbHeaders });
    const dolarRows = await dolarResp.json();
    const d = dolarRows[0] || {};
    cambio = Number(d.ptax_auto || d.atual || d.ptax || 0) || 5.0;
  } catch (e) {
    // segue com câmbio padrão se falhar
  }

  const resultados = [];
  for (const ativo of ATIVOS) {
    try {
      const r = await fetch(`${YAHOO_BASE}${encodeURIComponent(ativo.codigo)}`, {
        headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" },
      });
      if (!r.ok) { resultados.push({ codigo: ativo.codigo, ok: false, erro: `HTTP ${r.status}` }); continue; }
      const j = await r.json();
      const meta = j?.chart?.result?.[0]?.meta;
      if (!meta || meta.regularMarketPrice == null) {
        resultados.push({ codigo: ativo.codigo, ok: false, erro: j?.chart?.error?.description || "sem dados" });
        continue;
      }
      const ultima = Number(meta.regularMarketPrice || 0);
      const anterior = Number(meta.chartPreviousClose ?? meta.previousClose ?? 0);
      const varr = ultima - anterior;
      const pct = anterior ? (varr / anterior) * 100 : 0;
      const precoSaca = (ultima / 100 / ativo.fatorKg) * 60 * cambio;

      const payload = {
        ultima,
        varr,
        pct,
        previa: anterior,
        preco_saca_brl: precoSaca,
        updated_at: new Date().toISOString(),
      };
      const upd = await fetch(`${SUPABASE_URL}/rest/v1/nexus_cotacoes?codigo=eq.${encodeURIComponent(ativo.codigo)}`, {
        method: "PATCH",
        headers: sbHeaders,
        body: JSON.stringify(payload),
      });
      await fetch(`${SUPABASE_URL}/rest/v1/nexus_cotacoes_historico?on_conflict=codigo,data`, {
        method: "POST",
        headers: { ...sbHeaders, Prefer: "resolution=merge-duplicates" },
        body: JSON.stringify({
          codigo: ativo.codigo,
          produto: ativo.produto,
          mes: ativo.mes,
          data: new Date().toISOString().slice(0, 10),
          ultima,
          preco_saca_brl: precoSaca,
        }),
      });
      resultados.push({ codigo: ativo.codigo, produto: ativo.produto, mes: ativo.mes, ultima, precoSaca: Number(precoSaca.toFixed(2)), ok: upd.ok, status: upd.status });
    } catch (e) {
      resultados.push({ codigo: ativo.codigo, ok: false, erro: String(e) });
    }
  }

  resultados.push(await atualizarMilhoB3());
  resultados.push(await atualizarSojaParanagua());
  resultados.push(await atualizarPremioSoja());
  return { ok: true, cambio, dolar, atualizadoEm: new Date().toISOString(), resultados };
}
