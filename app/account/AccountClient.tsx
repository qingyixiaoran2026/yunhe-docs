"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  ArrowLeft,
  AtSign,
  Camera,
  Check,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  LoaderCircle,
  LogOut,
  Mail,
  MonitorSmartphone,
  Palette,
  SearchCheck,
  ShieldCheck,
  Trash2,
  UserRound,
} from "lucide-react";

type User = {
  id: string;
  name: string;
  email: string;
  username: string;
  emailVerifiedAt: string | null;
  avatarStyle: string;
  bio: string;
  avatarUrl: string | null;
  searchableByUsername: boolean;
  searchableByEmail: boolean;
  searchableByName: boolean;
  allowFriendRequests: boolean;
};
type PasswordField = "current" | "next" | "confirm";
type AccountTab = "profile" | "account" | "privacy" | "security" | "sessions";

const AVATAR_STYLES = [
  { id: "blue", label: "云蓝" },
  { id: "green", label: "松绿" },
  { id: "orange", label: "暖橙" },
  { id: "violet", label: "雾紫" },
  { id: "rose", label: "玫瑰" },
  { id: "slate", label: "岩灰" },
];

function messageOf(caught: unknown) {
  const message = caught instanceof Error ? caught.message : "";
  return message && !/failed to fetch|networkerror|load failed/i.test(message)
    ? message
    : "网络连接失败，请稍后重试。";
}

function tabFromLocation(): AccountTab {
  if (typeof window === "undefined") return "profile";
  const hash = window.location.hash.replace("#", "");
  return hash === "account" ||
    hash === "privacy" ||
    hash === "security" ||
    hash === "sessions"
    ? hash
    : "profile";
}

