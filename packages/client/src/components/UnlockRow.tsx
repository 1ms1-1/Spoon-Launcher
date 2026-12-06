import React from "react";

/** One on/off switch with an icon, a title and an explanation (Settings). */
export function UnlockRow({
  icon,
  title,
  description,
  note,
  checked,
  onChange,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  note?: React.ReactNode;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 12,
        padding: "14px 16px",
        borderRadius: 13,
        border: `1px solid ${checked ? "var(--sp-accent)" : "var(--sp-border)"}`,
        background: checked ? "var(--sp-accent-soft, var(--sp-surface))" : "var(--sp-surface)",
        cursor: "pointer",
      }}
    >
      <span style={{ marginTop: 2, color: checked ? "var(--sp-accent)" : "var(--sp-text-muted)", flexShrink: 0 }}>{icon}</span>
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
        <strong style={{ fontSize: 14 }}>{title}</strong>
        <span style={{ fontSize: 12.5, lineHeight: 1.6, color: "var(--sp-text-2)" }}>{description}</span>
        {note && <span style={{ fontSize: 12, lineHeight: 1.6, color: "var(--sp-text-muted)" }}>{note}</span>}
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        style={{ width: 18, height: 18, marginTop: 2, flexShrink: 0 }}
        aria-label={title}
      />
    </label>
  );
}
