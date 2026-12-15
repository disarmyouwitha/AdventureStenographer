"use strict";

const byId = (id) => document.getElementById(id);
const state = { sessions: [], jobs: [], analyses: [], transcript: null, page: 120, view: null };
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
  state.archivistEnabled = data.archivist_enabled;
  byId("archivist-link").hidden = !state.archivistEnabled;
  const bitrate = data.wav_mp3_kbps;
  byId("audio-file").accept = ".mp3,.wav,.m4a,.flac,.ogg,.opus,.aac" + (bitrate ? ",.w64" : "");
  state.compressionFormat = bitrate ? `${bitrate} kbps${bitrate === 48 ? " mono" : ""} MP3` : "";
  state.operatorEnabled = data.operator_enabled !== false;
  for (const control of ["upload-link", "queue-link", "review-link", "attach-label", "attach-file"]) {
    byId(control).hidden = !state.operatorEnabled;
  }
  byId("audio-unavailable-message").textContent = state.operatorEnabled
    ? "Attach the original recording to play audio from transcript timestamps."
    : "The original recording is unavailable.";
  byId("session-count").textContent = String(state.sessions.length);
  if (state.view === "library" && !libraryQuery) renderLibrary(state.sessions);
}


const menuToggle = byId("menu-toggle");
const sidebarHeader = menuToggle.parentElement;
menuToggle.addEventListener("click", () => {
  const sidebar = byId("sidebar");
  const collapsed = !sidebar.hidden;
  const hadFocus = document.activeElement === menuToggle;
  const destination = collapsed ? byId("main") : sidebarHeader;
  sidebar.hidden = collapsed;
  destination.prepend(menuToggle);
  menuToggle.setAttribute("aria-expanded", String(!collapsed));
  if (hadFocus) menuToggle.focus({ preventScroll: true });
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
  if (state.view === "archivist" && view !== "archivist") closeArchivistStream();
  state.view = view;
  for (const name of ["library", "upload", "queue", "transcript", "review", "world", "world-timeline", "storybook", "archivist"]) {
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
  const text = document.createElement("p");
  text.textContent = segment.text.trim();
  row.append(time, text);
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
  if (!route) {
    location.replace("/campaign-explorer");
    return;
  }
  const params = new URLSearchParams(route);
  const [page] = route.split("&", 1);
  if (route === "library" || route.startsWith("library&")) {
    showLibrary(params.get("q") || "");
    return;
  }
  const id = params.get("session");
  if (state.operatorEnabled && (route === "review" || params.get("view") === "review" && id)) {
    showReview(id);
  } else if (id) {
    const line = params.get("line");
    const citation = line ? { line, run: params.get("run"), seek: params.get("seek") === "1" } : null;
    openSession(id, citation, params.get("view") === "analysis", params.get("q"));
  } else if (page === "storybook" || page === "storybook2") {
    showStorybook(page, params.get("chapter"));
  } else if (state.archivistEnabled && (route === "archivist" || route.startsWith("archivist&"))) {
    showArchivist(params.get("chat"));
  } else if (route === "world-timeline") {
    showTimeline();
  } else if (route === "world" || route.startsWith("world&")) {
    showWorld(state.operatorEnabled ? params.get("preview") : null);
  } else if (route === "queue" && state.operatorEnabled) {
    showView(route);
  } else if (route === "upload" && state.operatorEnabled) {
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

const backToTop = byId("back-to-top");
function updateBackToTop() {
  backToTop.hidden = window.scrollY <= window.innerHeight;
}
window.addEventListener("scroll", updateBackToTop, { passive: true });
window.addEventListener("resize", updateBackToTop);
backToTop.addEventListener("click", () => {
  const heading = state.view && byId(`${state.view}-title`);
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: reduceMotion ? "instant" : "smooth" });
});
updateBackToTop();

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
  staging: "Preparing review",
  review: "Ready for review",
  retrying: "Analysis failed · retry scheduled",
  failed: "Analysis failed",
  completed: "Analysis ready",
  unavailable: "Analysis unavailable",
};

const analysisFailures = {
  authentication: "Codex authentication failed",
  usage_limit: "Codex usage limit reached",
  codex_exit: "Codex exited before completing analysis",
};

const analysisSections = [
  ["session.md", "Session recap"], ["campaign-changes.json", "Campaign changes"],
  ["characters.json", "Characters"], ["world.json", "World"],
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
    byId("analysis-status").textContent = result.failure && analysisFailures[result.failure]
      ? `${analysisFailures[result.failure]} · retry scheduled` : analysisStates[result.status] || "Analysis unavailable";
    const controls = byId("analysis-controls");
    controls.replaceChildren();
    if (state.operatorEnabled && ["available", "failed", "retrying"].includes(result.status)) {
      controls.append(action(result.status === "available" ? "Run analysis" : "Retry now", async () => {
        await requestAnalysis(transcript.id, transcript.run_id);
        await refreshAnalysis();
        await refreshJobs();
      }));
    }
    if (result.files.length) {
      if (state.operatorEnabled) {
        if (result.files.includes("campaign-changes.json")) {
          controls.append(reviewLink(transcript.id, "Review campaign changes"));
        } else if (result.status === "completed") {
          controls.append(action("Run campaign analysis", async () => {
            await requestAnalysis(transcript.id, transcript.run_id);
            state.analysisStatus = null;
            await refreshAnalysis();
          }));
        }
      }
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

function reviewLink(id, label) {
  const link = sessionLink(id, label);
  link.hash += "&view=review";
  return link;
}

function sourceCitation(cite, label) {
  const link = document.createElement("a");
  link.href = "#" + new URLSearchParams({
    session: cite.session_id, run: cite.run_id, line: cite.segment_id, seek: "1",
  });
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = label;
  return link;
}

function operationSummary(operation, names) {
  const name = id => names.get(id) || id;
  const label = operation.name || operation.alias || operation.text;
  if (operation.type === "relationship") {
    return [name(operation.subject_id), operation.predicate.replaceAll("_", " "), name(operation.object_id)]
      .join(" ") + " · " + label;
  }
  if (operation.op === "add_alias") return `Alias for ${name(operation.entity_id)} · ${label}`;
  if (operation.subject_id) return `${name(operation.subject_id)} · ${label}`;
  return label;
}

const campaignCategories = new Map(Object.entries({
  character: "Characters", player: "Players", item: "Items", location: "Locations",
  faction: "Factions", creature: "Creatures", relationship: "Relationships",
  event: "Events", claim: "Findings", other: "Other",
}));

function categoryButtons(container, kinds, select) {
  const counts = new Map();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) || 0) + 1);
  const options = [["", "All", kinds.length], ...Array.from(campaignCategories, ([kind, label]) =>
    [kind, label, counts.get(kind)]).filter(([, , count]) => count)];
  const buttons = options.map(([kind, label, count]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary";
    button.textContent = `${label} ${count}`;
    button.setAttribute("aria-pressed", String(!kind));
    button.addEventListener("click", () => {
      for (const peer of buttons) peer.setAttribute("aria-pressed", String(peer === button));
      select(kind);
    });
    return button;
  });
  container.replaceChildren(...buttons);
  container.hidden = !kinds.length;
}

