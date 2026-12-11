"use strict";

const byId = (id) => document.getElementById(id);
const state = { sessions: [], characters: [], trash: [], jobs: [], active: null, transcript: null, page: 120, view: "upload" };
let sessionSequence = 0;

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Adventure Stenographer could not complete the request.");
  return data;
}

function notice(message = "", isError = false) {
  const box = byId("notice");
  box.textContent = message;
  box.classList.toggle("error", isError);
  box.hidden = !message;
}

async function refreshLibrary() {
  const data = await api("/api/library");
  state.sessions = data.sessions;
  state.characters = data.characters;
  state.trash = data.trash;
  const compression = byId("wav-compression");
  compression.hidden = !data.wav_mp3_kbps;
  compression.textContent = data.wav_mp3_kbps
    ? `We convert WAV uploads to ${data.wav_mp3_kbps} kbps MP3 before transcription. Keep the original on your device.` : "";
  state.aiEnabled = Boolean(data.ai_enabled);
  state.aiTasks = data.ai_tasks ?? [];
  state.aiProvider = data.ai_provider;
  byId("ai-link").hidden = !state.aiEnabled;
  state.worldEnabled = Boolean(data.world_enabled);
  state.worldSetupEnabled = Boolean(data.world_setup_enabled);
  state.reviewEnabled = data.review_enabled ?? state.worldEnabled;
  state.notesEnabled = Boolean(data.dm_notes_enabled);
  state.operatorEnabled = data.operator_enabled !== false;
  byId("world-link").hidden = !state.worldEnabled;
  byId("timeline-link").hidden = !state.worldEnabled;
  byId("review-link").hidden = !state.reviewEnabled;
  byId("dm-notes-link").hidden = !state.notesEnabled;
  for (const control of ["queue-link", "trash-link", "trash-session", "attach-label", "attach-file"]) {
    byId(control).hidden = !state.operatorEnabled;
  }
  byId("audio-unavailable-message").textContent = state.operatorEnabled
    ? "Attach the original recording to play audio from transcript timestamps."
    : "The original recording is unavailable.";
  byId("library-instructions").textContent = state.sessions.length
    ? "Select a saved session from the sidebar."
    : "No sessions have been saved yet.";
  renderNavigation();
  renderCharacters();
  renderTrash();
}

function renderNavigation() {
  const links = state.sessions.map((session) => {
    const link = document.createElement("a");
    link.href = `#session=${encodeURIComponent(session.id)}`;
    link.textContent = session.title;
    if (session.id === state.active) link.setAttribute("aria-current", "page");
    return link;
  });
  byId("sessions").replaceChildren(...links);
  byId("session-count").textContent = state.sessions.length ? String(state.sessions.length) : "";
  byId("empty-sessions").hidden = Boolean(state.sessions.length);
}

function showView(view) {
  sessionSequence++;
  state.active = null;
  state.transcript = null;
  resetPlayer(false);
  setView(view);
  renderNavigation();
}

function setView(view) {
  const labels = { library: "Session library", upload: "Upload audio", queue: "Transcription queue", characters: "Characters",
    trash: "Trash", transcript: "Transcript", ai: "AI jobs", review: "Review", notes: "DM notes", timeline: "Timeline", world: "World", "world-setup": "World setup" };
  state.view = view;
  for (const name of Object.keys(labels)) byId(`${name}-view`).hidden = name !== view;
  byId("location").textContent = labels[view];
}

