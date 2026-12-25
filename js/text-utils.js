export function normalizeEnglishText(raw) {
  return String(raw || "")
    .replace(/[\u201C\u201D\u201E\u201F\u00AB\u00BB]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B`]/g, "'")
    .replace(/[\u2013\u2014\u2015\u2212]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u00A0/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function splitIntoSentences(text) {
  const clean = normalizeEnglishText(text);
  if (!clean) return [""];
  const parts = clean.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g);
  if (!parts) return [clean];
  return parts.map((p) => p.trim()).filter(Boolean);
}

export function computeWordBoundaries(str) {
  const result = [];
  const regex = /\S+/g;
  let m;
  while ((m = regex.exec(str)) !== null) {
    const rawWord = m[0];
    const cleanWord = rawWord.replace(
      /^[^a-zA-Z0-9']+|[^a-zA-Z0-9']+$/g,
      "",
    );
    result.push({
      word: rawWord,
      cleanWord: cleanWord || rawWord,
      start: m.index,
      end: m.index + rawWord.length - 1,
    });
  }
  return result;
}

export function escapeHtml(s) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
