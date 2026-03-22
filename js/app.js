// ====================================================
//  GB BARBERÍA v3 — app.js
//  Firebase Firestore + Notificaciones + Admin completo
// ====================================================

// ── CONSTANTES BASE ───────────────────────────────────
const DAY_NAMES   = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];
const MONTH_SHORT = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
const MONTH_FULL  = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];

// ── CONFIG POR DEFECTO ────────────────────────────────
const DEFAULT_CONFIG = {
  horarios: [
    '09:00','09:30','10:00','10:30','11:00','11:30','12:00','12:30',
    '14:00','14:30','15:00','15:30','16:00','16:30','17:00','17:30','18:00','18:30','19:00'
  ],
  dias: {
    0: { abierto: false, desc: 'Cerrado' },
    1: { abierto: true,  desc: '9:00–12:30 · 14:00–19:00' },
    2: { abierto: true,  desc: '9:00–12:30 · 14:00–19:00' },
    3: { abierto: true,  desc: '9:00–12:30 · 14:00–19:00' },
    4: { abierto: true,  desc: '9:00–12:30 · 14:00–19:00' },
    5: { abierto: true,  desc: '9:00–12:30 · 14:00–19:00' },
    6: { abierto: true,  desc: '9:00–12:30 · 15:00–19:00' }
  },
  servicios: [
    { id: 'corte',  nom: 'Corte de pelo',  precio: '$8.000',  dur: '30 min' },
    { id: 'cbar',   nom: 'Corte + Barba',  precio: '$12.000', dur: '1 h'    },
    { id: 'barba',  nom: 'Barba',          precio: '$5.000',  dur: '20 min' },
    { id: 'diseno', nom: 'Diseño barba',   precio: '$6.000',  dur: '30 min' },
    { id: 'ninos',  nom: 'Corte niños',    precio: '$7.000',  dur: '30 min' }
  ],
  adminPass: 'gb2024',
  waNumero:  '5493364022033'
};

// ── ESTADO GLOBAL ─────────────────────────────────────
let gbConfig    = {};
let turnos      = [];        // cache local de turnos del día en vista
let db          = null;      // Firestore instance (null = modo localStorage)
let usingCloud  = false;
let selFecha    = hoy();
let selSrv      = null;
let selHora     = null;
let currentStep = 1;
let lastTurno   = null;
let unsubscribe = null;      // listener de Firestore para el día admin

