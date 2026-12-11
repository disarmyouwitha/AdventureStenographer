"use strict";

const reviewFilters = { open: "Needs decision", accepted: "Accepted", rejected: "Rejected" };
const reviewStatuses = { pending: "Pending", deferred: "Deferred", accepted: "Accepted", rejected: "Rejected" };
const proposalFieldLabels = {
  kind: "Type", title: "Title", name: "Name", description: "Description",
  item_id: "Item", giver_id: "Previous holder", recipient_id: "Recipient",
  player_id: "Player", subject_id: "Subject", object_id: "Related entity",
  predicate: "Relationship", state: "State", character_role: "Character role",
};

function reviewRoute(proposal = "", status = "open", page = 0) {
  return `#${new URLSearchParams({ review: proposal, status, page: String(page) })}`;
}

function proposalTitle(payload) {
  return payload.title || payload.name || payload.predicate.replaceAll("_", " ");
}

function renderReviewQueue(container, result, status, page) {
  const label = worldNode("label", "Show proposals");
  label.htmlFor = "review-filter";
  const select = worldNode("select");
  select.id = "review-filter";
  for (const [value, name] of Object.entries(reviewFilters)) {
    select.add(new Option(name, value, false, value === status));
  }
  select.addEventListener("change", () => { location.hash = reviewRoute("", select.value); });
  container.append(label, select);
  if (!result.entries.length) container.append(worldNode("p", "No proposals in this view.", "muted"));
  for (const entry of result.entries) {
    const card = worldNode("article", "", "record");
    const link = worldNode("a", entry.title);
    link.href = reviewRoute(entry.id, status, page);
    const copy = worldNode("div");
    copy.append(link, worldNode("p", `${entry.session_title} · ${reviewStatuses[entry.status]}`, "muted"));
    card.append(copy);
    if (entry.needs_review) card.append(worldNode("span", "Source changed", "muted"));
    container.append(card);
  }
  if (page > 0 || result.has_more) {
    const nav = worldNode("nav", "", "toolbar");
    nav.setAttribute("aria-label", "Proposal pages");
    for (const [show, next, label] of [[page > 0, page - 1, "Previous page"], [result.has_more, page + 1, "Next page"]]) {
      if (!show) continue;
      const link = worldNode("a", label);
      link.href = reviewRoute("", status, next);
      nav.append(link);
    }
    container.append(nav);
  }
}

function reviewValue(proposal, field, value) {
  if (proposal.uncertainty.unresolved[field]) return `Unresolved: ${proposal.uncertainty.unresolved[field]}`;
  if (Object.hasOwn(proposal.references, field)) return proposal.references[field]?.name || "None";
  return value === "" ? "—" : String(value).replaceAll("_", " ");
}

function proposalDetails(container, proposal) {
  const details = worldNode("article", "", "card");
  details.append(worldNode("h2", "Proposed change"));
  const values = worldNode("dl");
  for (const [field, label] of Object.entries(proposalFieldLabels)) {
    if (!Object.hasOwn(proposal.payload, field) && !Object.hasOwn(proposal.uncertainty.unresolved, field)) continue;
    values.append(worldNode("dt", label), worldNode("dd", reviewValue(proposal, field, proposal.payload[field])));
  }
  details.append(values);
  if (proposal.ownership) {
    const ownership = proposal.ownership.holder?.name || proposal.ownership.state;
    details.append(worldNode("p", `Holder before this event: ${ownership}`));
    if (proposal.ownership.needs_review) details.append(worldNode("p", "The earlier ownership history needs review.", "muted"));
  }
  if (proposal.uncertainty.note) details.append(worldNode("p", proposal.uncertainty.note));
  details.append(worldNode("h2", "Transcript evidence"));
  details.append(...proposal.evidence.map(worldEvidence));
  container.append(details);
}

function reviewField(form, field, label, control) {
  const wrapper = worldNode("div");
  const title = worldNode("label", label);
  control.id = `review-field-${field}`;
  title.htmlFor = control.id;
  wrapper.append(title, control);
  form.append(wrapper);
}

function proposalEditor(form, proposal) {
  const fields = new Map();
  for (const field of proposal.editable) {
    if (Object.hasOwn(proposal.choices, field)) {
      const select = worldNode("select");
      const unresolved = proposal.uncertainty.unresolved[field];
      select.add(new Option(unresolved ? "Select an identity" : "None", ""));
      const names = new Map();
      for (const entity of proposal.choices[field]) names.set(entity.name, (names.get(entity.name) || 0) + 1);
      for (const entity of proposal.choices[field]) {
        const name = names.get(entity.name) > 1 ? `${entity.name} · ${entity.id.slice(0, 8)}` : entity.name;
        select.add(new Option(name, entity.id));
      }
      select.value = proposal.payload[field] || "";
      reviewField(form, field, proposalFieldLabels[field], select);
      fields.set(field, select);
    } else if (field === "state") {
      const select = worldNode("select");
      for (const state of ["confirmed", "rumor", "disputed"]) select.add(new Option(state, state));
      select.value = proposal.payload.state;
      reviewField(form, field, proposalFieldLabels[field], select);
      fields.set(field, select);
    } else {
      const input = worldNode(field === "description" ? "textarea" : "input");
      input.maxLength = field === "description" ? 4000 : 160;
      input.value = proposal.payload[field];
      reviewField(form, field, proposalFieldLabels[field], input);
      fields.set(field, input);
    }
  }
  return fields;
}

