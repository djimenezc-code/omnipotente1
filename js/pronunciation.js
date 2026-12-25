const CONTRACTIONS = Object.freeze({
  "i'm": "i am",
  "you're": "you are",
  "he's": "he is",
  "she's": "she is",
  "it's": "it is",
  "we're": "we are",
  "they're": "they are",
  "that's": "that is",
  "there's": "there is",
  "what's": "what is",
  "who's": "who is",
  "don't": "do not",
  "doesn't": "does not",
  "didn't": "did not",
  "can't": "can not",
  cannot: "can not",
  "won't": "will not",
  "wouldn't": "would not",
  "couldn't": "could not",
  "shouldn't": "should not",
  "isn't": "is not",
  "aren't": "are not",
  "wasn't": "was not",
  "weren't": "were not",
  "haven't": "have not",
  "hasn't": "has not",
  "hadn't": "had not",
  "i've": "i have",
  "you've": "you have",
  "we've": "we have",
  "they've": "they have",
  "i'll": "i will",
  "you'll": "you will",
  "he'll": "he will",
  "she'll": "she will",
  "it'll": "it will",
  "we'll": "we will",
  "they'll": "they will",
  "i'd": "i would",
  "you'd": "you would",
  "we'd": "we would",
  "they'd": "they would",
  "let's": "let us",
});

const NUMBERS = Object.freeze({
  "0": "zero",
  "1": "one",
  "2": "two",
  "3": "three",
  "4": "four",
  "5": "five",
  "6": "six",
  "7": "seven",
  "8": "eight",
  "9": "nine",
  "10": "ten",
});

