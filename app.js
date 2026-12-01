var SUPABASE_URL = "https://oelpjoyqzxtlbzuoufuu.supabase.co";
var SUPABASE_KEY = "sb_publishable_mreQiC56awTif7ltH1zmew_ZKnOU0a3";
var SEED_ADMIN_EMAIL = "mzakiizzuddin@gmail.com";
var sb = null;
if (window.supabase && typeof window.supabase.createClient === "function") {
  try { sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY); } catch(e){ sb = null; }
}

var state = { user:null, profile:null, today:null, adminRecapRows:[], stream:null, selfieBlob:null, selfieAction:null, corrections:[], leaves:[], gps:null, office:null, locations:[], locMap:{} };
var TEMP_FULL_FLEX = true; // Mode preview: absen hari apa saja, jam apa saja (flextime penuh).
var GPS_HARD_GATE = true; // Absen DITOLAK kalau lokasi terdeteksi di luar radius kantor. Kalau lokasi tidak bisa didapat (GPS mati/ditolak), absen tetap bisa disimpan tanpa lokasi — supaya karyawan tidak terkunci hanya karena GPS-nya gagal.

/* ---- GPS: Kantor Pusat PDAM Tirta Ogan (dari link Maps Jack, 2026-11-30).
   Mode saat ini: HARD GATE (sejak 30 Nov 12:51 WIB) — absen DITOLAK kalau
   lokasi terdeteksi di luar radius kantor (lihat gateBlocked di bawah).
   Kalau lokasi tidak bisa didapat sama sekali, absen tetap tersimpan tanpa
   lokasi. Radius semua kantor 100 m sejak 30 Nov 2026 (dulu 50/80/80). */
var OFFICE_LAT=-3.2411125, OFFICE_LNG=104.6831406, OFFICE_NAME="Kantor Pusat PDAM Tirta Ogan", OFFICE_RADIUS_M=100;
function currentOffice(){ return state.office||{id:null, name:OFFICE_NAME, lat:OFFICE_LAT, lng:OFFICE_LNG, radius_m:OFFICE_RADIUS_M}; }
function officeNameOf(id){ return (id&&state.locMap[id])?state.locMap[id].name:""; }
async function loadLocations(){
  var res=await sb.from("work_locations").select("*").order("name",{ascending:true});
  if(res.error){ console.warn("Lokasi gagal dimuat:", res.error.message); return; }
  state.locations=res.data||[]; state.locMap={};
  state.locations.forEach(function(l){ state.locMap[l.id]=l; });
  var oid=state.profile&&state.profile.office_id;
  state.office=(oid&&state.locMap[oid])||null;
}
function haversineM(lat1,lng1,lat2,lng2){ var R=6371000, toRad=function(d){return d*Math.PI/180;}; var dLat=toRad(lat2-lat1), dLng=toRad(lng2-lng1); var a=Math.sin(dLat/2)*Math.sin(dLat/2)+Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLng/2)*Math.sin(dLng/2); return Math.round(2*R*Math.asin(Math.sqrt(a))); }
function mapsLink(lat,lng){ return "https://www.google.com/maps?q="+lat+","+lng; }
function getPositionOnce(timeoutMs, maxAge){ return new Promise(function(res){ if(!navigator.geolocation){ res({err:"unavailable"}); return; } navigator.geolocation.getCurrentPosition(function(p){ var lat=p.coords.latitude, lng=p.coords.longitude; var o=currentOffice(); res({lat:lat, lng:lng, acc:Math.round(p.coords.accuracy||0), distM:haversineM(lat,lng,o.lat,o.lng)}); }, function(e){ res({err:(e&&e.code===1)?"denied":(e&&e.code===3)?"timeout":"unavailable"}); }, {enableHighAccuracy:true, timeout:timeoutMs||10000, maximumAge:(maxAge==null?0:maxAge)}); }); }
// Sekali coba 10 detik; kalau timeout / tidak ada sinyal (mis. GPS dingin di
// dalam ruangan), coba sekali lagi 30 detik dan boleh pakai fix terakhir
// (maks. 1 menit) — posisi semenit lalu masih cukup akurat buat absen.
// Izin ditolak tidak di-retry: itu harus diaktifkan manual di browser.
async function getPosition(){ var g=await getPositionOnce(10000, 0); if(g&&g.err&&(g.err==="timeout"||g.err==="unavailable")){ var g2=await getPositionOnce(30000, 60000); if(g2&&!g2.err) return g2; } return g; }
function gpsHtml(g){
  if(!g||g.err){
    var retryBtn='<button class="btn btn-ghost btn-block" type="button" id="btnGpsRetry" style="margin-top:10px">🔄 Coba ambil lokasi lagi</button>';
    if(g&&g.err==="denied") return '<div class="notice notice-warn">📍 Izin lokasi ditolak untuk situs ini. Aktifkan dulu: ketuk ikon gembok di address bar → Izin situs → Lokasi → Izinkan, lalu tekan tombol di bawah. Absen tetap bisa disimpan tanpa lokasi.</div>'+retryBtn;
    if(g&&g.err==="timeout") return '<div class="notice notice-warn">📍 GPS kelamaan merespons (sinyal lemah / di dalam ruangan). Coba pindah ke dekat jendela atau luar ruangan, lalu tekan tombol di bawah. Absen tetap bisa disimpan tanpa lokasi.</div>'+retryBtn;
    return '<div class="notice notice-warn">📍 Lokasi tidak tersedia (GPS tidak bisa menentukan posisimu). Pastikan GPS HP menyala, lalu tekan tombol di bawah. Absen tetap bisa disimpan tanpa lokasi.</div>'+retryBtn;
  }
  var o=currentOffice(); var outside=g.distM>o.radius_m; var lowAcc=g.acc!=null&&g.acc>200; return '<div class="notice '+((outside&&GPS_HARD_GATE)?"notice-danger":(outside||lowAcc)?"notice-warn":"notice-info")+'">📍 Lokasi kamu: '+g.lat.toFixed(5)+', '+g.lng.toFixed(5)+' · '+g.distM+' m dari '+esc(o.name)+(g.acc!=null?' · akurasi ±'+g.acc+' m':'')+(outside?' · <b>di luar radius '+o.radius_m+' m — '+(GPS_HARD_GATE?'absen TIDAK bisa disimpan dari sini.':'absen tetap tersimpan dan ditandai.')+'</b>':'')+(lowAcc?'<br>⚠️ Akurasi rendah — jarak di atas belum tentu benar. Laptop tanpa GPS biasanya begini; coba absen dari HP.':'')+' · <a href="'+mapsLink(g.lat,g.lng)+'" target="_blank" rel="noopener">Lihat di Maps</a></div>'; }