export default function AccountClient() {
  const [user, setUser] = useState<User | null>(null);
  const [tab, setTab] = useState<AccountTab>("profile");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [profileName, setProfileName] = useState("");
  const [profileUsername, setProfileUsername] = useState("");
  const [profileBio, setProfileBio] = useState("");
  const [avatarStyle, setAvatarStyle] = useState("blue");
  const [searchableByUsername, setSearchableByUsername] = useState(true);
  const [searchableByEmail, setSearchableByEmail] = useState(false);
  const [searchableByName, setSearchableByName] = useState(false);
  const [allowFriendRequests, setAllowFriendRequests] = useState(true);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [profileSuccess, setProfileSuccess] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [emailSuccess, setEmailSuccess] = useState("");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState("");
  const [avatarSuccess, setAvatarSuccess] = useState("");
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [privacyError, setPrivacyError] = useState("");
  const [privacySuccess, setPrivacySuccess] = useState("");
  const avatarInput = useRef<HTMLInputElement>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [visible, setVisible] = useState<Record<PasswordField, boolean>>({
    current: false,
    next: false,
    confirm: false,
  });
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState("");

  const [twoFactor, setTwoFactor] = useState<{
    enabled: boolean;
    pending: boolean;
    recoveryCodesLeft: number;
  } | null>(null);
  const [twoFactorSetup, setTwoFactorSetup] = useState<{
    secret: string;
    otpauthUrl: string;
  } | null>(null);
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [twoFactorBusy, setTwoFactorBusy] = useState(false);
  const [twoFactorError, setTwoFactorError] = useState("");
  const [twoFactorSuccess, setTwoFactorSuccess] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);

  const [revokeBusy, setRevokeBusy] = useState(false);
  const [revokeError, setRevokeError] = useState("");
  const [revokeSuccess, setRevokeSuccess] = useState("");
  const [logoutBusy, setLogoutBusy] = useState(false);

  const applyUser = useCallback((next: User | null) => {
    setUser(next);
    if (next) {
      setProfileName(next.name);
      setProfileUsername(next.username || "");
      setProfileBio(next.bio || "");
      setAvatarStyle(next.avatarStyle || "blue");
      setSearchableByUsername(next.searchableByUsername);
      setSearchableByEmail(next.searchableByEmail);
      setSearchableByName(next.searchableByName);
      setAllowFriendRequests(next.allowFriendRequests);
    }
  }, []);

  const fetchMe = useCallback(async () => {
    const response = await fetch("/api/auth/me", { cache: "no-store" });
    const payload = (await response.json().catch(() => ({}))) as {
      user?: User | null;
      error?: string;
    };
    if (!response.ok)
      throw new Error(payload.error || "账号信息加载失败，请稍后重试。");
    return payload.user ?? null;
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) setTab(tabFromLocation());
    });
    const onHash = () => setTab(tabFromLocation());
    window.addEventListener("hashchange", onHash);
    fetchMe()
      .then((next) => {
        if (active) applyUser(next);
      })
      .catch((caught) => {
        if (active) {
          applyUser(null);
          setLoadError(messageOf(caught));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      window.removeEventListener("hashchange", onHash);
    };
  }, [applyUser, fetchMe]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    fetch("/api/auth/2fa", { cache: "no-store" })
      .then((response) => response.json().catch(() => ({})))
      .then((raw: unknown) => {
        const payload = (raw ?? {}) as {
          enabled?: boolean;
          pending?: boolean;
          recoveryCodesLeft?: number;
        };
        if (active && typeof payload.enabled === "boolean") {
          setTwoFactor({
            enabled: payload.enabled,
            pending: Boolean(payload.pending),
            recoveryCodesLeft: Number(payload.recoveryCodesLeft) || 0,
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  function selectTab(next: AccountTab) {
    setTab(next);
    window.history.replaceState(null, "", "/account#" + next);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (profileBusy) return;
    setProfileError("");
    setProfileSuccess("");
    if (!profileName.trim()) {
      setProfileError("昵称不能为空。");
      return;
    }
    if (
      !/^[a-zA-Z][a-zA-Z0-9_]{2,19}$/.test(
        profileUsername.trim().replace(/^@+/, "")
      )
    ) {
      setProfileError(
        "账号须为 3–20 位，以字母开头，只能包含字母、数字和下划线。"
      );
      return;
    }
    setProfileBusy(true);
    try {
      const response = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: profileName,
          username: profileUsername,
          bio: profileBio,
          avatarStyle,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        user?: User;
        error?: string;
      };
      if (!response.ok || !payload.user)
        throw new Error(payload.error || "个人资料保存失败。");
      applyUser(payload.user);
      setProfileSuccess(
        "个人资料已更新，新的昵称、账号和头像会在工作空间与协作文档中显示。"
      );
    } catch (caught) {
      setProfileError(messageOf(caught));
    } finally {
      setProfileBusy(false);
    }
  }

  async function saveEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (emailBusy || !user) return;
    setEmailError("");
    setEmailSuccess("");
    const nextEmail = newEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(nextEmail)) {
      setEmailError("请输入有效的新邮箱地址。");
      return;
    }
    if (nextEmail === user.email.toLowerCase()) {
      setEmailError("新邮箱与当前邮箱相同。");
      return;
    }
    if (!emailPassword) {
      setEmailError("请输入当前密码确认身份。");
      return;
    }
    setEmailBusy(true);
    try {
      const response = await fetch("/api/auth/email", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: nextEmail,
          currentPassword: emailPassword,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        user?: User;
        message?: string;
        error?: string;
      };
      if (!response.ok || !payload.user)
        throw new Error(payload.error || "邮箱修改失败。");
      applyUser(payload.user);
      setNewEmail("");
      setEmailPassword("");
      setEmailSuccess(payload.message || "登录邮箱已更新。");
    } catch (caught) {
      setEmailError(messageOf(caught));
    } finally {
      setEmailBusy(false);
    }
  }

  async function savePrivacy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (privacyBusy) return;
    setPrivacyError("");
    setPrivacySuccess("");
    setPrivacyBusy(true);
    try {
      const response = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: profileName,
          username: profileUsername,
          bio: profileBio,
          avatarStyle,
          searchableByUsername,
          searchableByEmail,
          searchableByName,
          allowFriendRequests,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        user?: User;
        error?: string;
      };
      if (!response.ok || !payload.user)
        throw new Error(payload.error || "隐私设置保存失败。");
      applyUser(payload.user);
      setPrivacySuccess("查找与好友申请设置已保存，新的设置立即生效。");
    } catch (caught) {
      setPrivacyError(messageOf(caught));
    } finally {
      setPrivacyBusy(false);
    }
  }

  async function uploadAvatar(file: File) {
    if (avatarBusy) return;
    setAvatarError("");
    setAvatarSuccess("");
    if (!file.type.startsWith("image/"))
      return setAvatarError("请选择图片文件。");
    if (file.size > 2 * 1024 * 1024)
      return setAvatarError("头像图片不能超过 2 MB。");
    setAvatarBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/auth/avatar", {
        method: "POST",
        body: form,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        user?: User;
        error?: string;
      };
      if (!response.ok || !payload.user)
        throw new Error(payload.error || "头像上传失败。");
      applyUser(payload.user);
      setAvatarSuccess("头像已更新。");
    } catch (caught) {
      setAvatarError(messageOf(caught));
    } finally {
      setAvatarBusy(false);
      if (avatarInput.current) avatarInput.current.value = "";
    }
  }

  async function removeAvatar() {
    if (avatarBusy) return;
    setAvatarError("");
    setAvatarSuccess("");
    setAvatarBusy(true);
    try {
      const response = await fetch("/api/auth/avatar", { method: "DELETE" });
      const payload = (await response.json().catch(() => ({}))) as {
        user?: User;
        error?: string;
      };
      if (!response.ok || !payload.user)
        throw new Error(payload.error || "移除头像失败。");
      applyUser(payload.user);
      setAvatarSuccess("已移除自定义头像，恢复为字符头像。");
    } catch (caught) {
      setAvatarError(messageOf(caught));
    } finally {
      setAvatarBusy(false);
    }
  }

  function clearPasswordMessages() {
    setPasswordError("");
    setPasswordSuccess("");
  }

  function toggle(field: PasswordField) {
    setVisible((current) => ({ ...current, [field]: !current[field] }));
  }

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (passwordBusy) return;
    clearPasswordMessages();
    if (!currentPassword) return setPasswordError("请输入当前密码。");
    if (newPassword.length < 8)
      return setPasswordError("新密码至少需要 8 个字符。");
    if (newPassword.length > 128)
      return setPasswordError("新密码不能超过 128 个字符。");
    if (newPassword !== confirmPassword)
      return setPasswordError("两次输入的新密码不一致。");
    setPasswordBusy(true);
    try {
      const response = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error || "密码修改失败。");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setVisible({ current: false, next: false, confirm: false });
      setPasswordSuccess("密码已更新，其他设备上的登录已经退出。");
    } catch (caught) {
      setPasswordError(messageOf(caught));
    } finally {
      setPasswordBusy(false);
    }
  }

  function clearTwoFactorMessages() {
    setTwoFactorError("");
    setTwoFactorSuccess("");
  }

  async function startTwoFactorSetup() {
    if (twoFactorBusy) return;
    clearTwoFactorMessages();
    setRecoveryCodes([]);
    setTwoFactorBusy(true);
    try {
      const response = await fetch("/api/auth/2fa/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const payload = (await response.json().catch(() => ({}))) as {
        secret?: string;
        otpauthUrl?: string;
        error?: string;
      };
      if (!response.ok || !payload.secret || !payload.otpauthUrl)
        throw new Error(payload.error || "生成密钥失败。");
      setTwoFactorSetup({
        secret: payload.secret,
        otpauthUrl: payload.otpauthUrl,
      });
      setTwoFactorCode("");
      setTwoFactor((previous) =>
        previous
          ? { ...previous, pending: true }
          : { enabled: false, pending: true, recoveryCodesLeft: 0 }
      );
    } catch (caught) {
      setTwoFactorError(messageOf(caught));
    } finally {
      setTwoFactorBusy(false);
    }
  }

  async function enableTwoFactor() {
    if (twoFactorBusy) return;
    clearTwoFactorMessages();
    if (!/^\d{6}$/.test(twoFactorCode.trim()))
      return setTwoFactorError("请输入 6 位数字验证码。");
    setTwoFactorBusy(true);
    try {
      const response = await fetch("/api/auth/2fa/enable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: twoFactorCode.trim() }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        recoveryCodes?: string[];
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error || "开启失败。");
      const codes = Array.isArray(payload.recoveryCodes)
        ? payload.recoveryCodes
        : [];
      setRecoveryCodes(codes);
      setTwoFactor({
        enabled: true,
        pending: false,
        recoveryCodesLeft: codes.length,
      });
      setTwoFactorSetup(null);
      setTwoFactorCode("");
      setTwoFactorSuccess("两步验证已开启。请立即保存恢复码。");
    } catch (caught) {
      setTwoFactorError(messageOf(caught));
    } finally {
      setTwoFactorBusy(false);
    }
  }

  async function disableTwoFactor() {
    if (twoFactorBusy) return;
    clearTwoFactorMessages();
    if (!disablePassword || !disableCode.trim())
      return setTwoFactorError("请输入当前密码以及验证码或恢复码。");
    setTwoFactorBusy(true);
    try {
      const response = await fetch("/api/auth/2fa/disable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password: disablePassword,
          code: disableCode.trim(),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error || "关闭失败。");
      setTwoFactor({ enabled: false, pending: false, recoveryCodesLeft: 0 });
      setDisablePassword("");
      setDisableCode("");
      setRecoveryCodes([]);
      setTwoFactorSuccess("两步验证已关闭。");
    } catch (caught) {
      setTwoFactorError(messageOf(caught));
    } finally {
      setTwoFactorBusy(false);
    }
  }

  async function revokeOthers() {
    if (revokeBusy) return;
    setRevokeError("");
    setRevokeSuccess("");
    setRevokeBusy(true);
    try {
      const response = await fetch("/api/auth/sessions/revoke-others", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error || "操作失败。");
      setRevokeSuccess("已退出其他设备，当前设备保持登录。");
    } catch (caught) {
      setRevokeError(messageOf(caught));
    } finally {
      setRevokeBusy(false);
    }
  }

  async function logout() {
    if (logoutBusy) return;
    setLogoutBusy(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
    } catch {
      /* ignore */
    }
    window.location.assign("/login");
  }

  const initial =
    (profileName || user?.name || "云").trim().slice(0, 1).toUpperCase() ||
    "云";

  return (
    <div className="account-shell">
      <header className="account-topbar">
        <a className="account-brand" href="/">
          <span className="account-brand-mark">
            <img src="/favicon.svg" alt="" />
          </span>
          <span>
            云合文档<small>YUNHE DOCS</small>
          </span>
        </a>
        <a className="account-back-home" href="/">
          <ArrowLeft size={15} />
          返回工作空间
        </a>
      </header>

      <main className="account-main">
        {loading ? (
          <section className="account-card account-loading">
            <LoaderCircle className="spin" size={26} />
            <span>正在读取账号信息…</span>
          </section>
        ) : loadError ? (
          <section className="account-card account-unauth">
            <Info size={28} />
            <h2>账号信息加载失败</h2>
            <p>{loadError}</p>
            <button
              className="account-primary"
              onClick={() => window.location.reload()}
            >
              重新加载
            </button>
          </section>
        ) : !user ? (
          <section className="account-card account-unauth">
            <ShieldCheck size={28} />
            <h2>请先登录</h2>
            <p>登录后即可修改个人资料、密码和登录设备。</p>
            <a className="account-primary" href="/login?return_to=%2Faccount">
              去登录
            </a>
          </section>
        ) : (
          <div className="account-layout">
            <aside className="account-sidebar">
              <div className="account-identity">
                <span className={"account-avatar avatar-style-" + avatarStyle}>
                  {user.avatarUrl ? (
                    <img src={user.avatarUrl} alt="我的头像" />
                  ) : (
                    initial
                  )}
                </span>
                <div>
                  <strong>{user.name}</strong>
                  <small>
                    @{user.username} · {user.email}
                  </small>
                </div>
              </div>
              <nav aria-label="账号设置">
                <span className="account-nav-caption">个人设置</span>
                <button
                  className={tab === "profile" ? "active" : ""}
                  onClick={() => selectTab("profile")}
                >
                  <UserRound size={17} />
                  <span>公共资料</span>
                </button>
                <button
                  className={tab === "account" ? "active" : ""}
                  onClick={() => selectTab("account")}
                >
                  <Mail size={17} />
                  <span>邮箱与账号</span>
                </button>
                <button
                  className={tab === "privacy" ? "active" : ""}
                  onClick={() => selectTab("privacy")}
                >
                  <SearchCheck size={17} />
                  <span>查找与隐私</span>
                </button>
                <button
                  className={tab === "security" ? "active" : ""}
                  onClick={() => selectTab("security")}
                >
                  <ShieldCheck size={17} />
                  <span>密码与认证</span>
                </button>
                <button
                  className={tab === "sessions" ? "active" : ""}
                  onClick={() => selectTab("sessions")}
                >
                  <MonitorSmartphone size={17} />
                  <span>登录设备</span>
                </button>
              </nav>
              <div className="account-sidebar-foot">
                <button onClick={() => void logout()} disabled={logoutBusy}>
                  <LogOut size={16} />
                  <span>{logoutBusy ? "正在退出…" : "退出登录"}</span>
                </button>
              </div>
            </aside>

            <section className="account-content">
              {tab === "profile" && (
                <>
                  <header className="account-section-head">
                    <h1>公共资料</h1>
                    <p>
                      这些信息会显示在你的工作空间、评论、协作光标和团队成员列表中。
                    </p>
                  </header>
                  <form className="account-profile-form" onSubmit={saveProfile}>
                    <div className="account-profile-preview">
                      <div className="account-avatar-control">
                        <button
                          type="button"
                          className="account-avatar-button"
                          onClick={() => avatarInput.current?.click()}
                          disabled={avatarBusy}
                          aria-label="更换头像"
                        >
                          <span
                            className={
                              "account-avatar large avatar-style-" + avatarStyle
                            }
                          >
                            {user.avatarUrl ? (
                              <img src={user.avatarUrl} alt="我的头像" />
                            ) : (
                              initial
                            )}
                          </span>
                          <span className="account-avatar-edit">
                            <Camera size={15} />
                            {avatarBusy ? "上传中…" : "更换头像"}
                          </span>
                        </button>
                        <input
                          ref={avatarInput}
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                          hidden
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            if (file) void uploadAvatar(file);
                          }}
                        />
                        {user.avatarUrl && (
                          <button
                            type="button"
                            className="account-avatar-remove"
                            onClick={() => void removeAvatar()}
                            disabled={avatarBusy}
                          >
                            <Trash2 size={13} />
                            移除自定义头像
                          </button>
                        )}
                      </div>
                      <div>
                        <strong>{profileName || "未命名用户"}</strong>
                        <small>
                          {profileBio || "这个人很认真，还没有填写个人简介。"}
                        </small>
                      </div>
                    </div>
                    {avatarError && (
                      <p className="account-alert error">{avatarError}</p>
                    )}
                    {avatarSuccess && (
                      <p className="account-alert success">{avatarSuccess}</p>
                    )}
                    <div className="account-field">
                      <label htmlFor="profile-name">昵称</label>
                      <input
                        id="profile-name"
                        value={profileName}
                        onChange={(event) => setProfileName(event.target.value)}
                        maxLength={40}
                        placeholder="输入显示名称"
                      />
                      <small>
                        显示在评论、协作光标、通知和成员列表中，最多 40 个字符。
                      </small>
                    </div>
                    <div className="account-field">
                      <label htmlFor="profile-username">
                        <AtSign size={15} />
                        账号名
                      </label>
                      <div className="account-username-input">
                        <span>@</span>
                        <input
                          id="profile-username"
                          value={profileUsername}
                          onChange={(event) =>
                            setProfileUsername(
                              event.target.value
                                .replace(/^@+/, "")
                                .toLowerCase()
                            )
                          }
                          maxLength={20}
                          placeholder="例如 yunhe_mofan"
                          autoCapitalize="none"
                          spellCheck={false}
                        />
                      </div>
                      <small>
                        账号名全局唯一，是好友找到你、登录时区分同一邮箱多个账号的主要标识。3–20
                        位，以字母开头，可含数字和下划线。
                      </small>
                    </div>
                    <div className="account-field">
                      <label htmlFor="profile-bio">个人简介</label>
                      <textarea
                        id="profile-bio"
                        value={profileBio}
                        onChange={(event) => setProfileBio(event.target.value)}
                        maxLength={160}
                        placeholder="介绍一下你自己"
                      />
                      <small>{profileBio.length}/160</small>
                    </div>
                    <fieldset className="account-avatar-picker">
                      <legend>
                        <Palette size={15} />
                        头像颜色
                      </legend>
                      <div>
                        {AVATAR_STYLES.map((style) => (
                          <button
                            key={style.id}
                            type="button"
                            className={
                              (avatarStyle === style.id ? "selected " : "") +
                              "avatar-style-" +
                              style.id
                            }
                            aria-label={style.label}
                            title={style.label}
                            onClick={() => setAvatarStyle(style.id)}
                          >
                            <span>{initial}</span>
                            {avatarStyle === style.id && <Check size={13} />}
                          </button>
                        ))}
                      </div>
                      <small>
                        没有自定义图片时，使用字符头像和上面的主题配色。
                      </small>
                    </fieldset>
                    <div className="account-field readonly">
                      <label>
                        <Mail size={15} />
                        登录邮箱
                      </label>
                      <div>
                        <strong>{user.email}</strong>
                        <span
                          className={
                            user.emailVerifiedAt
                              ? "account-verified"
                              : "account-unverified"
                          }
                        >
                          {user.emailVerifiedAt ? "已验证" : "尚未验证"}
                        </span>
                        <button
                          type="button"
                          className="account-email-edit"
                          onClick={() => selectTab("account")}
                        >
                          修改邮箱
                        </button>
                      </div>
                      <small>
                        {user.emailVerifiedAt
                          ? "邮箱已验证，可用于接收通知和作为指定邮箱分享的身份依据。"
                          : "配置真实邮件服务后，新账号必须输入邮箱验证码；未验证邮箱不能作为安全身份凭证。"}
                      </small>
                    </div>
                    {profileError && (
                      <p className="account-alert error">{profileError}</p>
                    )}
                    {profileSuccess && (
                      <p className="account-alert success">{profileSuccess}</p>
                    )}
                    <div className="account-form-actions">
                      <button
                        className="account-primary"
                        disabled={profileBusy}
                      >
                        {profileBusy ? (
                          <LoaderCircle className="spin" size={16} />
                        ) : (
                          <Check size={16} />
                        )}
                        保存资料
                      </button>
                    </div>
                  </form>
                </>
              )}

              {tab === "account" && (
                <>
                  <header className="account-section-head">
                    <h1>邮箱与账号</h1>
                    <p>
                      管理登录邮箱和账号识别信息。唯一账号名仍可在公共资料中修改。
                    </p>
                  </header>
                  <section className="account-panel">
                    <div className="account-panel-head">
                      <Mail size={20} />
                      <div>
                        <h2>登录邮箱</h2>
                        <p>
                          修改后使用新邮箱或原账号名登录；原邮箱将不再用于登录这个账号。
                        </p>
                      </div>
                    </div>
                    <div className="account-email-current">
                      <span>当前邮箱</span>
                      <strong>{user.email}</strong>
                      <em>{user.emailVerifiedAt ? "已验证" : "尚未验证"}</em>
                    </div>
                    <form className="account-form" onSubmit={saveEmail}>
                      <label className="account-field">
                        <span>新邮箱</span>
                        <input
                          type="email"
                          value={newEmail}
                          onChange={(event) => setNewEmail(event.target.value)}
                          placeholder="name@example.com"
                          maxLength={254}
                          autoComplete="email"
                          disabled={emailBusy}
                        />
                      </label>
                      <label className="account-field">
                        <span>当前密码</span>
                        <input
                          type="password"
                          value={emailPassword}
                          onChange={(event) =>
                            setEmailPassword(event.target.value)
                          }
                          placeholder="用于确认是本人操作"
                          maxLength={128}
                          autoComplete="current-password"
                          disabled={emailBusy}
                        />
                      </label>
                      {emailError && (
                        <p className="account-alert error">{emailError}</p>
                      )}
                      {emailSuccess && (
                        <p className="account-alert success">{emailSuccess}</p>
                      )}
                      <div className="account-form-actions">
                        <button
                          className="account-primary"
                          disabled={emailBusy}
                        >
                          {emailBusy ? (
                            <LoaderCircle className="spin" size={16} />
                          ) : (
                            <Mail size={16} />
                          )}
                          更新登录邮箱
                        </button>
                      </div>
                    </form>
                  </section>
                </>
              )}

              {tab === "privacy" && (
                <>
                  <header className="account-section-head">
                    <h1>查找与隐私</h1>
                    <p>
                      决定其他云合用户可以通过哪些方式找到这个账号，以及是否允许陌生人发送好友申请。
                    </p>
                  </header>
                  <form className="account-privacy-form" onSubmit={savePrivacy}>
                    <section className="account-privacy-preview">
                      <span
                        className={"account-avatar avatar-style-" + avatarStyle}
                      >
                        {user.avatarUrl ? (
                          <img src={user.avatarUrl} alt="我的头像" />
                        ) : (
                          initial
                        )}
                      </span>
                      <div>
                        <strong>{profileName || user.name}</strong>
                        <small>@{profileUsername || user.username}</small>
                        <p>
                          其他人看到的是昵称和唯一账号；登录邮箱不会公开展示，只有你主动开启邮箱查找时才会匹配到账号。
                        </p>
                      </div>
                      <div className="account-privacy-tags">
                        <span className={searchableByUsername ? "on" : ""}>
                          账号查找{searchableByUsername ? "已开启" : "已关闭"}
                        </span>
                        <span className={searchableByEmail ? "on" : ""}>
                          邮箱查找{searchableByEmail ? "已开启" : "已关闭"}
                        </span>
                      </div>
                    </section>
                    <section className="account-panel account-privacy-panel">
                      <div className="account-panel-head">
                        <SearchCheck size={20} />
                        <div>
                          <h2>别人如何找到我</h2>
                          <p>
                            关闭某一项后，其他用户通过该方式搜索时不会出现这个账号。已经在同一团队或已经是好友的伙伴不受影响。
                          </p>
                        </div>
                      </div>
                      <div className="account-toggle-list">
                        <label className="account-toggle-row">
                          <span className="account-toggle-icon">
                            <AtSign size={18} />
                          </span>
                          <span className="account-toggle-copy">
                            <strong>通过完整账号查找</strong>
                            <small>
                              好友输入你的完整账号，例如 @
                              {profileUsername || user.username}
                              ，就可以直接申请加好友。建议保持开启。
                            </small>
                          </span>
                          <input
                            type="checkbox"
                            checked={searchableByUsername}
                            onChange={(event) =>
                              setSearchableByUsername(event.target.checked)
                            }
                          />
                          <i aria-hidden="true" />
                        </label>
                        <label className="account-toggle-row">
                          <span className="account-toggle-icon">
                            <Mail size={18} />
                          </span>
                          <span className="account-toggle-copy">
                            <strong>通过邮箱查找同一邮箱下的账号</strong>
                            <small>
                              开启后，输入完整邮箱会列出该邮箱下所有开启了此项的云合账号。同一个邮箱可以创建多个账号，每个账号分别控制是否可被邮箱找到。默认关闭。
                            </small>
                          </span>
                          <input
                            type="checkbox"
                            checked={searchableByEmail}
                            onChange={(event) =>
                              setSearchableByEmail(event.target.checked)
                            }
                          />
                          <i aria-hidden="true" />
                        </label>
                        <label className="account-toggle-row">
                          <span className="account-toggle-icon">
                            <SearchCheck size={18} />
                          </span>
                          <span className="account-toggle-copy">
                            <strong>通过昵称模糊查找</strong>
                            <small>
                              允许别人输入昵称中的一部分找到你。方便但更容易被同名或陌生人发现，默认关闭。
                            </small>
                          </span>
                          <input
                            type="checkbox"
                            checked={searchableByName}
                            onChange={(event) =>
                              setSearchableByName(event.target.checked)
                            }
                          />
                          <i aria-hidden="true" />
                        </label>
                        <label className="account-toggle-row">
                          <span className="account-toggle-icon">
                            <UserRound size={18} />
                          </span>
                          <span className="account-toggle-copy">
                            <strong>允许陌生人发送好友申请</strong>
                            <small>
                              关闭后，未成为好友的人不能向你发起新申请；已有好友、团队邀请和尚未处理的申请不受影响。
                            </small>
                          </span>
                          <input
                            type="checkbox"
                            checked={allowFriendRequests}
                            onChange={(event) =>
                              setAllowFriendRequests(event.target.checked)
                            }
                          />
                          <i aria-hidden="true" />
                        </label>
                      </div>
                      {privacyError && (
                        <p className="account-alert error">{privacyError}</p>
                      )}
                      {privacySuccess && (
                        <p className="account-alert success">
                          {privacySuccess}
                        </p>
                      )}
                      <div className="account-form-actions">
                        <button
                          className="account-primary"
                          disabled={privacyBusy}
                        >
                          {privacyBusy ? (
                            <LoaderCircle className="spin" size={16} />
                          ) : (
                            <Check size={16} />
                          )}
                          保存隐私设置
                        </button>
                      </div>
                    </section>
                  </form>
                </>
              )}

              {tab === "security" && (
                <>
                  <header className="account-section-head">
                    <h1>密码与认证</h1>
                    <p>管理密码和额外验证方式，降低账号被他人登录的风险。</p>
                  </header>
                  <section className="account-panel">
                    <div className="account-panel-head">
                      <KeyRound size={20} />
                      <div>
                        <h2>修改密码</h2>
                        <p>修改后，其他设备上的登录会自动退出。</p>
                      </div>
                    </div>
                    <form className="account-form" onSubmit={submitPassword}>
                      {(
                        [
                          ["current", "当前密码"],
                          ["next", "新密码"],
                          ["confirm", "确认新密码"],
                        ] as const
                      ).map(([field, label]) => (
                        <label key={field} className="account-field">
                          <span>{label}</span>
                          <span className="account-password">
                            <input
                              type={visible[field] ? "text" : "password"}
                              value={
                                field === "current"
                                  ? currentPassword
                                  : field === "next"
                                  ? newPassword
                                  : confirmPassword
                              }
                              onChange={(event) => {
                                if (field === "current")
                                  setCurrentPassword(event.target.value);
                                else if (field === "next")
                                  setNewPassword(event.target.value);
                                else setConfirmPassword(event.target.value);
                              }}
                              maxLength={128}
                              autoComplete={
                                field === "current"
                                  ? "current-password"
                                  : "new-password"
                              }
                              disabled={passwordBusy}
                            />
                            <button type="button" onClick={() => toggle(field)}>
                              {visible[field] ? (
                                <EyeOff size={17} />
                              ) : (
                                <Eye size={17} />
                              )}
                            </button>
                          </span>
                        </label>
                      ))}
                      {passwordError && (
                        <p className="account-alert error">{passwordError}</p>
                      )}
                      {passwordSuccess && (
                        <p className="account-alert success">
                          {passwordSuccess}
                        </p>
                      )}
                      <div className="account-form-actions">
                        <button
                          className="account-primary"
                          disabled={passwordBusy}
                        >
                          {passwordBusy ? (
                            <LoaderCircle className="spin" size={16} />
                          ) : (
                            <KeyRound size={16} />
                          )}
                          更新密码
                        </button>
                      </div>
                    </form>
                  </section>

                  <section className="account-panel">
                    <div className="account-panel-head">
                      <ShieldCheck size={20} />
                      <div>
                        <h2>两步验证（2FA）</h2>
                        <p>
                          密码被别人知道时，登录还需要手机验证器生成的 6
                          位动态码，能明显提高账号安全。
                        </p>
                      </div>
                    </div>
                    {twoFactorError && (
                      <p className="account-alert error">{twoFactorError}</p>
                    )}
                    {twoFactorSuccess && (
                      <p className="account-alert success">
                        {twoFactorSuccess}
                      </p>
                    )}
                    {recoveryCodes.length > 0 && (
                      <div className="account-recovery">
                        <strong>请保存这些一次性恢复码</strong>
                        <div>
                          {recoveryCodes.map((code) => (
                            <code key={code}>{code}</code>
                          ))}
                        </div>
                        <small>
                          手机丢失时，每个恢复码可以代替一次动态验证码。
                        </small>
                      </div>
                    )}
                    {twoFactor?.enabled ? (
                      <>
                        <p className="account-muted">
                          两步验证已开启，剩余恢复码{" "}
                          {twoFactor.recoveryCodesLeft} 个。
                        </p>
                        <div className="account-inline-fields">
                          <input
                            type="password"
                            value={disablePassword}
                            onChange={(event) =>
                              setDisablePassword(event.target.value)
                            }
                            placeholder="当前密码"
                          />
                          <input
                            value={disableCode}
                            onChange={(event) =>
                              setDisableCode(event.target.value)
                            }
                            placeholder="动态码或恢复码"
                          />
                        </div>
                        <button
                          className="account-secondary danger"
                          onClick={() => void disableTwoFactor()}
                          disabled={twoFactorBusy}
                        >
                          关闭两步验证
                        </button>
                      </>
                    ) : twoFactorSetup ? (
                      <>
                        <ol className="account-steps">
                          <li>
                            在 Google Authenticator、Microsoft Authenticator 或
                            1Password 中添加账号。
                          </li>
                          <li>
                            密钥：
                            <code className="account-secret">
                              {twoFactorSetup.secret}
                            </code>
                          </li>
                          <li>输入验证器当前显示的 6 位验证码。</li>
                        </ol>
                        <details className="account-advanced">
                          <summary>手动导入链接</summary>
                          <code>{twoFactorSetup.otpauthUrl}</code>
                        </details>
                        <div className="account-inline-fields">
                          <input
                            value={twoFactorCode}
                            onChange={(event) =>
                              setTwoFactorCode(
                                event.target.value
                                  .replace(/\D/g, "")
                                  .slice(0, 6)
                              )
                            }
                            placeholder="6 位验证码"
                            maxLength={6}
                          />
                          <button
                            className="account-primary"
                            onClick={() => void enableTwoFactor()}
                            disabled={twoFactorBusy}
                          >
                            验证并开启
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <p className="account-muted">
                          尚未开启。开启后每次在新设备登录，除了密码还要输入验证器动态码。
                        </p>
                        <button
                          className="account-primary"
                          onClick={() => void startTwoFactorSetup()}
                          disabled={twoFactorBusy}
                        >
                          <ShieldCheck size={16} />
                          开启两步验证
                        </button>
                      </>
                    )}
                  </section>
                </>
              )}

              {tab === "sessions" && (
                <>
                  <header className="account-section-head">
                    <h1>登录设备</h1>
                    <p>查看当前登录状态，并在公共电脑或旧设备上及时退出。</p>
                  </header>
                  <section className="account-panel">
                    <div className="account-panel-head">
                      <MonitorSmartphone size={20} />
                      <div>
                        <h2>当前浏览器</h2>
                        <p>你正在使用当前设备登录云合文档。</p>
                      </div>
                    </div>
                    <span className="account-session-current">
                      <span className="account-online-dot" />
                      当前设备 · 已登录
                    </span>
                    {revokeError && (
                      <p className="account-alert error">{revokeError}</p>
                    )}
                    {revokeSuccess && (
                      <p className="account-alert success">{revokeSuccess}</p>
                    )}
                    <div className="account-form-actions">
                      <button
                        className="account-secondary"
                        onClick={() => void revokeOthers()}
                        disabled={revokeBusy}
                      >
                        {revokeBusy ? (
                          <LoaderCircle className="spin" size={16} />
                        ) : (
                          <MonitorSmartphone size={16} />
                        )}
                        退出其他设备
                      </button>
                      <button
                        className="account-secondary danger"
                        onClick={() => void logout()}
                        disabled={logoutBusy}
                      >
                        <LogOut size={16} />
                        退出当前设备
                      </button>
                    </div>
                  </section>
                </>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