// ── UTILS ─────────────────────────────────────────────
function hoy() { return new Date().toISOString().split('T')[0]; }
function esc(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function fmt(s) {
  if (!s) return '';
  const d = new Date(s + 'T12:00:00');
  return `${DAY_NAMES[d.getDay()]} ${d.getDate()} de ${MONTH_FULL[d.getMonth()]}`;
}
function doff(base, n) {
  const d = new Date(base + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().split('T')[0];
}
function genPIN() {
  const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({length:4}, () => c[Math.floor(Math.random()*c.length)]).join('');
}
function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  document.getElementById('toast-cnt').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}
function $id(id) { return document.getElementById(id); }

// ── PERSISTENCIA LOCAL (fallback sin Firebase) ────────
function loadLocal() {
  try { return JSON.parse(localStorage.getItem('gb_turnos') || '[]'); } catch { return []; }
}
function saveLocal(arr) { localStorage.setItem('gb_turnos', JSON.stringify(arr)); }
function loadConfig() {
  try {
    const c = JSON.parse(localStorage.getItem('gb_config'));
    if (c && c.dias) return c;
  } catch {}
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
}
function saveConfig(cfg) { localStorage.setItem('gb_config', JSON.stringify(cfg)); }

// ── FIREBASE ──────────────────────────────────────────
async function tryInitFirebase() {
  const savedFb = localStorage.getItem('gb_firebase_config');
  if (!savedFb) return false;
  let fbCfg;
  try { fbCfg = JSON.parse(savedFb); } catch { return false; }
  if (!fbCfg.apiKey || !fbCfg.projectId) return false;

  try {
    const { initializeApp, getApps } = await import('https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js');
    const { getFirestore, collection, doc, setDoc, getDoc, query, where, onSnapshot, updateDoc, deleteDoc, getDocs } =
      await import('https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js');

    const app = getApps().length ? getApps()[0] : initializeApp(fbCfg);
    db = getFirestore(app);

    // Guardar helpers globalmente
    window._fb = { collection, doc, setDoc, getDoc, query, where, onSnapshot, updateDoc, deleteDoc, getDocs };

    // Leer config desde Firestore
    const cfgSnap = await getDoc(doc(db, 'config', 'main'));
    if (cfgSnap.exists()) {
      gbConfig = cfgSnap.data();
      saveConfig(gbConfig);
    } else {
      // Primera vez: subir config por defecto
      await setDoc(doc(db, 'config', 'main'), gbConfig);
    }

    usingCloud = true;
    updateFirebaseBadge(true);
    return true;
  } catch (e) {
    console.warn('Firebase init failed:', e);
    updateFirebaseBadge(false);
    return false;
  }
}

function updateFirebaseBadge(connected) {
  const b = $id('firebase-badge');
  if (!b) return;
  if (connected) {
    b.textContent = '● Firebase conectado';
    b.className = 'firebase-badge connected';
  } else {
    b.textContent = '● Modo local (sin nube)';
    b.className = 'firebase-badge local';
  }
  const ss = $id('setup-status');
  if (ss) {
    ss.textContent = connected ? '✓ Conectado correctamente a Firebase' : '— Sin conexión. Usando almacenamiento local.';
    ss.className = 'setup-status ' + (connected ? 'ok' : 'err');
  }
}

// ── TURNO: LEER PARA UN DÍA ───────────────────────────
async function getTurnosDelDia(fecha) {
  if (usingCloud && db) {
    const { collection, query, where, getDocs } = window._fb;
    const q = query(collection(db, 'turnos'), where('fecha','==',fecha), where('estado','!=','cancelado'));
    const snap = await getDocs(q);
    return snap.docs.map(d => ({id: d.id, ...d.data()}));
  } else {
    return loadLocal().filter(t => t.fecha === fecha && t.estado !== 'cancelado');
  }
}

// ── TURNO: GUARDAR ────────────────────────────────────
async function guardarTurno(turno) {
  if (usingCloud && db) {
    const { doc, setDoc } = window._fb;
    await setDoc(doc(db, 'turnos', String(turno.id)), turno);
  } else {
    const arr = loadLocal();
    arr.push(turno);
    saveLocal(arr);
  }
}

// ── TURNO: ACTUALIZAR ESTADO ──────────────────────────
async function actualizarEstadoTurno(id, estado) {
  if (usingCloud && db) {
    const { doc, updateDoc } = window._fb;
    await updateDoc(doc(db, 'turnos', String(id)), { estado });
  } else {
    const arr = loadLocal();
    const t = arr.find(x => String(x.id) === String(id));
    if (t) { t.estado = estado; saveLocal(arr); }
  }
}

// ── TURNO: BUSCAR POR PIN ─────────────────────────────
async function buscarTurnoPorPin(pin) {
  if (usingCloud && db) {
    const { collection, query, where, getDocs } = window._fb;
    const q = query(collection(db, 'turnos'), where('pin','==',pin), where('estado','!=','cancelado'));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const d = snap.docs[0];
    return {id: d.id, ...d.data()};
  } else {
    const arr = loadLocal();
    const t = arr.find(x => x.pin === pin && x.fecha >= hoy() && x.estado !== 'cancelado');
    return t || null;
  }
}

// ── CONFIG: GUARDAR EN CLOUD ──────────────────────────
async function guardarConfig(cfg) {
  saveConfig(cfg);
  if (usingCloud && db) {
    try {
      const { doc, setDoc } = window._fb;
      await setDoc(doc(db, 'config', 'main'), cfg);
    } catch(e) { console.warn('Config cloud save failed:', e); }
  }
}

// ── LANDING ───────────────────────────────────────────
function enterApp() {
  const landing = $id("landing");
  const stepBar = $id("step-bar");
  const appWrapper = document.querySelector(".app-wrapper");
  landing.classList.add("landing-exit");
  setTimeout(() => {
    landing.style.display = "none";
    stepBar.style.display = "flex";
    appWrapper.style.display = "block";
  }, 380);
}

// ── LANDING ───────────────────────────────────────────
function enterApp() {
  const landing = document.getElementById("landing");
  const stepBar = document.getElementById("step-bar");
  const appWrapper = document.querySelector(".app-wrapper");
  landing.classList.add("landing-exit");
  setTimeout(() => {
    landing.style.display = "none";
    stepBar.style.display = "flex";
    appWrapper.style.display = "block";
  }, 380);
}

function exitApp() {
  const landing = document.getElementById("landing");
  const stepBar = document.getElementById("step-bar");
  const appWrapper = document.querySelector(".app-wrapper");
  landing.style.display = "flex";
  setTimeout(() => {
    landing.classList.remove("landing-exit");
    stepBar.style.display = "none";
    appWrapper.style.display = "none";
  }, 10);
  // Restablecer valores
  selSrv = null; selHora = null; selFecha = hoy();
  renderServices(); renderDates();
}

// ── INIT ──────────────────────────────────────────────
async function initApp() {
  gbConfig = loadConfig();
  selSrv = null; selHora = null; selFecha = hoy(); currentStep = 1;

  if (document.getElementById('b-nombre')) document.getElementById('b-nombre').value = localStorage.getItem('gb_user_nom') || '';
  if (document.getElementById('b-tel')) document.getElementById('b-tel').value = localStorage.getItem('gb_user_tel') || '';

  // Intentar Firebase en segundo plano
  tryInitFirebase().then(ok => {
    if (ok) { renderServices(); }
  });

  // Status badge
  const dToday = new Date(hoy() + 'T12:00:00').getDay();
  const isOpen = gbConfig.dias[dToday]?.abierto ?? false;
  $id('status-txt').textContent = isOpen ? 'Atendiendo hoy' : 'Cerrado hoy';
  $id('status-dot').style.background = isOpen ? 'var(--green)' : 'var(--red)';

  // Reset steps
  document.querySelectorAll('.flow-step').forEach((s,i) => s.classList.toggle('active', i===0));
  document.querySelectorAll('.step-item').forEach((item,i) => {
    item.classList.remove('active','done');
    if (i===0) item.classList.add('active');
  });
  document.querySelectorAll('.step-line').forEach(l => l.classList.remove('done'));

  renderServices();
  renderDates();
  checkNotifPermission();
}

// ── STEP FLOW ─────────────────────────────────────────
async function goToStep(n) {
  if (n > currentStep) {
    if (n >= 2 && !selSrv)  { toast('Elegí un servicio para continuar.', 'err'); return; }
    if (n >= 3 && !selFecha){ toast('Elegí una fecha.', 'err'); return; }
    if (n >= 4 && !selHora) { toast('Elegí un horario.', 'err'); return; }
  }
  currentStep = n;
  window.scrollTo({ top: 0, behavior: 'smooth' });

  document.querySelectorAll('.flow-step').forEach(s => s.classList.remove('active'));
  $id(`step-${n}`)?.classList.add('active');

  document.querySelectorAll('.step-item').forEach(item => {
    const s = parseInt(item.dataset.step);
    item.classList.remove('active','done');
    if (s === n) item.classList.add('active');
    else if (s < n) item.classList.add('done');
  });
  document.querySelectorAll('.step-line').forEach((line, i) => line.classList.toggle('done', i < n-1));

  if (n === 3) {
    $id('step3-label').textContent = fmt(selFecha);
    await renderSlots();
  }
  if (n === 4) renderBookingSummary();
}

// ── SERVICES ──────────────────────────────────────────
function renderServices() {
  const grid = $id('srv-grid');
  const loading = $id('srv-loading');
  if (!grid) return;
  loading.style.display = 'none';
  grid.style.display = 'grid';
  grid.innerHTML = gbConfig.servicios.map(s => `
    <div class="srv-item${selSrv?.id === s.id ? ' sel' : ''}" onclick="pickSrv('${esc(s.id)}')">
      <div class="srv-check">
        <svg width="11" height="11" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
      </div>
      <div class="srv-dur">${esc(s.dur || '')}</div>
      <div class="sn">${esc(s.nom)}</div>
      <div class="sp">${esc(s.precio)}</div>
    </div>`).join('');
  const btn = $id('btn-s1');
  if (btn) btn.disabled = !selSrv;
}

function pickSrv(id) {
  selSrv = gbConfig.servicios.find(s => s.id === id) || null;
  renderServices();
}

// ── DATES ─────────────────────────────────────────────
function renderDates() {
  let html = '';
  for (let i = 0; i < 14; i++) {
    const f    = doff(hoy(), i);
    const d    = new Date(f + 'T12:00:00');
    const open = gbConfig.dias[d.getDay()]?.abierto ?? false;
    const sel  = f === selFecha;
    html += `<div class="day-chip${sel?' sel':''}${!open?' disabled':''}${f===hoy()?' today':''}"
      onclick="${open?`pickDate('${f}')`:''}" >
      <div class="dn">${DAY_NAMES[d.getDay()]}</div>
      <div class="dd">${d.getDate()}</div>
      <div class="dm">${MONTH_SHORT[d.getMonth()]}</div>
    </div>`;
  }
  $id('date-picker-ui').innerHTML = html;
}

function pickDate(f) {
  selFecha = f; selHora = null;
  renderDates();
}

// ── SLOTS ─────────────────────────────────────────────
async function renderSlots() {
  const grid = $id('time-grid');
  const loading = $id('slots-loading');
  grid.innerHTML = '';
  loading.style.display = 'block';
  $id('btn-s3').disabled = true;

  let ocpHoras = [];
  try {
    const ocpTurnos = await getTurnosDelDia(selFecha);
    ocpHoras = ocpTurnos.map(t => t.hora);
  } catch(e) {
    console.warn('Error fetching slots:', e);
    // Fallback a local
    ocpHoras = loadLocal().filter(t => t.fecha === selFecha && t.estado !== 'cancelado').map(t => t.hora);
  }
  loading.style.display = 'none';

  const now = new Date();
  const isToday = selFecha === hoy();
  let hasAny = false;

  const html = gbConfig.horarios.map(h => {
    const [hh, mm] = h.split(':').map(Number);
    const isPast   = isToday && (hh*60+mm) <= (now.getHours()*60+now.getMinutes());
    if (isPast) return `<div class="tslot past">${h}</div>`;
    const occ  = ocpHoras.includes(h);
    const isSel = h === selHora;
    if (!occ) hasAny = true;
    return `<div class="tslot${occ?' occ':isSel?' sel':''}" onclick="${occ?'':`pickHora('${h}')`}">${h}</div>`;
  }).join('');

  grid.innerHTML = hasAny ? html :
    `<div class="no-slots">
      <svg width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
      Sin turnos disponibles para este día.<br>Probá con otra fecha.
    </div>`;
  $id('btn-s3').disabled = !selHora;
}

function pickHora(h) {
  selHora = h;
  document.querySelectorAll('.tslot').forEach(el => {
    el.classList.toggle('sel', el.textContent.trim().startsWith(h));
  });
  $id('btn-s3').disabled = false;
}

// ── BOOKING SUMMARY ───────────────────────────────────
function renderBookingSummary() {
  if (!selSrv) return;
  $id('booking-summary').innerHTML = `
    <div class="summary-item"><div class="summary-label">Servicio</div><div class="summary-value">${esc(selSrv.nom)}</div></div>
    <div class="summary-item"><div class="summary-label">Precio</div><div class="summary-value summary-price">${esc(selSrv.precio)}</div></div>
    <div class="summary-item"><div class="summary-label">Fecha</div><div class="summary-value">${fmt(selFecha)}</div></div>
    <div class="summary-item"><div class="summary-label">Horario</div><div class="summary-value">${selHora}hs</div></div>`;
}

// ── CONFIRMAR TURNO ───────────────────────────────────
async function confirmarTurno() {
  if (!selSrv || !selHora) { toast('Completá todos los pasos.', 'err'); return; }
  const nom = $id('b-nombre').value.trim();
  const tel = $id('b-tel').value.trim();
  const nota = $id('b-nota').value.trim();
  if (!nom) { toast('Ingresá tu nombre completo.', 'err'); $id('b-nombre').focus(); return; }
  if (!tel) { toast('Ingresá tu número de WhatsApp.', 'err'); $id('b-tel').focus(); return; }

  const btn = $id('btn-confirmar');
  btn.disabled = true;
  btn.innerHTML = '<div class="spinner" style="width:20px;height:20px;border-width:2px"></div>';

  try {
    // Re-verificar disponibilidad en tiempo real
    const ocp = await getTurnosDelDia(selFecha);
    if (ocp.find(t => t.hora === selHora)) {
      toast('Este horario acaba de ocuparse. Elegí otro.', 'err');
      await goToStep(3);
      btn.disabled = false;
      btn.innerHTML = '<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg> Reservar turno';
      return;
    }

    const pin = genPIN();
    const turno = {
      id:       String(Date.now()),
      pin,
      nombre:   nom,
      tel:      '54' + tel.replace(/\D/g,''),
      servicio: selSrv.nom,
      precio:   selSrv.precio,
      fecha:    selFecha,
      hora:     selHora,
      nota:     nota || '',
      estado:   'pendiente',
      creado:   new Date().toISOString()
    };

    await guardarTurno(turno);
    lastTurno = turno;
    localStorage.setItem('gb_user_nom', nom);
    localStorage.setItem('gb_user_tel', tel);

    // Notificación del navegador (recordatorio 24hs antes)
    if ($id('notif-toggle')?.checked) {
      scheduleNotification(turno);
    }

    // Limpiar form
    $id('b-nombre').value = '';
    $id('b-tel').value    = '';
    $id('b-nota').value   = '';

    // Mostrar PIN
    $id('success-pin-digits').innerHTML = pin.split('').map(c => `<div class="pin-char">${c}</div>`).join('');
    $id('success-summary').innerHTML = `
      <div class="ss-item"><div class="ss-label">Servicio</div><div class="ss-val">${esc(turno.servicio)}</div></div>
      <div class="ss-item"><div class="ss-label">Precio</div><div class="ss-val">${esc(turno.precio)}</div></div>
      <div class="ss-item"><div class="ss-label">Fecha</div><div class="ss-val">${fmt(turno.fecha)}</div></div>
      <div class="ss-item"><div class="ss-label">Hora</div><div class="ss-val">${turno.hora}hs</div></div>`;
    $id('success-modal').style.display = 'flex';

  } catch(e) {
    console.error(e);
    toast('Ocurrió un error. Intentá de nuevo.', 'err');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg> Reservar turno';
  }
}

function closeSuccess() {
  $id('success-modal').style.display = 'none';
  lastTurno = null;
  selSrv = null; selHora = null; selFecha = hoy();
  renderServices(); renderDates();
  goToStep(1);
}

// ── WHATSAPP ──────────────────────────────────────────
function sendWhatsApp() {
  if (!lastTurno) return;
  const t = lastTurno;
  const wa = gbConfig.waNumero || DEFAULT_CONFIG.waNumero;
  const msg = encodeURIComponent(
    `¡Hola! Acabo de reservar en GB Barbería 💈\n\n` +
    `👤 *${t.nombre}*\n` +
    `📅 ${fmt(t.fecha)} a las *${t.hora}hs*\n` +
    `✂️ ${t.servicio} — ${t.precio}\n` +
    (t.nota ? `📝 ${t.nota}\n` : '') +
    `\n🔐 Mi PIN: *${t.pin}*\n\n¡Nos vemos!`
  );
  window.open(`https://wa.me/${wa}?text=${msg}`, '_blank');
}

// ── CANCELACIÓN ───────────────────────────────────────
function openCancel() {
  $id('cancel-overlay').style.display = 'flex';
  setTimeout(() => $id('cancel-pin')?.focus(), 100);
}

async function cancelarConPin() {
  const pin = $id('cancel-pin').value.trim().toUpperCase();
  if (!pin || pin.length < 4) { toast('Ingresá el PIN de 4 caracteres.', 'err'); return; }
  try {
    const t = await buscarTurnoPorPin(pin);
    if (!t) { toast('PIN inválido o el turno ya no está activo.', 'err'); return; }
    await actualizarEstadoTurno(t.id, 'cancelado');
    toast(`Turno del ${fmt(t.fecha)} a las ${t.hora}hs cancelado.`, 'ok');
    $id('cancel-pin').value = '';
    $id('cancel-overlay').style.display = 'none';
  } catch(e) {
    toast('Error al cancelar. Intentá de nuevo.', 'err');
  }
}

// ── NOTIFICACIONES DEL NAVEGADOR ──────────────────────
function checkNotifPermission() {
  const opt = $id('notif-opt');
  if (!opt) return;
  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    opt.style.display = 'none';
  }
}

