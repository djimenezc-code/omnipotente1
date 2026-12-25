export function createPlayback({
  getSentences,
  getSentenceIndex,
  getRate,
  speak,
  hideSpeakingBadge,
}) {
  let isPlayingAll = false;
  let shadowTimerInterval = null;

  function stopShadowTimer() {
    if (shadowTimerInterval) {
      clearInterval(shadowTimerInterval);
      shadowTimerInterval = null;
    }
    document.getElementById("shadowTimerBar").style.width = "0%";
  }

  function startShadowCycle(rateOverride) {
    stopShadowTimer();
    const pauseSec =
      Number(document.getElementById("shadowPauseSec").value) || 5;
    const status = document.getElementById("shadowStatusText");
    const bar = document.getElementById("shadowTimerBar");
    status.textContent = "Escucha la oración con atención...";

    speak(getSentences()[getSentenceIndex()], {
      rate: rateOverride || getRate(),
      badge: "Escucha y prepárate...",
      onend: () => {
        status.textContent = "¡Ahora repite en voz alta!";
        const start = Date.now();
        const totalMs = pauseSec * 1000;
        shadowTimerInterval = setInterval(() => {
          const elapsed = Date.now() - start;
          const pct = Math.min(100, (elapsed / totalMs) * 100);
          bar.style.width = `${pct}%`;
          if (elapsed >= totalMs) {
            stopShadowTimer();
            status.textContent =
              "¡Bien! Repite otra vez o avanza a la siguiente oración.";
          }
        }, 80);
      },
    });
  }

  function stopPlayAll() {
    isPlayingAll = false;
    document.getElementById("labelPlayAll").textContent =
      "Escuchar texto";
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    hideSpeakingBadge();
  }

  function togglePlayAll() {
    if (isPlayingAll) {
      stopPlayAll();
      return;
    }
    isPlayingAll = true;
    document.getElementById("labelPlayAll").textContent = "Detener audio";
    const fullText = getSentences().join(" ");
    speak(fullText, {
      badge: "Leyendo texto completo...",
      onend: () => stopPlayAll(),
    });
  }

  return { stopShadowTimer, startShadowCycle, stopPlayAll, togglePlayAll };
}
