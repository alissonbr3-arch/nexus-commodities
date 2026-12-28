// Botão grande de tocar no lugar do player do navegador. Sem este arquivo, a página continua com o player normal.
(() => {
  const min = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const caixas = [...document.querySelectorAll(".audio")];
  caixas.forEach(caixa => {
    const som = caixa.querySelector("audio"), nome = caixa.dataset.nome;
    let total = Number(caixa.dataset.segundos) || 0;
    som.removeAttribute("controls"); som.hidden = true; som.style.display = "none";
    const corpo = document.createElement("template");
    corpo.innerHTML = `<button class="tocar" type="button"><svg class="play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.1v13.8a1 1 0 0 0 1.5.86l11.2-6.9a1 1 0 0 0 0-1.72L9.5 4.24A1 1 0 0 0 8 5.1z"/></svg><svg class="pausa" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4.4" height="14" rx="1.2"/><rect x="13.6" y="5" width="4.4" height="14" rx="1.2"/></svg></button><div><div class="nome"></div><div class="linha"><input type="range" min="0" max="1000" value="0" step="1"><span class="tempo"></span></div></div>`;
    caixa.prepend(corpo.content);
    caixa.querySelector(".nome").textContent = nome;
    const botao = caixa.querySelector(".tocar"), barra = caixa.querySelector("input"), tempo = caixa.querySelector(".tempo");
    barra.setAttribute("aria-label", "Posição do áudio " + nome);
    let arrastando = false;
    const pintar = () => {
      const t = arrastando ? barra.value / 1000 * total : som.currentTime;
      if (!arrastando) barra.value = total ? Math.round(t / total * 1000) : 0;
      barra.style.setProperty("--p", barra.value / 10 + "%");
      barra.setAttribute("aria-valuetext", `${min(t)} de ${min(total)}`);
      tempo.textContent = t > 0 ? `${min(t)} / ${min(total)}` : min(total);
      botao.setAttribute("aria-label", (som.paused ? "Tocar " : "Pausar ") + nome);
      caixa.classList.toggle("tocando", !som.paused);
    };
    const avisar = msg => { let a = caixa.querySelector(".aviso"); if (!msg) { a && a.remove(); return; } if (!a) { a = document.createElement("p"); a.className = "aviso"; a.setAttribute("role", "status"); caixa.append(a); } a.textContent = msg; };
    botao.addEventListener("click", async () => {
      if (!som.paused) { som.pause(); return; }
      caixas.forEach(c => { const outro = c.querySelector("audio"); if (outro !== som) outro.pause(); }); // um áudio por vez
      avisar("");
      if (som.error) som.load();
      try {
        await som.play();
        if ("mediaSession" in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: nome, artist: "Nexus Commodities", artwork: [{ src: "/icon-512-v3.png", sizes: "512x512", type: "image/png" }] });
      } catch (e) { if (e.name !== "AbortError") avisar("O áudio não abriu. Confira o sinal e toque de novo."); }
    });
    barra.addEventListener("input", () => { arrastando = true; pintar(); });
    barra.addEventListener("change", () => { const alvo = barra.value / 1000 * total; arrastando = false; som.currentTime = alvo; pintar(); });
    som.addEventListener("loadedmetadata", () => { if (isFinite(som.duration)) total = som.duration; pintar(); });
    ["timeupdate", "play", "pause", "seeked"].forEach(ev => som.addEventListener(ev, pintar));
    som.addEventListener("ended", () => { som.currentTime = 0; pintar(); });
    pintar();
  });
})();
