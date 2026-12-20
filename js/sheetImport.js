/**
 * sheetImport.js — "Import" for character sheets made on D&D Beyond, Roll20 or a 5e PDF.
 * This file is the same on the D&D site and the Sheets site: keep the two copies the same.
 * D&D site: the character sheet (stats.html, at the bottom) and the Account page (each
 * character's Import button, and Import new). Sheets site: the bottom of a sheet, and Import on
 * the home page.
 *
 *   let result = await runImport({character, isNew, alsoKept, choose});
 *   -> null if they cancelled, else {stats, charName, target}: the character's new stats/ and
 *      name, ready to save (saveImport does that for a character under a database path).
 *   choose(data) (optional) runs once the sheet is read, to pick what it goes into: it
 *   resolves {character, isNew, target} (target is handed back in the result), or null to stop.
 *
 * Steps: a popup asks for a D&D Beyond link or a file (.json or .pdf), reads it
 * (sheetImportParse.js turns it into this site's fields), then shows what will change and
 * saves nothing until they press Import.
 *
 * D&D Beyond links go through the import Worker (workers/ddb-import-worker.js), because
 * browsers can't read D&D Beyond's character data from another site. The character has to be
 * Public on D&D Beyond. PDFs are read in the browser with PDF.js (loaded only when needed).
 */

"use strict";
import { showPopup, setDoc } from './viMethods.js';
import { sanitizeRich } from './richText.js';
import { buildStats, fromDndBeyond, isDndBeyond, fromJsonText, fromPdfFields, fromRoll20Print, isRoll20Print, isLabelledSheet, fromLabelledSheet, dndBeyondId, escapeHtml, RICH_FIELDS } from './sheetImportParse.js';

/** The Cloudflare Worker that fetches a public D&D Beyond character (workers/ddb-import-worker.js). */
export const DDB_RELAY = "https://ddb-import.vitheaxolotl.workers.dev";

/** The spell Worker (shared by both sites): the spells it has added from Open5e, and lookups. */
const SPELL_SERVICE = "https://statblock.vitheaxolotl.workers.dev";

/** PDF.js, from a CDN, only loaded when someone imports a PDF. */
const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.min.mjs";
const PDFJS_WORKER = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.worker.min.mjs";

/**
 * The whole import: pick a source, read it, preview, confirm.
 *   character  the character as saved (with stats/ and skillBonus/), or a blank one
 *   isNew      true when this makes a new character (only changes the wording)
 *   alsoKept   what else the site keeps, for the preview ("the skill tree, notes and the token")
 *   choose     see the top of this file
 */
export async function runImport({character, isNew = false, alsoKept = "", choose = null} = {})
{
    let data = await pickSource(isNew);
    if(!data){return null;}

    let target = null;
    if(choose)
    {
        let picked = await choose(data);
        if(!picked){return null;}
        ({character, isNew, target} = {isNew: false, ...picked});
    }

    let levels = await spellLevels(data.spells ?? []);
    let result = buildStats(character ?? {}, data, (name) => levels[name.toLowerCase()] ?? null);
    for(let id of RICH_FIELDS){result.stats[id] = result.stats[id] ? sanitizeRich(result.stats[id]) : "";}

    let ok = await showPopup({
        title: isNew ? `Make ${data.name || "this character"}?` : `Import ${data.name || "this character"}?`,
        html: previewHtml(character, data, result, isNew, alsoKept),
        boxClass: "importPreview",
        buttons: [{label: "Cancel", value: false}, {label: isNew ? "Make character" : "Import", value: true, primary: true}]
    });
    if(!ok){return null;}
    return {stats: result.stats, charName: data.name, target};
}

/**
 * Saves an import over a character: its stats, its name, and its token's AC and HP (both the
 * token kept with the character and, if it's on the map, the map's copy).
 *   base      the character's path, e.g. "playerChar/Jane" or "campaigns/drunk/playerChar/Jane"
 *   mapBase   the map's path for its token, e.g. "currentMap/Jane" (null if it isn't on the map)
 *   nameAt    where the character's name is kept under base ("charName"; the Sheets site: "stats/name")
 */
export async function saveImport(base, character, result, mapBase = null, nameAt = "charName")
{
    if(result.charName && nameAt.startsWith("stats/")){result.stats[nameAt.slice(6)] = result.charName;}
    await setDoc(`${base}/stats`, result.stats);
    if(result.charName && !nameAt.startsWith("stats/")){await setDoc(`${base}/${nameAt}`, result.charName);}

    for(let id of ["AC", "maxHp", "currentHp"])
    {
        if(character?.["token"]){await setDoc(`${base}/token/${id}`, result.stats[id]);}
        if(mapBase){await setDoc(`${mapBase}/${id}`, result.stats[id]);}
    }
}

