import React, { useState } from "react";
import { PROVIDER_PRESETS, type ProviderKind } from "@spoon/shared";
import { api } from "../store/api";
import { suggestConnectionName } from "../store/connectionNames";
import { useSpoonStore } from "../store/useSpoonStore";
import { CheckIcon, CloseIcon, ExternalLinkIcon, ProviderIcon, SpoonLogoIcon } from "./Icons";

export function OnboardingModal() {
  const { onboardingOpen, setOnboardingOpen, updateSettings, refreshModels, personas, refreshLibrary, toast, connections } =
    useSpoonStore();
  const [step, setStep] = useState<1 | 2>(1);
  const [provider, setProvider] = useState<ProviderKind>("anthropic");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [connName, setConnName] = useState("");
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<string | null>(null);

  const defaultPersona = personas.find((p) => p.isDefault) ?? personas[0];
  const [personaName, setPersonaName] = useState(defaultPersona?.name ?? "유저");
  const [personaDesc, setPersonaDesc] = useState(defaultPersona?.description ?? "");

  if (!onboardingOpen) return null;

  const preset = PROVIDER_PRESETS.find((p) => p.kind === provider) ?? PROVIDER_PRESETS[1];
  const quickProviders: ProviderKind[] = ["anthropic", "gemini", "openai", "deepseek", "openrouter", "nanogpt", "linkapi", "custom"];
  const effectiveBaseUrl = baseUrl || preset.defaultBaseUrl;
  const suggestedName = suggestConnectionName(provider, effectiveBaseUrl, connections);

  const handleSaveConnection = async () => {
    setTesting(true);
    setTestMsg(null);
    const name = connName.trim().slice(0, 100) || suggestedName;
    try {
      const test = await api<{ ok: boolean; message: string }>("/api/connections/test", {
        method: "POST",
        body: JSON.stringify({ provider, baseUrl: effectiveBaseUrl, apiKey }),
      });
      setTestMsg(test.message);
      await api("/api/connections", {
        method: "POST",
        body: JSON.stringify({
          name,
          provider,
          baseUrl: effectiveBaseUrl,
          apiKey,
          enabled: true,
        }),
      });
      await refreshModels();
      toast(`"${name}" 연결 완료!`);
      setConnName("");
      setStep(2);
    } catch (err) {
      setTestMsg(err instanceof Error ? err.message : "연결에 실패했어요. 키를 다시 확인해 주세요.");
    } finally {
      setTesting(false);
    }
  };

  const handleFinish = async () => {
    if (defaultPersona && personaName.trim()) {
      await api(`/api/personas/${defaultPersona.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: personaName.trim(), description: personaDesc }),
      });
      await refreshLibrary();
    }
    await updateSettings({ onboardingCompleted: true });
    setOnboardingOpen(false);
    toast("스푼 런처 준비 완료! 캐릭터 카드를 눌러 바로 대화해 보세요.");
  };

  return (
    <div className="modal-backdrop" onClick={() => setOnboardingOpen(false)}>
      <div className="modal-box" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid var(--sp-border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span
              style={{
                width: 26,
                height: 26,
                borderRadius: 9,
                background: "var(--sp-accent)",
                color: "var(--sp-accent-text)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <SpoonLogoIcon size={14} />
            </span>
            <span className="badge badge-accent">{step} / 2단계</span>
            <strong style={{ fontSize: 14.5 }}>스푼 런처 시작하기</strong>
          </div>
          <button className="btn btn-ghost btn-icon" onClick={() => setOnboardingOpen(false)}>
            <CloseIcon size={17} />
          </button>
        </div>

        {step === 1 ? (
          <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>사용할 AI API를 연결해 주세요</h3>
              <p style={{ margin: "6px 0 0", fontSize: 12.5, color: "var(--sp-text-muted)", lineHeight: 1.55 }}>
                어려운 설정 없이 쓰시는 곳만 골라 API 키를 붙여넣으면 끝이에요. 아직 키가 없다면{" "}
                <strong>무료 연습 모드</strong>로 먼저 화면을 구경해 보세요!
              </p>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(108px, 1fr))", gap: 7 }}>
              {quickProviders.map((pk) => {
                const pr = PROVIDER_PRESETS.find((x) => x.kind === pk)!;
                const active = provider === pk;
                return (
                  <button
                    key={pk}
                    onClick={() => {
                      setProvider(pk);
                      setBaseUrl(pr.defaultBaseUrl);
                      setTestMsg(null);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 7,
                      padding: "9px 10px",
                      borderRadius: 12,
                      border: `1.5px solid ${active ? "var(--sp-accent)" : "var(--sp-border)"}`,
                      background: active ? "var(--sp-accent-soft)" : "var(--sp-surface)",
                      fontSize: 12,
                      fontWeight: 700,
                    }}
                  >
                    <ProviderIcon provider={pk} size={17} />
                    <span>{pr.shortName}</span>
                  </button>
                );
              })}
            </div>

            <div
              style={{
                padding: "10px 12px",
                borderRadius: 12,
                background: "var(--sp-surface)",
                fontSize: 12,
                color: "var(--sp-text-2)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <span>{preset.helpText}</span>
              {preset.keyUrl && (
                <a
                  href={preset.keyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-soft btn-sm"
                  style={{ flexShrink: 0 }}
                >
                  <span>키 발급</span>
                  <ExternalLinkIcon size={12} />
                </a>
              )}
            </div>

            {(provider === "custom" || provider === "linkapi" || provider === "aihubmix" || provider === "cometapi") && (
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 700, marginBottom: 5 }}>서버 주소 (Base URL)</label>
                <input
                  className="input"
                  value={baseUrl || preset.defaultBaseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.example.com/v1"
                />
              </div>
            )}

            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 700, marginBottom: 5 }}>API 키 붙여넣기</label>
              <input
                className="input"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-... 또는 AIza..."
              />
            </div>

            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 700, marginBottom: 5 }}>
                연결 이름 <span style={{ fontWeight: 500, color: "var(--sp-text-muted)" }}>(선택 · 키를 여러 개 쓸 때 구분용)</span>
              </label>
              <input
                className="input"
                value={connName}
                maxLength={100}
                onChange={(e) => setConnName(e.target.value)}
                placeholder={`비워 두면 "${suggestedName}"`}
              />
            </div>

            {testMsg && (
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--sp-accent)" }}>{testMsg}</div>
            )}

            <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
              <button
                className="btn btn-surface"
                style={{ flex: 1 }}
                onClick={async () => {
                  await updateSettings({ onboardingCompleted: true });
                  setOnboardingOpen(false);
                  toast("무료 연습 모드로 자유롭게 둘러보세요!");
                }}
              >
                키 없이 연습 모드로 둘러보기
              </button>
              <button
                className="btn btn-primary"
                style={{ flex: 1 }}
                disabled={testing || (preset.needsApiKey && !apiKey.trim())}
                onClick={() => void handleSaveConnection()}
              >
                <CheckIcon size={15} />
                <span>{testing ? "연결 확인 중..." : "연결 테스트 & 다음"}</span>
              </button>
            </div>
          </div>
        ) : (
          <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>캐릭터가 부를 내 이름을 정해 주세요</h3>
              <p style={{ margin: "6px 0 0", fontSize: 12.5, color: "var(--sp-text-muted)" }}>
                나중에 페르소나 메뉴에서 여러 개를 만들고 방마다 바꿀 수 있어요.
              </p>
            </div>

            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 700, marginBottom: 5 }}>내 이름</label>
              <input className="input" value={personaName} onChange={(e) => setPersonaName(e.target.value)} />
            </div>

            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 700, marginBottom: 5 }}>간단한 소개 (선택)</label>
              <textarea
                className="textarea"
                rows={3}
                value={personaDesc}
                onChange={(e) => setPersonaDesc(e.target.value)}
                placeholder="예: 다정하고 장난기 많은 대학생."
              />
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn btn-surface" onClick={() => setStep(1)}>
                이전
              </button>
              <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => void handleFinish()}>
                완료하고 채팅 시작하기
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
