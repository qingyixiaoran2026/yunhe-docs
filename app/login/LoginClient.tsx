"use client";
import {ArrowLeft,Cloud,Eye,EyeOff,FileText,Info,LoaderCircle,LogIn,ShieldCheck,Users,UserPlus} from "lucide-react";
import {useState,type FormEvent} from "react";

type Tab="login"|"register";

// 只接受站内相对路径，避免 return_to 被用来跳转到外部站点。
function safeReturnTo(raw:string|null){
  if(!raw||!raw.startsWith("/")||raw.startsWith("//")||raw.startsWith("/\\"))return "/";
  try{
    const base=window.location.origin;
    const url=new URL(raw,base);
    if(url.origin!==base)return "/";
    if(url.pathname==="/login")return "/";
    return url.pathname+url.search+url.hash;
  }catch{return "/";}
}

export default function LoginClient(){
  const[tab,setTab]=useState<Tab>("login");
  const[name,setName]=useState(""),[email,setEmail]=useState(""),[password,setPassword]=useState("");
  const[showPassword,setShowPassword]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const[twoFactorRequired,setTwoFactorRequired]=useState(false),[verificationCode,setVerificationCode]=useState("");
  const[ssoNotice]=useState(()=>{try{return typeof window==="undefined"?"":new URLSearchParams(window.location.search).get("sso_error")||"";}catch{return "";}});

  function switchTab(next:Tab){
    if(busy||next===tab)return;
    setTab(next);setError("");setPassword("");setShowPassword(false);setTwoFactorRequired(false);setVerificationCode("");
  }

  function startSso(){
    if(busy)return;
    const trimmedEmail=email.trim();
    if(!trimmedEmail||!trimmedEmail.includes("@")){setError("请先填写企业邮箱，再使用企业 SSO 登录。");return;}
    const returnTo=safeReturnTo(new URLSearchParams(window.location.search).get("return_to"));
    window.location.href="/api/auth/sso/start?email="+encodeURIComponent(trimmedEmail)+"&return_to="+encodeURIComponent(returnTo);
  }

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    setError("");
    const trimmedEmail=email.trim();
    if(!trimmedEmail){setError("请输入邮箱地址。");return;}
    if(!password){setError("请输入密码。");return;}
    if(tab==="register"&&password.length<8){setError("密码至少需要 8 个字符。");return;}
    setBusy(true);
    try{
      const loginBody:Record<string,string>={email:trimmedEmail,password};
      if(twoFactorRequired){
        if(!verificationCode.trim())throw new Error("请输入两步验证码或恢复码。");
        if(/^\d{6}$/.test(verificationCode.trim()))loginBody.totpCode=verificationCode.trim();else loginBody.recoveryCode=verificationCode.trim();
      }
      const response=await fetch(tab==="register"?"/api/auth/register":"/api/auth/login",{
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify(tab==="register"?{name:name.trim(),email:trimmedEmail,password}:loginBody),
      });
      const payload=await response.json().catch(()=>({})) as {error?:string;twoFactorRequired?:boolean};
      if(!response.ok)throw new Error(payload.error||"操作失败，请稍后重试。");
      if(payload.twoFactorRequired){setTwoFactorRequired(true);setVerificationCode("");setBusy(false);return;}
      // 只允许跳回站内相对路径，默认回首页。
      window.location.href=safeReturnTo(new URLSearchParams(window.location.search).get("return_to"));
    }catch(caught){
      const message=caught instanceof Error&&caught.message&&!/failed to fetch|networkerror|load failed/i.test(caught.message)?caught.message:"网络连接失败，请稍后重试。";
      setError(message);
      setBusy(false);
    }
  }

  const registering=tab==="register";
  return <div className="login-page">
    <header className="login-header">
      <a className="login-brand" href="/" aria-label="返回云合文档首页">
        <span className="login-brand-mark"><Cloud size={22} strokeWidth={2.2}/><i/></span>
        <span>云合文档<small>YUNHE DOCS</small></span>
      </a>
      <a className="login-back" href="/"><ArrowLeft size={14}/>返回首页</a>
    </header>
    <main className="login-main">
      <section className="login-aside">
        <span className="login-pill"><ShieldCheck size={14}/>云合文档 · 在线协作 · 数据自动保存</span>
        <h1>让每一个想法，<br/>都有<em>下文</em>。</h1>
        <p>这是云合文档的在线协作版本。登录后，你的文档、文件夹与协作记录会保存到你访问的服务中，换一台设备也能继续。</p>
        <ul className="login-points">
          <li><span className="login-point-icon"><ShieldCheck size={16}/></span><span><strong>账号安全</strong>密码加盐哈希保存，登录状态使用 HttpOnly Cookie。</span></li>
          <li><span className="login-point-icon"><FileText size={16}/></span><span><strong>内容自动保存</strong>在线文档随写随存，刷新页面或换设备都能继续。</span></li>
          <li><span className="login-point-icon"><Users size={16}/></span><span><strong>团队协作</strong>每个账号有自己的空间，通过邀请链接加入团队。</span></li>
        </ul>
      </section>
      <section className="login-card" aria-label="云合账号">
        <div className="login-tabs" role="tablist" aria-label="登录或注册">
          <button type="button" role="tab" aria-selected={tab==="login"} className={tab==="login"?"selected":""} onClick={()=>switchTab("login")}>登录</button>
          <button type="button" role="tab" aria-selected={tab==="register"} className={tab==="register"?"selected":""} onClick={()=>switchTab("register")}>注册</button>
        </div>
        <div className="login-card-head">
          <h2>{registering?"创建云合账号":"欢迎回来"}</h2>
          <p>{registering?"首次使用请先注册。昵称可以留空，默认使用邮箱前缀。":"用邮箱和密码登录，继续未完成的写作。"}</p>
        </div>
        <form className="login-form" onSubmit={submit} noValidate>
          {registering&&<label className="login-field">
            <span>昵称<em>（可留空）</em></span>
            <input name="name" value={name} onChange={event=>setName(event.target.value)} placeholder="默认使用邮箱前缀" maxLength={40} autoComplete="nickname" disabled={busy}/>
          </label>}
          <label className="login-field">
            <span>邮箱</span>
            <input name="email" type="email" value={email} onChange={event=>setEmail(event.target.value)} placeholder="you@example.com" maxLength={254} autoComplete="email" inputMode="email" autoFocus disabled={busy}/>
          </label>
          <label className="login-field">
            <span>密码</span>
            <span className="login-password">
              <input name="password" type={showPassword?"text":"password"} value={password} onChange={event=>setPassword(event.target.value)} placeholder={registering?"至少 8 个字符":"输入密码"} maxLength={128} autoComplete={registering?"new-password":"current-password"} disabled={busy}/>
              <button type="button" className="login-eye" aria-label={showPassword?"隐藏密码":"显示密码"} aria-pressed={showPassword} onClick={()=>setShowPassword(!showPassword)}>{showPassword?<EyeOff size={17}/>:<Eye size={17}/>}</button>
            </span>
          </label>
          {twoFactorRequired&&<label className="login-field">
            <span>两步验证码<em>（6 位数字，或一个未使用的恢复码）</em></span>
            <input name="verificationCode" value={verificationCode} onChange={event=>setVerificationCode(event.target.value)} placeholder="输入验证器中的 6 位验证码或恢复码" maxLength={32} autoComplete="one-time-code" inputMode="numeric" autoFocus disabled={busy}/>
            <small className="login-2fa-hint">该账号已开启两步验证，请打开验证器 App 查看验证码。<button type="button" onClick={()=>{setTwoFactorRequired(false);setVerificationCode("");setError("");}} disabled={busy}>返回上一步</button></small>
          </label>}
          {ssoNotice&&!error&&<div className="login-error" role="alert"><Info size={15}/><span>{ssoNotice}</span></div>}
          {error&&<div className="login-error" role="alert"><Info size={15}/><span>{error}</span></div>}
          <button className="login-submit" type="submit" disabled={busy}>
            {busy?<LoaderCircle className="spin" size={18}/>:registering?<UserPlus size={17}/>:<LogIn size={17}/>}
            {busy?(registering?"正在创建账号…":"正在登录…"):registering?"注册并进入":twoFactorRequired?"验证并登录":"登录"}
          </button>
        </form>
        {!registering&&<div className="login-sso">
          <button type="button" className="login-sso-button" onClick={startSso} disabled={busy}><ShieldCheck size={15}/>使用企业 SSO 登录</button>
          <small>填写企业邮箱后点击，将跳转到企业身份提供方进行登录。</small>
        </div>}
        <div className="login-note">
          <Info size={15}/>
          <span><strong>首次使用请先注册。</strong>注册后会自动创建你的工作空间；团队协作需要空间管理员发送邀请链接。忘记密码请联系部署管理员重置。</span>
        </div>
        <div className="login-switch-alt">
          {registering?"已经有账号了？":"还没有账号？"}
          <button type="button" onClick={()=>switchTab(registering?"login":"register")}>{registering?"直接登录":"立即注册"}</button>
        </div>
      </section>
    </main>
    <footer className="login-foot">云合文档 · 在线协作版<span>·</span>有序 · 安全 · 协作</footer>
  </div>;
}
