var SUPABASE_URL = "https://oelpjoyqzxtlbzuoufuu.supabase.co";
var SUPABASE_KEY = "sb_publishable_mreQiC56awTif7ltH1zmew_ZKnOU0a3";
var sb = null;
if (window.supabase && typeof window.supabase.createClient === "function") {
  try { sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY); } catch(e){ sb = null; }
}

var state = { user:null, profile:null, today:null, stream:null, selfieBlob:null, selfieAction:null, corrections:[], leaves:[], gps:null, office:null, locations:[], locMap:{}, myOffices:[] };
// Server flags (app_config) are the source of truth; these are mirrors set from loadConfig.
var TEMP_FULL_FLEX = true; // Mode preview: absen hari apa saja, jam apa saja (flextime penuh).
var GPS_HARD_GATE = true; // Absen DITOLAK kalau lokasi terdeteksi di luar radius kantor. Kalau lokasi tidak bisa didapat (GPS mati/ditolak), absen tetap bisa disimpan tanpa lokasi — supaya karyawan tidak terkunci hanya karena GPS-nya gagal.
var REQUIRE_LOCATION = false;

/* ---- GPS: Kantor Pusat PDAM Tirta Ogan (dari link Maps Jack, 2026-11-30).
   Mode saat ini: HARD GATE (sejak 30 Nov 12:51 WIB) — absen DITOLAK kalau
   lokasi terdeteksi di luar radius kantor (lihat gateBlocked di bawah).
   Kalau lokasi tidak bisa didapat sama sekali, absen tetap tersimpan tanpa
   lokasi. Radius semua kantor 100 m sejak 30 Nov 2026 (dulu 50/80/80). */
var OFFICE_LAT=-3.2411125, OFFICE_LNG=104.6831406, OFFICE_NAME="Kantor Pusat PDAM Tirta Ogan", OFFICE_RADIUS_M=100;
function currentOffice(){ return state.office||{id:null, name:OFFICE_NAME, lat:OFFICE_LAT, lng:OFFICE_LNG, radius_m:OFFICE_RADIUS_M}; }
function officeNameOf(id){ return (id&&state.locMap[id])?state.locMap[id].name:""; }
function myOfficeList(){
  var ids=(state.myOffices||[]).map(function(o){ return o.office_id; }).filter(Boolean);
  var list=ids.map(function(id){ return state.locMap[id]; }).filter(Boolean);
  if(list.length) return list;
  return state.office ? [state.office] : [];
}
function nearestOffice(lat,lng){
  var list=myOfficeList();
  var best=null;
  for(var i=0;i<list.length;i++){
    var o=list[i];
    var d=haversineM(lat,lng,o.lat,o.lng);
    var outside=d>Number(o.radius_m||0);
    if(!best || (!outside && best.outside) || (outside===best.outside && d<best.distM)){
      best={office:o, distM:d, outside:outside};
    }
  }
  return best;
}
function officeNamesText(){
  var names=myOfficeList().map(function(o){ return o.name; }).filter(Boolean);
  if(names.length) return names.join(", ");
  return state.office ? state.office.name : "Belum di-assign";
}
async function loadLocations(){
  var res=await sb.from("work_locations").select("*").order("name",{ascending:true});
  if(res.error){ console.warn("Lokasi gagal dimuat:", res.error.message); return; }
  state.locations=res.data||[]; state.locMap={};
  state.locations.forEach(function(l){ state.locMap[l.id]=l; });
  var oid=state.profile&&state.profile.office_id;
  state.office=(oid&&state.locMap[oid])||null;
  state.myOffices=[];
  if(state.profile && state.profile.email){
    var eo=await sb.from("employee_offices").select("office_id").eq("email", state.profile.email);
    if(!eo.error && eo.data && eo.data.length){
      state.myOffices=eo.data;
    }else if(oid){
      state.myOffices=[{office_id:oid}];
    }
  }else if(oid){
    state.myOffices=[{office_id:oid}];
  }
}
function haversineM(lat1,lng1,lat2,lng2){ var R=6371000, toRad=function(d){return d*Math.PI/180;}; var dLat=toRad(lat2-lat1), dLng=toRad(lng2-lng1); var a=Math.sin(dLat/2)*Math.sin(dLat/2)+Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLng/2)*Math.sin(dLng/2); return Math.round(2*R*Math.asin(Math.sqrt(a))); }
function mapsLink(lat,lng){ return "https://www.google.com/maps?q="+lat+","+lng; }
function getPositionOnce(timeoutMs, maxAge){ return new Promise(function(res){ if(!navigator.geolocation){ res({err:"unavailable"}); return; } navigator.geolocation.getCurrentPosition(function(p){ var lat=p.coords.latitude, lng=p.coords.longitude; var n=nearestOffice(lat,lng); var o=n?n.office:currentOffice(); res({lat:lat, lng:lng, acc:Math.round(p.coords.accuracy||0), distM:n?n.distM:haversineM(lat,lng,o.lat,o.lng), officeId:(n&&n.office)?n.office.id:(o?o.id:null), officeName:(n&&n.office)?n.office.name:(o?o.name:""), radiusM:(n&&n.office)?n.office.radius_m:(o?o.radius_m:OFFICE_RADIUS_M), outside:n?n.outside:null}); }, function(e){ res({err:(e&&e.code===1)?"denied":(e&&e.code===3)?"timeout":"unavailable"}); }, {enableHighAccuracy:true, timeout:timeoutMs||10000, maximumAge:(maxAge==null?0:maxAge)}); }); }
// Sekali coba 10 detik; kalau timeout / tidak ada sinyal (mis. GPS dingin di
// dalam ruangan), coba sekali lagi 30 detik dan boleh pakai fix terakhir
// (maks. 1 menit) — posisi semenit lalu masih cukup akurat buat absen.
// Izin ditolak tidak di-retry: itu harus diaktifkan manual di browser.
async function getPosition(){ var g=await getPositionOnce(10000, 0); if(g&&g.err&&(g.err==="timeout"||g.err==="unavailable")){ var g2=await getPositionOnce(30000, 60000); if(g2&&!g2.err) return g2; } return g; }
function gpsHtml(g){
  if(!g||g.err){
    var retryBtn='<button class="btn btn-ghost btn-block" type="button" id="btnGpsRetry" style="margin-top:10px">Coba ambil lokasi lagi</button>';
    if(g&&g.err==="denied") return '<div class="notice notice-warn">Izin lokasi ditolak untuk situs ini. Aktifkan dulu: ketuk ikon gembok di address bar -> Izin situs -> Lokasi -> Izinkan, lalu tekan tombol di bawah. Absen tetap bisa disimpan tanpa lokasi.</div>'+retryBtn;
    if(g&&g.err==="timeout") return '<div class="notice notice-warn">GPS kelamaan merespons (sinyal lemah / di dalam ruangan). Coba pindah ke dekat jendela atau luar ruangan, lalu tekan tombol di bawah. Absen tetap bisa disimpan tanpa lokasi.</div>'+retryBtn;
    return '<div class="notice notice-warn">Lokasi tidak tersedia (GPS tidak bisa menentukan posisimu). Pastikan GPS HP menyala, lalu tekan tombol di bawah. Absen tetap bisa disimpan tanpa lokasi.</div>'+retryBtn;
  }
  if(!myOfficeList().length) return '<div class="notice notice-info">Lokasi kamu: '+g.lat.toFixed(5)+', '+g.lng.toFixed(5)+(g.acc!=null?' | akurasi +/-'+g.acc+' m':'')+' | kantor belum di-assign, jadi absen tetap bisa disimpan | <a href="'+mapsLink(g.lat,g.lng)+'" target="_blank" rel="noopener">Lihat di Maps</a></div>';
  var oName=g.officeName||(currentOffice().name||"kantor");
  var radius=(g.radiusM!=null)?g.radiusM:OFFICE_RADIUS_M;
  var outside=(g.outside!=null)?g.outside:(g.distM>radius);
  var lowAcc=g.acc!=null&&g.acc>200;
  var list=myOfficeList();
  var multiNote=list.length>1?(' | <span class="small">Kantor terdekat dari '+list.length+' kantor terdaftar.</span>'):'';
  return '<div class="notice '+((outside&&GPS_HARD_GATE)?"notice-danger":(outside||lowAcc)?"notice-warn":"notice-info")+'">Lokasi kamu: '+g.lat.toFixed(5)+', '+g.lng.toFixed(5)+' | '+g.distM+' m dari '+esc(oName)+(g.acc!=null?' | akurasi +/-'+g.acc+' m':'')+multiNote+(outside?' | <b>di luar radius '+radius+' m - '+(GPS_HARD_GATE?'absen TIDAK bisa disimpan dari sini.':'absen tetap tersimpan dan ditandai.')+'</b>':'')+(lowAcc?'<br>Akurasi rendah - jarak di atas belum tentu benar. Laptop tanpa GPS biasanya begini; coba absen dari HP.':'')+' | <a href="'+mapsLink(g.lat,g.lng)+'" target="_blank" rel="noopener">Lihat di Maps</a></div>';
}
// Hard gate: kembalikan pesan penolakan kalau posisi terdeteksi di luar
// radius kantor; null = boleh lanjut (di dalam radius, atau tanpa lokasi).
function noLocNote(){ return "Lokasi tidak didapat. Aktifkan GPS/izin lokasi lalu coba lagi sebelum absen."; }
function gateBlocked(g){
  if(!GPS_HARD_GATE) return null;
  var list=myOfficeList();
  if(!list.length) return null;
  if(!g || g.err) return null;
  if(g.outside===false) return null;
  if(g.outside===true){
    var oName=g.officeName||(currentOffice().name||"kantor");
    var radius=(g.radiusM!=null)?g.radiusM:OFFICE_RADIUS_M;
    return "Kamu di luar radius kantor ("+g.distM+" m dari "+oName+", batas "+radius+" m). Absen tidak bisa disimpan dari sini - pindah ke dalam area kantor, lalu tekan tombol Coba ambil lokasi lagi di bawah.";
  }
  // backward compat: if outside not set, compute from nearest info
  var o=g.officeId&&state.locMap[g.officeId]?state.locMap[g.officeId]:currentOffice();
  var r=(g.radiusM!=null)?g.radiusM:(o&&o.radius_m)||OFFICE_RADIUS_M;
  if(g.distM>r) return "Kamu di luar radius kantor ("+g.distM+" m dari "+((g.officeName||o&&o.name)||"kantor")+", batas "+r+" m). Absen tidak bisa disimpan dari sini - pindah ke dalam area kantor, lalu tekan tombol Coba ambil lokasi lagi di bawah.";
  return null;
}
function renderGps(g){ $("gpsInfo").innerHTML=gpsHtml(g); var b=$("btnGpsRetry"); if(b) b.addEventListener("click", async function(){ $("gpsInfo").innerHTML='<div class="notice notice-info">📍 Mengambil lokasi…</div>'; var g2=await getPosition(); state.gps=g2; if($("selfieModal").classList.contains("open")) renderGps(g2); }); }
function locBadge(distM, officeId){ if(distM==null) return ""; if(!officeId) return ""; var r=(officeId&&state.locMap[officeId])?state.locMap[officeId].radius_m:OFFICE_RADIUS_M; return distM>r ? '<span class="badge badge-warn">Di luar lokasi ('+distM+' m)</span>' : '<span class="badge badge-ok">Di lokasi ('+distM+' m)</span>'; }

