import { DEFAULT_TEXTS } from "./texts.js";
import { DEFAULT_SETTINGS, STORAGE_KEYS } from "./js/config.js";
import { loadJSON, saveJSON } from "./js/storage.js";
import {
  computeWordBoundaries,
  escapeHtml,
  normalizeEnglishText,
  splitIntoSentences,
} from "./js/text-utils.js";
import { createKeyboardUI } from "./js/keyboard-ui.js";
import { createKeySound } from "./js/key-sound.js";
import { createSpeechEngine } from "./js/speech.js";
import { createPronunciationFeature } from "./js/pronunciation.js";
import { createPlayback } from "./js/playback.js";
import { createTextManager } from "./js/text-manager.js";
import { createSummaryModal } from "./js/summary-modal.js";

let texts = loadJSON(STORAGE_KEYS.texts, DEFAULT_TEXTS);
texts = texts.map((text) => {
  const preset = DEFAULT_TEXTS.find((item) => item.id === text.id);
  if (!preset || !Array.isArray(preset.notes)) return text;
  return { ...text, notes: preset.notes };
});
let settings = {
  ...DEFAULT_SETTINGS,
  ...loadJSON(STORAGE_KEYS.settings, {}),
};
let activeText = texts[0] || DEFAULT_TEXTS[0];
let practiceMode = "typing"; // 'typing' | 'shadowing' | 'dictation' | 'cloze'
let sentences = [];
let sentenceIdx = 0;
let clozeTargets = [];
let clozeTargetIdx = 0;
let clozeFeedback = "";

const CLOZE_EXCLUDED_WORDS = new Set(
  "a an the and or but so if as at by for from in into of on onto to up with about after before between during through against around over under is am are was were be been being do does did have has had can could will would should may might must this that these those it its he she they them we you your my his her their our i me us who what when where why how not no yes".split(
    " ",
  ),
);

// Estado de mecanografía de la oración actual
let charStates = []; // 'pending' | 'correct' | 'wrong'
let cursor = 0;
let wordBoundaries = []; // [{word, cleanWord, start, end}]
let spokenWordStarts = new Set();
let wordErrorCounts = {}; // { cleanWord: count }

// Métricas de sesión (todo el texto)
let startTime = null;
let totalCorrectChars = 0;
let totalTypedChars = 0;
let totalErrors = 0;
let currentStreak = 0;
let maxStreak = 0;
let totalWordsCompleted = 0;
let totalWordsInText = 0;
let timerInterval = null;
let typingCoachMoveTimeout = null;

const keyboardUI = createKeyboardUI({
  getSentence: () => sentences[sentenceIdx] || "",
  getCursor: () => cursor,
});
const { buildKeyboard, highlightNextKey, highlightCharacter } = keyboardUI;

// Audio / Voz
function showNotice(msg) {
  const box = document.getElementById("bannerNotice");
  document.getElementById("bannerNoticeText").textContent = msg;
  box.classList.remove("hidden");
  box.classList.add("flex");
}

const playKeySound = createKeySound(settings);
const speech = createSpeechEngine({
  getSettings: () => settings,
  showNotice,
});
const { speak, hideSpeakingBadge } = speech;
let typingCoachSpeech =
  "Hola. Escribe la oración en inglés; yo te acompaño paso a paso.";
let typingCoachSpeechId = 0;
let lastTypingCoachErrorSpeechAt = 0;
let typingCoachErrorSpeechTimer = null;

function stopTypingCoachSpeech() {
  const coach = document.getElementById("typingCoach");
  if (typingCoachErrorSpeechTimer) {
    clearTimeout(typingCoachErrorSpeechTimer);
    typingCoachErrorSpeechTimer = null;
  }
  typingCoachSpeechId++;
  if (coach.classList.contains("is-speaking")) {
    window.speechSynthesis.cancel();
    coach.classList.remove("is-speaking");
    document.getElementById("typingCoachStatus").textContent = "EN LÍNEA";
  }
}

function updateTypingCoach(message, spokenMessage) {
  stopTypingCoachSpeech();
  document.getElementById("typingCoachMessage").textContent = message;
  typingCoachSpeech = spokenMessage;
}

function highlightTypingCoachWord(text, charIndex) {
  const index = Number(charIndex);
  if (!Number.isInteger(index) || index < 0 || index >= text.length) return;

  let start = index;
  let end = index;
  while (start > 0 && !/\s/.test(text[start - 1])) start--;
  while (end < text.length && !/\s/.test(text[end])) end++;
  if (start === end) return;

  const message = document.getElementById("typingCoachMessage");
  const spokenWord = document.createElement("mark");
  spokenWord.className = "typing-coach-spoken-word";
  spokenWord.textContent = text.slice(start, end);
  message.replaceChildren(
    document.createTextNode(text.slice(0, start)),
    spokenWord,
    document.createTextNode(text.slice(end)),
  );
}

function speakTypingCoach() {
  if (!("speechSynthesis" in window)) return;

  const coach = document.getElementById("typingCoach");
  const status = document.getElementById("typingCoachStatus");
  const message = document.getElementById("typingCoachMessage");
  const spokenText = typingCoachSpeech;
  const speechId = ++typingCoachSpeechId;
  coach.classList.add("is-speaking");
  if (practiceMode === "typing") updateTypingCoachVisibility();
  status.textContent = "PREPARANDO VOZ";

  speak(spokenText, {
    lang: "es-ES",
    voiceURI: settings.voiceURI,
    badge: "Lex te está dando una indicación...",
    onstart: () => {
      if (speechId !== typingCoachSpeechId) return;
      status.textContent = "HABLANDO";
    },
    onboundary: (event) => {
      if (speechId === typingCoachSpeechId)
        highlightTypingCoachWord(spokenText, event.charIndex);
    },
    onend: () => {
      if (speechId !== typingCoachSpeechId) return;
      coach.classList.remove("is-speaking");
      status.textContent = "EN LÍNEA";
      message.textContent = spokenText;
    },
  });
}

