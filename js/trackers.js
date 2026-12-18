/**
 * Trackers: every limited-use row on the dashboard, grouped by category (the race, the classes,
 * Feats, and the player's own categories), with a "Manage trackers" button under them.
 *
 * The built-in rows come from js/raceUses.js, js/classUses.js and js/featUses.js. The player
 * can change any of them (name, category, uses, rest, what left-click and right-click do; "Reset
 * to default" undoes it), hide them, or make their own. Everything is saved on the character:
 *   stats/trackers/custom/<id>   {name, category, uses, rest, display, left, right, at}  their own trackers
 *   stats/trackers/edits/<key>   only the fields changed on a built-in one
 *   stats/trackers/hidden/<key>  true while hidden
 * <key> is "<prefix>-<id>" (race-, class-, feat-, custom-). Uses are saved as before:
 * stats/<key>-<n> per icon, or stats/<key>-used for a counter.
 *
 * Uses can be a number or a formula: PB, Level, "Fighter level" (any class), STR..CHA (ability
 * modifiers, at least 1), with + − × ÷ and brackets ("Level × 5", "WIS + 1").
 * Rests: "long" (all back on a long rest), "short" (all back on a short or long rest), "one"
 * (one back on a short rest, all on a long rest), "never" (only by hand).
 * Left-click: the built-in description, the player's own text, or a linked spell/ability's card.
 * Right-click: the built-in action, use a linked spell/ability (Actions tab), roll dice or work
 * out a formula ("1d10 + Level", "PB × 2"), or just mark one spent. Right-click always marks
 * one use spent.
 * Show as: icons (one per use) or numbers ("left / max" with − and +); by default a built-in
 * one keeps its own and the player's own show numbers above 10 uses.
 */
import { setDoc, deleteDoc, showPopup, findSpell, showSpellCard, findAbility, sendDiscordMessage } from './viMethods.js';
import { raceInfo, fullRaceName, makeUseRow, makePoolRow, tickUses } from './raceUses.js';
import { classInfo, classesIn } from './classUses.js';
import { featInfo, chooseSpell } from './featUses.js';
import { descriptionHtml } from './spellText.js';

const num = (value, fallback = 0) => {let n = parseInt(String(value ?? "").replace("+", "")); return Number.isFinite(n) ? n : fallback;};
const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const CLASSES = ["Artificer", "Barbarian", "Bard", "Cleric", "Druid", "Fighter", "Monk", "Paladin", "Ranger", "Rogue", "Sorcerer", "Warlock", "Wizard"];
const ABILITIES = [["STR", "Strength"], ["DEX", "Dexterity"], ["CON", "Constitution"], ["INT", "Intelligence"], ["WIS", "Wisdom"], ["CHA", "Charisma"]];
const RESTS = {long: "Long rest", short: "Short or long rest", one: "One back on a short rest, all on a long rest", never: "Never (only by hand)"};
const RIGHT = {link: "uses", dice: "rolls", mark: "marks a use"};
const path = (who, rest) => `playerChar/${who}/stats/${rest}`;

/* ------------------------------------------------------------------------------------ *
 *  Formulas and dice                                                                    *
 * ------------------------------------------------------------------------------------ */

/** A formula with its words swapped for numbers ("Level × 5" → "8 * 5"). */
function substitute(text, stats)
{
    let level = num(stats?.["lv"], 1);
    let pb = num(stats?.["proficiency"], 2 + Math.floor((level - 1) / 4));
    let classes = classesIn(stats);
    let t = ` ${String(text ?? "").toUpperCase()} `.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
    t = t.replace(new RegExp(`\\b(${CLASSES.join("|").toUpperCase()})\\s+(LEVELS?|LV)\\b`, "g"), (m, name) => classes.find((c) => c.name.toUpperCase() == name)?.level ?? 0);
    t = t.replace(/\b(CHARACTER\s+LEVEL|LEVEL|LV)\b/g, level);
    t = t.replace(/\b(PROFICIENCY\s+BONUS|PROFICIENCY|PROF|PB)\b/g, pb);
    for(let [short, long] of ABILITIES)
    {
        t = t.replace(new RegExp(`\\b(${long.toUpperCase()}|${short})(\\s+MOD(IFIER)?)?\\b`, "g"), Math.max(1, num(stats?.[long])));
    }
    return t.replace(/([\d)])\s*X\s*(?=[\d(])/g, "$1*").trim(); //"5 x 2"
}