// Hard gate: kembalikan pesan penolakan kalau posisi terdeteksi di luar
// radius kantor; null = boleh lanjut (di dalam radius, atau tanpa lokasi).
function gateBlocked(g){ if(!GPS_HARD_GATE) return null; if(!g) return null; var o=currentOffice(); if(g.distM>o.radius_m) return "Kamu di luar radius kantor ("+g.distM+" m dari "+o.name+", batas "+o.radius_m+" m). Absen tidak bisa disimpan dari sini — pindah ke dalam area kantor, lalu tekan tombol Coba ambil lokasi lagi di bawah."; return null; }
function renderGps(g){ $("gpsInfo").innerHTML=gpsHtml(g); var b=$("btnGpsRetry"); if(b) b.addEventListener("click", async function(){ $("gpsInfo").innerHTML='<div class="notice notice-info">📍 Mengambil lokasi…</div>'; var g2=await getPosition(); state.gps=g2; if($("selfieModal").classList.contains("open")) renderGps(g2); }); }
function locBadge(distM, officeId){ if(distM==null) return ""; var r=(officeId&&state.locMap[officeId])?state.locMap[officeId].radius_m:OFFICE_RADIUS_M; return distM>r ? '<span class="badge badge-warn">Di luar lokasi ('+distM+' m)</span>' : '<span class="badge badge-ok">Di lokasi ('+distM+' m)</span>'; }

function $(id){ return document.getElementById(id); }
function esc(s){ return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];}); }
function toast(msg){ var t=$("toast"); t.textContent=msg; t.classList.add("show"); setTimeout(function(){t.classList.remove("show");},4200); }
function showAuthError(msg){ var e=$("authError"); e.innerHTML=esc(msg); e.classList.remove("hidden"); }
function clearAuthError(){ $("authError").classList.add("hidden"); }

