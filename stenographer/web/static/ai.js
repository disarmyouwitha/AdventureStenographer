"use strict";

const aiTaskNames = { proofread: "Proofreading", extract: "World extraction" };
let refreshAIList = null;
const aiErrors = {
  provider_failed: "The provider failed. Retry this job when ready.",
  invalid_result: "The result failed validation. Review the provider configuration before retrying.",
  partial_result: "Some AI proposals failed validation and were skipped. Valid results are available in the transcript.",
  source_changed: "The source or campaign context changed. Queue a new selection.",
  lease_expired: "The worker did not renew its lease. Check the worker before retrying.",
};

function indexTranscriptReview() {
  const index = new Map();
  for (const item of state.transcript.ai_review || []) {
    if (!index.has(item.segment_id)) index.set(item.segment_id, []);
    index.get(item.segment_id).push(item);
  }
  state.transcript.reviewIndex = index;
}

function transcriptReview(segment) {
  return state.transcript.reviewIndex?.get(segment.id) || [];
}

async function refreshTranscriptReview(transcript) {
  if (!state.aiEnabled) return;
  const latest = await api(`/api/sessions/${encodeURIComponent(transcript.id)}`);
  if (state.transcript !== transcript) return;
  Object.assign(transcript, latest);
  indexTranscriptReview();
  renderTranscript();
}

function inlineAIReview(segment, item) {
  const transcript = state.transcript;
  const panel = worldNode("div", "", "inline-ai-review");
  const name = item.identity?.name;
  const labels = { player: "Player for this speaker", speaker_character: "Default character for this speaker",
    character: "Character on this line" };
  const heading = item.kind === "listen" ? "Check this line"
    : `${speakerName(segment.speaker)} (${name}) · ${labels[item.kind]}`;
  panel.append(worldNode("strong", heading), worldNode("p", item.reason));
  const actions = worldNode("div", "", "toolbar");
  const decide = async (decision) => {
    await post("/api/ai/attribution/decision", { id: item.id, decision });
    if (decision === "accepted" && item.kind !== "player" && !characterName(item.identity.id)) {
      await refreshLibrary();
    }
    await refreshTranscriptReview(transcript);
  };
  if (item.kind !== "listen") actions.append(action("Accept suggestion", () => decide("accepted")));
  if (transcript.audio_available) actions.append(action("Play line", () => playAt(segment.start_ms, segment.end_ms)));
  actions.append(action("Dismiss", () => decide("rejected")));
  if (item.kind !== "listen") {
    actions.append(action("Edit line", () => editDialogue(segment)));
  } else {
    const editor = worldNode("textarea");
    editor.value = segment.text;
    editor.rows = 2;
    editor.maxLength = 10000;
    editor.setAttribute("aria-label", "Correction for the flagged line");
    panel.append(editor);
    actions.prepend(action("Save correction", () => saveDialogueRevision(transcript, segment, editor.value)));
  }
  panel.append(actions);
  return panel;
}

async function queueSessionAI(task, button) {
  const transcript = state.transcript;
  if (!transcript) return;
  button.disabled = true;
  try {
    const latest = await api(`/api/sessions/${encodeURIComponent(transcript.id)}`);
    if (state.transcript !== transcript) return;
    const result = await post("/api/ai/jobs", { task, session_id: transcript.id, expected_source: latest.snapshot_version });
    location.hash = `#ai=${encodeURIComponent(result.jobs[0].id)}`;
  } catch (error) {
    if (state.transcript === transcript) notice(error.message, true);
  } finally { button.disabled = false; }
}

function aiField(parent, label, input, id) {
  input.id = id;
  const caption = worldNode("label", label);
  caption.htmlFor = id;
  const wrapper = worldNode("div");
  wrapper.append(caption, input);
  parent.append(wrapper);
}

