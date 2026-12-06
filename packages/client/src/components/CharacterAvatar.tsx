import React from "react";

export function CharacterAvatar({
  name,
  avatarUrl,
  accentColor = "#355070",
  size = 38,
  rounded = "full",
}: {
  name: string;
  avatarUrl?: string | null;
  accentColor?: string;
  size?: number;
  rounded?: "full" | "md";
}) {
  const radius = rounded === "full" ? "9999px" : "12px";
  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          objectFit: "cover",
          flexShrink: 0,
          display: "block",
        }}
      />
    );
  }
  const initial = (name || "?").trim().slice(0, 1);
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: `linear-gradient(135deg, ${accentColor}, #1e293b)`,
        color: "#ffffff",
        fontSize: Math.max(12, Math.round(size * 0.38)),
        fontWeight: 700,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        userSelect: "none",
      }}
    >
      {initial}
    </div>
  );
}

export function CharacterCardArt({
  name,
  avatarUrl,
  accentColor = "#355070",
}: {
  name: string;
  avatarUrl?: string | null;
  accentColor?: string;
}) {
  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
      />
    );
  }
  const initial = (name || "?").trim().slice(0, 1);
  return (
    <svg viewBox="0 0 300 400" style={{ width: "100%", height: "100%", display: "block" }} preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={`grad-${accentColor.replace("#", "")}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={accentColor} />
          <stop offset="100%" stopColor="#1b2234" />
        </linearGradient>
      </defs>
      <rect width="300" height="400" fill={`url(#grad-${accentColor.replace("#", "")})`} />
      <circle cx="220" cy="86" r="95" fill="rgba(255,255,255,0.08)" />
      <circle cx="150" cy="150" r="54" fill="rgba(255,255,255,0.14)" />
      <path d="M74 345 C82 252, 218 252, 226 345 Z" fill="rgba(255,255,255,0.11)" />
      <text
        x="150"
        y="168"
        textAnchor="middle"
        fontSize="44"
        fontWeight="800"
        fill="rgba(255,255,255,0.9)"
        fontFamily="sans-serif"
      >
        {initial}
      </text>
    </svg>
  );
}