/* ------------------------------------------------------------------------------------ *
 *  Choosing what to import                                                             *
 * ------------------------------------------------------------------------------------ */

/**
 * The first popup: a D&D Beyond link, or a .json / .pdf file. Stays open while it reads, and
 * shows any problem there so they can try something else. Resolves with sheet data, or null.
 */
function pickSource(isNew)
{
    let doc = document;
    try{if(window.top.document.body){doc = window.top.document;}}catch(e){}

    return new Promise((resolve) =>
    {
        let el = (tag, cls, text) => {let e = doc.createElement(tag); if(cls){e.className = cls;} if(text != undefined){e.textContent = text;} return e;};
        let backdrop = el("div", "popupBackdrop");
        let box = el("div", "popupBox importBox");
        box.setAttribute("role", "dialog");
        box.appendChild(el("h3", "popupTitle", isNew ? "Import a new character" : "Import a character sheet"));
        box.appendChild(el("p", "popupMessage", isNew
            ? "Makes a new character from a sheet on D&D Beyond, Roll20 or a PDF. You'll see it before it's made."
            : "Replaces a sheet with one from D&D Beyond, Roll20 or a PDF. Current HP, used spell slots, hit dice left and death saves are kept. You'll see what changes before anything is saved."));

        //D&D Beyond link
        let linkPart = el("div", "importPart");
        linkPart.appendChild(el("h5", "", "D&D Beyond link"));
        let linkLine = el("div", "campaignLine");
        let link = el("input", "popupInput");
        link.type = "url";
        link.placeholder = "https://www.dndbeyond.com/characters/12345678";
        let fetchBtn = el("button", "gridButton popupPrimary", "Get character");
        linkLine.appendChild(link);
        linkLine.appendChild(fetchBtn);
        linkPart.appendChild(linkLine);
        linkPart.appendChild(el("p", "importHint", "The character has to be Public: on D&D Beyond open the character, then Settings (the gear) → Character Privacy → Public."));
        box.appendChild(linkPart);

        //File
        let filePart = el("div", "importPart");
        filePart.appendChild(el("h5", "", "Or a file"));
        let file = el("input", "importFile");
        file.type = "file";
        file.accept = ".json,.pdf,application/json,application/pdf";
        filePart.appendChild(file);
        let hint = el("div", "importHint");
        hint.innerHTML = "<b>D&amp;D Beyond:</b> the character's <i>Export to PDF</i> file, or its JSON.<br>" +
            "<b>Roll20:</b> print the character sheet (Ctrl+P) with <i>Save as PDF</i> as the printer, or a character JSON from the VTT Enhancement Suite extension.<br>" +
            "<b>Any other</b> filled-in fillable 5e character sheet PDF.";
        filePart.appendChild(hint);
        box.appendChild(filePart);

        let status = el("p", "campaignStatus importStatus");
        box.appendChild(status);

        let row = el("div", "popupButtons");
        let cancel = el("button", "gridButton", "Cancel");
        row.appendChild(cancel);
        box.appendChild(row);

        let busy = false;
        let say = (text, isError) => {status.textContent = text; status.classList.toggle("error", !!isError);};
        let close = (value) => {doc.removeEventListener("keydown", keys, true); backdrop.remove(); resolve(value);};
        let keys = (e) =>
        {
            if(e.key == "Escape" && !busy){e.preventDefault(); e.stopPropagation(); close(null);}
            else if(e.key == "Enter" && doc.activeElement == link){e.preventDefault(); fetchBtn.click();}
        };
        let run = async (job, waiting) =>
        {
            if(busy){return;}
            busy = true;
            fetchBtn.disabled = true;
            file.disabled = true;
            say(waiting);
            try
            {
                let data = await job();
                close(data);
            }
            catch(error)
            {
                console.error(error);
                say(error?.message ?? String(error), true);
            }
            finally
            {
                busy = false;
                fetchBtn.disabled = false;
                file.disabled = false;
            }
        };

        fetchBtn.onclick = () =>
        {
            let id = dndBeyondId(link.value);
            if(!id){say("Paste the character's link from D&D Beyond (it has /characters/ and a number in it).", true); return;}
            run(() => fromDndBeyondLink(id), "Getting the character from D&D Beyond...");
        };
        file.onchange = () =>
        {
            let chosen = file.files?.[0];
            if(!chosen){return;}
            run(() => readFile(chosen), `Reading ${chosen.name}...`).finally(() => {file.value = "";});
        };
        cancel.onclick = () => {if(!busy){close(null);}};
        backdrop.onclick = (e) => {if(e.target == backdrop && !busy){close(null);}};

        backdrop.appendChild(box);
        doc.body.appendChild(backdrop);
        doc.addEventListener("keydown", keys, true);
        link.focus();
    });
}

