import { auth } from "./firebase.js";
import { register, login, logout, onAuthStateChanged } from "./auth.js";
import {
  listenProfile, listenCollection, saveProfile, createItem, updateItem,
  removeItem, exportUserData, importAppointments
} from "./database.js";

const $ = (id) => document.getElementById(id);
const state = {
  user: null, profile: {}, tasks: [], appointments: [], classes: [],
  authMode: "login", page: "overview", taskDate: todayISO(),
  calendarMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  selectedDate: todayISO(), weekOffset: 0, unsubscribers: []
};

function todayISO(date = new Date()) {
  const y = date.getFullYear(), m = String(date.getMonth() + 1).padStart(2, "0"), d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function dateFromISO(value) { return value ? new Date(`${value}T00:00:00`) : new Date(); }
function formatDate(value, options = { month: "long", day: "numeric", weekday: "short" }) {
  return dateFromISO(value).toLocaleDateString("zh-TW", options);
}
function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function showToast(message) {
  const toast = $("toast"); toast.textContent = message; toast.classList.add("show");
  window.clearTimeout(showToast.timer); showToast.timer = window.setTimeout(() => toast.classList.remove("show"), 2600);
}
function setSync(text, good = true) {
  $("syncText").textContent = text;
  document.querySelector(".sync-indicator i").classList.toggle("offline", !good);
}
function stopListeners() { state.unsubscribers.forEach((fn) => fn()); state.unsubscribers = []; }

function setAuthMode(mode) {
  state.authMode = mode;
  document.querySelectorAll("[data-auth-tab]").forEach((b) => b.classList.toggle("active", b.dataset.authTab === mode));
  $("authSubmit").textContent = mode === "login" ? "登入" : "建立帳號";
  $("authPassword").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("authMessage").textContent = "";
}
document.querySelectorAll("[data-auth-tab]").forEach((b) => b.addEventListener("click", () => setAuthMode(b.dataset.authTab)));
$("authForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = $("authEmail").value, password = $("authPassword").value;
  $("authSubmit").disabled = true; $("authMessage").textContent = "處理中⋯";
  try {
    if (state.authMode === "register") await register(email, password);
    else await login(email, password);
    $("authMessage").textContent = "";
  } catch (error) { $("authMessage").textContent = authError(error); }
  finally { $("authSubmit").disabled = false; }
});
function authError(error) {
  const map = {
    "auth/email-already-in-use": "這個電子郵件已經註冊。",
    "auth/invalid-email": "電子郵件格式不正確。",
    "auth/weak-password": "密碼強度不足，請使用至少 6 個字元。",
    "auth/invalid-credential": "電子郵件或密碼不正確。",
    "auth/network-request-failed": "網路連線失敗，請稍後再試。",
    "auth/too-many-requests": "嘗試次數過多，請稍後再試。"
  };
  return map[error.code] || `發生錯誤：${error.message || error.code || "請稍後再試"}`;
}

onAuthStateChanged(auth, async (user) => {
  stopListeners();
  state.user = user;
  if (!user) {
    $("app").classList.add("hidden"); $("authScreen").classList.remove("hidden");
    setSync("尚未登入", false); return;
  }
  $("authScreen").classList.add("hidden"); $("app").classList.remove("hidden");
  $("sideEmail").textContent = user.email || "";
  setSync("同步中");
  const fail = (error) => { console.error(error); setSync("同步失敗", false); showToast("資料同步失敗，請檢查 Firestore Rules 與網路。"); };
  state.unsubscribers.push(listenProfile(user.uid, (profile) => {
    state.profile = profile || {};
    applyProfile(); renderOverview(); renderProfile();
    setSync("雲端同步中");
  }, fail));
  state.unsubscribers.push(listenCollection(user.uid, "tasks", (items) => { state.tasks = items; renderTasks(); renderOverview(); renderCalendar(); setSync("已連線"); }, fail));
  state.unsubscribers.push(listenCollection(user.uid, "appointments", (items) => { state.appointments = items; renderAppointments(); renderOverview(); renderCalendar(); setSync("已連線"); }, fail));
  state.unsubscribers.push(listenCollection(user.uid, "classes", (items) => { state.classes = items; renderSchedule(); renderOverview(); setSync("已連線"); }, fail));
});

