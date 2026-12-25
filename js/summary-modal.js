export function createSummaryModal({
  getActiveText,
  getMetrics,
  getWordErrorCounts,
  loadActiveText,
  speak,
  escapeHtml,
  loadHistory,
  saveHistory,
}) {
  let history = loadHistory();

  function renderHistory() {
    const element = document.getElementById("historyList");
    if (!history.length) {
      element.innerHTML =
        '<span class="text-slate-400">Aún no hay sesiones completadas.</span>';
      return;
    }

    element.innerHTML = history
      .map(
        (entry) => `
    <div class="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800">
      <span class="truncate font-medium">${escapeHtml(entry.title)}</span>
      <span class="shrink-0 ml-2 text-slate-500">${entry.wpm} WPM · ${entry.acc}% · ${entry.date}</span>
    </div>
  `,
      )
      .join("");
  }

  function showSummaryModal() {
    const metrics = getMetrics();
    const elapsedSec = metrics.startTime
      ? Math.max(
          1,
          Math.round((Date.now() - metrics.startTime) / 1000),
        )
      : 1;
    const wpm = Math.round(
      metrics.totalCorrectChars / 5 / (elapsedSec / 60),
    );
    const accuracy =
      metrics.totalTypedChars > 0
        ? Math.round(
            (metrics.totalCorrectChars / metrics.totalTypedChars) * 100,
          )
        : 100;
    const activeText = getActiveText();

    document.getElementById("summaryTitle").textContent = activeText.title;
    document.getElementById("sumWpm").textContent = wpm;
    document.getElementById("sumAcc").textContent = `${accuracy}%`;
    document.getElementById("sumTime").textContent = `${elapsedSec}s`;
    document.getElementById("sumStreak").textContent = metrics.maxStreak;

    const weakList = Object.entries(getWordErrorCounts())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12);
    const weakContainer = document.getElementById("weakWordsContainer");
    const btnPracticeWeak = document.getElementById("btnPracticeWeak");

    if (!weakList.length) {
      weakContainer.innerHTML =
        '<span class="text-xs text-emerald-600 dark:text-emerald-400 font-semibold">¡Sin errores! Dominaste todas las palabras.</span>';
      btnPracticeWeak.classList.add("hidden");
    } else {
      weakContainer.innerHTML = weakList
        .map(
          ([word, count]) => `
      <button data-speak-word="${escapeHtml(word)}" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-100 transition">
        <span>${escapeHtml(word)}</span>
        <span class="text-[10px] opacity-75">(${count})</span>
        <span>🔊</span>
      </button>
    `,
        )
        .join("");
      weakContainer
        .querySelectorAll("button[data-speak-word]")
        .forEach((button) => {
          button.addEventListener("click", () =>
            speak(button.dataset.speakWord),
          );
        });
      btnPracticeWeak.classList.remove("hidden");
      btnPracticeWeak.onclick = () => {
        document.getElementById("modalSummary").classList.add("hidden");
        const drillWords = weakList.map(([word]) => word).join(" ");
        loadActiveText({
          id: "drill-weak",
          title: "Repaso de palabras difíciles",
          level: "Refuerzo",
          english: `${drillWords}.`,
          spanish:
            "Mini sesión generada con tus palabras con más errores.",
        });
      };
    }

    history.unshift({
      title: activeText.title,
      wpm,
      acc: accuracy,
      date: new Date().toLocaleDateString("es-ES", {
        day: "2-digit",
        month: "short",
      }),
    });
    history = history.slice(0, 10);
    saveHistory(history);
    renderHistory();

    document.getElementById("modalSummary").classList.remove("hidden");
  }

  return { renderHistory, showSummaryModal };
}