function renderAIEnqueue(container) {
  if (!state.sessions.length) {
    container.append(worldNode("p", "Save a transcript before queuing AI work.", "muted"));
    return;
  }
  const whole = state.aiProvider === "codex";
  const form = worldNode("form", "", "card");
  form.append(worldNode("h2", "Queue analysis"), worldNode("p", state.aiProvider === "codex"
    ? "Sol reads the full session. Transcript cleanup is applied with revision history. Speaker suggestions and World proposals stay open for review."
    : "Provider: synthetic fixture", "muted"));
  const task = worldNode("select");
  for (const name of state.aiTasks) {
    if (name !== "extract" || state.worldEnabled) task.add(new Option(aiTaskNames[name], name));
  }
  const session = worldNode("select");
  session.add(new Option("Select a saved transcript", ""));
  for (const item of state.sessions) session.add(new Option(item.title, item.id));
  session.required = true;
  const first = worldNode("input");
  const last = worldNode("input");
  for (const field of [first, last]) {
    field.type = "number";
    field.min = 1;
    field.step = 1;
  }
  aiField(form, "Task", task, "ai-task");
  aiField(form, "Saved transcript", session, "ai-session");
  if (!whole) {
    aiField(form, "First line", first, "ai-first");
    aiField(form, "Last line", last, "ai-last");
  }
  const range = worldNode("p", "", "muted");
  const setup = worldNode("a", "World setup");
  setup.href = "#world-setup";
  setup.hidden = true;
  const link = worldNode("a", "Open transcript");
  link.hidden = true;
  const message = worldNode("p", "", "muted");
  message.setAttribute("role", "alert");
  const submit = worldNode("button", "Queue work", "primary");
  submit.type = "submit";
  submit.disabled = true;
  form.append(range, setup, link, submit, message);
  let transcript = null;

  function updateRange() {
    const extraction = task.value === "extract";
    setup.hidden = !extraction || !state.worldSetupEnabled;
    if (whole) { range.textContent = transcript ? `Full session · ${transcript.segments.length} lines` : ""; return; }
    first.required = extraction;
    last.required = extraction;
    if (transcript && extraction && !last.value) last.value = Math.min(24, transcript.segments.length);
    if (transcript && extraction && !first.value) first.value = 1;
    const count = transcript?.segments.length;
    range.textContent = extraction
      ? "Choose up to 48 consecutive lines from a session registered in World. Proposals appear in Review."
      : count === undefined ? "" : `Leave both fields blank to proofread all ${count} lines.`;
  }
  task.addEventListener("change", updateRange);
  session.addEventListener("change", async () => {
    const ident = session.value;
    transcript = null;
    link.hidden = true;
    first.value = last.value = "";
    submit.disabled = true;
    message.textContent = "";
    updateRange();
    if (!ident) return;
    try {
      const result = await api(`/api/sessions/${encodeURIComponent(ident)}`);
      if (session.value !== ident) return;
      transcript = result;
      first.max = last.max = result.segments.length;
      link.href = `#session=${encodeURIComponent(ident)}`;
      link.hidden = false;
      submit.disabled = !result.segments.length;
      updateRange();
    } catch (error) {
      if (session.value === ident) message.textContent = error.message;
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!transcript) return;
    const source = transcript.segments;
    const begin = first.value ? Number(first.value) - 1 : 0;
    const end = last.value ? Number(last.value) : source.length;
    if (!Number.isInteger(begin) || !Number.isInteger(end) || begin < 0 || begin >= end || end > source.length
        || (!whole && task.value === "extract" && end - begin > 48)) {
      message.textContent = "Choose a valid range within this transcript.";
      return;
    }
    const data = { task: task.value, session_id: session.value, expected_source: transcript.snapshot_version };
    if (!whole && task.value === "extract") {
      data.segment_ids = source.slice(begin, end).map(line => line.id);
    } else {
      if (first.value) data.first_segment = source[begin].id;
      if (last.value) data.last_segment = source[end - 1].id;
    }
    submit.disabled = true;
    try {
      const result = await post("/api/ai/jobs", data);
      if (form.isConnected) {
        if (whole) { location.hash = `#ai=${encodeURIComponent(result.jobs[0].id)}`; return; }
        await openAI();
        notice(`${result.jobs.length} ${result.jobs.length === 1 ? "chunk ready" : "chunks ready"} in AI jobs.`);
      }
    } catch (error) {
      message.textContent = error.message;
    } finally {
      if (form.isConnected && transcript) submit.disabled = false;
    }
  });
  container.append(form);
}

function aiJobStatus(job) {
  if (job.status === "queued" && job.attempts === 0) return "Waiting for the AI worker";
  if (job.status === "processing") return `Processing · attempt ${job.attempts}`;
  return `${job.status} · ${job.attempts} ${job.attempts === 1 ? "attempt" : "attempts"}`;
}

function aiJobTitle(job) {
  const session = state.sessions.find(item => item.id === job.session_id);
  return `${aiTaskNames[job.task]} · ${session ? session.title : "Saved transcript unavailable"}`;
}