function $(id){ return document.getElementById(id); }
function bind(id, type, fn){ var el=$(id); if(el) el.addEventListener(type, fn); }
function esc(s){ return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];}); }
function toast(msg,ms){ var t=$("toast"); if(!t) return; t.textContent=msg; t.classList.add("show"); clearTimeout(t._h); t._h=setTimeout(function(){t.classList.remove("show");},ms||4200); }
(function initPageLoading(){
  var overlay=document.createElement("div");
  overlay.id="pageLoading";
  overlay.className="page-loading hidden";
  overlay.setAttribute("role","status");
  overlay.setAttribute("aria-live","polite");
  overlay.innerHTML='<div><span class="spin" style="width:30px;height:30px;border-width:4px"></span><div style="margin-top:12px;font-weight:800">Memuat halaman…</div></div>';
  document.body.appendChild(overlay);
  var timer=null;
  function setPageLoading(on){
    var el=$("pageLoading"); if(!el) return;
    el.classList.toggle("hidden", !on);
    if(timer){ clearTimeout(timer); timer=null; }
    if(on) timer=setTimeout(function(){ el.classList.add("hidden"); timer=null; },10000);
  }
  function pagePath(path){
    var p=String(path||"").replace(/\/+$/,"");
    if(p==="/index") p="";
    return p.replace(/\.html$/,"")||"/";
  }
  document.addEventListener("click", function(e){
    if(e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey) return;
    var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;
    if(!a||a.hasAttribute("data-view")||a.hasAttribute("download")) return;
    if((a.target||"").toLowerCase()==="_blank") return;
    var href=a.getAttribute("href")||"";
    if(!href||href.charAt(0)==="#") return;
    var url; try{ url=new URL(href, location.href); }catch(err){ return; }
    if(url.origin!==location.origin) return;
    if(pagePath(url.pathname)===pagePath(location.pathname)) return;
    setPageLoading(true);
  }, true);
  window.addEventListener("pageshow", function(){ setPageLoading(false); });
})();
function showAuthError(msg){ var e=$("authError"); if(!e) return; e.innerHTML=esc(msg); e.classList.remove("hidden"); }
function clearAuthError(){ var e=$("authError"); if(e) e.classList.add("hidden"); }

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
function breakMinutes(keluar, masuk){ if(!keluar||!masuk) return 0; return Math.max(0, Math.round((new Date(masuk)-new Date(keluar))/60000)); }
function breakSummary(row, openText){ if(!row||!row.istirahat_keluar) return ""; var txt="Istirahat "+jakartaTimeStr(row.istirahat_keluar)+"–"; if(row.istirahat_masuk) txt+=jakartaTimeStr(row.istirahat_masuk)+" ("+breakMinutes(row.istirahat_keluar,row.istirahat_masuk)+" mnt)"; else txt+=" ("+(openText||"sedang istirahat")+")"; return txt; }
function breakRange(row){ if(!row||!row.istirahat_keluar) return "—"; return jakartaTimeStr(row.istirahat_keluar)+"–"+(row.istirahat_masuk?jakartaTimeStr(row.istirahat_masuk):"…"); }
function clockInStatusForNow(){ if(TEMP_FULL_FLEX) return "tepat_waktu"; var p=jakartaParts(); var mins=parseInt(p.hour,10)*60+parseInt(p.minute,10); return mins<=9*60 ? "tepat_waktu" : "terlambat"; }
function leaveLabel(t){ return t==="izin"?"Izin":t==="sakit"?"Sakit":t==="istirahat"?"Cuti":t==="dinas"?"Dinas":t==="operasional"?"Operasional":(t||""); }
function attachmentHtml(path){
  if(!path) return "";
  return '<button type="button" class="btn btn-ghost" data-photo-path="'+esc(path)+'" style="padding:6px 10px;font-size:12px">Lihat lampiran</button>';
}
function displayDayStatus(row){ if(!row) return ""; if(row.day_status==="izin"||row.day_status==="sakit"||row.day_status==="istirahat"||row.day_status==="dinas"||row.day_status==="operasional") return row.day_status; if(!row.clock_out && row.work_date && row.work_date<jakartaDateStr()) return "tidak_absen_pulang"; return row.day_status||""; }
function correctionTypeLabel(t){ return t==="lupa_pulang"?"Lupa pulang":t==="lupa_masuk"?"Lupa masuk":t==="salah_jam"?"Salah jam":t==="lupa_istirahat"?"Lupa istirahat":t==="dinas"?"Dinas":t==="operasional"?"Operasional":"Koreksi"; }
function lateMinutesOf(row){
  var v=row && row.late_minutes;
  var n=Number(v);
  if(!isFinite(n) || n<=0) return 0;
  return Math.round(n);
}
function lateLabel(row){
  var m=lateMinutesOf(row);
  return m>0 ? ("Terlambat "+m+" mnt") : "Terlambat";
}
function statusBadge(row, opts){
  opts=opts||{};
  if(!row) return '<span class="badge badge-soft">Belum masuk</span>';
  var ds=displayDayStatus(row);
  if(ds==="lengkap") return '<span class="badge badge-ok">Lengkap</span>';
  if(ds==="jam_kurang") return opts.hideJamKurang ? '<span class="badge badge-ok">Lengkap</span>' : '<span class="badge badge-warn">Jam kurang</span>';
  if(ds==="tidak_absen_pulang") return '<span class="badge badge-danger">Tidak absen pulang</span>';
  if(ds==="izin") return '<span class="badge badge-accent">Izin</span>';
  if(ds==="sakit") return '<span class="badge badge-warn">Sakit</span>';
  if(ds==="istirahat") return '<span class="badge badge-soft">Cuti</span>';
  if(ds==="dinas") return '<span class="badge badge-accent">Dinas</span>';
  if(ds==="operasional") return '<span class="badge badge-ok">Operasional</span>';
  return '<span class="badge badge-warn">Belum pulang</span>';
}
function inBadge(row){ if(!row||!row.clock_in) return ""; return row.clock_in_status==="terlambat" ? '<span class="badge badge-danger">'+esc(lateLabel(row))+'</span>' : '<span class="badge badge-ok">Tepat waktu</span>'; }

