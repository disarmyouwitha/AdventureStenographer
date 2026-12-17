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
