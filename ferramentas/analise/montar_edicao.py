#!/usr/bin/env python3
"""Põe uma edição da análise da semana dentro do app.

Uso (na raiz do repositório):  python3 ferramentas/analise/montar_edicao.py /caminho/AAAA-MM-DD

Lê a pasta da edição (dados.json, legenda-whatsapp.txt e os arquivos prontos) e cria analise/AAAA-MM-DD/ com a página, os
áudios, o cartão e os PDFs. Também atualiza analise/edicoes.json, que a tela "Enviar preços" lê. Mexe só na pasta analise/.
Aceita um ou dois PDFs. Rodar de novo na mesma edição refaz a página. Precisa de Pillow; usa ffprobe se existir.
"""
import datetime, glob, html, json, os, re, shutil, subprocess, sys
from PIL import Image, ImageDraw, ImageFont

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.dirname(os.path.dirname(AQUI))
SITE = "https://painel.nexuscommoditiesms.com.br"
MESES = "janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro".split()
# tipo, começo do nome do arquivo de origem, nome no site, nome que o produtor vê, extensão
PECAS = [
    ("audio-mercado", "Mercado", "mercado.mp3", "Mercado em 1 minuto", "mp3"),
    ("audio-clima", "Clima", "clima.mp3", "Clima em 1 minuto", "mp3"),
    ("cartao", "Cartao", "cartao.jpg", "Cartão da semana", "png"),
    ("pdf-analise", "Analise", "analise.pdf", "Análise da semana", "pdf"),
    ("pdf-morning", "Morning", "morning-call.pdf", "Morning call da semana", "pdf"),
]


def parar(msg):
    sys.exit("PAROU: " + msg)


def segundos(caminho):
    try:
        r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", caminho], capture_output=True, text=True, check=True)
        return round(float(r.stdout), 1)
    except (OSError, ValueError, subprocess.CalledProcessError):
        return 60


def paginas_pdf(caminho):
    with open(caminho, "rb") as f:
        return len(re.findall(rb"/Type\s*/Page\b", f.read()))


def capa(destino, titulo, data_curta):
    """Imagem que o WhatsApp mostra junto do link (1200 x 630)."""
    im = Image.new("RGB", (1200, 630), "#0e0d0b")
    d = ImageDraw.Draw(im)
    logo = Image.open(os.path.join(RAIZ, "analise/base/logo.webp")).convert("RGBA")
    logo = logo.resize((230, round(230 * logo.height / logo.width)), Image.LANCZOS)
    im.paste(logo, (64, 52), logo)
    fonte = lambda nome, t: ImageFont.truetype(os.path.join(AQUI, nome), t)
    d.text((1136, 100), "Análise da semana", font=fonte("Inter-SemiBold.ttf", 40), fill="#f0d36a", anchor="ra")
    d.text((1136, 156), data_curta, font=fonte("Inter-SemiBold.ttf", 34), fill="#b8b1a0", anchor="ra")
    t = 104
    while t > 40 and max(d.textlength(l, font=fonte("InterDisplay-Black.ttf", t)) for l in titulo) > 1072:
        t -= 2
    y = 440 - (len(titulo) - 1) * t * 0.55
    for i, l in enumerate(titulo):
        d.text((64, y + i * t * 1.12), l, font=fonte("InterDisplay-Black.ttf", t), fill="#f6f4ee" if i == 0 else "#f0d36a", anchor="lm")
    d.rectangle((0, 618, 1200, 630), fill="#d9ab34")
    im.save(destino, quality=86, optimize=True)


def pagina(e, larg, alt):
    x = html.escape
    base = f"/analise/{e['data']}"
    por = {a["tipo"]: a for a in e["arquivos"]}
    tit = " ".join(e["titulo"])
    mb = lambda b: f"{b / 1048576:.1f}".replace(".", ",") + " MB"
    audios = "".join(f'<div class="audio" data-nome="{x(a["nome"])}" data-segundos="{a["segundos"]}"><audio controls preload="none" src="{base}/{a["arquivo"]}" title="{x(a["nome"])}"></audio></div>\n' for t, a in por.items() if t.startswith("audio"))
    pdfs = "".join(f'<a class="pdf" href="{base}/{a["arquivo"]}"><span><b>{x(a["nome"])}</b><small>PDF, {a["paginas"]} {"página" if a["paginas"] == 1 else "páginas"}, {mb(a["bytes"])}</small></span><span class="abrir">Abrir</span></a>\n' for t, a in por.items() if t.startswith("pdf"))
    ano, mes, dia = e["data"].split("-")
    descr = "Ouça o mercado e o clima em 1 minuto e veja os detalhes no PDF." if audios else "Soja e milho: mercado, clima e a conta da semana."
    partes = [f'<h2>Ouça em 1 minuto</h2>\n{audios}' if audios else "",
              f'<h2>A semana numa imagem</h2>\n<a class="cartao" href="{base}/cartao.jpg"><img src="{base}/cartao.jpg" width="{larg}" height="{alt}" loading="lazy" alt="Cartão da semana: {x(tit)} Os mesmos números estão no PDF."></a>\n' if "cartao" in por else "",
              f'<h2>Os detalhes e as fontes</h2>\n{pdfs}' if pdfs else ""]
    voz = "<p>Os áudios são narrados por voz de inteligência artificial.</p>\n" if audios else ""
    return f"""<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{x(tit)} | Análise da semana Nexus</title>
<meta name="robots" content="noindex, nofollow">
<meta name="description" content="{x(descr)}">
<meta name="theme-color" content="#0e0d0b">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Nexus Commodities">
<meta property="og:title" content="{x(tit)}">
<meta property="og:description" content="{x(descr)}">
<meta property="og:url" content="{SITE}{base}">
<meta property="og:image" content="{SITE}{base}/capa.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<link rel="icon" href="/icon-192-v3.png">
<link rel="stylesheet" href="/analise/base/estilo.css">
</head>
<body>
<main>
<header class="topo"><img src="/analise/base/logo.webp" width="{LOGO[0]}" height="{LOGO[1]}" alt="Nexus Commodities"><p><b>Análise da semana</b><time datetime="{e['data']}">{int(dia)} de {MESES[int(mes) - 1]} de {ano}</time></p></header>
<h1>{"".join(f"<span>{x(l)}</span> " for l in e["titulo"]).strip()}</h1>
{"".join(partes)}<footer class="rodape">
{voz}<p>Os preços são de referência, na data indicada em cada um. Não são oferta de compra: confirme o do dia com o seu corretor.</p>
<p>Nexus Commodities, São Gabriel do Oeste, MS</p>
</footer>
</main>
<script src="/analise/base/tocar.js" defer></script>
</body>
</html>
"""


