import { OUTPUT_LANGUAGES, isOutputLanguage } from "@spoon/shared";

/** The prompt rule for a room whose replies come in another language ("외국어로 받기"). */

type Lang = (typeof OUTPUT_LANGUAGES)[number]["id"];

const NAME_SPELLING: Record<Lang, string> = {
  en: "one romanized spelling",
  ja: "one katakana (or kanji) spelling",
  zh: "one Chinese-character spelling",
};

/** Added after the chat history when the room has an output language. */
export function outputLanguageRule(lang: string, names: string[]): string | null {
  if (!isOutputLanguage(lang)) return null;
  const L = OUTPUT_LANGUAGES.find((l) => l.id === lang)!.english;
  const nameList = [...new Set(names.map((n) => n.trim()).filter(Boolean))].join(", ");
  return [
    `[Output language: ${L}]`,
    `Write this whole reply in ${L}: narration, dialogue, thoughts and any status or info lines. Earlier messages and the user's messages may be in Korean; read them as usual, but answer in ${L} only.`,
    `Give every name ${NAME_SPELLING[lang]} and keep using it${nameList ? ` (names in this story: ${nameList})` : ""}.`,
    "Keep the story's formatting (*actions*, \"dialogue\", markup and tags) as it is.",
  ].join("\n");
}