function moveTypingCoachToCursor(targetIndex = cursor, animate = false) {
  const coach = document.getElementById("typingCoach");
  if (
    practiceMode !== "typing" ||
    coach.classList.contains("hidden") ||
    !document.getElementById("practiceApp").classList.contains("typing-tech-mode")
  )
    return;

  const practiceApp = document.getElementById("practiceApp");
  const display = document.getElementById("typingDisplay");
  const activeCharacter = display.querySelector(
    `span[data-cidx="${targetIndex}"]`,
  );
  const target = activeCharacter
    ? activeCharacter.getBoundingClientRect()
    : display.getBoundingClientRect();
  const coachRect = coach.getBoundingClientRect();
  const messageRect = coach
    .querySelector(".typing-coach-message")
    .getBoundingClientRect();
  if (!coachRect.width || !coachRect.height || !target.width || !target.height)
    return;

  const margin = 12;
  const gap = 16;
  const bubbleOffsets = {
    left: Math.min(0, messageRect.left - coachRect.left) - 8,
    right: Math.max(
      coachRect.width,
      messageRect.right - coachRect.left,
    ) + 8,
    top: Math.min(0, messageRect.top - coachRect.top) - 8,
    bottom: Math.max(
      coachRect.height,
      messageRect.bottom - coachRect.top,
    ) + 8,
  };
  const minLeft = margin - bubbleOffsets.left;
  const maxLeft =
    window.innerWidth - margin - bubbleOffsets.right;
  const minTop = 76 - bubbleOffsets.top;
  const maxTop =
    window.innerHeight - margin - bubbleOffsets.bottom;
  if (maxLeft < minLeft || maxTop < minTop) {
    coach.classList.add("position-unavailable");
    return;
  }

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const displayRect = display.getBoundingClientRect();
  const targetCenterX = target.left + target.width / 2;
  const targetCenterY = target.top + target.height / 2;
  const candidates = [
    {
      x: targetCenterX - coachRect.width / 2,
      y: displayRect.top - gap - bubbleOffsets.bottom,
    },
    {
      x: targetCenterX - coachRect.width / 2,
      y: displayRect.bottom + gap - bubbleOffsets.top,
    },
    {
      x: displayRect.left - gap - bubbleOffsets.right,
      y: targetCenterY - coachRect.height / 2,
    },
    {
      x: displayRect.right + gap - bubbleOffsets.left,
      y: targetCenterY - coachRect.height / 2,
    },
  ]
    .map(({ x, y }) => ({
      x: clamp(x, minLeft, maxLeft),
      y: clamp(y, minTop, maxTop),
    }))
    .filter((position, index, positions) =>
      positions.findIndex(
        (candidate) =>
          candidate.x === position.x && candidate.y === position.y,
      ) === index,
    )
    .map((position) => {
      const bounds = {
        left: position.x + bubbleOffsets.left,
        right: position.x + bubbleOffsets.right,
        top: position.y + bubbleOffsets.top,
        bottom: position.y + bubbleOffsets.bottom,
      };
      return {
        ...position,
        bounds,
        region:
          bounds.bottom <= displayRect.top - gap
            ? "above"
            : bounds.top >= displayRect.bottom + gap
              ? "below"
              : bounds.right <= displayRect.left - gap
                ? "left"
                : bounds.left >= displayRect.right + gap
                  ? "right"
                  : null,
      };
    })
    .filter((position) => position.region);

  const currentBounds = {
    left: coachRect.left + bubbleOffsets.left,
    right: coachRect.left + bubbleOffsets.right,
    top: coachRect.top + bubbleOffsets.top,
    bottom: coachRect.top + bubbleOffsets.bottom,
  };
  const currentRegion =
    currentBounds.bottom <= displayRect.top - gap
      ? "above"
      : currentBounds.top >= displayRect.bottom + gap
        ? "below"
        : currentBounds.right <= displayRect.left - gap
          ? "left"
          : currentBounds.left >= displayRect.right + gap
            ? "right"
            : null;
  const currentIsSafe =
    Boolean(currentRegion) &&
    currentBounds.left >= margin &&
    currentBounds.right <= window.innerWidth - margin &&
    currentBounds.top >= 76 &&
    currentBounds.bottom <= window.innerHeight - margin;
  if (!animate && currentIsSafe) {
    coach.classList.remove("position-unavailable");
    return;
  }

  const sameRegionCandidates = candidates.filter(
    (position) => position.region === currentRegion,
  );
  const safeCandidates =
    sameRegionCandidates.length > 0 ? sameRegionCandidates : candidates;
  const position = safeCandidates.sort(
    (a, b) =>
      Math.hypot(a.x - targetCenterX, a.y - targetCenterY) -
      Math.hypot(b.x - targetCenterX, b.y - targetCenterY),
  )[0];
  if (!position) {
    if (!currentIsSafe) coach.classList.add("position-unavailable");
    return;
  }

  const shouldAnimate =
    animate && sameRegionCandidates.length > 0 && currentIsSafe;
  coach.classList.remove("position-unavailable");
  if (typingCoachMoveTimeout) clearTimeout(typingCoachMoveTimeout);
  coach.classList.toggle("is-correcting", shouldAnimate);
  coach.style.setProperty("--coach-left", `${Math.round(position.x)}px`);
  coach.style.setProperty("--coach-top", `${Math.round(position.y)}px`);
  updateTypingCoachVisibility();

  typingCoachMoveTimeout = setTimeout(() => {
    coach.classList.remove("is-correcting");
    typingCoachMoveTimeout = null;
    updateTypingCoachVisibility();
  }, shouldAnimate ? 700 : 250);
}

function updateTypingCoachVisibility() {
  const coach = document.getElementById("typingCoach");
  if (
    practiceMode !== "typing" ||
    coach.classList.contains("hidden")
  )
    return;

  const coachRect = coach.getBoundingClientRect();
  const messageRect = coach
    .querySelector(".typing-coach-message")
    .getBoundingClientRect();
  const displayRect = document
    .getElementById("typingDisplay")
    .getBoundingClientRect();
  const bounds = {
    left: Math.min(coachRect.left, messageRect.left),
    right: Math.max(coachRect.right, messageRect.right),
    top: Math.min(coachRect.top, messageRect.top),
    bottom: Math.max(coachRect.bottom, messageRect.bottom),
  };
  const textGap = 8;
  const overlapsText =
    bounds.left < displayRect.right + textGap &&
    bounds.right > displayRect.left - textGap &&
    bounds.top < displayRect.bottom + textGap &&
    bounds.bottom > displayRect.top - textGap;
  const outsideViewport =
    bounds.left < 0 ||
    bounds.right > window.innerWidth ||
    bounds.top < 76 ||
    bounds.bottom > window.innerHeight;
  coach.classList.toggle(
    "position-unavailable",
    overlapsText || outsideViewport,
  );
}