/** How many uses a formula gives for this character (a whole number, 0 or more), or null if it doesn't make sense. */
export function evalFormula(text, stats)
{
    let t = substitute(text, stats);
    if(!t || !/^[\d+\-*/().\s]+$/.test(t)){return null;}
    try
    {
        let value = Function(`"use strict"; return (${t});`)();
        return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : null;
    }
    catch(e){return null;}
}

/**
 * Rolls "1d10 + Level", or works out a formula with no dice ("PB × 2"): {total, shown:
 * "1d10 [7] + 5", dice: true/false}, or null if it doesn't make sense.
 */
function rollDice(text, stats)
{
    let t = substitute(text, stats);
    if(!t || !/^[\dD+\-*/().\s]+$/.test(t)){return null;}
    let shown = t;
    let expr = t.replace(/(\d*)D(\d+)/g, (m, count, sides) =>
    {
        let rolls = Array.from({length: Math.min(100, num(count, 1) || 1)}, () => 1 + Math.floor(Math.random() * num(sides, 1)));
        shown = shown.replace(m, `${rolls.length}d${sides} [${rolls.join(", ")}]`);
        return `(${rolls.reduce((s, r) => s + r, 0)})`;
    });
    try
    {
        let total = Function(`"use strict"; return (${expr});`)();
        return Number.isFinite(total) ? {total: Math.floor(total), shown: shown.replace(/\*/g, "×"), dice: /D\d/.test(t)} : null;
    }
    catch(e){return null;}
}

/* ------------------------------------------------------------------------------------ *
 *  What left-click and right-click do                                                   *
 * ------------------------------------------------------------------------------------ */

/** Shows a spell's card, or an ability's description, by name. */
async function showLinked(name, from)
{
    let found = await findSpell(name).catch(() => null);
    if(found?.spell){return showSpellCard(found.spell, {note: from});}
    let ability = await findAbility(name, "", window.wholeActions).catch(() => null); //The site's list, else the Worker (Open5e)
    if(ability){return showPopup({title: ability.key, html: (from ? `<p class="cardFrom">${esc(from)}</p>` : "") + descriptionHtml(ability.ability?.description ?? ""), boxClass: "restPopup"});}
    return showPopup({title: name, message: `${name} isn't in the site's spell or ability lists.`});
}

/** Opens a spell or ability in the Actions tab, ready to use (without a spell slot). */
async function useLinked(name)
{
    let opened = await window.openToUse?.(name, null, true).catch(() => false);
    if(!opened){showPopup({title: name, message: `${name} isn't in the site's spell or ability lists, so one use is just marked spent.`});}
    return true;
}

/** Rolls a tracker's dice and tells everyone. */
async function rollFor(dice, label, stats, who)
{
    let roll = rollDice(dice, stats);
    if(!roll){await showPopup({title: label, message: `"${dice}" isn't a dice roll or formula. Fix it in Manage trackers.`}); return false;}
    let name = stats?.["name"] || who;
    sendDiscordMessage(`${name} used ${label}: ${roll.dice ? "rolled " : ""}${dice} → ${roll.shown} = ${roll.total}.`);
    showPopup({title: label, html: `<p class="restLine">${esc(dice)}</p><p class="restLine">${esc(roll.shown)}</p><p class="restBig">${roll.total}</p>`, boxClass: "restPopup"});
    return true;
}

/* ------------------------------------------------------------------------------------ *
 *  The list                                                                             *
 * ------------------------------------------------------------------------------------ */

