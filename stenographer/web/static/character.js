"use strict";

const characterForm = byId("character-form");
const characterFields = byId("character-fields");
const characterStatus = byId("character-status");
const characterFile = byId("character-file");
const characterPortrait = byId("character-portrait");
const characterRemove = byId("character-remove-portrait");
let characterSheet;
let characterSequence = 0;
let removeCharacterPortrait = false;

function clearCharacterView() {
  characterSequence++;
  characterSheet = null;
  removeCharacterPortrait = false;
  characterForm.reset();
  characterFields.disabled = true;
  characterStatus.textContent = "";
  renderCharacterPortrait();
}

function renderCharacterPortrait() {
  const visible = characterSheet?.has_portrait && !removeCharacterPortrait;
  characterPortrait.hidden = !visible;
  if (visible) characterPortrait.src = `/api/character/portrait?v=${characterSheet.version}`;
  else characterPortrait.removeAttribute("src");
  byId("character-no-portrait").hidden = !!visible;
  characterRemove.hidden = !characterSheet?.has_portrait;
  characterRemove.textContent = removeCharacterPortrait ? "Undo removal" : "Remove portrait";
}

function fillCharacterForm(sheet) {
  characterSheet = sheet;
  for (const input of characterForm.querySelectorAll("[name]")) {
    input.value = sheet.fields[input.name] ?? "";
  }
  characterFile.value = "";
  removeCharacterPortrait = false;
  renderCharacterPortrait();
}

async function showCharacter() {
  showView("character");
  if (characterSheet) return;
  const sequence = ++characterSequence;
  characterStatus.textContent = "Loading your character…";
  try {
    const sheet = await api("/api/character");
    if (sequence !== characterSequence) return;
    fillCharacterForm(sheet);
    characterFields.disabled = false;
    characterStatus.textContent = "";
  } catch (error) {
    if (sequence === characterSequence) characterStatus.textContent = error.message;
  }
}

characterFile.addEventListener("change", () => {
  if (characterFile.files.length) {
    removeCharacterPortrait = false;
    renderCharacterPortrait();
  }
});

characterRemove.addEventListener("click", () => {
  removeCharacterPortrait = !removeCharacterPortrait;
  characterFile.value = "";
  renderCharacterPortrait();
});

characterForm.addEventListener("invalid", event => {
  const section = event.target.closest("details");
  if (section) section.open = true;
}, true);

characterForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (characterFields.disabled || !characterSheet) return;
  const sequence = characterSequence;
  const fields = {};
  for (const input of characterForm.querySelectorAll("[name]")) {
    fields[input.name] = input.type === "number" ? (input.value ? input.valueAsNumber : null) : input.value;
  }
  const file = characterFile.files[0];
  if (file && file.size > 5 * 1024 ** 2) {
    characterStatus.textContent = "Choose a portrait up to 5 MB.";
    return;
  }
  const payload = {fields, version: characterSheet.version};
  characterFields.disabled = true;
  characterStatus.textContent = "Saving…";
  try {
    if (file) {
      payload.portrait = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",", 2)[1]);
        reader.onerror = () => reject(new Error("The portrait could not be read."));
        reader.readAsDataURL(file);
      });
    } else if (removeCharacterPortrait) {
      payload.portrait = null;
    }
    if (sequence !== characterSequence) return;
    const saved = await post("/api/character", payload);
    if (sequence !== characterSequence) return;
    fillCharacterForm(saved);
    characterStatus.textContent = "Character saved.";
  } catch (error) {
    if (sequence === characterSequence) characterStatus.textContent = error.message;
  } finally {
    if (sequence === characterSequence) characterFields.disabled = false;
  }
});

const sanctumPlayerLinks = byId("sanctum-character-players");
const sanctumCharacterStatus = byId("sanctum-character-status");
const sanctumSheet = byId("sanctum-character-sheet");
const sanctumCharactersPath = "/api/sanctum/characters";
let sanctumCharacterSequence = 0;

function clearSanctumCharacters() {
  sanctumCharacterSequence++;
  sanctumPlayerLinks.replaceChildren();
  sanctumCharacterStatus.textContent = "";
  sanctumSheet.replaceChildren();
}

async function showSanctumCharacters(selected) {
  showView("dm-sanctum");
  clearSanctumCharacters();
  const sequence = sanctumCharacterSequence;
  byId("dm-sanctum-title").textContent = selected ? selected : "DM Sanctum";
  byId("sanctum-profile-back").hidden = !selected;
  byId("sanctum-character-directory").hidden = !!selected;
  try {
    if (selected) {
      await loadSanctumSheet(selected, sequence);
      return;
    }
    sanctumCharacterStatus.textContent = "Loading players…";
    const {players} = await api(sanctumCharactersPath);
    if (sequence !== sanctumCharacterSequence) return;
    for (const player of players) {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = `#dm-sanctum&player=${encodeURIComponent(player.username)}`;
      link.textContent = player.player_name || player.username;
      link.title = `@${player.username}`;
      item.append(link);
      if (player.character_name) item.append(` · ${player.character_name}`);
      sanctumPlayerLinks.append(item);
    }
    sanctumCharacterStatus.textContent = players.length ? "" : "No player accounts yet.";
  } catch (error) {
    if (sequence === sanctumCharacterSequence) sanctumCharacterStatus.textContent = error.message;
  }
}

