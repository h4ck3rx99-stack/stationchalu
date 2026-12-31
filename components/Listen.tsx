import { useEffect, useState } from "react";
import { INSTANT } from "../lib/client/taps";
import { PHONE } from "../lib/i18n/phone";
import type { Lang } from "../lib/i18n/reasons";
import { SpeakerIcon, StopIcon } from "./icons";
import { Button } from "./ui";

/**
 * Reads the instruction aloud with the browser's own voice. Give it a `key`
 * made of the text, so that a new instruction stops the old voice.
 */
export function Listen({ text, lang }: { text: string; lang: Lang }) {
  const [speaking, setSpeaking] = useState(false);
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;
  useEffect(() => () => { if ("speechSynthesis" in window) window.speechSynthesis.cancel(); }, []);
  if (!supported) return null;

  const toggle = (): void => {
    const voice = window.speechSynthesis;
    voice.cancel();
    if (speaking) return setSpeaking(false);
    const speech = new SpeechSynthesisUtterance(text);
    speech.lang = lang === "hi" ? "hi-IN" : "en-IN";
    speech.voice = voice.getVoices().find((each) => each.lang.replace("_", "-").startsWith(speech.lang)) ?? null;
    speech.rate = 0.95;
    speech.onend = () => setSpeaking(false);
    speech.onerror = () => setSpeaking(false);
    voice.speak(speech);
    setSpeaking(true);
  };
  return (
    <Button always {...INSTANT} className="h-11 px-2" onClick={toggle} data-testid="listen" data-speech={text}>
      {speaking ? <StopIcon className="size-5" /> : <SpeakerIcon className="size-5" />}
      {PHONE[speaking ? "stopReading" : "readAloud"][lang]}
    </Button>
  );
}
