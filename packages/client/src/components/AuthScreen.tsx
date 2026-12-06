import React, { useState } from "react";
import { api } from "../store/api";
import { useSpoonStore } from "../store/useSpoonStore";
import { SpoonLogoIcon } from "./Icons";

function SetupRequiredScreen() {
  return (
    <div
      style={{
        height: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--sp-surface)",
        padding: 16,
      }}
    >
      <div className="card" style={{ width: "100%", maxWidth: 420, padding: 28, display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ fontSize: 16, fontWeight: 800 }}>로그인 잠금을 먼저 켜 주세요</div>
        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, color: "var(--sp-text-muted)" }}>
          이 스푼 런처는 다른 기기나 외부 주소에서 열렸어요. 저장된 API 키를 지키기 위해, 비밀번호를 정하기 전까지는 이 PC 밖에서 쓸 수 없어요.
        </p>
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.7 }}>
          <li>
            <strong>내 PC에서 실행 중이라면:</strong> 그 PC에서 http://127.0.0.1:4910 을 열고 [설정 → 서버 · 보안]의 '간단 로그인 잠금'을 켜세요.
          </li>
          <li>
            <strong>Docker · 서버 · Hugging Face라면:</strong> SPOON_PASSWORD 환경변수에 8자 이상 비밀번호를 넣고 다시 시작하세요.
          </li>
        </ul>
      </div>
    </div>
  );
}

export function AuthScreen() {
  const { checkAuth, setupRequired } = useSpoonStore();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      await api("/api/auth/login", { method: "POST", body: JSON.stringify({ username, password }) });
      await checkAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : "로그인 실패");
    } finally {
      setLoading(false);
    }
  };

  if (setupRequired) return <SetupRequiredScreen />;

  return (
    <div
      style={{
        height: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--sp-surface)",
        padding: 16,
      }}
    >
      <form
        onSubmit={onSubmit}
        className="card"
        style={{ width: "100%", maxWidth: 360, padding: 28, display: "flex", flexDirection: "column", gap: 14 }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span
            style={{
              width: 36,
              height: 36,
              borderRadius: 12,
              background: "var(--sp-accent)",
              color: "var(--sp-accent-text)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <SpoonLogoIcon size={18} />
          </span>
          <div>
            <div style={{ fontSize: 16, fontWeight: 800 }}>스푼 런처</div>
            <div style={{ fontSize: 12, color: "var(--sp-text-muted)" }}>로그인하고 대화를 이어가세요</div>
          </div>
        </div>

        <div>
          <label style={{ display: "block", fontSize: 12, fontWeight: 700, marginBottom: 5 }}>아이디</label>
          <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} required />
        </div>
        <div>
          <label style={{ display: "block", fontSize: 12, fontWeight: 700, marginBottom: 5 }}>비밀번호</label>
          <input
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error && <div style={{ fontSize: 12, color: "#ef4444", fontWeight: 600 }}>{error}</div>}
        <button className="btn btn-primary" style={{ width: "100%", padding: "11px 0" }} disabled={loading}>
          {loading ? "확인 중..." : "로그인"}
        </button>
      </form>
    </div>
  );
}