function timestamp(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  const minute = Math.floor(seconds / 60) % 60;
  const hour = Math.floor(seconds / 3600);
  return [hour, minute, seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

function speakerName(speaker) {
  return speaker ? speaker.replace(/^SPEAKER_(\d+)$/, "Speaker $1") : "Unknown speaker";
}

function transcriptLine(segment) {
  const row = document.createElement("article");
  row.className = "line";
  row.id = `line-${segment.id}`;
  const time = document.createElement(state.transcript.audio_available ? "button" : "time");
  if (state.transcript.audio_available) {
    time.className = "timestamp";
    time.type = "button";
    time.addEventListener("click", () => playAt(segment.start_ms, segment.end_ms));
    time.setAttribute("aria-label", `Play from ${timestamp(segment.start_ms)}`);
  }
  time.textContent = timestamp(segment.start_ms);
  if (segment.end_ms !== undefined) time.title = `Ends at ${timestamp(segment.end_ms)}`;
  const details = document.createElement("div");
  const speaker = document.createElement("strong");
  const character = characterName(segmentCharacter(segment));
  const player = state.transcript.speaker_players?.[segment.speaker];
  const names = [character, player].filter(Boolean);
  speaker.textContent = speakerName(segment.speaker) + (names.length ? ` (${names.join(" · ")})` : "");
  speaker.classList.toggle("unknown", !segment.speaker);
  const text = document.createElement("p");
  text.textContent = segment.text.trim();
  details.append(speaker, text);
  const lineActions = document.createElement("div");
  lineActions.className = "toolbar line-actions";
  const edit = document.createElement("button");
  edit.className = "subtle";
  edit.type = "button";
  edit.textContent = segment.revision ? "Edit dialogue · revised" : "Edit dialogue";
  edit.setAttribute("aria-label", `Edit dialogue at ${time.textContent}`);
  edit.addEventListener("click", () => editDialogue(segment));
  lineActions.append(edit);
  if (state.characters.length) {
    const inherited = assignment("speaker", segment.speaker).character_id;
    const options = characterSelect("segment", segment.id,
      inherited ? `Use speaker default · ${characterName(inherited)}` : "Unassigned");
    options.setAttribute("aria-label", `Character at ${time.textContent}`);
    lineActions.append(options);
  }
  details.append(lineActions);
  for (const suggestion of transcriptReview(segment)) details.append(inlineAIReview(segment, suggestion));
  row.append(time, details);
  return row;
}

function renderTranscript() {
  if (!state.transcript) return;
  const query = byId("search").value.trim().toLocaleLowerCase();
  const speakerOption = byId("speakers").selectedOptions[0];
  const filter = speakerOption.dataset.speaker;
  const characterFilter = byId("character-filter").value;
  const reviewButton = byId("ai-review-lines");
  const count = state.transcript.ai_review?.length || 0;
  reviewButton.hidden = !count && !state.reviewOnly;
  reviewButton.textContent = state.reviewOnly ? "Show full transcript" : `Review suggestions (${count})`;
  reviewButton.setAttribute("aria-pressed", String(Boolean(state.reviewOnly)));
  const segments = state.transcript.segments.filter((segment) => (
    (!state.reviewOnly || transcriptReview(segment).length > 0)
    &&
    (filter === undefined || (segment.speaker || "") === filter)
    && (!characterFilter || segmentCharacter(segment) === characterFilter)
    && (!query || segment.text.toLocaleLowerCase().includes(query)
      || characterName(segmentCharacter(segment)).toLocaleLowerCase().includes(query))
  ));
  const offset = Math.min(state.offset || 0, Math.max(0, Math.floor((segments.length - 1) / 120) * 120));
  const shown = Math.min(segments.length, offset + state.page);
  byId("match-count").textContent = !segments.length
    ? "No matching transcript segments."
    : `Showing ${offset + 1}–${shown.toLocaleString()} of ${segments.length.toLocaleString()} segments`;
  byId("transcript-lines").replaceChildren(...segments.slice(offset, shown).map(transcriptLine));
  byId("transcript-lines").hidden = !shown;
  byId("more").hidden = shown >= segments.length;
}

async function openSession(id, citation) {
  const sequence = ++sessionSequence;
  try {
    const transcript = await api(`/api/sessions/${encodeURIComponent(id)}`);
    if (sequence !== sessionSequence) return;
    state.active = id;
    state.transcript = transcript;
    state.reviewOnly = false;
    indexTranscriptReview();
    byId("ai-clean-transcript").hidden = state.aiProvider !== "codex";
    byId("ai-analyze-world").hidden = state.aiProvider !== "codex" || !state.worldEnabled;
    state.page = 120;
    const sameRun = citation?.run === transcript.run_id;
    const evidenceIndex = sameRun ? transcript.segments.findIndex(segment => segment.id === citation.line) : -1;
    state.offset = evidenceIndex < 0 ? 0 : Math.floor(evidenceIndex / 120) * 120;
    setView("transcript");
    resetPlayer(transcript.audio_available, id);
    byId("speaker-mappings").hidden = true;
    byId("transcript-title").textContent = transcript.title;
    byId("transcript-meta").textContent = [transcript.model, transcript.language, "Saved transcript"].join(" · ");
    byId("search").value = "";
    const labels = [...new Set(transcript.segments.map((segment) => segment.speaker || ""))].sort();
    const options = labels.map((label) => {
      const option = new Option(speakerName(label));
      option.dataset.speaker = label;
      return option;
    });
    byId("speakers").replaceChildren(new Option("All speakers"), ...options);
    byId("character-filter").replaceChildren(new Option("All characters", ""),
      ...state.characters.map((character) => new Option(character.name, character.id)));
    renderNavigation();
    renderMappings();
    renderTranscript();
    const cited = evidenceIndex < 0 ? null : byId(`line-${citation.line}`);
    if (cited) {
      cited.tabIndex = -1;
      cited.focus();
    } else {
      byId("transcript-title").focus();
      if (citation) notice("The cited transcript line belongs to an earlier version.", true);
    }
  } catch (error) {
    if (sequence === sessionSequence) notice(error.message, true);
  }
}

function navigate() {
  const route = location.hash.slice(1);
  const params = new URLSearchParams(route);
  const id = params.get("session");
  if (id) {
    const line = params.get("line");
    openSession(id, line ? { line, run: params.get("run") } : null);
  } else if (state.aiEnabled && params.has("ai")) {
    openAI(params.get("ai"));
  } else if (state.worldSetupEnabled && route === "world-setup") {
    openWorldSetup();
  } else if (state.notesEnabled && params.has("notes")) {
    openDMNotes(params.get("notes"));
  } else if (state.reviewEnabled && params.has("review")) {
    openReview(params);
  } else if (state.worldEnabled && params.has("timeline")) {
    openTimeline(params);
  } else if (state.worldEnabled && params.has("world")) {
    openWorld(params.get("world"), params.get("through"), params.get("query"));
  } else if (route === "characters" || (state.operatorEnabled && ["queue", "trash"].includes(route))) {
    showView(route);
  } else {
    showView(state.operatorEnabled ? "upload" : "library");
  }
}

document.querySelectorAll('a[href^="#"]').forEach((link) => link.addEventListener("click", () => notice()));
function resetTranscriptPage() {
  state.page = 120;
  state.offset = 0;
  renderTranscript();
}
byId("search").addEventListener("input", resetTranscriptPage);
byId("speakers").addEventListener("change", resetTranscriptPage);
byId("character-filter").addEventListener("change", resetTranscriptPage);
byId("more").addEventListener("click", () => { state.page += 120; renderTranscript(); });

byId("ai-review-lines").addEventListener("click", () => {
  state.reviewOnly = !state.reviewOnly;
  byId("search").value = "";
  byId("speakers").selectedIndex = 0;
  byId("character-filter").value = "";
  resetTranscriptPage();
});

byId("ai-clean-transcript").addEventListener("click", event => queueSessionAI("proofread", event.currentTarget));
byId("ai-analyze-world").addEventListener("click", event => queueSessionAI("extract", event.currentTarget));

function post(path, data) {
  return api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
}

function action(label, perform) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "secondary";
  button.textContent = label;
  button.addEventListener("click", async () => {
    button.disabled = true;
    notice();
    try { await perform(); }
    catch (error) { notice(error.message, true); }
    finally { button.disabled = false; }
  });
  return button;
}

function record(title, caption, ...actions) {
  const item = document.createElement("article");
  item.className = "record";
  const copy = document.createElement("div");
  const heading = document.createElement("strong");
  heading.textContent = title;
  copy.append(heading);
  if (caption) {
    const detail = document.createElement("p");
    detail.className = "muted";
    detail.textContent = caption;
    copy.append(detail);
  }
  const controls = document.createElement("div");
  controls.className = "toolbar";
  controls.append(...actions);
  item.append(copy, controls);
  return item;
}

function empty(message) {
  const text = document.createElement("p");
  text.className = "muted";
  text.textContent = message;
  return text;
}

function sessionLink(id, label) {
  const link = document.createElement("a");
  link.className = "secondary action";
  link.href = `#session=${encodeURIComponent(id)}`;
  link.textContent = label;
  return link;
}

let selectedAudio = null;
let uploading = false;

function uploadRecording(file, reportProgress, reportSent) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.upload.addEventListener("progress", (event) => {
      const total = event.lengthComputable ? event.total : file.size;
      if (total) reportProgress(Math.min(100, Math.floor(100 * event.loaded / total)));
    });
    request.upload.addEventListener("load", reportSent);
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300 && request.response?.id) {
        resolve(request.response);
      } else {
        reject(new Error(request.response?.error || `Upload failed (HTTP ${request.status}).`));
      }
    });
    request.addEventListener("error", () => reject(new Error("The connection dropped during upload. Try again.")));
    request.addEventListener("abort", () => reject(new Error("Upload cancelled.")));
    request.open("POST", "/api/jobs");
    request.responseType = "json";
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.setRequestHeader("X-Audio-Name", encodeURIComponent(file.name.toWellFormed()));
    request.setRequestHeader("X-Speaker-Count", byId("audio-speakers").value);
    request.setRequestHeader("X-Processing-Profile", byId("audio-profile").value);
    request.send(file);
  });
}