function normalizeTokens(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .split(/\s+/)
    .flatMap((raw) => {
      const clean = raw.replace(/[^a-z0-9']/g, "");
      if (!clean) return [];
      if (Object.prototype.hasOwnProperty.call(CONTRACTIONS, clean))
        return CONTRACTIONS[clean].split(" ");
      if (Object.prototype.hasOwnProperty.call(NUMBERS, clean))
        return [NUMBERS[clean]];
      return [clean];
    });
}

export function createPronunciationFeature({
  getSentence,
  getVoiceLanguage,
  speakWord,
  showNotice,
  escapeHtml,
}) {
  let activeRecording = null;
  let recordingRequestId = 0;
  let isRequestingRecording = false;
  let isRecording = false;
  let myVoiceUrl = null;
  let isRecognizing = false;
  let recognition = null;
  let audioContext = null;
  let analyser = null;
  let meterAnimationId = null;
  let meterSession = null;
  let recordTimer = null;
  let recordSeconds = 0;
  let compareSequence = 0;

  function stopRecordTimer() {
    if (recordTimer !== null) {
      clearInterval(recordTimer);
      recordTimer = null;
    }
  }

  function stopStream(stream) {
    stream.getTracks().forEach((track) => track.stop());
  }

  function stopVolumeMeter(session) {
    if (session && meterSession !== session) return;

    if (meterAnimationId !== null) {
      cancelAnimationFrame(meterAnimationId);
      meterAnimationId = null;
    }
    analyser = null;
    meterSession = null;

    const context = audioContext;
    audioContext = null;
    if (context && context.state !== "closed") {
      try {
        context.close().catch((error) => {
          console.error("Could not close the microphone meter AudioContext.", error);
          showNotice("No se pudo cerrar el medidor de audio.");
        });
      } catch (error) {
        console.error("Could not close the microphone meter AudioContext.", error);
        showNotice("No se pudo cerrar el medidor de audio.");
      }
    }

    const container = document.getElementById("micMeterContainer");
    const bar = document.getElementById("micMeterBar");
    const meter = container && container.querySelector('[role="meter"]');
    if (container) container.classList.add("hidden");
    if (bar) bar.style.width = "0%";
    if (meter) meter.setAttribute("aria-valuenow", "0");
  }

  function startVolumeMeter(stream, session) {
    const container = document.getElementById("micMeterContainer");
    const bar = document.getElementById("micMeterBar");
    const meter = container && container.querySelector('[role="meter"]');
    if (!container || !bar || !meter) return;

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      showNotice(
        "Tu navegador no permite mostrar el medidor; la grabación seguirá funcionando.",
      );
      return;
    }

    try {
      audioContext = new AudioContextClass();
      meterSession = session;
      const source = audioContext.createMediaStreamSource(stream);
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      container.classList.remove("hidden");

      if (audioContext.state === "suspended") {
        audioContext.resume().catch((error) => {
          console.error("Could not resume the microphone meter AudioContext.", error);
          showNotice(
            "No se pudo activar el medidor; la grabación seguirá funcionando.",
          );
        });
      }

      const update = () => {
        if (
          !analyser ||
          !isRecording ||
          activeRecording !== session ||
          meterSession !== session
        )
          return;

        analyser.getByteTimeDomainData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          sum += Math.abs(dataArray[i] - 128);
        }
        const percentage = Math.min(
          100,
          Math.round((sum / dataArray.length) * 4.5),
        );
        bar.style.width = `${percentage}%`;
        meter.setAttribute("aria-valuenow", String(percentage));
        meterAnimationId = requestAnimationFrame(update);
      };

      update();
    } catch (error) {
      console.error("Could not start the microphone volume meter.", error);
      stopVolumeMeter();
      showNotice(
        "No se pudo iniciar el medidor; la grabación seguirá funcionando.",
      );
    }
  }

  function finishRecording(session) {
    if (session.finalized) return;
    session.finalized = true;
    stopStream(session.stream);
    stopRecordTimer();
    stopVolumeMeter(session);
    if (activeRecording === session) activeRecording = null;

    if (session.cancelled) return;

    const status = document.getElementById("recStatus");
    const playButton = document.getElementById("btnPlayMyVoice");
    const compareButton = document.getElementById("btnCompareBoth");
    const mimeType = session.recorder.mimeType || "audio/webm";
    const blob = new Blob(session.chunks, { type: mimeType });
    if (!blob.size) {
      status.textContent = "No se recibió audio";
      showNotice("La grabación quedó vacía. Inténtalo nuevamente.");
      return;
    }

    if (myVoiceUrl) URL.revokeObjectURL(myVoiceUrl);
    myVoiceUrl = URL.createObjectURL(blob);
    document.getElementById("myVoiceAudio").src = myVoiceUrl;
    playButton.disabled = false;
    compareButton.disabled = false;
    status.textContent = `Grabación lista (${recordSeconds}s)`;
  }

  function stopActiveRecording(session, cancelled = false) {
    if (session.stopping) {
      if (cancelled) session.cancelled = true;
      return;
    }

    session.stopping = true;
    session.cancelled = cancelled;
    isRecording = false;
    stopRecordTimer();
    stopVolumeMeter(session);
    document.getElementById("labelRecordBtn").textContent = "Grabar mi voz";
    if (!cancelled)
      document.getElementById("recStatus").textContent =
        "Procesando audio...";

    if (session.recorder.state === "inactive") {
      finishRecording(session);
      return;
    }

    try {
      session.recorder.stop();
    } catch (error) {
      console.error("Could not stop microphone recording.", error);
      stopStream(session.stream);
      if (activeRecording === session) activeRecording = null;
      session.finalized = true;
      showNotice("No se pudo detener la grabación correctamente.");
      document.getElementById("recStatus").textContent =
        "Error al detener la grabación";
    }
  }

  async function toggleRecording() {
    const recordButton = document.getElementById("btnRecordToggle");
    const btnLabel = document.getElementById("labelRecordBtn");
    const status = document.getElementById("recStatus");

    if (isRecording && activeRecording) {
      stopActiveRecording(activeRecording);
      return;
    }
    if (isRequestingRecording || activeRecording) return;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showNotice("Tu navegador no permite grabar audio desde el micrófono.");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      showNotice("Tu navegador no admite grabación de audio.");
      return;
    }

    const requestId = ++recordingRequestId;
    let stream = null;
    let session = null;
    isRequestingRecording = true;
    recordButton.disabled = true;
    status.textContent = "Solicitando permiso al micrófono...";

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (requestId !== recordingRequestId) {
        stopStream(stream);
        return;
      }

      const recorder = new MediaRecorder(stream);
      session = {
        recorder,
        stream,
        chunks: [],
        cancelled: false,
        stopping: false,
        finalized: false,
      };
      activeRecording = session;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) session.chunks.push(event.data);
      };
      recorder.onstop = () => finishRecording(session);
      recorder.onerror = (event) => {
        const message =
          event.error && event.error.message
            ? event.error.message
            : "Error desconocido";
        console.error("Microphone recording failed.", event.error || event);
        stopActiveRecording(session, true);
        showNotice(`Falló la grabación: ${message}`);
        status.textContent = "Error al grabar";
      };

      recorder.start();
      isRequestingRecording = false;
      recordButton.disabled = false;
      isRecording = true;
      recordSeconds = 0;
      btnLabel.textContent = "Detener";
      status.textContent = "Grabando... 0s";
      startVolumeMeter(stream, session);

      recordTimer = setInterval(() => {
        if (!isRecording || activeRecording !== session) return;
        recordSeconds++;
        status.textContent = `Grabando... ${recordSeconds}s`;
        if (recordSeconds >= 30) stopActiveRecording(session);
      }, 1000);
    } catch (error) {
      if (stream) stopStream(stream);
      if (session && activeRecording === session) activeRecording = null;
      if (requestId !== recordingRequestId) return;
      isRequestingRecording = false;
      recordButton.disabled = false;
      stopRecordTimer();
      stopVolumeMeter(session || undefined);
      console.error("Could not start microphone recording.", error);
      showNotice(
        "No se pudo iniciar la grabación. Verifica los permisos del micrófono y vuelve a intentarlo.",
      );
      status.textContent = "No se pudo iniciar";
    }
  }

  function compareNativeAndMine() {
    if (isRecording || isRequestingRecording || activeRecording) return;
    if (!myVoiceUrl) {
      showNotice("Primero graba tu voz para poder compararla.");
      return;
    }
    if (!("speechSynthesis" in window) || typeof speakWord !== "function") {
      showNotice("La voz nativa no está disponible en este navegador.");
      return;
    }

    const sentence = getSentence();
    if (!sentence) return;

    const sequence = ++compareSequence;
    const recordedUrl = myVoiceUrl;
    const status = document.getElementById("recStatus");
    const audio = document.getElementById("myVoiceAudio");
    status.textContent = "1/2 Escuchando voz nativa...";
    speakWord(sentence, {
      badge: "1/2 Voz nativa...",
      onend: () => {
        if (sequence !== compareSequence || myVoiceUrl !== recordedUrl) return;
        status.textContent = "2/2 Escuchando tu voz...";
        audio.currentTime = 0;
        audio.onended = () => {
          status.textContent = "Comparación completada";
        };
        audio.play().catch((error) => {
          console.error("Could not play the recorded voice.", error);
          status.textContent = "No se pudo reproducir tu audio";
          showNotice(
            "El navegador no pudo reproducir la grabación. Vuelve a grabarla e inténtalo otra vez.",
          );
        });
      },
    });
  }

  function resetPronunciationState() {
    recordingRequestId++;
    isRequestingRecording = false;
    document.getElementById("btnRecordToggle").disabled = false;
    compareSequence++;
    stopRecordTimer();

    if (activeRecording) stopActiveRecording(activeRecording, true);
    else stopVolumeMeter();
    isRecording = false;
    recordSeconds = 0;

    if (isRecognizing && recognition) {
      try {
        recognition.abort();
      } catch (error) {
        console.error("Could not abort speech recognition.", error);
        showNotice("No se pudo detener el reconocimiento de voz.");
      }
    }
    isRecognizing = false;
    recognition = null;

    if (myVoiceUrl) {
      URL.revokeObjectURL(myVoiceUrl);
      myVoiceUrl = null;
    }

    const audio = document.getElementById("myVoiceAudio");
    if (audio) {
      audio.pause();
      audio.onended = null;
      audio.removeAttribute("src");
      audio.load();
    }

    const playButton = document.getElementById("btnPlayMyVoice");
    const compareButton = document.getElementById("btnCompareBoth");
    const recordLabel = document.getElementById("labelRecordBtn");
    const recordStatus = document.getElementById("recStatus");
    const resultBox = document.getElementById("evalResultBox");
    const score = document.getElementById("evalScore");
    const evalStatus = document.getElementById("evalStatus");
    const evalLabel = document.getElementById("labelEvalBtn");

    playButton.disabled = true;
    compareButton.disabled = true;
    recordLabel.textContent = "Grabar mi voz";
    recordStatus.textContent = "Listo";
    resultBox.classList.add("hidden");
    resultBox.innerHTML = "";
    score.textContent = "";
    evalStatus.textContent = "Habla la oración actual";
    evalLabel.textContent = "Evaluar oración";
  }

  function evaluatePronunciation() {
    const SpeechRecognitionClass =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    const status = document.getElementById("evalStatus");
    const btnLabel = document.getElementById("labelEvalBtn");
    const resultBox = document.getElementById("evalResultBox");
    const scoreEl = document.getElementById("evalScore");

    if (!SpeechRecognitionClass) {
      showNotice(
        'Tu navegador no soporta reconocimiento de voz automático (funciona mejor en Chrome/Edge). Aún puedes usar "Grabar mi voz".',
      );
      return;
    }

    if (isRecognizing && recognition) {
      recognition.stop();
      return;
    }

    try {
      const currentRecognition = new SpeechRecognitionClass();
      recognition = currentRecognition;
      currentRecognition.lang = getVoiceLanguage();
      currentRecognition.interimResults = true;
      currentRecognition.maxAlternatives = 1;

      currentRecognition.onstart = () => {
        if (recognition !== currentRecognition) return;
        isRecognizing = true;
        btnLabel.textContent = "Escuchando...";
        status.textContent = "Di la oración en voz clara";
      };

      currentRecognition.onresult = (event) => {
        if (recognition !== currentRecognition || !event.results.length) return;
        const lastResult = event.results[event.results.length - 1];
        const spoken = Array.from(event.results)
          .map((result) => result[0].transcript)
          .join(" ")
          .trim();

        if (!lastResult.isFinal) {
          status.textContent = spoken
            ? `Oyendo: "${spoken}"`
            : "Di la oración en voz clara";
          return;
        }

        const targetWords = (getSentence() || "").split(/\s+/).filter(Boolean);
        const spokenTokens = normalizeTokens(spoken);
        const used = Array(spokenTokens.length).fill(false);
        let searchFrom = 0;

        function matchWordParts(parts) {
          if (!parts.length) return false;
          const tempUsed = [...used];
          let tempFrom = searchFrom;

          for (const part of parts) {
            let foundIndex = -1;
            for (let i = tempFrom; i < spokenTokens.length; i++) {
              if (!tempUsed[i] && spokenTokens[i] === part) {
                foundIndex = i;
                break;
              }
            }
            if (foundIndex === -1) {
              for (let i = 0; i < tempFrom; i++) {
                if (!tempUsed[i] && spokenTokens[i] === part) {
                  foundIndex = i;
                  break;
                }
              }
            }
            if (foundIndex === -1) return false;
            tempUsed[foundIndex] = true;
            if (foundIndex >= tempFrom) tempFrom = foundIndex + 1;
          }

          for (let i = 0; i < used.length; i++) used[i] = tempUsed[i];
          searchFrom = tempFrom;
          return true;
        }

        let matches = 0;
        const html = targetWords
          .map((word) => {
            const safeWord = escapeHtml(word);
            if (matchWordParts(normalizeTokens(word))) {
              matches++;
              return `<button type="button" data-eval-word="${safeWord}" title="Escuchar palabra lento" class="text-emerald-600 dark:text-emerald-400 font-semibold hover:underline cursor-pointer">${safeWord}</button>`;
            }
            return `<button type="button" data-eval-word="${safeWord}" title="Clic para escuchar cómo se pronuncia" class="text-amber-600 dark:text-amber-400 underline decoration-dotted hover:bg-amber-100/70 dark:hover:bg-amber-900/40 rounded px-0.5 cursor-pointer">${safeWord}</button>`;
          })
          .join(" ");

        const percentage = targetWords.length
          ? Math.round((matches / targetWords.length) * 100)
          : 0;
        scoreEl.textContent = `${percentage}% coincidencia`;
        resultBox.innerHTML = `<div class="mb-1 flex flex-wrap gap-x-1">${html}</div><div class="text-[11px] text-slate-400">Escuchado: "${escapeHtml(spoken)}" · Toca cualquier palabra para escucharla despacio</div>`;
        resultBox.classList.remove("hidden");

        resultBox.querySelectorAll("button[data-eval-word]").forEach((button) => {
          button.addEventListener("click", () => {
            speakWord(button.dataset.evalWord, {
              rate: 0.75,
              badge: `Repasando: ${button.dataset.evalWord}`,
            });
          });
        });
      };

      currentRecognition.onerror = () => {
        if (recognition !== currentRecognition) return;
        status.textContent = "No se detectó voz o permiso denegado";
      };

      currentRecognition.onend = () => {
        if (recognition !== currentRecognition) return;
        isRecognizing = false;
        btnLabel.textContent = "Evaluar oración";
        status.textContent = "Habla la oración actual";
      };

      currentRecognition.start();
    } catch (error) {
      console.error("Could not start speech recognition.", error);
      isRecognizing = false;
      status.textContent = "Error al iniciar reconocimiento";
      showNotice("No se pudo iniciar el reconocimiento de voz.");
    }
  }

  return {
    toggleRecording,
    evaluatePronunciation,
    compareNativeAndMine,
    resetPronunciationState,
  };
}