async function scheduleNotification(turno) {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'default') {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return;
  }
  if (Notification.permission !== 'granted') return;

  // Guardar en localStorage para mostrar al volver al sitio
  const notifs = JSON.parse(localStorage.getItem('gb_notifs') || '[]');
  const turnoDate = new Date(`${turno.fecha}T${turno.hora}:00`);
  const notifTime = turnoDate.getTime() - 24 * 60 * 60 * 1000; // 24hs antes
  notifs.push({ turnoId: turno.id, notifTime, turno });
  localStorage.setItem('gb_notifs', JSON.stringify(notifs));

  // Si el recordatorio es en menos de 30 min (para testing), mostrarlo ya
  const ahora = Date.now();
  if (notifTime - ahora < 30 * 60 * 1000 && notifTime > ahora) {
    setTimeout(() => {
      new Notification('💈 GB Barbería — Recordatorio', {
        body: `Tu turno de ${turno.servicio} mañana a las ${turno.hora}hs`,
        icon: '/favicon.ico'
      });
    }, Math.max(0, notifTime - ahora));
  }
}

function checkPendingNotifications() {
  if (Notification.permission !== 'granted') return;
  const notifs = JSON.parse(localStorage.getItem('gb_notifs') || '[]');
  const ahora  = Date.now();
  const restantes = notifs.filter(n => {
    if (n.notifTime <= ahora && ahora - n.notifTime < 60 * 60 * 1000) {
      new Notification('💈 GB Barbería — Recordatorio', {
        body: `Tu turno de ${n.turno.servicio} mañana a las ${n.turno.hora}hs`,
        icon: '/favicon.ico'
      });
      return false;
    }
    return n.notifTime > ahora;
  });
  localStorage.setItem('gb_notifs', JSON.stringify(restantes));
}