function renderAIBatches(container, jobs) {
  const expanded = new Set(Array.from(container.querySelectorAll("details[open]"), row => row.dataset.batch));
  const focused = document.activeElement;
  const focusedBatch = container.contains(focused) ? focused.closest("details")?.dataset.batch : null;
  const focusedJob = focusedBatch ? focused.getAttribute("href") : null;
  let nextFocus;
  const batches = new Map();
  for (const job of jobs) {
    const batch = batches.get(job.batch_id) ?? [];
    batch.push(job);
    batches.set(job.batch_id, batch);
  }
  const rows = [];
  if (!jobs.length) rows.push(worldNode("p", "No AI work queued.", "muted"));
  if (jobs.length === 200) rows.push(worldNode("p", "Showing the latest 200 chunks.", "muted"));
  for (const [batchId, batch] of batches) {
    const counts = { completed: 0, processing: 0, queued: 0, failed: 0, cancelled: 0 };
    for (const job of batch) counts[job.status] += 1;
    const progress = Object.entries(counts).filter(([, count]) => count)
      .map(([status, count]) => `${count} ${status === "queued" ? "waiting" : status}`).join(" · ");
    const row = worldNode("details", "", "card");
    row.dataset.batch = batchId;
    row.open = expanded.has(batchId);
    const summary = worldNode("summary");
    if (batchId === focusedBatch && !focusedJob) nextFocus = summary;
    summary.append(worldNode("strong", aiJobTitle(batch[0])), worldNode("p", progress, "muted"));
    const items = worldNode("ol");
    for (const job of batch.slice().reverse()) {
      const item = worldNode("li");
      const link = worldNode("a", aiJobStatus(job));
      link.href = `#ai=${encodeURIComponent(job.id)}`;
      if (batchId === focusedBatch && link.getAttribute("href") === focusedJob) nextFocus = link;
      item.append(link);
      items.append(item);
    }
    row.append(summary, items);
    rows.push(row);
  }
  container.replaceChildren(...rows);
  nextFocus?.focus({ preventScroll: true });
}

function renderAIList(container, jobs) {
  renderAIEnqueue(container);
  const toolbar = worldNode("div", "", "toolbar");
  const list = worldNode("div", "", "records");
  let signature = JSON.stringify(jobs);
  let checking = false;
  async function refresh() {
    if (checking || !list.isConnected) return;
    checking = true;
    try {
      const { jobs: latest } = await api("/api/ai/jobs");
      const next = JSON.stringify(latest);
      if (list.isConnected && next !== signature) {
        renderAIBatches(list, latest);
        signature = next;
      }
    } finally {
      checking = false;
    }
  }
  toolbar.append(worldNode("h2", "Recent batches"), action("Refresh jobs", refresh));
  renderAIBatches(list, jobs);
  container.append(toolbar, list);
  refreshAIList = refresh;
}

setInterval(() => {
  if (state.view === "ai" && !document.hidden) refreshAIList?.().catch(() => {});
}, 5000);

function editorialReview(root, job, suggestion) {
  const form = worldNode("form");
  const controls = worldNode("div", "", "toolbar");
  const approved = suggestion.kind === "word_correction" && !suggestion.source_changed;
  const replacement = worldNode("input");
  replacement.maxLength = 160;
  replacement.value = suggestion.patch.replacement || "";
  if (approved) aiField(form, "Replacement", replacement, `ai-replacement-${suggestion.id}`);
  const reason = worldNode("textarea");
  reason.maxLength = 1000;
  aiField(form, approved ? "Reason (required for approval)" : "Reason (optional)", reason, `ai-reason-${suggestion.id}`);
  for (const [value, label] of [["accepted", "Approve correction"], ["deferred", "Defer"], ["rejected", "Reject"]]) {
    if (value === "accepted" && !approved) continue;
    const button = worldNode("button", label, value === "accepted" ? "primary" : "secondary");
    button.type = "submit";
    button.value = value;
    controls.append(button);
  }
  const message = worldNode("p", "", "muted");
  message.setAttribute("role", "alert");
  form.append(controls, message);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const decision = event.submitter?.value;
    if (!decision) return;
    if (decision === "accepted" && (!reason.value.trim() || !replacement.value.trim())) {
      message.textContent = "Enter a replacement and your approval reason.";
      return;
    }
    for (const button of controls.children) button.disabled = true;
    try {
      await post("/api/ai/editorial/decision", {
        id: suggestion.id, revision: suggestion.revision, decision, reason: reason.value.trim(),
        ...(decision === "accepted" ? { replacement: replacement.value } : {}),
      });
      if (form.isConnected) {
        await openAI(job.id);
        notice(`Suggestion ${decision}.`);
      }
    } catch (error) {
      message.textContent = error.message;
    } finally {
      for (const button of controls.children) button.disabled = false;
    }
  });
  root.append(form);
}