/** A public D&D Beyond character, through the import Worker. */
async function fromDndBeyondLink(id)
{
    let response;
    try{response = await fetch(`${DDB_RELAY}/character?id=${encodeURIComponent(id)}`);}
    catch(error){throw new Error("Couldn't reach the D&D Beyond import service. Try again, or use Export to PDF on D&D Beyond and import the PDF.");}

    let json = await response.json().catch(() => null);
    if(!response.ok || json?.success === false)
    {
        if(response.status == 403 || response.status == 401){throw new Error("D&D Beyond says this character is private. Set it to Public (Settings → Character Privacy) and try again.");}
        if(response.status == 404){throw new Error("D&D Beyond doesn't have a character with that link. Check the number in it.");}
        throw new Error(json?.error ?? json?.message ?? `D&D Beyond answered ${response.status}. Try again, or import its PDF instead.`);
    }
    if(!isDndBeyond(json)){throw new Error("D&D Beyond sent something that isn't a character. Try again, or import its PDF instead.");}
    return fromDndBeyond(json);
}

/** A .json (D&D Beyond or Roll20) or .pdf (5e sheet) file. */
async function readFile(file)
{
    let isPdf = /\.pdf$/i.test(file.name) || file.type == "application/pdf";
    if(isPdf)
    {
        let pdf = await readPdf(file);
        if(Object.keys(pdf.fields).length){return fromPdfFields(pdf.fields);}
        if(!pdf.pages.some((p) => p.items.some((i) => i.s.trim() != "")))
        {
            throw new Error("This PDF is only pictures of the pages, with no text in it (Windows' \"Microsoft Print to PDF\" does this). Print the sheet again and choose \"Save as PDF\" as the printer (Chrome or Edge), or \"Save to PDF\" (Firefox).");
        }
        if(isRoll20Print(pdf.pages, pdf.title)){return fromRoll20Print(pdf.pages, pdf.title);}
        if(isLabelledSheet(pdf.pages)){return fromLabelledSheet(pdf.pages, pdf.title);} //A homemade sheet (Google Docs / Word) with labels like "Character Name:"
        throw new Error("This PDF isn't a sheet the importer knows: use a fillable 5e character sheet, D&D Beyond's Export to PDF, a Roll20 sheet printed with \"Save as PDF\", or a sheet with labels like \"Character Name:\", \"AC:\" and \"Hp:\".");
    }
    if(file.size > 20 * 1024 * 1024){throw new Error("That file is too big to be a character sheet.");}
    return fromJsonText(await file.text());
}

/**
 * Reads a PDF: its form fields ({name: text, or true / false for checkboxes}, in page order),
 * every page's text with where it sits (for printed sheets with no fields), and its title.
 */
async function readPdf(file)
{
    let pdfjs;
    try
    {
        pdfjs = await import(PDFJS);
        pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
    }
    catch(error){throw new Error("Couldn't load the PDF reader. Check your internet connection and try again.");}

    let pdf;
    try{pdf = await pdfjs.getDocument({data: new Uint8Array(await file.arrayBuffer())}).promise;}
    catch(error){throw new Error("That file couldn't be opened as a PDF.");}

    let fields = {};
    let pages = [];
    let title = "";
    try{title = (await pdf.getMetadata())?.info?.Title ?? "";}catch(e){}
    for(let n = 1; n <= pdf.numPages; n++)
    {
        let page = await pdf.getPage(n);
        let view = page.getViewport({scale: 1});
        let text = await page.getTextContent();
        pages.push({width: view.width, height: view.height, items: text.items.filter((i) => typeof i.str == "string")
            .map((i) => ({s: i.str, x: i.transform[4], y: view.height - i.transform[5], w: i.width, h: i.height}))});
        for(let a of await page.getAnnotations())
        {
            if(a.subtype != "Widget" || !a.fieldName){continue;}
            let value;
            if(a.checkBox || a.radioButton){value = a.fieldValue != null && a.fieldValue !== "Off" && (a.exportValue == null || a.fieldValue == a.exportValue || a.checkBox);}
            else if(Array.isArray(a.fieldValue)){value = a.fieldValue.join(", ");}
            else{value = String(a.fieldValue ?? "").replace(/\r\n?/g, "\n");}
            if(fields[a.fieldName] === undefined || fields[a.fieldName] === "" || fields[a.fieldName] === false){fields[a.fieldName] = value;}
        }
    }
    pdf.destroy();
    return {fields, pages, title};
}

