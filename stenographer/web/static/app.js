"use strict";

const byId = (id) => document.getElementById(id);
const state = { sessions: [], jobs: [], analyses: [], transcript: null, page: 120, view: "upload" };
let sessionSequence = 0;

async function api(path, options) {
  const response = await fetch(path, options);
  if (response.status === 401) location.reload();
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
  state.analysisEnabled = data.analysis_enabled;
  const bitrate = data.wav_mp3_kbps;
  byId("audio-file").accept = ".mp3,.wav,.m4a,.flac,.ogg,.opus,.aac" + (bitrate ? ",.w64" : "");
  state.compressionFormat = bitrate ? `${bitrate} kbps${bitrate === 48 ? " mono" : ""} MP3` : "";
  state.operatorEnabled = data.operator_enabled !== false;
  for (const control of ["queue-link", "attach-label", "attach-file"]) {
    byId(control).hidden = !state.operatorEnabled;
  }
  byId("audio-unavailable-message").textContent = state.operatorEnabled
    ? "Attach the original recording to play audio from transcript timestamps."
    : "The original recording is unavailable.";
  byId("session-count").textContent = String(state.sessions.length);
  if (state.view === "library" && !libraryQuery) renderLibrary(state.sessions);
}


const menuToggle = byId("menu-toggle");
menuToggle.addEventListener("click", () => {
  const menu = byId("site-menu");
  menu.hidden = !menu.hidden;
  menuToggle.setAttribute("aria-expanded", String(!menu.hidden));
});

function sessionHeading(session, fallback) {
  if (!session.session_number) return session.session_title || fallback;
  const number = `Session ${session.session_number}`;
  return session.session_title ? `${number} · ${session.session_title}` : number;
}

