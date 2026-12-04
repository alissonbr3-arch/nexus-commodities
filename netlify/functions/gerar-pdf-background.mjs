// Gera em PDF a Confirmação de Negócio ou o Relatório de posição do produtor (as mesmas páginas
// públicas que o painel já monta: confirmacao-publica e relatorio-mensal-publico), abrindo a
// página num Chrome sem tela e "imprimindo" em PDF, e manda o arquivo no WhatsApp pela Z-API.
// Chamada pela assistente do WhatsApp (assistente-whatsapp-background) com o segredo do webhook.
// Background (até 15 min) porque o Chrome leva alguns segundos pra abrir.
// O @sparticuz/chromium escolhe as bibliotecas do sistema pela versão do Node que a AWS informa:
// Node 18 = Amazon Linux 2 (pacote al2), Node 20/22 = Amazon Linux 2023 (pacote al2023). A Netlify
// já rodou esta function nos dois sistemas (e em Node 24, que o pacote não reconhece), e cada vez que
// mudou o Chrome parou de abrir ("libnspr4.so" / "GLIBC_2.34 not found"). Então olhamos o sistema de
// verdade (/etc/os-release) e informamos ao pacote a versão que combina, ANTES de carregá-lo (por isso
// os imports são dinâmicos).
import { existsSync, rmSync, readFileSync } from "node:fs";

// No servidor (Linux da Netlify/AWS); no Mac, em teste local, não mexe em nada.
const NO_SERVIDOR = process.platform === "linux";
let AL2023 = true;
try { AL2023 = /VERSION_ID="?2023/.test(readFileSync("/etc/os-release", "utf8")); } catch {}
const LIBS = AL2023 ? "/tmp/al2023/lib" : "/tmp/al2/lib";
const LIB_TESTE = LIBS + "/libnss3.so";
let libs;
async function carregarChromium() {
  if (libs) return libs;
  console.log("runtime:", process.env.AWS_EXECUTION_ENV || "-", process.version, AL2023 ? "AL2023" : "AL2");
  if (NO_SERVIDOR) {
    const v = AL2023 ? "nodejs22.x" : "nodejs18.x";
    process.env.AWS_EXECUTION_ENV = "AWS_Lambda_" + v;
    process.env.AWS_LAMBDA_JS_RUNTIME = v;
  }
  const [{ default: chromium }, { default: puppeteer }] = await Promise.all([import("@sparticuz/chromium"), import("puppeteer-core")]);
  return (libs = { chromium, puppeteer });
}

const BASE = "https://painel.nexuscommoditiesms.com.br/.netlify/functions";

function telefoneEnvio(t) {
  const d = String(t || "").replace(/\D/g, "");
  return d.length === 12 && d.startsWith("55") && /[6-9]/.test(d[4]) ? d.slice(0, 4) + "9" + d.slice(4) : d;
}
async function zapi(caminho, corpo) {
  const { ZAPI_INSTANCE_ID, ZAPI_TOKEN, ZAPI_CLIENT_TOKEN } = process.env;
  const r = await fetch(`https://api.z-api.io/instances/${ZAPI_INSTANCE_ID}/token/${ZAPI_TOKEN}/${caminho}`, {
    method: "POST", headers: { "Content-Type": "application/json", "Client-Token": ZAPI_CLIENT_TOKEN }, body: JSON.stringify(corpo),
  }).catch(e => ({ ok: false, status: 0, text: async () => String(e) }));
  const txt = await r.text();
  console.log("Z-API", caminho, corpo.phone, r.status, txt.slice(0, 200));
  return r.ok && !/error/i.test(txt);
}
async function enviar(telefone, caminho, corpo) {
  for (const phone of [...new Set([telefone, telefoneEnvio(telefone)])]) if (await zapi(caminho, { ...corpo, phone })) return true;
  return false;
}

// "origem" é a URL da página ou { html } com a página já montada.
// O pacote só descompacta tudo na 1ª vez: se /tmp/chromium já existe ele pula, inclusive as
// bibliotecas (/tmp/al2023/lib). Se uma execução anterior foi cortada no meio, fica o Chrome sem
// as bibliotecas e TODA chamada seguinte nessa máquina falha com "libnspr4.so". Por isso: confere
// as bibliotecas, apaga e descompacta de novo quando faltam, e tenta abrir uma segunda vez.
function limparTmp() {
  for (const d of ["/tmp/chromium", "/tmp/al2023", "/tmp/al2"]) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
}
async function abrirChrome() {
  const { chromium, puppeteer } = await carregarChromium();
  if (NO_SERVIDOR) {
    if (existsSync("/tmp/chromium") && !existsSync(LIB_TESTE)) { console.log("Chrome sem bibliotecas: descompactando de novo"); limparTmp(); }
    const ld = process.env.LD_LIBRARY_PATH || "";
    if (!ld.split(":").includes(LIBS)) process.env.LD_LIBRARY_PATH = ld ? `${LIBS}:${ld}` : LIBS;
    process.env.FONTCONFIG_PATH ??= "/tmp/fonts";
  }
  const abrir = async () => puppeteer.launch({
    args: chromium.args, defaultViewport: { width: 1240, height: 1754 },
    executablePath: await chromium.executablePath(), headless: true, env: { ...process.env },
  });
  try { return await abrir(); }
  catch (e) {
    console.log("Chrome não abriu, limpando e tentando de novo:", String(e.message || e).slice(0, 200));
    limparTmp();
    return await abrir();
  }
}

export async function gerarPdf(origem, margem = "0") {
  const browser = await abrirChrome();
  try {
    const page = await browser.newPage();
    // As páginas chamam window.print() ao abrir — no Chrome sem tela isso só atrapalha.
    await page.evaluateOnNewDocument(() => { window.print = () => {}; });
    if (typeof origem === "object" && origem.html != null) {
      await page.setContent(origem.html, { waitUntil: "networkidle0", timeout: 45000 });
    } else {
      const resp = await page.goto(origem, { waitUntil: "networkidle0", timeout: 45000 });
      if (!resp || resp.status() >= 400) {
        const msg = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
        throw new Error(msg.trim().slice(0, 200) || `página respondeu ${resp?.status()}`);
      }
    }
    // A Confirmação tem largura fixa de 800px (maior que a área útil do A4): no PDF ela ocupa a largura da folha.
    await page.addStyleTag({ content: "body{max-width:none!important;margin:0!important;padding:0 4px!important;box-sizing:border-box}" });
    return Buffer.from(await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true, margin: { top: margem, bottom: margem, left: margem, right: margem } }));
  } finally {
    await browser.close().catch(() => {});
  }
}

