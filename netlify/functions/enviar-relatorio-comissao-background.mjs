// Manda o Relatório de Comissões em PDF por e-mail (Resend) a cada comprador: o painel monta o
// HTML de cada um (só as comissões pagas por aquele comprador) e aqui ele vira PDF no Chrome sem
// tela e vai pros e-mails do cadastro (principal + extras), com cópia oculta pra Nexus.
// Background porque o Chrome leva alguns segundos por relatório. Cada envio entra no nexus_email_log.
import { gerarPdf } from "./gerar-pdf-background.mjs";

const SUPABASE_URL = "https://ixvdltjiswgcyxikxskr.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Iml4dmRsdGppc3dnY3l4aWt4c2tyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU4ODcwNjUsImV4cCI6MjEwMTQ2MzA2NX0.SAIWIRMvdtevY-y1C-5Zlxas5NLuALLPj-ot2q_xP3E";
const FROM_EMAIL = "Nexus Commodities <contratos@nexuscommoditiesms.com.br>";
const BCC_NEXUS = "nexuscommodities@terra.com.br";
const ASSINATURA_EMAIL_HTML = `
  <table style="margin-top:24px;padding-top:16px;border-top:1px solid #ddd;font-family:Arial,Helvetica,sans-serif">
    <tr>
      <td style="padding-right:12px"><img src="https://painel.nexuscommoditiesms.com.br/logo-nexus.png" alt="Nexus Commodities" width="48" height="48" style="display:block"></td>
      <td style="font-size:12px;color:#555;line-height:1.5">
        <strong style="color:#111;font-size:13px">Nexus Commodities</strong><br>
        (67) 99130-9516<br>
        São Gabriel do Oeste - MS
      </td>
    </tr>
  </table>`;
const fmtMoney = v => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export default async (req) => {
  let p;
  try { p = await req.json(); } catch { return; }
  const { access_token, relatorios, teste } = p || {};
  if (!access_token || !Array.isArray(relatorios) || !relatorios.length) return;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY, resendKey = process.env.RESEND_API_KEY;
  const adminHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

  const userResp = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${access_token}` } });
  if (!userResp.ok) { console.log("relatorio-comissao: sessão inválida"); return; }
  const caller = await userResp.json();
  const staff = await fetch(`${SUPABASE_URL}/rest/v1/nexus_equipe?user_id=eq.${caller.id}&select=user_id`, { headers: adminHeaders }).then(r => r.json());
  if (!Array.isArray(staff) || !staff.length) { console.log("relatorio-comissao: não é da equipe"); return; }

  for (const r of relatorios.slice(0, 50)) {
    if (!/^[0-9a-f-]{36}$/i.test(r.cliente_id || "") || !r.html) continue;
    const cad = (await fetch(`${SUPABASE_URL}/rest/v1/nexus_cadastros?id=eq.${r.cliente_id}&select=id,nome,email,emails_extra`, { headers: adminHeaders }).then(x => x.json()))[0];
    const doCadastro = [...new Set([cad?.email, ...(cad?.emails_extra || [])].filter(Boolean))];
    // Teste: vai só pra caixa da Nexus, o comprador não recebe.
    const destinatarios = teste ? [BCC_NEXUS] : doCadastro;
    let sucesso = false, erro = null;
    try {
      if (!cad) throw new Error("Comprador não encontrado.");
      if (!doCadastro.length) throw new Error("Comprador sem e-mail cadastrado.");
      if (!resendKey) throw new Error("RESEND_API_KEY não configurada.");
      const pdf = await gerarPdf({ html: r.html }, "10mm");
      const hoje = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Campo_Grande" });
      const nomeArquivo = `Relatório de Comissões - ${cad.nome} - ${hoje.replace(/\//g, "-")}.pdf`.replace(/[\\/:*?"<>|]/g, "-");
      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: FROM_EMAIL, to: destinatarios, ...(teste ? {} : { bcc: BCC_NEXUS }),
          subject: `${teste ? "[TESTE] " : ""}Relatório de Comissões — ${cad.nome} — Nexus Commodities`,
          html: `${teste ? `<p><b>[TESTE — só para a Nexus; iria para: ${doCadastro.join(", ")}]</b></p>` : ""}<p>Olá,</p><p>Segue em anexo o relatório das comissões de corretagem referentes aos negócios intermediados pela Nexus Commodities${r.qtd ? ` (${r.qtd} lançamento${r.qtd === 1 ? "" : "s"}, total de ${fmtMoney(r.total)})` : ""}.</p><p>Qualquer dúvida, fale com seu corretor.</p>${ASSINATURA_EMAIL_HTML}`,
          attachments: [{ filename: nomeArquivo, content: pdf.toString("base64") }],
        }),
      });
      const j = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(j.message || JSON.stringify(j));
      sucesso = true;
    } catch (e) {
      erro = String(e.message || e);
      console.log("relatorio-comissao erro:", cad?.nome, erro);
    }
    await fetch(`${SUPABASE_URL}/rest/v1/nexus_email_log`, {
      method: "POST",
      headers: { ...adminHeaders, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        negocio_id: (r.negocio_ids || [])[0] || null, tipo: "Relatório de Comissões",
        destinatarios: (teste ? `TESTE → ${BCC_NEXUS}` : [...destinatarios, `${BCC_NEXUS} (cópia)`].join(", ")) || "—",
        enviado_por: caller.id, sucesso, erro,
      }),
    }).catch(() => {});
  }
};