function tickClock(){
  var p=jakartaParts(); var el=$("liveClock"); if(el) el.textContent=p.hour+":"+p.minute+":"+p.second;
  var lbl=$("todayLabel"); if(lbl && state.user){ lbl.textContent=new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",weekday:"long",day:"numeric",month:"long",year:"numeric"}).format(new Date()); }
}
setInterval(tickClock,1000);

async function selfieSignedUrl(path){
  if(!path || !sb) return null;
  try{
    var r=await sb.storage.from("selfie").createSignedUrl(path, 300);
    if(r.error) return null;
    var d=r.data||{};
    return d.signedUrl || d.signedURL || d.signed_url || null;
  }catch(e){ return null; }
}
function compressAttachment(file){
  return new Promise(function(resolve, reject){
    if(!file){ resolve(null); return; }
    if(!/^image\//i.test(file.type)){ reject(new Error("Lampiran harus berupa gambar.")); return; }
    var url=URL.createObjectURL(file), img=new Image();
    img.onload=function(){
      URL.revokeObjectURL(url);
      var maxSide=1024, scale=Math.min(1, maxSide/Math.max(img.width, img.height));
      var c=document.createElement("canvas");
      c.width=Math.max(1,Math.round(img.width*scale)); c.height=Math.max(1,Math.round(img.height*scale));
      c.getContext("2d").drawImage(img,0,0,c.width,c.height);
      function pass(){
        var qs=[0.78,0.66,0.54,0.42,0.35], i=0;
        function attempt(){
          c.toBlob(function(blob){
            if(!blob){ reject(new Error("Gagal mengompres lampiran.")); return; }
            if(blob.size<=500*1024){ resolve(blob); return; }
            i++;
            if(i<qs.length){ attempt(); return; }
            if(c.width>320){ c.width=Math.round(c.width*0.75); c.height=Math.round(c.height*0.75); pass(); }
            else reject(new Error("Lampiran masih terlalu besar setelah dikompres."));
          },"image/jpeg",qs[i]);
        }
        attempt();
      }
      pass();
    };
    img.onerror=function(){ URL.revokeObjectURL(url); reject(new Error("Gagal membaca lampiran.")); };
    img.src=url;
  });
}
async function uploadAttachment(file, folder, workDate){
  if(!file) return null;
  if(!state.user) throw new Error("Sesi berakhir. Muat ulang halaman.");
  var blob=await compressAttachment(file);
  var safeDate=String(workDate||jakartaDateStr()).replace(/[^0-9-]/g,"");
  var path=state.user.id+"/"+folder+"/"+safeDate+"-"+Date.now()+".jpg";
  var up=await sb.storage.from("selfie").upload(path, blob, {contentType:"image/jpeg", upsert:false});
  if(up.error) throw new Error("Lampiran gagal diunggah: "+up.error.message);
  return path;
}
function bindAttachmentPreview(inputId, msgId){
  var input=$(inputId), box=$(msgId);
  if(!input || !box) return;
  input.addEventListener("change", async function(){
    var f=input.files && input.files[0];
    if(!f){ box.innerHTML=""; return; }
    box.innerHTML='<span class="spin"></span> Menyiapkan lampiran...';
    try{ var blob=await compressAttachment(f); box.innerHTML='<span class="tiny">Lampiran siap: '+esc(f.name)+' ('+Math.round(blob.size/1024)+' KB)</span>'; }
    catch(err){ box.innerHTML='<span class="tiny" style="color:var(--danger)">'+esc(err.message||String(err))+'</span>'; }
  });
}
function bindPhotoLinks(root){
  if(!root) return;
  root.querySelectorAll("[data-photo-path]").forEach(function(a){
    a.addEventListener("click", async function(e){
      e.preventDefault();
      var url=await selfieSignedUrl(a.dataset.photoPath);
      if(!url){ toast("Lampiran tidak bisa dibuka.",4000); return; }
      window.open(url,"_blank","noopener");
    });
  });
}
async function notifyRequestResult(employeeId, type, message){
  if(!employeeId) return;
  try{ await sb.from("notifications").insert({employee_id:employeeId, type:type, message:message, is_read:false}); }
  catch(e){ console.warn(e); }
}
function selfiePhotoItems(row){
  return [
    {label:"Masuk", path: row && (row.clock_in_photo_path||row.clock_in_photo||null)},
    {label:"Istirahat keluar", path: row && (row.istirahat_keluar_photo_path||row.break_out_photo_path||row.break_out_photo||null)},
    {label:"Istirahat masuk", path: row && (row.istirahat_masuk_photo_path||row.break_in_photo_path||row.break_in_photo||null)},
    {label:"Pulang", path: row && (row.clock_out_photo_path||row.clock_out_photo||null)}
  ];
}
async function renderSelfieDetail(containerId, row){
  var box=$(containerId); if(!box) return;
  var items=selfiePhotoItems(row);
  box.innerHTML='<div class="small">Memuat foto...</div>';
  var html="";
  for(var i=0;i<items.length;i++){
    var it=items[i];
    var url=it.path ? await selfieSignedUrl(it.path) : null;
    html+='<div class="selfie-slot"><div class="small" style="font-weight:700;margin-bottom:6px">'+esc(it.label)+'</div>';
    if(url) html+='<a href="'+esc(url)+'" target="_blank" rel="noopener"><img src="'+esc(url)+'" alt="Selfie '+esc(it.label)+'" style="width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:12px;border:1px solid var(--line);background:var(--surface2)"></a>';
    else html+='<div class="empty" style="padding:18px">Tidak ada foto</div>';
    html+='</div>';
  }
  box.innerHTML='<div class="selfie-grid">'+html+'</div>';
}

/* ---- Install PWA ---- */
var deferredPrompt=null;
function isStandalone(){ return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone===true; }
function updateInstallButtons(){ var show=!isStandalone(); document.querySelectorAll(".btnInstall").forEach(function(b){ b.classList.toggle("hidden", !show); var lbl=b.querySelector(".btn-label"); if(lbl) lbl.textContent=/Android/i.test(navigator.userAgent)?"Download / Install":"Install"; }); }
window.addEventListener("beforeinstallprompt", function(e){ e.preventDefault(); deferredPrompt=e; updateInstallButtons(); });
window.addEventListener("appinstalled", function(){ deferredPrompt=null; updateInstallButtons(); });
function showInstallChoice(){
  var old=document.getElementById("installChoiceModal"); if(old) old.remove();
  var isIOS=/iPhone|iPad|iPod/i.test(navigator.userAgent);
  var back=document.createElement("div"); back.id="installChoiceModal"; back.className="modal-back open";
  back.innerHTML='<div class="modal"><div class="flex" style="justify-content:space-between"><h2>Install Presensi</h2><button class="btn btn-ghost" type="button" data-close style="padding:8px 12px">Tutup</button></div>'
    + (isIOS
      ? '<p class="small mt">Di iPhone, install lewat Safari:</p><p class="mt">1. Buka situs ini di <b>Safari</b><br>2. Ketuk tombol <b>Share</b><br>3. Pilih <b>Tambah ke Layar Utama</b></p>'
      : '<button class="btn btn-primary btn-block mt" type="button" data-apk>Download APK</button><p class="tiny" style="text-align:center;margin:6px 0">Disarankan untuk Android</p>'
        +'<button class="btn btn-ghost btn-block" type="button" data-pwa>Install PWA lewat Chrome</button>')
    + '</div>';
  document.body.appendChild(back);
  back.querySelector("[data-close]").addEventListener("click",function(){back.remove();});
  back.addEventListener("click",function(e){ if(e.target===back) back.remove(); });
  var apkBtn=back.querySelector("[data-apk]");
  if(apkBtn) apkBtn.addEventListener("click",function(){ back.remove(); location.href="/presensi.apk"; toast("Mengunduh APK Presensi. Setelah selesai, buka file-nya dan izinkan install.",8000); });
  var pwaBtn=back.querySelector("[data-pwa]");
  if(pwaBtn) pwaBtn.addEventListener("click",async function(){
    back.remove();
    if(deferredPrompt){ deferredPrompt.prompt(); try{ var c=await deferredPrompt.userChoice; if(c&&c.outcome==="accepted") toast("Aplikasi sedang diinstal."); }catch(e){} deferredPrompt=null; updateInstallButtons(); return; }
    toast("Chrome belum menawarkan install PWA di HP ini. Pakai Download APK saja, atau menu \u22EE Chrome \u2192 \"Tambahkan ke layar utama\".",8000);
  });
}
async function installApp(){ showInstallChoice(); }
function closeProfileMenu(restoreFocus){
  var menu=$("profileMenu"), avatar=$("userAvatar");
  if(menu) menu.classList.add("hidden");
  if(avatar){ avatar.setAttribute("aria-expanded","false"); if(restoreFocus) avatar.focus(); }
}
function applyCorrectionRequest(date){
  var dateField=$("corrDate"), typeField=$("corrType");
  if(!dateField||!typeField) return false;
  dateField.value=date;
  typeField.value="lupa_pulang";
  if(typeof syncCorrFields==="function") syncCorrFields();
  var form=$("formCorrection");
  if(form) form.scrollIntoView({behavior:"smooth",block:"center"});
  return true;
}
function initProfileMenu(){
  var avatar=$("userAvatar"), topbar=document.querySelector("#appView .topbar");
  if(!avatar||!topbar||$("profileMenu")) return;
  var menu=document.createElement("section");
  menu.id="profileMenu";
  menu.className="profile-menu hidden";
  menu.setAttribute("role","dialog");
  menu.setAttribute("aria-label","Profil dan notifikasi");
  menu.innerHTML='<div id="userMeta" class="profile-menu-meta tiny">�?"</div>'
    +'<div class="profile-menu-actions"><button class="btn btn-ghost btnInstall" type="button" aria-label="Install Presensi">dY"� <span class="btn-label">Install</span></button><button class="btn btn-ghost" id="btnLogout" type="button">Keluar</button></div>'
    +'<div class="profile-menu-title">Notifikasi</div>'
    +'<div id="notifList" class="list"><div class="empty">Tidak ada notifikasi</div></div>';
  topbar.appendChild(menu);
  document.addEventListener("click",async function(e){
    var target=e.target&&e.target.nodeType===1?e.target:e.target.parentElement;
    if(!target) return;
    var installButton=target.closest(".btnInstall");
    if(installButton){ e.preventDefault(); await installApp(); return; }
    var logoutButton=target.closest("#btnLogout");
    if(logoutButton){
      e.preventDefault();
      if(sb) await sb.auth.signOut();
      location.hash="";
      if($("authView")) showAuth(); else location.replace("index.html");
      return;
    }
    var avatarButton=target.closest("#userAvatar");
    if(avatarButton){
      var isOpen=!menu.classList.contains("hidden");
      menu.classList.toggle("hidden",isOpen);
      avatar.setAttribute("aria-expanded",String(!isOpen));
      return;
    }
    var correctionButton=target.closest("[data-correct-date]");
    if(correctionButton&&/(^|\/)notifikasi(?:\.html)?$/.test(location.pathname.replace(/\/+$/,""))){
      e.preventDefault();
      applyCorrectionRequest(correctionButton.dataset.correctDate);
      closeProfileMenu(false);
      return;
    }
    var readButton=target.closest("[data-read-id]");
    if(readButton){
      readButton.disabled=true;
      var readResult=await sb.from("notifications").update({is_read:true}).eq("id",readButton.dataset.readId);
      if(readResult.error){ readButton.disabled=false; toast("Gagal menandai notifikasi dibaca: "+readResult.error.message); return; }
      await loadNotificationsAndCorrections();
      return;
    }
    if(!menu.classList.contains("hidden")&&!menu.contains(target)){
      closeProfileMenu(true);
    }
  });
  document.addEventListener("keydown",function(e){
    if(e.key==="Escape"&&!menu.classList.contains("hidden")) closeProfileMenu(true);
  });
}
initProfileMenu();
updateInstallButtons();

/* ---- Auth ---- */
bind("btnGoogle", "click", async function(){
  clearAuthError(); if(!sb){ showAuthError("Aplikasi gagal dimuat. Periksa koneksi internet lalu muat ulang."); return; }
  // Login Google kembali ke halaman ini setelah berhasil.
  var res = await sb.auth.signInWithOAuth({ provider:"google", options:{ queryParams:{ prompt:"select_account" } } });
  if(res.error) showAuthError("Login Google gagal dimulai: "+res.error.message+" — coba lagi, atau hubungi admin kalau terus gagal.");
});
bind("formEmailAuth", "submit", async function(e){
  e.preventDefault(); clearAuthError(); if(!sb) return;
  var email=$("authEmail").value.trim().toLowerCase(), pass=$("authPass").value;
  $("btnEmailLogin").disabled=true;
  var res=await sb.auth.signInWithPassword({email:email,password:pass});
  $("btnEmailLogin").disabled=false;
  if(res.error){ showAuthError("Login gagal: "+res.error.message); return; }
  await handleSession(res.data.session);
});

async function ensureProfile(user){
  var rpc = await sb.rpc("ensure_my_profile");
  if(rpc.error){
    var msg=(rpc.error && rpc.error.message) || "";
    var m=msg.match(/^([A-Z_]+):\s*(.*)$/);
    var code=m?m[1]:"";
    var userMsg=m?m[2]:msg;
    if(code==="EMAIL_BELUM_DIDAFTARKAN"||code==="EMAIL_BELUM_TERVERIFIKASI"||code==="AKUN_NONAKTIF"||code==="TIDAK_LOGIN"){
      try{ await sb.auth.signOut(); }catch(e){}
      throw new Error(userMsg||"Terjadi kendala saat membuka akunmu. Coba muat ulang, kalau masih gagal hubungi admin.");
    }
    throw new Error("Terjadi kendala saat membuka akunmu. Coba muat ulang, kalau masih gagal hubungi admin.");
  }
  var p = rpc.data || null;
  maybeForcePasswordChange(p);
  return p;
}

async function handleSession(session){
  if(!session || !session.user){ showAuth(); return; }
  try{
    var profile = await ensureProfile(session.user);
    state.user=session.user; state.profile=profile;
    showApp(); await loadAll();
  }catch(err){ console.error(err); showAuth(); showAuthError(err.message||String(err)); }
}
function showAuth(){
  var l=$("loadingView"); if(l) l.classList.add("hidden");
  var a=$("authView"); if(a) a.classList.remove("hidden");
  var v=$("appView"); if(v) v.classList.add("hidden");
  tickClock();
}
function showApp(){
  var l=$("loadingView"); if(l) l.classList.add("hidden");
  var a=$("authView"); if(a) a.classList.add("hidden");
  var v=$("appView"); if(v) v.classList.remove("hidden");
  var n=$("userName"); if(n) n.textContent=state.profile.full_name;
  var m=$("userMeta"); if(m) m.textContent=state.profile.email+" · "+(state.profile.position||state.profile.role);
  var av=$("userAvatar"); if(av){ var ini=av.querySelector(".avatar-initial"); if(ini) ini.textContent=(state.profile.full_name||"?").trim().charAt(0).toUpperCase(); }
  var t=$("tabAdmin"); if(t) t.classList.toggle("hidden", !(state.profile.role==="admin" || state.profile.role==="kepegawaian"));
  tickClock();
}

/* ---- Nav ---- */
function isAkunPage(){ return /(^|\/)akun(\.html)?$/.test((location.pathname||"").replace(/\/+$/,"")); }
function maybeForcePasswordChange(p){ if(p && p.must_change_password===true && !isAkunPage()) location.replace("akun.html"); }
function setActiveNav(){
  var path=(location.pathname||"").replace(/\/+$/, "");
  var page="beranda";
  if(/(^|\/)riwayat(\.html)?$/.test(path)) page="riwayat";
  else if(/(^|\/)notifikasi(\.html)?$/.test(path)) page="notifikasi";
  else if(/(^|\/)akun(\.html)?$/.test(path)) page="akun";
  else if(/(^|\/)admin(\.html)?$/.test(path)) page="admin";
  document.querySelectorAll(".tabbar .tab").forEach(function(a){ a.classList.remove("active"); });
  var active=document.querySelector('.tabbar .tab[data-nav="'+page+'"]');
  if(active) active.classList.add("active");
}

/* ---- Data karyawan ---- */
async function loadConfig(){
  try{
    var res=await sb.from("app_config").select("full_flex,gps_hard_gate,require_location").eq("id",1).maybeSingle();
    if(res.error || !res.data) return;
    if(typeof res.data.full_flex==="boolean") TEMP_FULL_FLEX=res.data.full_flex;
    if(typeof res.data.gps_hard_gate==="boolean") GPS_HARD_GATE=res.data.gps_hard_gate;
    if(typeof res.data.require_location==="boolean") REQUIRE_LOCATION=res.data.require_location;
  }catch(e){ console.warn(e); }
}
async function loadAll(){
  await loadConfig();
  await loadLocations();
  var jobs=[];
  if($("view-beranda")) jobs.push(loadToday());
  if($("notifBadge")) jobs.push(loadNotificationsAndCorrections());
  await Promise.all(jobs);
}

async function loadToday(){
  var dateStr=jakartaDateStr(); var wd=jakartaWeekdayNum(); var isWorkday = TEMP_FULL_FLEX ? true : (wd>=1 && wd<=5);
  $("workdayBadge").textContent = isWorkday ? "Hari kerja" : "Bukan hari kerja";
  $("workdayBadge").className = "badge "+(isWorkday?"badge-accent":"badge-warn");
  $("officeSubtitle").textContent="WIB - "+officeNamesText();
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
  $("statHoursBadge").innerHTML=row?statusBadge(row,{hideJamKurang:true}):'<span class="badge badge-soft">Belum masuk</span>';
  var bInfo=$("breakInfo"); var bTxt=breakSummary(row,"sedang istirahat");
  if(bTxt){ bInfo.textContent=bTxt; bInfo.classList.remove("hidden"); } else { bInfo.textContent=""; bInfo.classList.add("hidden"); }
  var btn=$("btnClockAction");
  var isLeave=row&&(row.day_status==="izin"||row.day_status==="sakit"||row.day_status==="istirahat");
  if(!isWorkday){ btn.disabled=true; btn.textContent="Hari ini bukan hari kerja"; }
  else if(isLeave){ btn.disabled=true; btn.textContent="✓ Hari ini: "+leaveLabel(row.day_status); }
  else if(!row){ btn.disabled=false; btn.textContent="📸 Absen Masuk"; }
  else if(!row.clock_out){ btn.disabled=false; btn.textContent="📸 Absen Pulang"; }
  else { btn.disabled=true; btn.textContent="✓ Absen hari ini selesai"; }
  var breakBox=$("breakActions"), bOut=$("btnBreakOut"), bIn=$("btnBreakIn");
  if(!isWorkday || isLeave || !row || !row.clock_in || row.clock_out){
    breakBox.classList.add("hidden"); bOut.disabled=true; bIn.disabled=true;
  }else{
    var onBreak=!!row.istirahat_keluar && !row.istirahat_masuk;
    var breakUsed=!!row.istirahat_keluar;
    breakBox.classList.remove("hidden");
    bOut.disabled=breakUsed;
    bIn.disabled=!onBreak;
  }
  var s=$("flexSummary");
  var lateNote=(row&&row.clock_in_status==="terlambat")?(" ("+lateLabel(row).toLowerCase()+")"):"";
  var kantorPusatInfo="";
  if(state.profile && state.profile.jenis_pegawai==="kantor"){
    var hasPusat=(myOfficeList()||[]).some(function(o){ return /kantor pusat/i.test(String(o&&o.name||"")); });
    if(hasPusat) kantorPusatInfo='<div class="notice notice-info mt" style="margin-top:10px">Jam masuk pegawai kantor: <b>08.00–08.30</b>.</div>';
  }
  if(isLeave) s.innerHTML="Hari ini tercatat <b>"+leaveLabel(row.day_status)+"</b> (disetujui admin). Tidak perlu absen."+kantorPusatInfo;
  else if(TEMP_FULL_FLEX && !row) s.innerHTML="Kamu belum absen masuk hari ini. Tekan tombol di atas untuk absen dengan selfie."+kantorPusatInfo;
  else if(TEMP_FULL_FLEX && row && !row.clock_out) s.innerHTML="Masuk pukul <b>"+jakartaTimeStr(row.clock_in)+"</b>"+lateNote+". Tekan tombol di atas untuk absen pulang dengan selfie."+kantorPusatInfo;
  else if(TEMP_FULL_FLEX && row && row.clock_out) s.innerHTML="Selesai hari ini: masuk <b>"+jakartaTimeStr(row.clock_in)+"</b>"+lateNote+", pulang <b>"+jakartaTimeStr(row.clock_out)+"</b>, total <b>"+fmtHours(row.total_hours)+"</b>."+(row.corrected_via_request?" Absen ini dikoreksi lewat pengajuan yang disetujui admin.":"")+kantorPusatInfo;
  else if(!isWorkday) s.innerHTML="Hari ini bukan hari kerja, jadi tidak ada kewajiban absen.";
  else if(!row) s.innerHTML="Kamu belum absen masuk hari ini. Masuk sampai <b>09.00</b> masih tepat waktu, dan jam pulangmu = jam masuk + 8 jam."+kantorPusatInfo;
  else if(row&&!row.clock_out) s.innerHTML="Masuk pukul <b>"+jakartaTimeStr(row.clock_in)+"</b> ("+(row.clock_in_status==="terlambat"?lateLabel(row).toLowerCase():"tepat waktu")+"). Pulang paling awal pukul <b>"+target+"</b> agar genap 8 jam."+(row.corrected_via_request?" Absen ini sudah dikoreksi lewat pengajuan.":"")+kantorPusatInfo;
  else s.innerHTML="Selesai hari ini: masuk <b>"+jakartaTimeStr(row.clock_in)+"</b>"+lateNote+", pulang <b>"+jakartaTimeStr(row.clock_out)+"</b>, total <b>"+fmtHours(row.total_hours)+"</b>."+(row.corrected_via_request?" Absen ini dikoreksi lewat pengajuan yang disetujui admin.":"")+kantorPusatInfo;
}

/* ---- Notifikasi lupa pulang + badge (shared) ---- */
async function renderNotificationsPage(list, err){
  var nbox=$("notifList"); if(!nbox) return;
  if(err){ nbox.innerHTML='<div class="empty">Gagal memuat notifikasi: '+esc(err.message)+'</div>'; return; }
  if(!list.length){ nbox.innerHTML='<div class="empty">Tidak ada notifikasi</div>'; return; }
  var attendanceIds=list.filter(function(n){return n.type==="forgot_clock_out"&&n.attendance_id;}).map(function(n){return n.attendance_id;});
  var workDates={}, dateError=null;
  if(attendanceIds.length){
    var datesResult=await sb.from("attendance").select("id,work_date").in("id",attendanceIds);
    if(datesResult.error) dateError=datesResult.error;
    else (datesResult.data||[]).forEach(function(row){workDates[row.id]=row.work_date;});
  }
  nbox.innerHTML=(dateError?'<div class="notice notice-warn">Tanggal absensi untuk tautan Ajukan Absen gagal dimuat: '+esc(dateError.message)+'</div>':'')+list.map(function(n){
    var canCorrect=(n.type==="forgot_clock_out" && n.attendance_id);
    var workDate=workDates[n.attendance_id];
    var correctionLink=canCorrect&&workDate?'<a class="btn btn-primary" href="notifikasi.html?corrDate='+encodeURIComponent(workDate)+'&corrType=lupa_pulang" data-correct-date="'+esc(workDate)+'" style="padding:9px 12px">Ajukan Absen</a>':'';
    var dateInfo=workDate?'<div class="tiny">Tanggal absen: '+esc(fmtDateID(workDate))+'</div>':'';
    return '<div class="rowitem"><div class="rowitem-main"><div style="font-weight:700">'+esc(n.message)+'</div>'+dateInfo+'<div class="tiny">'+esc(new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}).format(new Date(n.created_at)))+' WIB</div></div><div class="flex">'+correctionLink+(canCorrect&&!workDate?'<span class="tiny">Tanggal absensi tidak tersedia untuk pengajuan.</span>':'')+(n.is_read?'':'<button class="btn btn-ghost" type="button" data-read-id="'+esc(n.id)+'" style="padding:9px 12px">Tandai dibaca</button>')+'</div></div>';
  }).join("");
}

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
    var allN=await sb.from("notifications").select("id, attendance_id").eq("employee_id", state.user.id).eq("type", "forgot_clock_out");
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
  var unread=0; (nres.data||[]).forEach(function(n){ if(!n.is_read) unread++; });
  var badge=$("notifBadge");
  if(badge){ badge.textContent=unread>9?"9+":unread; badge.classList.toggle("show", unread>0); }
  if(typeof renderNotificationsPage === "function") await renderNotificationsPage(nres.data||[], nres.error||null);

  var lbox=$("myLeaves");
  if(lbox){
    var lres=await sb.from("leave_requests").select("*").eq("employee_id", state.user.id).order("created_at",{ascending:false}).limit(10);
    state.leaves=lres.data||[];
    if(lres.error){ lbox.innerHTML='<div class="empty">Gagal memuat pengajuan: '+esc(lres.error.message)+'</div>'; }
    else if(!state.leaves.length){ lbox.innerHTML='<div class="empty">Belum ada pengajuan izin / sakit / cuti.</div>'; }
    else{
      lbox.innerHTML=state.leaves.map(function(l){
        var b=l.status==="approved"?'<span class="badge badge-ok">Disetujui</span>':l.status==="rejected"?'<span class="badge badge-danger">Ditolak</span>':'<span class="badge badge-warn">Pending</span>';
        return '<div class="rowitem"><div class="rowitem-main"><div style="font-weight:700">'+esc(leaveLabel(l.type))+' · '+esc(fmtDateID(l.work_date))+'</div><div class="small">'+esc(l.reason)+'</div></div>'+b+'<div class="flex mt">'+attachmentHtml(l.photo_path)+'</div></div>';
      }).join("");
      bindPhotoLinks(lbox);
    }
  }
  if(typeof renderMyCorrections === "function") await renderMyCorrections();
}