/**
 * Every tracker for a character, built-in and their own, with the player's changes applied:
 * [{key, prefix, builtIn, hidden, category, rest, a (the row: id, label, count, pool...),
 *   defaults (before changes), settings (what's saved)}]. who is for messages only.
 */
export function trackerList(stats, who = "")
{
    let saved = stats?.["trackers"] ?? {};
    let edits = saved.edits ?? {}, hidden = saved.hidden ?? {}, custom = saved.custom ?? {};
    let out = [];
    let race = raceInfo(stats);
    for(let a of race?.abilities ?? []){out.push({prefix: "race", a: {...a}, category: race.title});}
    let cls = classInfo(stats);
    for(let a of cls?.abilities ?? []){out.push({prefix: "class", a: {...a}, category: cls.title});}
    let feat = featInfo(stats);
    for(let a of feat?.abilities ?? [])
    {
        let tip = a.label == a.featName || a.chosen ? a.tip : `${a.featName}: ${a.tip.replace(/^[^:]*:\s*/, "")}`;
        out.push({prefix: "feat", a: {...a, tip}, category: "Feats"});
    }
    for(let t of out){t.builtIn = true;}

    let mine = Object.entries(custom).sort(([, x], [, y]) => (x?.at ?? 0) - (y?.at ?? 0));
    for(let [id, c] of mine)
    {
        out.push({prefix: "custom", builtIn: false, category: c?.category || "Other",
            a: {id, name: c?.name ?? "Tracker", label: c?.name ?? "Tracker", count: 1, desc: "", spell: false}});
    }

    for(let t of out)
    {
        let a = t.a;
        t.key = `${t.prefix}-${a.id}`;
        t.hidden = !!hidden[t.key];
        t.rest = a.regainOne ? "one" : a.short ? "short" : "long";
        t.defaults = {name: a.label ?? a.name, category: t.category, count: a.count, rest: t.rest, pool: !!a.pool};
        t.settings = (t.builtIn ? edits[t.key] : custom[a.id]) ?? {};
        let s = t.settings;
        let label = s.name || (a.label ?? a.name);
        a.label = label;
        if(!t.builtIn){a.name = label;}
        if(s.category){t.category = s.category;}
        if(s.uses != null && s.uses !== ""){let n = evalFormula(s.uses, stats); if(n != null){a.count = n;}}
        if(RESTS[s.rest]){t.rest = s.rest;}
        a.short = t.rest == "short";
        a.regainOne = t.rest == "one";
        if(!t.builtIn){a.pool = a.count > 10;} //Lots of uses: a counter instead of icons
        if(s.display == "icons"){a.pool = false;} //Or what the player chose
        else if(s.display == "numbers"){a.pool = true;}

        let left = s.left?.type ?? (t.builtIn ? "default" : "text");
        if(left == "text")
        {
            let text = s.left?.text || "No description yet. Add one in Manage trackers.";
            a.desc = text;
            a.onLeft = () => showPopup({title: label, html: `<p class="restLine">${esc(text).replace(/\n/g, "<br>")}</p>`, boxClass: "restPopup"});
        }
        else if(left == "link" && s.left?.link){a.onLeft = () => showLinked(s.left.link, `${label} (${t.category})`);}

        let right = s.right?.type ?? (t.builtIn ? "default" : "mark");
        if(right == "link" && s.right?.link){a.onRight = () => useLinked(s.right.link);}
        else if(right == "dice" && s.right?.dice){a.onRight = () => rollFor(s.right.dice, label, stats, who);}
        else if(right == "mark"){a.onRight = async () => true;}

        if(!t.builtIn || s.name || s.rest || s.uses)
        {
            let does = right == "dice" ? `rolls ${s.right?.dice}` : right == "link" ? `uses ${s.right?.link}` : right == "mark" ? "marks a use" : "uses it";
            a.tip = `${label}: ${a.count} use${a.count == 1 ? "" : "s"}, back: ${RESTS[t.rest].toLowerCase()}. Right-click ${does}.`;
        }
        a.tip ??= label;
    }
    return out;
}