export default async (req) => {
  let p;
  try { p = await req.json(); } catch { return; }
  if (!process.env.WHATSAPP_WEBHOOK_SECRET || p.segredo !== process.env.WHATSAPP_WEBHOOK_SECRET) { console.log("gerar-pdf: segredo inválido"); return; }
  const url = p.tipo === "confirmacao" ? `${BASE}/confirmacao-publica?id=${encodeURIComponent(p.id)}`
    : p.tipo === "relatorio" ? `${BASE}/relatorio-mensal-publico?${p.grupo ? "grupo=" + encodeURIComponent(p.grupo) : "id=" + encodeURIComponent(p.id)}`
    : null;
  if (!url || !p.telefone) return;
  try {
    // A Confirmação não define margem de página; o Relatório já vem com a sua.
    const pdf = await gerarPdf(url, p.tipo === "confirmacao" ? "12mm" : "0");
    const nome = String(p.nome_arquivo || (p.tipo === "confirmacao" ? "Confirmação" : "Relatório")).replace(/[\/\\:*?"<>|]/g, "-").trim();
    const ok = await enviar(p.telefone, "send-document/pdf", {
      document: `data:application/pdf;base64,${pdf.toString("base64")}`,
      fileName: nome, caption: p.legenda || "",
    });
    if (!ok) await enviar(p.telefone, "send-text", { message: `⚠️ Gerei o PDF (${nome}), mas o WhatsApp não aceitou o arquivo. Tenta de novo daqui a pouco.` });
  } catch (e) {
    console.log("gerar-pdf erro:", e);
    await enviar(p.telefone, "send-text", { message: `⚠️ Não consegui gerar o PDF: ${e.message}` });
  }
};
