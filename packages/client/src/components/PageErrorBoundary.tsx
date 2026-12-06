import React from "react";

type Props = { children: React.ReactNode; onHome: () => void };
type State = { error: Error | null };

/**
 * Keeps one broken screen from blanking the whole app: the sidebar stays, and this card explains
 * what to try. The most common cause is an older server still running behind newer screen files.
 */
export class PageErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[spoon] screen error", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div style={{ flex: 1, display: "grid", placeItems: "center", padding: 24, overflowY: "auto" }}>
        <div className="card" style={{ maxWidth: 460, width: "100%", padding: 24, display: "flex", flexDirection: "column", gap: 12 }}>
          <strong style={{ fontSize: 16 }}>이 화면을 여는 중에 문제가 생겼어요</strong>
          <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.7, color: "var(--sp-text-2)" }}>
            스푼 런처를 업데이트한 뒤라면, 예전 검은 창(서버)이 아직 켜져 있을 수 있어요. 검은 창을 모두 닫고{" "}
            <b>start-spoon.bat</b>을 다시 실행해 보세요. 대화와 캐릭터는 그대로 남아 있어요.
          </p>
          <code
            style={{
              fontSize: 12,
              padding: "8px 10px",
              borderRadius: 8,
              background: "var(--sp-surface-2)",
              color: "var(--sp-text-muted)",
              wordBreak: "break-all",
            }}
          >
            {error.message || String(error)}
          </code>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => this.setState({ error: null })}>
              다시 시도
            </button>
            <button type="button" className="btn btn-surface btn-sm" onClick={() => window.location.reload()}>
              새로고침
            </button>
            <button
              type="button"
              className="btn btn-surface btn-sm"
              onClick={() => {
                this.setState({ error: null });
                this.props.onHome();
              }}
            >
              홈으로
            </button>
          </div>
        </div>
      </div>
    );
  }
}