/**
 * What a rest puts back, as [[saved key, value, what it is, category], ...]. "long": everything
 * but "never"; "short": the short-rest ones, and one use of the "one" ones (the last one marked).
 */
export function trackersReset(stats, type)
{
    let out = [];
    for(let t of trackerList(stats))
    {
        let a = t.a, label = a.label ?? a.name;
        if(t.rest == "never"){continue;}
        let all = type == "long" || t.rest == "short";
        if(a.pool)
        {
            let key = `${t.key}-used`;
            let spent = num(stats?.[key]);
            if(spent <= 0){continue;}
            if(all){out.push([key, 0, label, t.category]);}
            else if(t.rest == "one"){out.push([key, spent - 1, `one of ${label}`, t.category]);}
            continue;
        }
        let used = Object.keys(stats ?? {}).filter((k) => k.startsWith(`${t.key}-`) && /^\d+$/.test(k.slice(t.key.length + 1)) && stats[k] == true)
            .sort((x, y) => num(x.split("-").pop()) - num(y.split("-").pop()));
        if(!used.length){continue;}
        if(all){used.forEach((k) => out.push([k, false, label, t.category]));}
        else if(t.rest == "one"){out.push([used.at(-1), false, /Dice\b/.test(label) ? `one ${label.replace(/Dice\b/, "Die")}` : `one use of ${label}`, t.category]);}
    }
    return out;
}