/* ------------------------------------------------------------------------------------ *
 *  Spell levels                                                                        *
 * ------------------------------------------------------------------------------------ */

/** The site's spell list: the dashboard's if it's loaded, else the file + the shared list. */
async function spellList()
{
    try
    {
        let loaded = window.top.parent.wholeSpells;
        if(loaded && Object.keys(loaded).length){return loaded;}
    }
    catch(e){}

    //This site's copy of the list, else the D&D site's (the Sheets site has none of its own)
    let list = null;
    for(let url of ["src/spells.json", "https://dnd.axol-apps.com/src/spells.json"])
    {
        list = await fetch(url).then((r) => r.ok ? r.json() : null).catch(() => null);
        if(list){break;}
    }
    list ??= {};
    try
    {
        let extra = await fetch(`${SPELL_SERVICE}/spells`).then((r) => r.ok ? r.json() : {});
        for(let [level, spells] of Object.entries(extra ?? {})){Object.assign(list[level] ??= {}, spells);}
    }
    catch(e){}
    return list;
}

/** The spell with this name in a spell list ({level: {Name: spell}}), any capitalisation: {level, spell} or null. */
function findSpellIn(spells, name)
{
    let target = String(name ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    for(let [level, list] of Object.entries(spells ?? {}))
    {
        for(let [key, spell] of Object.entries(list ?? {}))
        {
            if(key != "hold" && (key.toLowerCase() == target || String(spell?.["name"] ?? "").toLowerCase() == target)){return {level, spell};}
        }
    }
    return null;
}

/** A spell the list doesn't have, looked up through the spell Worker (Open5e): {level, spell} or null. */
async function findSpell(name)
{
    let response = await fetch(`${SPELL_SERVICE}/spell?name=${encodeURIComponent(String(name).trim())}`);
    if(!response.ok){return null;}
    let data = await response.json();
    return data?.spell ? {level: data.level, spell: data.spell} : null;
}

/**
 * The level of every spell the source didn't give one for ({lower-case name: level}): from the
 * site's list, else looked up through the spell Worker (Open5e). Unknown ones are left out.
 */
async function spellLevels(spells)
{
    let missing = spells.filter((s) => s.level === null || s.level === undefined);
    if(missing.length == 0){return {};}

    let list = await spellList();
    let levels = {};
    let lookUp = [];
    for(let s of missing)
    {
        let found = findSpellIn(list, s.name);
        if(found){levels[s.name.toLowerCase()] = parseInt(found.level);}
        else{lookUp.push(s.name);}
    }

    await Promise.all(lookUp.slice(0, 40).map(async (name) =>
    {
        try
        {
            let found = await findSpell(name);
            if(found){levels[name.toLowerCase()] = parseInt(found.level);}
        }
        catch(e){}
    }));
    return levels;
}

/* ------------------------------------------------------------------------------------ *
 *  Preview                                                                             *
 * ------------------------------------------------------------------------------------ */

function previewHtml(character, data, result, isNew, alsoKept)
{
    let e = escapeHtml;
    let rows = [["Name", character?.["charName"] ?? character?.["stats"]?.["name"] ?? "", data.name ?? ""], ...result.changes];
    let html = `<p class="importFrom">From <b>${e(data.source)}</b></p>`;

    if(isNew)
    {
        html += `<table class="importChanges"><tbody>`;
        for(let [label, , after] of rows){html += `<tr><th>${e(label)}</th><td>${e(after) || "<i>none</i>"}</td></tr>`;}
        html += `</tbody></table>`;
    }
    else
    {
        html += `<table class="importChanges"><thead><tr><th></th><th>Now</th><th>After import</th></tr></thead><tbody>`;
        for(let [label, before, after] of rows)
        {
            let same = String(before) == String(after);
            html += `<tr class="${same ? "same" : "changed"}"><th>${e(label)}</th><td>${e(before) || "<i>blank</i>"}</td><td>${e(after) || "<i>blank</i>"}</td></tr>`;
        }
        html += `</tbody></table>`;
        html += `<p class="importNote"><b>Also replaced:</b> saving throws and skills, attacks, coins, equipment, proficiencies &amp; languages, features &amp; traits, personality, appearance, backstory, allies and treasure.</p>`;
        html += `<p class="importNote"><b>Kept:</b> current HP (lowered to the new maximum if it's above it), temp HP, used spell slots, hit dice left, death saves, inspiration and Other${alsoKept ? `, ${e(alsoKept)}` : ""}.</p>`;
    }

    if(result.warnings.length)
    {
        html += `<div class="importWarnings"><b>Check these:</b><ul>${result.warnings.map((w) => `<li>${e(w)}</li>`).join("")}</ul></div>`;
    }
    return html;
}