// ── ADMIN: AUTH ───────────────────────────────────────
function openAdmin() {
  $id('admin-overlay').style.display = 'flex';
  $id('admin-login').style.display   = 'block';
  $id('admin-panel').style.display   = 'none';
  setTimeout(() => $id('pwd-inp')?.focus(), 80);
}

function checkAdmin() {
  const val = $id('pwd-inp').value;
  const pass = gbConfig.adminPass || DEFAULT_CONFIG.adminPass;
  if (val === pass) {
    $id('pwd-inp').value = '';
    $id('admin-login').style.display = 'none';
    $id('admin-panel').style.display = 'block';
    $id('adm-date').value = hoy();
    updateFirebaseBadge(usingCloud);
    setAdminTab('agenda');
    loadSetupValues();
  } else {
    toast('Contraseña incorrecta.', 'err');
    $id('pwd-inp').value = '';
  }
}

function closeAdmin() {
  if (unsubscribe) { unsubscribe(); unsubscribe = null; }
  $id('admin-overlay').style.display = 'none';
  initApp();
}

function closeOverlay(id) { $id(id).style.display = 'none'; }

// ── ADMIN: TABS ───────────────────────────────────────
function setAdminTab(t) {
  ['agenda','servicios','horarios','setup'].forEach(k => {
    $id('tab-' + k)?.classList.toggle('active', k === t);
    $id('sec-' + k)?.classList.toggle('active', k === t);
  });
  if (t === 'agenda')    renderAdminAgenda($id('adm-date')?.value || hoy());
  if (t === 'servicios') renderAdminServicios();
  if (t === 'horarios')  renderAdminHorarios();
}

