import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity, ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Bell, Briefcase,
  CalendarDays, ChartNoAxesCombined, Check, ChevronRight, CircleDollarSign,
  CreditCard, FileText, LayoutDashboard, LogOut, Plus, RefreshCw,
  ShieldCheck, Sparkles, Target, Trash2, Wallet, X, Upload, Download,
  TrendingUp, Landmark, Clock3, Send, CheckCircle2, AlertTriangle, Mic, Eye
} from "lucide-react";

const API = (import.meta as any).env.VITE_API_URL || "";
const TOKEN_KEY = "nexus_token";
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const money = (v: any) => new Intl.NumberFormat("uk-UA", { style: "currency", currency: "UAH", maximumFractionDigits: 0 }).format(Number(v || 0));
const dateLabel = (v: any) => v ? new Date(String(v).slice(0,10)+"T12:00:00").toLocaleDateString("uk-UA",{day:"2-digit",month:"short",year:"numeric"}) : "—";

async function api(path: string, token: string, options: RequestInit = {}) {
  const headers: Record<string,string> = { ...(options.body instanceof FormData ? {} : {"Content-Type":"application/json"}), ...(token ? {Authorization:`Bearer ${token}`} : {}), ...((options.headers || {}) as Record<string,string>) };
  const response = await fetch(`${API}/api${path}`, { ...options, headers });
  if (!response.ok) {
    const data = await response.json().catch(()=>({}));
    throw new Error(data.error || `Ошибка ${response.status}`);
  }
  const type = response.headers.get("content-type") || "";
  return type.includes("application/json") ? response.json() : response;
}

type Field = { name:string; label:string; type?:string; placeholder?:string; options?:{value:string;label:string}[]; required?:boolean; min?:string; step?:string };
type ModalConfig = { title:string; endpoint:string; method?:string; fields:Field[]; initial?:Record<string,any>; transform?:(v:Record<string,any>)=>any; refresh?:boolean };

const nav = [
  {id:"home",label:"Панель",icon:LayoutDashboard,group:"CORE"},
  {id:"wallets",label:"Кошельки",icon:Wallet,group:"FINANCE"},
  {id:"transactions",label:"Операции",icon:ArrowLeftRight,group:"FINANCE"},
  {id:"recurring",label:"Платежи",icon:RefreshCw,group:"FINANCE"},
  {id:"debts",label:"Долги",icon:CircleDollarSign,group:"FINANCE"},
  {id:"calendar",label:"Работа и смены",icon:CalendarDays,group:"LIFE"},
  {id:"goals",label:"Цели",icon:Target,group:"LIFE"},
  {id:"analytics",label:"Аналитика PRO",icon:ChartNoAxesCombined,group:"INTELLIGENCE"},
  {id:"documents",label:"Документы",icon:FileText,group:"INTELLIGENCE"},
  {id:"reminders",label:"Напоминания",icon:Bell,group:"INTELLIGENCE"},
  {id:"ai",label:"NEXUS AI",icon:Sparkles,group:"INTELLIGENCE"}
];