function findingSupport(support) {
  const label = document.createElement("span");
  label.className = "finding-support";
  label.dataset.support = support;
  label.textContent = support[0].toUpperCase() + support.slice(1);
  return label;
}

function worldPreviewLink(id) {
  const link = document.createElement("a");
  link.className = "secondary action";
  link.href = "#world&" + new URLSearchParams({preview: id});
  link.textContent = "Preview in World";
  return link;
}

async function showReview(id) {
  showView("review");
  const sequence = sessionSequence;
  const content = byId("review-content");
  content.replaceChildren(empty("Loading review…"));
  try {
    if (!id) {
      const { reviews } = await api("/api/campaign/reviews");
      if (sequence !== sessionSequence) return;
      content.replaceChildren(...reviews.map(row => reviewLink(row.id, sessionHeading(row, row.title))));
      if (!reviews.length) content.append(empty("No campaign changes are waiting for review."));
      return;
    }

    const path = `/api/sessions/${encodeURIComponent(id)}/analysis/review`;
    const [result, transcript] = await Promise.all([api(path), api(`/api/sessions/${encodeURIComponent(id)}`)]);
    if (sequence !== sessionSequence) return;
    content.replaceChildren();
    const heading = document.createElement("h2");
    heading.textContent = sessionHeading(transcript, transcript.title);
    content.append(heading);
    if (result.applied) content.append(empty("These changes have been applied to World."));
    const operations = result.applied ? result.decisions : result.proposal.operations;
    const anchors = new Map(transcript.segments.map(segment => [segment.id, segment.start_ms]));
    const previous = new Map(result.previous.statements.map(statement => [statement.id, statement]));
    const entities = new Map([...result.previous.entities, ...operations.filter(op => op.op === "add_entity")]
      .map(entity => [entity.id, entity]));
    const names = new Map(Array.from(entities, ([key, entity]) => [key, entity.name]));
    const approvals = document.createElement("div");
    approvals.className = "toolbar";
    const count = empty("");
    if (!result.applied) {
      count.setAttribute("role", "status");
      approvals.append(count, worldPreviewLink(id));
      content.append(approvals);
    }

    const categories = document.createElement("div");
    categories.className = "toolbar campaign-categories";
    categories.setAttribute("role", "group");
    categories.setAttribute("aria-label", "Review categories");
    const scroll = document.createElement("div");
    scroll.className = "review-comparison";
    scroll.tabIndex = 0;
    scroll.setAttribute("role", "region");
    scroll.setAttribute("aria-label", "Campaign change comparison");
    const table = document.createElement("table");
    const headers = table.createTHead().insertRow();
    const columns = result.applied ? ["Record", "Previous", "Applied"] : ["", "Record", "Current", "Proposed"];
    for (const column of columns) {
      const header = document.createElement("th");
      header.scope = "col";
      if (column) header.textContent = column;
      else header.setAttribute("aria-label", "Include");
      headers.append(header);
    }
    const body = table.createTBody();
    scroll.append(table);
    if (operations.length) content.append(categories, scroll);

    const entries = operations.map(operation => {
      const prior = previous.get(operation.supersedes);
      const entity = entities.get(operation.entity_id || operation.subject_id);
      const kind = operation.type || (operation.op === "add_alias" ? entity?.type : prior?.type) || "other";
      const title = operation.name || entity?.name || (prior && names.get(prior.subject_id)) ||
        operation.event_type?.replaceAll("_", " ") || "Finding";
      const row = body.insertRow();
      const include = document.createElement("input");
      include.type = "checkbox";
      include.checked = true;
      include.setAttribute("aria-label", `Include ${operationSummary(operation, names)}`);
      if (!result.applied) row.insertCell().append(include);
      const record = document.createElement("th");
      record.scope = "row";
      record.append(title, empty(operation.op === "correct" ? "Update" : operation.op === "retract" ? "Retraction" :
        operation.op === "add_alias" ? "New alias" : operation.op === "add_entity" ? "New record" : "New finding"));
      row.append(record);
      const current = row.insertCell();
      if (prior) {
        current.append(operationSummary(prior, names));
        if (prior.support) current.append(findingSupport(prior.support));
        const sources = document.createElement("div");
        sources.className = "toolbar comparison-sources";
        prior.evidence.forEach((cite, index) => sources.append(sourceCitation(cite, `Source ${index + 1}`)));
        current.append(sources);
      } else if (operation.op === "add_alias" && entity?.aliases.length) {
        current.textContent = entity.aliases.join(", ");
      } else {
        current.append(empty(operation.op === "add_alias" ? "No prior aliases" : "—"));
      }
      const proposed = row.insertCell();
      const label = document.createElement("p");
      const describe = draft => {
        if (draft.type === "relationship" && typeof draft.predicate === "string") return operationSummary(draft, names);
        return draft.name || draft.alias || draft.text || "";
      };
      label.textContent = describe(operation);
      proposed.append(label);
      let support = operation.support ? findingSupport(operation.support) : null;
      if (support) proposed.append(support);
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = result.applied ? "Evidence" : "Evidence and edit";
      const evidence = document.createElement("div");
      evidence.className = "toolbar comparison-sources";
      for (const cite of operation.evidence) evidence.append(sourceCitation(cite, timestamp(anchors.get(cite.segment_id))));
      details.append(summary, evidence);
      proposed.append(details);
      const edit = document.createElement("textarea");
      const editableField = ["name", "alias", "text"].find(field => typeof operation[field] === "string");
      if (!result.applied) {
        const advanced = document.createElement("details");
        const advancedTitle = document.createElement("summary");
        advancedTitle.textContent = "Edit proposed data";
        edit.setAttribute("aria-label", "Proposed data for " + operation.id);
        edit.rows = 8;
        edit.value = JSON.stringify(operation, null, 2);
        advanced.append(advancedTitle, edit);
        details.append(advanced);
        if (editableField) {
          const field = document.createElement("label");
          field.className = "review-edit";
          const input = document.createElement(editableField === "text" ? "textarea" : "input");
          if (editableField === "text") input.rows = 3;
          input.value = operation[editableField];
          input.addEventListener("input", () => {
            try {
              const draft = JSON.parse(edit.value);
              draft[editableField] = input.value;
              edit.value = JSON.stringify(draft, null, 2);
              label.textContent = describe(draft);
            } catch {
              advanced.open = true;
            }
          });
          edit.addEventListener("change", () => {
            try {
              const draft = JSON.parse(edit.value);
              input.value = draft[editableField] ?? "";
              label.textContent = describe(draft);
              if (support && typeof draft.support === "string" && draft.support) {
                const updatedSupport = findingSupport(draft.support);
                support.replaceWith(updatedSupport);
                support = updatedSupport;
              }
            } catch { advanced.open = true; }
          });
          field.append(editableField === "text" ? "Finding" : editableField === "name" ? "Name" : "Alias", input);
          details.insertBefore(field, advanced);
        }
      }
      return { operation, include, edit, kind, row };
    });
    categoryButtons(categories, entries.map(entry => entry.kind), kind => {
      for (const entry of entries) entry.row.hidden = Boolean(kind && entry.kind !== kind);
    });
    if (!entries.length) content.append(empty("This session proposed no campaign changes."));
    if (!result.applied) {
      async function applyChanges(selection) {
        const approved = selection.map(({operation, edit}) => {
          try {
            return JSON.parse(edit.value);
          } catch {
            throw new Error(`Fix the JSON for ${operation.id} before applying.`);
          }
        });
        approveAll.disabled = applySelected.disabled = true;
        try {
          await post("/api/campaign/review/apply", { id, run_id: transcript.run_id, operations: approved });
          refreshJobs().catch(() => {});
          if (sequence === sessionSequence) await showReview(id);
        } finally {
          approveAll.disabled = applySelected.disabled = false;
        }
      }
      const applySelected = action("Apply selected changes to World", () =>
        applyChanges(entries.filter(entry => entry.include.checked)));
      const approveAll = action("Approve All", () => {
        const includesUnchecked = entries.some(entry => !entry.include.checked);
        const uncheckedNote = includesUnchecked ? " This includes unchecked changes." : "";
        if (window.confirm(`Apply all ${entries.length} proposed changes to World?${uncheckedNote}`)) {
          return applyChanges(entries);
        }
      });
      approveAll.className = "primary";
      function updateCount() {
        const selected = entries.filter(entry => entry.include.checked).length;
        count.textContent = `${selected} of ${entries.length} proposed changes selected`;
      }
      for (const entry of entries) entry.include.addEventListener("change", updateCount);
      updateCount();
      if (entries.length) approvals.append(approveAll);
      approvals.append(applySelected);
    }
  } catch (error) {
    if (sequence === sessionSequence) content.replaceChildren(empty(error.message));
  }
}