/** For the rest popups' "Also comes back" list: [{title: category, list: "A, B and C", many}]. */
export function trackerLines(stats, type)
{
    let groups = new Map();
    for(let t of trackerList(stats))
    {
        if(t.hidden || t.rest == "never" || (type == "short" && t.rest == "long")){continue;}
        let label = t.a.label ?? t.a.name;
        let name = type == "short" && t.rest == "one" ? `one use of ${label}` : label;
        if(!groups.has(t.category)){groups.set(t.category, []);}
        if(!groups.get(t.category).includes(name)){groups.get(t.category).push(name);}
    }
    return [...groups].map(([title, names]) => ({title, list: names.length == 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`, many: names.length > 1}));
}

/* ------------------------------------------------------------------------------------ *
 *  Drawing                                                                              *
 * ------------------------------------------------------------------------------------ */

/**
 * character() returns whose trackers to show (or null to hide). Returns show(), to call
 * whenever the character data changes.
 */
export function setUpTrackers(character)
{
    let area = document.getElementById("trackers");
    let drawnFor = null;
    let pools = [];
    let el = (tag, cls, text) => {let e = document.createElement(tag); if(cls){e.className = cls;} if(text != null){e.textContent = text;} return e;};

    return function show()
    {
        if(!area){return;}
        let who = character();
        let stats = who ? window.wholeChar?.[who]?.["stats"] : null;
        if(!stats){area.hidden = true; drawnFor = null; return;}
        area.hidden = false;

        let list = trackerList(stats, who).filter((t) => !t.hidden);
        let race = raceInfo(stats);
        let needsSub = race?.needsSub ? race.title : "";
        let key = `${who}|${needsSub}|${JSON.stringify(stats["trackers"] ?? {})}|${list.map((t) => [t.key, t.category, t.a.count, t.a.label, t.a.chosen ?? "", t.rest].join(":")).join(",")}`;
        if(key != drawnFor)
        {
            drawnFor = key;
            pools = [];
            let groups = new Map();
            if(needsSub){groups.set(needsSub, []);} //"Elf" with no lineage: its section asks which
            for(let t of list){if(!groups.has(t.category)){groups.set(t.category, []);} groups.get(t.category).push(t);}

            let parts = [];
            for(let [category, entries] of groups)
            {
                let section = el("div", "trackerSection");
                let title = el("h6", "raceUsesTitle", category);
                if(category == "Feats"){title.title = featInfo(stats)?.feats.join(", ") ?? "";}
                section.appendChild(title);
                if(category == needsSub)
                {
                    let pick = el("label", "raceUsesPick", `${race.race.subLabel}: `);
                    let select = el("select");
                    select.appendChild(new Option("Choose…", ""));
                    for(let [k, s] of Object.entries(race.race.subs)){select.appendChild(new Option(s.name, k));}
                    select.onchange = () =>
                    {
                        if(!select.value){return;}
                        setDoc(path(who, "subrace"), select.value);
                        setDoc(path(who, "race"), fullRaceName(race.race, select.value)); //The sheet's Race box says it too
                    };
                    pick.appendChild(select);
                    section.appendChild(pick);
                }
                if(entries.length)
                {
                    let rows = el("div", "raceUsesList");
                    for(let t of entries)
                    {
                        let a = {...t.a};
                        if(typeof t.a.choose == "string"){let feat = {...t.a}; a.choose = () => chooseSpell(who, feat);} //A feat's spell to pick
                        if(a.pool){let row = makePoolRow(a, who, t.prefix, () => window.wholeChar?.[who]?.["stats"]); pools.push(row); rows.appendChild(row);}
                        else{rows.appendChild(makeUseRow(a, who, t.prefix));}
                    }
                    section.appendChild(rows);
                }
                parts.push(section);
            }
            let manageButton = el("button", "gridButton trackerManage", "Manage trackers");
            manageButton.type = "button";
            manageButton.onclick = () => manage(who);
            parts.push(manageButton);
            area.replaceChildren(...parts);
        }
        tickUses(area, stats);
        for(let row of pools){row.refresh();}
    };
}

/* ------------------------------------------------------------------------------------ *
 *  Manage trackers                                                                      *
 * ------------------------------------------------------------------------------------ */

const statsOf = (who) => window.wholeChar?.[who]?.["stats"] ?? {};
const settle = () => new Promise((resolve) => setTimeout(resolve, 150)); //Lets a save reach the page's copy before redrawing

/** The list of trackers: Edit or Hide/Show for each, Create at the bottom. */
async function manage(who)
{
    for(;;)
    {
        let list = trackerList(statsOf(who), who);
        let groups = new Map();
        for(let t of list){if(!groups.has(t.category)){groups.set(t.category, []);} groups.get(t.category).push(t);}
        let html = groups.size ? "" : `<p class="restLine">No trackers yet. Create one below.</p>`;
        for(let [category, entries] of groups)
        {
            html += `<h4 class="trackerCat">${esc(category)}</h4>` + entries.map((t) =>
            {
                let note = !t.builtIn ? "your own" : Object.keys(t.settings).length ? "changed" : "";
                return `<div class="trackerRow${t.hidden ? " trackerHidden" : ""}"><span class="trackerName">${esc(t.a.label)}${note ? ` <span class="restNote">(${note})</span>` : ""}</span>`
                    + `<button type="button" class="gridButton trackerBtn" data-act="edit" data-key="${esc(t.key)}">Edit</button>`
                    + `<button type="button" class="gridButton trackerBtn" data-act="hide" data-key="${esc(t.key)}">${t.hidden ? "Show" : "Hide"}</button></div>`;
            }).join("");
        }
        let choice = await showPopup({title: "Manage trackers", html, boxClass: "restPopup trackerPopup",
            buttons: [{label: "Create tracker", value: {act: "create"}}, {label: "Done", value: null, primary: true}],
            onOpen: (box, close) => {for(let b of box.querySelectorAll("[data-act]")){b.onclick = () => close({act: b.dataset.act, key: b.dataset.key});}}});
        if(!choice){return;}
        let t = list.find((x) => x.key == choice.key);
        if(choice.act == "hide" && t)
        {
            if(t.hidden){deleteDoc(path(who, `trackers/hidden/${t.key}`));}
            else{setDoc(path(who, `trackers/hidden/${t.key}`), true);}
            await settle();
        }
        else if(choice.act == "edit" && t){await editTracker(who, t, list);}
        else if(choice.act == "create"){await editTracker(who, null, list);}
    }
}

/** Which kind of uses a saved formula is, for the form's dropdown. */
function usesKind(uses)
{
    let u = String(uses ?? "").trim().toUpperCase();
    if(/^\d+$/.test(u)){return "number";}
    if(u == "PB"){return "pb";}
    if(ABILITIES.some(([short]) => short == u)){return "ability";}
    if(u == "LEVEL" || new RegExp(`^(${CLASSES.join("|").toUpperCase()}) LEVEL$`).test(u)){return "level";}
    return "formula";
}

/** The create / edit form. t is the tracker to edit, or null to make a new one. */
async function editTracker(who, t, list)
{
    let stats = statsOf(who);
    let s = t?.settings ?? {};
    let builtIn = !!t?.builtIn;
    let categories = [...new Set(list.map((x) => x.category))];
    let category = t?.category ?? categories.at(-1) ?? "";
    let uses = s.uses ?? String(t?.a.count ?? 1);
    let kind = usesKind(uses);
    let left = s.left ?? {type: builtIn ? "default" : "text"};
    let right = s.right ?? {type: builtIn ? "default" : "mark"};
    let names = [...new Set([
        ...Object.values(window.wholeSpells ?? {}).flatMap((level) => Object.values(level ?? {}).map((sp) => sp?.name)),
        ...Object.values(window.wholeActions ?? {}).flatMap((tag) => Object.keys(tag ?? {}).filter((k) => k != "hold"))
    ].filter(Boolean))].sort((x, y) => x.localeCompare(y));
    let option = (value, text, chosen) => `<option value="${esc(value)}"${value == chosen ? " selected" : ""}>${esc(text)}</option>`;
    let field = (label, inner, id = "") => `<label class="trackerField"${id ? ` id="${id}"` : ""}><span>${label}</span>${inner}</label>`;

    let html = field("Name", `<input id="trName" type="text" value="${esc(s.name || (t?.a.label ?? ""))}">`)
        + field("Category", `<select id="trCat">${categories.map((c) => option(c, c, category)).join("")}${option("__new", "New category…", categories.length ? "" : "__new")}</select>`)
        + field("New category", `<input id="trCatNew" type="text" placeholder="Category name">`, "trCatNewRow")
        + field("How many uses", `<select id="trUsesKind">${option("number", "A number", kind)}${option("pb", "Proficiency bonus", kind)}${option("ability", "Ability modifier", kind)}${option("level", "Level", kind)}${option("formula", "Formula", kind)}</select>`)
        + field("Number", `<input id="trUsesNum" type="number" min="0" value="${kind == "number" ? esc(uses) : "1"}">`, "trUsesNumRow")
        + field("Ability", `<select id="trUsesAbility">${ABILITIES.map(([short, long]) => option(short, long, String(uses).toUpperCase())).join("")}</select>`, "trUsesAbilityRow")
        + field("Level", `<select id="trUsesLevel">${option("LEVEL", "Character level", String(uses).toUpperCase())}${classesIn(stats).map((c) => option(`${c.name.toUpperCase()} LEVEL`, `${c.name} level`, String(uses).toUpperCase())).join("")}</select>`, "trUsesLevelRow")
        + field("Formula", `<input id="trUsesFormula" type="text" placeholder="e.g. Level × 5, WIS + 1, PB × 2" value="${kind == "formula" ? esc(uses) : ""}">`, "trUsesFormulaRow")
        + `<p class="restNote" id="trUsesHelp">You can use PB, Level, a class's level ("Fighter level"), STR DEX CON INT WIS CHA (modifiers, at least 1), + − × ÷ and brackets.</p>`
        + `<p class="restNote" id="trUsesNow"></p>`
        + field("Show as", `<select id="trDisplay">${option("auto", builtIn ? `Its default (${t.defaults.pool ? "numbers" : "icons"})` : "Automatic (numbers above 10 uses)", s.display ?? "auto")}${option("icons", "Icons (one per use)", s.display)}${option("numbers", "Numbers (left / max with − and +)", s.display)}</select>`)
        + field("Comes back", `<select id="trRest">${Object.entries(RESTS).map(([k, v]) => option(k, v, s.rest ?? t?.rest ?? "long")).join("")}</select>`)
        + field("Left-click (its name)", `<select id="trLeft">${builtIn ? option("default", "Built-in description", left.type) : ""}${option("text", "My own description", left.type)}${option("link", "A spell or ability's description", left.type)}</select>`)
        + `<textarea id="trLeftText" rows="4" placeholder="What it does">${esc(left.text ?? "")}</textarea>`
        + `<input id="trLeftLink" type="text" list="trLinks" placeholder="Spell or ability name" value="${esc(left.link ?? "")}">`
        + field("Right-click", `<select id="trRight">${builtIn ? option("default", "Built-in action", right.type) : ""}${option("link", "Use a spell or ability", right.type)}${option("dice", "Roll dice or work out a formula", right.type)}${option("mark", "Just mark one use spent", right.type)}</select>`)
        + `<input id="trRightLink" type="text" list="trLinks" placeholder="Spell or ability name" value="${esc(right.link ?? "")}">`
        + `<input id="trRightDice" type="text" placeholder="e.g. 1d10 + Level, or PB × 2" value="${esc(right.dice ?? "")}">`
        + `<p class="restNote" id="trRightHelp">Dice like 1d10 or 2d6, and the same words as the uses formula: PB, Level, "Fighter level", STR DEX CON INT WIS CHA, + − × ÷ and brackets.</p>`
        + `<p class="restNote">Right-click always marks one use spent too.</p>`
        + `<datalist id="trLinks">${names.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>`
        + `<p class="trackerError" id="trError"></p>`;

    let buttons = [{label: "Save", value: "save", primary: true}, {label: "Cancel", value: null}];
    if(builtIn && Object.keys(s).length){buttons.splice(1, 0, {label: "Reset to default", value: "reset"});}
    if(t && !builtIn){buttons.splice(1, 0, {label: "Delete", value: "delete"});}

    let box = null;
    let read = () =>
    {
        let get = (id) => box.querySelector(`#${id}`);
        let usesKindNow = get("trUsesKind").value;
        let usesValue = {number: get("trUsesNum").value.trim(), pb: "PB", ability: get("trUsesAbility").value, level: get("trUsesLevel").value, formula: get("trUsesFormula").value.trim()}[usesKindNow];
        let leftType = get("trLeft").value, rightType = get("trRight").value;
        return {
            name: get("trName").value.trim(),
            category: get("trCat").value == "__new" ? get("trCatNew").value.trim() : get("trCat").value,
            uses: usesValue,
            rest: get("trRest").value,
            display: get("trDisplay").value,
            left: leftType == "text" ? {type: "text", text: get("trLeftText").value.trim()} : leftType == "link" ? {type: "link", link: get("trLeftLink").value.trim()} : {type: "default"},
            right: rightType == "link" ? {type: "link", link: get("trRightLink").value.trim()} : rightType == "dice" ? {type: "dice", dice: get("trRightDice").value.trim()} : {type: rightType}
        };
    };
    let problem = (v) =>
    {
        if(!v.name){return "Give it a name.";}
        if(!v.category){return "Choose a category or name a new one.";}
        if(evalFormula(v.uses, stats) == null){return "How many uses doesn't work out to a number.";}
        if(v.left.type == "link" && !v.left.link){return "Type the spell or ability for left-click.";}
        if(v.right.type == "link" && !v.right.link){return "Type the spell or ability for right-click.";}
        if(v.right.type == "dice" && !rollDice(v.right.dice, stats)){return "The roll doesn't look right. Try something like 1d10 + Level, or PB × 2.";}
        return "";
    };

    let answer = await showPopup({title: t ? `Edit: ${t.a.label}` : "Create tracker", html, boxClass: "restPopup trackerPopup", buttons, stayOpen: true,
        onOpen: (b, close) =>
        {
            box = b;
            let get = (id) => box.querySelector(`#${id}`);
            let update = () =>
            {
                get("trCatNewRow").hidden = get("trCat").value != "__new";
                let k = get("trUsesKind").value;
                for(let [row, kinds] of [["trUsesNumRow", ["number"]], ["trUsesAbilityRow", ["ability"]], ["trUsesLevelRow", ["level"]], ["trUsesFormulaRow", ["formula"]], ["trUsesHelp", ["formula"]]]){get(row).hidden = !kinds.includes(k);}
                let n = evalFormula(read().uses, stats);
                get("trUsesNow").textContent = n == null ? "That doesn't work out to a number yet." : `That's ${n} use${n == 1 ? "" : "s"} for this character right now.`;
                get("trLeftText").hidden = get("trLeft").value != "text";
                get("trLeftLink").hidden = get("trLeft").value != "link";
                get("trRightLink").hidden = get("trRight").value != "link";
                get("trRightDice").hidden = get("trRightHelp").hidden = get("trRight").value != "dice";
            };
            box.addEventListener("input", update);
            box.addEventListener("change", update);
            update();
            let save = box.querySelector(".popupPrimary");
            save.onclick = () =>
            {
                let why = problem(read());
                if(why){get("trError").textContent = why; return;}
                close("save");
            };
            get("trName").focus({preventScroll: true});
        }});
    if(!answer){return;}

    if(answer == "delete")
    {
        let sure = await showPopup({title: `Delete ${t.a.label}?`, message: "This tracker will be gone for good.", buttons: [{label: "Delete", value: true, primary: true}, {label: "Cancel", value: null}]});
        if(sure){deleteDoc(path(who, `trackers/custom/${t.a.id}`)); deleteDoc(path(who, `trackers/hidden/${t.key}`)); await settle();}
        return;
    }
    if(answer == "reset"){deleteDoc(path(who, `trackers/edits/${t.key}`)); await settle(); return;}

    let v = read();
    if(t){moveUses(who, stats, t, v);}
    if(v.display == "auto"){delete v.display;}
    if(!t || !builtIn)
    {
        let id = t?.a.id ?? `t${Date.now().toString(36)}`;
        setDoc(path(who, `trackers/custom/${id}`), {...v, at: s.at ?? Date.now()});
    }
    else //A built-in one: keep only what's different from its own, so the rest still follows the sheet (uses go up with level)
    {
        let d = t.defaults;
        let changed = {};
        if(v.name != d.name){changed.name = v.name;}
        if(v.category != d.category){changed.category = v.category;}
        if(evalFormula(v.uses, stats) != d.count || (usesKind(v.uses) != "number")){changed.uses = v.uses;}
        if(v.rest != d.rest){changed.rest = v.rest;}
        if(v.display){changed.display = v.display;}
        if(v.left.type != "default"){changed.left = v.left;}
        if(v.right.type != "default"){changed.right = v.right;}
        if(Object.keys(changed).length){setDoc(path(who, `trackers/edits/${t.key}`), changed);}
        else{deleteDoc(path(who, `trackers/edits/${t.key}`));}
    }
    await settle();
}

/**
 * Icons and numbers are saved differently (stats/<key>-<n> per icon, stats/<key>-used for the
 * count), so when "Show as" changes, the spent uses move over to the new way.
 */
function moveUses(who, stats, t, v)
{
    let count = evalFormula(v.uses, stats) ?? t.a.count;
    let toPool = v.display == "numbers" || (v.display == "auto" && (t.builtIn ? t.defaults.pool : count > 10));
    if(toPool == !!t.a.pool){return;}
    let icons = Object.keys(stats).filter((k) => k.startsWith(`${t.key}-`) && /^\d+$/.test(k.slice(t.key.length + 1)));
    let spent = t.a.pool ? num(stats[`${t.key}-used`]) : icons.filter((k) => stats[k] == true).length;
    spent = Math.min(spent, count);
    if(toPool)
    {
        for(let k of icons){if(stats[k] == true){setDoc(path(who, k), false);}}
        setDoc(path(who, `${t.key}-used`), spent);
    }
    else
    {
        setDoc(path(who, `${t.key}-used`), 0);
        for(let n = 0; n < count; n++){setDoc(path(who, `${t.key}-${n}`), n < spent);}
    }
}