function selectAudio(file) {
  if (uploading) return;
  selectedAudio = file;
  byId("queue-audio").disabled = !file;
  byId("audio-name").textContent = file ? file.name : "Drop audio here";
  notice();
}

byId("audio-file").addEventListener("change", (event) => {
  selectAudio(event.target.files[0]);
  event.target.value = "";
});
const audioDrop = byId("audio-drop");
audioDrop.addEventListener("dragover", (event) => { event.preventDefault(); audioDrop.classList.add("drag-over"); });
audioDrop.addEventListener("dragleave", () => audioDrop.classList.remove("drag-over"));
audioDrop.addEventListener("drop", (event) => {
  event.preventDefault();
  audioDrop.classList.remove("drag-over");
  if (event.dataTransfer.files.length === 1) selectAudio(event.dataTransfer.files[0]);
  else notice("Choose one audio file per upload.", true);
});

byId("audio-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selectedAudio || uploading) return;
  uploading = true;
  byId("queue-audio").disabled = true;
  const meter = byId("upload-meter");
  const status = byId("upload-status");
  const progress = byId("upload-progress");
  const label = byId("upload-percent");
  const showProgress = (value) => {
    progress.value = value;
    label.textContent = `${value}%`;
  };
  status.textContent = "Uploading audio…";
  showProgress(0);
  meter.hidden = false;
  notice();
  try {
    await uploadRecording(selectedAudio, showProgress, () => {
      showProgress(100);
      status.textContent = "Saving to queue…";
    });
    selectedAudio = null;
    byId("audio-name").textContent = "Drop audio here";
    if (state.view === "upload") location.hash = "queue";
    await refreshJobs();
  } catch (error) {
    notice(error.message, true);
  } finally {
    uploading = false;
    meter.hidden = true;
    byId("queue-audio").disabled = !selectedAudio;
  }
});