function applyProfile() {
  const nickname = state.profile.nickname || "Moonlight";
  $("sideNickname").textContent = nickname; $("welcomeTitle").textContent = `今天也慢慢來，${nickname}。`;
  const avatarUrl = state.profile.avatarUrl || "";
  for (const id of ["sideAvatar", "profileAvatar"]) {
    const el = $(id);
    if (avatarUrl) { el.innerHTML = `<img src="${escapeHTML(avatarUrl)}" alt="使用者頭像">`; }
    else el.textContent = nickname.slice(0, 1).toUpperCase() || "M";
  }
  document.documentElement.dataset.theme = state.profile.theme || "light";
}
function renderProfile() {
  $("nicknameInput").value = state.profile.nickname || "";
  $("avatarUrlInput").value = state.profile.avatarUrl || "";
  $("themeSelect").value = state.profile.theme || "light";
  $("preferenceInput").value = state.profile.preference || "";
}
$("profileForm").addEventListener("submit", async (e) => {
  e.preventDefault(); if (!state.user) return;
  try {
    await saveProfile(state.user.uid, {
      nickname: $("nicknameInput").value.trim() || "Moonlight",
      avatarUrl: $("avatarUrlInput").value.trim(),
      theme: $("themeSelect").value,
      preference: $("preferenceInput").value.trim()
    });
    showToast("個人設定已儲存。");
  } catch (error) { console.error(error); showToast("儲存失敗，請確認資料庫權限。"); }
});
$("avatarFile").addEventListener("change", async (e) => {
  const file = e.target.files?.[0]; if (!file) return;
  if (!file.type.startsWith("image/")) return showToast("請選擇圖片檔案。");
  if (file.size > 5 * 1024 * 1024) return showToast("原始圖片請小於 5 MB。");
  try {
    const bitmap = await createImageBitmap(file);
    const edge = 256;
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const dataUrl = canvas.toDataURL("image/jpeg", 0.76);
    if (dataUrl.length > 180000) return showToast("這張圖片壓縮後仍太大，請換一張圖片。");
    $("avatarUrlInput").value = dataUrl;
    showToast("圖片已縮小並載入，請按「儲存個人設定」。");
  } catch (error) {
    console.error(error);
    showToast("無法讀取這張圖片，請換一張圖片。");
  }
  e.target.value = "";
});

function go(page) {
  state.page = page;
  document.querySelectorAll(".page").forEach((p) => p.classList.toggle("active", p.id === `page-${page}`));
  document.querySelectorAll(".nav-link[data-page]").forEach((b) => b.classList.toggle("active", b.dataset.page === page));
  const titles = { overview: "今日總覽", tasks: "每日待辦", schedule: "每週課表", appointments: "約會與行程", calendar: "完整月曆", profile: "個人設定" };
  $("pageTitle").textContent = titles[page] || "Moonlight";
  $("mobileMenuBtn").classList.toggle("active", false);
  if (page === "calendar") renderCalendar();
  if (page === "schedule") renderSchedule();
  if (page === "tasks") renderTasks();
}
document.querySelectorAll("[data-page]").forEach((b) => b.addEventListener("click", () => go(b.dataset.page)));
document.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
$("mobileMenuBtn").addEventListener("click", () => document.querySelector(".sidebar").classList.toggle("open"));
$("logoutBtn").addEventListener("click", async () => { try { await logout(); } catch (e) { showToast("登出失敗。"); } });
$("todayDate").textContent = new Date().toLocaleDateString("zh-TW", { year: "numeric", month: "long", day: "numeric", weekday: "long" });

