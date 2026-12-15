import React, { Suspense, lazy, useState } from "react";
import { AlertCircle, KeyRound, Sparkles, User as UserIcon } from "lucide-react";
import { api } from "../api";
import { translations, type Lang } from "../i18n";
import type { User } from "../types";
import { AmbientPastelBackground } from "./AmbientPastelBackground";
import type { MascotReaction } from "./mascot/AvatarMascotWalker";

const AvatarMascotWalker = lazy(() =>
  import("./mascot/AvatarMascotWalker").then((m) => ({
    default: m.AvatarMascotWalker,
  }))
);

interface Props {
  lang: Lang;
  onLogin: (user: User) => void;
}

export const LoginView: React.FC<Props> = ({ lang, onLogin }) => {
  const t = translations[lang];
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [reaction, setReaction] = useState<MascotReaction | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.login(username.trim(), password);
      onLogin(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
      setReaction({
        id: Date.now(),
        type: "oops",
        label: lang === "th" ? "เอ๊ะ รหัสผิดนะ! 😅" : "Oops, wrong login! 😅",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-dvh flex items-center justify-center p-4">
      <AmbientPastelBackground />

      <div className="relative z-10 w-full max-w-[430px]">
        <div className="glass-card relative p-6 sm:p-7 space-y-5">
          {/* 3D Chibi Avatar Mascot walking along the top edge of the Login card (lazy-loaded) */}
          <Suspense fallback={null}>
            <AvatarMascotWalker
              mode="card-top"
              lang={lang}
              isTyping={isTyping}
              reaction={reaction}
            />
          </Suspense>
          <div className="flex items-center gap-3.5">
            <div className="brand-badge">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight leading-tight">
                {t.loginTitle}
              </h1>
              <p className="text-xs text-[var(--ink-2)] mt-0.5">{t.loginSubtitle}</p>
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-xl bg-rose-500/12 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-semibold px-3.5 py-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--ink-2)]">
                <UserIcon className="w-3.5 h-3.5" />
                {t.username}
              </span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                onFocus={() => setIsTyping(true)}
                onBlur={() => setIsTyping(false)}
                required
                autoFocus
                autoComplete="username"
                placeholder="admin"
                className="glass-input"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--ink-2)]">
                <KeyRound className="w-3.5 h-3.5" />
                {t.password}
              </span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onFocus={() => setIsTyping(true)}
                onBlur={() => setIsTyping(false)}
                required
                autoComplete="current-password"
                placeholder="••••••••"
                className="glass-input"
              />
            </label>

            <button
              type="submit"
              disabled={loading}
              className="glass-btn glass-btn-primary w-full py-2.5 text-sm"
            >
              {loading ? t.signingIn : t.signIn}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