let worldSnapshot = null;
let worldSelected = null;
let worldOverview = false;
let worldSources = new Map();
let worldMode = "records";
let worldGraphPage = 0;
const worldGraphPath = [];

function renderWorldHistory(model, names) {
  const wrapper = byId("world-history");
  const content = byId("world-history-content");
  content.replaceChildren();
  wrapper.hidden = model.history.length === 0;
  const groups = new Map();
  for (const operation of model.history) {
    const id = operation.evidence[0].session_id;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(operation);
  }
  for (const [id, operations] of [...groups].reverse()) {
    const session = state.sessions.find(row => row.id === id);
    const group = document.createElement("details");
    const heading = document.createElement("summary");
    heading.textContent = (session ? sessionHeading(session, session.title) : "Session") + ` · ${operations.length} changes`;
    const items = document.createElement("ul");
    for (const operation of operations) {
      const item = document.createElement("li");
      item.append(operation.op.replaceAll("_", " ") + " · " + operationSummary(operation, names) + " ");
      operation.evidence.forEach((cite, index) => item.append(sourceCitation(cite, `[${index + 1}]`), " "));
      items.append(item);
    }
    group.append(heading, items);
    content.append(group);
  }
}

function worldReferences(statement) {
  return [statement.subject_id, statement.object_id,
    ...(statement.participants || []).map(participant => participant.entity_id)].filter(Boolean);
}

function worldIndex(model) {
  const { entities, statements, preview } = model;
  const names = new Map(entities.map(entity => [entity.id, entity.name]));
  const linked = new Map();
  for (const statement of statements) {
    for (const id of new Set(worldReferences(statement))) {
      if (!linked.has(id)) linked.set(id, []);
      linked.get(id).push(statement);
    }
  }
  const records = new Map();
  for (const entity of [...entities].sort((left, right) => left.name.localeCompare(right.name))) {
    const related = linked.get(entity.id) || [];
    records.set(entity.id, { entry: entity, label: entity.name, related,
      search: [entity.name, entity.type, ...entity.aliases, ...related.map(row => operationSummary(row, names))] });
  }
  for (const statement of statements) {
    const label = operationSummary(statement, names);
    records.set(statement.id, { entry: statement, label,
      search: [label, statement.type, statement.support, ...worldReferences(statement).map(id => names.get(id))] });
  }
  return { records, names, changed: new Set(preview?.changed_ids) };
}

function worldEvidence(entry, parent, cache = worldSources) {
  const details = document.createElement("details");
  const heading = document.createElement("summary");
  const count = entry.evidence.length;
  heading.textContent = `Transcript evidence · ${count}`;
  const links = document.createElement("ol");
  links.className = "world-evidence";
  const citations = entry.evidence.map((cite, index) => {
    const session = state.sessions.find(row => row.id === cite.session_id);
    const label = session?.session_number ? `Session ${session.session_number}` : `Source ${index + 1}`;
    const row = document.createElement("li");
    const link = sourceCitation(cite, label);
    row.append(link);
    links.append(row);
    return {cite, link, row, label};
  });
  details.append(heading, links);
  details.addEventListener("toggle", () => {
    if (!details.open) return;
    for (const {cite, link, row, label} of citations) {
      if (!cache.has(cite.session_id)) {
        const request = api(`/api/sessions/${encodeURIComponent(cite.session_id)}`).then(transcript => ({
          runId: transcript.run_id, lines: new Map(transcript.segments.map(line => [line.id, line])),
        }));
        cache.set(cite.session_id, request);
      }
      cache.get(cite.session_id).then(source => {
        const line = source.runId === cite.run_id && source.lines.get(cite.segment_id);
        if (!line) return;
        link.textContent = `${label} · ${timestamp(line.start_ms)}`;
        const excerpt = document.createElement("blockquote");
        excerpt.textContent = line.text;
        row.append(excerpt);
      }).catch(() => { cache.delete(cite.session_id); });
    }
  }, {once: true});
  parent.append(details);
}

