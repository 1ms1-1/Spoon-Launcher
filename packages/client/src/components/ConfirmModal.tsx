import React, { useEffect } from "react";
import { useSpoonStore } from "../store/useSpoonStore";
import { CloseIcon } from "./Icons";

export function ConfirmModal() {
  const { confirmDialog, resolveConfirm } = useSpoonStore();

  useEffect(() => {
    if (!confirmDialog) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") resolveConfirm(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmDialog, resolveConfirm]);

  if (!confirmDialog) return null;

  return (
    <div
      className="modal-backdrop"
      style={{ zIndex: 90 }}
      onClick={() => resolveConfirm(false)}
    >
      <div
        className="modal-box"
        style={{ maxWidth: confirmDialog.choices?.length ? 480 : 400 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            padding: "16px 18px 12px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            borderBottom: "1px solid var(--sp-border)",
          }}
        >
          <strong style={{ fontSize: 15 }}>{confirmDialog.title}</strong>
          <button
            className="btn btn-ghost btn-icon"
            style={{ width: 28, height: 28 }}
            onClick={() => resolveConfirm(false)}
          >
            <CloseIcon size={16} />
          </button>
        </div>

        <div style={{ padding: "16px 18px 18px", fontSize: 13.5, lineHeight: 1.6, color: "var(--sp-text-2)", whiteSpace: "pre-wrap" }}>
          {confirmDialog.message}
        </div>

        <div
          style={{
            padding: "12px 18px 16px",
            display: "flex",
            justifyContent: "flex-end",
            flexWrap: "wrap",
            gap: 8,
            borderTop: "1px solid var(--sp-border)",
            background: "var(--sp-surface)",
          }}
        >
          <button className="btn btn-surface" onClick={() => resolveConfirm(false)}>
            {confirmDialog.cancelText || "취소"}
          </button>
          {confirmDialog.choices?.map((ch) => (
            <button
              key={ch.key}
              className="btn btn-surface"
              style={confirmDialog.danger ? { color: "#ef4444" } : undefined}
              onClick={() => resolveConfirm(ch.key)}
            >
              {ch.text}
            </button>
          ))}
          <button
            className={`btn ${confirmDialog.danger ? "btn-danger" : "btn-primary"}`}
            style={
              confirmDialog.danger
                ? { background: "#ef4444", color: "#ffffff" }
                : undefined
            }
            onClick={() => resolveConfirm(true)}
            autoFocus
          >
            {confirmDialog.confirmText || "확인"}
          </button>
        </div>
      </div>
    </div>
  );
}