LOGO = Image.open(os.path.join(RAIZ, "analise/base/logo.webp")).size


def main():
    if len(sys.argv) != 2:
        parar("diga a pasta da edição.")
    origem = os.path.abspath(sys.argv[1])
    with open(os.path.join(origem, "dados.json"), encoding="utf-8") as f:
        dados = json.load(f)
    data = dados["data"]
    if data != os.path.basename(origem):
        parar(f"a pasta é {os.path.basename(origem)}, mas o dados.json diz {data}.")
    try:
        datetime.date.fromisoformat(data)
    except ValueError:
        parar(f"data inválida: {data}.")
    if data > (datetime.date.today() + datetime.timedelta(days=1)).isoformat():
        parar(f"a edição {data} está no futuro.")
    titulo = [t.strip() for t in dados["titulo"] if t.strip()]
    if not titulo:
        parar("dados.json sem título.")
    with open(os.path.join(origem, "legenda-whatsapp.txt"), encoding="utf-8") as f:
        pontos = [l.strip()[2:].strip() for l in f if re.match(r"\s*[-•] ", l)]
    if not pontos:
        parar("legenda-whatsapp.txt sem linhas começando com tracinho.")

    achados = []
    for tipo, comeco, nome_site, nome, ext in PECAS:
        l = [c for c in glob.glob(os.path.join(glob.escape(origem), "*." + ext)) if os.path.basename(c).lower().startswith(comeco.lower())]
        if len(l) > 1:
            parar(f"mais de um arquivo de {nome}: {[os.path.basename(c) for c in l]}.")
        if l and os.path.getsize(l[0]) == 0:
            parar(f"arquivo vazio: {os.path.basename(l[0])}.")
        if l:
            achados.append((tipo, l[0], nome_site, nome))
        else:
            print(f"aviso: edição sem {nome}")
    if not any(t.startswith("pdf") or t == "cartao" for t, *_ in achados):
        parar("sem cartão e sem PDF não há o que publicar.")

    destino = os.path.join(RAIZ, "analise", data)
    os.makedirs(destino, exist_ok=True)
    for nome in ["index.html", "capa.jpg"] + [p[2] for p in PECAS]:  # refaz sem deixar peça antiga para trás
        if os.path.exists(os.path.join(destino, nome)):
            os.remove(os.path.join(destino, nome))
    arquivos, larg, alt = [], 0, 0
    for tipo, caminho, nome_site, nome in achados:
        alvo = os.path.join(destino, nome_site)
        if tipo == "cartao":
            im = Image.open(caminho).convert("RGB")
            larg, alt = im.size
            im.save(alvo, quality=88, optimize=True, progressive=True)
        else:
            shutil.copyfile(caminho, alvo)
        a = {"tipo": tipo, "nome": nome, "arquivo": nome_site, "salvarComo": os.path.splitext(os.path.basename(caminho))[0] + os.path.splitext(nome_site)[1], "bytes": os.path.getsize(alvo)}
        if tipo.startswith("audio"):
            a["segundos"] = segundos(alvo)
        if tipo.startswith("pdf"):
            a["paginas"] = paginas_pdf(alvo) or 1
        arquivos.append(a)
    capa(os.path.join(destino, "capa.jpg"), titulo, dados["data_curta"])
    edicao = {"data": data, "titulo": titulo, "pontos": pontos[:3], "arquivos": arquivos}  # três pontos: a mensagem fica curta
    with open(os.path.join(destino, "index.html"), "w", encoding="utf-8") as f:
        f.write(pagina(edicao, larg, alt))

    lista = os.path.join(RAIZ, "analise", "edicoes.json")
    outras = []
    if os.path.exists(lista):
        with open(lista, encoding="utf-8") as f:
            outras = [e for e in json.load(f) if e["data"] != data]
    todas = sorted([edicao] + outras, key=lambda e: e["data"], reverse=True)[:12]
    with open(lista, "w", encoding="utf-8") as f:
        json.dump(todas, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"pronto: {SITE}/analise/{data}")
    print(f"peças: {', '.join(a['arquivo'] for a in arquivos)}")


if __name__ == "__main__":
    main()