/* ---- Waktu WIB ---- */
function jakartaParts(d){
  d = d||new Date();
  var fmt = new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Jakarta",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false,weekday:"short"});
  var parts={}; fmt.formatToParts(d).forEach(function(p){parts[p.type]=p.value;});
  return parts;
}
function jakartaDateStr(d){ var p=jakartaParts(d); return p.year+"-"+p.month+"-"+p.day; }
function jakartaWeekdayNum(d){ var p=jakartaParts(d); var map={Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6}; return map[p.weekday]; }
function jakartaTimeStr(iso){ if(!iso) return "—"; return new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(iso)).replace(":","."); }
function fmtDateID(dateStr){ if(!dateStr) return "—"; var dt=new Date(dateStr+"T00:00:00+07:00"); return new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",weekday:"short",day:"numeric",month:"short",year:"numeric"}).format(dt); }
function fmtHours(h){ if(h==null||isNaN(h)) return "—"; return (Math.round(h*100)/100).toString().replace(".",",")+" jam"; }
function clockInStatusForNow(){ if(TEMP_FULL_FLEX) return "tepat_waktu"; var p=jakartaParts(); var mins=parseInt(p.hour,10)*60+parseInt(p.minute,10); return mins<=9*60 ? "tepat_waktu" : "terlambat"; }
function leaveLabel(t){ return t==="izin"?"Izin":t==="sakit"?"Sakit":t==="istirahat"?"Istirahat":(t||""); }
function displayDayStatus(row){ if(!row) return ""; if(row.day_status==="izin"||row.day_status==="sakit"||row.day_status==="istirahat") return row.day_status; if(!row.clock_out && row.work_date && row.work_date<jakartaDateStr()) return "tidak_absen_pulang"; return row.day_status||""; }
function statusBadge(row){
  if(!row) return '<span class="badge badge-soft">Belum masuk</span>';
  var ds=displayDayStatus(row);
  if(ds==="lengkap") return '<span class="badge badge-ok">Lengkap</span>';
  if(ds==="jam_kurang") return '<span class="badge badge-warn">Jam kurang</span>';
  if(ds==="tidak_absen_pulang") return '<span class="badge badge-danger">Tidak absen pulang</span>';
  if(ds==="izin") return '<span class="badge badge-accent">Izin</span>';
  if(ds==="sakit") return '<span class="badge badge-warn">Sakit</span>';
  if(ds==="istirahat") return '<span class="badge badge-soft">Istirahat</span>';
  return '<span class="badge badge-warn">Belum pulang</span>';
}
function inBadge(row){ if(!row||!row.clock_in) return ""; return row.clock_in_status==="terlambat" ? '<span class="badge badge-danger">Terlambat</span>' : '<span class="badge badge-ok">Tepat waktu</span>'; }

function tickClock(){
  var p=jakartaParts(); var el=$("liveClock"); if(el) el.textContent=p.hour+":"+p.minute+":"+p.second;
  var lbl=$("todayLabel"); if(lbl && state.user){ lbl.textContent=new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",weekday:"long",day:"numeric",month:"long",year:"numeric"}).format(new Date()); }
}
setInterval(tickClock,1000);

/* ---- Install PWA ---- */
var deferredPrompt=null;
function isStandalone(){ return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone===true; }
function updateInstallButtons(){ var show=!isStandalone(); document.querySelectorAll(".btnInstall").forEach(function(b){ b.classList.toggle("hidden", !show); }); }
window.addEventListener("beforeinstallprompt", function(e){ e.preventDefault(); deferredPrompt=e; });
window.addEventListener("appinstalled", function(){ deferredPrompt=null; updateInstallButtons(); });
async function installApp(){
  if(deferredPrompt){ deferredPrompt.prompt(); try{ var c=await deferredPrompt.userChoice; if(c&&c.outcome==="accepted") toast("Aplikasi sedang diinstal."); }catch(e){} deferredPrompt=null; updateInstallButtons(); return; }
  toast("Install lewat menu browser: di Chrome HP ketuk ⋮ lalu \"Install aplikasi\". Di iPhone: Share → \"Tambah ke Layar Utama\".");
}
document.querySelectorAll(".btnInstall").forEach(function(b){ b.addEventListener("click", installApp); });
updateInstallButtons();

/* ---- Auth ---- */
$("btnGoogle").addEventListener("click", async function(){
  clearAuthError(); if(!sb){ showAuthError("Aplikasi gagal dimuat. Periksa koneksi internet lalu muat ulang."); return; }
  // Login Google kembali ke halaman ini setelah berhasil.
  var res = await sb.auth.signInWithOAuth({ provider:"google", options:{ queryParams:{ prompt:"select_account" } } });
  if(res.error) showAuthError("Login Google gagal dimulai: "+res.error.message+" — coba lagi, atau hubungi admin kalau terus gagal.");
});
$("formEmailAuth").addEventListener("submit", async function(e){
  e.preventDefault(); clearAuthError(); if(!sb) return;
  var email=$("authEmail").value.trim().toLowerCase(), pass=$("authPass").value;
  $("btnEmailLogin").disabled=true;
  var res=await sb.auth.signInWithPassword({email:email,password:pass});
  $("btnEmailLogin").disabled=false;
  if(res.error){ showAuthError("Login gagal: "+res.error.message); return; }
  await handleSession(res.data.session);
});
$("btnEmailSignup").addEventListener("click", async function(){
  clearAuthError(); if(!sb) return;
  var email=$("authEmail").value.trim().toLowerCase(), pass=$("authPass").value;
  if(!email||!pass){ showAuthError("Isi email dan password dulu, lalu klik Daftar pertama kali."); return; }
  if(pass.length<6){ showAuthError("Password minimal 6 karakter."); return; }
  var res=await sb.auth.signUp({email:email,password:pass});
  if(res.error){ showAuthError("Pendaftaran gagal: "+res.error.message); return; }
  if(res.data.session){ await handleSession(res.data.session); }
  else { var i=$("authInfo"); i.innerHTML="Pendaftaran terkirim. Cek email kamu untuk verifikasi, lalu masuk. Kalau emailmu belum didaftarkan, aksesmu akan ditolak setelah masuk."; i.classList.remove("hidden"); }
});
$("btnLogout").addEventListener("click", async function(){ if(sb) await sb.auth.signOut(); location.hash=""; showAuth(); });

async function ensureProfile(user){
  // 1) profile sudah ada?
  var prof = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if(prof.error) throw new Error("Terjadi kendala saat membuka akunmu. Coba muat ulang, kalau masih gagal hubungi admin.");
  var email=(user.email||"").toLowerCase();
  if(prof.data){
    // Sinkronkan kantor dari allowlist: admin bisa memindahkan karyawan antar kantor.
    try{
      var allow2=await sb.from("allowlist").select("office_id").eq("email", email).maybeSingle();
      if(allow2.data && allow2.data.office_id && allow2.data.office_id!==prof.data.office_id){
        var upd2=await sb.from("profiles").update({office_id:allow2.data.office_id}).eq("id", user.id).select("*").single();
        if(!upd2.error) return upd2.data;
      }
    }catch(e){ console.warn(e); }
    return prof.data;
  }
  // 2) cek daftar karyawan yang sudah didaftarkan
  var allow = await sb.from("allowlist").select("*").eq("email", email).maybeSingle();
  if(allow.error) throw new Error("Terjadi kendala saat membuka akunmu. Coba muat ulang, kalau masih gagal hubungi admin.");
  var row = allow.data;
  if(!row && email===SEED_ADMIN_EMAIL){ row={email:email, full_name:"M. Zaki Izzuddin", role:"admin", position:"Super Admin"}; }
  if(!row){
    await sb.auth.signOut();
    throw new Error("Email "+email+" belum didaftarkan. Minta admin mendaftarkan email ini dulu, lalu masuk lagi.");
  }
  var ins = await sb.from("profiles").insert({ id:user.id, email:email, full_name:row.full_name, role:row.role, position:row.position||null, office_id:row.office_id||null, is_active:true }).select("*").single();
  if(ins.error) throw new Error("Akunmu gagal dibuat. Coba masuk lagi, kalau masih gagal hubungi admin.");
  // seed admin: lengkapi daftarnya juga
  if(email===SEED_ADMIN_EMAIL){ try{ await sb.from("allowlist").upsert({email:email, full_name:row.full_name, role:"admin", position:"Super Admin"}); }catch(e){} }
  return ins.data;
}

async function handleSession(session){
  if(!session || !session.user){ showAuth(); return; }
  try{
    var profile = await ensureProfile(session.user);
    state.user=session.user; state.profile=profile;
    showApp(); await loadAll();
  }catch(err){ console.error(err); showAuth(); showAuthError(err.message||String(err)); }
}
function showAuth(){ $("loadingView").classList.add("hidden"); $("authView").classList.remove("hidden"); $("appView").classList.add("hidden"); tickClock(); }
function showApp(){
  $("loadingView").classList.add("hidden");
  $("authView").classList.add("hidden"); $("appView").classList.remove("hidden");
  $("userName").textContent=state.profile.full_name; $("userMeta").textContent=state.profile.email+" · "+(state.profile.position||state.profile.role);
  $("userAvatar").textContent=(state.profile.full_name||"?").trim().charAt(0).toUpperCase();
  $("tabAdmin").classList.toggle("hidden", state.profile.role!=="admin");
  tickClock();
}

/* ---- Tabs ---- */
document.querySelectorAll(".tab").forEach(function(t){ t.addEventListener("click",function(){
  document.querySelectorAll(".tab").forEach(function(x){x.classList.remove("active");}); t.classList.add("active");
  ["beranda","riwayat","notif","admin"].forEach(function(v){ $("view-"+v).classList.toggle("hidden", v!==t.dataset.view); });
  if(t.dataset.view==="admin") loadAdmin();
  if(t.dataset.view==="notif") loadNotificationsAndCorrections();
});});

/* ---- Data karyawan ---- */
async function loadAll(){ await loadLocations(); await Promise.all([loadToday(), loadHistory(), loadNotificationsAndCorrections()]); }

async function loadToday(){
  var dateStr=jakartaDateStr(); var wd=jakartaWeekdayNum(); var isWorkday = TEMP_FULL_FLEX ? true : (wd>=1 && wd<=5);
  $("workdayBadge").textContent = isWorkday ? "Hari kerja" : "Bukan hari kerja";
  $("workdayBadge").className = "badge "+(isWorkday?"badge-accent":"badge-warn");
  $("officeSubtitle").textContent="WIB · "+currentOffice().name;
  $("weekendNotice").classList.toggle("hidden", isWorkday);
  var res=await sb.from("attendance").select("*").eq("employee_id", state.user.id).eq("work_date", dateStr).maybeSingle();
  if(res.error){ var e=$("todayError"); e.innerHTML="Gagal memuat absen hari ini: "+esc(res.error.message); e.classList.remove("hidden"); return; }
  $("todayError").classList.add("hidden");
  state.today=res.data||null; renderToday(isWorkday);
}
function renderToday(isWorkday){
  var row=state.today;
  $("statIn").textContent=row&&row.clock_in?jakartaTimeStr(row.clock_in):"—";
  $("statInBadge").innerHTML=inBadge(row);
  $("statOut").textContent=row&&row.clock_out?jakartaTimeStr(row.clock_out):"—";
  var target="—";
  if(TEMP_FULL_FLEX){ target="bebas"; }
  else if(row&&row.clock_in){ var t=new Date(new Date(row.clock_in).getTime()+8*3600*1000); target=jakartaTimeStr(t.toISOString()); }
  $("statOutHint").textContent="target "+target;
  var hours=row?row.total_hours:null;
  if(row&&row.clock_in&&!row.clock_out){ hours=(Date.now()-new Date(row.clock_in).getTime())/3600000; }
  $("statHours").textContent=hours!=null?fmtHours(hours):"—";
  $("statHoursBadge").innerHTML=row?statusBadge(row):'<span class="badge badge-soft">Belum masuk</span>';
  var btn=$("btnClockAction");
  var isLeave=row&&(row.day_status==="izin"||row.day_status==="sakit"||row.day_status==="istirahat");
  if(!isWorkday){ btn.disabled=true; btn.textContent="Hari ini bukan hari kerja"; }
  else if(isLeave){ btn.disabled=true; btn.textContent="✓ Hari ini: "+leaveLabel(row.day_status); }
  else if(!row){ btn.disabled=false; btn.textContent="📸 Absen Masuk"; }
  else if(!row.clock_out){ btn.disabled=false; btn.textContent="📸 Absen Pulang"; }
  else { btn.disabled=true; btn.textContent="✓ Absen hari ini selesai"; }
  var s=$("flexSummary");
  if(isLeave) s.innerHTML="Hari ini tercatat <b>"+leaveLabel(row.day_status)+"</b> (disetujui admin). Tidak perlu absen.";
  else if(TEMP_FULL_FLEX && !row) s.innerHTML="Kamu belum absen masuk hari ini. Tekan tombol di atas untuk absen dengan selfie.";
  else if(TEMP_FULL_FLEX && row && !row.clock_out) s.innerHTML="Masuk pukul <b>"+jakartaTimeStr(row.clock_in)+"</b>. Tekan tombol di atas untuk absen pulang dengan selfie.";
  else if(TEMP_FULL_FLEX && row && row.clock_out) s.innerHTML="Selesai hari ini: masuk <b>"+jakartaTimeStr(row.clock_in)+"</b>, pulang <b>"+jakartaTimeStr(row.clock_out)+"</b>, total <b>"+fmtHours(row.total_hours)+"</b>.";
  else if(!isWorkday) s.innerHTML="Hari ini bukan hari kerja, jadi tidak ada kewajiban absen.";
  else if(!row) s.innerHTML="Kamu belum absen masuk hari ini. Masuk sampai <b>09.00</b> masih tepat waktu, dan jam pulangmu = jam masuk + 8 jam.";
  else if(row&&!row.clock_out) s.innerHTML="Masuk pukul <b>"+jakartaTimeStr(row.clock_in)+"</b> ("+(row.clock_in_status==="terlambat"?"terlambat":"tepat waktu")+"). Pulang paling awal pukul <b>"+target+"</b> agar genap 8 jam."+(row.corrected_via_request?" Absen ini sudah dikoreksi lewat pengajuan.":"");
  else s.innerHTML="Selesai hari ini: masuk <b>"+jakartaTimeStr(row.clock_in)+"</b>, pulang <b>"+jakartaTimeStr(row.clock_out)+"</b>, total <b>"+fmtHours(row.total_hours)+"</b>. "+(row.day_status==="jam_kurang"?"Total jam masih di bawah 8 jam (jam kurang).":"Kerja 8 jam terpenuhi.")+(row.corrected_via_request?" Absen ini dikoreksi lewat pengajuan yang disetujui admin.":"");
}

async function loadHistory(){
  var res=await sb.from("attendance").select("*").eq("employee_id", state.user.id).order("work_date",{ascending:false}).limit(31);
  var box=$("historyList");
  if(res.error){ box.innerHTML='<div class="empty">Gagal memuat riwayat: '+esc(res.error.message)+'</div>'; return; }
  if(!res.data.length){ box.innerHTML='<div class="empty">Belum ada riwayat absen.</div>'; return; }
  box.innerHTML=res.data.map(function(r){
    var locTxt=(r.clock_in_distance_m!=null?' · 📍 Masuk '+r.clock_in_distance_m+' m'+(r.clock_in_accuracy_m!=null?' (±'+r.clock_in_accuracy_m+' m)':''):'')+(r.clock_out_distance_m!=null?' · Pulang '+r.clock_out_distance_m+' m'+(r.clock_out_accuracy_m!=null?' (±'+r.clock_out_accuracy_m+' m)':''):'')+(r.office_id&&officeNameOf(r.office_id)?' · 🏢 '+esc(officeNameOf(r.office_id)):'')+(r.clock_in_lat!=null?' · <a href="'+mapsLink(r.clock_in_lat,r.clock_in_lng)+'" target="_blank" rel="noopener">Lihat lokasi</a>':"");
    return '<div class="rowitem"><div class="rowitem-main"><div style="font-weight:800">'+esc(fmtDateID(r.work_date))+'</div><div class="small">Masuk '+esc(jakartaTimeStr(r.clock_in))+' · Pulang '+esc(jakartaTimeStr(r.clock_out))+' · Total '+esc(fmtHours(r.total_hours))+locTxt+(r.corrected_via_request?' · <span class="badge badge-accent">Dikoreksi via pengajuan</span>':"")+'</div></div><div style="text-align:right;display:grid;gap:6px;justify-items:end">'+inBadge(r)+statusBadge(r)+locBadge(r.clock_in_distance_m, r.office_id)+'</div></div>';
  }).join("");
}

/* ---- Notifikasi lupa pulang + koreksi ---- */
async function loadNotificationsAndCorrections(){
  // Buat notifikasi untuk hari lampau yang belum pulang (di sisi app, keesokan harinya)
  try{
    var today=jakartaDateStr();
    var past=await sb.from("attendance").select("*").eq("employee_id", state.user.id).lt("work_date", today).is("clock_out", null);
    if(!past.error && past.data){
      for(var i=0;i<past.data.length;i++){
        var r=past.data[i];
        if(r.day_status==="izin"||r.day_status==="sakit"||r.day_status==="istirahat") continue;
        var ex=await sb.from("notifications").select("id").eq("attendance_id", r.id).eq("type","forgot_clock_out").maybeSingle();
        if(!ex.error && !ex.data){
          await sb.from("notifications").insert({ employee_id:state.user.id, attendance_id:r.id, type:"forgot_clock_out", message:"Kamu belum absen pulang pada "+fmtDateID(r.work_date)+". Ajukan koreksi dengan jam pulang sebenarnya bila perlu." });
        }
      }
    }
  }catch(e){ console.warn(e); }

  // Hapus notifikasi yang sudah tidak relevan: absennya sudah punya jam pulang
  // (mis. koreksinya sudah disetujui). Sebelum perbaikan 2026-11-04, notifikasi
  // tidak pernah dibersihkan, jadi tetap tampil walau koreksi sudah beres.
  try{
    var allN=await sb.from("notifications").select("id, attendance_id").eq("employee_id", state.user.id);
    if(!allN.error && allN.data && allN.data.length){
      var ids=allN.data.map(function(n){ return n.attendance_id; }).filter(Boolean);
      if(ids.length){
        var atts=await sb.from("attendance").select("id, clock_out").in("id", ids);
        var done={}; (atts.data||[]).forEach(function(a){ if(a.clock_out) done[a.id]=true; });
        var stale=allN.data.filter(function(n){ return done[n.attendance_id]; }).map(function(n){ return n.id; });
        if(stale.length) await sb.from("notifications").delete().in("id", stale);
      }
    }
  }catch(e){ console.warn(e); }

  var nres=await sb.from("notifications").select("*").eq("employee_id", state.user.id).order("created_at",{ascending:false}).limit(20);
  var nbox=$("notifList"); var unread=0;
  if(nres.error){ nbox.innerHTML='<div class="empty">Gagal memuat notifikasi: '+esc(nres.error.message)+'</div>'; }
  else if(!nres.data.length){ nbox.innerHTML='<div class="empty">Belum ada notifikasi.</div>'; }
  else{
    nbox.innerHTML=nres.data.map(function(n){
      if(!n.is_read) unread++;
      return '<div class="rowitem"><div class="rowitem-main"><div style="font-weight:700">'+esc(n.message)+'</div><div class="tiny">'+esc(new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}).format(new Date(n.created_at)))+' WIB</div></div><div class="flex"><button class="btn btn-primary" type="button" data-correct-for="'+esc(n.attendance_id||"")+'" style="padding:9px 12px">Ajukan koreksi</button>'+(n.is_read?'':'<button class="btn btn-ghost" type="button" data-read-id="'+esc(n.id)+'" style="padding:9px 12px">Tandai dibaca</button>')+'</div></div>';
    }).join("");
    nbox.querySelectorAll("[data-read-id]").forEach(function(b){ b.addEventListener("click", async function(){ await sb.from("notifications").update({is_read:true}).eq("id", b.dataset.readId); loadNotificationsAndCorrections(); }); });
    nbox.querySelectorAll("[data-correct-for]").forEach(function(b){ b.addEventListener("click", function(){
      document.querySelectorAll(".tab").forEach(function(x){x.classList.remove("active");});
      document.querySelector('[data-view="notif"]').classList.add("active");
      ["beranda","riwayat","notif","admin"].forEach(function(v){ $("view-"+v).classList.toggle("hidden", v!=="notif"); });
      $("corrReason").focus();
    }); });
  }
  var badge=$("notifBadge"); badge.textContent=unread; badge.classList.toggle("hidden", unread===0);

  var lres=await sb.from("leave_requests").select("*").eq("employee_id", state.user.id).order("created_at",{ascending:false}).limit(10);
  state.leaves=lres.data||[];
  var lbox=$("myLeaves");
  if(lres.error){ lbox.innerHTML='<div class="empty">Gagal memuat pengajuan: '+esc(lres.error.message)+'</div>'; }
  else if(!state.leaves.length){ lbox.innerHTML='<div class="empty">Belum ada pengajuan izin / sakit / istirahat.</div>'; }
  else{
    lbox.innerHTML=state.leaves.map(function(l){
      var b=l.status==="approved"?'<span class="badge badge-ok">Disetujui</span>':l.status==="rejected"?'<span class="badge badge-danger">Ditolak</span>':'<span class="badge badge-warn">Pending</span>';
      return '<div class="rowitem"><div class="rowitem-main"><div style="font-weight:700">'+esc(leaveLabel(l.type))+' · '+esc(fmtDateID(l.work_date))+'</div><div class="small">'+esc(l.reason)+'</div></div>'+b+'</div>';
    }).join("");
  }

  var cres=await sb.from("correction_requests").select("*").eq("employee_id", state.user.id).order("created_at",{ascending:false}).limit(10);
  state.corrections=cres.data||[];
  var cbox=$("myCorrections");
  if(cres.error){ cbox.innerHTML='<div class="empty">Gagal memuat pengajuan: '+esc(cres.error.message)+'</div>'; return; }
  if(!state.corrections.length){ cbox.innerHTML='<div class="empty">Belum ada pengajuan koreksi.</div>'; return; }
  cbox.innerHTML=state.corrections.map(function(c){
    var b=c.status==="approved"?'<span class="badge badge-ok">Disetujui</span>':c.status==="rejected"?'<span class="badge badge-danger">Ditolak</span>':'<span class="badge badge-warn">Pending</span>';
    return '<div class="rowitem"><div class="rowitem-main"><div style="font-weight:700">'+esc(fmtDateID(c.work_date))+' · pulang '+esc(jakartaTimeStr(c.actual_clock_out))+'</div><div class="small">'+esc(c.reason)+'</div></div>'+b+'</div>';
  }).join("");
}