function scheduleTypingCoachCorrection() {
  const wait = Math.max(
    0,
    2400 - (Date.now() - lastTypingCoachErrorSpeechAt),
  );
  if (typingCoachErrorSpeechTimer) clearTimeout(typingCoachErrorSpeechTimer);
  typingCoachErrorSpeechTimer = setTimeout(() => {
    typingCoachErrorSpeechTimer = null;
    lastTypingCoachErrorSpeechAt = Date.now();
    speakTypingCoach();
  }, wait);
}

const pronunciation = createPronunciationFeature({
  getSentence: () => sentences[sentenceIdx] || "",
  getVoiceLanguage: () => speech.getSelectedVoiceLanguage(),
  speakWord: speak,
  showNotice,
  escapeHtml,
});
const playback = createPlayback({
  getSentences: () => sentences,
  getSentenceIndex: () => sentenceIdx,
  getRate: () => settings.rate,
  speak,
  hideSpeakingBadge,
});
const textManager = createTextManager({
  getTexts: () => texts,
  setTexts: (value) => {
    texts = value;
  },
  getActiveText: () => activeText,
  loadActiveText,
  saveTexts: () => saveJSON(STORAGE_KEYS.texts, texts),
  escapeHtml,
});
const { renderSavedTextsList, clearEditorForm } = textManager;
const summaryModal = createSummaryModal({
  getActiveText: () => activeText,
  getMetrics: () => ({
    startTime,
    totalCorrectChars,
    totalTypedChars,
    maxStreak,
  }),
  getWordErrorCounts: () => wordErrorCounts,
  loadActiveText,
  speak,
  escapeHtml,
  loadHistory: () => loadJSON(STORAGE_KEYS.history, []),
  saveHistory: (value) => saveJSON(STORAGE_KEYS.history, value),
});

function getCurrentWordObj() {
  const w = wordBoundaries.find(
    (b) => cursor >= b.start && cursor <= b.end,
  );
  return w || wordBoundaries[wordBoundaries.length - 1] || null;
}

/* -------------------------------------------------------
 1. FLUJO PRINCIPAL DE MECANOGRAFÍA
------------------------------------------------------- */
function loadActiveText(textObj) {
  activeText = textObj;
  const normalized = normalizeEnglishText(textObj.english);
  sentences = splitIntoSentences(normalized);
  totalWordsInText = normalized ? normalized.split(/\s+/).length : 0;

  sentenceIdx = 0;
  startTime = null;
  totalCorrectChars = 0;
  totalTypedChars = 0;
  totalErrors = 0;
  currentStreak = 0;
  maxStreak = 0;
  totalWordsCompleted = 0;
  wordErrorCounts = {};
  playback.stopShadowTimer();
  playback.stopPlayAll();

  document.getElementById("activeTextTitle").textContent =
    textObj.title;
  document.getElementById("activeTextLevel").textContent =
    textObj.level || "Libre";
  document.getElementById("translationText").textContent =
    textObj.spanish || "Este texto no tiene traducción cargada.";
  const notes = Array.isArray(textObj.notes)
    ? textObj.notes.filter(
        (note) =>
          note &&
          typeof note.phrase === "string" &&
          note.phrase.trim() &&
          typeof note.meaning === "string" &&
          note.meaning.trim(),
      )
    : [];
  document.getElementById("translationNotes").innerHTML = notes
    .map(
      (note) => `
    <div class="rounded-xl border border-amber-200/80 dark:border-amber-800/70 bg-white/70 dark:bg-slate-900/50 px-3 py-2">
      <span class="font-bold text-amber-950 dark:text-amber-100">${escapeHtml(note.phrase.trim())}</span>
      <span class="text-amber-800 dark:text-amber-200"> = ${escapeHtml(note.meaning.trim())}</span>
    </div>
  `,
    )
    .join("");
  document
    .getElementById("translationNotesSection")
    .classList.toggle("hidden", notes.length === 0);
  document.getElementById("translationBox").classList.add("hidden");
  document.getElementById("evalResultBox").classList.add("hidden");
  document.getElementById("evalScore").textContent = "";

  loadSentence(0);
  updateStatsUI();
  updateTypingCoach(
    "¡Texto listo! Lee la oración y escribe en inglés. Estoy aquí para ayudarte.",
    "Tu texto está listo. Lee la oración y escríbela en inglés. Estoy aquí para ayudarte.",
  );
}

function loadSentence(idx) {
  pronunciation.resetPronunciationState();
  sentenceIdx = Math.max(0, Math.min(idx, sentences.length - 1));
  const str = sentences[sentenceIdx] || "";
  charStates = Array(str.length).fill("pending");
  cursor = 0;
  wordBoundaries = computeWordBoundaries(str);
  spokenWordStarts = new Set();
  resetClozeRound();

  document.getElementById("sentenceIndicator").textContent =
    `Oración ${sentenceIdx + 1} de ${sentences.length}`;
  document.getElementById("btnPrevSentence").disabled =
    sentenceIdx === 0;
  document.getElementById("btnNextSentence").disabled =
    sentenceIdx === sentences.length - 1;

  renderSentenceDots();
  renderTypingDisplay();
  updateTypingCoachVisibility();
  if (practiceMode === "cloze") {
    const target = clozeTargets[clozeTargetIdx];
    highlightCharacter(target && target.answer[target.typed.length]);
  } else {
    highlightNextKey();
  }

  if (
    practiceMode !== "cloze" &&
    (settings.speakSentenceStart || practiceMode === "dictation")
  ) {
    speak(str, { badge: "Escuchando oración..." });
  }
}

function renderSentenceDots() {
  const container = document.getElementById("sentenceDots");
  container.innerHTML = sentences
    .map((_, i) => {
      const active = i === sentenceIdx;
      const done = i < sentenceIdx;
      const cls = active
        ? "w-5 h-2 rounded-full bg-blue-600"
        : done
          ? "w-2 h-2 rounded-full bg-emerald-500"
          : "w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-700";
      return `<button data-sidx="${i}" title="Ir a oración ${i + 1}" class="${cls} transition-all"></button>`;
    })
    .join("");
  container.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () =>
      loadSentence(Number(btn.dataset.sidx)),
    );
  });
}

