/**
 * spellEditor.js — the spell / ability editor popup: paste text and press Sort it (spellText.js
 * fills the boxes and adds the roll codes), or fill the boxes in by hand, then Save.
 * The same file is used on the D&D and Sheets sites: keep the two copies the same.
 *
 *   openSpellEditor({kind: "spell" | "ability", entry, group, title, tags, checks, help, onSave})
 *     entry   an existing spell / ability to edit (fills the boxes), or null for a new one
 *     group   its level (spells) or tag (abilities)
 *     tags    tag suggestions for abilities
 *     checks  extra tick boxes: [{id, label, checked}]
 *     help    optional HTML shown under a "Roll tags" toggle
 *     onSave  async (values, ticked) => message. values = the entry plus level / tag; ticked = {id: true/false}.
 *             Throw an Error to show a problem instead.
 *
 *   "Search online": the Worker (SPELL_SERVICE /spellsearch + /spelltext, or /abilitysearch + /abilitytext
 *   for class features, subclasses and feats) searches dnd2024.wikidot.com, Open5e and D&D Wiki, and
 *   the one picked fills the boxes.
 *
 *   The popup only closes with its Close button (a click outside or Esc would lose what was typed).
 *
 *   shareSpell(spell) / shareAbility(ability): save to the Worker's list, so both sites have it.
 */

import { showPopup } from './viMethods.js';
import { parseSpellText, parseAbilityText } from './spellText.js';
import { richEditor } from './richText.js';

export const SPELL_SERVICE = "https://statblock.vitheaxolotl.workers.dev";