function renderJobs() {
  const active = state.jobs.filter((job) => ["uploading", "compressing", "waiting", "queued", "processing"].includes(job.status));
  byId("queue-count").textContent = active.length ? String(active.length) : "";
  const records = state.jobs.map((job) => {
    const controls = [];
    if (job.status === "waiting") {
      controls.push(action("Transcribe", async () => {
        await post("/api/jobs/start", { id: job.id });
        await refreshJobs();
      }));
    } else if (job.status === "completed" && state.sessions.some((session) => session.id === job.session_id && session.run_id === job.run_id)) {
      controls.push(sessionLink(job.session_id, "Open transcript"));
    } else if (job.status === "failed") {
      controls.push(action(job.run_id ? "Save transcript" : "Retry", async () => {
        await post("/api/jobs/retry", { id: job.id });
        await refreshJobs();
      }));
    } else if (job.status === "conflict") {
      if (state.sessions.some((session) => session.id === job.session_id)) {
        controls.push(sessionLink(job.session_id, "Open saved session"));
      }
      controls.push(action("Save this transcript", async () => {
        const result = await post("/api/jobs/save", { id: job.id });
        if (result.status === "conflict") throw new Error(result.message);
        await refreshLibrary();
        await refreshJobs();
      }));
    }
    return record(job.filename, [job.message, job.warning].filter(Boolean).join(" · "), ...controls);
  });
  byId("job-list").replaceChildren(...(records.length ? records : [empty("No transcription jobs yet.")]));
}

let checkingJobs = false;
async function refreshJobs() {
  if (!state.operatorEnabled) return;
  if (checkingJobs) return;
  checkingJobs = true;
  try {
    const { jobs } = await api("/api/jobs");
    if (JSON.stringify(jobs) === JSON.stringify(state.jobs)) return;
    const previous = new Set(state.jobs.filter((job) => job.status === "completed").map((job) => job.id));
    state.jobs = jobs;
    if (jobs.some((job) => job.status === "completed" && !previous.has(job.id))) await refreshLibrary();
    renderJobs();
  } finally {
    checkingJobs = false;
  }
}

let editedCharacter = null;
function setEditedCharacter(character = null) {
  editedCharacter = character;
  byId("character-name").value = character ? character.name : "";
  byId("save-character").textContent = character ? "Save name" : "Add character";
  byId("cancel-character").hidden = !character;
  if (character) byId("character-name").focus();
}

function renderCharacters() {
  byId("character-list").replaceChildren(...(state.characters.length ? state.characters.map((character) =>
    record(character.name, "", action("Edit", () => setEditedCharacter(character)))) : [empty("No characters yet.")]));
}

byId("cancel-character").addEventListener("click", () => setEditedCharacter());
byId("character-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = byId("save-character");
  button.disabled = true;
  notice();
  try {
    await post("/api/characters", { id: editedCharacter?.id, revision: editedCharacter?.revision, name: byId("character-name").value });
    setEditedCharacter();
    await refreshLibrary();
    notice("Character saved.");
  } catch (error) { notice(error.message, true); }
  finally { button.disabled = false; }
});

function assignment(scope, target) {
  return state.transcript?.assignments.find((entry) => entry.scope === scope && entry.target === target)
    || { character_id: null, revision: 0 };
}

function characterName(id) {
  return state.characters.find((character) => character.id === id)?.name || "";
}

function segmentCharacter(segment) {
  return assignment("segment", segment.id).character_id || assignment("speaker", segment.speaker).character_id;
}