const recordingDateFormat = new Intl.DateTimeFormat(undefined, {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

function recordingDate(value) {
  return recordingDateFormat.format(new Date(value));
}

let libraryQuery = "";
let libraryRequest;
const libraryInput = byId("library-search");

function openInNewTab(link) {
  link.target = "_blank";
  link.rel = "noopener";
}

function renderLibrary(sessions, query = "") {
  const results = byId("library-results");
  const status = byId("library-instructions");
  status.textContent = query
    ? (sessions.length ? `Matches in ${sessions.length} ${sessions.length === 1 ? "session" : "sessions"}. Results open in a new tab.` : "No matching dialogue.")
    : (sessions.length ? `${sessions.length} saved ${sessions.length === 1 ? "session" : "sessions"}.` : "No sessions have been saved yet.");
  results.replaceChildren(...sessions.map(session => {
    const card = document.createElement("article");
    card.className = "card library-session";
    const heading = document.createElement("h2");
    const transcript = sessionLink(session.id, sessionHeading(session, session.title));
    transcript.className = "library-session-link";
    if (query) {
      transcript.hash += "&" + new URLSearchParams({ q: query });
      openInNewTab(transcript);
    }
    heading.append(transcript);
    const date = session.recorded_on ? recordingDate(session.recorded_on) : "";
    const count = query ? session.match_count : session.segment_count;
    const units = query ? (count === 1 ? "matching line" : "matching lines") : (count === 1 ? "segment" : "segments");
    card.append(heading, empty([date, `${count.toLocaleString()} ${units}`].filter(Boolean).join(" · ")));
    if (query) {
      const list = document.createElement("ul");
      list.className = "library-matches";
      for (const match of session.matches) {
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = "#" + new URLSearchParams({ session: session.id, run: session.run_id, line: match.id, seek: "1" });
        link.textContent = timestamp(match.start_ms);
        openInNewTab(link);
        const snippet = document.createElement("span");
        const highlighted = document.createElement("mark");
        highlighted.textContent = match.match;
        snippet.append(match.before, highlighted, match.after);
        item.append(link, snippet);
        list.append(item);
      }
      card.append(list);
      if (count > session.matches.length) {
        const more = sessionLink(session.id, "See all matches in this session");
        more.hash += "&" + new URLSearchParams({ q: query });
        more.className = "library-session-link";
        openInNewTab(more);
        card.append(more);
      }
    }
    return card;
  }));
}

async function showLibrary(query = "") {
  showView("library");
  libraryQuery = query;
  libraryInput.value = query;
  byId("clear-library-search").hidden = !query;
  libraryRequest?.abort();
  if (!query) {
    renderLibrary(state.sessions);
    return;
  }
  const request = new AbortController();
  libraryRequest = request;
  const status = byId("library-instructions");
  status.textContent = "Searching transcripts…";
  byId("library-results").replaceChildren();
  try {
    const data = await api("/api/transcript-search?" + new URLSearchParams({ q: query }), { signal: request.signal });
    if (state.view === "library" && libraryRequest === request) renderLibrary(data.sessions, query);
  } catch (error) {
    if (!request.signal.aborted && state.view === "library" && libraryRequest === request) status.textContent = error.message;
  }
}

byId("library-search-form").addEventListener("submit", event => {
  event.preventDefault();
  const query = libraryInput.value.trim().replace(/\s+/g, " ");
  const hash = query ? "#library&" + new URLSearchParams({ q: query }) : "#library";
  if (location.hash === hash) showLibrary(query);
  else location.hash = hash;
});

const titleEditor = byId("session-title-editor");
let editingTitle;
byId("edit-session-title").addEventListener("click", () => {
  editingTitle = state.transcript;
  if (!editingTitle) return;
  byId("session-title-input").value = editingTitle.session_title || "";
  byId("session-title-default").textContent = editingTitle.catalog_title
    ? `Leave blank to restore the Spotify title, “${editingTitle.catalog_title}”.` : "Leave blank to clear the custom title.";
  byId("session-title-error").hidden = true;
  titleEditor.showModal();
  byId("session-title-input").focus();
});
byId("cancel-session-title").addEventListener("click", () => titleEditor.close());
byId("session-title-form").addEventListener("submit", async event => {
  event.preventDefault();
  const transcript = editingTitle;
  const button = byId("save-session-title");
  const errorMessage = byId("session-title-error");
  button.disabled = true;
  errorMessage.hidden = true;
  try {
    const updated = await post("/api/session-title", {
      session_id: transcript.id,
      title: byId("session-title-input").value,
      previous: transcript.title_override,
    });
    Object.assign(transcript, updated);
    const session = state.sessions.find(item => item.id === transcript.id);
    if (session) Object.assign(session, updated);
    if (state.transcript === transcript) {
      byId("transcript-title").textContent = sessionHeading(transcript, transcript.title);
      notice("Session title saved.");
    }
    titleEditor.close();
  } catch (error) {
    errorMessage.textContent = error.message;
    errorMessage.hidden = false;
  } finally {
    button.disabled = false;
  }
});

function showView(view) {
  sessionSequence++;
  state.transcript = null;
  resetPlayer(false);
  setView(view);
}

function setView(view) {
  state.view = view;
  for (const name of ["library", "upload", "queue", "characters", "transcript", "world"]) {
    byId(`${name}-view`).hidden = name !== view;
  }
}

function timestamp(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  const minute = Math.floor(seconds / 60) % 60;
  const hour = Math.floor(seconds / 3600);
  return [hour, minute, seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

function transcriptLine(segment) {
  const row = document.createElement("article");
  row.className = "line";
  row.id = `line-${segment.id}`;
  const time = document.createElement(state.transcript.audio_available ? "button" : "time");
  if (state.transcript.audio_available) {
    time.className = "timestamp";
    time.type = "button";
    time.addEventListener("click", () => positionRecording(segment.start_ms, { play: true, end: segment.end_ms }));
    time.setAttribute("aria-label", `Play from ${timestamp(segment.start_ms)}`);
  }
  time.textContent = timestamp(segment.start_ms);
  if (segment.end_ms !== undefined) time.title = `Ends at ${timestamp(segment.end_ms)}`;
  const details = document.createElement("div");
  const text = document.createElement("p");
  text.textContent = segment.text.trim();
  details.append(text);
  const lineActions = document.createElement("div");
  lineActions.className = "toolbar line-actions";
  const edit = document.createElement("button");
  edit.className = "subtle";
  edit.type = "button";
  edit.textContent = segment.revision ? "Edit dialogue · revised" : "Edit dialogue";
  edit.setAttribute("aria-label", `Edit dialogue at ${time.textContent}`);
  edit.addEventListener("click", () => editDialogue(segment));
  lineActions.append(edit);
  details.append(lineActions);
  row.append(time, details);
  return row;
}

function renderTranscript() {
  if (!state.transcript) return;
  const query = byId("search").value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const segments = state.transcript.segments.filter((segment) =>
    segment.text.replace(/\s+/g, " ").toLocaleLowerCase().includes(query));
  const offset = Math.min(state.offset || 0, Math.max(0, Math.floor((segments.length - 1) / 120) * 120));
  const shown = Math.min(segments.length, offset + state.page);
  byId("match-count").textContent = !segments.length
    ? "No matching transcript segments."
    : `Showing ${offset + 1}–${shown.toLocaleString()} of ${segments.length.toLocaleString()} segments`;
  byId("transcript-lines").replaceChildren(...segments.slice(offset, shown).map(transcriptLine));
  byId("transcript-lines").hidden = !shown;
  byId("more").hidden = shown >= segments.length;
}

async function openSession(id, citation, analysisView, query) {
  const sequence = ++sessionSequence;
  try {
    const transcript = await api(`/api/sessions/${encodeURIComponent(id)}`);
    if (sequence !== sessionSequence) return;
    state.transcript = transcript;
    byId("download-transcript").href = `/api/sessions/${encodeURIComponent(id)}/transcript.txt`;
    state.page = 120;
    const sameRun = citation?.run === transcript.run_id;
    const evidenceIndex = sameRun ? transcript.segments.findIndex(segment => segment.id === citation.line) : -1;
    state.offset = evidenceIndex < 0 ? 0 : Math.floor(evidenceIndex / 120) * 120;
    setView("transcript");
    resetPlayer(transcript.audio_available, id);
    if (evidenceIndex >= 0 && citation.seek && !analysisView) {
      positionRecording(transcript.segments[evidenceIndex].start_ms);
    }
    byId("analysis-link").href = `#session=${encodeURIComponent(id)}&view=analysis`;
    byId("transcript-link").href = `#session=${encodeURIComponent(id)}`;
    byId("analysis-panel").hidden = !analysisView;
    byId("analysis-link").hidden = analysisView || !state.analysisEnabled;
    byId("transcript-link").hidden = !analysisView;
    byId("transcript-workshop").hidden = analysisView;
    state.analysisStatus = null;
    byId("analysis-result").hidden = true;
    byId("analysis-controls").replaceChildren();
    byId("analysis-status").textContent = "";
    if (analysisView) {
      byId("analysis-title").focus();
      refreshAnalysis();
    }
    byId("transcript-title").textContent = sessionHeading(transcript, transcript.title);
    const date = transcript.recorded_on ? recordingDate(transcript.recorded_on) : "";
    byId("transcript-meta").textContent = [date, transcript.model, transcript.language, "Saved transcript"].filter(Boolean).join(" · ");
    byId("search").value = citation ? "" : query || "";
    renderTranscript();
    const cited = evidenceIndex < 0 ? null : byId(`line-${citation.line}`);
    if (cited) {
      cited.tabIndex = -1;
      cited.focus();
    } else if (!analysisView) {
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
  if (route === "library" || route.startsWith("library&")) {
    showLibrary(params.get("q") || "");
    return;
  }
  const id = params.get("session");
  if (id) {
    const line = params.get("line");
    const citation = line ? { line, run: params.get("run"), seek: params.get("seek") === "1" } : null;
    openSession(id, citation, params.get("view") === "analysis", params.get("q"));
  } else if (["world", "characters"].includes(route) || (state.operatorEnabled && ["queue", "ai"].includes(route))) {
    showView(route === "ai" ? "queue" : route);
  } else if (state.operatorEnabled) {
    showView("upload");
  } else {
    showLibrary();
  }
}

document.querySelectorAll('a[href^="#"]').forEach((link) => link.addEventListener("click", () => notice()));
function resetTranscriptPage() {
  state.page = 120;
  state.offset = 0;
  renderTranscript();
}
byId("search").addEventListener("input", resetTranscriptPage);
byId("more").addEventListener("click", () => { state.page += 120; renderTranscript(); });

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

const analysisStates = {
  available: "Ready for analysis",
  queued: "Waiting for Codex",
  paused: "Codex analysis paused",
  analyzing: "Codex analyzing",
  validating: "Checking analysis files",
  retrying: "Analysis failed · retry scheduled",
  failed: "Analysis failed",
  completed: "Analysis ready",
  unavailable: "Analysis unavailable",
};

const analysisSections = [
  ["session.md", "Session recap"], ["characters.json", "Characters"], ["world.json", "World"],
  ["relationships.json", "Relationships"], ["events.json", "Events"], ["threads.json", "Threads"],
  ["lexicon.json", "Lexicon"], ["unresolved.json", "Unresolved questions"],
];

function analysisLink(id, label) {
  const link = sessionLink(id, label);
  link.hash += "&view=analysis";
  return link;
}

function requestAnalysis(id, runId) {
  return post("/api/analysis", { id, run_id: runId });
}

function analysisFile(id, filename) {
  return `/api/sessions/${encodeURIComponent(id)}/analysis/${encodeURIComponent(filename)}`;
}

function writeEvidence(container, text, transcript, segmentIds) {
  const uuid = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/gi;
  const parts = text.split(uuid);
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    if (index % 2 && segmentIds.has(part)) {
      const reference = document.createElement("a");
      reference.href = "#" + new URLSearchParams({ session: transcript.id, run: transcript.run_id, line: part });
      reference.textContent = part;
      reference.title = "Jump to evidence in the transcript";
      container.append(reference);
    } else {
      container.append(part);
    }
  }
}

function renderRecap(text, transcript, segmentIds) {
  const content = document.createDocumentFragment();
  let list;
  for (const line of text.split("\n")) {
    if (!line.trim()) {
      list = undefined;
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    const node = document.createElement(heading ? (heading[1].length < 3 ? "h3" : "h4") : bullet ? "li" : "p");
    writeEvidence(node, (heading?.[2] ?? bullet?.[1] ?? line).replace(/\*\*([^*]+)\*\*|\x60([^\x60]+)\x60/g, "$1$2"),
      transcript, segmentIds);
    if (bullet) {
      if (!list) {
        list = document.createElement("ul");
        content.append(list);
      }
      list.append(node);
    } else {
      list = undefined;
      content.append(node);
    }
  }
  return content;
}

function renderAnalysisRecords(data, transcript, segmentIds) {
  const content = document.createDocumentFragment();
  const render = (value, parent) => {
    if (value === null || typeof value !== "object") {
      writeEvidence(parent, typeof value === "string" ? value : JSON.stringify(value), transcript, segmentIds);
      return;
    }
    const collection = document.createElement(Array.isArray(value) ? "ul" : "dl");
    if (!Object.keys(value).length) {
      parent.append("None recorded.");
      return;
    }
    for (const [key, item] of Object.entries(value)) {
      const node = document.createElement(Array.isArray(value) ? "li" : "dd");
      if (!Array.isArray(value)) {
        const label = document.createElement("dt");
        label.textContent = key.replaceAll("_", " ");
        collection.append(label);
      }
      render(item, node);
      collection.append(node);
    }
    parent.append(collection);
  };
  render(data, content);
  return content;
}

let analysisSectionSequence = 0;
async function loadAnalysisSection() {
  const selection = ++analysisSectionSequence;
  const transcript = state.transcript;
  const filename = byId("analysis-section").value;
  const content = byId("analysis-content");
  const current = () => state.transcript === transcript && selection === analysisSectionSequence;
  content.replaceChildren(empty("Loading analysis…"));
  try {
    const response = await fetch(analysisFile(transcript.id, filename));
    if (!response.ok) throw new Error("This analysis section could not be loaded.");
    const segmentIds = new Set(transcript.segments.map((segment) => segment.id));
    const rendered = filename === "session.md"
      ? renderRecap(await response.text(), transcript, segmentIds)
      : renderAnalysisRecords(await response.json(), transcript, segmentIds);
    if (current()) content.replaceChildren(rendered);
  } catch (error) {
    if (current()) content.replaceChildren(empty(error.message));
  }
}
byId("analysis-section").addEventListener("change", loadAnalysisSection);

let checkingAnalysis = null;
async function refreshAnalysis() {
  const transcript = state.transcript;
  if (!transcript || byId("analysis-panel").hidden || checkingAnalysis === transcript ||
      state.analysisStatus === "completed") return;
  checkingAnalysis = transcript;
  try {
    const result = await api(`/api/sessions/${encodeURIComponent(transcript.id)}/analysis`);
    if (state.transcript !== transcript || result.status === state.analysisStatus) return;
    state.analysisStatus = result.status;
    byId("analysis-status").textContent = analysisStates[result.status] || "Analysis unavailable";
    const controls = byId("analysis-controls");
    controls.replaceChildren();
    if (state.operatorEnabled && ["available", "failed"].includes(result.status)) {
      controls.append(action(result.status === "failed" ? "Retry analysis" : "Run analysis", async () => {
        await requestAnalysis(transcript.id, transcript.run_id);
        await refreshAnalysis();
        await refreshJobs();
      }));
    }
    if (result.status === "completed") {
      byId("analysis-result").hidden = false;
      byId("analysis-section").replaceChildren(...analysisSections
        .filter(([filename]) => result.files.includes(filename))
        .map(([filename, label]) => new Option(label, filename)));
      byId("analysis-files").replaceChildren(...result.files.map((filename) => {
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = analysisFile(transcript.id, filename);
        link.download = filename;
        link.textContent = filename;
        item.append(link);
        return item;
      }));
      loadAnalysisSection();
    }
  } catch (error) {
    if (state.transcript === transcript) byId("analysis-status").textContent = error.message;
  } finally {
    if (checkingAnalysis === transcript) checkingAnalysis = null;
  }
}

let selectedAudio = null;
let uploading = false;

function uploadRecording(file, title, reportProgress, reportSent) {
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
    if (title) request.setRequestHeader("X-Session-Title", encodeURIComponent(title.toWellFormed()));
    request.setRequestHeader("X-Auto-Transcribe", "1");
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
    await uploadRecording(selectedAudio, byId("audio-title").value, showProgress, () => {
      showProgress(100);
      status.textContent = "Saving to queue…";
    });
    selectedAudio = null;
    byId("audio-title").value = "";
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
  const activeStages = ["queued", "analyzing", "validating", "retrying"];
  const active = state.jobs.filter((job) => ["uploading", "compressing", "waiting", "queued", "processing"].includes(job.status)
    || activeStages.includes(job.analysis)).length
    + state.analyses.filter((session) => activeStages.includes(session.analysis)).length;
  byId("queue-count").textContent = active ? String(active) : "";
  byId("queue-analysis-paused").hidden = !state.analysisPaused;
  const records = state.jobs.map((job) => {
    const controls = [];
    if (job.status === "waiting") {
      controls.push(action("Transcribe", async () => {
        await post("/api/jobs/start", { id: job.id });
        await refreshJobs();
      }));
    } else if (job.status === "completed" && state.sessions.some((session) => session.id === job.session_id && session.run_id === job.run_id)) {
      controls.push(sessionLink(job.session_id, "Open transcript"));
      if (job.analysis) controls.push(...analysisActions(job.session_id, job.run_id, job.analysis));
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
    if (["completed", "failed"].includes(job.status)) {
      const remove = action("×", async () => {
        if (job.status === "failed" &&
            !window.confirm(`Remove “${job.filename}” and delete its uploaded files?`)) return;
        await post("/api/jobs/remove", { id: job.id, status: job.status });
        await refreshJobs();
      });
      remove.classList.add("queue-remove");
      remove.title = "Remove from queue";
      remove.setAttribute("aria-label", `Remove ${job.filename} from queue`);
      controls.push(remove);
    }
    const message = job.status === "compressing" && state.compressionFormat
      ? `Converting to ${state.compressionFormat}` : job.message;
    return record(sessionHeading(job, job.filename),
      [message, analysisStates[job.analysis], job.warning, job.session_number ? job.filename : ""].filter(Boolean).join(" · "), ...controls);
  });
  for (const session of state.analyses) {
    records.push(record(session.title, analysisStates[session.analysis],
      sessionLink(session.id, "Open transcript"), ...analysisActions(session.id, session.run_id, session.analysis)));
  }
  byId("job-list").replaceChildren(...(records.length ? records : [empty("No jobs yet.")]));
}

function analysisActions(id, runId, status) {
  if (["available", "failed"].includes(status)) {
    return [action(status === "failed" ? "Retry analysis" : "Run analysis", async () => {
      await requestAnalysis(id, runId);
      await refreshJobs();
    })];
  }
  return [analysisLink(id, status === "completed" ? "Open analysis" : "Analysis details")];
}

let checkingJobs = false;
async function refreshJobs() {
  if (!state.operatorEnabled) return;
  if (checkingJobs) return;
  checkingJobs = true;
  try {
    const { jobs, analyses, analysis_paused: paused } = await api("/api/jobs");
    if (JSON.stringify(jobs) === JSON.stringify(state.jobs) &&
        JSON.stringify(analyses) === JSON.stringify(state.analyses) && paused === state.analysisPaused) return;
    const previous = new Set(state.jobs.filter((job) => job.status === "completed").map((job) => job.id));
    state.jobs = jobs;
    state.analyses = analyses;
    state.analysisPaused = paused;
    if (jobs.some((job) => job.status === "completed" && !previous.has(job.id))) await refreshLibrary();
    renderJobs();
  } finally {
    checkingJobs = false;
  }
}

const player = byId("recording");
let pendingPosition = null;
let stopAt = null;

function resetPlayer(available, id) {
  pendingPosition = null;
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

function positionRecording(start, { play = false, end } = {}) {
  if (!state.transcript?.audio_available) return;
  if (player.readyState < 1) {
    pendingPosition = [start, { play, end }];
    return;
  }
  stopAt = play && byId("play-line").checked && end > start ? end / 1000 : null;
  player.currentTime = Math.min(start / 1000, player.duration);
  if (play) player.play().catch(() => notice("The player is positioned at the selected timestamp. Press Play to listen."));
}

player.addEventListener("loadedmetadata", () => {
  player.playbackRate = Number(byId("playback-speed").value);
  if (pendingPosition) {
    const requested = pendingPosition;
    pendingPosition = null;
    positionRecording(...requested);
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

window.addEventListener("hashchange", navigate);
refreshLibrary().then(() => { navigate(); renderJobs(); return refreshJobs(); }).catch((error) => notice(error.message, true));
setInterval(() => {
  refreshJobs().catch(() => {});
  refreshAnalysis();
}, 3000);
