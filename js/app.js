import { loadDB, saveDB } from "./storage.js";
import { SVG_MAN_WRITING, SVG_WOMAN_LENS } from "./illustrations.js";

const $ = (id) => document.getElementById(id);
const uid = () => String(Date.now()) + Math.random().toString(36).slice(2, 6);
const todayISO = () => new Date().toISOString().slice(0, 10);
const esc = (s) => String(s || "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const strip = (h) => {
  const d = document.createElement("div");
  d.innerHTML = h || "";
  return (d.textContent || "").trim();
};

let db = loadDB();
let activeFilter = "all";
let activeChip = "Todos";
let activeTagFilter = "";
let selectMode = false;
let selectedIds = new Set();
let calDate = new Date();
let selectedCalISO = todayISO();

let editingNote = null;
let edChecks = [];
let edDrawing = "";
let edImage = "";
let edAudio = "";
let edBg = "";
let edTags = [];

let mediaRecorder = null;
let audioChunks = [];

function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 2200);
}

function applyTheme() {
  document.body.classList.toggle("dark", !!db.dark);
  $("themeState").textContent = db.dark ? "On" : "Off";
}

function updateCounts() {
  const notes = db.notes;
  $("cntAll").textContent = notes.filter((n) => !n.trashed && !n.archived).length;
  $("cntRem").textContent = notes.filter((n) => !n.trashed && n.reminder).length;
  $("cntFav").textContent = notes.filter((n) => !n.trashed && n.favorite).length;
  $("cntArc").textContent = notes.filter((n) => !n.trashed && n.archived).length;
  $("cntTrash").textContent = notes.filter((n) => n.trashed).length;
}

function renderChips() {
  const visibleCats = db.categories.filter((c) => !c.hidden);
  const chips = ["Todos", ...visibleCats.map((c) => c.name)];
  if (!chips.includes(activeChip)) activeChip = "Todos";
  $("chipsBar").innerHTML = chips
    .map((name) => `<button class="chip ${activeChip === name ? "active" : ""}" data-chip="${esc(name)}">${esc(name)}</button>`)
    .join("");
  $("chipsBar").querySelectorAll(".chip").forEach((b) => {
    b.onclick = () => {
      activeChip = b.dataset.chip;
      renderNotes();
    };
  });
}

function getFilteredNotes() {
  return db.notes
    .filter((n) => {
      if (activeFilter === "trash") return !!n.trashed;
      if (n.trashed) return false;
      if (activeFilter === "archived") return !!n.archived;
      if (n.archived) return false;
      if (activeFilter === "favorite" && !n.favorite) return false;
      if (activeFilter === "reminder" && !n.reminder) return false;
      if (activeTagFilter && !(n.tags || []).includes(activeTagFilter)) return false;
      if (activeChip !== "Todos" && (n.category || "Sem categoria") !== activeChip) return false;
      return true;
    })
    .sort((a, b) => {
      if (db.sortBy === "title") return (a.title || "").localeCompare(b.title || "");
      return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0);
    });
}

function updateSelectionBar() {
  $("selectionBar").classList.toggle("open", selectMode);
  $("mainAppbar").style.display = selectMode ? "none" : "flex";
  $("selCount").textContent = `${selectedIds.size} selecionada(s)`;
}