function reviewForm(container, proposal, currentRoute) {
  if (proposal.status === "accepted" || proposal.status === "rejected") return;
  const form = worldNode("form", "", "card");
  form.noValidate = true;
  form.append(worldNode("h2", "Record a decision"));
  const fields = proposal.needs_review ? new Map() : proposalEditor(form, proposal);
  const existing = worldNode("select");
  if (!proposal.needs_review && proposal.existing_entities.length) {
    existing.add(new Option("Create a new record", ""));
    const names = new Map();
    for (const entity of proposal.existing_entities) names.set(entity.name, (names.get(entity.name) || 0) + 1);
    for (const entity of proposal.existing_entities) {
      const name = names.get(entity.name) > 1 ? `${entity.name} · ${entity.id.slice(0, 8)}` : entity.name;
      existing.add(new Option(name, entity.id));
    }
    reviewField(form, "existing", "Canonical record", existing);
    existing.addEventListener("change", () => {
      for (const control of fields.values()) control.disabled = Boolean(existing.value);
    });
  }
  const reason = worldNode("textarea");
  reason.maxLength = 1000;
  reviewField(form, "reason", "Reason (required for approval)", reason);
  const actions = worldNode("div", "", "toolbar");
  for (const [value, title] of [["accepted", "Approve"], ["deferred", "Defer"], ["rejected", "Reject"]]) {
    if (proposal.needs_review && value === "accepted") continue;
    const button = worldNode("button", title, value === "accepted" ? "primary" : "secondary");
    button.type = "submit";
    button.value = value;
    actions.append(button);
  }
  const message = worldNode("p", "", "muted");
  message.setAttribute("role", "alert");
  form.append(actions, message);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const decision = event.submitter?.value;
    if (!decision) return;
    const replacements = {};
    if (decision === "accepted") {
      if (!reason.value.trim()) {
        message.textContent = "Enter a reason for the approval.";
        reason.focus();
        return;
      }
      if (!existing.value) {
        for (const [field] of Object.entries(proposal.uncertainty.unresolved)) {
          if (!fields.get(field)?.value) {
            message.textContent = `Resolve the ${proposalFieldLabels[field].toLowerCase()} before approving.`;
            fields.get(field)?.focus();
            return;
          }
        }
        for (const [field, control] of fields) {
          const value = Object.hasOwn(proposal.choices, field) ? control.value || null : control.value.trim();
          if (value !== (proposal.payload[field] ?? null)) replacements[field] = value;
        }
      }
    }
    for (const button of actions.children) button.disabled = true;
    message.textContent = "";
    try {
      await post("/api/world/review/decision", {
        id: proposal.id, decision, reason: reason.value.trim(), context_revision: proposal.context_revision,
        decision_revision: proposal.decision_revision,
        ...(decision === "accepted" && existing.value ? { existing_entity_id: existing.value } : {}),
        ...(Object.keys(replacements).length ? { replace: replacements } : {}),
      });
      if (location.hash === currentRoute) {
        await openReview(new URLSearchParams(currentRoute.slice(1)));
        notice(`Proposal ${decision}.`);
      }
    } catch (error) {
      message.textContent = error.message;
    } finally {
      for (const button of actions.children) button.disabled = false;
    }
  });
  container.append(form);
}

function renderReviewProposal(container, proposal, status, page) {
  byId("review-title").textContent = proposalTitle(proposal.payload);
  const back = worldNode("a", "Back to Review");
  back.href = reviewRoute("", status, page);
  container.append(back, worldNode("p", `${proposal.session_title} · ${reviewStatuses[proposal.status]} · ${proposal.extractor}`, "muted"));
  if (proposal.needs_review) {
    const warning = proposal.status === "accepted"
      ? "The source changed after approval. The recorded decision is retained."
      : "The source changed. Generate a new proposal before approving this scene.";
    container.append(worldNode("p", warning, "notice"));
  } else if (proposal.context_revision !== proposal.staged_context_revision) {
    container.append(worldNode("p", "Campaign context has changed. Check the current world state and evidence before deciding.", "notice"));
  }
  proposalDetails(container, proposal);
  reviewForm(container, proposal, location.hash);
  if (proposal.decisions.length) {
    const history = worldNode("article", "", "card");
    history.append(worldNode("h2", "Decision history"));
    for (const entry of proposal.decisions) {
      const date = new Date(entry.decided_at);
      history.append(worldNode("p", `${reviewStatuses[entry.decision]} · ${entry.actor} · ${date.toLocaleString()}`));
      if (entry.reason) history.append(worldNode("p", entry.reason));
    }
    const target = proposal.result_entity || proposal.references.item_id;
    if (proposal.status === "accepted" && target) {
      history.append(target.kind === "player" ? worldNode("p", target.name) : worldLink(target));
    }
    container.append(history);
  }
}

async function openReview(params) {
  showView("review");
  notice();
  const sequence = sessionSequence;
  const container = byId("review-content");
  const title = byId("review-title");
  title.textContent = "Review";
  container.replaceChildren();
  const ident = params.get("review");
  const status = Object.hasOwn(reviewFilters, params.get("status")) ? params.get("status") : "open";
  const rawPage = params.get("page") || "0";
  const page = /^[0-9]{1,6}$/.test(rawPage) ? Number(rawPage) : 0;
  try {
    const result = await api(ident
      ? `/api/world/review/${encodeURIComponent(ident)}`
      : `/api/world/review?${new URLSearchParams({ status, page: String(page) })}`);
    if (sequence !== sessionSequence) return;
    if (ident) renderReviewProposal(container, result, status, page);
    else renderReviewQueue(container, result, status, page);
    title.focus();
  } catch (error) {
    if (sequence === sessionSequence) notice(error.message, true);
  }
}