function renderOverview() {
  const today = todayISO();
  const todaysTasks = state.tasks.filter((t) => t.date === today && !t.done).sort((a,b) => (a.time || "").localeCompare(b.time || ""));
  const upcoming = state.appointments.filter((a) => a.date >= today).sort((a,b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || ""))).slice(0, 5);
  const week = getWeekDates(new Date(), 0);
  const classes = state.classes.filter((c) => week.includes(c.date));
  $("statTasks").textContent = todaysTasks.length;
  $("statAppointments").textContent = state.appointments.filter((a) => a.date >= today).length;
  $("statClasses").textContent = classes.length;
  $("overviewTasks").classList.toggle("empty-state", !todaysTasks.length);
  $("overviewTasks").innerHTML = todaysTasks.length ? todaysTasks.slice(0, 5).map(taskRow).join("") : "今天沒有待完成事項，記得享受空白時間。";
  $("overviewAppointments").classList.toggle("empty-state", !upcoming.length);
  $("overviewAppointments").innerHTML = upcoming.length ? upcoming.map((a) => `<div class="list-item"><div class="item-date">${escapeHTML(formatDate(a.date, { month:"numeric", day:"numeric" }))}</div><div class="item-main"><strong>${escapeHTML(a.title)}</strong><small>${escapeHTML(a.time || "時間未定")} ${a.location ? "・" + escapeHTML(a.location) : ""}</small></div></div>`).join("") : "目前沒有即將到來的行程。";
}
function taskRow(task) {
  return `<div class="list-item ${task.done ? "is-done" : ""}"><button class="check-button" data-toggle-task="${task.id}" aria-label="切換完成狀態">${task.done ? "✓" : ""}</button><div class="item-main"><strong>${escapeHTML(task.title)}</strong><small>${escapeHTML(task.time || "未設定時間")} ${task.note ? "・" + escapeHTML(task.note) : ""}</small></div><button class="more-button" data-edit-type="tasks" data-id="${task.id}" aria-label="編輯">⋯</button></div>`;
}
function renderTasks() {
  const filterDate = $("taskDateFilter").value || state.taskDate;
  const filter = $("taskFilter").value;
  let items = state.tasks.filter((t) => t.date === filterDate);
  if (filter === "open") items = items.filter((t) => !t.done);
  if (filter === "done") items = items.filter((t) => t.done);
  items.sort((a,b) => (a.time || "").localeCompare(b.time || ""));
  $("tasksList").classList.toggle("empty-state", !items.length);
  $("tasksList").innerHTML = items.length ? items.map(taskRow).join("") : "這一天還沒有符合條件的待辦事項。";
}
$("taskDateFilter").value = state.taskDate;
$("taskDateFilter").addEventListener("change", renderTasks);
$("taskFilter").addEventListener("change", renderTasks);
$("addTaskBtn").addEventListener("click", () => openDialog("tasks"));
document.addEventListener("click", async (e) => {
  const toggle = e.target.closest("[data-toggle-task]");
  if (toggle) {
    const item = state.tasks.find((x) => x.id === toggle.dataset.toggleTask);
    if (item) try { await updateItem(state.user.uid, "tasks", item.id, { done: !item.done }); } catch (err) { showToast("更新失敗。"); }
  }
  const edit = e.target.closest("[data-edit-type]");
  if (edit) openDialog(edit.dataset.editType, edit.dataset.id);
});

function getWeekDates(base, offset) {
  const date = new Date(base); date.setDate(date.getDate() - date.getDay() + offset * 7);
  return Array.from({ length: 7 }, (_, i) => { const d = new Date(date); d.setDate(date.getDate() + i); return todayISO(d); });
}
function renderSchedule() {
  const dates = getWeekDates(new Date(), state.weekOffset);
  $("weekLabel").textContent = `${formatDate(dates[0], { month:"long", day:"numeric" })} — ${formatDate(dates[6], { month:"long", day:"numeric", year:"numeric" })}`;
  $("scheduleGrid").innerHTML = dates.map((date, index) => {
    const items = state.classes.filter((c) => c.date === date).sort((a,b) => (a.start || "").localeCompare(b.start || ""));
    return `<div class="day-column"><div class="day-heading"><span>${["日","一","二","三","四","五","六"][index]}</span><strong>${date.slice(8)}</strong></div>${items.map((c) => `<button class="class-card" data-edit-type="classes" data-id="${c.id}"><strong>${escapeHTML(c.title)}</strong><small>${escapeHTML(c.start || "--:--")} ${c.end ? "– " + escapeHTML(c.end) : ""}</small><small>${escapeHTML(c.progress || "未開始")}</small></button>`).join("")}<button class="add-mini" data-add-class-date="${date}">＋</button></div>`;
  }).join("");
}
$("prevWeek").addEventListener("click", () => { state.weekOffset--; renderSchedule(); });
$("nextWeek").addEventListener("click", () => { state.weekOffset++; renderSchedule(); });
$("addClassBtn").addEventListener("click", () => openDialog("classes"));
$("scheduleGrid").addEventListener("click", (e) => { const b = e.target.closest("[data-add-class-date]"); if (b) openDialog("classes", null, b.dataset.addClassDate); });