function renderTypingDisplay() {
  if (practiceMode === "cloze") {
    renderClozeDisplay();
    return;
  }

  const str = sentences[sentenceIdx] || "";
  const container = document.getElementById("typingDisplay");
  let html = "";
  let wordIndex = 0;

  for (let i = 0; i < str.length; i++) {
    while (
      wordIndex < wordBoundaries.length &&
      wordBoundaries[wordIndex].end < i
    )
      wordIndex++;
    const word = wordBoundaries[wordIndex];
    const isWordCharacter =
      word &&
      i >= word.start &&
      i <= word.end &&
      /[A-Za-z0-9]/.test(word.cleanWord);
    const ch = str[i];
    const displayCh = ch === " " ? "&nbsp;" : escapeHtml(ch);
    const state = charStates[i];
    const isCurrent = i === cursor;
    const classes = [];

    if (state === "correct")
      classes.push(
        "text-emerald-600 dark:text-emerald-400 font-semibold",
      );
    else if (state === "wrong")
      classes.push(
        "text-rose-500 bg-rose-100/70 dark:bg-rose-900/40 rounded",
      );
    else if (practiceMode === "dictation" && i > cursor)
      classes.push("dictation-blur");

    if (isCurrent) classes.push("char-current");
    if (isWordCharacter)
      classes.push("cursor-pointer hover:underline decoration-dotted");

    const wordStart = isWordCharacter
      ? ` data-word-start="${word.start}" title="Haz clic para escuchar ${escapeHtml(word.cleanWord)}"`
      : "";
    html += `<span data-cidx="${i}"${wordStart} class="${classes.join(" ")}">${displayCh}</span>`;
  }
  container.innerHTML = html;
}