function renderAISuggestion(container, job, suggestion) {
  const root = worldNode("article", "", "card");
  const patch = suggestion.patch;
  const title = suggestion.kind === "speaker_boundary" ? "Possible speaker boundary" : "Word correction";
  root.append(worldNode("h2", title), worldNode("p", suggestion.note), worldNode("p", suggestion.status, "muted"));
  if (suggestion.source_changed) root.append(worldNode("p", "The source changed. Reprocess this excerpt before approval.", "notice"));
  if (patch.original) {
    const change = worldNode("p");
    change.append(worldNode("del", patch.original), document.createTextNode(" → "), worldNode("ins", patch.replacement));
    root.append(change);
  }
  for (const cite of suggestion.evidence) {
    const evidence = worldEvidence({ ...cite, excerpt: cite.text, run_id: suggestion.run_id, session_id: suggestion.session_id });
    const labels = [cite.speaker_label || "Unlabeled", cite.physical_player?.name, cite.portrayed_character?.name].filter(Boolean);
    evidence.prepend(worldNode("p", labels.join(" · "), "muted"));
    root.append(evidence);
  }
  if (suggestion.status === "pending" || suggestion.status === "deferred") editorialReview(root, job, suggestion);
  for (const decision of suggestion.decisions) {
    root.append(worldNode("p", `${decision.decision} · ${decision.actor}`, "muted"));
    if (decision.reason) root.append(worldNode("p", decision.reason));
  }
  container.append(root);
}

function renderAIJob(container, job) {
  const title = aiJobTitle(job);
  byId("ai-title").textContent = title;
  const back = worldNode("a", "Back to AI jobs");
  back.href = "#ai";
  const toolbar = worldNode("div", "", "toolbar");
  toolbar.append(back, action("Refresh job", () => openAI(job.id)));
  const controls = { failed: ["Retry", "retry"], queued: ["Cancel", "cancel"], processing: ["Cancel", "cancel"] };
  if (controls[job.status]) {
    const [label, operation] = controls[job.status];
    toolbar.append(action(label, async () => {
      await post(`/api/ai/jobs/${encodeURIComponent(job.id)}/${operation}`, {});
      if (toolbar.isConnected) await openAI(job.id);
    }));
  }
  container.append(toolbar, worldNode("p", aiJobStatus(job), "muted"));
  container.append(worldNode("p", `${job.provider} / ${job.model} · prompt ${job.prompt_version} · schema ${job.schema_version}`, "muted"));
  if (job.error_code) container.append(worldNode("p", aiErrors[job.error_code]));
  if (job.world_run_id && state.worldEnabled) {
    const review = worldNode("a", "Open World review");
    review.href = "#review";
    container.append(review);
  }
  if (job.status === "completed" && job.cleaned_lines !== undefined) {
    const link = worldNode("a", "Review in transcript");
    link.href = `#session=${encodeURIComponent(job.session_id)}`;
    container.append(worldNode("p", `Cleaned ${job.cleaned_lines} lines. Original wording is available in the edit history.`), link);
  } else if (job.status === "completed" && job.task === "proofread" && !job.suggestions.length) {
    container.append(worldNode("p", "No new proofreading suggestions for this chunk.", "muted"));
  }
  for (const suggestion of job.suggestions) renderAISuggestion(container, job, suggestion);
}

async function openAI(id) {
  showView("ai");
  refreshAIList = null;
  notice();
  const sequence = sessionSequence;
  const container = byId("ai-content");
  byId("ai-title").textContent = "AI jobs";
  container.replaceChildren();
  try {
    const data = await api(id ? `/api/ai/jobs/${encodeURIComponent(id)}` : "/api/ai/jobs");
    if (sequence !== sessionSequence) return;
    if (id) {
      renderAIJob(container, data);
      if (["queued", "processing"].includes(data.status)) {
        setTimeout(async function poll() {
          if (sequence !== sessionSequence) return;
          try {
            const latest = await api(`/api/ai/jobs/${encodeURIComponent(id)}`);
            if (sequence !== sessionSequence) return;
            if (latest.status === data.status) setTimeout(poll, 4000);
            else await openAI(id);
          } catch (error) {
            if (sequence === sessionSequence) notice(error.message, true);
          }
        }, 4000);
      }
    } else renderAIList(container, data.jobs);
    byId("ai-title").focus();
  } catch (error) {
    if (sequence === sessionSequence) notice(error.message, true);
  }
}