$("formCorrection").addEventListener("submit", async function(e){
  e.preventDefault(); var msg=$("corrMsg"); msg.innerHTML='<span class="spin"></span> Mengirim…';
  var date=$("corrDate").value, time=$("corrTime").value, reason=$("corrReason").value.trim();
  if(!date||!time||!reason){ msg.innerHTML='<div class="notice notice-danger">Tanggal, jam pulang, dan alasan wajib diisi.</div>'; return; }
  var att=await sb.from("attendance").select("*").eq("employee_id", state.user.id).eq("work_date", date).maybeSingle();
  if(att.error||!att.data){ msg.innerHTML='<div class="notice notice-danger">Tidak ada record absen masuk pada tanggal itu, jadi koreksi tidak bisa diajukan.</div>'; return; }
  if(att.data.clock_out){ msg.innerHTML='<div class="notice notice-warn">Tanggal itu sudah ada jam pulangnya.</div>'; return; }
  if(att.data.day_status==="izin"||att.data.day_status==="sakit"||att.data.day_status==="istirahat"){ msg.innerHTML='<div class="notice notice-warn">Tanggal itu tercatat '+esc(leaveLabel(att.data.day_status))+', jadi tidak bisa dikoreksi.</div>'; return; }
  var actual=new Date(date+"T"+time+":00+07:00").toISOString();
  var ins=await sb.from("correction_requests").insert({ employee_id:state.user.id, attendance_id:att.data.id, work_date:date, actual_clock_out:actual, reason:reason, status:"pending" });
  if(ins.error){ msg.innerHTML='<div class="notice notice-danger">Gagal mengirim: '+esc(ins.error.message)+'</div>'; return; }
  msg.innerHTML='<div class="notice notice-info">Pengajuan terkirim dengan status <b>Pending</b>. Absen hari berikutnya tetap bisa jalan seperti biasa.</div>';
  e.target.reset(); loadNotificationsAndCorrections();
});