bind("formLeave", "submit", async function(e){
  e.preventDefault(); var msg=$("leaveMsg"); msg.innerHTML='<span class="spin"></span> Mengirim…';
  var type=$("leaveType").value, date=$("leaveDate").value, reason=$("leaveReason").value.trim();
  if(!type||!date||!reason){ msg.innerHTML='<div class="notice notice-danger">Jenis, tanggal, dan alasan wajib diisi.</div>'; return; }
  var ex=await sb.from("leave_requests").select("id").eq("employee_id", state.user.id).eq("work_date", date).in("status", ["pending","approved"]).maybeSingle();
  if(ex.error){ msg.innerHTML='<div class="notice notice-danger">Gagal memeriksa pengajuan: '+esc(ex.error.message)+'</div>'; return; }
  if(ex.data){ msg.innerHTML='<div class="notice notice-warn">Sudah ada pengajuan (pending / disetujui) untuk tanggal itu.</div>'; return; }
  var att=await sb.from("attendance").select("*").eq("employee_id", state.user.id).eq("work_date", date).maybeSingle();
  if(att.error){ msg.innerHTML='<div class="notice notice-danger">Gagal memeriksa absen: '+esc(att.error.message)+'</div>'; return; }
  if(att.data&&att.data.clock_in){ msg.innerHTML='<div class="notice notice-warn">Hari itu sudah ada absen masuk, jadi izin / sakit / cuti tidak berlaku.</div>'; return; }
  var photoPath=null;
  var photoInput=$("leavePhoto");
  if(photoInput && photoInput.files && photoInput.files[0]){
    msg.innerHTML='<span class="spin"></span> Mengunggah lampiran...';
    try{ photoPath=await uploadAttachment(photoInput.files[0], "lampiran-izin", date); }
    catch(err){ msg.innerHTML='<div class="notice notice-danger">'+esc(err.message||String(err))+'</div>'; return; }
  }
  var ins=await sb.from("leave_requests").insert({ employee_id:state.user.id, work_date:date, type:type, reason:reason, status:"pending", photo_path:photoPath });
  if(ins.error){ msg.innerHTML='<div class="notice notice-danger">Gagal mengirim: '+esc(ins.error.message)+'</div>'; return; }
  msg.innerHTML='<div class="notice notice-info">Pengajuan terkirim dengan status <b>Pending</b>. Kalau disetujui admin, hari itu tercatat sebagai '+esc(leaveLabel(type))+', bukan alpa.</div>';
  e.target.reset(); var pm=$("leavePhotoMsg"); if(pm) pm.innerHTML=""; loadNotificationsAndCorrections();
});