function shiftAdminDate(delta) {
  const cur = $id('adm-date').value || hoy();
  $id('adm-date').value = doff(cur, delta);
  renderAdminAgenda($id('adm-date').value);
}

// ── ADMIN: AGENDA (con listener en tiempo real) ────────
async function renderAdminAgenda(fecha) {
  if (!fecha) fecha = hoy();
  if (unsubscribe) { unsubscribe(); unsubscribe = null; }

  // Intentar listener en tiempo real con Firebase
  if (usingCloud && db) {
    const { collection, query, where, onSnapshot } = window._fb;
    const q = query(collection(db, 'turnos'), where('fecha','==',fecha));
    unsubscribe = onSnapshot(q, snap => {
      const arr = snap.docs.map(d => ({id: d.id, ...d.data()}))
        .filter(t => t.estado !== 'cancelado')
        .sort((a,b) => a.hora.localeCompare(b.hora));
      paintAgenda(arr);
    });
  } else {
    // Fallback local
    const arr = loadLocal().filter(t => t.fecha === fecha && t.estado !== 'cancelado')
      .sort((a,b) => a.hora.localeCompare(b.hora));
    paintAgenda(arr);
  }
}

function paintAgenda(arr) {
  window.currentDayArr = arr;
  const atendidos  = arr.filter(t => t.estado === 'atendido').length;
  const pendientes = arr.filter(t => t.estado === 'pendiente').length;
  const ingresos   = arr.filter(t => t.estado === 'atendido').reduce((sum, t) => sum + Number(t.precio.replace(/\D/g, '')), 0);

  $id('adm-stats').innerHTML = `
    <div class="stat-chip">
      <div class="stat-num" style="color:var(--text)">${arr.length}</div>
      <div class="stat-lbl">Turnos</div>
    </div>
    <div class="stat-chip">
      <div class="stat-num" style="color:var(--green)">${atendidos}</div>
      <div class="stat-lbl">Atendidos</div>
    </div>
    <div class="stat-chip">
      <div class="stat-num">${pendientes}</div>
      <div class="stat-lbl">Pendientes</div>
    </div>
    <div class="stat-chip">
      <div class="stat-num" style="color:var(--gold)">$${ingresos.toLocaleString('es-AR')}</div>
      <div class="stat-lbl">Ganancia</div>
    </div>`;

  const htmlList = arr.length ? arr.map(t => `
    <div class="tc">
      <div class="tc-time">${t.hora}</div>
      <div class="tc-info">
        <strong>${esc(t.nombre)}</strong>
        <div class="tc-srv">${esc(t.servicio)} · ${esc(t.precio)}</div>
        <div class="tc-meta">
          ${t.tel ? `<a href="https://wa.me/${t.tel.replace(/\D/g,'')}" target="_blank" style="color:var(--text);text-decoration:none;font-weight:600;">📱 ${esc(t.tel)}</a>` : ''}
          <span class="tc-badge ${t.estado}">${t.estado}</span>
          <span>PIN: ${t.pin}</span>
          ${t.nota ? `<span>📝 ${esc(t.nota)}</span>` : ''}
        </div>
      </div>
      <div class="tc-acts">
        ${t.estado === 'pendiente' ? `<button class="btn-mark-done" onclick="admMarkDone('${t.id}')">✔ Atendido</button>` : ''}
        <button class="btn-del" onclick="admCancel('${t.id}')">✖ Cancelar</button>
      </div>
    </div>`).join('') :
    `<div style="padding:32px;text-align:center;color:var(--text-2)">
      <div style="font-size:32px;margin-bottom:8px">📅</div>
      No hay turnos para este día.
    </div>`;
    
  const btnWA = arr.length ? `
    <button class="btn-wa" style="margin-top: 14px; background: #25D366; color: #000; font-family: var(--font);" onclick="sendDailySummary()">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" style="margin-right:8px;"><path d="M12 2.163..."/> <!-- Fallback simple -->
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg> 
      Enviar resumen a mi WhatsApp
    </button>
  ` : '';

  $id('adm-agenda-list').innerHTML = htmlList + btnWA;
}

