import React from "react";

/** The 외형 tab of a character or persona: looks used only when drawing illustrations and selfies. */
export function AppearanceField({
  value,
  onChange,
  who,
  labelClassName,
  helperClassName,
}: {
  value: string;
  onChange: (v: string) => void;
  who: "character" | "persona";
  labelClassName?: string;
  helperClassName?: string;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <label className={labelClassName}>
        <span>외형 (삽화용)</span>
        <span className={helperClassName} style={{ margin: 0 }}>
          {value.length}/2000
        </span>
      </label>
      <textarea
        className="textarea"
        rows={6}
        maxLength={2000}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={
          who === "character"
            ? "예: 1boy, black short hair, golden eyes, tall, slim, black suit, silver earring"
            : "예: 1girl, long black hair, black eyes, petite, messy sleepwear"
        }
      />
      <p className={helperClassName} style={{ margin: 0, lineHeight: 1.6 }}>
        삽화{who === "character" ? "·셀카" : ""}를 그릴 때만 쓰여요. 대화하는 AI에게는 보내지 않아요.
        <br />
        영어 태그로 쓰면 그림 프롬프트에 그대로 들어가요. 한국어로 쓰면 이미지 생성 설정의 <b>프롬프트 자동 번역</b>이 켜져 있을 때
        영어로 바꿔서 넣어요.
        {who === "persona" && (
          <>
            <br />
            장면에 내가 나올 때만 반영돼요.
          </>
        )}
      </p>
    </div>
  );
}