function resetClozeRound() {
  const candidates = wordBoundaries.filter(
    (word) =>
      /^[A-Za-z]+(?:'[A-Za-z]+)?$/.test(word.cleanWord) &&
      word.cleanWord.length >= 4 &&
      !CLOZE_EXCLUDED_WORDS.has(word.cleanWord.toLowerCase()),
  );
  const eligibleWords =
    candidates.length > 0
      ? candidates
      : wordBoundaries.filter(
          (word) =>
            /^[A-Za-z]+(?:'[A-Za-z]+)?$/.test(word.cleanWord) &&
            word.cleanWord.length >= 3,
        );
  const targetCount =
    sentences[sentenceIdx].length >= 60 && eligibleWords.length > 1 ? 2 : 1;
  clozeTargets = [...eligibleWords]
    .sort(
      (a, b) =>
        b.cleanWord.length - a.cleanWord.length || a.start - b.start,
    )
    .slice(0, targetCount)
    .sort((a, b) => a.start - b.start)
    .map((word) => ({
      ...word,
      answer: word.cleanWord,
      typed: word.cleanWord[0] || "",
      complete: false,
    }));
  clozeTargetIdx = 0;
  clozeFeedback = clozeTargets.length
    ? "Completa de memoria las palabras ocultas. La primera letra es una pista."
    : "Esta oración es muy breve para crear un hueco. Prueba con la siguiente.";
  updateClozeControls();
}

function updateClozeControls() {
  const total = clozeTargets.length;
  const completed = clozeTargets.filter((target) => target.complete).length;
  document.getElementById("clozeProgress").textContent = total
    ? `${completed} de ${total} palabras`
    : "Sin palabras para completar";
  const feedback = document.getElementById("clozeFeedback");
  feedback.textContent = clozeFeedback;
  feedback.dataset.state = clozeFeedback.startsWith("Casi")
    ? "error"
    : clozeFeedback.startsWith("Correcto") ||
        clozeFeedback.startsWith("¡Bien") ||
        clozeFeedback.startsWith("¡Excelente")
      ? "success"
      : "neutral";
  document.getElementById("btnClozeHint").disabled =
    clozeTargetIdx >= total ||
    clozeTargets[clozeTargetIdx].typed.length >=
      clozeTargets[clozeTargetIdx].answer.length - 1;
  if (practiceMode === "cloze") {
    const target = clozeTargets[clozeTargetIdx];
    highlightCharacter(target && target.answer[target.typed.length]);
  }
}

function renderClozeDisplay() {
  const container = document.getElementById("typingDisplay");
  if (!clozeTargets.length) {
    container.innerHTML =
      '<span class="text-base sm:text-lg text-slate-500 dark:text-slate-400">No hay suficientes palabras para crear un hueco en esta oración.</span>';
    return;
  }

  const targetsByStart = new Map(
    clozeTargets.map((target, index) => [target.start, { target, index }]),
  );
  let html = "";
  let index = 0;
  let wordIndex = 0;
  const sentence = sentences[sentenceIdx] || "";
  while (index < sentence.length) {
    while (
      wordIndex < wordBoundaries.length &&
      wordBoundaries[wordIndex].end < index
    )
      wordIndex++;
    const word = wordBoundaries[wordIndex];
    const cloze =
      word && word.start === index ? targetsByStart.get(index) : null;
    if (!word || !cloze) {
      html += sentence[index] === " "
        ? "&nbsp;"
        : escapeHtml(sentence[index]);
      index++;
      continue;
    }

    const { target, index: targetIndex } = cloze;
    const rawWord = word.word;
    const cleanStart = rawWord.indexOf(word.cleanWord);
    const prefix = rawWord.slice(0, cleanStart);
    const suffix = rawWord.slice(cleanStart + word.cleanWord.length);
    const remaining = target.answer.length - target.typed.length;
    const isActive = targetIndex === clozeTargetIdx;
    const stateClass = target.complete
      ? "cloze-word-complete"
      : isActive
        ? "cloze-word-active"
        : "cloze-word";
    html += `${escapeHtml(prefix)}<span class="${stateClass}" aria-label="${target.answer.length} letras">${escapeHtml(target.typed)}<span class="cloze-blank" aria-hidden="true">${"_ ".repeat(remaining).trim()}</span></span>${escapeHtml(suffix)}`;
    index = word.end + 1;
  }
  container.innerHTML = html;
}

function processClozeTypedChar(typedKey) {
  const target = clozeTargets[clozeTargetIdx];
  if (!target) return;

  const expected = target.answer[target.typed.length];
  if (!expected) return;

  const matches = settings.ignoreCase
    ? typedKey.toLowerCase() === expected.toLowerCase()
    : typedKey === expected;
  if (!matches) {
    clozeFeedback = "Casi. Revisa el contexto e inténtalo otra vez.";
    playKeySound("error");
    updateClozeControls();
    return;
  }

  target.typed += typedKey;
  playKeySound("click");
  if (target.typed.length === target.answer.length) {
    target.complete = true;
    clozeTargetIdx++;
    clozeFeedback =
      clozeTargetIdx === clozeTargets.length
        ? "¡Excelente! Recuperaste todas las palabras por contexto."
        : "¡Bien! Ahora completa la siguiente palabra.";
  } else {
    clozeFeedback = "Correcto. Sigue completando la palabra.";
  }
  renderClozeDisplay();
  updateClozeControls();
}

/* -------------------------------------------------------
 2. ENTRADA DE TECLADO (DESKTOP + MÓVIL)
------------------------------------------------------- */
function processTypedChar(typedKey) {
  if (practiceMode === "cloze") {
    processClozeTypedChar(typedKey);
    return;
  }

  const str = sentences[sentenceIdx] || "";
  if (!str || cursor >= str.length) return;

  if (!startTime) {
    startTime = Date.now();
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(updateStatsUI, 500);
  }

  const expected = str[cursor];
  const isMatch = settings.ignoreCase
    ? typedKey.toLowerCase() === expected.toLowerCase()
    : typedKey === expected;

  totalTypedChars++;

  if (isMatch) {
    charStates[cursor] = "correct";
    totalCorrectChars++;
    currentStreak++;
    if (currentStreak > maxStreak) maxStreak = currentStreak;
    playKeySound(expected === " " ? "space" : "click");

    // Detectar si acabamos de completar una palabra
    const finishedWord = wordBoundaries.find((b) => b.end === cursor);
    if (finishedWord && !spokenWordStarts.has(finishedWord.start)) {
      spokenWordStarts.add(finishedWord.start);
      totalWordsCompleted++;
      updateTypingCoach(
        `¡Bien hecho! Completaste “${finishedWord.cleanWord}”. Sigue con la próxima palabra.`,
        `¡Bien hecho! Completaste la palabra ${finishedWord.cleanWord}. Sigue con la próxima.`,
      );
      if (settings.speakWord) {
        speak(finishedWord.cleanWord, {
          badge: `Escuchando: ${finishedWord.cleanWord}`,
        });
      }
    }

    cursor++;
    renderTypingDisplay();
    updateStatsUI();
    highlightNextKey();
    updateTypingCoachVisibility();

    // ¿Se completó la oración?
    if (cursor >= str.length) {
      handleSentenceCompleted(str);
    }
  } else {
    const errorIndex = cursor;
    totalErrors++;
    currentStreak = 0;
    const w = getCurrentWordObj();
    if (w && w.cleanWord) {
      const key = w.cleanWord.toLowerCase();
      wordErrorCounts[key] = (wordErrorCounts[key] || 0) + 1;
    }
    const correction = /[A-Za-z0-9]/.test(expected)
      ? `La letra correcta es “${expected}”.`
      : `La tecla que sigue es ${expected === " " ? "espacio" : expected}.`;
    const retryPrompt = settings.requireCorrect
      ? `¡Casi! ${correction} Vuelve a probar.`
      : `¡Casi! ${correction} La siguiente tecla ya está resaltada.`;
    updateTypingCoach(
      `${retryPrompt} Puedes seguir, estoy contigo.`,
      `${retryPrompt} Puedes seguir, estoy contigo.`,
    );
    scheduleTypingCoachCorrection();
    playKeySound("error");

    if (settings.requireCorrect) {
      const el = document.querySelector(
        `#typingDisplay span[data-cidx="${cursor}"]`,
      );
      if (el) {
        el.classList.remove("char-error-shake");
        void el.offsetWidth;
        el.classList.add("char-error-shake");
      }
    } else {
      charStates[cursor] = "wrong";
      cursor++;
      renderTypingDisplay();
      highlightNextKey();
      if (cursor >= str.length) handleSentenceCompleted(str);
    }
    moveTypingCoachToCursor(errorIndex, true);
    updateStatsUI();
  }
}

function handleSentenceCompleted(sentenceText) {
  updateTypingCoach(
    "¡Oración completada! Excelente trabajo. Vamos con la siguiente.",
    "¡Oración completada! Excelente trabajo. Vamos con la siguiente.",
  );
  if (sentenceIdx < sentences.length - 1) {
    if (settings.speakSentenceEnd) {
      speak(sentenceText, { badge: "Oración completada" });
    }
    setTimeout(
      () => {
        if (sentenceIdx < sentences.length - 1)
          loadSentence(sentenceIdx + 1);
      },
      settings.speakSentenceEnd ? 1100 : 350,
    );
  } else {
    // Texto completo terminado
    if (timerInterval) clearInterval(timerInterval);
    if (settings.speakSentenceEnd)
      speak(sentenceText, { badge: "¡Texto completado!" });
    summaryModal.showSummaryModal();
  }
}

function isAnyModalOpen() {
  return ["modalTexts", "modalSettings", "modalSummary"].some(
    (id) => !document.getElementById(id).classList.contains("hidden"),
  );
}

document.addEventListener("keydown", (e) => {
  const tag =
    (document.activeElement && document.activeElement.tagName) || "";
  const isEditingField =
    tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  if (
    isAnyModalOpen() ||
    (isEditingField &&
      document.activeElement.id !== "mobileHiddenInput")
  )
    return;

  // Atajos de audio
  if (e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    const w = getCurrentWordObj();
    if (w) speak(w.cleanWord, { badge: `Escuchando: ${w.cleanWord}` });
    return;
  }
  if (e.ctrlKey && !e.metaKey && e.code === "Space") {
    e.preventDefault();
    speak(sentences[sentenceIdx], { badge: "Escuchando oración..." });
    return;
  }
  if (e.ctrlKey || e.metaKey) return;

  if (e.key === " ") e.preventDefault();
  if (e.key === "Backspace") {
    e.preventDefault();
    if (practiceMode === "cloze") {
      const target = clozeTargets[clozeTargetIdx];
      if (target && target.typed.length > 1) {
        target.typed = target.typed.slice(0, -1);
        clozeFeedback = "Letra borrada. Continúa cuando quieras.";
        renderClozeDisplay();
        updateClozeControls();
      }
      return;
    }
    if (cursor > 0) {
      cursor--;
      charStates[cursor] = "pending";
      renderTypingDisplay();
      highlightNextKey();
    }
    return;
  }
  if (e.key.length === 1) {
    processTypedChar(e.key);
  }
});

// Soporte móvil / táctil via input oculto
const typingWrapper = document.getElementById("typingWrapper");
const hiddenInput = document.getElementById("mobileHiddenInput");
const typingDisplay = document.getElementById("typingDisplay");
typingWrapper.addEventListener("click", () => {
  typingWrapper.focus();
  hiddenInput.focus();
});
typingDisplay.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const characterElement = event.target.closest("span[data-word-start]");
  if (!characterElement) return;
  const wordStart = Number(characterElement.dataset.wordStart);
  const word = wordBoundaries.find((boundary) => boundary.start === wordStart);
  if (word) speak(word.cleanWord, { badge: `Escuchando: ${word.cleanWord}` });
});
hiddenInput.addEventListener("input", (e) => {
  const val = e.target.value;
  if (val) {
    for (const ch of val) processTypedChar(ch);
    e.target.value = "";
  }
});