$("formLeave").addEventListener("submit", async function(e){
  e.preventDefault(); var msg=$("leaveMsg"); msg.innerHTML='<span class="spin"></span> Mengirim…';
  var type=$("leaveType").value, date=$("leaveDate").value, reason=$("leaveReason").value.trim();
  if(!type||!date||!reason){ msg.innerHTML='<div class="notice notice-danger">Jenis, tanggal, dan alasan wajib diisi.</div>'; return; }
  var ex=await sb.from("leave_requests").select("id").eq("employee_id", state.user.id).eq("work_date", date).in("status", ["pending","approved"]).maybeSingle();
  if(ex.error){ msg.innerHTML='<div class="notice notice-danger">Gagal memeriksa pengajuan: '+esc(ex.error.message)+'</div>'; return; }
  if(ex.data){ msg.innerHTML='<div class="notice notice-warn">Sudah ada pengajuan (pending / disetujui) untuk tanggal itu.</div>'; return; }
  var att=await sb.from("attendance").select("*").eq("employee_id", state.user.id).eq("work_date", date).maybeSingle();
  if(att.error){ msg.innerHTML='<div class="notice notice-danger">Gagal memeriksa absen: '+esc(att.error.message)+'</div>'; return; }
  if(att.data&&att.data.clock_in){ msg.innerHTML='<div class="notice notice-warn">Hari itu sudah ada absen masuk, jadi izin / sakit / istirahat tidak berlaku.</div>'; return; }
  var ins=await sb.from("leave_requests").insert({ employee_id:state.user.id, work_date:date, type:type, reason:reason, status:"pending" });
  if(ins.error){ msg.innerHTML='<div class="notice notice-danger">Gagal mengirim: '+esc(ins.error.message)+'</div>'; return; }
  msg.innerHTML='<div class="notice notice-info">Pengajuan terkirim dengan status <b>Pending</b>. Kalau disetujui admin, hari itu tercatat sebagai '+esc(leaveLabel(type))+', bukan alpa.</div>';
  e.target.reset(); loadNotificationsAndCorrections();
});