function sendDailySummary() {
  const fecha = $id('adm-date').value || hoy();
  const list = window.currentDayArr || [];
  if (!list.length) return;
  
  let msg = `📅 *Resumen de Turnos - ${fmt(fecha)}*\n\n`;
  let ingresos = 0;
  
  list.forEach(t => {
    let stat = t.estado === 'atendido' ? '✅' : t.estado === 'pendiente' ? '⏳' : '✖️';
    msg += `${stat} ${t.hora}hs | ${t.nombre}\n      ✂️ ${t.servicio} (${t.precio})\n\n`;
    if (t.estado === 'atendido') ingresos += Number(t.precio.replace(/\\D/g, ''));
  });
  
  msg += `💰 *Ganancia total del día:* $${ingresos.toLocaleString('es-AR')}`;
  
  const wa = gbConfig.waNumero || DEFAULT_CONFIG.waNumero;
  window.open(`https://wa.me/${wa}?text=${encodeURIComponent(msg)}`, '_blank');
}

async function admMarkDone(id) {
  try {
    await actualizarEstadoTurno(id, 'atendido');
    if (!usingCloud) renderAdminAgenda($id('adm-date').value);
    toast('Turno marcado como atendido.', 'ok');
  } catch(e) { toast('Error al actualizar.', 'err'); }
}