function characterSelect(scope, target, fallback) {
  const select = document.createElement("select");
  select.className = "character-select";
  const original = assignment(scope, target);
  select.append(new Option(fallback, ""), ...state.characters.map((character) => new Option(character.name, character.id)));
  select.value = original.character_id || "";
  select.addEventListener("change", async () => {
    const transcript = state.transcript;
    select.disabled = true;
    try {
      const updated = await post("/api/assignments", { session_id: transcript.id, scope, target,
        revision: original.revision, character_id: select.value || null });
      if (state.transcript !== transcript) return;
      transcript.assignments = transcript.assignments.filter((entry) => !(entry.scope === scope && entry.target === target));
      transcript.assignments.push(updated);
      renderMappings();
      renderTranscript();
      notice("Character assignment saved.");
    } catch (error) {
      select.value = original.character_id || "";
      notice(error.message, true);
    } finally { select.disabled = false; }
  });
  return select;
}

function renderMappings() {
  const counts = new Map();
  for (const line of state.transcript.segments) {
    if (line.speaker) counts.set(line.speaker, (counts.get(line.speaker) || 0) + 1);
  }
  const records = [...counts.entries()].sort().map(([speaker, count]) => {
    const select = characterSelect("speaker", speaker, "Unassigned");
    select.setAttribute("aria-label", `Default character for ${speakerName(speaker)}`);
    return record(speakerName(speaker), `${count} lines`, select);
  });
  byId("mapping-list").replaceChildren(...(!state.characters.length ? [empty("Add a character from the sidebar first.")]
    : records.length ? records : [empty("This run has no detected speakers. Assign characters on individual lines.")]));
}

byId("map-speakers").addEventListener("click", () => {
  const panel = byId("speaker-mappings");
  panel.hidden = !panel.hidden;
});

function renderTrash() {
  const records = state.trash.map((item) => record(item.title, new Date(item.trashed_at).toLocaleString(),
    action("Restore", async () => {
      const restored = await post("/api/sessions/restore", { id: item.id });
      await refreshLibrary();
      renderJobs();
      location.hash = `session=${encodeURIComponent(restored.session_id)}`;
      notice("Session restored.");
    })));
  byId("trash-list").replaceChildren(...(records.length ? records : [empty("Trash is empty.")]));
}

byId("trash-session").addEventListener("click", async () => {
  const session = state.transcript;
  if (!session) return;
  const button = byId("trash-session");
  button.disabled = true;
  try {
    await post("/api/sessions/trash", { id: session.id });
    await refreshLibrary();
    renderJobs();
    location.hash = "trash";
    notice("Session moved to Trash.");
  } catch (error) { notice(error.message, true); }
  finally { button.disabled = false; }
});

const player = byId("recording");
let pendingPlayback = null;
let stopAt = null;

function resetPlayer(available, id) {
  pendingPlayback = null;
  stopAt = null;
  player.pause();
  if (available) {
    const source = `/api/sessions/${encodeURIComponent(id)}/audio`;
    if (player.getAttribute("src") !== source) player.setAttribute("src", source);
  } else if (player.hasAttribute("src")) {
    player.removeAttribute("src");
    player.load();
  }
  byId("player-controls").hidden = !available;
  byId("audio-unavailable").hidden = available;
  byId("jump-time").value = "";
}

function playAt(start, end) {
  if (!state.transcript?.audio_available) return;
  if (player.readyState < 1) {
    pendingPlayback = [start, end];
    return;
  }
  stopAt = byId("play-line").checked && end > start ? end / 1000 : null;
  player.currentTime = Math.min(start / 1000, player.duration);
  player.play().catch(() => notice("The player is positioned at the selected timestamp. Press Play to listen."));
}

player.addEventListener("loadedmetadata", () => {
  player.playbackRate = Number(byId("playback-speed").value);
  if (pendingPlayback) {
    const requested = pendingPlayback;
    pendingPlayback = null;
    playAt(...requested);
  }
});
player.addEventListener("timeupdate", () => {
  if (stopAt !== null && player.currentTime >= stopAt) {
    player.pause();
    stopAt = null;
  }
});
player.addEventListener("error", () => {
  if (state.transcript?.audio_available && player.error) {
    notice("This recording could not be played in your browser.", true);
  }
});
byId("playback-speed").addEventListener("change", () => { player.playbackRate = Number(byId("playback-speed").value); });
byId("play-line").addEventListener("change", () => { stopAt = null; });

byId("attach-file").addEventListener("change", async (event) => {
  const input = event.target;
  const file = input.files[0];
  input.value = "";
  const transcript = state.transcript;
  if (!file || !transcript) return;
  input.disabled = true;
  notice("Attaching the original recording…");
  try {
    await api(`/api/sessions/${encodeURIComponent(transcript.id)}/audio`, {
      method: "POST", body: file,
      headers: { "Content-Type": "application/octet-stream", "X-Audio-Name": encodeURIComponent(file.name.toWellFormed()) },
    });
    if (state.transcript === transcript) {
      transcript.audio_available = true;
      resetPlayer(true, transcript.id);
      renderTranscript();
      notice("Recording attached.");
    }
  } catch (error) {
    if (state.transcript === transcript) notice(error.message, true);
  } finally { input.disabled = false; }
});

