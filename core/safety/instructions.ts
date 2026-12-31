import { canonicalWord, canonicalWords, readings, wordSet } from "./normalise";

/** Finds text that tells the reader to do something, in English, Hinglish or Hindi. */

const COMMANDS = wordSet(
  "power shut consider refrain cycle yank jumper raise lower open check reset restart reboot remove replace touch move put place reseat unplug plug switch turn press pull push",
  "call dial contact use try clean pour cut connect disconnect keep make ensure wait send go do dont bypass tighten inspect",
  "bring carry take follow close mark ignore stop start tell ask give get set hold lift shake hit tap swap insert look see",
  "read write type click visit help let stay leave clear wipe blow cool charge confirm verify test never always share reply",
  "note repeat continue proceed run install update adjust loosen fix repair shift return report avoid allow escalate assign",
);
const LEAD_IN = wordSet(
  "please pls plz kindly just then now also first next finally and so step ok okay thanks thank you ji simply quickly",
  "carefully immediately technician partner team operator user bas zara",
);
/** "Check 2: green light" and "Report received" are facts. */
const FACT_AFTER = wordSet(
  "result results answer answers done given received was is has had were shows showed says said by from at",
);
const ADVICE = wordSet(
  "please pls plz kindly should must shall recommend recommended recommends suggest suggested suggests advise advised",
  "advisable lets needs ought try chahiye chahie zaroor zaruri kripya krupya कृपया चाहिए चाहिये जरूर जरूरी",
);

const STEMS_LATIN =
  "kar khol hata laga nikal nikaal dal daal chhu chu dekh rakh jod kat kaat kas badal badl utha pakad pakd daba hila ghuma bula likh bhej ja chala jala phek fek ruk rok bata bta sun de le mar maar bana dho saaf band chhod choose a";
const STEMS_DEVANAGARI =
  "कर खोल हटा लगा निकाल डाल छू छु देख रख जोड़ काट कस बदल उठा पकड़ दबा हिला घुमा बुला लिख भेज जा चला जला फेंक रुक रोक बता सुन मार बना धो छोड़ आ";

const COMMAND_FORMS: ReadonlySet<string> = new Set(
  [
    ...STEMS_LATIN.split(" ").flatMap((stem) =>
      ["o", "iye", "iyega", "iyo", "ein", "en", "yen", "yein", "iega"].map((ending) => stem + ending),
    ),
    ...STEMS_DEVANAGARI.split(" ").flatMap((stem) =>
      ["ो", "ओ", "ें", "एं", "िए", "िये", "इए", "इये", "िएगा", "इएगा"].map((ending) => stem + ending),
    ),
    ..."kijiye kijiyega kijie kariye karie dijiye dijie dijiyega lijiye lijie lijiyega deejiye leejiye keejiye".split(" "),
    ..."कीजिए कीजिये कीजिएगा दीजिए दीजिये दीजिएगा लीजिए लीजिये लीजिएगा करिए करिये".split(" "),
  ].map(canonicalWord),
);

const STEMS: ReadonlySet<string> = new Set(
  `${STEMS_LATIN} ${STEMS_DEVANAGARI} kholke kholkar band reset restart off on close`.split(" ").map(canonicalWord),
);
/** "kar do", "laga lo", "खोल दें": a stem followed by one of these is a command. */
const HELPERS = wordSet("do lo den dein lein len dena lena dijiye lijiye maro lijie dijie दो लो दें लें देना लेना");
const MUST = wordSet("hai hoga padega padegi padta padti pada chahiye he है होगा पड़ेगा पड़ेगी पड़ता पड़ती चाहिए");

function isCommandSentence(words: readonly string[]): boolean {
  if (words.some((word) => ADVICE.has(word))) {
    return true;
  }
  let first = 0;
  while (first < words.length && (LEAD_IN.has(words[first]) || /^\d+$/u.test(words[first]))) {
    first += 1;
  }
  const next = words[first + 1] ?? "";
  if (COMMANDS.has(words[first] ?? "") && !FACT_AFTER.has(next) && !/^\d+$/u.test(next)) {
    return true;
  }
  return words.some((word, i) => {
    const following = words[i + 1] ?? "";
    if (COMMAND_FORMS.has(word)) {
      return true;
    }
    if (STEMS.has(word) && HELPERS.has(following)) {
      return true;
    }
    // "karna hai", "जोड़ना होगा"
    if (/(?:n[ai]|ना|नी)$/u.test(word) && STEMS.has(word.replace(/(?:n[ai]|ना|नी)$/u, "")) && MUST.has(following)) {
      return true;
    }
    if (/^(you|u|ap|आप)$/u.test(word) && /^(can|may|could|need|have|will|khud|खुद)$/u.test(following)) {
      return true;
    }
    return (
      (/^(need|have|has|required|better|remember)$/u.test(word) && following === "to") ||
      (/^(would|will|may|might|can)$/u.test(word) && following === "help") ||
      (word === "mat" && i + 1 < words.length)
    );
  });
}

export function hasInstruction(text: string): boolean {
  return readings(text).some((variant) =>
    variant
      .split(/[.!?;:,\n\u0964\u0965\u2013\u2014]+|\s-+\s|\b(?:and|then|aur|phir)\b/u)
      .map(canonicalWords)
      .some((words) => words.length > 0 && isCommandSentence(words)),
  );
}
