import React, { useEffect, useRef } from "react";
import { OUTPUT_LANGUAGES, type OutputLanguage } from "@spoon/shared";
import { CheckIcon, GlobeIcon } from "./Icons";
import styles from "./OutputLangMenu.module.css";

/** Short chip text for a room's output language: "EN→한" or "출력 언어". */
export function outputLangChipLabel(lang: OutputLanguage): string {
  const l = OUTPUT_LANGUAGES.find((x) => x.id === lang);
  return l ? `${l.short}→한` : "출력 언어";
}

/** "외국어로 받기": the AI writes in another language and the screen shows a Korean translation. */
export function OutputLangMenu({
  value,
  onSelect,
  onClose,
}: {
  value: OutputLanguage;
  onSelect: (lang: OutputLanguage) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    // Wait a tick so the click that opened the menu doesn't close it again.
    const t = window.setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const options: Array<{ id: OutputLanguage; title: string; sub: string }> = [
    { id: "", title: "한국어로 바로 받기", sub: "번역 없이 그대로" },
    ...OUTPUT_LANGUAGES.map((l) => ({
      id: l.id as OutputLanguage,
      title: `${l.label}로 받고 한국어로 보기`,
      sub: `AI는 ${l.label}로 쓰고, 화면엔 번역이 보여요`,
    })),
  ];

  return (
    <div ref={ref} className={styles.menu} role="menu" aria-label="출력 언어">
      <div className={styles.head}>
        <GlobeIcon size={14} />
        <strong>출력 언어</strong>
      </div>
      {options.map((o) => (
        <button
          key={o.id || "ko"}
          type="button"
          role="menuitemradio"
          aria-checked={value === o.id}
          className={`${styles.item} ${value === o.id ? styles.itemOn : ""}`}
          onClick={() => onSelect(o.id)}
        >
          <span className={styles.check}>{value === o.id && <CheckIcon size={14} />}</span>
          <span className={styles.text}>
            <b>{o.title}</b>
            <small>{o.sub}</small>
          </span>
        </button>
      ))}
      <p className={styles.note}>
        번역하느라 AI를 한 번 더 불러서 요금이 조금 더 들어요. AI에게 다시 보내는 대화는 언제나 원문이에요.
      </p>
    </div>
  );
}