export default function App() {
  const [token,setToken]=useState(localStorage.getItem(TOKEN_KEY)||"");
  const [user,setUser]=useState<any>(null);
  const [authMode,setAuthMode]=useState<"login"|"register">("login");
  const [email,setEmail]=useState(""); const [password,setPassword]=useState(""); const [displayName,setDisplayName]=useState("");
  const [tab,setTab]=useState("home"); const [loading,setLoading]=useState(false); const [error,setError]=useState(""); const [notice,setNotice]=useState("");
  const [summary,setSummary]=useState<any>({}); const [wallets,setWallets]=useState<any[]>([]); const [transactions,setTransactions]=useState<any[]>([]);
  const [transfers,setTransfers]=useState<any[]>([]); const [shifts,setShifts]=useState<any[]>([]); const [workplaces,setWorkplaces]=useState<any[]>([]);
  const [workShifts,setWorkShifts]=useState<any[]>([]); const [goals,setGoals]=useState<any[]>([]); const [debts,setDebts]=useState<any[]>([]);
  const [recurring,setRecurring]=useState<any[]>([]); const [budgets,setBudgets]=useState<any[]>([]); const [savingRules,setSavingRules]=useState<any[]>([]);
  const [documents,setDocuments]=useState<any[]>([]); const [reminders,setReminders]=useState<any[]>([]); const [notifications,setNotifications]=useState<any[]>([]);
  const [achievements,setAchievements]=useState<any[]>([]);
  const [analytics,setAnalytics]=useState<any>({categories:[],months:[],netWorth:[]}); const [chat,setChat]=useState<any[]>([{role:"assistant",text:"Система NEXUS AI онлайн. Я могу анализировать доходы, расходы, цели и финансовую динамику. С чего начнём?"}]);
  const [prompt,setPrompt]=useState(""); const [modal,setModal]=useState<ModalConfig|null>(null); const [form,setForm]=useState<Record<string,any>>({});

  const load = useCallback(async () => {
    if(!token)return;
    setLoading(true); setError("");
    const paths=["/me","/summary","/wallets","/transactions","/transfers","/shifts","/workplaces","/work-shifts","/goals","/debts","/recurring","/budgets","/saving-rules","/documents","/reminders","/notifications","/analytics","/achievements"];
    const results=await Promise.allSettled(paths.map(p=>api(p,token)));
    const values=results.map(r=>r.status==="fulfilled"?r.value:null);
    if(results[0].status==="fulfilled")setUser(values[0]);
    const setters=[setSummary,setWallets,setTransactions,setTransfers,setShifts,setWorkplaces,setWorkShifts,setGoals,setDebts,setRecurring,setBudgets,setSavingRules,setDocuments,setReminders,setNotifications,setAnalytics,setAchievements];
    results.slice(1).forEach((r,i)=>{ if(r.status==="fulfilled") setters[i](values[i+1]); });
    const failed=results.filter(r=>r.status==="rejected");
    if(failed.length && results[0].status==="rejected")setError((failed[0] as PromiseRejectedResult).reason?.message||"Не удалось загрузить данные");
    setLoading(false);
  },[token]);

  useEffect(()=>{load();},[load]);
  useEffect(()=>{if(!notice)return;const t=window.setTimeout(()=>setNotice(""),3200);return()=>window.clearTimeout(t);},[notice]);

  async function authSubmit(e:any){
    e.preventDefault();setLoading(true);setError("");
    try{const d=await api(`/auth/${authMode}`,"",{method:"POST",body:JSON.stringify(authMode==="login"?{email,password}:{email,password,name:displayName})});
      localStorage.setItem(TOKEN_KEY,d.token);setToken(d.token);setUser(d.user);setNotice("Доступ к NEXUS открыт");
    }catch(err:any){setError(err.message);}finally{setLoading(false);}
  }
  function logout(){localStorage.removeItem(TOKEN_KEY);setToken("");setUser(null);setTab("home");}
  function openModal(config:ModalConfig){setModal(config);setForm({...Object.fromEntries(config.fields.map(f=>[f.name, f.type==="date"?(config.initial?.[f.name]||today()):(config.initial?.[f.name]??"") ])),...(config.initial||{})});}
  async function saveModal(e:any){
    e.preventDefault();if(!modal)return;
    try{const payload=modal.transform?modal.transform(form):form;
      await api(modal.endpoint,token,{method:modal.method||"POST",body:JSON.stringify(payload)});
      setModal(null);setNotice("Изменения сохранены");await load();
    }catch(err:any){setError(err.message);}
  }
  async function remove(path:string){
    if(!window.confirm("Удалить эту запись?"))return;
    try{await api(path,token,{method:"DELETE"});setNotice("Запись удалена");await load();}catch(err:any){setError(err.message);}
  }
  async function patch(path:string,payload:any){
    try{await api(path,token,{method:"PATCH",body:JSON.stringify(payload)});await load();}catch(err:any){setError(err.message);}
  }
  async function payRecurring(id:number){
    if(!window.confirm("Добавить этот платёж в расходы и перенести следующую дату?"))return;
    try{await api(`/recurring/${id}/pay`,token,{method:"POST",body:JSON.stringify({})});setNotice("Платёж добавлен в историю расходов");await load();}
    catch(err:any){setError(err.message);}
  }
  function addTransaction(){openModal({title:"Новая операция",endpoint:"/transactions",fields:[
    {name:"type",label:"Тип",type:"select",options:[{value:"expense",label:"Расход"},{value:"income",label:"Доход"}]},
    {name:"amount",label:"Сумма, ₴",type:"number",required:true,min:"0.01",step:"0.01"},
    {name:"category",label:"Категория",placeholder:"Продукты, зарплата…",required:true},
    {name:"wallet_id",label:"Кошелёк",type:"select",options:wallets.map(w=>({value:String(w.id),label:w.name}))},
    {name:"occurred_on",label:"Дата",type:"date"},{name:"note",label:"Примечание"}],initial:{type:"expense",category:"Продукты",wallet_id:String(wallets[0]?.id||"")} ,transform:v=>({...v,amount:Number(v.amount),wallet_id:v.wallet_id?Number(v.wallet_id):null})});}
  function create(kind:string){
    const cfg:Record<string,ModalConfig>={
      wallet:{title:"Новый кошелёк",endpoint:"/wallets",fields:[{name:"name",label:"Название",required:true},{name:"kind",label:"Тип",type:"select",options:[{value:"cash",label:"Наличные"},{value:"card",label:"Карта"},{value:"bank",label:"Банк"},{value:"savings",label:"Накопления"},{value:"other",label:"Другое"}]},{name:"opening_balance",label:"Начальный баланс",type:"number",min:"0",step:"0.01"}],initial:{kind:"cash",opening_balance:"0"},transform:v=>({...v,opening_balance:Number(v.opening_balance||0)})},
      transfer:{title:"Перевод между кошельками",endpoint:"/transfers",fields:[{name:"from_wallet_id",label:"Откуда",type:"select",options:wallets.map(w=>({value:String(w.id),label:w.name}))},{name:"to_wallet_id",label:"Куда",type:"select",options:wallets.map(w=>({value:String(w.id),label:w.name}))},{name:"amount",label:"Сумма, ₴",type:"number",required:true,min:"0.01",step:"0.01"},{name:"note",label:"Примечание"}],initial:{from_wallet_id:String(wallets[0]?.id||""),to_wallet_id:String(wallets[1]?.id||"")},transform:v=>({...v,from_wallet_id:Number(v.from_wallet_id),to_wallet_id:Number(v.to_wallet_id),amount:Number(v.amount)})},
      workplace:{title:"Место работы",endpoint:"/workplaces",fields:[{name:"name",label:"Название",required:true},{name:"pay_type",label:"Тип оплаты",type:"select",options:[{value:"per_shift",label:"За смену"},{value:"hourly",label:"Почасовая"},{value:"fixed",label:"Фиксированная"}]},{name:"rate",label:"Ставка, ₴",type:"number",min:"0",step:"0.01"}],initial:{pay_type:"per_shift",rate:"0"},transform:v=>({...v,rate:Number(v.rate||0)})},
      workshift:{title:"Рабочая смена",endpoint:"/work-shifts",fields:[{name:"workplace_id",label:"Место работы",type:"select",options:workplaces.map(w=>({value:String(w.id),label:w.name}))},{name:"shift_date",label:"Дата",type:"date"},{name:"status",label:"Статус",type:"select",options:[{value:"worked",label:"Отработано"},{value:"planned",label:"Запланировано"},{value:"day_off",label:"Выходной"}]},{name:"hours",label:"Часы",type:"number",min:"0",step:"0.5"},{name:"amount",label:"Заработано, ₴",type:"number",min:"0",step:"0.01"},{name:"note",label:"Примечание"}],initial:{workplace_id:String(workplaces[0]?.id||""),status:"worked",hours:"8",amount:"0"},transform:v=>({...v,workplace_id:Number(v.workplace_id),hours:Number(v.hours||0),amount:Number(v.amount||0)})},
      goal:{title:"Новая цель",endpoint:"/goals",fields:[{name:"title",label:"Название цели",required:true},{name:"target",label:"Целевая сумма, ₴",type:"number",required:true,min:"1"},{name:"current",label:"Уже накоплено, ₴",type:"number",min:"0"},{name:"due_date",label:"Желаемая дата",type:"date"}],initial:{current:"0"},transform:v=>({...v,target:Number(v.target),current:Number(v.current||0),due_date:v.due_date||null})},
      contribution:{title:"Пополнить цель",endpoint:"",fields:[{name:"amount",label:"Сумма, ₴",type:"number",required:true,min:"0.01",step:"0.01"},{name:"note",label:"Примечание"}],transform:v=>({...v,amount:Number(v.amount)})},
      debt:{title:"Добавить долг",endpoint:"/debts",fields:[{name:"person",label:"Человек",required:true},{name:"direction",label:"Направление",type:"select",options:[{value:"i_owe",label:"Я должен"},{value:"owed_to_me",label:"Мне должны"}]},{name:"amount",label:"Сумма, ₴",type:"number",required:true,min:"0.01"},{name:"due_date",label:"Срок возврата",type:"date"},{name:"note",label:"Примечание"}],initial:{direction:"i_owe"},transform:v=>({...v,amount:Number(v.amount),due_date:v.due_date||null})},
      recurring:{title:"Регулярный платёж",endpoint:"/recurring",fields:[{name:"title",label:"Название",required:true},{name:"amount",label:"Сумма, ₴",type:"number",required:true,min:"0.01"},{name:"category",label:"Категория"},{name:"cadence",label:"Периодичность",type:"select",options:[{value:"weekly",label:"Еженедельно"},{value:"monthly",label:"Ежемесячно"},{value:"yearly",label:"Ежегодно"}]},{name:"next_due",label:"Следующая дата",type:"date"},{name:"wallet_id",label:"Кошелёк",type:"select",options:wallets.map(w=>({value:String(w.id),label:w.name}))},{name:"note",label:"Примечание"}],initial:{category:"Подписки",cadence:"monthly",next_due:today(),wallet_id:String(wallets[0]?.id||"")},transform:v=>({...v,amount:Number(v.amount),wallet_id:v.wallet_id?Number(v.wallet_id):null})},
      reminder:{title:"Новое напоминание",endpoint:"/reminders",fields:[{name:"title",label:"Текст напоминания",required:true},{name:"remind_at",label:"Дата и время",type:"datetime-local"}]},
      budget:{title:"Лимит категории",endpoint:"/budgets",fields:[{name:"category",label:"Категория",required:true},{name:"monthly_limit",label:"Месячный лимит, ₴",type:"number",required:true,min:"1"}],transform:v=>({...v,monthly_limit:Number(v.monthly_limit)})},
      saving:{title:"Автонакопление",endpoint:"/saving-rules",fields:[{name:"goal_id",label:"Цель",type:"select",options:goals.map(g=>({value:String(g.id),label:g.title}))},{name:"amount",label:"Сумма, ₴",type:"number",required:true,min:"0.01"},{name:"cadence",label:"Период",type:"select",options:[{value:"daily",label:"Каждый день"},{value:"weekly",label:"Каждую неделю"},{value:"monthly",label:"Каждый месяц"}]},{name:"next_run",label:"Начать с",type:"date"}],initial:{goal_id:String(goals[0]?.id||""),cadence:"monthly",next_run:today()},transform:v=>({...v,goal_id:Number(v.goal_id),amount:Number(v.amount)})}
    };
    openModal(cfg[kind]);
  }
  async function contribute(goalId:number){
    openModal({title:"Пополнить цель",endpoint:`/goals/${goalId}/contributions`,fields:[{name:"amount",label:"Сумма, ₴",type:"number",required:true,min:"0.01"},{name:"note",label:"Примечание"}],transform:v=>({...v,amount:Number(v.amount)})});
  }
  async function uploadDocument(file?:File){
    if(!file)return;
    if(file.size>8*1024*1024){setError("Максимальный размер файла — 8 МБ");return;}
    const mime=file.type;
    if(!["image/jpeg","image/png","image/webp","application/pdf"].includes(mime)){setError("Поддерживаются JPG, PNG, WebP и PDF");return;}
    const reader=new FileReader();
    reader.onload=async()=>{try{
      const base64=String(reader.result).split(",")[1];
      const defaultTitle=file.name.replace(/\.[^.]+$/,"");
      const title=window.prompt("Название документа:",defaultTitle)||defaultTitle;
      const category=window.prompt("Категория (например, Чеки, Договоры, Счета):","Чеки")||"Другое";
      await api("/documents",token,{method:"POST",body:JSON.stringify({title,category,original_name:file.name,mime_type:mime,data:base64})});
      setNotice("Документ сохранён в защищённом хранилище");await load();
    }catch(err:any){setError(err.message);}};
    reader.readAsDataURL(file);
  }
  async function getDocumentBlob(id:number){
    const response=await fetch(`${API}/api/documents/${id}`,{headers:{Authorization:`Bearer ${token}`}});
    if(!response.ok)throw new Error("Не удалось получить документ");
    return response.blob();
  }
  async function openDocument(id:number){
    try{const blob=await getDocumentBlob(id);const url=URL.createObjectURL(blob);window.open(url,"_blank","noopener");window.setTimeout(()=>URL.revokeObjectURL(url),60000);}
    catch(err:any){setError(err.message);}
  }
  async function downloadDocument(id:number,name:string){
    try{const blob=await getDocumentBlob(id);const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);}
    catch(err:any){setError(err.message);}
  }
  async function backup(){
    try{const d=await api("/backup",token);const blob=new Blob([JSON.stringify(d,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="nexus-backup.json";a.click();URL.revokeObjectURL(url);setNotice("Резервная копия подготовлена");}catch(err:any){setError(err.message);}
  }
  function startVoice(){
    const Speech=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition;
    if(!Speech){setError("Голосовой ввод не поддерживается этим браузером. Попробуй Chrome.");return;}
    const recognition=new Speech();recognition.lang="ru-RU";recognition.interimResults=false;recognition.maxAlternatives=1;
    recognition.onresult=(event:any)=>setPrompt((current:string)=>`${current}${current?" ":""}${event.results?.[0]?.[0]?.transcript||""}`);
    recognition.onerror=()=>setError("Не удалось распознать речь. Проверь разрешение на микрофон.");
    try{recognition.start();}catch{setError("Голосовой ввод уже активен.");}
  }
  async function askAI(e:any){
    e.preventDefault();const q=prompt.trim();if(!q)return;setPrompt("");setChat(c=>[...c,{role:"user",text:q}]);
    try{const d=await api("/ai/chat",token,{method:"POST",body:JSON.stringify({message:q})});setChat(c=>[...c,{role:"assistant",text:d.reply}]);}
    catch(err:any){setChat(c=>[...c,{role:"assistant",text:err.message}]);}
  }

  const unread=notifications.filter(n=>!n.is_read).length;
  const monthNet=Number(summary.income||0)-Number(summary.expense||0);
  const monthLabel=new Date().toLocaleDateString("ru-RU",{month:"long",year:"numeric"});
  const monthExpenses=useMemo(()=>analytics.months||[],[analytics]);
  const maxMonth=Math.max(1,...monthExpenses.map((m:any)=>Number(m.income||0)),...monthExpenses.map((m:any)=>Number(m.expense||0)));
  const avgMonthlyNet=monthExpenses.length?monthExpenses.reduce((sum:number,m:any)=>sum+Number(m.income||0)-Number(m.expense||0),0)/monthExpenses.length:0;
  const forecast=(months:number)=>Number(summary.netWorth||0)+avgMonthlyNet*months;
  const elapsedDays=new Date().getDate();
  const avgDailyIncome=Number(summary.income||0)/Math.max(1,elapsedDays);
  const avgDailyExpense=Number(summary.expense||0)/Math.max(1,elapsedDays);
  const bestMonth=monthExpenses.reduce((best:any,m:any)=>!best||Number(m.income)-Number(m.expense)>Number(best.income)-Number(best.expense)?m:best,null);
  const daysInMonth=new Date(new Date().getFullYear(),new Date().getMonth()+1,0).getDate();
  const salaryForecast=Number(analytics.work?.earnings||0)/Math.max(1,elapsedDays)*daysInMonth;
  const activeNav=nav.find(n=>n.id===tab);

  if(!token)return <div className="auth-screen"><div className="auth-glow"/><div className="auth-brand"><div className="brand-symbol">N</div><div><b>NEXUS</b><small>PERSONAL FINANCE SYSTEM</small></div></div><form className="auth-panel" onSubmit={authSubmit}><div className="eyebrow">SECURE ACCESS / 03.0</div><h1>{authMode==="login"?"С возвращением":"Создать аккаунт"}</h1><p>Финансы, работа и цели — под единым контролем.</p>{authMode==="register"&&<input placeholder="Имя" value={displayName} onChange={e=>setDisplayName(e.target.value)} required/>}<input type="email" placeholder="Email" value={email} onChange={e=>setEmail(e.target.value)} required/><input type="password" placeholder={authMode==="register"?"Пароль (от 8 символов)":"Пароль"} value={password} onChange={e=>setPassword(e.target.value)} minLength={authMode==="register"?8:undefined} required/>{error&&<div className="error-box">{error}</div>}<button className="button primary wide" disabled={loading}>{loading?"Подождите…":authMode==="login"?"Войти в систему":"Зарегистрироваться"}</button><button type="button" className="link-button" onClick={()=>setAuthMode(authMode==="login"?"register":"login")}>{authMode==="login"?"Нет аккаунта? Создать":"Уже есть аккаунт? Войти"}</button></form><div className="auth-foot">PRIVATE FINANCE SPACE · UAH · ENCRYPTED SESSION</div></div>;

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand-lockup"><div className="brand-symbol">N</div><div><b>NEXUS</b><small>FINANCE COMMAND</small></div></div>
      <div className="system-state"><span className="pulse-dot"/> SYSTEM ONLINE <span>V3.0</span></div>
      {["CORE","FINANCE","LIFE","INTELLIGENCE"].map(group=><div className="nav-group" key={group}><div className="nav-caption">{group}</div>{nav.filter(n=>n.group===group).map(n=><button key={n.id} className={`nav-link ${tab===n.id?"selected":""}`} onClick={()=>setTab(n.id)}><n.icon size={17}/><span>{n.label}</span>{n.id==="reminders"&&unread>0&&<i>{unread}</i>}</button>)}</div>)}
      <div className="sidebar-bottom"><div className="user-row"><div className="user-avatar">{(user?.display_name||user?.name||email||"N").slice(0,1).toUpperCase()}</div><div className="user-info"><b>{user?.display_name||user?.name||"NEXUS user"}</b><small>{user?.email||email}</small></div><button className="icon-button" title="Выйти" onClick={logout}><LogOut size={16}/></button></div><button className="backup-link" onClick={backup}><Download size={14}/> Экспортировать данные</button></div>
    </aside>
    <main className="main-area">
      <header className="topbar"><div><div className="eyebrow">NEXUS / {monthLabel}</div><h1>{activeNav?.label||"Панель"}</h1></div><div className="top-actions"><div className="connection"><span className="pulse-dot"/> ONLINE</div><button className="icon-button notification-button" onClick={()=>setTab("reminders")}><Bell size={18}/>{unread>0&&<i/>}</button>{!["documents","ai"].includes(tab)&&<button className="button primary" onClick={()=>tab==="home"||tab==="transactions"?addTransaction():tab==="wallets"?create("wallet"):tab==="calendar"?(workplaces.length?create("workshift"):create("workplace")):tab==="goals"?create("goal"):tab==="debts"?create("debt"):tab==="recurring"?create("recurring"):tab==="analytics"?create("budget"):create("reminder")}><Plus size={16}/> Добавить</button>}</div></header>
      {error&&<div className="alert error-box"><AlertTriangle size={16}/>{error}<button onClick={()=>setError("")}><X size={15}/></button></div>}
      {notice&&<div className="alert success-box"><CheckCircle2 size={16}/>{notice}</div>}
      {loading&&<div className="loading-line"/>}

      {tab==="home"&&<div className="page-stack">
        <section className="hero-panel"><div className="hero-copy"><div className="eyebrow">PERSONAL FINANCE CORE / LIVE DATA</div><h2>Контролируй капитал.<br/><span>Строй своё будущее.</span></h2><p>Единый центр управления деньгами, рабочими сменами и финансовыми целями.</p><div className="hero-metrics"><div><small>КАПИТАЛ</small><b>{money(summary.capital)}</b></div><div><small>РЕЗУЛЬТАТ МЕСЯЦА</small><b className={monthNet>=0?"positive":"negative"}>{money(monthNet)}</b></div></div></div><div className="core-visual"><div className="core-halo"/><div className="core-ring ring-a"/><div className="core-ring ring-b"/><div className="core-ring ring-c"/><div className="core-diamond"/><div className="core-cross cross-a"/><div className="core-cross cross-b"/><div className="core-readout">NEXUS<br/><b>CORE</b><small>ACTIVE</small></div><div className="orbit-point point-a"/><div className="orbit-point point-b"/></div><div className="hero-bottom"><span><ShieldCheck size={14}/> Личные данные защищены</span><span><Activity size={14}/> Финансовый мониторинг активен</span></div></section>
        <div className="stats-grid">
          <Stat icon={<TrendingUp/>} label="Доходы за месяц" value={money(summary.income)} tone="green"/>
          <Stat icon={<ArrowDownLeft/>} label="Расходы за месяц" value={money(summary.expense)} tone="red"/>
          <Stat icon={<Landmark/>} label="Чистый капитал" value={money(summary.netWorth)} tone="cyan"/>
          <Stat icon={<CreditCard/>} label="Кошельки" value={wallets.length} suffix="активных счетов"/>
        </div>
        <div className="two-columns">
          <section className="panel"><PanelTitle eyebrow="RECENT ACTIVITY" title="Последние операции" action={()=>setTab("transactions")}/>{transactions.slice(0,6).map(t=><div className="data-row" key={t.id}><div className={`row-icon ${t.type}`} >{t.type==="income"?<ArrowDownLeft size={17}/>:<ArrowUpRight size={17}/>}</div><div className="row-main"><b>{t.category}</b><small>{t.note||t.wallet_name||"Операция"} · {dateLabel(t.occurred_on)}</small></div><strong className={t.type==="income"?"positive":"negative"}>{t.type==="income"?"+":"−"}{money(t.amount)}</strong></div>)}{!transactions.length&&<Empty text="Добавь первую финансовую операцию"/>}</section>
          <section className="panel"><PanelTitle eyebrow="SAVINGS PROGRESS" title="Твои цели" action={()=>setTab("goals")}/>{goals.slice(0,4).map(g=><div className="goal-mini" key={g.id}><div className="row-between"><b>{g.title}</b><small>{Math.min(100,Math.round(Number(g.current)/Math.max(1,Number(g.target))*100))}%</small></div><div className="progress-track"><span style={{width:`${Math.min(100,Number(g.current)/Math.max(1,Number(g.target))*100)}%`}}/></div><small>{money(g.current)} / {money(g.target)}</small></div>)}{!goals.length&&<Empty text="Создай цель накопления"/>}</section>
        </div>
        <section className="panel"><PanelTitle eyebrow="ACHIEVEMENTS / PROGRESS" title="Достижения NEXUS"/>{achievements.map(a=><div className="data-row" key={a.id}><div className="row-icon goal"><CheckCircle2 size={17}/></div><div className="row-main"><b>{({first_operation:"Первая операция",ten_operations:"10 финансовых операций",first_goal:"Первая финансовая цель",goal_completed:"Цель достигнута"} as any)[a.achievement_key]||a.achievement_key}</b><small>Получено {dateLabel(a.unlocked_at)}</small></div><strong className="positive">UNLOCKED</strong></div>)}{!achievements.length&&<Empty text="Добавь первую операцию или создай цель, чтобы открыть достижения"/>}</section>
      </div>}

      {tab==="wallets"&&<div className="page-stack"><SectionHead eyebrow="ASSET MANAGEMENT" title="Мои кошельки" desc="Баланс каждого счёта и переводы между ними." action="Новый кошелёк" onAction={()=>create("wallet")}/><div className="wallet-grid">{wallets.map(w=><div className="wallet-card" key={w.id}><div className="wallet-top"><div className="wallet-icon"><Wallet size={20}/></div><span>{w.is_default?"ОСНОВНОЙ":String(w.kind).toUpperCase()}</span></div><h3>{w.name}</h3><strong>{money(w.balance)}</strong><div className="wallet-actions"><small>Начальный баланс: {money(w.opening_balance)}</small><button className="icon-button" onClick={()=>remove(`/wallets/${w.id}`)}><Trash2 size={15}/></button></div></div>)}</div><div className="panel"><PanelTitle eyebrow="INTERNAL MOVEMENT" title="Переводы между счетами" action={()=>create("transfer")}/>{transfers.slice(0,12).map(t=><div className="data-row" key={t.id}><div className="row-icon transfer"><ArrowLeftRight size={17}/></div><div className="row-main"><b>{t.from_name} → {t.to_name}</b><small>{t.note||"Внутренний перевод"}</small></div><strong>{money(t.amount)}</strong><button className="icon-button" onClick={()=>remove(`/transfers/${t.id}`)}><Trash2 size={15}/></button></div>)}{!transfers.length&&<Empty text="Переводы появятся здесь"/>}</div></div>}

      {tab==="transactions"&&<div className="page-stack"><SectionHead eyebrow="CASH FLOW" title="История операций" desc="Все доходы и расходы с привязкой к кошелькам." action="Добавить операцию" onAction={addTransaction}/><div className="stats-grid compact"><Stat label="Доходы" value={money(summary.income)} tone="green"/><Stat label="Расходы" value={money(summary.expense)} tone="red"/><Stat label="Баланс месяца" value={money(monthNet)} tone="cyan"/></div><div className="panel">{transactions.map(t=><div className="data-row" key={t.id}><div className={`row-icon ${t.type}`}>{t.type==="income"?<ArrowDownLeft size={17}/>:<ArrowUpRight size={17}/>}</div><div className="row-main"><b>{t.category}</b><small>{dateLabel(t.occurred_on)} · {t.wallet_name||"Кошелёк"}{t.note?` · ${t.note}`:""}</small></div><strong className={t.type==="income"?"positive":"negative"}>{t.type==="income"?"+":"−"}{money(t.amount)}</strong><button className="icon-button" onClick={()=>remove(`/transactions/${t.id}`)}><Trash2 size={15}/></button></div>)}{!transactions.length&&<Empty text="Пока нет операций"/>}</div></div>}

      {tab==="recurring"&&<div className="page-stack"><SectionHead eyebrow="SUBSCRIPTIONS / FIXED COSTS" title="Регулярные платежи" desc="Подписки, счета и обязательные расходы." action="Добавить платёж" onAction={()=>create("recurring")}/><div className="panel">{recurring.map(r=><div className="data-row" key={r.id}><div className="row-icon recurring"><RefreshCw size={17}/></div><div className="row-main"><b>{r.title}</b><small>{r.category} · {r.cadence==="monthly"?"Ежемесячно":r.cadence==="weekly"?"Еженедельно":"Ежегодно"} · Следующий: {dateLabel(r.next_due)}</small></div><strong>{money(r.amount)}</strong><button className="icon-button" title="Отметить как оплаченный" onClick={()=>payRecurring(r.id)}><CheckCircle2 size={16}/></button><button className="icon-button" onClick={()=>patch(`/recurring/${r.id}`,{is_active:!r.is_active})}>{r.is_active?<Check size={16}/>:<RefreshCw size={16}/>}</button><button className="icon-button" onClick={()=>remove(`/recurring/${r.id}`)}><Trash2 size={15}/></button></div>)}{!recurring.length&&<Empty text="Добавь подписки и обязательные платежи"/>}</div></div>}

      {tab==="debts"&&<div className="page-stack"><SectionHead eyebrow="LIABILITIES / RECEIVABLES" title="Долги и обязательства" desc="Отслеживай, кто должен тебе и кому должен ты." action="Добавить долг" onAction={()=>create("debt")}/><div className="stats-grid compact"><Stat label="Я должен" value={money(summary.liabilities)} tone="red"/><Stat label="Мне должны" value={money(summary.receivables)} tone="green"/></div><div className="panel">{debts.map(d=><div className="data-row" key={d.id}><div className={`row-icon ${d.direction==="i_owe"?"expense":"income"}`}><CircleDollarSign size={17}/></div><div className="row-main"><b>{d.person}</b><small>{d.direction==="i_owe"?"Я должен":"Мне должны"} · Осталось {money(d.remaining)}{d.due_date?` · до ${dateLabel(d.due_date)}`:""}</small></div><strong>{money(d.amount)}</strong><button className="icon-button" title="Закрыть долг" onClick={()=>patch(`/debts/${d.id}`,{remaining:0,is_settled:true})}><CheckCircle2 size={16}/></button><button className="icon-button" onClick={()=>remove(`/debts/${d.id}`)}><Trash2 size={15}/></button></div>)}{!debts.length&&<Empty text="Долгов пока нет"/>}</div></div>}

      {tab==="calendar"&&<div className="page-stack"><SectionHead eyebrow="WORK / SHIFT TRACKER" title="Работа и смены" desc="Несколько мест работы, часы, выходные и начисления." action={workplaces.length?"Добавить смену":"Добавить место работы"} onAction={()=>create(workplaces.length?"workshift":"workplace")}/><div className="stats-grid compact"><Stat label="Часы за месяц" value={`${Number(analytics.work?.hours||0).toFixed(1)} ч`} tone="cyan"/><Stat label="Заработано" value={money(analytics.work?.earnings)} tone="green"/><Stat label="Смены" value={analytics.work?.shifts||0} tone="violet"/><Stat label="Прогноз зарплаты" value={money(salaryForecast)} suffix="оценка по текущему темпу" tone="green"/></div><div className="two-columns"><section className="panel"><PanelTitle eyebrow="WORKPLACES" title="Места работы" action={()=>create("workplace")}/>{workplaces.map(w=><div className="data-row" key={w.id}><div className="row-icon work"><Briefcase size={17}/></div><div className="row-main"><b>{w.name}</b><small>{w.pay_type==="hourly"?"Почасовая":w.pay_type==="fixed"?"Фиксированная":"За смену"} ставка · {money(w.rate)}</small></div><button className="icon-button" onClick={()=>remove(`/workplaces/${w.id}`)}><Trash2 size={15}/></button></div>)}{!workplaces.length&&<Empty text="Добавь место работы"/>}</section><section className="panel"><PanelTitle eyebrow="SHIFT LOG" title="Последние смены"/>{workShifts.slice(0,15).map(s=><div className="data-row" key={s.id}><div className={`row-icon ${s.status==="worked"?"income":"transfer"}`}><Clock3 size={17}/></div><div className="row-main"><b>{s.workplace_name}</b><small>{dateLabel(s.shift_date)} · {s.status==="worked"?"Отработано":s.status==="planned"?"План":"Выходной"} · {s.hours} ч</small></div><strong>{money(s.amount)}</strong><button className="icon-button" onClick={()=>remove(`/work-shifts/${s.id}`)}><Trash2 size={15}/></button></div>)}{!workShifts.length&&<Empty text="Смены появятся здесь"/>}</section></div></div>}

      {tab==="goals"&&<div className="page-stack"><SectionHead eyebrow="SAVINGS / MILESTONES" title="Финансовые цели" desc="Создавай цели, пополняй их и настраивай автоматические накопления." action="Новая цель" onAction={()=>create("goal")}/><div className="goal-grid">{goals.map(g=>{const pct=Math.min(100,Number(g.current)/Math.max(1,Number(g.target))*100);return <div className="goal-card" key={g.id}><div className="goal-top"><div className="goal-icon"><Target size={19}/></div><button className="icon-button" onClick={()=>remove(`/goals/${g.id}`)}><Trash2 size={15}/></button></div><h3>{g.title}</h3><div className="goal-amount">{money(g.current)} <small>из {money(g.target)}</small></div><div className="progress-track"><span style={{width:`${pct}%`}}/></div><div className="row-between"><small>{Math.round(pct)}% выполнено</small><small>{g.due_date?`Цель: ${dateLabel(g.due_date)}`:"Без срока"}</small></div><button className="button secondary full" onClick={()=>contribute(g.id)}>Пополнить цель</button></div>})}{!goals.length&&<Empty text="Создай первую цель накопления"/>}</div><div className="panel"><PanelTitle eyebrow="AUTO SAVE" title="Автоматическое распределение" action={()=>create("saving")}/><p className="forecast-note">По расписанию NEXUS автоматически учитывает пополнения в прогрессе цели. Это учёт накоплений внутри приложения, а не банковский перевод.</p>{savingRules.map(r=><div className="data-row" key={r.id}><div className="row-icon goal"><Target size={17}/></div><div className="row-main"><b>{r.goal_title}</b><small>{money(r.amount)} · {r.cadence} · Следующее: {dateLabel(r.next_run)}</small></div><button className="icon-button" onClick={()=>patch(`/saving-rules/${r.id}`,{is_active:!r.is_active})}>{r.is_active?<Check size={16}/>:<RefreshCw size={16}/>}</button><button className="icon-button" onClick={()=>remove(`/saving-rules/${r.id}`)}><Trash2 size={15}/></button></div>)}{!savingRules.length&&<Empty text="Правила накоплений пока не настроены"/>}</div></div>}

      {tab==="analytics"&&<div className="page-stack">
        <SectionHead eyebrow="FINANCIAL INTELLIGENCE" title="Аналитика PRO" desc="История капитала, категории расходов и динамика доходов." action="Экспорт данных" onAction={backup}/>
        <div className="stats-grid compact">
          <Stat label="Чистый капитал" value={money(summary.netWorth)} tone="cyan"/>
          <Stat label="Средний доход / мес." value={money(monthExpenses.length?monthExpenses.reduce((a:number,m:any)=>a+Number(m.income),0)/monthExpenses.length:0)} tone="green"/>
          <Stat label="Целей достигнуто" value={`${analytics.goals?.completed||0} / ${analytics.goals?.total||0}`} tone="violet"/>
          <Stat label="Средний доход / день" value={money(avgDailyIncome)} tone="green"/>
          <Stat label="Средний расход / день" value={money(avgDailyExpense)} tone="red"/>
          <Stat label="Самый прибыльный месяц" value={bestMonth?new Date(bestMonth.month+"-01T12:00:00").toLocaleDateString("ru-RU",{month:"short",year:"numeric"}):"—"} tone="cyan"/>
        </div>
        <div className="two-columns">
          <section className="panel">
            <PanelTitle eyebrow="CASH FLOW / 12 MONTHS" title="Доходы и расходы"/>
            {monthExpenses.map((m:any)=><div className="chart-month" key={m.month}>
              <div className="row-between"><b>{new Date(m.month+"-01T12:00:00").toLocaleDateString("ru-RU",{month:"short",year:"2-digit"})}</b><small>{money(Number(m.income)-Number(m.expense))}</small></div>
              <div className="bar-pair"><span className="bar income-bar" style={{width:`${Number(m.income)/maxMonth*100}%`}}/><span className="bar expense-bar" style={{width:`${Number(m.expense)/maxMonth*100}%`}}/></div>
            </div>)}
            {!monthExpenses.length&&<Empty text="Для графика добавь операции"/>}
            <div className="chart-legend"><span><i className="legend-income"/> Доходы</span><span><i className="legend-expense"/> Расходы</span></div>
          </section>
          <section className="panel">
            <PanelTitle eyebrow="SPENDING STRUCTURE" title="Расходы по категориям"/>
            {(analytics.categories||[]).slice(0,10).map((c:any)=>{
              const total=(analytics.categories||[]).reduce((a:number,x:any)=>a+Number(x.amount),0)||1;
              return <div className="category-line" key={c.category}>
                <div className="row-between"><b>{c.category}</b><strong>{money(c.amount)}</strong></div>
                <div className="progress-track"><span style={{width:`${Number(c.amount)/total*100}%`}}/></div>
              </div>;
            })}
            {!analytics.categories?.length&&<Empty text="Нет данных о расходах"/>}
          </section>
        </div>
        <section className="panel">
          <PanelTitle eyebrow="BUDGET CONTROL" title="Лимиты расходов" action={()=>create("budget")}/>
          {budgets.map((b:any)=>{
            const pct=Number(b.spent)/Math.max(1,Number(b.monthly_limit))*100;
            return <div className="category-line" key={b.id}>
              <div className="row-between"><b>{b.category}</b><strong className={pct>100?"negative":""}>{money(b.spent)} / {money(b.monthly_limit)}</strong></div>
              <div className="progress-track"><span style={{width:`${Math.min(100,pct)}%`,background:pct>100?"linear-gradient(90deg,#df7187,#ff9aa0)":undefined}}/></div>
              <div className="row-between"><small>{Math.round(pct)}% использовано</small><button className="text-action" onClick={()=>remove(`/budgets/${b.id}`)}>Удалить</button></div>
            </div>;
          })}
          {!budgets.length&&<Empty text="Настрой лимиты, чтобы отслеживать превышение бюджета"/>}
        </section>
        <section className="panel">
          <PanelTitle eyebrow="ESTIMATED OUTLOOK" title="Прогноз капитала"/>
          <p className="forecast-note">Оценка на основе среднего чистого результата за доступные месяцы. Это не гарантированный доход.</p>
          <div className="forecast-grid">
            {[3,6,12].map(n=><div className="forecast-item" key={n}><small>ЧЕРЕЗ {n} МЕС.</small><b>{money(forecast(n))}</b></div>)}
          </div>
        </section>
        <section className="panel">
          <PanelTitle eyebrow="NET WORTH HISTORY" title="История капитала"/>
          {(analytics.netWorth||[]).slice(-14).map((n:any)=><div className="data-row" key={n.id}>
            <div className="row-icon transfer"><TrendingUp size={17}/></div>
            <div className="row-main"><b>{dateLabel(n.snapshot_date)}</b><small>Активы {money(n.assets)} · Обязательства {money(n.liabilities)}</small></div>
            <strong>{money(n.net_worth)}</strong>
          </div>)}
          {!analytics.netWorth?.length&&<Empty text="История появится после ежедневных обновлений"/>}
        </section>
      </div>}

      {tab==="documents"&&<div className="page-stack"><SectionHead eyebrow="PRIVATE VAULT" title="Документы и чеки" desc="Файлы хранятся в базе данных и доступны только после авторизации."/><label className="upload-zone"><Upload size={24}/><b>Загрузить документ</b><span>JPG, PNG, WebP или PDF · до 8 МБ</span><input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e=>uploadDocument(e.target.files?.[0])}/></label><div className="panel">{documents.map(d=><div className="data-row" key={d.id}><div className="row-icon document"><FileText size={17}/></div><div className="row-main"><b>{d.title}</b><small>{d.original_name} · {(Number(d.byte_size)/1024/1024).toFixed(2)} МБ · {dateLabel(d.created_at)}</small></div><button className="icon-button" title="Открыть" onClick={()=>openDocument(d.id)}><Eye size={16}/></button><button className="icon-button" title="Скачать" onClick={()=>downloadDocument(d.id,d.original_name)}><Download size={16}/></button><button className="icon-button" onClick={()=>remove(`/documents/${d.id}`)}><Trash2 size={15}/></button></div>)}{!documents.length&&<Empty text="Загруженные документы будут отображаться здесь"/>}</div></div>}

      {tab==="reminders"&&<div className="page-stack"><SectionHead eyebrow="ALERT CENTER" title="Уведомления и напоминания" desc="Следи за важными датами и финансовыми событиями." action="Новое напоминание" onAction={()=>create("reminder")}/><div className="two-columns"><section className="panel"><PanelTitle eyebrow="REMINDERS" title="Мои напоминания"/>{reminders.map(r=><div className="data-row" key={r.id}><div className="row-icon recurring"><Bell size={17}/></div><div className="row-main"><b className={r.done?"dimmed":""}>{r.title}</b><small>{r.remind_at?new Date(r.remind_at).toLocaleString("ru-RU"):"Без даты"}</small></div><button className="icon-button" onClick={()=>patch(`/reminders/${r.id}`,{done:!r.done})}><Check size={16}/></button><button className="icon-button" onClick={()=>remove(`/reminders/${r.id}`)}><Trash2 size={15}/></button></div>)}{!reminders.length&&<Empty text="Напоминаний пока нет"/>}</section><section className="panel"><PanelTitle eyebrow="SYSTEM ALERTS" title="Центр уведомлений"/>{notifications.map(n=><div className="data-row" key={n.id}><div className={`row-icon ${n.is_read?"transfer":"recurring"}`}><Bell size={17}/></div><div className="row-main"><b>{n.title}</b><small>{n.body||dateLabel(n.created_at)}</small></div>{!n.is_read&&<button className="icon-button" onClick={()=>patch(`/notifications/${n.id}`,{is_read:true})}><Check size={16}/></button>}</div>)}{!notifications.length&&<Empty text="Новых системных уведомлений нет"/>}</section></div></div>}

      {tab==="ai"&&<div className="page-stack"><section className="ai-header"><div className="ai-orb"><Sparkles size={27}/></div><div><div className="eyebrow">NEXUS INTELLIGENCE</div><h2>Твой финансовый аналитик</h2><p>Задавай вопросы о расходах, доходах, целях и финансовых привычках.</p></div></section><div className="chat-panel"><div className="chat-log">{chat.map((m,i)=><div className={`chat-bubble ${m.role}`} key={i}><small>{m.role==="assistant"?"NEXUS AI":"ВЫ"}</small><p>{m.text}</p></div>)}</div><div className="ai-prompts">{["Сколько я потратил в этом месяце?","Какие категории расходов самые большие?","Как быстрее накопить на цель?"].map(q=><button key={q} onClick={()=>setPrompt(q)}>{q}</button>)}</div><form className="chat-input" onSubmit={askAI}><input value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="Спроси NEXUS AI…"/><button type="button" className="icon-button" title="Голосовой ввод" onClick={startVoice}><Mic size={17}/></button><button className="button primary" disabled={!prompt.trim()}><Send size={16}/></button></form></div></div>}
      <footer className="app-footer"><span>NEXUS FINANCE COMMAND · 3.0</span><span>PRIVATE SESSION · {user?.email||"SECURE"}</span></footer>
    </main>
    <nav className="mobile-nav">{nav.filter(n=>["home","wallets","transactions","calendar","goals","ai"].includes(n.id)).map(n=><button key={n.id} className={tab===n.id?"active":""} onClick={()=>setTab(n.id)}><n.icon size={18}/><small>{n.label}</small></button>)}</nav>
    {modal&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setModal(null);}}><form className="modal-card" onSubmit={saveModal}><div className="modal-head"><div><div className="eyebrow">NEXUS / NEW RECORD</div><h2>{modal.title}</h2></div><button type="button" className="icon-button" onClick={()=>setModal(null)}><X size={18}/></button></div><div className="modal-fields">{modal.fields.map(f=><label key={f.name}>{f.label}{f.type==="select"?<select required={f.required} value={form[f.name]??""} onChange={e=>setForm(v=>({...v,[f.name]:e.target.value}))}><option value="">Выбрать…</option>{(f.options||[]).map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>:<input type={f.type||"text"} placeholder={f.placeholder||""} required={f.required} min={f.min} step={f.step} value={form[f.name]??""} onChange={e=>setForm(v=>({...v,[f.name]:e.target.value}))}/>}</label>)}</div><div className="modal-actions"><button type="button" className="button secondary" onClick={()=>setModal(null)}>Отмена</button><button className="button primary"><Check size={16}/> Сохранить</button></div></form></div>}
  </div>;
}

function Stat({icon,label,value,suffix,tone="cyan"}:{icon?:any;label:string;value:any;suffix?:string;tone?:string}){
  return <div className={`stat-card ${tone}`}><div className="stat-top"><span>{label}</span>{icon&&<i>{icon}</i>}</div><b>{value}</b>{suffix&&<small>{suffix}</small>}</div>;
}
function PanelTitle({eyebrow,title,action}:{eyebrow:string;title:string;action?:()=>void}){
  return <div className="panel-title"><div><div className="eyebrow">{eyebrow}</div><h3>{title}</h3></div>{action&&<button className="text-action" onClick={action}>Открыть <ChevronRight size={14}/></button>}</div>;
}
function SectionHead({eyebrow,title,desc,action,onAction}:{eyebrow:string;title:string;desc:string;action?:string;onAction?:()=>void}){
  return <div className="section-head"><div><div className="eyebrow">{eyebrow}</div><h2>{title}</h2><p>{desc}</p></div>{action&&onAction&&<button className="button primary" onClick={onAction}><Plus size={16}/>{action}</button>}</div>;
}
function Empty({text}:{text:string}){return <div className="empty-state"><Sparkles size={20}/><span>{text}</span></div>;}
