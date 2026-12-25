import { KBD_ROWS, SHIFT_MAP } from "./keyboard-layout.js";
import { escapeHtml } from "./text-utils.js";

export function createKeyboardUI({ getSentence, getCursor }) {
  function buildKeyboard() {
    const container = document.getElementById("virtualKeyboard");
    container.innerHTML = KBD_ROWS.map(
      (row) => `
    <div class="flex gap-1.5 justify-center">
      ${row
        .map(
          (key) => `
        <div data-key="${escapeHtml(key.k)}" class="kbd-key ${key.w || "flex-1"} zone-${key.z} h-10 sm:h-11 rounded-xl border font-semibold text-xs sm:text-sm flex items-center justify-center shadow-sm">
          ${escapeHtml(key.label)}
        </div>
      `,
        )
        .join("")}
    </div>
  `,
    ).join("");
  }

  function highlightNextKey() {
    const sentence = getSentence();
    const cursor = getCursor();
    highlightCharacter(cursor < sentence.length ? sentence[cursor] : "");
  }

  function highlightCharacter(character) {
    document.querySelectorAll(".kbd-key").forEach((element) => {
      element.classList.remove("kbd-active", "kbd-shift-active");
    });
    if (!character) return;

    let targetKey = character.toLowerCase();
    let needsShift = false;

    if (SHIFT_MAP[character]) {
      targetKey = SHIFT_MAP[character];
      needsShift = true;
    } else if (/[A-Z]/.test(character)) {
      needsShift = true;
    }

    const keyElement = Array.from(
      document.querySelectorAll(".kbd-key"),
    ).find((element) => element.dataset.key === targetKey);
    if (keyElement) keyElement.classList.add("kbd-active");
    if (needsShift) {
      document
        .querySelector('.kbd-key[data-key="ShiftLeft"]')
        ?.classList.add("kbd-shift-active");
      document
        .querySelector('.kbd-key[data-key="ShiftRight"]')
        ?.classList.add("kbd-shift-active");
    }
  }

  return { buildKeyboard, highlightNextKey, highlightCharacter };
}