function renderNotes() {
  renderChips();
  updateCounts();
  updateSelectionBar();

  const wrap = $("notesContainer");
  wrap.className = `notes-wrap ${db.viewMode}`;
  $("txtViewMode").textContent = db.viewMode === "grid" ? "Visão de lista" : "Visão de grade";

  const list = getFilteredNotes();
  if (!list.length) {
    wrap.className = "notes-wrap list";
    wrap.innerHTML = `
      <div class="empty-state">
        ${SVG_MAN_WRITING}
        <div class="speech-bubble">
          <span class="spark tl">✦</span><span class="spark tr">✦</span><span class="spark br">✦</span>
          Toque para adicionar sua primeira nota
        </div>
      </div>
    `;
    return;
  }

  wrap.innerHTML = list
    .map((n) => {
      const tagsHtml = (n.tags || []).map((t) => `<span class="note-tag">#${esc(t)}</span>`).join("");
      return `
        <article class="note-card ${selectedIds.has(n.id) ? "selected" : ""}" style="${n.bg ? `background:${n.bg};color:#09090b;` : ""}" data-id="${n.id}">
          ${n.image ? `<img class="note-img" src="${n.image}" alt="" />` : ""}
          <div class="note-title">${n.pinned ? "📌 " : ""}${n.locked ? "🔒 " : ""}${esc(n.title || "Sem título")}</div>
          <div class="note-snippet">${n.locked ? "Nota bloqueada" : esc(strip(n.body) || (n.checks?.length ? `${n.checks.length} itens` : ""))}</div>
          ${n.audio ? `<div class="note-audio-tag">🎙 Áudio gravado</div>` : ""}
          ${tagsHtml ? `<div class="note-tags">${tagsHtml}</div>` : ""}
          <div class="note-meta"><span>${esc(n.category || "Sem categoria")}</span><span>${esc(n.dateLabel || "")}</span></div>
        </article>
      `;
    })
    .join("");

  wrap.querySelectorAll(".note-card").forEach((card) => {
    card.onclick = () => {
      const id = card.dataset.id;
      if (selectMode) {
        selectedIds.has(id) ? selectedIds.delete(id) : selectedIds.add(id);
        renderNotes();
        return;
      }
      const n = db.notes.find((x) => x.id === id);
      if (!n) return;
      if (n.locked && prompt("Senha da nota:") !== n.pin) {
        toast("Senha incorreta");
        return;
      }
      openEditor(n);
    };
  });
}

/* Seleção múltipla */
$("selCancel").onclick = () => {
  selectMode = false;
  selectedIds.clear();
  renderNotes();
};
$("selArchive").onclick = () => {
  db.notes.forEach((n) => { if (selectedIds.has(n.id)) n.archived = true; });
  saveDB(db);
  selectMode = false;
  selectedIds.clear();
  toast("Notas arquivadas");
  renderNotes();
};
$("selDelete").onclick = () => {
  db.notes.forEach((n) => { if (selectedIds.has(n.id)) n.trashed = true; });
  saveDB(db);
  selectMode = false;
  selectedIds.clear();
  toast("Movidas para a lixeira");
  renderNotes();
};

/* Categorias manager */
function renderCategoriesModal() {
  $("catList").innerHTML = db.categories
    .map((c, idx) => `
      <div class="cat-row">
        <div>
          <strong>${esc(c.name)}</strong>
          <div style="font-size:0.72rem;color:var(--muted);">${c.hidden ? "Oculta" : "Visível"} · ${c.locked ? "Bloqueada" : "Livre"}</div>
        </div>
        <div class="cat-actions">
          <button class="mini-btn" data-up="${idx}">↑</button>
          <button class="mini-btn" data-down="${idx}">↓</button>
          <button class="mini-btn" data-hide="${idx}">${c.hidden ? "Mostrar" : "Ocultar"}</button>
          <button class="mini-btn" data-del="${idx}">✕</button>
        </div>
      </div>
    `)
    .join("");

  $("catList").querySelectorAll("[data-up]").forEach((b) => (b.onclick = () => {
    const i = Number(b.dataset.up);
    if (i <= 0) return;
    [db.categories[i - 1], db.categories[i]] = [db.categories[i], db.categories[i - 1]];
    saveDB(db);
    renderCategoriesModal();
    renderChips();
  }));
  $("catList").querySelectorAll("[data-down]").forEach((b) => (b.onclick = () => {
    const i = Number(b.dataset.down);
    if (i >= db.categories.length - 1) return;
    [db.categories[i + 1], db.categories[i]] = [db.categories[i], db.categories[i + 1]];
    saveDB(db);
    renderCategoriesModal();
    renderChips();
  }));
  $("catList").querySelectorAll("[data-hide]").forEach((b) => (b.onclick = () => {
    const c = db.categories[Number(b.dataset.hide)];
    c.hidden = !c.hidden;
    saveDB(db);
    renderCategoriesModal();
    renderNotes();
  }));
  $("catList").querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => {
    db.categories.splice(Number(b.dataset.del), 1);
    saveDB(db);
    renderCategoriesModal();
    renderNotes();
  }));
}

$("btnManageCats").onclick = () => {
  renderCategoriesModal();
  $("catModal").classList.add("open");
};
$("closeCatModal").onclick = () => $("catModal").classList.remove("open");
$("addCatBtn").onclick = () => {
  const name = $("newCatInput").value.trim();
  if (!name) return;
  if (!db.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    db.categories.push({ id: uid(), name, locked: false, hidden: false });
    saveDB(db);
    $("newCatInput").value = "";
    renderCategoriesModal();
    renderNotes();
  }
};

/* Drawer & Popover */
const openDrawer = () => { $("drawerBackdrop").classList.add("open"); $("drawer").classList.add("open"); };
const closeDrawer = () => { $("drawerBackdrop").classList.remove("open"); $("drawer").classList.remove("open"); };
$("btnMenu").onclick = openDrawer;
$("drawerBackdrop").onclick = closeDrawer;

$("drawer").querySelectorAll("[data-filter]").forEach((btn) => {
  btn.onclick = () => {
    activeFilter = btn.dataset.filter;
    activeTagFilter = "";
    if (activeFilter === "tags") {
      const tags = [...new Set(db.notes.flatMap((n) => n.tags || []))];
      const pick = prompt(tags.length ? `Etiquetas: ${tags.join(", ")}
Digite uma para filtrar (ou vazio):` : "Nenhuma etiqueta cadastrada ainda.");
      activeTagFilter = (pick || "").trim();
      activeFilter = "all";
    }
    $("drawer").querySelectorAll(".drawer-item").forEach((i) => i.classList.toggle("active", i === btn));
    closeDrawer();
    showView("viewNotes");
    renderNotes();
  };
});

$("drawerCal").onclick = () => { closeDrawer(); showView("viewCalendar"); renderCalendar(); };
$("drawerTheme").onclick = () => { db.dark = !db.dark; saveDB(db); applyTheme(); };
$("drawerBackup").onclick = () => {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `sistema-backup-${todayISO()}.json`;
  a.click();
  toast("Backup exportado");
};

$("btnMore").onclick = (e) => { e.stopPropagation(); $("homePopover").classList.toggle("open"); };
document.addEventListener("click", () => {
  $("homePopover").classList.remove("open");
  $("edMenu").classList.remove("open");
});

$("actToggleView").onclick = () => { db.viewMode = db.viewMode === "grid" ? "list" : "grid"; saveDB(db); renderNotes(); };
$("actSelectMode").onclick = () => { selectMode = true; selectedIds.clear(); renderNotes(); };
$("actSort").onclick = () => { db.sortBy = db.sortBy === "updated" ? "title" : "updated"; saveDB(db); renderNotes(); toast(`Ordenado por ${db.sortBy === "title" ? "título" : "data"}`); };
$("actSync").onclick = () => toast("Dados locais salvos no dispositivo");
$("actImport").onclick = () => $("importJsonInput").click();
$("importJsonInput").onchange = async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  try {
    const parsed = JSON.parse(await f.text());
    if (Array.isArray(parsed.notes)) {
      db = { ...db, ...parsed };
      saveDB(db);
      applyTheme();
      renderNotes();
      toast("Backup importado");
    }
  } catch { toast("Arquivo JSON inválido"); }
  e.target.value = "";
};

/* Views */
function showView(id) {
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  $(id).classList.add("active");
  $("mainAppbar").style.display = id === "viewNotes" && !selectMode ? "flex" : "none";
}
$("btnOpenCal").onclick = () => { showView("viewCalendar"); renderCalendar(); };
$("calBack").onclick = () => { showView("viewNotes"); renderNotes(); };

/* Pesquisa */
$("btnOpenSearch").onclick = () => {
  $("searchScreen").classList.add("open");
  $("searchInput").value = "";
  renderSearch("");
  $("searchInput").focus();
};
$("btnCloseSearch").onclick = () => $("searchScreen").classList.remove("open");
$("searchInput").oninput = (e) => renderSearch(e.target.value.trim().toLowerCase());

function renderSearch(q) {
  const matches = q
    ? db.notes.filter((n) => !n.trashed && ((n.title || "") + " " + strip(n.body) + " " + (n.tags || []).join(" ")).toLowerCase().includes(q))
    : [];
  if (!matches.length) {
    $("searchResults").innerHTML = `<div class="empty-state">${SVG_WOMAN_LENS}<div style="color:var(--muted);font-size:1rem;">Ainda sem notas</div></div>`;
    return;
  }
  $("searchResults").innerHTML = matches
    .map((n) => `<div class="note-card" style="margin-bottom:8px;" data-id="${n.id}"><div class="note-title">${esc(n.title || "Sem título")}</div><div class="note-snippet">${esc(strip(n.body))}</div></div>`)
    .join("");
  $("searchResults").querySelectorAll(".note-card").forEach((c) => {
    c.onclick = () => {
      $("searchScreen").classList.remove("open");
      openEditor(db.notes.find((x) => x.id === c.dataset.id));
    };
  });
}

/* Calendário */
function renderCalendar() {
  const y = calDate.getFullYear(), m = calDate.getMonth();
  $("calLabel").textContent = new Date(y, m, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  const first = new Date(y, m, 1).getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const prevDays = new Date(y, m, 0).getDate();
  const noteDates = new Set(db.notes.filter((n) => !n.trashed).map((n) => n.isoDate));

  let html = "";
  for (let i = first - 1; i >= 0; i--) html += `<button class="cal-day muted">${prevDays - i}</button>`;
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    html += `<button class="cal-day ${iso === selectedCalISO ? "selected" : ""} ${noteDates.has(iso) ? "has-note" : ""}" data-iso="${iso}">${d}</button>`;
  }
  $("calDays").innerHTML = html;
  $("calDays").querySelectorAll("[data-iso]").forEach((b) => {
    b.onclick = () => { selectedCalISO = b.dataset.iso; renderCalendar(); };
  });

  const dayNotes = db.notes.filter((n) => !n.trashed && n.isoDate === selectedCalISO);
  $("calNotes").innerHTML = dayNotes.length
    ? dayNotes.map((n) => `<div class="note-card" style="margin-top:10px;" data-open="${n.id}"><div class="note-title">${esc(n.title || "Sem título")}</div><div class="note-snippet">${esc(strip(n.body))}</div></div>`).join("")
    : `<div class="cal-empty">Nenhuma nota para esta data<br>Pressione "+" para adicionar.</div>`;

  $("calNotes").querySelectorAll("[data-open]").forEach((el) => {
    el.onclick = () => openEditor(db.notes.find((x) => x.id === el.dataset.open));
  });
}
$("calPrev").onclick = () => { calDate.setMonth(calDate.getMonth() - 1); renderCalendar(); };
$("calNext").onclick = () => { calDate.setMonth(calDate.getMonth() + 1); renderCalendar(); };
$("calToday").onclick = () => { calDate = new Date(); selectedCalISO = todayISO(); renderCalendar(); };

/* Desenho */
const canvas = $("drawCanvas"), ctx = canvas.getContext("2d");
let penColor = "#09090b", penWidth = 3, isDrawing = false;
window.setDrawColor = (c, w) => { penColor = c; penWidth = w; };
window.clearDraw = () => { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height); edDrawing = ""; };
function pt(e) {
  const r = canvas.getBoundingClientRect(), t = e.touches ? e.touches[0] : e;
  return { x: (t.clientX - r.left) * (canvas.width / r.width), y: (t.clientY - r.top) * (canvas.height / r.height) };
}
canvas.addEventListener("pointerdown", (e) => { isDrawing = true; const p = pt(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); });
canvas.addEventListener("pointermove", (e) => {
  if (!isDrawing) return;
  const p = pt(e);
  ctx.strokeStyle = penColor; ctx.lineWidth = penWidth; ctx.lineCap = "round";
  ctx.lineTo(p.x, p.y); ctx.stroke();
});
window.addEventListener("pointerup", () => { if (!isDrawing) return; isDrawing = false; edDrawing = canvas.toDataURL("image/png"); });

/* Editor */
function openEditor(note, isoOverride) {
  editingNote = note ? { ...note } : { isoDate: isoOverride || todayISO() };
  const cats = ["Sem categoria", ...db.categories.filter((c) => !c.hidden).map((c) => c.name)];
  $("edCategory").innerHTML = cats
    .map((c) => `<option value="${esc(c)}" ${c === (note?.category || "Sem categoria") ? "selected" : ""}>${esc(c)}</option>`)
    .join("");
  $("edTitle").value = note?.title || "";
  $("edRich").innerHTML = note?.body || "";
  const now = new Date();
  $("edDate").textContent = note?.dateLabel || `Hoje, ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  edChecks = note?.checks ? structuredClone(note.checks) : [];
  edDrawing = note?.drawing || "";
  edImage = note?.image || "";
  edAudio = note?.audio || "";
  edBg = note?.bg || "";
  edTags = note?.tags ? [...note.tags] : [];

  $("editor").style.background = edBg || "var(--editor-bg)";
  $("edImgPreview").src = edImage;
  $("edImgPreview").style.display = edImage ? "block" : "none";
  $("audioBox").classList.toggle("open", !!edAudio);
  $("audioPlayer").src = edAudio;
  $("edDraw").classList.toggle("open", !!edDrawing);

  clearDraw();
  if (edDrawing) {
    const img = new Image();
    img.onload = () => ctx.drawImage(img, 0, 0);
    img.src = edDrawing;
  }
  renderChecks();
  $("editor").classList.add("open");
}

function renderChecks() {
  $("edChecks").innerHTML = edChecks
    .map((c, i) => `
      <div class="chk-item ${c.done ? "done" : ""}">
        <input type="checkbox" ${c.done ? "checked" : ""} data-chk="${i}" />
        <input type="text" value="${esc(c.text)}" data-txt="${i}" placeholder="Item" />
        <button class="icon-btn" data-delchk="${i}">✕</button>
      </div>
    `)
    .join("");
  $("edChecks").querySelectorAll("[data-chk]").forEach((el) => {
    el.onchange = () => { edChecks[Number(el.dataset.chk)].done = el.checked; renderChecks(); };
  });
  $("edChecks").querySelectorAll("[data-txt]").forEach((el) => {
    el.oninput = () => { edChecks[Number(el.dataset.txt)].text = el.value; };
  });
  $("edChecks").querySelectorAll("[data-delchk]").forEach((el) => {
    el.onclick = () => { edChecks.splice(Number(el.dataset.delchk), 1); renderChecks(); };
  });
}

$("fabMain").onclick = () => openEditor(null, todayISO());
$("fabCal").onclick = () => openEditor(null, selectedCalISO);

function persistEditor(extra = {}) {
  const title = $("edTitle").value.trim();
  const body = $("edRich").innerHTML;
  const hasContent = title || strip(body) || edChecks.length || edDrawing || edImage || edAudio;
  if (!hasContent && !editingNote?.id) return null;

  const now = new Date();
  const record = {
    id: editingNote?.id || uid(),
    title,
    body,
    category: $("edCategory").value,
    checks: edChecks,
    drawing: edDrawing,
    image: edImage,
    audio: edAudio,
    bg: edBg,
    tags: edTags,
    pinned: !!editingNote?.pinned,
    favorite: !!editingNote?.favorite,
    archived: !!editingNote?.archived,
    trashed: !!editingNote?.trashed,
    reminder: editingNote?.reminder || "",
    locked: !!editingNote?.locked,
    pin: editingNote?.pin || "",
    isoDate: editingNote?.isoDate || todayISO(),
    dateLabel: editingNote?.dateLabel || `Hoje, ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
    updatedAt: Date.now(),
    ...extra
  };

  const idx = db.notes.findIndex((x) => x.id === record.id);
  if (idx >= 0) db.notes[idx] = record;
  else db.notes.unshift(record);
  saveDB(db);
  editingNote = record;
  return record;
}

$("edSave").onclick = () => {
  if (persistEditor()) toast("Nota salva");
  $("editor").classList.remove("open");
  renderNotes();
  if ($("viewCalendar").classList.contains("active")) renderCalendar();
};

$("edUndo").onclick = () => document.execCommand("undo");
$("edRedo").onclick = () => document.execCommand("redo");
$("edShare").onclick = async () => {
  const txt = `${$("edTitle").value}

${strip($("edRich").innerHTML)}`;
  if (navigator.share) { try { await navigator.share({ text: txt }); return; } catch {} }
  navigator.clipboard?.writeText(txt);
  toast("Copiado");
};
$("edMore").onclick = (e) => { e.stopPropagation(); $("edMenu").classList.toggle("open"); };

$("tbBold").onclick = () => document.execCommand("bold");
$("tbCheck").onclick = () => { edChecks.push({ text: "", done: false }); renderChecks(); };
$("tbDraw").onclick = () => $("edDraw").classList.toggle("open");
$("tbImg").onclick = () => $("edImgInput").click();
$("edImgInput").onchange = (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => { edImage = r.result; $("edImgPreview").src = edImage; $("edImgPreview").style.display = "block"; };
  r.readAsDataURL(f);
};
$("tbBg").onclick = () => {
  const palette = ["", "#fbf3d5", "#f4f4f5", "#fef3c7", "#e7e5e4"];
  edBg = palette[(palette.indexOf(edBg) + 1) % palette.length];
  $("editor").style.background = edBg || "var(--editor-bg)";
};
$("tbList").onclick = () => document.execCommand("insertUnorderedList");

$("tbAudio").onclick = async () => {
  if (mediaRecorder && mediaRecorder.state === "recording") {
    mediaRecorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    toast("Gravação de áudio indisponível");
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (ev) => audioChunks.push(ev.data);
    mediaRecorder.onstop = () => {
      const blob = new Blob(audioChunks, { type: "audio/webm" });
      const reader = new FileReader();
      reader.onload = () => {
        edAudio = reader.result;
        $("audioPlayer").src = edAudio;
        $("audioBox").classList.add("open");
        toast("Áudio anexado");
      };
      reader.readAsDataURL(blob);
      stream.getTracks().forEach((t) => t.stop());
    };
    mediaRecorder.start();
    toast("Gravando... toque novamente para parar");
  } catch {
    toast("Permissão de microfone negada");
  }
};
$("removeAudioBtn").onclick = () => {
  edAudio = "";
  $("audioPlayer").src = "";
  $("audioBox").classList.remove("open");
};

/* Menu do editor */
$("qPin").onclick = () => { editingNote.pinned = !editingNote.pinned; toast(editingNote.pinned ? "Fixada" : "Desafixada"); };
$("qRem").onclick = () => { editingNote.reminder = prompt("Lembrete (ex: 18:00):") || ""; toast("Lembrete salvo"); };
$("qLock").onclick = () => {
  const p = prompt("Senha da nota (vazio remove):");
  if (p !== null) { editingNote.pin = p.trim(); editingNote.locked = !!editingNote.pin; toast(editingNote.locked ? "Bloqueada" : "Desbloqueada"); }
};
$("mRead").onclick = () => {
  const ro = $("edRich").contentEditable === "false";
  $("edRich").contentEditable = ro ? "true" : "false";
  toast(ro ? "Edição ativa" : "Modo leitura");
};
$("mTag").onclick = () => {
  const t = prompt("Etiquetas (separadas por vírgula):", edTags.join(", "));
  if (t !== null) { edTags = t.split(",").map((s) => s.trim()).filter(Boolean); toast("Etiquetas salvas"); }
};
$("mExport").onclick = () => {
  const blob = new Blob([`${$("edTitle").value}

${strip($("edRich").innerHTML)}`], { type: "text/plain" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${($("edTitle").value || "nota").toLowerCase().replace(/\s+/g, "-")}.txt`;
  a.click();
};
$("mInfo").onclick = () => toast(`Data: ${editingNote?.isoDate || todayISO()} · Tags: ${edTags.join(", ") || "nenhuma"}`);
$("mFav").onclick = () => { editingNote.favorite = !editingNote.favorite; toast("Favorito atualizado"); };
$("mArc").onclick = () => { persistEditor({ archived: true }); $("editor").classList.remove("open"); renderNotes(); toast("Arquivada"); };
$("mDel").onclick = () => { persistEditor({ trashed: true }); $("editor").classList.remove("open"); renderNotes(); toast("Movida para a lixeira"); };
$("btnInfo").onclick = () => toast("Sistema v1.0 · 100% local");

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}

applyTheme();
renderNotes();