function openWorldRecord(id, focusTarget) {
  const list = byId("world-records");
  const changedRecord = worldSelected !== id;
  worldOverview = false;
  if (changedRecord) worldGraphPage = 0;
  if (![...list.children].some(node => node.dataset.recordId === id)) {
    byId("world-search").value = "";
    byId("world-category").value = "";
    worldSelected = id;
    renderWorld();
  } else {
    showWorldRecord(id);
  }
  if (focusTarget) byId(focusTarget).querySelector("h2").focus({preventScroll: focusTarget === "world-graph"});
}

function worldGraphNeighbors(record) {
  const { entry, related } = record;
  const neighbors = new Map();
  function connect(target, label, direction = "", proposed = false) {
    if (target === entry.id || !worldSnapshot.records.has(target)) return;
    if (!neighbors.has(target)) neighbors.set(target, []);
    neighbors.get(target).push({label, direction, proposed});
  }
  if (related) {
    for (const relationship of related.filter(row => row.type === "relationship")) {
      const outgoing = relationship.subject_id === entry.id;
      connect(outgoing ? relationship.object_id : relationship.subject_id,
        relationship.predicate.replaceAll("_", " "), outgoing ? "Outgoing" : "Incoming", worldSnapshot.changed.has(relationship.id));
    }
    for (const event of related.filter(row => row.type === "event")) {
      const roles = event.participants.filter(participant => participant.entity_id === entry.id)
        .map(participant => participant.role.replaceAll("_", " "));
      connect(event.id, [...new Set(roles)].join(", "));
    }
  } else if (entry.type === "relationship") {
    connect(entry.subject_id, "Subject", "←");
    connect(entry.object_id, "Object", "→");
  } else if (entry.type === "event") {
    for (const participant of entry.participants) connect(participant.entity_id, participant.role.replaceAll("_", " "));
  } else {
    connect(entry.subject_id, "About");
  }
  return [...neighbors];
}

function renderWorldOverview(panel) {
  const { records, changed } = worldSnapshot;
  const adjacent = new Map();
  const links = [];
  function connect(from, to, link) {
    if (!records.has(from) || !records.has(to)) return;
    links.push({from, to, proposed: changed.has(from) || changed.has(to) || changed.has(link)});
    if (!adjacent.has(from)) adjacent.set(from, new Set());
    if (!adjacent.has(to)) adjacent.set(to, new Set());
    adjacent.get(from).add(to);
    adjacent.get(to).add(from);
  }
  for (const {entry} of records.values()) {
    if (entry.type === "relationship") connect(entry.subject_id, entry.object_id, entry.id);
    if (entry.type === "event") {
      for (const participant of entry.participants) connect(entry.id, participant.entity_id, entry.id);
    }
  }
  if (!links.length) {
    panel.append(empty("No relationships or events connect these records yet."));
    return;
  }

  const networkByNode = new Map();
  const networks = [];
  for (const id of [...adjacent.keys()].sort((left, right) => adjacent.get(right).size - adjacent.get(left).size)) {
    if (networkByNode.has(id)) continue;
    const nodes = [id];
    const network = {nodes, links: []};
    networkByNode.set(id, network);
    for (const node of nodes) {
      for (const target of adjacent.get(node)) {
        if (networkByNode.has(target)) continue;
        networkByNode.set(target, network);
        nodes.push(target);
      }
    }
    networks.push(network);
  }
  for (const link of links) networkByNode.get(link.from).links.push(link);
  panel.append(empty(`${adjacent.size} connected records · ${links.length} connections`));
  for (const {nodes, links: edges} of networks) {
    const columns = Math.min(6, Math.ceil(Math.sqrt(nodes.length)));
    const width = columns * 145;
    const height = Math.ceil(nodes.length / columns) * 106;
    const positions = new Map(nodes.map((id, index) => [id,
      {x: (index % columns + .5) * 145, y: (Math.floor(index / columns) + .5) * 106}]));
    const viewport = document.createElement("div");
    viewport.className = "world-network-viewport";
    const frame = document.createElement("div");
    frame.className = "world-graph-frame world-network-frame";
    frame.style.setProperty("--network-width", `${width}px`);
    frame.style.setProperty("--network-height", `${height}px`);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("aria-hidden", "true");
    frame.append(svg);
    for (const {from, to, proposed} of edges) {
      const start = positions.get(from);
      const end = positions.get(to);
      const edge = document.createElementNS(svg.namespaceURI, "path");
      edge.setAttribute("d", from === to ?
        `M ${start.x} ${start.y} c 76 -56, -76 -56, 0 0` :
        `M ${start.x} ${start.y} L ${end.x} ${end.y}`);
      if (proposed) edge.classList.add("proposed");
      svg.append(edge);
    }
    for (const [id, {x, y}] of positions) {
      const {entry, label} = records.get(id);
      const node = document.createElement("button");
      node.type = "button";
      node.className = "world-graph-node secondary";
      node.title = label;
      node.style.setProperty("--node-x", `${x}px`);
      node.style.setProperty("--node-y", `${y}px`);
      const title = document.createElement("strong");
      title.textContent = label;
      node.append(title, empty(campaignCategories.get(entry.type) + (changed.has(id) ? " · Proposed" : "")));
      node.addEventListener("click", () => openWorldRecord(id, "world-graph"));
      frame.append(node);
    }
    viewport.append(frame);
    panel.append(viewport);
  }
}

