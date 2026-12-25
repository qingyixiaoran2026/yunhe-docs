"use client";
import {ArrowLeft,Check,Cloud,Eye,EyeOff,Info,KeyRound,LoaderCircle,LogOut,MonitorSmartphone,ShieldCheck} from "lucide-react";
import {useCallback,useEffect,useState,type FormEvent} from "react";

type User={id:string;name:string;email:string};
type PasswordField="current"|"next"|"confirm";

function messageOf(caught:unknown){
  const message=caught instanceof Error?caught.message:"";
  return message&&!/failed to fetch|networkerror|load failed/i.test(message)?message:"网络连接失败，请稍后重试。";
}

export default function AccountClient(){
  const[user,setUser]=useState<User|null>(null);
  const[loading,setLoading]=useState(true),[loadError,setLoadError]=useState("");
  const[currentPassword,setCurrentPassword]=useState(""),[newPassword,setNewPassword]=useState(""),[confirmPassword,setConfirmPassword]=useState("");
  const[visible,setVisible]=useState<Record<PasswordField,boolean>>({current:false,next:false,confirm:false});
  const[formBusy,setFormBusy]=useState(false),[formError,setFormError]=useState(""),[formSuccess,setFormSuccess]=useState("");
  const[revokeBusy,setRevokeBusy]=useState(false),[revokeError,setRevokeError]=useState(""),[revokeSuccess,setRevokeSuccess]=useState("");
  const[logoutBusy,setLogoutBusy]=useState(false);
  const[twoFactor,setTwoFactor]=useState<{enabled:boolean;pending:boolean;recoveryCodesLeft:number}|null>(null);
  const[twoFactorSetup,setTwoFactorSetup]=useState<{secret:string;otpauthUrl:string}|null>(null);
  const[twoFactorCode,setTwoFactorCode]=useState("");
  const[disablePassword,setDisablePassword]=useState(""),[disableCode,setDisableCode]=useState("");
  const[twoFactorBusy,setTwoFactorBusy]=useState(false),[twoFactorError,setTwoFactorError]=useState(""),[twoFactorSuccess,setTwoFactorSuccess]=useState("");
  const[recoveryCodes,setRecoveryCodes]=useState<string[]>([]);

  const fetchMe=useCallback(async()=>{
    const response=await fetch("/api/auth/me",{cache:"no-store"});
    const payload=await response.json().catch(()=>({})) as {user?:User|null;error?:string};
    if(!response.ok)throw new Error(payload.error||"账号信息加载失败，请稍后重试。");
    return payload.user??null;
  },[]);
  useEffect(()=>{
    let active=true;
    fetchMe().then(nextUser=>{if(active)setUser(nextUser);}).catch(caught=>{if(active){setUser(null);setLoadError(messageOf(caught));}}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[fetchMe]);
  useEffect(()=>{
    if(!user)return;
    let active=true;
    fetch("/api/auth/2fa",{cache:"no-store"}).then(response=>response.json().catch(()=>({}))).then((raw:unknown)=>{
      const payload=(raw??{}) as {enabled?:boolean;pending?:boolean;recoveryCodesLeft?:number};
      if(active&&typeof payload.enabled==="boolean")setTwoFactor({enabled:payload.enabled,pending:Boolean(payload.pending),recoveryCodesLeft:Number(payload.recoveryCodesLeft)||0});
    }).catch(()=>{});
    return()=>{active=false;};
  },[user]);

  function clearTwoFactorMessages(){setTwoFactorError("");setTwoFactorSuccess("");}

  async function startTwoFactorSetup(){
    if(twoFactorBusy)return;
    clearTwoFactorMessages();setTwoFactorBusy(true);setRecoveryCodes([]);
    try{
      const response=await fetch("/api/auth/2fa/setup",{method:"POST",headers:{"Content-Type":"application/json"}});
      const payload=await response.json().catch(()=>({})) as {secret?:string;otpauthUrl?:string;error?:string};
      if(!response.ok||!payload.secret||!payload.otpauthUrl)throw new Error(payload.error||"生成密钥失败，请稍后重试。");
      setTwoFactorSetup({secret:payload.secret,otpauthUrl:payload.otpauthUrl});setTwoFactorCode("");
      setTwoFactor(previous=>previous?{...previous,pending:true}:{enabled:false,pending:true,recoveryCodesLeft:0});
    }catch(caught){setTwoFactorError(messageOf(caught));}
    finally{setTwoFactorBusy(false);}
  }

  async function enableTwoFactor(){
    if(twoFactorBusy)return;
    clearTwoFactorMessages();
    if(!/^\d{6}$/.test(twoFactorCode.trim())){setTwoFactorError("请输入 6 位数字验证码。");return;}
    setTwoFactorBusy(true);
    try{
      const response=await fetch("/api/auth/2fa/enable",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:twoFactorCode.trim()})});
      const payload=await response.json().catch(()=>({})) as {recoveryCodes?:string[];error?:string};
      if(!response.ok)throw new Error(payload.error||"开启失败，请稍后重试。");
      const codes=Array.isArray(payload.recoveryCodes)?payload.recoveryCodes:[];
      setRecoveryCodes(codes);setTwoFactor({enabled:true,pending:false,recoveryCodesLeft:codes.length});setTwoFactorSetup(null);setTwoFactorCode("");
      setTwoFactorSuccess("两步验证已开启。请立即保存下面的一次性恢复码。");
    }catch(caught){setTwoFactorError(messageOf(caught));}
    finally{setTwoFactorBusy(false);}
  }

  async function disableTwoFactor(){
    if(twoFactorBusy)return;
    clearTwoFactorMessages();
    if(!disablePassword){setTwoFactorError("请输入当前密码。");return;}
    if(!disableCode.trim()){setTwoFactorError("请输入验证码或恢复码。");return;}
    setTwoFactorBusy(true);
    try{
      const response=await fetch("/api/auth/2fa/disable",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:disablePassword,code:disableCode.trim()})});
      const payload=await response.json().catch(()=>({})) as {error?:string};
      if(!response.ok)throw new Error(payload.error||"关闭失败，请稍后重试。");
      setTwoFactor({enabled:false,pending:false,recoveryCodesLeft:0});setDisablePassword("");setDisableCode("");setRecoveryCodes([]);
      setTwoFactorSuccess("两步验证已关闭。");
    }catch(caught){setTwoFactorError(messageOf(caught));}
    finally{setTwoFactorBusy(false);}
  }

  async function retry(){
    setLoading(true);setLoadError("");
    try{setUser(await fetchMe());}
    catch(caught){setUser(null);setLoadError(messageOf(caught));}
    finally{setLoading(false);}
  }

  function toggle(field:PasswordField){setVisible(current=>({...current,[field]:!current[field]}));}
  function clearMessages(){setFormError("");setFormSuccess("");}

  async function submitPassword(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(formBusy)return;
    clearMessages();
    if(!currentPassword){setFormError("请输入当前密码。");return;}
    if(!newPassword){setFormError("请输入新密码。");return;}
    if(newPassword.length<8){setFormError("新密码至少需要 8 个字符。");return;}
    if(newPassword.length>128){setFormError("新密码不能超过 128 个字符。");return;}
    if(newPassword!==confirmPassword){setFormError("两次输入的新密码不一致。");return;}
    setFormBusy(true);
    try{
      const response=await fetch("/api/auth/password",{
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({currentPassword,newPassword}),
      });
      const payload=await response.json().catch(()=>({})) as {ok?:boolean;error?:string};
      if(!response.ok)throw new Error(payload.error||"密码修改失败，请稍后重试。");
      setCurrentPassword("");setNewPassword("");setConfirmPassword("");
      setVisible({current:false,next:false,confirm:false});
      setFormSuccess("密码已更新，其他设备上的登录已退出。");
    }catch(caught){
      setFormError(messageOf(caught));
    }finally{
      setFormBusy(false);
    }
  }

  async function revokeOthers(){
    if(revokeBusy)return;
    setRevokeError("");setRevokeSuccess("");
    setRevokeBusy(true);
    try{
      const response=await fetch("/api/auth/sessions/revoke-others",{
        method:"POST",
        headers:{"Content-Type":"application/json"},
      });
      const payload=await response.json().catch(()=>({})) as {ok?:boolean;error?:string};
      if(!response.ok)throw new Error(payload.error||"操作失败，请稍后重试。");
      setRevokeSuccess("已退出其他设备，当前设备仍保持登录。");
    }catch(caught){
      setRevokeError(messageOf(caught));
    }finally{
      setRevokeBusy(false);
    }
  }

  async function logout(){
    if(logoutBusy)return;
    setLogoutBusy(true);
    try{await fetch("/api/auth/logout",{method:"POST",headers:{"Content-Type":"application/json"}});}catch{/* 即使请求失败也跳转，让页面回到真实会话状态 */}
    window.location.assign("/login");
  }

  const initial=(user?.name||"云").trim().slice(0,1).toUpperCase()||"云";

  return <div className="login-page account-page">
    <header className="login-header">
      <a className="login-brand" href="/" aria-label="返回云合文档首页">
        <span className="login-brand-mark"><Cloud size={22} strokeWidth={2.2}/><i/></span>
        <span>云合文档<small>YUNHE DOCS</small></span>
      </a>
      <a className="login-back" href="/"><ArrowLeft size={14}/>返回首页</a>
    </header>
    <main className="account-main">
      <div className="account-heading">
        <span className="login-pill"><ShieldCheck size={14}/>云合账号 · 数据保存在当前部署环境</span>
        <h1>账号<em>设置</em></h1>
        <p>查看账号信息，管理登录密码，并让不再使用的设备退出登录。</p>
      </div>
      {loading?<section className="account-card account-loading" aria-live="polite"><LoaderCircle className="spin" size={26}/><span>正在读取账号信息…</span></section>
      :loadError?<section className="account-card account-unauth" aria-live="polite">
        <span className="account-unauth-icon"><Info size={28}/></span>
        <h2>账号信息加载失败</h2>
        <p>请检查网络连接后重试。如果问题持续出现，可以重新登录。</p>
        <div className="login-error" role="alert"><Info size={15}/><span>{loadError}</span></div>
        <button type="button" className="login-submit account-retry" onClick={()=>void retry()}>重新加载</button>
      </section>
      :!user?<section className="account-card account-unauth" aria-live="polite">
        <span className="account-unauth-icon"><ShieldCheck size={28}/></span>
        <h2>请先登录</h2>
        <p>登录后即可查看账号信息、修改密码，并让其他设备退出登录。</p>
        <a className="login-submit account-login-link" href="/login?return_to=%2Faccount">去登录</a>
      </section>
      :<div className="account-layout">
        <aside className="account-column">
          <section className="account-card account-profile" aria-label="账号信息">
            <div className="account-profile-head">
              <span className="account-avatar" aria-hidden="true">{initial}</span>
              <div className="account-profile-copy">
                <span className="account-label">昵称</span>
                <h2>{user.name}</h2>
              </div>
            </div>
            <span className="account-label account-email-label">邮箱</span>
            <p className="account-profile-email" title={user.email}>{user.email}</p>
            <span className="account-badge"><ShieldCheck size={13}/>云合账号</span>
            <div className="account-divider"/>
            <ul className="account-profile-points">
              <li><Check size={14}/>密码登录已启用</li>
              <li><Check size={14}/>登录状态保存在当前部署环境</li>
            </ul>
            <a className="account-home-link" href="/"><ArrowLeft size={14}/>返回工作空间</a>
          </section>
        </aside>
        <div className="account-column">
          <section className="account-card" aria-labelledby="account-password-title">
            <div className="account-card-head">
              <span className="account-card-icon"><KeyRound size={20}/></span>
              <div><h2 id="account-password-title">修改密码</h2><p>修改后，其他设备上的登录会自动退出。新密码为 8–128 位。</p></div>
            </div>
            <form className="login-form account-form" onSubmit={submitPassword} noValidate>
              <label className="login-field">
                <span>当前密码</span>
                <span className="login-password">
                  <input name="currentPassword" type={visible.current?"text":"password"} value={currentPassword} onChange={event=>setCurrentPassword(event.target.value)} placeholder="输入当前使用的密码" maxLength={128} autoComplete="current-password" disabled={formBusy}/>
                  <button type="button" className="login-eye" aria-label={visible.current?"隐藏密码":"显示密码"} aria-pressed={visible.current} onClick={()=>toggle("current")}>{visible.current?<EyeOff size={17}/>:<Eye size={17}/>}</button>
                </span>
              </label>
              <label className="login-field">
                <span>新密码</span>
                <span className="login-password">
                  <input name="newPassword" type={visible.next?"text":"password"} value={newPassword} onChange={event=>setNewPassword(event.target.value)} placeholder="至少 8 个字符" maxLength={128} autoComplete="new-password" disabled={formBusy}/>
                  <button type="button" className="login-eye" aria-label={visible.next?"隐藏密码":"显示密码"} aria-pressed={visible.next} onClick={()=>toggle("next")}>{visible.next?<EyeOff size={17}/>:<Eye size={17}/>}</button>
                </span>
              </label>
              <label className="login-field">
                <span>确认新密码</span>
                <span className="login-password">
                  <input name="confirmPassword" type={visible.confirm?"text":"password"} value={confirmPassword} onChange={event=>setConfirmPassword(event.target.value)} placeholder="再次输入新密码" maxLength={128} autoComplete="new-password" disabled={formBusy}/>
                  <button type="button" className="login-eye" aria-label={visible.confirm?"隐藏密码":"显示密码"} aria-pressed={visible.confirm} onClick={()=>toggle("confirm")}>{visible.confirm?<EyeOff size={17}/>:<Eye size={17}/>}</button>
                </span>
              </label>
              <p className="account-hint">建议使用字母与数字组合，不要与其他网站使用相同密码。</p>
              {formError&&<div className="login-error" role="alert"><Info size={15}/><span>{formError}</span></div>}
              {formSuccess&&<div className="account-success" role="status"><Check size={15}/><span>{formSuccess}</span></div>}
              <button className="login-submit" type="submit" disabled={formBusy}>
                {formBusy?<LoaderCircle className="spin" size={18}/>:<KeyRound size={17}/>}
                {formBusy?"正在更新密码…":"更新密码"}
              </button>
            </form>
          </section>
          <section className="account-card" aria-labelledby="account-2fa-title">
            <div className="account-card-head">
              <span className="account-card-icon"><ShieldCheck size={20}/></span>
              <div><h2 id="account-2fa-title">两步验证（TOTP）</h2><p>开启后登录新设备时，除密码外还需输入验证器 App 生成的 6 位动态验证码。</p></div>
            </div>
            {twoFactorError&&<div className="login-error account-status" role="alert"><Info size={15}/><span>{twoFactorError}</span></div>}
            {twoFactorSuccess&&<div className="account-success account-status" role="status"><Check size={15}/><span>{twoFactorSuccess}</span></div>}
            {recoveryCodes.length>0&&<div className="account-recovery-box">
              <strong>一次性恢复码（仅显示这一次，请立即保存）</strong>
              <div className="account-recovery-codes">{recoveryCodes.map(code=><code key={code}>{code}</code>)}</div>
              <small>手机丢失或无法获取验证码时，每个恢复码可替代验证码登录一次；用完后不可再次查看。</small>
            </div>}
            {twoFactor?.enabled?<div className="account-2fa-disable">
              <p className="account-hint">已开启两步验证。剩余恢复码：{twoFactor.recoveryCodesLeft} 个。关闭需要验证当前密码和验证码。</p>
              <label className="login-field"><span>当前密码</span><input type="password" value={disablePassword} onChange={event=>setDisablePassword(event.target.value)} autoComplete="current-password" maxLength={128} disabled={twoFactorBusy}/></label>
              <label className="login-field"><span>验证码或恢复码</span><input value={disableCode} onChange={event=>setDisableCode(event.target.value)} placeholder="6 位验证码或恢复码" maxLength={32} autoComplete="one-time-code" disabled={twoFactorBusy}/></label>
              <div className="account-actions-row"><button type="button" className="account-button" onClick={()=>void disableTwoFactor()} disabled={twoFactorBusy}>{twoFactorBusy?<LoaderCircle className="spin" size={16}/>:<ShieldCheck size={16}/>}<span>关闭两步验证</span></button></div>
            </div>
            :twoFactorSetup?<div className="account-2fa-setup">
              <p className="account-hint">1. 在验证器 App（Google Authenticator、Microsoft Authenticator、1Password 等）中手动添加账号，参数：基于时间，6 位，30 秒。密钥：</p>
              <div className="account-2fa-secret"><code>{twoFactorSetup.secret}</code></div>
              <p className="account-hint">或复制下面的 otpauth 链接导入验证器：</p>
              <code className="account-2fa-link">{twoFactorSetup.otpauthUrl}</code>
              <p className="account-hint">2. 输入验证器 App 当前显示的 6 位验证码完成开启：</p>
              <label className="login-field"><span>6 位验证码</span><input value={twoFactorCode} onChange={event=>setTwoFactorCode(event.target.value.replace(/\D/g,"").slice(0,6))} placeholder="000000" maxLength={6} inputMode="numeric" autoComplete="one-time-code" disabled={twoFactorBusy}/></label>
              <div className="account-actions-row">
                <button type="button" className="account-button" onClick={()=>void enableTwoFactor()} disabled={twoFactorBusy}>{twoFactorBusy?<LoaderCircle className="spin" size={16}/>:<Check size={16}/>}<span>验证并开启</span></button>
                <button type="button" className="account-button subtle" onClick={()=>{setTwoFactorSetup(null);setTwoFactorCode("");clearTwoFactorMessages();}} disabled={twoFactorBusy}>取消</button>
              </div>
            </div>
            :<>
              <p className="account-hint">尚未开启两步验证。开启后登录新设备需输入动态验证码，并生成 8 个一次性恢复码。</p>
              <div className="account-actions-row"><button type="button" className="account-button" onClick={()=>void startTwoFactorSetup()} disabled={twoFactorBusy}>{twoFactorBusy?<LoaderCircle className="spin" size={16}/>:<KeyRound size={16}/>}<span>开启两步验证</span></button></div>
            </>}
          </section>
          <section className="account-card" aria-labelledby="account-sessions-title">
            <div className="account-card-head">
              <span className="account-card-icon sessions"><MonitorSmartphone size={20}/></span>
              <div><h2 id="account-sessions-title">登录设备</h2><p>如果你在公共电脑或其他浏览器登录过，可以一键让它们退出。当前设备会保持登录。</p></div>
            </div>
            {revokeError&&<div className="login-error account-status" role="alert"><Info size={15}/><span>{revokeError}</span></div>}
            {revokeSuccess&&<div className="account-success account-status" role="status"><Check size={15}/><span>{revokeSuccess}</span></div>}
            <div className="account-actions-row">
              <button type="button" className="account-button" onClick={()=>void revokeOthers()} disabled={revokeBusy}>
                {revokeBusy?<LoaderCircle className="spin" size={16}/>:<MonitorSmartphone size={16}/>}
                <span>{revokeBusy?"正在退出其他设备…":"退出其他设备"}</span>
              </button>
              <button type="button" className="account-button subtle" onClick={()=>void logout()} disabled={logoutBusy}>
                {logoutBusy?<LoaderCircle className="spin" size={16}/>:<LogOut size={16}/>}
                <span>{logoutBusy?"正在退出…":"退出登录"}</span>
              </button>
            </div>
          </section>
        </div>
      </div>}
    </main>
    <footer className="login-foot">云合文档 · 在线协作版<span>·</span>有序 · 安全 · 协作</footer>
  </div>;
}