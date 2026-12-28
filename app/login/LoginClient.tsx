"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  Eye,
  EyeOff,
  FileText,
  Info,
  LoaderCircle,
  LogIn,
  MailCheck,
  ShieldCheck,
  UserPlus,
  Users,
} from "lucide-react";
import TurnstileWidget from "./TurnstileWidget";

type Tab = "login" | "register" | "forgot";
type AuthConfig = {
  emailVerification: boolean;
  passwordReset: boolean;
  turnstileSiteKey: string;
};
type AuthResponse = {
  error?: string;
  userId?: string;
  twoFactorRequired?: boolean;
  verificationRequired?: boolean;
  emailNotVerified?: boolean;
  email?: string;
};

function safeReturnTo(raw: string | null) {
  if (
    !raw ||
    !raw.startsWith("/") ||
    raw.startsWith("//") ||
    raw.startsWith("/\\")
  )
    return "/";
  try {
    const base = window.location.origin;
    const url = new URL(raw, base);
    if (url.origin !== base || url.pathname === "/login") return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}

export default function LoginClient() {
  const [tab, setTab] = useState<Tab>("login");
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [verificationCode, setVerificationCode] = useState("");
  const [config, setConfig] = useState<AuthConfig>({
    emailVerification: false,
    passwordReset: false,
    turnstileSiteKey: "",
  });
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [awaitingEmailVerification, setAwaitingEmailVerification] =
    useState(false);
  const [verificationEmail, setVerificationEmail] = useState("");
  const [verificationUserId, setVerificationUserId] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [resending, setResending] = useState(false);
  const [notice, setNotice] = useState("");
  const [resetStage, setResetStage] = useState<"request" | "verify">("request");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [ssoNotice] = useState(() => {
    try {
      return typeof window === "undefined"
        ? ""
        : new URLSearchParams(window.location.search).get("sso_error") || "";
    } catch {
      return "";
    }
  });

  useEffect(() => {
    let active = true;
    fetch("/api/auth/config", { cache: "no-store" })
      .then((response) => response.json())
      .then((value) => {
        const next = value as Partial<AuthConfig>;
        if (active)
          setConfig({
            emailVerification: Boolean(next.emailVerification),
            passwordReset: Boolean(next.passwordReset),
            turnstileSiteKey: next.turnstileSiteKey || "",
          });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  function resetTurnstile() {
    setTurnstileToken("");
    setTurnstileReset((value) => value + 1);
  }

  function switchTab(next: Tab) {
    if (next === tab) return;
    setTab(next);
    setError("");
    setNotice("");
    setPassword("");
    setShowPassword(false);
    setTwoFactorRequired(false);
    setVerificationCode("");
    setAwaitingEmailVerification(false);
    setVerificationUserId("");
    setEmailCode("");
    setResetStage("request");
    setResetCode("");
    setNewPassword("");
    setConfirmPassword("");
    resetTurnstile();
  }

  function requireTurnstile() {
    if (config.turnstileSiteKey && !turnstileToken) {
      setError("请先完成人机验证。");
      return false;
    }
    return true;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");
    const trimmedEmail = email.trim();
    if (tab === "forgot") {
      if (!trimmedEmail) return setError("请输入账号名或邮箱。");
      if (resetStage === "verify") {
        if (!/^\d{6}$/.test(resetCode.trim()))
          return setError("请输入邮件中的 6 位数字验证码。");
        if (newPassword.length < 8)
          return setError("新密码至少需要 8 个字符。");
        if (newPassword !== confirmPassword)
          return setError("两次输入的新密码不一致。");
        setBusy(true);
        try {
          const response = await fetch("/api/auth/reset-password", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              identifier: trimmedEmail,
              code: resetCode.trim(),
              newPassword,
            }),
          });
          const payload = (await response
            .json()
            .catch(() => ({}))) as AuthResponse;
          if (!response.ok)
            throw new Error(payload.error || "密码重置失败，请稍后重试。");
          switchTab("login");
          setNotice(
            "密码已重置，其他设备上的登录状态已失效。请使用新密码登录。"
          );
        } catch (caught) {
          setError(
            caught instanceof Error
              ? caught.message
              : "密码重置失败，请稍后重试。"
          );
        } finally {
          setBusy(false);
        }
        return;
      }
      if (config.turnstileSiteKey && !requireTurnstile()) return;
      setBusy(true);
      try {
        const response = await fetch("/api/auth/forgot-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            identifier: trimmedEmail,
            turnstileToken,
          }),
        });
        const payload = (await response
          .json()
          .catch(() => ({}))) as AuthResponse & {
          message?: string;
        };
        if (!response.ok)
          throw new Error(payload.error || "验证码发送失败，请稍后重试。");
        setResetStage("verify");
        setResetCode("");
        setNotice(
          payload.message ||
            "验证码已发送，请检查收件箱和垃圾邮件，10 分钟内有效。"
        );
        resetTurnstile();
      } catch (caught) {
        if (config.turnstileSiteKey) resetTurnstile();
        setError(
          caught instanceof Error
            ? caught.message
            : "验证码发送失败，请稍后重试。"
        );
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!trimmedEmail)
      return setError(
        tab === "register" ? "请输入邮箱地址。" : "请输入账号或邮箱。"
      );
    if (tab === "register") {
      if (!/^@?[a-zA-Z][a-zA-Z0-9_]{2,19}$/.test(username.trim()))
        return setError(
          "账号须为 3–20 位，以字母开头，只能包含字母、数字和下划线。"
        );
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail))
        return setError("邮箱格式不正确。");
    }
    if (!password) return setError("请输入密码。");
    if (tab === "register" && password.length < 8)
      return setError("密码至少需要 8 个字符。");
    const needsTurnstile = Boolean(
      config.turnstileSiteKey && !twoFactorRequired
    );
    if (needsTurnstile && !requireTurnstile()) return;
    setBusy(true);
    try {
      const loginBody: Record<string, string> = {
        identifier: trimmedEmail,
        password,
      };
      if (needsTurnstile) loginBody.turnstileToken = turnstileToken;
      if (twoFactorRequired) {
        if (!verificationCode.trim())
          throw new Error("请输入两步验证码或恢复码。");
        if (/^\d{6}$/.test(verificationCode.trim()))
          loginBody.totpCode = verificationCode.trim();
        else loginBody.recoveryCode = verificationCode.trim();
      }
      const response = await fetch(
        tab === "register" ? "/api/auth/register" : "/api/auth/login",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            tab === "register"
              ? {
                  name: name.trim(),
                  username: username.trim(),
                  email: trimmedEmail,
                  password,
                  turnstileToken,
                }
              : loginBody
          ),
        }
      );
      const payload = (await response.json().catch(() => ({}))) as AuthResponse;
      if (payload.verificationRequired || payload.emailNotVerified) {
        setVerificationEmail(payload.email || trimmedEmail);
        setVerificationUserId(payload.userId || "");
        setAwaitingEmailVerification(true);
        setEmailCode("");
        setTwoFactorRequired(false);
        setNotice("验证码已发送到你的邮箱，10 分钟内有效。");
        resetTurnstile();
        setBusy(false);
        return;
      }
      if (!response.ok) {
        if (needsTurnstile) resetTurnstile();
        throw new Error(payload.error || "操作失败，请稍后重试。");
      }
      if (payload.twoFactorRequired) {
        setTwoFactorRequired(true);
        setVerificationCode("");
        setBusy(false);
        return;
      }
      window.location.href = safeReturnTo(
        new URLSearchParams(window.location.search).get("return_to")
      );
    } catch (caught) {
      const message =
        caught instanceof Error &&
        caught.message &&
        !/failed to fetch|networkerror|load failed/i.test(caught.message)
          ? caught.message
          : "网络连接失败，请稍后重试。";
      setError(message);
      setBusy(false);
    }
  }

  async function verifyEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");
    if (!/^\d{6}$/.test(emailCode.trim()))
      return setError("请输入邮件中的 6 位数字验证码。");
    setBusy(true);
    try {
      const response = await fetch("/api/auth/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: verificationEmail,
          userId: verificationUserId,
          code: emailCode.trim(),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as AuthResponse;
      if (!response.ok) throw new Error(payload.error || "邮箱验证失败。");
      window.location.href = safeReturnTo(
        new URLSearchParams(window.location.search).get("return_to")
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "邮箱验证失败。");
      setBusy(false);
    }
  }

  async function resendEmail() {
    if (resending) return;
    setError("");
    setNotice("");
    if (config.turnstileSiteKey && !requireTurnstile()) return;
    setResending(true);
    try {
      const response = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: verificationEmail,
          userId: verificationUserId,
          turnstileToken,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as AuthResponse;
      if (!response.ok) throw new Error(payload.error || "验证码发送失败。");
      setNotice("新的验证码已发送，请检查收件箱和垃圾邮件。");
      resetTurnstile();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "验证码发送失败。");
    } finally {
      setResending(false);
    }
  }

  const registering = tab === "register";
  const resettingForgot = tab === "forgot" && resetStage === "verify";
  return (
    <div className="login-page">
      <header className="login-header">
        <a className="login-brand" href="/" aria-label="返回云合文档首页">
          <span className="login-brand-mark">
            <img src="/favicon.svg" alt="" />
          </span>
          <span>
            云合文档<small>YUNHE DOCS</small>
          </span>
        </a>
        <a className="login-back" href="/">
          <ArrowLeft size={14} />
          返回首页
        </a>
      </header>
      <main className="login-main">
        <section className="login-aside">
          <span className="login-pill">
            <ShieldCheck size={14} />
            云合文档 · 在线协作 · 数据自动保存
          </span>
          <h1>
            让每一个想法，
            <br />
            都有<em>下文</em>。
          </h1>
          <p>
            登录后，你的文档、文件夹与协作记录会保存到你访问的服务中，换一台设备也能继续。
          </p>
          <ul className="login-points">
            <li>
              <span className="login-point-icon">
                <MailCheck size={16} />
              </span>
              <span>
                <strong>真实邮箱验证</strong>
                新账号必须输入邮箱验证码，未验证邮箱不会成为授权凭证。
              </span>
            </li>
            <li>
              <span className="login-point-icon">
                <FileText size={16} />
              </span>
              <span>
                <strong>内容自动保存</strong>
                在线文档随写随存，刷新页面或换设备都能继续。
              </span>
            </li>
            <li>
              <span className="login-point-icon">
                <Users size={16} />
              </span>
              <span>
                <strong>团队协作</strong>
                每个账号有自己的空间，通过邀请链接加入团队。
              </span>
            </li>
          </ul>
        </section>
        <section className="login-card" aria-label="云合账号">
          {!awaitingEmailVerification && (
            <div className="login-tabs" role="tablist" aria-label="登录或注册">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "login"}
                className={tab === "login" ? "selected" : ""}
                onClick={() => switchTab("login")}
              >
                登录
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "register"}
                className={tab === "register" ? "selected" : ""}
                onClick={() => switchTab("register")}
              >
                注册
              </button>
            </div>
          )}
          <div className="login-card-head">
            <h2>
              {awaitingEmailVerification
                ? "验证你的邮箱"
                : tab === "forgot"
                ? resettingForgot
                  ? "设置新密码"
                  : "找回密码"
                : registering
                ? "创建云合账号"
                : "欢迎回来"}
            </h2>
            <p>
              {awaitingEmailVerification ? (
                <>
                  我们已向 <strong>{verificationEmail}</strong> 发送 6
                  位验证码，10 分钟内有效。
                </>
              ) : tab === "forgot" ? (
                resettingForgot ? (
                  "请输入发送到邮箱的 6 位验证码，并设置一个不少于 8 位的新密码。"
                ) : config.passwordReset ? (
                  "填写唯一账号名；如果该账号绑定的邮箱可以收信，也可以填写邮箱。同一邮箱有多个账号时请填写账号名。"
                ) : (
                  "当前服务尚未配置邮件发送，暂时无法自助找回密码，请联系空间管理员。"
                )
              ) : registering ? (
                config.emailVerification ? (
                  "账号名全局唯一，邮箱可以创建多个账号。下一步会发送真实验证码。"
                ) : (
                  "账号名全局唯一，邮箱可以创建多个账号。当前无需验证码，注册后会直接登录。"
                )
              ) : (
                "用唯一账号名或邮箱登录。同一邮箱有多个账号时，推荐直接填写账号名。"
              )}
            </p>
          </div>
          {awaitingEmailVerification ? (
            <form className="login-form" onSubmit={verifyEmail} noValidate>
              <label className="login-field">
                <span>邮箱验证码</span>
                <input
                  value={emailCode}
                  onChange={(event) =>
                    setEmailCode(
                      event.target.value.replace(/\D/g, "").slice(0, 6)
                    )
                  }
                  placeholder="输入 6 位验证码"
                  maxLength={6}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  disabled={busy}
                />
              </label>
              {ssoNotice && !error && (
                <div className="login-error" role="alert">
                  <Info size={15} />
                  <span>{ssoNotice}</span>
                </div>
              )}
              {notice && !error && (
                <div className="login-success" role="status">
                  <MailCheck size={15} />
                  <span>{notice}</span>
                </div>
              )}
              {error && (
                <div className="login-error" role="alert">
                  <Info size={15} />
                  <span>{error}</span>
                </div>
              )}
              {config.turnstileSiteKey && (
                <TurnstileWidget
                  siteKey={config.turnstileSiteKey}
                  onToken={setTurnstileToken}
                  resetKey={turnstileReset}
                />
              )}
              <button className="login-submit" type="submit" disabled={busy}>
                {busy ? (
                  <LoaderCircle className="spin" size={18} />
                ) : (
                  <MailCheck size={17} />
                )}{" "}
                {busy ? "正在验证…" : "验证邮箱并进入"}
              </button>
              <div className="login-verify-actions">
                <button
                  type="button"
                  onClick={() => void resendEmail()}
                  disabled={resending || busy}
                >
                  {resending ? "发送中…" : "重新发送验证码"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAwaitingEmailVerification(false);
                    setVerificationUserId("");
                    setError("");
                    setNotice("");
                    resetTurnstile();
                  }}
                  disabled={busy}
                >
                  返回修改邮箱
                </button>
              </div>
            </form>
          ) : tab === "forgot" ? (
            <form className="login-form" onSubmit={submit} noValidate>
              <label className="login-field">
                <span>{resettingForgot ? "账号名或邮箱" : "账号名或邮箱"}</span>
                <input
                  name="identifier"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="@账号名 或 you@example.com"
                  maxLength={254}
                  autoComplete="username"
                  autoFocus={!resettingForgot}
                  disabled={busy || resettingForgot}
                />
              </label>
              {resettingForgot && (
                <>
                  <label className="login-field">
                    <span>邮箱验证码</span>
                    <input
                      value={resetCode}
                      onChange={(event) =>
                        setResetCode(
                          event.target.value.replace(/\D/g, "").slice(0, 6)
                        )
                      }
                      placeholder="输入 6 位验证码"
                      maxLength={6}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      autoFocus
                      disabled={busy}
                    />
                  </label>
                  <label className="login-field">
                    <span>新密码</span>
                    <span className="login-password">
                      <input
                        type={showPassword ? "text" : "password"}
                        value={newPassword}
                        onChange={(event) => setNewPassword(event.target.value)}
                        placeholder="至少 8 个字符"
                        maxLength={128}
                        autoComplete="new-password"
                        disabled={busy}
                      />
                      <button
                        type="button"
                        className="login-eye"
                        aria-label={showPassword ? "隐藏密码" : "显示密码"}
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? (
                          <EyeOff size={17} />
                        ) : (
                          <Eye size={17} />
                        )}
                      </button>
                    </span>
                  </label>
                  <label className="login-field">
                    <span>确认新密码</span>
                    <input
                      type={showPassword ? "text" : "password"}
                      value={confirmPassword}
                      onChange={(event) =>
                        setConfirmPassword(event.target.value)
                      }
                      placeholder="再次输入新密码"
                      maxLength={128}
                      autoComplete="new-password"
                      disabled={busy}
                    />
                  </label>
                </>
              )}
              {notice && !error && (
                <div className="login-success" role="status">
                  <MailCheck size={15} />
                  <span>{notice}</span>
                </div>
              )}
              {error && (
                <div className="login-error" role="alert">
                  <Info size={15} />
                  <span>{error}</span>
                </div>
              )}
              {!resettingForgot && config.turnstileSiteKey && (
                <TurnstileWidget
                  siteKey={config.turnstileSiteKey}
                  onToken={setTurnstileToken}
                  resetKey={turnstileReset}
                />
              )}
              <button
                className="login-submit"
                type="submit"
                disabled={busy || (!config.passwordReset && !resettingForgot)}
              >
                {busy ? (
                  <LoaderCircle className="spin" size={18} />
                ) : resettingForgot ? (
                  <ShieldCheck size={17} />
                ) : (
                  <MailCheck size={17} />
                )}{" "}
                {busy
                  ? resettingForgot
                    ? "正在重置…"
                    : "正在发送…"
                  : resettingForgot
                  ? "重置密码"
                  : "发送验证码"}
              </button>
              <div className="login-verify-actions">
                {resettingForgot && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setResetStage("request");
                      setResetCode("");
                      setNewPassword("");
                      setConfirmPassword("");
                      setError("");
                      setNotice("");
                    }}
                  >
                    重新发送验证码
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => switchTab("login")}
                >
                  返回登录
                </button>
              </div>
            </form>
          ) : (
            <form className="login-form" onSubmit={submit} noValidate>
              {registering && (
                <label className="login-field">
                  <span>
                    账号名<em>（唯一，注册后也可修改）</em>
                  </span>
                  <input
                    name="username"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    placeholder="例如：yunhe_mofan"
                    maxLength={21}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    autoFocus
                    disabled={busy}
                  />
                </label>
              )}
              {registering && (
                <label className="login-field">
                  <span>
                    昵称<em>（可留空，用于显示）</em>
                  </span>
                  <input
                    name="name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="默认使用账号名"
                    maxLength={40}
                    autoComplete="nickname"
                    disabled={busy}
                  />
                </label>
              )}
              <label className="login-field">
                <span>{registering ? "邮箱" : "账号或邮箱"}</span>
                <input
                  name={registering ? "email" : "identifier"}
                  type={registering ? "email" : "text"}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder={
                    registering
                      ? "you@example.com（同一邮箱可注册多个账号）"
                      : "@账号名 或 you@example.com"
                  }
                  maxLength={254}
                  autoComplete={registering ? "email" : "username"}
                  inputMode="email"
                  autoFocus={!registering}
                  autoCapitalize="none"
                  spellCheck={false}
                  disabled={busy}
                />
              </label>
              <label className="login-field">
                <span>密码</span>
                <span className="login-password">
                  <input
                    name="password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder={registering ? "至少 8 个字符" : "输入密码"}
                    maxLength={128}
                    autoComplete={
                      registering ? "new-password" : "current-password"
                    }
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="login-eye"
                    aria-label={showPassword ? "隐藏密码" : "显示密码"}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </span>
                {!registering && !twoFactorRequired && (
                  <button
                    type="button"
                    className="login-forgot-link"
                    onClick={() => {
                      const current = email.trim();
                      switchTab("forgot");
                      if (current && !current.includes(" ")) setEmail(current);
                    }}
                    disabled={busy}
                  >
                    忘记密码？
                  </button>
                )}
              </label>
              {twoFactorRequired && (
                <label className="login-field">
                  <span>
                    两步验证码<em>（6 位数字，或一个未使用的恢复码）</em>
                  </span>
                  <input
                    name="verificationCode"
                    value={verificationCode}
                    onChange={(event) =>
                      setVerificationCode(event.target.value)
                    }
                    placeholder="输入验证器中的 6 位验证码或恢复码"
                    maxLength={32}
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    autoFocus
                    disabled={busy}
                  />
                  <small className="login-2fa-hint">
                    该账号已开启两步验证，请打开验证器 App 查看验证码。
                    <button
                      type="button"
                      onClick={() => {
                        setTwoFactorRequired(false);
                        setVerificationCode("");
                        setError("");
                        resetTurnstile();
                      }}
                      disabled={busy}
                    >
                      返回上一步
                    </button>
                  </small>
                </label>
              )}
              {config.turnstileSiteKey && !twoFactorRequired && (
                <TurnstileWidget
                  siteKey={config.turnstileSiteKey}
                  onToken={setTurnstileToken}
                  resetKey={turnstileReset}
                />
              )}
              {ssoNotice && !error && (
                <div className="login-error" role="alert">
                  <Info size={15} />
                  <span>{ssoNotice}</span>
                </div>
              )}
              {error && (
                <div className="login-error" role="alert">
                  <Info size={15} />
                  <span>{error}</span>
                </div>
              )}
              <button className="login-submit" type="submit" disabled={busy}>
                {busy ? (
                  <LoaderCircle className="spin" size={18} />
                ) : registering ? (
                  <UserPlus size={17} />
                ) : (
                  <LogIn size={17} />
                )}{" "}
                {busy
                  ? registering
                    ? config.emailVerification
                      ? "正在发送验证码…"
                      : "正在注册…"
                    : "正在登录…"
                  : registering
                  ? config.emailVerification
                    ? "注册并发送验证码"
                    : "注册并进入"
                  : twoFactorRequired
                  ? "验证并登录"
                  : "登录"}
              </button>
            </form>
          )}
          <div className="login-note">
            <Info size={15} />
            <span>
              <strong>
                {config.emailVerification
                  ? "邮箱验证已启用。"
                  : "邮箱验证码当前已关闭。"}
              </strong>
              {config.emailVerification
                ? "验证码发送到你的邮箱，验证成功后才创建登录会话。"
                : "注册后可直接登录，登录时不会要求邮箱验证码；需要时可在部署配置中重新开启。"}
            </span>
          </div>
          {!awaitingEmailVerification && (
            <div className="login-switch-alt">
              {tab === "forgot"
                ? "想起密码了？"
                : registering
                ? "已经有账号了？"
                : "还没有账号？"}
              <button
                type="button"
                onClick={() =>
                  switchTab(
                    tab === "forgot"
                      ? "login"
                      : registering
                      ? "login"
                      : "register"
                  )
                }
              >
                {tab === "forgot" || registering ? "直接登录" : "立即注册"}
              </button>
            </div>
          )}
        </section>
      </main>
      <footer className="login-foot">
        云合文档 · 在线协作版<span>·</span>有序 · 安全 · 协作
      </footer>
    </div>
  );
}