function renderWorldGraph() {
  const panel = byId("world-graph");
  const record = worldSnapshot?.records.get(worldSelected);
  panel.hidden = worldMode !== "connections" || !worldSnapshot ||
    (!worldOverview && (!record || byId("world-detail").hidden));
  if (panel.hidden) return;

  const heading = document.createElement("h2");
  heading.textContent = worldOverview ? "All connections" : `Connections for ${record.label}`;
  heading.tabIndex = -1;
  const bar = document.createElement("div");
  bar.className = "toolbar world-graph-heading";
  bar.append(heading);
  if (worldGraphPath.length) {
    bar.append(action("Back", () => openWorldRecord(worldGraphPath.pop(), "world-graph")));
  }
  panel.replaceChildren(bar);
  if (worldOverview) {
    renderWorldOverview(panel);
    return;
  }
  bar.append(action("Clear selection", () => {
    worldSelected = null;
    worldOverview = true;
    worldGraphPage = 0;
    worldGraphPath.length = 0;
    renderWorld();
    panel.querySelector("h2").focus({preventScroll: true});
  }));

  const neighbors = worldGraphNeighbors(record);
  if (!neighbors.length) {
    panel.append(empty("No relationships or events connect this record yet."));
    return;
  }

  const pageSize = 8;
  const first = worldGraphPage * pageSize;
  const visible = neighbors.slice(first, first + pageSize);
  const frame = document.createElement("div");
  frame.className = "world-graph-frame";
  frame.dataset.rows = String(Math.ceil(visible.length / 2));
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  frame.append(svg);

  const center = document.createElement("div");
  center.className = "world-graph-node world-graph-center";
  const centerTitle = document.createElement("strong");
  centerTitle.textContent = record.label;
  center.append(centerTitle, empty(campaignCategories.get(record.entry.type)));
  frame.append(center);

  visible.forEach(([id, links], index) => {
    const right = index % 2;
    const slots = right ? Math.floor(visible.length / 2) : Math.ceil(visible.length / 2);
    const y = (Math.floor(index / 2) + .5) * 100 / slots;
    const linked = worldSnapshot.records.get(id);
    const proposed = worldSnapshot.changed.has(id) || links.some(link => link.proposed);
    const edge = document.createElementNS("http://www.w3.org/2000/svg", "path");
    edge.setAttribute("d", right ? `M 64 50 C 68 50, 66 ${y}, 70 ${y}` : `M 36 50 C 32 50, 34 ${y}, 30 ${y}`);
    if (proposed) edge.classList.add("proposed");
    svg.append(edge);

    const node = document.createElement("button");
    node.type = "button";
    node.className = "world-graph-node secondary";
    node.style.setProperty("--node-x", right ? "84%" : "16%");
    node.style.setProperty("--node-y", `${y}%`);
    const title = document.createElement("strong");
    title.textContent = linked.label;
    const descriptions = links.map(({direction, label}) => [direction, label].filter(Boolean).join(" · "));
    const description = links.length > 1 ? `${links.length} links` :
      descriptions[0];
    node.append(title, empty(description), empty(campaignCategories.get(linked.entry.type) + (proposed ? " · Proposed" : "")));
    node.setAttribute("aria-label", [linked.label, ...descriptions, proposed ? "Proposed" : ""].filter(Boolean).join(", "));
    node.addEventListener("click", () => {
      worldGraphPath.push(worldSelected);
      openWorldRecord(id, "world-graph");
    });
    frame.append(node);
  });
  panel.append(frame);
  if (neighbors.length > pageSize) {
    const navigation = document.createElement("div");
    navigation.className = "toolbar world-graph-heading";
    function pageButton(label, direction, disabled) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "secondary";
      button.textContent = label;
      button.disabled = disabled;
      button.addEventListener("click", () => {
        worldGraphPage += direction;
        renderWorldGraph();
        panel.querySelector("h2").focus({preventScroll: true});
      });
      return button;
    }
    navigation.append(empty(`Showing ${first + 1}–${first + visible.length} of ${neighbors.length} connections`),
      pageButton("Previous", -1, first === 0), pageButton("Next", 1, first + visible.length === neighbors.length));
    panel.append(navigation);
  }
}

function showWorldRecord(id, focus = false) {
  const { records, names, changed } = worldSnapshot;
  const { entry, label, related } = records.get(id);
  if (worldSelected !== id) worldGraphPage = 0;
  worldOverview = false;
  worldSelected = id;
  const list = byId("world-records");
  for (const button of list.children) {
    const selected = button.dataset.recordId === id;
    button.setAttribute("aria-pressed", String(selected));
    if (!selected) continue;
    const bounds = list.getBoundingClientRect();
    const row = button.getBoundingClientRect();
    if (row.top < bounds.top) list.scrollTop += row.top - bounds.top - 4;
    else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom + 4;
  }

  const panel = byId("world-detail");
  panel.hidden = false;
  const heading = document.createElement("h2");
  heading.tabIndex = -1;
  heading.textContent = label;
  const category = campaignCategories.get(entry.type);
  panel.replaceChildren(empty(changed.has(id) ? category + " · Proposed" : category), heading);
  if (entry.support) panel.append(findingSupport(entry.support));
  if (entry.aliases?.length) panel.append(empty("Also known as " + entry.aliases.join(", ")));
  worldEvidence(entry, panel);

  function recordLink(target, text) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary";
    button.textContent = text;
    button.addEventListener("click", () => openWorldRecord(target, "world-detail"));
    return button;
  }

  const connections = document.createElement("div");
  connections.className = "world-related";
  if (related) {
    for (const statement of related.filter(row => row.type === "relationship")) {
      const outgoing = statement.subject_id === id;
      const target = outgoing ? statement.object_id : statement.subject_id;
      const row = document.createElement("div");
      row.className = "world-connection";
      const summary = document.createElement("div");
      summary.className = "toolbar";
      summary.append(outgoing ? "→" : "←", statement.predicate.replaceAll("_", " "),
        recordLink(target, names.get(target)), findingSupport(statement.support));
      if (changed.has(statement.id)) summary.append(empty("Proposed"));
      row.append(summary, statement.text);
      worldEvidence(statement, row);
      connections.append(row);
    }
  } else {
    for (const target of new Set(worldReferences(entry))) connections.append(recordLink(target, names.get(target)));
  }
  if (connections.childElementCount) {
    const title = document.createElement("h3");
    title.textContent = related ? "Connections" : "Related records";
    panel.append(title, connections);
  }
  for (const [type, title] of [["claim", "Findings"], ["event", "Events"]]) {
    const group = related?.filter(statement => statement.type === type);
    if (!group?.length) continue;
    const section = document.createElement("h3");
    section.textContent = title;
    const rows = document.createElement("div");
    rows.className = "world-related";
    for (const statement of group) {
      const row = document.createElement("div");
      row.className = "world-connection";
      const summary = document.createElement("p");
      summary.append(statement.text, " ", findingSupport(statement.support));
      if (changed.has(statement.id)) summary.append(" Proposed");
      row.append(summary);
      worldEvidence(statement, row);
      rows.append(row);
    }
    panel.append(section, rows);
  }
  renderWorldGraph();
  if (focus) (worldMode === "connections" ? byId("world-graph").querySelector("h2") : heading).focus();
}