function renderSanctumSheet(sheet, path) {
  const fields = sheet.fields;
  const summary = document.createElement("article");
  summary.className = "card";
  const title = document.createElement("h2");
  title.textContent = fields.character_name || "Character sheet";
  summary.append(title);
  if (sheet.has_portrait) {
    const portrait = document.createElement("img");
    portrait.className = "sanctum-portrait";
    portrait.alt = "Character portrait";
    portrait.src = `${path}/portrait?v=${sheet.version}`;
    summary.append(portrait);
  }
  const groups = [
    ["Character details", [
      ["player_name", "Player name"], ["pronouns", "Pronouns"], ["ancestry", "Species or ancestry"],
      ["character_class", "Class or subclass"], ["background", "Background"], ["alignment", "Alignment"],
      ["level", "Level"],
    ]],
    ["Stats", [
      ["armor_class", "Armor class"], ["max_hp", "Maximum hit points"],
      ["str", "Strength"], ["dex", "Dexterity"], ["con", "Constitution"],
      ["int", "Intelligence"], ["wis", "Wisdom"], ["cha", "Charisma"],
    ]],
  ];
  for (const [heading, entries] of groups) {
    const list = document.createElement("dl");
    list.className = "sanctum-sheet-stats";
    for (const [key, label] of entries) {
      if (fields[key] == null || fields[key] === "") continue;
      const term = document.createElement("dt");
      const value = document.createElement("dd");
      term.textContent = label;
      value.textContent = fields[key];
      list.append(term, value);
    }
    if (list.childElementCount) {
      const label = document.createElement("h3");
      label.textContent = heading;
      summary.append(label, list);
    }
  }
  for (const [key, label] of [
    ["description", "Description and backstory"], ["equipment", "Equipment and magic items"],
    ["spells", "Spells and abilities"], ["notes", "Notes"],
  ]) {
    if (!fields[key]) continue;
    const heading = document.createElement("h3");
    const prose = document.createElement("p");
    heading.textContent = label;
    prose.textContent = fields[key];
    summary.append(heading, prose);
  }
  sanctumSheet.replaceChildren(summary);
}

async function loadSanctumSheet(username, sequence) {
  const path = `${sanctumCharactersPath}/@${encodeURIComponent(username)}`;
  sanctumCharacterStatus.textContent = "Loading character sheet…";
  const sheet = await api(path);
  if (sequence !== sanctumCharacterSequence) return;
  byId("dm-sanctum-title").textContent = sheet.fields.player_name || username;
  if (sheet.has_portrait || Object.values(sheet.fields).some(value => value != null && value !== "")) {
    renderSanctumSheet(sheet, path);
    sanctumCharacterStatus.textContent = "";
  } else {
    sanctumCharacterStatus.textContent = "This account has no saved character sheet yet.";
  }
}

let workshopSequence = 0;

function clearWorkshop() {
  workshopSequence++;
  byId("dm-workshop-drafts").replaceChildren();
  byId("dm-workshop-status").textContent = "";
}

async function showWorkshop() {
  showView("dm-workshop");
  clearWorkshop();
  const sequence = workshopSequence;
  const status = byId("dm-workshop-status");
  status.textContent = "Loading drafts…";
  try {
    const {drafts} = await api("/api/sanctum/drafts");
    if (sequence !== workshopSequence) return;
    status.textContent = drafts.length ? "" : "Save a draft from an Archivist conversation to see it here.";
    const cards = drafts.map(draft => {
      const card = document.createElement("article");
      card.className = "card dm-draft";
      const name = document.createElement("h3");
      name.textContent = draft.name;
      const description = document.createElement("p");
      description.textContent = draft.description;
      card.append(name, description);
      if (draft.has_image) {
        const image = document.createElement("img");
        image.src = `/api/sanctum/drafts/${draft.id}/image`;
        image.alt = draft.name;
        image.className = "sanctum-portrait";
        image.loading = "lazy";
        card.append(image);
      }
      if (draft.kind === "character") {
        const stats = document.createElement("p");
        function update(values) {
          stats.textContent = ["STR", "DEX", "CON", "INT", "WIS", "CHA"]
            .map(key => `${key} ${values?.[key] ?? "–"}`).join(" · ");
        }
        update(draft.stats);
        const roll = action("Roll ability scores", async () => {
          const saved = await post("/api/sanctum/drafts/roll", {id: draft.id});
          update(saved.stats);
        });
        card.append(stats, roll);
      }
      return card;
    });
    for (const [kind, label] of [["character", "Characters"], ["location", "Locations"],
                                 ["item", "Items"], ["event", "Events"]]) {
      const section = document.createElement("section");
      section.className = "dm-workshop-category";
      const heading = document.createElement("h2");
      heading.textContent = label;
      const entries = cards.filter((_, index) => drafts[index].kind === kind);
      section.append(heading, ...entries);
      if (!entries.length) section.append(empty("No drafts yet."));
      byId("dm-workshop-drafts").append(section);
    }
  } catch (error) {
    if (sequence === workshopSequence) status.textContent = error.message;
  }
}