/* ---- Selfie ---- */
function openSelfie(action){
  state.selfieAction=action; state.selfieBlob=null; state.gps=null;
  $("selfieTitle").textContent = action==="in" ? "Selfie absen masuk" : "Selfie absen pulang";
  $("camPreview").style.display="none"; $("camVideo").style.display="block";
  $("btnRetake").classList.add("hidden"); $("btnSnap").classList.remove("hidden"); $("btnSaveSelfie").disabled=true; $("selfieMsg").innerHTML=""; $("gpsInfo").innerHTML='<div class="notice notice-info">📍 Mengambil lokasi…</div>'; $("fileSelfie").value="";
  $("selfieModal").classList.add("open"); startCamera();
  getPosition().then(function(g){ state.gps=g; if($("selfieModal").classList.contains("open")) renderGps(g); });
}
function closeSelfie(){ $("selfieModal").classList.remove("open"); stopCamera(); }
async function startCamera(){
  $("camError").classList.add("hidden");
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){ $("camError").classList.remove("hidden"); return; }
  try{ state.stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user"},audio:false}); $("camVideo").srcObject=state.stream; }
  catch(e){ $("camError").classList.remove("hidden"); }
}
function stopCamera(){ if(state.stream){ state.stream.getTracks().forEach(function(t){t.stop();}); state.stream=null; } }
$("btnClockAction").addEventListener("click", function(){ var r=state.today; openSelfie(r&&r.clock_in?"out":"in"); });
$("btnCloseSelfie").addEventListener("click", closeSelfie);

function compressCanvas(canvas){
  return new Promise(function(resolve){
    var q=0.78;
    function attempt(){
      canvas.toBlob(function(blob){
        if(!blob){ resolve(null); return; }
        if(blob.size>200*1024 && q>0.35){ q-=0.13; attempt(); }
        else resolve(blob);
      },"image/jpeg",q);
    } attempt();
  });
}
async function setSelfieFromCanvas(canvas){
  state.selfieBlob=await compressCanvas(canvas);
  if(state.selfieBlob){ $("camPreview").src=URL.createObjectURL(state.selfieBlob); $("camPreview").style.display="block"; $("camVideo").style.display="none"; $("btnRetake").classList.remove("hidden"); $("btnSnap").classList.add("hidden"); $("btnSaveSelfie").disabled=false; $("selfieMsg").innerHTML='<div class="notice notice-info">Foto sudah siap. Klik Simpan &amp; absen.</div>'; }
}
$("btnSnap").addEventListener("click", function(){
  var v=$("camVideo"); if(!v.videoWidth){ $("selfieMsg").innerHTML='<div class="notice notice-warn">Kamera belum siap. Tunggu sebentar, atau pakai pilihan file di atas.</div>'; return; }
  var c=$("workCanvas"); var scale=Math.min(1, 640/v.videoWidth); c.width=Math.round(v.videoWidth*scale); c.height=Math.round(v.videoHeight*scale);
  c.getContext("2d").drawImage(v,0,0,c.width,c.height); setSelfieFromCanvas(c);
});
$("btnRetake").addEventListener("click", function(){ state.selfieBlob=null; $("camPreview").style.display="none"; $("camVideo").style.display="block"; $("btnRetake").classList.add("hidden"); $("btnSnap").classList.remove("hidden"); $("btnSaveSelfie").disabled=true; $("selfieMsg").innerHTML=""; });
$("fileSelfie").addEventListener("change", function(){
  var f=$("fileSelfie").files[0]; if(!f) return;
  var img=new Image(); img.onload=function(){ var c=$("workCanvas"); var scale=Math.min(1,640/img.width); c.width=Math.round(img.width*scale); c.height=Math.round(img.height*scale); c.getContext("2d").drawImage(img,0,0,c.width,c.height); URL.revokeObjectURL(img.src); setSelfieFromCanvas(c); };
  img.src=URL.createObjectURL(f);
});
$("btnSaveSelfie").addEventListener("click", async function(){
  if(!state.selfieBlob){ return; }
  var btn=$("btnSaveSelfie"); btn.disabled=true; $("selfieMsg").innerHTML='<span class="spin"></span> Menyimpan absen…';
  try{
    var dateStr=jakartaDateStr(); var kind=state.selfieAction==="in"?"masuk":"pulang";
    var path=state.user.id+"/"+kind+"-"+dateStr+".jpg";
    var up=await sb.storage.from("selfie").upload(path, state.selfieBlob, {contentType:"image/jpeg", upsert:true});
    if(up.error) throw new Error("Foto gagal disimpan: "+up.error.message+" — coba lagi.");
    var nowIso=new Date().toISOString();
    var g=state.gps; if(!g||g.err){ g=await getPosition(); state.gps=g; }
    if(g&&g.err) g=null;
    var blocked=gateBlocked(g); if(blocked) throw new Error(blocked);
    if(state.selfieAction==="in"){
      var payload={ employee_id:state.user.id, work_date:dateStr, clock_in:nowIso, clock_in_photo_path:path, clock_in_status:clockInStatusForNow(), day_status:"belum_pulang", office_id: state.office?state.office.id:null, clock_in_lat:g?g.lat:null, clock_in_lng:g?g.lng:null, clock_in_distance_m:g?g.distM:null, clock_in_accuracy_m:g?g.acc:null };
      var ins=await sb.from("attendance").insert(payload);
      if(ins.error) throw new Error("Simpan absen masuk gagal: "+ins.error.message);
      toast("Absen masuk tersimpan pukul "+jakartaTimeStr(nowIso)+" WIB."+(g?(" 📍 "+g.distM+" m dari kantor"+(g.distM>currentOffice().radius_m?" (di luar lokasi)":"")):" 📍 tanpa lokasi"));
    }else{
      var cur=state.today; if(!cur||!cur.clock_in) throw new Error("Record absen masuk hari ini tidak ditemukan.");
      var total=(new Date(nowIso)-new Date(cur.clock_in))/3600000; total=Math.round(total*100)/100;
      var upd=await sb.from("attendance").update({ clock_out:nowIso, clock_out_photo_path:path, total_hours:total, day_status: TEMP_FULL_FLEX?"lengkap":(total>=8?"lengkap":"jam_kurang"), clock_out_lat:g?g.lat:null, clock_out_lng:g?g.lng:null, clock_out_distance_m:g?g.distM:null, clock_out_accuracy_m:g?g.acc:null }).eq("id", cur.id);
      if(upd.error) throw new Error("Simpan absen pulang gagal: "+upd.error.message);
      toast("Absen pulang tersimpan. Total "+fmtHours(total)+"."+(g?(" 📍 "+g.distM+" m dari kantor"+(g.distM>currentOffice().radius_m?" (di luar lokasi)":"")):" 📍 tanpa lokasi"));
    }
    closeSelfie(); await loadToday(); await loadHistory();
  }catch(err){ $("selfieMsg").innerHTML='<div class="notice notice-danger">'+esc(err.message||String(err))+'</div>'; btn.disabled=false; }
});