function renderWorld() {
  if (!worldSnapshot) return;
  const terms = byId("world-search").value.trim().toLowerCase();
  const category = byId("world-category").value;
  const { records, changed } = worldSnapshot;
  const matches = [...records.values()].filter(({entry, search}) =>
    (!category || entry.type === category) && search.join(" ").toLowerCase().includes(terms));
  const count = byId("world-match-count");
  count.textContent = matches.length ? `${matches.length} matching ${matches.length === 1 ? "record" : "records"}` : "No matching World records.";
  const selected = matches.find(({entry}) => entry.id === worldSelected) ??
    matches.find(({entry}) => entry.type === "character") ?? matches[0];
  const list = byId("world-records");
  list.replaceChildren(...matches.map(({entry, label}) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary world-record";
    button.dataset.recordId = entry.id;
    button.append(label, empty([campaignCategories.get(entry.type), changed.has(entry.id) ? "Proposed" : entry.support]
      .filter(Boolean).join(" · ")));
    button.addEventListener("click", () => {
      worldGraphPath.length = 0;
      showWorldRecord(entry.id, window.matchMedia("(max-width: 650px)").matches);
    });
    return button;
  }));
  if (selected && !worldOverview) {
    if (worldSelected !== selected.entry.id) worldGraphPath.length = 0;
    showWorldRecord(selected.entry.id);
  } else {
    byId("world-detail").hidden = true;
    renderWorldGraph();
  }
}

async function loadWorld(preview = "") {
  const sequence = sessionSequence;
  const through = byId("world-through").value;
  const banner = byId("world-preview");
  banner.hidden = true;
  byId("world-history-filter").hidden = Boolean(preview);
  try {
    const model = await api("/api/campaign/world?" + new URLSearchParams(preview ? {preview} : {through}));
    if (state.view !== "world" || sequence !== sessionSequence || through !== byId("world-through").value) return;
    worldSnapshot = worldIndex(model);
    worldGraphPath.length = 0;
    worldGraphPage = 0;
    if (model.preview) {
      banner.replaceChildren(`Session ${model.preview.session_number} proposal preview. Approval is pending. `,
        reviewLink(model.preview.session_id, "Open Session Review"));
      banner.hidden = false;
    }
    const category = byId("world-category");
    const selected = category.value;
    const counts = new Map();
    for (const {entry} of worldSnapshot.records.values()) counts.set(entry.type, (counts.get(entry.type) || 0) + 1);
    category.replaceChildren(new Option(`All records (${worldSnapshot.records.size})`, ""));
    for (const [kind, label] of campaignCategories) {
      if (counts.has(kind)) category.add(new Option(`${label} (${counts.get(kind)})`, kind));
    }
    category.value = counts.has(selected) ? selected : "";
    renderWorldHistory(model, worldSnapshot.names);
    const isEmpty = worldSnapshot.records.size === 0;
    byId("world-explorer").hidden = isEmpty;
    const emptyMessage = preview ? "This proposal has no World records." :
      through ? "No campaign changes have been approved through this session." : "No campaign changes have been approved yet.";
    byId("world-status").textContent = isEmpty ? emptyMessage : "";
    renderWorld();
  } catch (error) {
    if (state.view === "world" && sequence === sessionSequence && through === byId("world-through").value) {
      worldSnapshot = null;
      byId("world-explorer").hidden = true;
      byId("world-history").hidden = true;
      byId("world-status").textContent = error.message;
    }
  }
}

async function showWorld(preview) {
  showView("world");
  const sequence = sessionSequence;
  const sessions = [...new Set(state.sessions.map(session => session.session_number).filter(Boolean))];
  byId("world-through").replaceChildren(new Option("Latest approved", ""),
    ...sessions.map(number => new Option(`Session ${number}`, number)));
  worldSnapshot = null;
  worldSources = new Map();
  const source = byId("world-source");
  source.replaceChildren(new Option("Approved World", ""));
  byId("world-source-controls").hidden = true;
  byId("world-explorer").hidden = true;
  byId("world-history").hidden = true;
  byId("world-status").textContent = "Loading World…";
  loadWorld(preview || "");
  if (!state.operatorEnabled) return;
  try {
    const { reviews } = await api("/api/campaign/reviews");
    if (sequence !== sessionSequence) return;
    for (const review of reviews) source.add(new Option(`Session ${review.session_number} proposal`, review.id));
    if (preview && !reviews.some(review => review.id === preview)) source.add(new Option("Unavailable proposal", preview));
    source.value = preview || "";
    byId("world-source-controls").hidden = !reviews.length && !preview;
  } catch (error) {
    if (sequence === sessionSequence) notice(error.message, true);
  }
}
byId("world-source").addEventListener("change", event => {
  const preview = event.target.value;
  location.hash = preview ? "world&" + new URLSearchParams({preview}) : "world";
});
byId("world-through").addEventListener("change", () => loadWorld());
byId("world-search").addEventListener("input", () => renderWorld());
byId("world-category").addEventListener("change", () => renderWorld());
const worldModeButtons = document.querySelectorAll("[data-world-mode]");
for (const button of worldModeButtons) {
  button.addEventListener("click", () => {
    worldMode = button.dataset.worldMode;
    for (const mode of worldModeButtons) mode.setAttribute("aria-pressed", String(mode === button));
    if (worldMode === "records" && worldOverview) {
      worldOverview = false;
      renderWorld();
    } else {
      renderWorldGraph();
    }
  });
}

let timelineEvents = [];
let timelineSources = new Map();
let timelineMode = "session";