/* ---- Selfie ---- */
function openSelfie(action){
  state.selfieAction=action; state.selfieBlob=null; state.gps=null;
  var titles={in:"Selfie absen masuk",out:"Selfie absen pulang",break_out:"Selfie istirahat keluar",break_in:"Selfie istirahat masuk"};
  $("selfieTitle").textContent = titles[action]||"Selfie absen";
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
bind("btnClockAction", "click", function(){ var r=state.today; openSelfie(r&&r.clock_in?"out":"in"); });
bind("btnBreakOut", "click", function(){ openSelfie("break_out"); });
bind("btnBreakIn", "click", function(){ openSelfie("break_in"); });
bind("btnCloseSelfie", "click", closeSelfie);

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
bind("btnSnap", "click", function(){
  var v=$("camVideo"); if(!v.videoWidth){ $("selfieMsg").innerHTML='<div class="notice notice-warn">Kamera belum siap. Tunggu sebentar, atau pakai pilihan file di atas.</div>'; return; }
  var c=$("workCanvas"); var scale=Math.min(1, 640/v.videoWidth); c.width=Math.round(v.videoWidth*scale); c.height=Math.round(v.videoHeight*scale);
  c.getContext("2d").drawImage(v,0,0,c.width,c.height); setSelfieFromCanvas(c);
});
bind("btnRetake", "click", function(){ state.selfieBlob=null; $("camPreview").style.display="none"; $("camVideo").style.display="block"; $("btnRetake").classList.add("hidden"); $("btnSnap").classList.remove("hidden"); $("btnSaveSelfie").disabled=true; $("selfieMsg").innerHTML=""; });
bind("fileSelfie", "change", function(){
  var f=$("fileSelfie").files[0]; if(!f) return;
  var img=new Image(); img.onload=function(){ var c=$("workCanvas"); var scale=Math.min(1,640/img.width); c.width=Math.round(img.width*scale); c.height=Math.round(img.height*scale); c.getContext("2d").drawImage(img,0,0,c.width,c.height); URL.revokeObjectURL(img.src); setSelfieFromCanvas(c); };
  img.src=URL.createObjectURL(f);
});
bind("btnSaveSelfie", "click", async function(){
  if(!state.selfieBlob){ return; }
  var btn=$("btnSaveSelfie"); btn.disabled=true; $("selfieMsg").innerHTML='<span class="spin"></span> Menyimpan absen…';
  try{
    var action=state.selfieAction;
    var kinds={in:"masuk",out:"pulang",break_out:"istirahat-keluar",break_in:"istirahat-masuk"};
    var kind=kinds[action];
    if(!kind) throw new Error("Aksi absen tidak dikenal. Tutup lalu coba lagi.");
    var dateStr=jakartaDateStr();
    var g=state.gps; if(!g||g.err){ g=await getPosition(); state.gps=g; }
    if(g&&g.err) g=null;
    if(REQUIRE_LOCATION && (!g||g.err)) throw new Error(noLocNote());
    var blocked=gateBlocked(g); if(blocked) throw new Error(blocked);
    var path=state.user.id+"/"+kind+"-"+dateStr+"-"+Date.now()+".jpg";
    var up=await sb.storage.from("selfie").upload(path, state.selfieBlob, {contentType:"image/jpeg", upsert:false});
    if(up.error) throw new Error("Foto gagal disimpan: "+up.error.message+" — coba lagi.");
    var lat=g?g.lat:null, lng=g?g.lng:null, acc=g?g.acc:null;
    if(action==="in"){
      var rin=await sb.rpc("clock_in",{p_photo_path:path,p_lat:lat,p_lng:lng,p_acc:acc});
      if(rin.error) throw new Error((rin.error&&rin.error.message)||"Simpan absen masuk gagal: coba lagi.");
      var rowIn=rin.data;
      var dIn=rowIn&&rowIn.clock_in_distance_m;
      var gIn=g||state.gps;
      var inOfficeName=(gIn&&gIn.officeName)||(currentOffice().name||"kantor");
      var inOutside=gIn&&gIn.outside===true;
      var gpsTxtIn=(dIn!=null)?(" | "+dIn+" m dari "+inOfficeName+(inOutside?" (di luar lokasi)":"")):" | tanpa lokasi";
      toast("Absen masuk tersimpan pukul "+jakartaTimeStr(rowIn&&rowIn.clock_in)+" WIB."+gpsTxtIn);
    }else if(action==="out"){
      var rout=await sb.rpc("clock_out",{p_photo_path:path,p_lat:lat,p_lng:lng,p_acc:acc});
      if(rout.error) throw new Error((rout.error&&rout.error.message)||"Simpan absen pulang gagal: coba lagi.");
      var rowOut=rout.data;
      var dOut=rowOut&&rowOut.clock_out_distance_m;
      var gOut=g||state.gps;
      var outOfficeName=(gOut&&gOut.officeName)||(currentOffice().name||"kantor");
      var outOutside=gOut&&gOut.outside===true;
      var gpsTxtOut=(dOut!=null)?(" | "+dOut+" m dari "+outOfficeName+(outOutside?" (di luar lokasi)":"")):" | tanpa lokasi";
      toast("Absen pulang tersimpan. Total "+fmtHours(rowOut&&rowOut.total_hours)+"."+gpsTxtOut);
    }else if(action==="break_out"){
      var rbOut=await sb.rpc("break_out",{p_photo_path:path,p_lat:lat,p_lng:lng,p_acc:acc});
      if(rbOut.error) throw new Error((rbOut.error&&rbOut.error.message)||"Simpan istirahat keluar gagal: coba lagi.");
      var rowBO=rbOut.data;
      var dBO=rowBO&&rowBO.istirahat_keluar_distance_m;
      var gBO=g||state.gps;
      var boOfficeName=(gBO&&gBO.officeName)||(currentOffice().name||"kantor");
      var boOutside=gBO&&gBO.outside===true;
      var gpsTxtBO=(dBO!=null)?(" | "+dBO+" m dari "+boOfficeName+(boOutside?" (di luar lokasi)":"")):" | tanpa lokasi";
      toast("Istirahat keluar tersimpan pukul "+jakartaTimeStr(rowBO&&rowBO.istirahat_keluar)+" WIB."+gpsTxtBO);
    }else{
      var rbIn=await sb.rpc("break_in",{p_photo_path:path,p_lat:lat,p_lng:lng,p_acc:acc});
      if(rbIn.error) throw new Error((rbIn.error&&rbIn.error.message)||"Simpan istirahat masuk gagal: coba lagi.");
      var rowBI=rbIn.data;
      var dBI=rowBI&&rowBI.istirahat_masuk_distance_m;
      var gBI=g||state.gps;
      var biOfficeName=(gBI&&gBI.officeName)||(currentOffice().name||"kantor");
      var biOutside=gBI&&gBI.outside===true;
      var gpsTxtBI=(dBI!=null)?(" | "+dBI+" m dari "+biOfficeName+(biOutside?" (di luar lokasi)":"")):" | tanpa lokasi";
      toast("Istirahat masuk tersimpan pukul "+jakartaTimeStr(rowBI&&rowBI.istirahat_masuk)+" WIB."+gpsTxtBI);
    }
    closeSelfie(); await loadToday();
  }catch(err){ $("selfieMsg").innerHTML='<div class="notice notice-danger">'+esc(err.message||String(err))+'</div>'; btn.disabled=false; }
});

/* ---- Init ---- */
(async function init(){
  setActiveNav();
  bindAttachmentPreview("leavePhoto","leavePhotoMsg");
  bindAttachmentPreview("corrPhoto","corrPhotoMsg");
  tickClock();
  if('serviceWorker' in navigator){ navigator.serviceWorker.register('/sw.js').catch(function(e){ console.warn('SW gagal:', e); }); }
  if(!$("authView")) return;
  if(!sb){ showAuth(); showAuthError("Aplikasi gagal dimuat. Periksa koneksi internet lalu muat ulang halaman."); return; }
  try{
    var s=await sb.auth.getSession();
    if(s.data && s.data.session){ await handleSession(s.data.session); return; }
  }catch(e){ console.warn(e); }
  showAuth();
  sb.auth.onAuthStateChange(function(event, session){ if(event==="SIGNED_IN" && session && (!state.user || state.user.id!==session.user.id)){ handleSession(session); } });
})();