/* ---- Admin ---- */
var profileMap={};
async function loadAdmin(){
  if(!state.profile || state.profile.role!=="admin") return;
  var profs=await sb.from("profiles").select("*");
  profileMap={}; if(!profs.error) profs.data.forEach(function(p){ profileMap[p.id]=p; });
  await loadLocations(); renderLocationAdmin();
  await Promise.all([loadAdminRecap(), loadAdminCorrections(), loadAdminLeaves(), loadAllowlist()]);
}
async function fetchRecap(){
  var q=sb.from("attendance").select("*").order("work_date",{ascending:false}).limit(500);
  var from=$("fFrom").value, to=$("fTo").value, st=$("fStatus").value;
  if(from) q=q.gte("work_date", from); if(to) q=q.lte("work_date", to); if(st) q=q.eq("day_status", st);
  var res=await q; if(res.error) throw res.error; return res.data||[];
}
async function loadAdminRecap(){
  var box=$("adminRecap");
  try{
    var rows=await fetchRecap(); state.adminRecapRows=rows;
    if(!rows.length){ box.innerHTML='<div class="empty">Belum ada data rekap pada filter ini.</div>'; return; }
    var html='<table><thead><tr><th>Tanggal</th><th>Karyawan</th><th>Masuk</th><th>Pulang</th><th>Total</th><th>Lokasi</th><th>Status</th></tr></thead><tbody>';
    rows.forEach(function(r){ var p=profileMap[r.employee_id]||{}; html+='<tr><td>'+esc(fmtDateID(r.work_date))+'</td><td><b>'+esc(p.full_name||"—")+'</b>'+(p.position?'<br><span class="tiny">'+esc(p.position)+'</span>':"")+'<br><span class="tiny">'+esc(p.email||r.employee_id)+'</span></td><td>'+esc(jakartaTimeStr(r.clock_in))+'<br>'+inBadge(r)+'</td><td>'+esc(jakartaTimeStr(r.clock_out))+'</td><td>'+esc(fmtHours(r.total_hours))+'</td><td>'+(officeNameOf(r.office_id)?esc(officeNameOf(r.office_id)):"—")+(r.clock_in_lat!=null?'<br><a href="'+mapsLink(r.clock_in_lat,r.clock_in_lng)+'" target="_blank" rel="noopener">Maps</a>':"")+'</td><td>'+statusBadge(r)+(r.corrected_via_request?'<br><span class="badge badge-accent">Dikoreksi</span>':"")+'</td></tr>'; });
    box.innerHTML=html+'</tbody></table>';
  }catch(e){ box.innerHTML='<div class="empty">Gagal memuat rekap: '+esc(e.message||String(e))+'</div>'; }
}
$("formFilter").addEventListener("submit", function(e){ e.preventDefault(); loadAdminRecap(); });
$("btnCsv").addEventListener("click", async function(){
  try{
    var rows=state.adminRecapRows.length?state.adminRecapRows:await fetchRecap();
    var head=["Tanggal","Nama","Jabatan","Email","Kantor","Masuk (WIB)","Pulang (WIB)","Total Jam","Status Masuk","Status Hari","Dikoreksi Via Pengajuan"];
    function cell(v){ return '"'+String(v==null?"":v).replace(/"/g,'""')+'"'; }
    var lines=[head.map(cell).join(",")];
    rows.forEach(function(r){ var p=profileMap[r.employee_id]||{}; lines.push([r.work_date,p.full_name||"",p.position||"",p.email||"",officeNameOf(r.office_id),jakartaTimeStr(r.clock_in),jakartaTimeStr(r.clock_out),r.total_hours==null?"":r.total_hours,r.clock_in_status||"",displayDayStatus(r),r.corrected_via_request?"ya":"tidak"].map(cell).join(",")); });
    var blob=new Blob(["\ufeff"+lines.join("\n")],{type:"text/csv;charset=utf-8"});
    var a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download="rekap-presensi.csv"; document.body.appendChild(a); a.click(); a.remove();
    toast("CSV rekap diunduh.");
  }catch(e){ toast("Export CSV gagal: "+(e.message||e)); }
});
async function loadAdminCorrections(){
  var box=$("adminCorrections");
  var res=await sb.from("correction_requests").select("*").eq("status","pending").order("created_at",{ascending:true});
  if(res.error){ box.innerHTML='<div class="empty">Gagal memuat: '+esc(res.error.message)+'</div>'; return; }
  if(!res.data.length){ box.innerHTML='<div class="empty">Tidak ada pengajuan pending.</div>'; return; }
  box.innerHTML=res.data.map(function(c){ var p=profileMap[c.employee_id]||{};
    return '<div class="rowitem"><div class="rowitem-main"><div style="font-weight:800">'+esc(p.full_name||c.employee_id)+'</div><div class="small">'+esc(fmtDateID(c.work_date))+' · pulang sebenarnya '+esc(jakartaTimeStr(c.actual_clock_out))+'<br>'+esc(c.reason)+'</div></div><div class="flex"><button class="btn btn-primary" type="button" data-approve="'+esc(c.id)+'" style="padding:9px 12px">Setujui</button><button class="btn btn-danger" type="button" data-reject="'+esc(c.id)+'" style="padding:9px 12px">Tolak</button></div></div>';
  }).join("");
  box.querySelectorAll("[data-approve]").forEach(function(b){ b.addEventListener("click", function(){ reviewCorrection(b.dataset.approve,true); }); });
  box.querySelectorAll("[data-reject]").forEach(function(b){ b.addEventListener("click", function(){ reviewCorrection(b.dataset.reject,false); }); });
}
async function reviewCorrection(id, approve){
  var cRes=await sb.from("correction_requests").select("*").eq("id", id).single();
  if(cRes.error){ toast("Gagal membaca pengajuan: "+cRes.error.message); return; }
  var c=cRes.data; var nowIso=new Date().toISOString();
  if(approve){
    var attRes=await sb.from("attendance").select("*").eq("id", c.attendance_id).single();
    if(attRes.error||!attRes.data||!attRes.data.clock_in){ toast("Record absen terkait tidak ditemukan / belum ada jam masuk."); return; }
    var total=Math.round(((new Date(c.actual_clock_out)-new Date(attRes.data.clock_in))/3600000)*100)/100;
    var upd=await sb.from("attendance").update({ clock_out:c.actual_clock_out, total_hours:total, day_status: total>=8?"lengkap":"jam_kurang", corrected_via_request:true }).eq("id", c.attendance_id);
    if(upd.error){ toast("Gagal memperbarui absen: "+upd.error.message); return; }
  }
  var rev=await sb.from("correction_requests").update({ status: approve?"approved":"rejected", reviewed_by:state.user.id, reviewed_at:nowIso }).eq("id", id);
  if(rev.error){ toast("Gagal menyimpan keputusan: "+rev.error.message); return; }
  toast(approve?"Pengajuan disetujui. Record diperbarui & ditandai dikoreksi via pengajuan.":"Pengajuan ditolak. Record tetap tidak lengkap.");
  loadAdminCorrections(); loadAdminRecap(); loadNotificationsAndCorrections();
}
async function loadAdminLeaves(){
  var box=$("adminLeaves");
  var res=await sb.from("leave_requests").select("*").eq("status","pending").order("created_at",{ascending:true});
  if(res.error){ box.innerHTML='<div class="empty">Gagal memuat: '+esc(res.error.message)+'</div>'; return; }
  if(!res.data.length){ box.innerHTML='<div class="empty">Tidak ada pengajuan pending.</div>'; return; }
  box.innerHTML=res.data.map(function(l){ var p=profileMap[l.employee_id]||{};
    return '<div class="rowitem"><div class="rowitem-main"><div style="font-weight:800">'+esc(p.full_name||l.employee_id)+'</div><div class="small">'+esc(leaveLabel(l.type))+' · '+esc(fmtDateID(l.work_date))+'<br>'+esc(l.reason)+'</div></div><div class="flex"><button class="btn btn-primary" type="button" data-leave-approve="'+esc(l.id)+'" style="padding:9px 12px">Setujui</button><button class="btn btn-danger" type="button" data-leave-reject="'+esc(l.id)+'" style="padding:9px 12px">Tolak</button></div></div>';
  }).join("");
  box.querySelectorAll("[data-leave-approve]").forEach(function(b){ b.addEventListener("click", function(){ reviewLeave(b.dataset.leaveApprove,true); }); });
  box.querySelectorAll("[data-leave-reject]").forEach(function(b){ b.addEventListener("click", function(){ reviewLeave(b.dataset.leaveReject,false); }); });
}
async function reviewLeave(id, approve){
  var lRes=await sb.from("leave_requests").select("*").eq("id", id).single();
  if(lRes.error){ toast("Gagal membaca pengajuan: "+lRes.error.message); return; }
  var l=lRes.data; var nowIso=new Date().toISOString();
  if(approve){
    var attRes=await sb.from("attendance").select("*").eq("employee_id", l.employee_id).eq("work_date", l.work_date).maybeSingle();
    if(attRes.error){ toast("Gagal memeriksa absen: "+attRes.error.message); return; }
    if(attRes.data){ toast("Hari itu sudah ada record absen, jadi pengajuan ini tidak bisa disetujui. Tolak saja kalau memang tidak berlaku."); return; }
    var ins=await sb.from("attendance").insert({ employee_id:l.employee_id, work_date:l.work_date, day_status:l.type, clock_in:null, clock_out:null, total_hours:null, clock_in_status:null });
    if(ins.error){ toast("Gagal mencatat hari izin: "+ins.error.message); return; }
  }
  var rev=await sb.from("leave_requests").update({ status: approve?"approved":"rejected", reviewed_by:state.user.id, reviewed_at:nowIso }).eq("id", id);
  if(rev.error){ toast("Gagal menyimpan keputusan: "+rev.error.message); return; }
  toast(approve?"Pengajuan disetujui. Hari itu tercatat sebagai "+leaveLabel(l.type)+".":"Pengajuan ditolak.");
  loadAdminLeaves(); loadAdminRecap(); loadNotificationsAndCorrections();
}
async function loadAllowlist(){
  var box=$("allowList");
  var res=await sb.from("allowlist").select("*").order("created_at",{ascending:true});
  if(res.error){ box.innerHTML='<div class="empty">Gagal memuat daftar karyawan: '+esc(res.error.message)+'</div>'; return; }
  if(!res.data.length){ box.innerHTML='<div class="empty">Daftar karyawan masih kosong.</div>'; return; }
  box.innerHTML=res.data.map(function(a){ return '<div class="rowitem"><div class="rowitem-main"><div style="font-weight:700">'+esc(a.full_name)+'</div><div class="small">'+(a.position?esc(a.position)+' · ':"")+(a.office_id&&officeNameOf(a.office_id)?esc(officeNameOf(a.office_id))+' · ':"")+esc(a.email)+'</div></div><span class="badge '+(a.role==="admin"?"badge-accent":"badge-soft")+'">'+esc(a.role)+'</span></div>'; }).join("");
}
$("formAllowlist").addEventListener("submit", async function(e){
  e.preventDefault(); var msg=$("allowMsg"); msg.innerHTML='<span class="spin"></span> Menyimpan…';
  var payload={ email:$("alEmail").value.trim().toLowerCase(), full_name:$("alName").value.trim(), position:$("alPosition").value.trim()||null, role:$("alRole").value.trim()||"employee", office_id:$("alOffice").value||null };
  var res=await sb.from("allowlist").upsert(payload);
  if(res.error){ msg.innerHTML='<div class="notice notice-danger">Gagal: '+esc(res.error.message)+'</div>'; return; }
  msg.innerHTML='<div class="notice notice-info">Ditambahkan. Karyawan itu sekarang bisa login / daftar sendiri dengan email tersebut.</div>';
  e.target.reset(); $("alRole").value="employee"; loadAllowlist();
});

/* ---- Kantor / lokasi kerja (multi-kantor) ---- */
function renderLocationAdmin(){
  var box=$("locList");
  if(!state.locations.length){ box.innerHTML='<div class="empty">Belum ada kantor. Tambahkan lewat form di atas.</div>'; }
  else{
    box.innerHTML=state.locations.map(function(l){
      return '<div class="rowitem"><div class="rowitem-main"><div style="font-weight:700">'+esc(l.name)+'</div><div class="small">'+esc(l.lat)+', '+esc(l.lng)+' · radius '+esc(l.radius_m)+' m</div></div><button class="btn btn-danger" type="button" data-del-loc="'+esc(l.id)+'" style="padding:9px 12px">Hapus</button></div>';
    }).join("");
    box.querySelectorAll("[data-del-loc]").forEach(function(b){ b.addEventListener("click", function(){ deleteLocation(b.dataset.delLoc); }); });
  }
  var sel=$("alOffice"); var cur=sel.value;
  sel.innerHTML='<option value="">Pilih kantor…</option>'+state.locations.map(function(l){ return '<option value="'+esc(l.id)+'">'+esc(l.name)+'</option>'; }).join("");
  if(cur) sel.value=cur;
}
$("formLocation").addEventListener("submit", async function(e){
  e.preventDefault(); var msg=$("locMsg"); msg.innerHTML='<span class="spin"></span> Menyimpan…';
  var payload={ name:$("locName").value.trim(), lat:parseFloat($("locLat").value), lng:parseFloat($("locLng").value), radius_m:parseInt($("locRadius").value,10)||50 };
  if(!payload.name||isNaN(payload.lat)||isNaN(payload.lng)){ msg.innerHTML='<div class="notice notice-danger">Nama, latitude, dan longitude wajib diisi dengan angka yang benar.</div>'; return; }
  var res=await sb.from("work_locations").insert(payload);
  if(res.error){ msg.innerHTML='<div class="notice notice-danger">Gagal: '+esc(res.error.message)+'</div>'; return; }
  msg.innerHTML='<div class="notice notice-info">Kantor ditambahkan.</div>';
  e.target.reset(); $("locRadius").value="50"; await loadLocations(); renderLocationAdmin();
});
async function deleteLocation(id){
  var used1=await sb.from("profiles").select("id").eq("office_id", id).limit(1);
  var used2=await sb.from("allowlist").select("email").eq("office_id", id).limit(1);
  if((used1.data&&used1.data.length)||(used2.data&&used2.data.length)){ toast("Kantor ini masih dipakai karyawan, jadi tidak bisa dihapus. Pindahkan dulu karyawannya ke kantor lain."); return; }
  var del=await sb.from("work_locations").delete().eq("id", id);
  if(del.error){ toast("Gagal menghapus: "+del.error.message); return; }
  toast("Kantor dihapus."); await loadLocations(); renderLocationAdmin();
}

/* ---- Init ---- */
(async function init(){
  tickClock();
  if('serviceWorker' in navigator){ navigator.serviceWorker.register('/sw.js').catch(function(e){ console.warn('SW gagal:', e); }); }
  if(!sb){ showAuth(); showAuthError("Aplikasi gagal dimuat. Periksa koneksi internet lalu muat ulang halaman."); return; }
  try{
    var s=await sb.auth.getSession();
    if(s.data && s.data.session){ await handleSession(s.data.session); return; }
  }catch(e){ console.warn(e); }
  showAuth();
  sb.auth.onAuthStateChange(function(event, session){ if(event==="SIGNED_IN" && session && (!state.user || state.user.id!==session.user.id)){ handleSession(session); } });
})();