byId("jump-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const parts = byId("jump-time").value.trim().split(":");
  if (parts.length > 3 || parts.some((part, index) => !/^\d+$/.test(part) || (index && Number(part) >= 60))) {
    notice("Enter a timestamp such as 00:12:45 or 12:45.", true);
    return;
  }
  const ms = parts.reduce((time, part) => time * 60 + Number(part), 0) * 1000;
  const segments = state.transcript.segments;
  if (!segments.length) return;
  const found = segments.findIndex((segment) => segment.end_ms >= ms);
  const index = found < 0 ? segments.length - 1 : found;
  byId("search").value = "";
  byId("speakers").selectedIndex = 0;
  byId("character-filter").value = "";
  state.page = 120;
  state.offset = Math.floor(index / 120) * 120;
  renderTranscript();
  const line = byId(`line-${segments[index].id}`);
  line.tabIndex = -1;
  line.focus({ preventScroll: true });
  line.scrollIntoView({ block: "center" });
  notice();
});

const editor = byId("dialogue-editor");
let editing = null;

function editNotice(message = "") {
  byId("edit-notice").textContent = message;
  byId("edit-notice").hidden = !message;
}

async function editDialogue(segment) {
  const record = { transcript: state.transcript, segment };
  editing = record;
  byId("edit-text").value = segment.text.trim();
  byId("dialogue-history").replaceChildren(empty("Loading history…"));
  editNotice();
  editor.showModal();
  byId("edit-text").focus();
  try {
    const url = `/api/sessions/${encodeURIComponent(record.transcript.id)}/segments/${encodeURIComponent(segment.id)}/history`;
    const history = await api(url);
    if (editing !== record) return;
    const entries = [...history.revisions.map((revision) => ({
      title: `Revision ${revision.revision} · ${revision.actor} · ${new Date(revision.changed_at).toLocaleString()}`,
      text: revision.text,
    })), { title: "Original transcription", text: history.original }];
    byId("dialogue-history").replaceChildren(...entries.map((entry) =>
      recordHistory(entry)));
  } catch (error) {
    if (editing === record) editNotice(error.message);
  }
}

function recordHistory(entry) {
  return record(entry.title, entry.text, action("Use this version", () => {
    byId("edit-text").value = entry.text.trim();
    byId("edit-text").focus();
  }));
}

byId("close-editor").addEventListener("click", () => editor.close());
editor.addEventListener("close", () => { editing = null; });
async function saveDialogueRevision(transcript, segment, text) {
  const saved = await post("/api/dialogue", { session_id: transcript.id, run_id: transcript.run_id,
    segment_id: segment.id, revision: segment.revision || 0, text });
  if (state.transcript !== transcript) return;
  Object.assign(segment, saved);
  await refreshTranscriptReview(transcript);
  renderTranscript();
  notice("Dialogue saved.");
}

byId("dialogue-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const record = editing;
  if (!record) return;
  const save = byId("save-dialogue");
  save.disabled = true;
  try {
    await saveDialogueRevision(record.transcript, record.segment, byId("edit-text").value);
    if (editing === record) editor.close();
  } catch (error) {
    if (editing === record) editNotice(error.message);
  } finally { save.disabled = false; }
});