function timelineTypeLabel(type) {
  const label = type.replaceAll("_", " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function timelineEventCard({entry, number, people}) {
  const card = document.createElement("article");
  card.className = "timeline-event";
  const meta = document.createElement("div");
  meta.className = "toolbar";
  meta.append(empty(`${number ? `Session ${number}` : "Session unknown"} · ${timelineTypeLabel(entry.event_type)}`),
    findingSupport(entry.support));
  const description = document.createElement("p");
  description.textContent = entry.text;
  card.append(meta, description);
  if (people.length) card.append(empty(people.join(" · ")));
  worldEvidence(entry, card, timelineSources);
  return card;
}

function renderTimeline() {
  const term = byId("timeline-search").value.trim().toLowerCase();
  const type = byId("timeline-type").value;
  const events = timelineEvents.filter(row => (!type || row.entry.event_type === type) && row.search.includes(term));
  byId("timeline-status").textContent = events.length
    ? `${events.length} ${events.length === 1 ? "event" : "events"}`
    : "No matching events.";
  const sessions = new Map();
  const types = new Map();
  for (const event of events) {
    if (!sessions.has(event.number)) sessions.set(event.number, []);
    if (!types.has(event.entry.event_type)) types.set(event.entry.event_type, []);
    sessions.get(event.number).push(event);
    types.get(event.entry.event_type).push(event);
  }
  const groups = timelineMode === "session" ? sessions :
    new Map([...types].sort(([left], [right]) => left.localeCompare(right)));
  const groupList = byId("timeline-groups");
  const bars = byId("timeline-bars");
  groupList.replaceChildren();
  bars.replaceChildren();
  byId("timeline-overview").hidden = timelineMode !== "session" || !sessions.size;
  const highest = Math.max(1, ...Array.from(sessions.values(), events => events.length));

  for (const [key, members] of groups) {
    const group = document.createElement("details");
    group.className = "timeline-group card";
    const heading = document.createElement("summary");
    const label = timelineMode === "session" ? (key ? `Session ${key}` : "Session unknown") : timelineTypeLabel(key);
    const title = document.createElement("strong");
    title.textContent = label;
    heading.append(title, empty(`${members.length} ${members.length === 1 ? "event" : "events"}`));
    if (timelineMode === "session" && members[0].title) heading.append(empty(members[0].title));
    const content = document.createElement("div");
    content.className = "timeline-event-list";
    function populate() {
      if (!content.childElementCount) content.append(...members.map(timelineEventCard));
    }
    group.append(heading, content);
    group.addEventListener("toggle", () => { if (group.open) populate(); });
    groupList.append(group);
    if (groups.size === 1) {
      populate();
      group.open = true;
    }
    if (timelineMode === "session") {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "timeline-bar";
      button.setAttribute("aria-label", `${label}, ${members.length} ${members.length === 1 ? "event" : "events"}`);
      const mark = document.createElement("span");
      mark.setAttribute("aria-hidden", "true");
      mark.style.height = `${members.length / highest * 100}%`;
      const track = document.createElement("span");
      track.className = "timeline-track";
      track.append(mark);
      button.append(track, key || "?");
      button.addEventListener("click", () => {
        populate();
        group.open = true;
        heading.focus({preventScroll: true});
        group.scrollIntoView({block: "start"});
      });
      bars.append(button);
    }
  }
}

const storybookRequests = new Map();
let renderedStorybook;

function renderStorybook(edition, story) {
  byId("storybook-book-title").textContent = story.title;
  byId("storybook-introduction").textContent = story.introduction;
  const links = byId("storybook-chapter-links");
  const chapters = byId("storybook-chapters");
  links.replaceChildren();
  chapters.replaceChildren();
  story.chapters.forEach((chapter, index) => {
    const number = index + 1;
    const entry = document.createElement("li");
    const link = document.createElement("a");
    link.href = `#${edition}&chapter=${number}`;
    link.textContent = chapter.title;
    entry.append(link);
    links.append(entry);

    const section = document.createElement("section");
    section.className = "storybook-chapter";
    const heading = document.createElement("h3");
    heading.id = `storybook-chapter-${number}`;
    heading.tabIndex = -1;
    heading.textContent = chapter.title;
    section.setAttribute("aria-labelledby", heading.id);
    section.append(heading);
    for (const text of chapter.paragraphs) {
      const paragraph = document.createElement("p");
      paragraph.textContent = text;
      section.append(paragraph);
    }
    chapters.append(section);
  });
}

async function showStorybook(edition, chapter) {
  showView("storybook");
  const sequence = sessionSequence;
  const title = byId("storybook-title");
  const status = byId("storybook-status");
  const content = byId("storybook-content");
  title.textContent = edition === "storybook2" ? "Storybook 2" : "Storybook";
  content.hidden = renderedStorybook !== edition;
  status.textContent = "";
  if (content.hidden) {
    status.textContent = "Opening the Storybook…";
    if (!storybookRequests.has(edition)) {
      storybookRequests.set(edition, api(`/api/${edition}`).catch(error => {
        storybookRequests.delete(edition);
        throw error;
      }));
    }
    try {
      const story = await storybookRequests.get(edition);
      if (sequence !== sessionSequence) return;
      renderStorybook(edition, story);
      renderedStorybook = edition;
      content.hidden = false;
      status.textContent = "";
    } catch (error) {
      if (sequence === sessionSequence) status.textContent = error.message;
      return;
    }
  }

  const heading = (chapter && byId(`storybook-chapter-${chapter}`)) || title;
  heading.focus({preventScroll: true});
  heading.scrollIntoView({block: "start"});
}

async function showTimeline() {
  showView("world-timeline");
  const sequence = sessionSequence;
  byId("timeline-controls").hidden = true;
  byId("timeline-overview").hidden = true;
  byId("timeline-groups").replaceChildren();
  byId("timeline-status").textContent = "Loading campaign events…";
  try {
    const model = await api("/api/campaign/world");
    if (sequence !== sessionSequence) return;
    const sessions = new Map(state.sessions.map(session => [session.id, session]));
    const names = new Map(model.entities.map(entity => [entity.id, entity.name]));
    timelineSources = new Map();
    timelineEvents = model.statements.filter(entry => entry.type === "event").map(entry => {
      const session = sessions.get(entry.evidence[0]?.session_id);
      const number = model.provenance?.[entry.id]?.introduced_in_session ?? session?.session_number;
      const people = [...new Set(entry.participants.map(participant => names.get(participant.entity_id)).filter(Boolean))];
      return {entry, number, title: session?.session_title, people,
        search: [entry.text, timelineTypeLabel(entry.event_type), ...people, number && `session ${number}`]
          .join(" ").toLowerCase()};
    }).sort((left, right) => (left.number ?? Infinity) - (right.number ?? Infinity));
    const type = byId("timeline-type");
    const selected = type.value;
    const types = [...new Set(timelineEvents.map(({entry}) => entry.event_type))].sort();
    type.replaceChildren(new Option("All event types", ""),
      ...types.map(key => new Option(timelineTypeLabel(key), key)));
    type.value = types.includes(selected) ? selected : "";
    byId("timeline-controls").hidden = !timelineEvents.length;
    renderTimeline();
  } catch (error) {
    if (sequence === sessionSequence) byId("timeline-status").textContent = error.message;
  }
}

byId("timeline-search").addEventListener("input", renderTimeline);
byId("timeline-type").addEventListener("change", renderTimeline);
const timelineModeButtons = document.querySelectorAll("[data-timeline-mode]");
for (const button of timelineModeButtons) {
  button.addEventListener("click", () => {
    timelineMode = button.dataset.timelineMode;
    for (const mode of timelineModeButtons) mode.setAttribute("aria-pressed", String(mode === button));
    renderTimeline();
  });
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

const codexActivities = {
  started: "Codex started",
  tool_started: "Codex started a workspace command",
  tool_finished: "Codex finished a workspace command",
  files_updated: "Codex updated workspace files",
  update: "Codex posted an update",
  finished: "Codex finished its turn",
};

function queueAnalysisStatus(job) {
  if (job.analysis_blocker) return `Waiting for Session ${job.analysis_blocker.session_number} review`;
  const failure = analysisFailures[job.analysis_failure];
  return failure ? `${failure} · retry scheduled` : analysisStates[job.analysis];
}

function queueAnalysisProgress(row, job) {
  const progress = job.analysis_progress;
  if (!progress?.started_at) return row;
  const elapsed = document.createElement("time");
  elapsed.dataset.analysisSince = progress.started_at;
  const format = new Intl.DateTimeFormat(undefined, {hour: "numeric", minute: "2-digit", second: "2-digit"});
  const activity = codexActivities[progress.activity];
  const detail = empty("");
  detail.append("Elapsed ", elapsed, " · ", activity && progress.activity_at
    ? `Last activity ${format.format(new Date(progress.activity_at))} · ${activity}` : "Waiting for Codex activity");
  row.firstElementChild.append(detail);
  return row;
}

function updateQueueElapsed() {
  for (const elapsed of document.querySelectorAll("#job-list [data-analysis-since]")) {
    const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(elapsed.dataset.analysisSince)) / 1000));
    const value = timestamp(seconds * 1000);
    elapsed.textContent = value;
    elapsed.dateTime = `PT${seconds}S`;
  }
}