async function post(path, body)
{
    let response = await fetch(`${SPELL_SERVICE}${path}`, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
    let data = await response.json().catch(() => ({}));
    if(!response.ok){throw new Error(data.error ?? `the Worker answered ${response.status}`);}
    return data;
}

/** Adds a spell to the shared list (both sites). Resolves {level, spell}. */
export function shareSpell(spell){return post("/spell", {spell});}

/** Adds an ability to the shared list (D&D site). Resolves {tag, ability}. */
export function shareAbility(ability){return post("/ability", {ability});}

const escape = (text) => String(text ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function openSpellEditor({kind = "spell", entry = null, group = "", title = "", tags = [], checks = [], help = "", onSave} = {})
{
    let isSpell = kind == "spell";
    //The description is a <div>, not a <label>: a click anywhere in a label presses the first button
    //in it, which is the formatting toolbar's Undo, so clicking the box undid typing in the boxes above
    let field = (label, input, wide) => wide ? `<div class="seField seWide"><span>${label}</span>${input}</div>` : `<label class="seField"><span>${label}</span>${input}</label>`;
    let tick = (id, label, checked) => `<label class="seCheck"><input type="checkbox" id="${id}"${checked ? " checked" : ""}> ${label}</label>`;
    let levels = Array.from({length: 10}, (v, lv) => `<option value="${lv}">${lv == 0 ? "Cantrip" : `Level ${lv}`}</option>`).join("");
    let thing = isSpell ? "spell" : "ability";

    let boxes = isSpell
        ? field("Name", `<input id="seName">`) +
          field("Level", `<select id="seLevel">${levels}</select>`) +
          field("Casting Time", `<input id="seCast" placeholder="1 Action">`) +
          field("Range", `<input id="seRange" placeholder="60 feet">`) +
          field("Components", `<input id="seComp" placeholder="v, s, m: a pinch of sand">`) +
          field("Duration", `<input id="seDur" placeholder="Instantaneous">`) +
          tick("seConc", "Concentration", false)
        : field("Name", `<input id="seName">`) +
          field("Tag (class, Misc, or your own)", `<input id="seTag" list="seTags" placeholder="Fighter"><datalist id="seTags">${tags.map((t) => `<option value="${escape(t)}">`).join("")}</datalist>`);

    boxes += checks.map((c) => tick(c.id, c.label, c.checked)).join("");
    boxes += field("Description (with roll codes like {@damage 2d6} or {@save 3d8})", `<textarea id="seDesc"></textarea>`, true);

    let popup = showPopup({boxClass: "popupSpellEditor", title: title || (entry?.description ? `Edit ${entry.name ?? thing}` : `New ${thing}`), dismissValue: null, stayOpen: true, buttons: [{label: "Close", value: null}], html:
        `<details class="seSearchArea"${entry?.description ? "" : " open"}>
            <summary>Search ${isSpell ? "spells" : "class features and feats"} online</summary>
            <div class="seSearchRow"><input id="seSearch" placeholder="${isSpell ? "Spell name, e.g. Astral Flood" : "Feature, subclass or feat, e.g. Action Surge"}" autocomplete="off"><button id="seSearchBtn" class="gridButton">Search</button></div>
            <p class="seSearchNote">Searches the D&amp;D 2024 Wiki (dnd2024.wikidot.com), Open5e and D&amp;D Wiki homebrew. Pick one to fill the boxes.${isSpell ? "" : " A subclass lists its features to pick from."}</p>
            <div id="seResults"></div>
        </details>
        <details class="sePasteArea">
            <summary>Paste ${isSpell ? "a spell" : "an ability"} to fill the boxes</summary>
            <textarea id="sePaste" placeholder="Paste the whole ${thing} here, starting from its name…"></textarea>
            <div class="popupButtons"><button id="seSort" class="gridButton">Sort it</button></div>
        </details>
        <div id="seForm">${boxes}</div>
        ${help ? `<details class="seHelp"><summary>Roll tags</summary><ul class="tagHelp">${help}</ul></details>` : ""}
        <p id="seStatus" class="popupMessage"></p>
        <div class="popupButtons"><button id="seSave" class="gridButton popupPrimary">Save ${thing}</button></div>`});

    //The popup is drawn on the main page
    let doc = document;
    try{if(window.top.document.getElementById("seForm")){doc = window.top.document;}}catch(e){}
    let $ = (id) => doc.getElementById(id);
    richEditor($("seDesc")); //Formatting toolbar on the description (the paste box stays plain: it's read line by line)
    let status = (text, isError) => {$("seStatus").textContent = text; $("seStatus").classList.toggle("error", !!isError);};

    let fill = (e, g) =>
    {
        $("seName").value = e?.name ?? "";
        $("seDesc").value = e?.description ?? "";

        if(isSpell)
        {
            let level = String(g ?? e?.level ?? "");
            $("seLevel").value = /^[0-9]$/.test(level) ? level : "1";
            $("seCast").value = e?.castTime ?? "";
            $("seRange").value = e?.range ?? "";
            $("seComp").value = e?.components ?? "";
            $("seDur").value = e?.duration ?? "";
            $("seConc").checked = String(e?.concentration) == "true";
        }

        else{$("seTag").value = g ?? e?.tag ?? e?.level ?? "";}
    };

    fill(entry, group);

    //Sorts pasted (or found) text into the boxes. Returns false if it couldn't.
    let sortText = (text, from = "") =>
    {
        let parsed = isSpell ? parseSpellText(text) : parseAbilityText(text);
        if(!parsed.description){status(`Couldn't find the ${thing}'s text. Paste the whole ${thing}, starting from its name.`, true); return false;}
        let noName = !parsed.name;
        if(noName){parsed.name = $("seName").value;} //(Copied from below its name: keep whatever's in the Name box)

        let keepGroup = isSpell ? (parsed.level === "" ? $("seLevel").value : parsed.level) : (parsed.tag || $("seTag").value);
        fill(parsed, keepGroup);

        let missing = [];
        if(isSpell)
        {
            if(parsed.level === ""){missing.push("level");}
            for(let [key, label] of [["castTime", "casting time"], ["range", "range"], ["components", "components"], ["duration", "duration"]]){if(!parsed[key]){missing.push(label);}}
        }
        else if(!parsed.tag){missing.push("tag");}
        if(noName && !parsed.name){missing.unshift("name");}
        let done = from ? `Loaded from ${from}.` : "Sorted.";
        status(missing.length ? `${done} Couldn't find the ${missing.join(", ")}: fill ${missing.length == 1 ? "it" : "those"} in.` : `${done} Check the boxes, then save.`, missing.length > 0);
        return true;
    };

    $("seSort").onclick = () => {sortText($("sePaste").value);};

    //Search online (the Worker searches the three sites and sends back the chosen one)
    {
        let route = isSpell ? "spell" : "ability";
        let results = $("seResults");
        let search = async () =>
        {
            let q = $("seSearch").value.trim();
            if(q.length < 2){results.innerHTML = `<p class="seSearchNote">Type at least 2 letters.</p>`; return;}
            $("seSearchBtn").disabled = true;
            results.innerHTML = `<p class="seSearchNote">Searching…</p>`;
            try
            {
                let response = await fetch(`${SPELL_SERVICE}/${route}search?q=${encodeURIComponent(q)}`);
                let data = await response.json().catch(() => ({}));
                if(!response.ok){throw new Error(/WorldAnvil/.test(data.error ?? "") ? "the Worker (statblock-worker.js) hasn't been updated with spell search yet" : data.error ?? `the Worker answered ${response.status}`);}
                results.innerHTML = "";
                for(let r of data.results ?? [])
                {
                    let button = doc.createElement("button");
                    button.type = "button";
                    button.className = "seResult";
                    let level = r.level == null || r.level === "" ? "" : r.level == "0" ? "Cantrip" : `Level ${r.level}`;
                    button.innerHTML = `<b>${escape(r.name)}</b> <span>${[level, escape(r.book)].filter(Boolean).join(" · ")}</span>`;
                    button.onclick = () => load(r, button);
                    results.appendChild(button);
                }
                if(!(data.results ?? []).length){results.innerHTML = `<p class="seSearchNote">Nothing found for "${escape(q)}".</p>`;}
                for(let problem of data.errors ?? []){results.insertAdjacentHTML("beforeend", `<p class="seSearchNote error">${escape(problem)}</p>`);}
            }
            catch(error){results.innerHTML = `<p class="seSearchNote error">Couldn't search: ${escape(error.message)}</p>`;}
            finally{$("seSearchBtn").disabled = false;}
        };

        let load = async (r, button) =>
        {
            for(let b of results.querySelectorAll(".seResult")){b.classList.toggle("picked", b == button);}
            status(`Loading ${r.name}…`);
            try
            {
                let response = await fetch(`${SPELL_SERVICE}/${route}text?source=${encodeURIComponent(r.source)}&id=${encodeURIComponent(r.id)}`);
                let data = await response.json().catch(() => ({}));
                if(!response.ok){throw new Error(data.error ?? `the Worker answered ${response.status}`);}
                let from = r.book || r.source;
                if(data.features) //A subclass: its features, to pick one
                {
                    results.querySelector(".seSubList")?.remove();
                    let list = doc.createElement("div");
                    list.className = "seSubList";
                    for(let f of data.features)
                    {
                        let pick = doc.createElement("button");
                        pick.type = "button";
                        pick.className = "seResult";
                        pick.innerHTML = `<b>${escape(f.name)}</b> <span>${escape(r.name)}</span>`;
                        pick.onclick = () =>
                        {
                            for(let b of results.querySelectorAll(".seResult")){b.classList.toggle("picked", b == pick || b == button);}
                            $("sePaste").value = f.text;
                            sortText(f.text, `${r.name} (${from})`);
                            $("seForm").scrollIntoView({behavior: "smooth", block: "start"});
                        };
                        list.appendChild(pick);
                    }
                    if(!data.features.length){list.innerHTML = `<p class="seSearchNote">No features found on that page.</p>`;}
                    button.after(list);
                    status(`Pick one of ${r.name}'s features.`);
                    return;
                }
                if(data.spell || data.ability) //Open5e: already in the sites' format
                {
                    if(data.spell){fill(data.spell, data.spell.level);}
                    else{fill(data.ability, data.tag);}
                    status(`Loaded from ${from}. Check the boxes, then save.`);
                }
                else
                {
                    $("sePaste").value = data.text; //Also in the paste box, to change and sort again
                    sortText(data.text, from);
                }
                $("seForm").scrollIntoView({behavior: "smooth", block: "start"});
            }
            catch(error){status(`Couldn't load ${r.name}: ${error.message}`, true);}
        };

        $("seSearchBtn").onclick = search;
        $("seSearch").addEventListener("keydown", (e) => {if(e.key == "Enter"){e.preventDefault(); search();}});
    }

    $("seSave").onclick = async () =>
    {
        let values = isSpell
            ? {name: $("seName").value.trim(), level: $("seLevel").value, castTime: $("seCast").value.trim(), range: $("seRange").value.trim(),
               components: $("seComp").value.trim(), duration: $("seDur").value.trim(), concentration: $("seConc").checked ? "true" : "false",
               description: $("seDesc").value.trim()}
            : {name: $("seName").value.trim(), level: $("seTag").value.trim(), description: $("seDesc").value.trim()};

        if(!values.name || !values.description){status("It needs at least a name and a description.", true); return;}
        if(!isSpell && !values.level){status("Give it a tag (its class, Misc, or your own).", true); return;}
        if(/[.#$\[\]\/]/.test(values.name)){status("Names can't have . # $ [ ] or / in them.", true); return;}

        let ticked = {};
        for(let c of checks){ticked[c.id] = $(c.id).checked;}

        $("seSave").disabled = true;
        status("Saving…");

        try{status(await onSave(values, ticked) ?? "Saved.");}
        catch(error){console.error(error); status(`Couldn't save it: ${error.message}`, true);}
        finally{$("seSave").disabled = false;}
    };

    return popup;
}