function worldNode(tag, text = "", className = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

function worldLink(entity) {
  const link = worldNode("a", entity.name);
  link.href = `#world=${encodeURIComponent(entity.id)}`;
  return link;
}

function worldList(container, title, entries, empty) {
  container.append(worldNode("h2", title));
  if (!entries.length) {
    container.append(worldNode("p", empty, "muted"));
    return;
  }
  const list = worldNode("ul");
  for (const entry of entries) {
    const item = worldNode("li");
    item.append(entry);
    list.append(item);
  }
  container.append(list);
}

function worldEvidence(source) {
  const row = worldNode("div");
  if (source.segment_id) {
    const link = worldNode("a", `Transcript · ${timestamp(source.start_ms)} · revision ${source.segment_revision}`);
    link.href = `#${new URLSearchParams({ session: source.session_id, line: source.segment_id, run: source.run_id })}`;
    row.append(link);
  }
  row.append(worldNode("p", source.excerpt));
  if (source.needs_review) row.append(worldNode("p", "Source changed. Review this evidence.", "muted"));
  return row;
}

function eventCorrection(event, roster, item, parent) {
  const disclosure = worldNode("details");
  disclosure.append(worldNode("summary", "Correct this event"));
  const form = worldNode("form", "", "card");
  const title = worldNode("input");
  title.value = event.title;
  title.required = true;
  title.maxLength = 160;
  const kind = worldNode("select");
  for (const name of ["acquisition", "transfer", "loss", "destruction"]) {
    kind.add(new Option(name, name, false, name === event.kind));
  }
  const eventState = worldNode("select");
  for (const name of ["confirmed", "retracted"]) {
    eventState.add(new Option(name, name, false, name === event.state));
  }
  const from = worldNode("select");
  const to = worldNode("select");
  for (const [select, ident] of [[from, event.giver_id], [to, event.recipient_id]]) {
    select.add(new Option("None", ""));
    for (const character of roster.characters) select.add(new Option(character.name, character.id));
    select.value = ident || "";
  }
  const reason = worldNode("textarea");
  reason.required = true;
  reason.maxLength = 1000;
  const status = worldNode("p", "", "muted");
  status.setAttribute("role", "status");
  const save = worldNode("button", "Save correction", "primary");
  save.type = "submit";
  for (const [key, name, field] of [["title", "Title", title], ["type", "Event type", kind],
    ["state", "State", eventState], ["from", "Previous holder", from], ["to", "Recipient", to], ["reason", "Reason for correction", reason]]) {
    const wrapper = worldNode("div");
    const label = worldNode("label", name);
    field.id = `event-${event.id}-${key}`;
    label.htmlFor = field.id;
    wrapper.append(label, field);
    form.append(wrapper);
  }
  disclosure.append(form);
  const source = replacementEvidence(form, roster, `event-${event.id}`, event);
  form.append(save, status);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    save.disabled = true;
    try {
      await post("/api/world/events/correct", {
        id: event.id, revision: event.revision, title: title.value, kind: kind.value, state: eventState.value, item_id: item.id,
        giver_id: from.value || null, recipient_id: to.value || null, reason: reason.value, ...source(),
      });
      if (state.view === "world") {
        await openWorld(item.id);
        notice("Correction saved.");
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  });
  parent.append(disclosure);
}

function worldEntityRoute(ident, through = "") {
  return `#${new URLSearchParams({ world: ident, ...(through ? { through } : {}) })}`;
}

function worldHistoricalLink(entity, through) {
  const link = worldLink(entity);
  link.href = worldEntityRoute(entity.id, through);
  return link;
}

function throughSelect(sessions, active) {
  const select = worldNode("select");
  select.add(new Option("Present", ""));
  for (const session of sessions) select.add(new Option(`${session.sequence}. ${session.title}`, session.id));
  select.value = active || "";
  return select;
}

function renderWorldDetail(container, roster, data) {
  const { entity } = data;
  byId("world-title").textContent = entity.name;
  const index = worldNode("a", "Back to World");
  index.href = "#world";
  container.append(index);
  const through = data.through?.id;
  const relatedLink = (record) => worldHistoricalLink(record, through);
  if (roster.sessions.length) {
    const filter = worldNode("div");
    const label = worldNode("label", "View through session");
    const select = throughSelect(roster.sessions, through);
    select.id = "world-through";
    label.htmlFor = select.id;
    select.addEventListener("change", () => { location.hash = worldEntityRoute(entity.id, select.value); });
    filter.append(label, select);
    container.append(filter);
  }
  if (entity.description) container.append(worldNode("p", entity.description));
  if (data.aliases.length) container.append(worldNode("p", `Also known as ${data.aliases.join(", ")}`, "muted"));
  if (entity.kind === "character") {
    worldList(container, "Possessions", data.possessions.map(relatedLink), "No recorded possessions.");
  }
  if (data.relationships.length || entity.kind === "character") {
    const relations = data.relationships.map(relation => {
      const row = worldNode("div");
      row.append(relatedLink(relation.other));
      row.append(worldNode("p", `${relation.predicate.replaceAll("_", " ")} · ${relation.state}`));
      if (relation.needs_review) row.append(worldNode("p", "Needs review", "muted"));
      row.append(...relation.evidence.map(worldEvidence));
      if (relation.revisions.length > 1) {
        const history = worldNode("details");
        history.append(worldNode("summary", "Relationship history"));
        for (const revision of relation.revisions) {
          const former = roster.records.find(record => record.id === revision.object_id);
          history.append(worldNode("p", `Revision ${revision.revision} · ${revision.state} · ${former?.name || "Unknown record"} · ${revision.actor} · ${revision.reason}`));
        }
        row.append(history);
      }
      if (!through) manualWorldRelationship(row, roster, entity, relation);
      return row;
    });
    worldList(container, "Relationships", relations, "No recorded relationships.");
  }
  if (!through) {
    manualWorldAlias(container, roster, entity);
    manualWorldRelationship(container, roster, entity);
  }
  if (entity.kind !== "item") return;
  const holder = roster.characters.find(character => character.id === data.holder_id);
  const role = data.through ? "Holder at this point " : "Current holder ";
  const ownership = worldNode("p", holder ? role : `Ownership ${data.ownership_state}`);
  if (holder) ownership.append(relatedLink(holder));
  container.append(ownership);
  const events = data.events.map(event => {
    const row = worldNode("article", "", "card");
    row.append(worldNode("h3", event.title), worldNode("p", `${event.session_title} · ${event.kind} · ${event.state} · revision ${event.revision}`));
    const from = roster.characters.find(character => character.id === event.giver_id);
    const to = roster.characters.find(character => character.id === event.recipient_id);
    for (const [person, label] of [[from, "Previous holder "], [to, "Recipient "]]) {
      if (!person) continue;
      const participant = worldNode("p", label);
      participant.append(relatedLink(person));
      row.append(participant);
    }
    if (event.needs_review) row.append(worldNode("p", "Needs review", "muted"));
    row.append(...event.evidence.map(worldEvidence));
    if (event.revisions.length > 1) {
      const history = worldNode("details");
      history.append(worldNode("summary", "Revision history"));
      for (const revision of event.revisions) {
        history.append(worldNode("p", `Revision ${revision.revision} · ${revision.title} · ${revision.actor} · ${revision.reason}`));
      }
      row.append(history);
    }
    if (!through) eventCorrection(event, roster, entity, row);
    return row;
  });
  worldList(container, "Ownership history", events, "No ownership events recorded.");
}

function worldSearch(container, query, result) {
  const form = worldNode("form", "", "toolbar");
  const label = worldNode("label", "Search World");
  const input = worldNode("input");
  input.type = "search";
  input.id = "world-search";
  input.maxLength = 160;
  input.required = true;
  input.value = query || "";
  label.htmlFor = input.id;
  const search = worldNode("button", "Search", "secondary");
  search.type = "submit";
  form.append(label, input, search);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (input.value.trim()) location.hash = `#${new URLSearchParams({ world: "", query: input.value.trim() })}`;
  });
  container.append(form);
  if (!result) return;
  const reset = worldNode("a", "Back to World");
  reset.href = "#world";
  container.append(reset);
  const records = result.records.map(record => {
    const row = worldNode("span");
    row.append(worldLink(record));
    if (record.alias) row.append(document.createTextNode(` · Alias: ${record.alias}`));
    return row;
  });
  const sessions = result.sessions.map(session => {
    const link = worldNode("a", session.title);
    link.href = `#session=${encodeURIComponent(session.id)}`;
    return link;
  });
  worldList(container, "World records", records, "No matching World records.");
  worldList(container, "Saved sessions", sessions, "No matching saved sessions.");
  if (result.has_more) container.append(worldNode("p", "Refine your search to see additional results.", "muted"));
}

