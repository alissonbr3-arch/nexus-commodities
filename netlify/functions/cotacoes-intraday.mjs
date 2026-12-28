// Preço do dia (atraso de ~15 min) e curva intradiária de Soja/Milho CBOT, Brent e dólar, pro slide "Chicago ao vivo"
// e pro alerta de movimento da TV. Só leitura de dados públicos do Yahoo Finance — sem login, sem chave.
const ATIVOS = [
  { codigo: "ZSX26.CBT", nome: "Soja Nov/26", grupo: "Soja" }, // fica só pro NexusConsult (linha de Novembro); o cartão do Mercado ao vivo agora é Jan/27
  { codigo: "ZSH27.CBT", nome: "Soja Mar/27", grupo: "Soja" }, // contrato vigente desde 21/12/26 (Janeiro saiu)
  { codigo: "ZSK27.CBT", nome: "Soja Mai/27", grupo: "Soja" }, // contrato futuro
  { codigo: "ZC=F", nome: "Milho CBOT", grupo: "Milho" },
  { codigo: "BZ=F", nome: "Petróleo Brent", grupo: "Brent" },
  { codigo: "BRL=X", nome: "Dólar", grupo: "Dólar" },
];

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=180" },
  });
}

import { pregaoB3Aberto, proximosMilhoB3TradingView } from "./_cotacoes-lib.mjs";

