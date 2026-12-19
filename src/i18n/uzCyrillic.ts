// ---------------------------------------------------------------------------
// Uzbek Latin → Uzbek Cyrillic.
//
// The weaving department is shown in Cyrillic, the rest of the site in Latin.
// The strings in translations.ts are Latin and are converted once at load, so
// there is a single Uzbek text to maintain and a new key needs no second entry.
//
// Letters convert by rule. Words that the rules get wrong — loanwords with
// their own Cyrillic spelling, and names that stay in Latin — are listed below.
// ---------------------------------------------------------------------------

// Stems whose Cyrillic spelling is not letter-for-letter. Matched at the start
// of a word, so case endings still follow: "sexlar" → "цехлар".
const STEMS: [RegExp, string][] = [
  [/^sex/i, "цех"],
  [/^tabel/i, "табель"],
  [/^oktabr/i, "октябрь"],
  [/^(sentabr)/i, "сентябрь"],
  [/^noyabr/i, "ноябрь"],
  [/^dekabr/i, "декабрь"],
  [/^yanvar/i, "январь"],
  [/^fevral/i, "февраль"],
  [/^aprel/i, "апрель"],
  [/^iyun/i, "июнь"],
  [/^iyul/i, "июль"],
  [/^pareto[ʻʼ]?/i, "парето"],
  [/^stansiya/i, "станция"],
  [/^screenshot/i, "скриншот"],
];

// Left in Latin: product and method names, file formats, keyboard keys,
// station codes. A Latin name may carry an Uzbek ending ("Excelga").
// Case matters: "ENG" is a design code, "eng" is the word "most".
const KEEP = /^(Excel|Telegram|[Ff]ishbone|Gray|Tab|Enter|English|selvedge|CSV|PDF|JPG|xlsx|PFMEA|RPN|SING|DES|ENG)(ga|da|dan|ni|ning)?$/;

const PAIRS: Record<string, string> = {
  "oʻ": "ў", "gʻ": "ғ", sh: "ш", ch: "ч", yo: "йо", yu: "ю", ya: "я", ye: "е", ts: "ц",
};
const LETTERS: Record<string, string> = {
  a: "а", b: "б", c: "к", d: "д", e: "е", f: "ф", g: "г", h: "ҳ", i: "и", j: "ж",
  k: "к", l: "л", m: "м", n: "н", o: "о", p: "п", q: "қ", r: "р", s: "с", t: "т",
  u: "у", v: "в", w: "в", x: "х", y: "й", z: "з", "ʼ": "ъ",
};

const isUpper = (s: string) => s !== s.toLowerCase();

function letters(word: string): string {
  let out = "";
  for (let i = 0; i < word.length; ) {
    const two = word.slice(i, i + 2);
    // "yoʻ" is й + ў, not "йо" + a stray ʻ.
    const pair = word[i + 2] === "ʻ" ? undefined : PAIRS[two.toLowerCase()];
    if (pair) {
      // "йо" is two letters: "Yo" → "Йо", "YO" → "ЙО".
      out += !isUpper(two[0]) ? pair
        : pair.length > 1 && !isUpper(two[1]) ? pair[0].toUpperCase() + pair.slice(1) : pair.toUpperCase();
      i += 2;
      continue;
    }
    const ch = word[i];
    // э at the start of a word; е after a consonant.
    const cyr = ch.toLowerCase() === "e" && i === 0 ? "э" : LETTERS[ch.toLowerCase()] ?? ch;
    out += isUpper(ch) ? cyr.toUpperCase() : cyr;
    i++;
  }
  return out;
}

function convertWord(raw: string): string {
  const keep = KEEP.exec(raw);
  if (keep) return keep[1] + letters(keep[2] || "");
  // A lone capital is a code (S×O×D, 6M, "A mashina"), not a word.
  if (/^[A-Z]$/.test(raw)) return raw;
  // The dictionary writes the apostrophe several ways; after o and g it is
  // part of the letter (oʻ, gʻ), elsewhere it is the glottal stop.
  const word = raw.replace(/([og])['‘’ʻʼ]/gi, "$1ʻ").replace(/['‘’]/g, "ʼ");
  for (const [re, cyr] of STEMS) {
    const m = re.exec(word);
    if (!m) continue;
    const stem = word === word.toUpperCase() ? cyr.toUpperCase()
      : isUpper(word[0]) ? cyr[0].toUpperCase() + cyr.slice(1) : cyr;
    return stem + letters(word.slice(m[0].length));
  }
  return letters(word);
}

// Placeholders ({n}) and the literal default credentials pass through as-is.
export function toUzCyrillic(text: string): string {
  return text.replace(
    /\{\w+\}|admin \/ admin|[A-Za-z]+(?:['‘’ʻʼ][A-Za-z]*)*/g,
    (m) => {
      if (m.startsWith("{") || m === "admin / admin") return m;
      // A closing quote is not part of the word, unless it completes oʻ / gʻ.
      const tail = /[^og]['’]$/i.test(m) ? m.slice(-1) : "";
      return convertWord(tail ? m.slice(0, -1) : m) + tail;
    },
  );
}

export function dictToUzCyrillic<T extends Record<string, string>>(dict: T): T {
  return Object.fromEntries(
    Object.entries(dict).map(([k, v]) => [k, toUzCyrillic(v)]),
  ) as T;
}