async function admCancel(id) {
  if (!confirm('¿Cancelar este turno?')) return;
  try {
    await actualizarEstadoTurno(id, 'cancelado');
    if (!usingCloud) renderAdminAgenda($id('adm-date').value);
    toast('Turno cancelado.', 'ok');
  } catch(e) { toast('Error al cancelar.', 'err'); }
}

// ── ADMIN: SERVICIOS ──────────────────────────────────
function renderAdminServicios() {
  $id('adm-srv-list').innerHTML = gbConfig.servicios.map((s, i) => `
    <div class="conf-row">
      <input type="text" class="glass-input" value="${esc(s.nom)}"
        onchange="gbConfig.servicios[${i}].nom=this.value;guardarConfig(gbConfig)" style="flex:1"/>
      <input type="text" class="glass-input" value="${esc(s.precio)}"
        onchange="gbConfig.servicios[${i}].precio=this.value;guardarConfig(gbConfig)" style="width:105px"/>
      <input type="text" class="glass-input" value="${esc(s.dur||'')}"
        onchange="gbConfig.servicios[${i}].dur=this.value;guardarConfig(gbConfig)" style="width:85px" placeholder="30 min"/>
      <button class="btn-save" style="background:var(--red);color:#fff" onclick="delSrv(${i})">✕</button>
    </div>`).join('');
}

async function addSrv() {
  const nom = $id('n-srv-nom').value.trim();
  const pre = $id('n-srv-pre').value.trim();
  const dur = $id('n-srv-dur').value.trim() || '30 min';
  if (!nom || !pre) { toast('Completá nombre y precio.', 'err'); return; }
  gbConfig.servicios.push({ id: 's'+Date.now(), nom, precio: pre, dur });
  await guardarConfig(gbConfig);
  renderAdminServicios();
  $id('n-srv-nom').value = ''; $id('n-srv-pre').value = ''; $id('n-srv-dur').value = '';
  toast('Servicio agregado.', 'ok');
}

async function delSrv(idx) {
  if (!confirm('¿Eliminar este servicio?')) return;
  gbConfig.servicios.splice(idx, 1);
  await guardarConfig(gbConfig);
  renderAdminServicios();
}

// ── ADMIN: HORARIOS ───────────────────────────────────
function renderAdminHorarios() {
  const dnames = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];
  $id('adm-dias-list').innerHTML = Array.from({length:7}, (_,i) => {
    const d = gbConfig.dias[i];
    return `<div class="conf-row" style="background:var(--s2);border:1px solid var(--border);border-radius:10px;padding:10px 14px;margin-bottom:8px">
      <label style="min-width:65px;font-weight:600;display:flex;align-items:center;gap:8px;cursor:pointer">
        <input type="checkbox" style="width:16px;height:16px;accent-color:var(--gold)"
          ${d.abierto ? 'checked' : ''} onchange="gbConfig.dias[${i}].abierto=this.checked;guardarConfig(gbConfig)"/>
        ${dnames[i]}
      </label>
      <input type="text" class="glass-input" value="${esc(d.desc)}"
        onchange="gbConfig.dias[${i}].desc=this.value" placeholder="Ej: 9:00–18:00" style="flex:1;font-size:13px"/>
    </div>`;
  }).join('');
  $id('adm-horarios-text').value = gbConfig.horarios.join(', ');
}

async function saveAdminHorarios() {
  const arr = $id('adm-horarios-text').value.split(',').map(s=>s.trim()).filter(Boolean);
  if (arr.length) gbConfig.horarios = arr;
  await guardarConfig(gbConfig);
  toast('Horarios guardados.', 'ok');
}