async function openWorld(id, through, query) {
  showView("world");
  const sequence = sessionSequence;
  const container = byId("world-content");
  byId("world-title").textContent = "World";
  container.replaceChildren();
  try {
    const [roster, detail, result] = await Promise.all([
      api("/api/world"),
      id ? api(`/api/world/entities/${encodeURIComponent(id)}${through ? `?through=${encodeURIComponent(through)}` : ""}`) : null,
      !id && query ? api(`/api/world/search?${new URLSearchParams({ q: query })}`) : null,
    ]);
    if (sequence !== sessionSequence) return;
    if (!detail && !result && state.worldSetupEnabled) {
      const setup = worldNode("a", roster.campaign ? "Manage World setup" : "Set up your campaign");
      setup.href = "#world-setup";
      container.append(setup);
    }
    if (detail) {
      renderWorldDetail(container, roster, detail);
    } else if (roster.campaign) {
      byId("world-title").textContent = roster.campaign.title;
      worldSearch(container, query, result);
      if (result) return;
      worldList(container, "Characters", roster.characters.map(worldLink), "No characters recorded.");
      worldList(container, "Items", roster.items.map(worldLink), "No items recorded.");
      const groups = [
        ["Locations", new Set(["location"])], ["Factions", new Set(["faction"])],
        ["Quests, mysteries, and plots", new Set(["quest", "mystery", "plot"])],
      ];
      for (const [label, kinds] of groups) {
        const records = roster.records.filter(record => kinds.has(record.kind));
        if (records.length) worldList(container, label, records.map(worldLink));
      }
      manualWorldEntity(container, roster);
    } else {
      container.append(worldNode("p", "This library has no world campaign yet.", "muted"));
    }
  } catch (error) {
    if (sequence === sessionSequence) notice(error.message, true);
  }
}

window.addEventListener("hashchange", navigate);
refreshLibrary().then(() => { navigate(); renderJobs(); return refreshJobs(); }).catch((error) => notice(error.message, true));
setInterval(() => refreshJobs().catch(() => {}), 3000);