/* -------------------------------------------------------
 3. ESTADÍSTICAS Y RESUMEN FINAL
------------------------------------------------------- */
function updateStatsUI() {
  const elapsedMin = startTime ? (Date.now() - startTime) / 60000 : 0;
  const wpm =
    elapsedMin > 0.01
      ? Math.round(totalCorrectChars / 5 / elapsedMin)
      : 0;
  const acc =
    totalTypedChars > 0
      ? Math.round((totalCorrectChars / totalTypedChars) * 100)
      : 100;

  document.getElementById("statWpm").textContent = wpm;
  document.getElementById("statAccuracy").textContent = `${acc}%`;
  document.getElementById("statProgress").textContent =
    `${totalWordsCompleted}/${totalWordsInText}`;
  document.getElementById("statStreak").textContent = currentStreak;
  document.getElementById("statErrors").textContent = totalErrors;

  const pct =
    totalWordsInText > 0
      ? Math.min(
          100,
          Math.round((totalWordsCompleted / totalWordsInText) * 100),
        )
      : 0;
  document.getElementById("progressBar").style.width = `${pct}%`;
}

function launchPracticeMode(mode) {
  const modeTab = document.querySelector(
    `.mode-tab[data-mode="${mode}"]`,
  );
  if (!modeTab) {
    showNotice("No se encontró el modo de práctica seleccionado.");
    return;
  }

  document.getElementById("launcherScreen").classList.add("hidden");
  document.getElementById("appHeader").classList.remove("hidden");
  const practiceApp = document.getElementById("practiceApp");
  practiceApp.classList.remove("hidden");
  practiceApp.classList.add("flex");
  modeTab.click();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

const clozeScreenElementIds = [
  "bannerNotice",
  "activeTextTitle",
  "activeTextLevel",
  "sentenceIndicator",
  "clozePanel",
  "translationBox",
  "typingWrapper",
  "sentenceNav",
  "keyboardContainer",
];
let clozeScreenPlaceholders = null;

function showClozeScreen() {
  const screen = document.getElementById("clozeScreen");
  const content = document.getElementById("clozeScreenContent");
  const textContext = document.getElementById("clozeTextContext");

  if (!clozeScreenPlaceholders) {
    clozeScreenPlaceholders = clozeScreenElementIds.map((id) => {
      const element = document.getElementById(id);
      const placeholder = document.createComment(`Original location for ${id}`);
      element.parentNode.insertBefore(placeholder, element);
      return { element, placeholder };
    });
  }

  clozeScreenPlaceholders.forEach(({ element }) => {
    if (element.id === "activeTextTitle" ||
        element.id === "activeTextLevel" ||
        element.id === "sentenceIndicator") {
      textContext.appendChild(element);
    } else {
      content.appendChild(element);
    }
  });

  document.getElementById("appHeader").classList.add("hidden");
  document.getElementById("appHeader").classList.remove("typing-tech-header");
  const practiceApp = document.getElementById("practiceApp");
  practiceApp.classList.add("hidden");
  practiceApp.classList.remove("flex");
  screen.classList.remove("hidden");
}

function hideClozeScreen() {
  document.getElementById("clozeScreen").classList.add("hidden");
  if (!clozeScreenPlaceholders) return;

  clozeScreenPlaceholders.forEach(({ element, placeholder }) => {
    placeholder.parentNode.insertBefore(element, placeholder);
    placeholder.remove();
  });
  clozeScreenPlaceholders = null;
}

function returnToLauncher() {
  stopTypingCoachSpeech();
  if (typingCoachMoveTimeout) clearTimeout(typingCoachMoveTimeout);
  typingCoachMoveTimeout = null;
  document.getElementById("typingCoach").classList.remove("is-correcting");
  playback.stopShadowTimer();
  playback.stopPlayAll();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  hideSpeakingBadge();

  hideClozeScreen();
  document.getElementById("appHeader").classList.add("hidden");
  document.getElementById("appHeader").classList.remove("typing-tech-header");
  const practiceApp = document.getElementById("practiceApp");
  practiceApp.classList.add("hidden");
  practiceApp.classList.remove("flex");
  practiceApp.classList.remove("typing-tech-mode");
  practiceApp.classList.remove("huecos-practice-mode");
  document.body.classList.remove("huecos-practice-active");
  document
    .getElementById("appHeader")
    .classList.remove("huecos-practice-header", "typing-tech-header");
  document.getElementById("typingCoach").classList.remove("is-floating");
  document.getElementById("launcherScreen").classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* -------------------------------------------------------
 4. EVENTOS DE INTERFAZ Y ARRANQUE
------------------------------------------------------- */
function initEvents() {
  // Tema claro/oscuro
  const savedTheme = loadJSON(STORAGE_KEYS.theme, "light");
  if (savedTheme === "dark")
    document.documentElement.classList.add("dark");
  document
    .getElementById("btnThemeToggle")
    .addEventListener("click", () => {
      const isDark = document.documentElement.classList.toggle("dark");
      saveJSON(STORAGE_KEYS.theme, isDark ? "dark" : "light");
    });

  // Modos de práctica
  document.querySelectorAll(".mode-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      practiceMode = tab.dataset.mode;
      document.querySelectorAll(".mode-tab").forEach((t) => {
        t.setAttribute("aria-pressed", String(t === tab));
        t.className =
          "mode-tab flex-1 md:flex-none whitespace-nowrap px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-all text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white";
      });
      tab.className =
        "mode-tab flex-1 md:flex-none whitespace-nowrap px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-all bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-sm";

      document
        .getElementById("shadowingPanel")
        .classList.toggle("hidden", practiceMode !== "shadowing");
      document
        .getElementById("shadowingPanel")
        .classList.toggle("flex", practiceMode === "shadowing");
      document
        .getElementById("dictationPanel")
        .classList.toggle("hidden", practiceMode !== "dictation");
      document
        .getElementById("dictationPanel")
        .classList.toggle("flex", practiceMode === "dictation");
      document
        .getElementById("clozePanel")
        .classList.toggle("hidden", practiceMode !== "cloze");
      document
        .getElementById("clozePanel")
        .classList.toggle("flex", practiceMode === "cloze");

      if (practiceMode === "cloze") showClozeScreen();
      else hideClozeScreen();
      const practiceApp = document.getElementById("practiceApp");
      const typingCoach = document.getElementById("typingCoach");
      const appHeader = document.getElementById("appHeader");
      appHeader.classList.remove("typing-tech-header");
      appHeader.classList.toggle(
        "huecos-practice-header",
        practiceMode !== "cloze",
      );
      document.body.classList.toggle(
        "huecos-practice-active",
        practiceMode !== "cloze",
      );
      practiceApp.classList.toggle(
        "huecos-practice-mode",
        practiceMode !== "cloze",
      );
      practiceApp.classList.toggle(
        "typing-tech-mode",
        practiceMode === "typing",
      );
      document
        .getElementById("typingCoach")
        .classList.toggle("hidden", practiceMode !== "typing");
      typingCoach.classList.toggle("is-floating", practiceMode === "typing");
      if (practiceMode === "typing") {
        updateTypingCoach(
          "¡Vamos! Escribe la oración en inglés. La tecla resaltada te guía.",
          "¡Vamos! Escribe la oración en inglés. La tecla resaltada te guía.",
        );
        speakTypingCoach();
      } else {
        stopTypingCoachSpeech();
        if (typingCoachMoveTimeout) clearTimeout(typingCoachMoveTimeout);
        typingCoachMoveTimeout = null;
        typingCoach.classList.remove("is-correcting");
      }

      if (practiceMode === "cloze") resetClozeRound();
      renderTypingDisplay();
      if (practiceMode !== "cloze") highlightNextKey();
      if (practiceMode === "typing")
        moveTypingCoachToCursor(cursor);
      if (practiceMode === "dictation")
        speak(sentences[sentenceIdx], {
          badge: "Escucha y escribe...",
        });
    });
  });

  document.querySelectorAll("[data-launch-mode]").forEach((folder) => {
    folder.addEventListener("click", () =>
      launchPracticeMode(folder.dataset.launchMode),
    );
  });
  document
    .getElementById("btnBackToHome")
    .addEventListener("click", returnToLauncher);
  document
    .getElementById("btnClozeBackToHome")
    .addEventListener("click", returnToLauncher);
  document
    .getElementById("btnTypingCoachSpeak")
    .addEventListener("click", speakTypingCoach);
  document
    .getElementById("btnTypingCoachAvatar")
    .addEventListener("click", speakTypingCoach);

  const coachAvatar = document.getElementById("btnTypingCoachAvatar");
  window.addEventListener("resize", updateTypingCoachVisibility);
  window.addEventListener("scroll", updateTypingCoachVisibility, {
    passive: true,
  });
  if (window.visualViewport) {
    window.visualViewport.addEventListener(
      "scroll",
      updateTypingCoachVisibility,
      { passive: true },
    );
  }
  coachAvatar.addEventListener("pointermove", (event) => {
    const bounds = coachAvatar.getBoundingClientRect();
    const lookX = Math.max(
      -2.5,
      Math.min(2.5, ((event.clientX - bounds.left) / bounds.width - 0.5) * 5),
    );
    const lookY = Math.max(
      -2,
      Math.min(2, ((event.clientY - bounds.top) / bounds.height - 0.5) * 4),
    );
    coachAvatar.style.setProperty("--lex-look-x", `${lookX}px`);
    coachAvatar.style.setProperty("--lex-look-y", `${lookY}px`);
  });
  coachAvatar.addEventListener("pointerleave", () => {
    coachAvatar.style.setProperty("--lex-look-x", "0px");
    coachAvatar.style.setProperty("--lex-look-y", "0px");
  });

  // Cerrar aviso y modales
  document
    .getElementById("btnCloseNotice")
    .addEventListener("click", () => {
      document.getElementById("bannerNotice").classList.add("hidden");
    });
  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document
        .getElementById(btn.dataset.close)
        .classList.add("hidden");
    });
  });

  // Abrir modales
  document
    .getElementById("btnOpenTexts")
    .addEventListener("click", () => {
      renderSavedTextsList();
      document.getElementById("modalTexts").classList.remove("hidden");
    });
  document
    .getElementById("btnQuickPaste")
    .addEventListener("click", () => {
      clearEditorForm();
      renderSavedTextsList();
      document.getElementById("modalTexts").classList.remove("hidden");
      setTimeout(
        () => document.getElementById("inputEnglish").focus(),
        100,
      );
    });
  document
    .getElementById("btnNewTextForm")
    .addEventListener("click", clearEditorForm);
  document
    .getElementById("btnResetEditorForm")
    .addEventListener("click", clearEditorForm);

  document
    .getElementById("textEditorForm")
    .addEventListener("submit", (e) => {
      e.preventDefault();
      const id =
        document.getElementById("editTextId").value ||
        `custom-${Date.now()}`;
      const existingText = texts.find((text) => text.id === id);
      const newObj = {
        id,
        title: document.getElementById("inputTitle").value.trim(),
        level:
          document.getElementById("inputLevel").value.trim() ||
          "Personal",
        english: normalizeEnglishText(
          document.getElementById("inputEnglish").value,
        ),
        spanish: document.getElementById("inputSpanish").value.trim(),
      };
      if (Array.isArray(existingText && existingText.notes))
        newObj.notes = existingText.notes;
      const idx = texts.findIndex((t) => t.id === id);
      if (idx >= 0) texts[idx] = newObj;
      else texts.unshift(newObj);
      saveJSON(STORAGE_KEYS.texts, texts);
      loadActiveText(newObj);
      document.getElementById("modalTexts").classList.add("hidden");
    });

  // Modal de configuración
  document
    .getElementById("btnOpenSettings")
    .addEventListener("click", () => {
      summaryModal.renderHistory();
      document
        .getElementById("modalSettings")
        .classList.remove("hidden");
    });

  const bindOpt = (id, key) => {
    const el = document.getElementById(id);
    el.checked = !!settings[key];
    el.addEventListener("change", () => {
      settings[key] = el.checked;
      saveJSON(STORAGE_KEYS.settings, settings);
    });
  };
  bindOpt("optSpeakWord", "speakWord");
  bindOpt("optSpeakSentenceEnd", "speakSentenceEnd");
  bindOpt("optSpeakSentenceStart", "speakSentenceStart");
  bindOpt("optKeySounds", "keySounds");
  bindOpt("optRequireCorrect", "requireCorrect");
  bindOpt("optIgnoreCase", "ignoreCase");

  // Audio controls
  document
    .getElementById("voiceSelect")
    .addEventListener("change", (e) => {
      settings.voiceURI = e.target.value;
      saveJSON(STORAGE_KEYS.settings, settings);
    });
  const rateSlider = document.getElementById("rateSlider");
  rateSlider.value = settings.rate;
  document.getElementById("rateValue").textContent =
    `${Number(settings.rate).toFixed(1)}x`;
  rateSlider.addEventListener("input", (e) => {
    settings.rate = Number(e.target.value);
    document.getElementById("rateValue").textContent =
      `${settings.rate.toFixed(1)}x`;
    saveJSON(STORAGE_KEYS.settings, settings);
  });

  document
    .getElementById("btnSpeakWord")
    .addEventListener("click", () => {
      const w = getCurrentWordObj();
      if (w)
        speak(w.cleanWord, { badge: `Escuchando: ${w.cleanWord}` });
    });
  document
    .getElementById("btnSpeakSentence")
    .addEventListener("click", () => {
      speak(sentences[sentenceIdx], { badge: "Escuchando oración..." });
    });
  document
    .getElementById("btnSpeakAll")
    .addEventListener("click", playback.togglePlayAll);

  // Shadowing y Dictado
  document
    .getElementById("btnShadowStart")
    .addEventListener("click", () => playback.startShadowCycle(settings.rate));
  document
    .getElementById("btnShadowSlow")
    .addEventListener("click", () => playback.startShadowCycle(0.75));
  document
    .getElementById("btnShadowNormal")
    .addEventListener("click", () => playback.startShadowCycle(1.0));
  document
    .getElementById("btnDictationListen")
    .addEventListener("click", () =>
      speak(sentences[sentenceIdx], { badge: "Escuchando oración..." }),
    );

  document.getElementById("btnClozeHint").addEventListener("click", () => {
    const target = clozeTargets[clozeTargetIdx];
    if (!target || target.typed.length >= target.answer.length - 1) return;
    target.typed += target.answer[target.typed.length];
    clozeFeedback = "Pista revelada. Completa las letras restantes.";
    renderClozeDisplay();
    updateClozeControls();
    hiddenInput.focus();
  });
  document.getElementById("btnClozeRestart").addEventListener("click", () => {
    resetClozeRound();
    renderClozeDisplay();
  });

  const peekBtn = document.getElementById("btnDictationPeek");
  const setPeek = (on) => {
    document
      .querySelectorAll(".dictation-blur")
      .forEach((el) => el.classList.toggle("dictation-peek", on));
  };
  peekBtn.addEventListener("mousedown", () => setPeek(true));
  peekBtn.addEventListener("mouseup", () => setPeek(false));
  peekBtn.addEventListener("mouseleave", () => setPeek(false));
  peekBtn.addEventListener("touchstart", (e) => {
    e.preventDefault();
    setPeek(true);
  });
  peekBtn.addEventListener("touchend", () => setPeek(false));

  // Traducción, Reinicio, Navegación
  document
    .getElementById("btnToggleTranslation")
    .addEventListener("click", () => {
      document
        .getElementById("translationBox")
        .classList.toggle("hidden");
    });
  document
    .getElementById("btnRestartText")
    .addEventListener("click", () => loadActiveText(activeText));
  document
    .getElementById("btnSummaryRestart")
    .addEventListener("click", () => {
      document.getElementById("modalSummary").classList.add("hidden");
      loadActiveText(activeText);
    });
  document
    .getElementById("btnPrevSentence")
    .addEventListener("click", () => loadSentence(sentenceIdx - 1));
  document
    .getElementById("btnNextSentence")
    .addEventListener("click", () => loadSentence(sentenceIdx + 1));

  // Toggle teclado guía
  document
    .getElementById("btnToggleKeyboard")
    .addEventListener("click", (e) => {
      const kb = document.getElementById("keyboardContainer");
      const hidden = kb.classList.toggle("hidden");
      e.target.textContent = hidden
        ? "Mostrar teclado guía"
        : "Ocultar teclado guía";
    });

  // Speaking
  document
    .getElementById("btnRecordToggle")
    .addEventListener("click", pronunciation.toggleRecording);
  document
    .getElementById("btnPlayMyVoice")
    .addEventListener("click", () => {
      const a = document.getElementById("myVoiceAudio");
      if (a.src) a.play();
    });
  document
    .getElementById("btnCompareNative")
    .addEventListener("click", () => {
      speak(sentences[sentenceIdx], { badge: "Voz nativa..." });
    });
  document
    .getElementById("btnCompareBoth")
    .addEventListener("click", pronunciation.compareNativeAndMine);
  document
    .getElementById("btnEvalPronunciation")
    .addEventListener("click", pronunciation.evaluatePronunciation);
}

// Inicio
buildKeyboard();
initEvents();
loadActiveText(activeText);