// Milho B3: os dois próximos vencimentos, pulando o que vence no mês corrente (em novembro/26 = Janeiro e Março;
// o de Novembro sai do quadro no próprio mês do vencimento). Fechamentos e histórico vêm do Notícias
// Agrícolas (fonte B3); com o pregão aberto e o fechamento de hoje ainda sem sair, o preço do dia vem do
// scanner público do TradingView (atraso de ~15 min). Se a fonte do preço do dia falhar, fica o fechamento.
const MES_ABREV = { janeiro: "Jan", fevereiro: "Fev", marco: "Mar", abril: "Abr", maio: "Mai", junho: "Jun", julho: "Jul", agosto: "Ago", setembro: "Set", outubro: "Out", novembro: "Nov", dezembro: "Dez" };
const LETRA_MES = { janeiro: "F", marco: "H", maio: "K", julho: "N", setembro: "U", novembro: "X" };
const semAcento = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const num = t => Number(String(t).replace(/\./g, "").replace(",", "."));
async function milhoB3() {
  const r = await fetch("https://www.noticiasagricolas.com.br/cotacoes/milho/milho-b3-prego-regular", { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" } });
  if (!r.ok) return [];
  const html = await r.text();
  // cada tabela vem logo depois do "Fechamento: dd/mm/aaaa" do seu dia, do mais recente pro mais antigo
  const dias = [...html.matchAll(/Fechamento:\s*(\d{2})\/(\d{2})\/(\d{4})([\s\S]*?<table[^>]*class="cot-fisicas"[\s\S]*?<\/table>)/g)].map(m => {
    const linhas = [...m[4].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(x => [...x[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => c[1].replace(/<[^>]+>/g, "").trim())).filter(c => c.length >= 3 && /^[A-Za-zçÇ]+\/\d{4}$/.test(c[0]));
    return { data: `${m[3]}-${m[2]}-${m[1]}`, linhas };
  }).filter(d => d.linhas.length);
  if (!dias.length) return [];
  const ultimo = dias[0], aberto = pregaoB3Aberto({ data: ultimo.data });
  const MES_NUM = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
  const agoraBR = new Date(Date.now() - 4 * 3600 * 1000), mesAtual = agoraBR.getUTCFullYear() * 12 + agoraBR.getUTCMonth() + 1;
  const vence = l => { const [mes, ano] = l[0].split("/"); return Number(ano) * 12 + (MES_NUM[semAcento(mes)] || 0); };
  const proximos = ultimo.linhas.filter(l => vence(l) > mesAtual);
  const alvos = (proximos.length >= 2 ? proximos : ultimo.linhas).slice(0, 2).map(l => { const [mes, ano] = l[0].split("/"); return { rotulo: l[0], chave: semAcento(mes), ano: ano.slice(2), fechamento: num(l[1]), pct: num(l[2]) }; });
  // preço do dia dos dois contratos numa chamada só
  let vivo = {};
  if (aberto) {
    try {
      const tickers = alvos.filter(a => LETRA_MES[a.chave]).map(a => `BMFBOVESPA:CCM${LETRA_MES[a.chave]}20${a.ano}`);
      const j = await (await fetch("https://scanner.tradingview.com/futures/scan", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" }, body: JSON.stringify({ symbols: { tickers }, columns: ["close", "update_mode"] }) })).json();
      (j.data || []).forEach(d => { const [close, modo] = d.d || []; if (close > 0 && /delayed|streaming/.test(String(modo))) vivo[d.s.split(":")[1]] = Number(close); });
    } catch {}
  }
  const local = new Date(Date.now() - 4 * 3600 * 1000), hora = `${String(local.getUTCHours()).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`;
  return alvos.map((a, k) => {
    const nome = `Milho B3 ${MES_ABREV[a.chave] || a.rotulo.split("/")[0]}/${a.ano}`;
    const preco = vivo[`CCM${LETRA_MES[a.chave]}20${a.ano}`] || null;
    const serie = dias.slice(0, 12).reverse().map(d => { const l = d.linhas.find(x => semAcento(x[0]) === semAcento(a.rotulo)); return l ? { rotulo: `${d.data.slice(8)}/${d.data.slice(5, 7)}`, v: num(l[1]) } : null; }).filter(Boolean);
    const atual = preco || a.fechamento;
    return { codigo: "CCM-" + (k + 1), nome, grupo: "B3", preco: atual, anterior: preco ? a.fechamento : a.fechamento / (1 + a.pct / 100), variacao: preco ? preco - a.fechamento : a.fechamento - a.fechamento / (1 + a.pct / 100), pct: preco ? (preco / a.fechamento - 1) * 100 : a.pct, horario: preco ? Math.floor(Date.now() / 1000) : null, serie, fechamentos: true,
      obs: preco ? `Preço do dia · atraso de 15 min · ${hora} · ref. fechamento anterior` : `Fechamento de ${ultimo.data.slice(8)}/${ultimo.data.slice(5, 7)}` };
  });
}

// Reserva: o Notícias Agrícolas recusa os servidores do Netlify desde 12/11/2026. Aí os dois vencimentos vêm do
// TradingView e da consulta da B3, com a variação contra o ajuste anterior. O primeiro é o mesmo contrato do card CCM, então o
// preço de São Gabriel do NexusConsult e o do resto do painel usam o mesmo vencimento.
const LOCAL = seg => new Date(seg * 1000 - 4 * 3600 * 1000).toISOString(); // Campo Grande = UTC-4
async function historicoCCM(contrato, hoje, aberto) {
  // O histórico guarda só o vencimento da vez. Ele troca por volta do dia 15 (até 17, se cair no fim de semana), então
  // vale para este contrato o que é posterior ao vencimento do anterior, dois meses antes.
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY, base = "https://ixvdltjiswgcyxikxskr.supabase.co";
  if (!chave) return [];
  const troca = new Date(Date.UTC(contrato.ano, contrato.mesNum - 3, 17)).toISOString().slice(0, 10);
  const r = await fetch(`${base}/rest/v1/nexus_cotacoes_historico?codigo=eq.CCM&data=gt.${troca}&data=${aberto ? "lt" : "lte"}.${hoje}&select=data,ultima&order=data.desc&limit=20`, { headers: { apikey: chave, Authorization: `Bearer ${chave}` } });
  if (!r.ok) return [];
  const linhas = (await r.json()).reverse().map(l => ({ data: String(l.data), v: Number(l.ultima) })).filter(l => l.v > 0);
  // dia sem pregão (feriado) fica gravado com o mesmo preço da véspera: não vira ponto do gráfico
  return linhas.filter((l, i) => !i || l.v !== linhas[i - 1].v).slice(-12).map(l => ({ rotulo: `${l.data.slice(8, 10)}/${l.data.slice(5, 7)}`, v: l.v }));
}
export async function milhoB3Reserva(agora = new Date()) {
  const contratos = await proximosMilhoB3TradingView(2, agora);
  if (!contratos.length) return [];
  const local = LOCAL(agora.getTime() / 1000), hoje = local.slice(0, 10), hora = local.slice(11, 16);
  const aberto = pregaoB3Aberto({ data: "0000-00-00" }, agora);
  const serie1 = await historicoCCM(contratos[0], hoje, aberto).catch(() => []);
  return contratos.map((c, k) => {
    const dia = c.horario ? LOCAL(c.horario).slice(0, 10) : null, ddmm = dia && `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
    const obs = !dia ? (aberto ? `Último preço · atraso de 15 min · ${hora}` : "Último preço do pregão")
      : dia === hoje && aberto ? `Preço do dia · atraso de 15 min · ${hora} · ref. ${c.ajuste ? "ajuste" : "fechamento"} anterior` : `Último preço de ${ddmm}`;
    return { codigo: "CCM-" + (k + 1), nome: `Milho B3 ${c.mes}/${String(c.ano).slice(2)}`, grupo: "B3", preco: c.ultima, anterior: c.anterior, variacao: c.ultima - c.anterior,
      pct: c.anterior ? (c.ultima / c.anterior - 1) * 100 : 0, horario: c.horario, serie: k ? [] : serie1, fechamentos: true, obs };
  });
}

export default async () => {
  const respostas = await Promise.allSettled(ATIVOS.map(async a => {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(a.codigo)}?interval=5m&range=1d`, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" },
    });
    if (!r.ok) throw new Error(`${a.codigo}: HTTP ${r.status}`);
    const res = (await r.json())?.chart?.result?.[0];
    const meta = res?.meta;
    if (!meta || meta.regularMarketPrice == null) throw new Error(`${a.codigo}: sem dados`);
    const ts = res.timestamp || [], fechos = res.indicators?.quote?.[0]?.close || [];
    const serie = ts.map((t, i) => ({ t, v: fechos[i] })).filter(p => p.v != null).map(p => ({ t: p.t, v: Number(p.v) }));
    const preco = Number(meta.regularMarketPrice), anterior = Number(meta.chartPreviousClose ?? meta.previousClose ?? 0);
    return { ...a, preco, anterior, variacao: anterior ? preco - anterior : 0, pct: anterior ? ((preco - anterior) / anterior) * 100 : 0, horario: meta.regularMarketTime || null, serie };
  }));
  const itens = respostas.filter(r => r.status === "fulfilled").map(r => r.value);
  let b3 = await milhoB3().catch(() => []);
  if (!b3.length) b3 = await milhoB3Reserva().catch(() => []);
  itens.push(...b3);
  if (!itens.length) return json({ ok: false, erro: "Nenhuma cotação respondeu." }, 502);
  return json({ ok: true, itens, atualizado_em: new Date().toISOString() });
};