// ── ADMIN: SETUP ──────────────────────────────────────
function loadSetupValues() {
  const saved = localStorage.getItem('gb_firebase_config');
  if (saved) {
    try {
      const c = JSON.parse(saved);
      if ($id('fb-apiKey'))     $id('fb-apiKey').value     = c.apiKey     || '';
      if ($id('fb-authDomain')) $id('fb-authDomain').value = c.authDomain || '';
      if ($id('fb-projectId'))  $id('fb-projectId').value  = c.projectId  || '';
      if ($id('fb-appId'))      $id('fb-appId').value      = c.appId      || '';
    } catch {}
  }
  if ($id('wa-numero')) $id('wa-numero').value = gbConfig.waNumero || DEFAULT_CONFIG.waNumero;
}

async function saveFirebaseConfig() {
  const cfg = {
    apiKey:     $id('fb-apiKey').value.trim(),
    authDomain: $id('fb-authDomain').value.trim(),
    projectId:  $id('fb-projectId').value.trim(),
    appId:      $id('fb-appId').value.trim(),
    storageBucket: $id('fb-projectId').value.trim() + '.appspot.com',
    messagingSenderId: ''
  };
  if (!cfg.apiKey || !cfg.projectId) { toast('Completá API Key y Project ID como mínimo.', 'err'); return; }
  localStorage.setItem('gb_firebase_config', JSON.stringify(cfg));
  toast('Configuración guardada. Reiniciando conexión...', 'ok');
  const ok = await tryInitFirebase();
  if (ok) { toast('¡Firebase conectado correctamente!', 'ok'); }
  else    { toast('No se pudo conectar. Verificá las credenciales.', 'err'); }
}

async function saveWaNumero() {
  gbConfig.waNumero = $id('wa-numero').value.trim().replace(/\D/g,'');
  await guardarConfig(gbConfig);
  toast('Número guardado.', 'ok');
}

async function saveAdminPwd() {
  const pwd = $id('new-pwd').value.trim();
  if (!pwd || pwd.length < 4) { toast('La contraseña debe tener al menos 4 caracteres.', 'err'); return; }
  gbConfig.adminPass = pwd;
  await guardarConfig(gbConfig);
  $id('new-pwd').value = '';
  toast('Contraseña actualizada.', 'ok');
}

function openFirebaseGuide() {
  $id('guide-overlay').style.display = 'flex';
}

// ── EXPONER FUNCIONES AL HTML (requerido por type="module") ──
window.goToStep          = goToStep;
window.pickSrv           = pickSrv;
window.pickDate          = pickDate;
window.pickHora          = pickHora;
window.confirmarTurno    = confirmarTurno;
window.closeSuccess      = closeSuccess;
window.sendWhatsApp      = sendWhatsApp;
window.openCancel        = openCancel;
window.cancelarConPin    = cancelarConPin;
window.openAdmin         = openAdmin;
window.checkAdmin        = checkAdmin;
window.closeAdmin        = closeAdmin;
window.closeOverlay      = closeOverlay;
window.setAdminTab       = setAdminTab;
window.shiftAdminDate    = shiftAdminDate;
window.renderAdminAgenda = renderAdminAgenda;
window.admMarkDone       = admMarkDone;
window.admCancel         = admCancel;
window.renderAdminServicios = renderAdminServicios;
window.addSrv            = addSrv;
window.delSrv            = delSrv;
window.saveAdminHorarios = saveAdminHorarios;
window.saveFirebaseConfig= saveFirebaseConfig;
window.saveWaNumero      = saveWaNumero;
window.saveAdminPwd      = saveAdminPwd;
window.openFirebaseGuide = openFirebaseGuide;
window.enterApp          = enterApp;
window.exitApp           = exitApp;
window.guardarConfig     = guardarConfig;
window.sendDailySummary  = sendDailySummary;
window.addToCalendar     = addToCalendar;

function addToCalendar() {
  if (!lastTurno) return;
  const t = lastTurno;
  const start = new Date(`${t.fecha}T${t.hora}:00`);
  const end = new Date(start.getTime() + 45 * 60000); 
  const formatTime = (d) => d.toISOString().replace(/-|:|\.\d+/g, '');
  const url = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent('Corte: ' + t.servicio + ' - GB Barbería')}&dates=${formatTime(start)}/${formatTime(end)}&details=${encodeURIComponent('Tu turno de ' + t.servicio + ' con Gastón. Guardá tu PIN si necesitás cancelar: ' + t.pin)}`;
  window.open(url, '_blank');
}

// ── BOOT ──────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  initApp();
  checkPendingNotifications();
  setInterval(checkPendingNotifications, 60 * 60 * 1000);
});
