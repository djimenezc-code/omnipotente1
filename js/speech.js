export function createSpeechEngine({ getSettings, showNotice }) {
  let englishVoices = [];
  let availableVoices = [];

  function loadVoices() {
    if (!("speechSynthesis" in window)) {
      showNotice(
        "Tu navegador no soporta síntesis de voz (Web Speech API). Puedes seguir practicando mecanografía normalmente.",
      );
      document.getElementById("voiceSelect").innerHTML =
        '<option value="">Voz no disponible</option>';
      return;
    }

    const all = window.speechSynthesis.getVoices();
    availableVoices = all;
    englishVoices = all.filter((v) => /^en[-_]/i.test(v.lang));
    if (!englishVoices.length) englishVoices = all;

    const sel = document.getElementById("voiceSelect");
    if (!englishVoices.length) {
      sel.innerHTML = '<option value="">Cargando voces...</option>';
      return;
    }

    const settings = getSettings();
    const preferred =
      englishVoices.find((v) =>
        /natural|neural|samantha|aria|google us english/i.test(v.name),
      ) || englishVoices[0];
    if (!settings.voiceURI && preferred)
      settings.voiceURI = preferred.voiceURI;

    sel.innerHTML = englishVoices
      .map((v) => {
        const selected =
          v.voiceURI === settings.voiceURI ? "selected" : "";
        return `<option value="${v.voiceURI}" ${selected}>${v.name} (${v.lang})</option>`;
      })
      .join("");
  }

  if ("speechSynthesis" in window) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  function showSpeakingBadge(label) {
    const badge = document.getElementById("speakingBadge");
    document.getElementById("speakingBadgeText").textContent = label;
    badge.classList.remove("hidden");
    badge.classList.add("inline-flex");
  }

  function hideSpeakingBadge() {
    const badge = document.getElementById("speakingBadge");
    badge.classList.add("hidden");
    badge.classList.remove("inline-flex");
  }

  function speak(text, opts = {}) {
    if (!("speechSynthesis" in window) || !text) return;
    const clean = String(text).trim();
    if (!clean) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      const settings = getSettings();
      const requestedVoice = opts.voiceURI
        ? availableVoices.find((item) => item.voiceURI === opts.voiceURI)
        : null;
      const selectedVoice = englishVoices.find(
        (item) => item.voiceURI === settings.voiceURI,
      );
      const languageVoice = opts.lang
        ? availableVoices.find(
            (item) =>
              item.lang
                .toLowerCase()
                .startsWith(opts.lang.toLowerCase().slice(0, 2)),
          )
        : null;
      const voice = requestedVoice || languageVoice || selectedVoice;
      if (voice) {
        u.voice = voice;
      }
      u.lang =
        opts.lang ||
        (voice && /^en[-_]/i.test(voice.lang) ? voice.lang : "en-US");
      u.rate = opts.rate || settings.rate || 1.0;
      u.onstart = () => {
        showSpeakingBadge(
          opts.badge ||
            `Escuchando: ${clean.slice(0, 28)}${clean.length > 28 ? "…" : ""}`,
        );
        if (typeof opts.onstart === "function") opts.onstart();
      };
      u.onboundary = (event) => {
        if (typeof opts.onboundary === "function") opts.onboundary(event);
      };
      u.onend = () => {
        hideSpeakingBadge();
        if (typeof opts.onend === "function") opts.onend();
      };
      u.onerror = () => {
        hideSpeakingBadge();
        if (typeof opts.onend === "function") opts.onend();
      };
      window.speechSynthesis.speak(u);
    } catch (e) {
      hideSpeakingBadge();
      if (typeof opts.onend === "function") opts.onend();
    }
  }

  function getSelectedVoiceLanguage() {
    const settings = getSettings();
    const voice = englishVoices.find(
      (item) => item.voiceURI === settings.voiceURI,
    );
    return voice && voice.lang ? voice.lang : "en-US";
  }

  return { speak, hideSpeakingBadge, getSelectedVoiceLanguage };
}