function renderAppointments() {
  const filter = $("appointmentFilter").value, today = todayISO();
  let items = [...state.appointments];
  if (filter === "upcoming") items = items.filter((a) => a.date >= today);
  if (filter === "past") items = items.filter((a) => a.date < today);
  items.sort((a,b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
  $("appointmentsList").classList.toggle("empty-state", !items.length);
  $("appointmentsList").innerHTML = items.length ? items.map((a) => `<div class="list-item appointment-row"><div class="item-date">${escapeHTML(formatDate(a.date, { month:"numeric", day:"numeric" }))}</div><div class="item-main"><strong>${escapeHTML(a.title)}</strong><small>${escapeHTML(a.time || "時間未定")} ${a.location ? "・" + escapeHTML(a.location) : ""}</small>${a.note ? `<small>${escapeHTML(a.note)}</small>` : ""}</div><button class="more-button" data-edit-type="appointments" data-id="${a.id}">⋯</button></div>`).join("") : "目前沒有符合條件的行程。";
}
$("appointmentFilter").addEventListener("change", renderAppointments);
$("addAppointmentBtn").addEventListener("click", () => openDialog("appointments"));
$("calendarAddBtn").addEventListener("click", () => openDialog("appointments", null, state.selectedDate));

function renderCalendar() {
  const month = state.calendarMonth, year = month.getFullYear(), m = month.getMonth();
  $("monthTitle").textContent = month.toLocaleDateString("zh-TW", { year:"numeric", month:"long" });
  const first = new Date(year, m, 1), start = new Date(year, m, 1 - first.getDay());
  const cells = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  $("calendarDays").innerHTML = cells.map((d) => {
    const iso = todayISO(d), inMonth = d.getMonth() === m;
    const taskCount = state.tasks.filter((x) => x.date === iso).length;
    const apptCount = state.appointments.filter((x) => x.date === iso).length;
    const classCount = state.classes.filter((x) => x.date === iso).length;
    return `<button class="calendar-day ${inMonth ? "" : "outside"} ${iso === todayISO() ? "today" : ""} ${iso === state.selectedDate ? "selected" : ""}" data-select-date="${iso}"><span>${d.getDate()}</span><i class="dots">${apptCount ? '<b class="dot appt"></b>' : ""}${taskCount ? '<b class="dot task"></b>' : ""}${classCount ? '<b class="dot class"></b>' : ""}</i></button>`;
  }).join("");
  renderSelectedDate();
}
function renderSelectedDate() {
  const date = state.selectedDate;
  $("selectedDateTitle").textContent = formatDate(date, { year:"numeric", month:"long", day:"numeric", weekday:"long" });
  const items = [
    ...state.tasks.filter((x) => x.date === date).map((x) => ({ ...x, kind:"待辦" })),
    ...state.appointments.filter((x) => x.date === date).map((x) => ({ ...x, kind:"行程" })),
    ...state.classes.filter((x) => x.date === date).map((x) => ({ ...x, kind:"課程" }))
  ];
  items.sort((a,b) => (a.time || a.start || "").localeCompare(b.time || b.start || ""));
  $("selectedDateItems").classList.toggle("empty-state", !items.length);
  $("selectedDateItems").innerHTML = items.length ? items.map((x) => `<div class="list-item"><span class="kind-pill">${x.kind}</span><div class="item-main"><strong>${escapeHTML(x.title)}</strong><small>${escapeHTML(x.time || x.start || "時間未定")}</small></div>${x.kind !== "待辦" || !x.done ? `<button class="more-button" data-edit-type="${x.kind === "待辦" ? "tasks" : x.kind === "課程" ? "classes" : "appointments"}" data-id="${x.id}">⋯</button>` : ""}</div>`).join("") : "這一天還沒有安排事項。";
}
$("calendarDays").addEventListener("click", (e) => {
  const b = e.target.closest("[data-select-date]"); if (!b) return;
  state.selectedDate = b.dataset.selectDate;
  state.calendarMonth = new Date(dateFromISO(state.selectedDate).getFullYear(), dateFromISO(state.selectedDate).getMonth(), 1);
  renderCalendar();
});
$("prevMonth").addEventListener("click", () => { state.calendarMonth.setMonth(state.calendarMonth.getMonth() - 1); renderCalendar(); });
$("nextMonth").addEventListener("click", () => { state.calendarMonth.setMonth(state.calendarMonth.getMonth() + 1); renderCalendar(); });
$("todayMonth").addEventListener("click", () => { state.calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1); state.selectedDate = todayISO(); renderCalendar(); });
$("selectedDateAdd").addEventListener("click", () => openDialog("appointments", null, state.selectedDate));

const dialog = $("itemDialog");
function openDialog(type, id = null, presetDate = null) {
  const collectionName = type;
  const item = id ? ({ tasks: state.tasks, appointments: state.appointments, classes: state.classes }[type] || []).find((x) => x.id === id) : null;
  $("itemForm").reset(); $("itemId").value = id || ""; $("itemType").value = type;
  $("dialogError").textContent = ""; $("deleteItemBtn").classList.toggle("hidden", !id);
  $("taskFields").classList.toggle("hidden", type !== "tasks");
  $("appointmentFields").classList.toggle("hidden", type !== "appointments");
  $("classFields").classList.toggle("hidden", type !== "classes");
  const titles = { tasks: "待辦事項", appointments: "行程", classes: "課程" };
  $("dialogTitle").textContent = `${id ? "編輯" : "新增"}${titles[type]}`;
  $("dialogEyebrow").textContent = id ? "EDIT ITEM" : "NEW ITEM";
  $("itemTitle").value = item?.title || "";
  const date = item?.date || presetDate || todayISO();
  if (type === "tasks") { $("itemDate").value = date; $("itemTime").value = item?.time || ""; $("itemNote").value = item?.note || ""; }
  if (type === "appointments") { $("appointmentDate").value = date; $("appointmentTime").value = item?.time || ""; $("appointmentLocation").value = item?.location || ""; $("appointmentNote").value = item?.note || ""; }
  if (type === "classes") { $("classDate").value = date; $("classStart").value = item?.start || ""; $("classEnd").value = item?.end || ""; $("classLocation").value = item?.location || ""; $("classProgress").value = item?.progress || "未開始"; $("classNote").value = item?.note || ""; }
  dialog.showModal();
}
function closeDialog() { dialog.close(); }
$("closeDialog").addEventListener("click", closeDialog);
$("cancelDialog").addEventListener("click", closeDialog);
$("quickAddBtn").addEventListener("click", () => openDialog("tasks"));
$("itemForm").addEventListener("submit", async (e) => {
  e.preventDefault(); if (!state.user) return;
  const type = $("itemType").value, id = $("itemId").value;
  const title = $("itemTitle").value.trim();
  if (!title) return $("dialogError").textContent = "請輸入標題。";
  let data = { title };
  if (type === "tasks") data = { ...data, date: $("itemDate").value, time: $("itemTime").value, note: $("itemNote").value.trim(), done: false };
  if (type === "appointments") data = { ...data, date: $("appointmentDate").value, time: $("appointmentTime").value, location: $("appointmentLocation").value.trim(), note: $("appointmentNote").value.trim() };
  if (type === "classes") data = { ...data, date: $("classDate").value, start: $("classStart").value, end: $("classEnd").value, location: $("classLocation").value.trim(), progress: $("classProgress").value, note: $("classNote").value.trim() };
  if (!data.date) return $("dialogError").textContent = "請選擇日期。";
  try {
    if (id) {
      if (type === "tasks") data.done = state.tasks.find((x) => x.id === id)?.done || false;
      await updateItem(state.user.uid, type, id, data);
    } else await createItem(state.user.uid, type, data);
    closeDialog(); showToast(id ? "已更新。" : "已新增。");
  } catch (error) { console.error(error); $("dialogError").textContent = "儲存失敗，請確認 Firestore 已建立且 Rules 已發布。"; }
});
$("deleteItemBtn").addEventListener("click", async () => {
  const type = $("itemType").value, id = $("itemId").value;
  if (!id || !confirm("確定要刪除這筆資料嗎？")) return;
  try { await removeItem(state.user.uid, type, id); closeDialog(); showToast("已刪除。"); }
  catch (e) { showToast("刪除失敗。"); }
});

$("exportBtn").addEventListener("click", async () => {
  try {
    const data = await exportUserData(state.user.uid);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = `moonlight-backup-${todayISO()}.json`; a.click(); URL.revokeObjectURL(url);
    showToast("資料備份已匯出。");
  } catch (e) { showToast("匯出失敗。"); }
});
$("icsFile").addEventListener("change", async (e) => {
  const file = e.target.files?.[0]; if (!file) return;
  try {
    const text = await file.text();
    const blocks = text.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) || [];
    const parsed = blocks.map((block) => {
      const field = (name) => {
        const match = block.match(new RegExp(`(?:^|\\n)${name}(?:;[^:]*)?:(.*)`, "m"));
        return match ? match[1].replace(/\\n/g, " ").replace(/\\,/g, ",").trim() : "";
      };
      const rawDate = field("DTSTART");
      const date = rawDate.match(/^\d{8}/)?.[0];
      if (!date) return null;
      return { title: field("SUMMARY") || "匯入行程", date: `${date.slice(0,4)}-${date.slice(4,6)}-${date.slice(6,8)}`, time: rawDate.length >= 15 ? `${rawDate.slice(9,11)}:${rawDate.slice(11,13)}` : "", location: field("LOCATION"), note: field("DESCRIPTION") };
    }).filter(Boolean);
    if (!parsed.length) throw new Error("no events");
    await importAppointments(state.user.uid, parsed);
    showToast(`已匯入 ${parsed.length} 筆行程。`);
  } catch (error) { showToast("匯入失敗，請確認這是有效的 .ics 檔案。"); }
  e.target.value = "";
});

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch((e) => console.warn("Service worker registration failed", e)));
}
