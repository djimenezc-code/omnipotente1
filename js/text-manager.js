export function createTextManager({
  getTexts,
  setTexts,
  getActiveText,
  loadActiveText,
  saveTexts,
  escapeHtml,
}) {
  function renderSavedTextsList() {
    const texts = getTexts();
    const activeText = getActiveText();
    const list = document.getElementById("savedTextsList");
    list.innerHTML = texts
      .map(
        (t) => `
    <div class="p-3 rounded-2xl border ${t.id === activeText.id ? "border-blue-500 bg-blue-50/50 dark:bg-blue-950/30" : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/40"} flex flex-col gap-1.5">
      <div class="flex items-center justify-between gap-2">
        <div class="min-w-0">
          <span class="font-bold text-sm truncate block">${escapeHtml(t.title)}</span>
          <span class="text-[11px] text-slate-500 dark:text-slate-400">${escapeHtml(t.level || "Personal")}</span>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button data-select="${t.id}" class="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700">Usar</button>
          <button data-edit="${t.id}" class="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700">Editar</button>
          <button data-del="${t.id}" class="px-2 py-1 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40">×</button>
        </div>
      </div>
    </div>
  `,
      )
      .join("");

    list.querySelectorAll("button[data-select]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = getTexts().find((t) => t.id === btn.dataset.select);
        if (found) {
          loadActiveText(found);
          document.getElementById("modalTexts").classList.add("hidden");
        }
      });
    });
    list.querySelectorAll("button[data-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = getTexts().find((t) => t.id === btn.dataset.edit);
        if (found) {
          document.getElementById("editTextId").value = found.id;
          document.getElementById("inputTitle").value = found.title;
          document.getElementById("inputLevel").value = found.level || "";
          document.getElementById("inputEnglish").value = found.english;
          document.getElementById("inputSpanish").value =
            found.spanish || "";
          document.getElementById("editorFormTitle").textContent =
            "Editando texto";
        }
      });
    });
    list.querySelectorAll("button[data-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const texts = getTexts();
        if (texts.length <= 1) return;
        setTexts(texts.filter((t) => t.id !== btn.dataset.del));
        saveTexts();
        renderSavedTextsList();
      });
    });
  }

  function clearEditorForm() {
    document.getElementById("editTextId").value = "";
    document.getElementById("inputTitle").value = "";
    document.getElementById("inputLevel").value = "";
    document.getElementById("inputEnglish").value = "";
    document.getElementById("inputSpanish").value = "";
    document.getElementById("editorFormTitle").textContent =
      "Añadir o pegar mi texto";
  }

  return { renderSavedTextsList, clearEditorForm };
}