function renderJobs() {
  const activeStages = ["queued", "blocked", "analyzing", "validating", "staging", "retrying"];
  const active = state.jobs.filter((job) => ["uploading", "compressing", "waiting", "queued", "processing"].includes(job.status)
    || activeStages.includes(job.analysis)).length
    + state.analyses.filter((session) => activeStages.includes(session.analysis)).length;
  byId("queue-count").textContent = active ? String(active) : "";
  const pendingReviews = [...state.jobs, ...state.analyses].filter((entry) => entry.analysis === "review").length;
  byId("review-count").textContent = pendingReviews ? String(pendingReviews) : "";
  const records = state.jobs.map((job) => {
    const controls = [];
    if (job.status === "waiting") {
      controls.push(action("Transcribe", async () => {
        await post("/api/jobs/start", { id: job.id });
        await refreshJobs();
      }));
    } else if (job.status === "completed" && state.sessions.some((session) => session.id === job.session_id && session.run_id === job.run_id)) {
      controls.push(sessionLink(job.session_id, "Open transcript"));
      if (job.analysis) controls.push(...analysisActions(job.session_id, job.run_id, job));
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
    const caption = [message, queueAnalysisStatus(job), job.warning, job.session_number ? job.filename : ""]
      .filter(Boolean).join(" · ");
    return queueAnalysisProgress(record(sessionHeading(job, job.filename), caption, ...controls), job);
  });
  for (const session of state.analyses) {
    const title = `${sessionHeading(session, session.title)} · Analysis`;
    records.push(queueAnalysisProgress(record(title, queueAnalysisStatus(session),
      sessionLink(session.id, "Open transcript"), ...analysisActions(session.id, session.run_id, session)), session));
  }
  byId("job-list").replaceChildren(...(records.length ? records : [empty("No jobs yet.")]));
  updateQueueElapsed();
}

function analysisActions(id, runId, job) {
  const status = job.analysis;
  if (status === "review") return [reviewLink(id, "Open review")];
  if (job.analysis_blocker?.review_ready) {
    const {id: blocker, session_number: number} = job.analysis_blocker;
    return [reviewLink(blocker, `Review Session ${number}`)];
  }
  if (["available", "failed", "retrying"].includes(status)) {
    return [action(status === "available" ? "Run analysis" : "Retry now", async () => {
      await requestAnalysis(id, runId);
      await refreshJobs();
    })];
  }
  return [analysisLink(id, status === "completed" ? "Open analysis" : "Analysis details")];
}

let checkingJobs = false;
async function refreshJobs() {
  if (!state.operatorEnabled) return;
  updateQueueElapsed();
  if (checkingJobs) return;
  checkingJobs = true;
  try {
    const { jobs, analyses } = await api("/api/jobs");
    if (JSON.stringify(jobs) === JSON.stringify(state.jobs) &&
        JSON.stringify(analyses) === JSON.stringify(state.analyses)) return;
    const previous = new Set(state.jobs.filter((job) => job.status === "completed").map((job) => job.id));
    state.jobs = jobs;
    state.analyses = analyses;
    if (jobs.some((job) => job.status === "completed" && !previous.has(job.id))) await refreshLibrary();
    renderJobs();
  } finally {
    checkingJobs = false;
  }
}

const player = byId("recording");
const skipButtons = document.querySelectorAll("[data-skip-seconds]");
let pendingPosition = null;
let stopAt = null;

function updateSkipControls() {
  const ready = player.readyState >= 1 && Number.isFinite(player.duration) && !player.error;
  for (const button of skipButtons) button.disabled = !ready;
}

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
  updateSkipControls();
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
  updateSkipControls();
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
  updateSkipControls();
  if (state.transcript?.audio_available && player.error) {
    notice("This recording could not be played in your browser.", true);
  }
});
for (const button of skipButtons) {
  button.addEventListener("click", () => {
    const seconds = player.currentTime + Number(button.dataset.skipSeconds);
    positionRecording(Math.max(0, seconds) * 1000);
  });
}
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

window.addEventListener("hashchange", navigate);
document.addEventListener("DOMContentLoaded", () => {
  if (!location.hash) {
    navigate();
    return;
  }
  refreshLibrary().then(() => { navigate(); renderJobs(); return refreshJobs(); }).catch((error) => notice(error.message, true));
});
setInterval(() => {
  refreshJobs().catch(() => {});
  refreshAnalysis();
}, 3000);
