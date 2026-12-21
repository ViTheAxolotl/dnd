/**
 * saves.js — saving throws (and checks) asked for by a spell or ability with {@save}.
 *
 * Casting it (mapControler.js handleUseAction) rolls the damage once and saves a request:
 *   playerChar/Vi/saveRequests/<id> {name, ability ("DexteritySave", or a skill for a check), dc,
 *     damage (rolled at the cast, or null), damageShown, half (half damage on a success), byName,
 *     byToken, effect: {description, duration, concentration}, targets: {<token>: {status, ...}}, at}
 * Whoever controls a target gets a popup: the DM for monsters and anything else, a player for their
 * own character and their summons (tokens whose status starts with their name). One popup lists all
 * of that person's targets with the modifier each adds; a blank one has to be filled in, and is
 * saved to that token's sheet for next time. Rolling it rolls every save (with Bless / Bane and the
 * like from js/effects.js), deals the full damage, half or none, adds the spell's lasting effects to
 * those who failed, and posts the results.
 * Response (the {@respond} action, or rolling the asked-for save from the dice roller or the sheet)
 * opens the same popup for the latest request, with the person's other tokens too, so a token the
 * caster forgot to target can still roll.
 */
import { setDoc, deleteDoc, showPopup, sendDiscordMessage, campaignPlayers, DM_LOGIN } from './viMethods.js';
import { saveBonus, applyOnFail, targetMods, nameOf, wakeOnDamage } from './effects.js';
import { drinkBonus } from './drinks.js';

const PATH = "playerChar/Vi/saveRequests";
const AUTO_POPUP_FOR = 30 * 60 * 1000; //Requests older than this don't pop up by themselves (Response still opens them)
const KEEP_FOR = 12 * 60 * 60 * 1000;
const ABILITIES = ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"];
const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (v) => {let n = parseInt(String(v ?? "").replace(/\s+/g, "")); return Number.isFinite(n) ? n : null;};
const signed = (n) => `${n >= 0 ? "+" : ""}${n}`;

let shown = new Set(); //Requests already shown to this person (so each pops up once)
let open = false;

/** "DexteritySave" -> "Dexterity save", "Perception" -> "Perception check". */
export function rollLabel(ability)
{
    let a = String(ability ?? "");
    if(/Save$/.test(a)){return `${a.replace(/Save$/, "")} save`;}
    return a && a != "unknown" ? `${a} check` : "save";
}

/* ------------------------------------------------------------------------------------ *
 *  Who controls a token, and its sheet                                                  *
 * ------------------------------------------------------------------------------------ */

const players = () => [...new Set(Object.values(campaignPlayers ?? {}))].filter((c) => c && c != DM_LOGIN);

/** The character (login's character name) that rolls for a token: a player for their own token and summons, else the DM. */
export function controllerOf(tokenId)
{
    let list = players();
    if(list.includes(tokenId)){return tokenId;}
    let title = String(window.wholeDB?.[tokenId]?.["title"] ?? "");
    let first = title.split(":").pop().split(",")[0].trim();
    if(list.includes(first)){return first;}
    return DM_LOGIN;
}

/** True if this person rolls for the token: their own (or, for the DM, the monsters), the token they're controlling right now (the DM playing a player's character), and that token's summons. */
function iControl(tokenId)
{
    let owner = controllerOf(tokenId);
    let current = window.wholeChar?.[window.player]?.["currentToken"];
    if(current && (tokenId == current || owner == current)){return true;}
    return window.player == DM_LOGIN ? owner == DM_LOGIN : owner == window.player;
}

/** The tokens this person can roll for (theirs and their summons; the DM's monsters). */
function myTokens()
{
    return Object.keys(window.wholeDB ?? {}).filter((id) => !["invisible", "map", "spawnPoint"].includes(id) && window.wholeDB[id]?.["currentHp"] != null && iControl(id));
}

/** Where the token's sheet is: a player's character, or the token's own (monster) sheet. */
function sheetOf(tokenId)
{
    if(window.wholeChar?.[tokenId]?.["stats"] && players().includes(tokenId)){return {stats: window.wholeChar[tokenId]["stats"], path: `playerChar/${tokenId}/stats`, key: tokenId};}
    if(window.wholeChar?.[tokenId]?.["stats"] && !window.wholeDB?.[tokenId]?.["stats"]){return {stats: window.wholeChar[tokenId]["stats"], path: `playerChar/${tokenId}/stats`, key: tokenId};}
    return {stats: window.wholeDB?.[tokenId]?.["stats"] ?? {}, path: `currentMap/${tokenId}/stats`, key: `@${tokenId}`};
}

/** The modifier on the sheet for this roll ("" if there isn't one), and a hint (the ability modifier) for a blank. */
function modifierFor(tokenId, ability)
{
    let stats = sheetOf(tokenId).stats;
    let value = stats?.[ability];
    let have = num(value) != null ? signed(num(value)) : "";
    let base = ABILITIES.find((a) => String(ability).startsWith(a));
    let hint = base && num(stats?.[base]) != null ? `${signed(num(stats[base]))} (${base.slice(0, 3)})` : "e.g. +2";
    return {have, hint};
}

/**
 * Damage cutters the token has: Uncanny Dodge (a reaction that halves the damage, so it can be
 * unticked when the reaction's gone) and Evasion (Dexterity saves for half: none on a success,
 * half on a failure). Read from the sheet's features and feats, its abilities (favourites), a
 * monster's stat block, and the class: Rogue 5+ has Uncanny Dodge, Rogue or Monk 7+ Evasion.
 */
function dodgesOf(tokenId)
{
    let sheet = sheetOf(tokenId);
    let stats = sheet.stats ?? {};
    let character = sheet.key.startsWith("@") ? null : window.wholeChar?.[sheet.key];
    let favorites = Object.values(character?.["favorites"]?.["actions"] ?? {}).flatMap((group) => Object.keys(group && typeof group == "object" ? group : {}));
    let text = [stats["feats"], stats["additionalFeat&Traits"], stats["features"], stats["traits"], ...favorites,
        JSON.stringify(window.wholeDB?.[tokenId]?.["statBlock"] ?? "")].filter(Boolean).join("\n");
    let classes = String(stats["class"] ?? "");
    let levelIn = (name) =>
    {
        let m = classes.match(new RegExp(`\\b${name}\\b[^\\d/]{0,30}(\\d+)?`, "i"));
        if(!m){return 0;}
        return num(m[1]) ?? (classes.includes("/") ? 0 : num(stats["lv"]) ?? 0);
    };
    return {
        uncanny: /uncanny dodge/i.test(text) || levelIn("Rogue") >= 5,
        evasion: /\bevasion\b/i.test(text) || levelIn("Rogue") >= 7 || levelIn("Monk") >= 7
    };
}

/* ------------------------------------------------------------------------------------ *
 *  Asking for it (at the cast)                                                          *
 * ------------------------------------------------------------------------------------ */

/** Saves a new request; returns its id. Old ones are cleared out. */
export function askForSaves(request)
{
    let now = Date.now();
    for(let [id, r] of Object.entries(window.wholeChar?.["Vi"]?.["saveRequests"] ?? {}))
    {
        if(!(now - (r?.at ?? 0) < KEEP_FOR)){deleteDoc(`${PATH}/${id}`);}
    }
    let id = `${now}`;
    let targets = {};
    for(let t of request.targets){targets[t] = {status: "pending"};}
    let saved = {...request, targets, at: now};
    if(saved.damage == null){delete saved.damage; delete saved.damageShown;}
    if(saved.damageHurt == null){delete saved.damageHurt;}
    if(!saved.push){delete saved.push;}
    setDoc(`${PATH}/${id}`, saved);
    //Shown straight away on the caster's own page if they control a target (themselves, a summon), without waiting for the database
    window.wholeChar["Vi"] ??= {};
    window.wholeChar["Vi"]["saveRequests"] = {...(window.wholeChar["Vi"]["saveRequests"] ?? {}), [id]: saved};
    setTimeout(checkSaveRequests, 300);
    return id;
}

/* ------------------------------------------------------------------------------------ *
 *  The popup                                                                            *
 * ------------------------------------------------------------------------------------ */

/** Called whenever the characters change: pops up any new request with targets this person rolls for. */
export function checkSaveRequests()
{
    if(open){return;}
    let now = Date.now();
    let requests = Object.entries(window.wholeChar?.["Vi"]?.["saveRequests"] ?? {}).sort((a, b) => (a[1]?.at ?? 0) - (b[1]?.at ?? 0));
    for(let [id, r] of requests)
    {
        if(shown.has(id) || !(now - (r?.at ?? 0) < AUTO_POPUP_FOR)){continue;}
        let mine = Object.entries(r.targets ?? {}).filter(([t, s]) => s?.status == "pending" && window.wholeDB?.[t] && iControl(t)).map(([t]) => t);
        if(!mine.length){continue;}
        shown.add(id);
        savePopup(id, r, mine, []);
        return;
    }
}

/**
 * Rolling the asked-for save or check from the dice roller or the sheet: ask whether it's for the
 * latest request (then Response opens it) or just a roll of its own. Resolves "respond", "roll",
 * or null (closed: nothing happens).
 */
export async function respondOrRoll(label)
{
    let [, r] = Object.entries(window.wholeChar?.["Vi"]?.["saveRequests"] ?? {}).sort((a, b) => (b[1]?.at ?? 0) - (a[1]?.at ?? 0))[0] ?? [];
    if(!r || !(Date.now() - (r.at ?? 0) < KEEP_FOR)){return "roll";}
    return showPopup({title: label || rollLabel(r.ability), boxClass: "restPopup",
        message: `Is this for ${r.name} (${rollLabel(r.ability)}, DC ${r.dc ?? "?"}, from ${r.byName ?? "?"}), or just a roll of its own?`,
        buttons: [{label: `Roll for ${r.name}`, value: "respond", primary: true}, {label: "Just roll", value: "roll"}]});
}

/** Response: the latest request, with this person's targets ticked and their other tokens to add. */
export async function respondToSave()
{
    let requests = Object.entries(window.wholeChar?.["Vi"]?.["saveRequests"] ?? {}).sort((a, b) => (b[1]?.at ?? 0) - (a[1]?.at ?? 0));
    let [id, r] = requests[0] ?? [];
    if(!r || !(Date.now() - (r.at ?? 0) < KEEP_FOR))
    {
        return showPopup({title: "Response", message: "There's no save or check to answer right now."});
    }
    if(open){return;}
    shown.add(id);
    let pending = Object.entries(r.targets ?? {}).filter(([t, s]) => s?.status == "pending" && window.wholeDB?.[t]).map(([t]) => t);
    let ticked = window.player == DM_LOGIN ? pending : pending.filter(iControl);
    let done = new Set(Object.entries(r.targets ?? {}).filter(([, s]) => s?.status == "done").map(([t]) => t));
    let others = myTokens().filter((t) => !ticked.includes(t) && !done.has(t));
    if(!ticked.length && !others.length)
    {
        return showPopup({title: `Response: ${r.name}`, message: "Everyone you roll for has already rolled for this one."});
    }
    savePopup(id, r, ticked, others);
}

function rowHtml(tokenId, r, ticked)
{
    let {have, hint} = modifierFor(tokenId, r.ability);
    let effects = saveBonusNames(tokenId, r.ability);
    let dodges = r.damage != null ? dodgesOf(tokenId) : {};
    let evasion = dodges.evasion && r.half && r.ability == "DexteritySave";
    if(evasion){effects = [effects, "Evasion: none on a success, half on a fail"].filter(Boolean).join(", ");}
    let dodge = dodges.uncanny ? `<label class="saveDodge" title="Uncanny Dodge: use the reaction to halve the damage taken. Untick if the reaction's already used."><input type="checkbox" class="saveDodgeTick" checked> Uncanny Dodge (half damage)</label>` : "";
    return `<div class="saveRow" data-token="${esc(tokenId)}">
        <label class="saveWho"><input type="checkbox" class="saveTick"${ticked ? " checked" : ""}> <b>${esc(nameOf(tokenId))}</b>${effects ? ` <span class="saveFx">(${esc(effects)})</span>` : ""}</label>
        <input type="text" class="saveMod${have ? "" : " saveBlank"}" value="${esc(have)}" placeholder="${esc(hint)}" inputmode="numeric" autocomplete="off" title="What ${esc(nameOf(tokenId))} adds to the roll">
        <select class="saveAdv"><option value="">Normal</option><option value="adv">Advantage</option><option value="dis">Disadvantage</option></select>
        ${dodge}
    </div>`;
}

function saveBonusNames(tokenId, ability)
{
    let isSave = /Save$/.test(String(ability));
    return (window.wholeDB?.[tokenId]?.["effects"] ? Object.values(window.wholeDB[tokenId]["effects"]) : [])
        .filter((e) => isSave ? e?.mods?.save : e?.mods?.check).map((e) => `${e.name} ${isSave ? e.mods.save : e.mods.check}`).join(", ");
}

async function savePopup(id, r, ticked, others)
{
    open = true;
    let box = null;
    try
    {
        let dmg = r.damage != null ? `<p class="saveInfo">Damage rolled: <b>${r.damage}</b>${r.damageHurt != null ? `, or <b>${r.damageHurt}</b> if already hurt` : ""}${r.half ? ` (half on a success)` : " (none on a success)"}</p>` : "";
        let html = `<p class="saveInfo">Cast by ${esc(r.byName ?? "?")}: roll a <b>${esc(rollLabel(r.ability))}</b>, DC <b>${r.dc ?? "?"}</b>.</p>${dmg}
            <div class="saveHead"><span>Rolling</span><span>Modifier</span><span></span></div>
            ${ticked.map((t) => rowHtml(t, r, true)).join("")}
            ${others.length ? `<details class="saveOthers"${others.length <= 4 || !ticked.length ? " open" : ""}><summary>Not targeted (${others.length}): tick to roll for them too</summary>${others.map((t) => rowHtml(t, r, false)).join("")}</details>` : ""}
            <p class="saveNote">A blank modifier is saved to that sheet for next time.</p>
            <p class="trackerError" id="saveError"></p>`;
        let result = await showPopup({title: r.name, html, boxClass: "savePopup", stayOpen: true,
            buttons: [{label: ticked.length + others.length > 1 ? "Roll saves" : "Roll the save", value: "roll", primary: true}, {label: "Later", value: null}],
            onOpen: (b, close) =>
            {
                box = b;
                let rollBtn = box.querySelector(".popupButtons .popupPrimary");
                rollBtn.classList.add("saveRollBtn");
                rollBtn.onclick = () =>
                {
                    let rows = [...box.querySelectorAll(".saveRow")].filter((row) => row.querySelector(".saveTick").checked);
                    let error = box.querySelector("#saveError");
                    if(!rows.length){error.textContent = "Tick who's rolling."; return;}
                    let picked = [];
                    for(let row of rows)
                    {
                        let input = row.querySelector(".saveMod");
                        let mod = num(input.value);
                        input.classList.toggle("saveMissing", mod == null);
                        if(mod == null){error.textContent = `Fill in ${nameOf(row.dataset.token)}'s modifier.`; input.focus(); return;}
                        picked.push({tokenId: row.dataset.token, mod, typed: input.value.trim(), adv: row.querySelector(".saveAdv").value, dodge: !!row.querySelector(".saveDodgeTick")?.checked});
                    }
                    close(picked);
                };
            }});
        if(Array.isArray(result) && result.length){await rollSaves(id, r, result);}
    }
    finally
    {
        open = false;
        setTimeout(checkSaveRequests, 100);
    }
}

/* ------------------------------------------------------------------------------------ *
 *  Rolling them                                                                         *
 * ------------------------------------------------------------------------------------ */

const d20 = () => Math.floor(Math.random() * 20) + 1;

/** Takes damage: temporary hit points first, never below 0 HP. */
function takeDamage(tokenId, amount)
{
    let token = window.wholeDB?.[tokenId];
    if(!token || !(amount > 0)){return;}
    let temp = num(token.tempHp) ?? 0, hp = num(token.currentHp) ?? 0;
    let fromTemp = Math.min(temp, amount);
    token.tempHp = `${temp - fromTemp}`;
    token.currentHp = `${Math.max(0, hp - (amount - fromTemp))}`;
    setDoc(`currentMap/${tokenId}/tempHp`, token.tempHp);
    setDoc(`currentMap/${tokenId}/currentHp`, token.currentHp);
    wakeOnDamage(tokenId); //Asleep (Sleep): damage wakes it
}

async function rollSaves(id, r, picked)
{
    let isSave = /Save$/.test(String(r.ability));
    let lines = [], shownLines = [], outcomes = [], failedIds = [];
    let latest = window.wholeChar?.["Vi"]?.["saveRequests"]?.[id] ?? r;

    for(let {tokenId, mod, typed, adv, dodge} of picked)
    {
        if(latest.targets?.[tokenId]?.status == "done"){continue;} //Someone else already rolled it
        //A new or changed modifier goes on the sheet for next time
        let sheet = sheetOf(tokenId);
        if(num(sheet.stats?.[r.ability]) !== mod){setDoc(`${sheet.path}/${r.ability}`, signed(mod)); if(sheet.stats){sheet.stats[r.ability] = signed(mod);}}

        let first = d20(), second = adv ? d20() : null;
        let die = adv == "adv" ? Math.max(first, second) : adv == "dis" ? Math.min(first, second) : first;
        let fx = saveBonus(tokenId, isSave);
        let drunk = drinkBonus(sheet.key) || 0;
        let total = die + mod + fx.total + drunk;
        let saved = r.dc != null ? total >= r.dc : null;
        let took = 0;
        //Toll the Dead: the bigger roll against a token that's already below its max HP
        let token = window.wholeDB?.[tokenId];
        let hurt = r.damageHurt != null && (num(token?.currentHp) ?? 0) < (num(token?.maxHp) ?? 0);
        let damage = hurt ? r.damageHurt : r.damage;
        let cut = []; //"Evasion", "Uncanny Dodge": shown with the damage
        if(damage != null && saved !== null)
        {
            took = saved ? (r.half ? Math.floor(damage / 2) : 0) : damage;
            if(r.half && r.ability == "DexteritySave" && dodgesOf(tokenId).evasion){took = saved ? 0 : Math.floor(damage / 2); cut.push("Evasion");}
            if(dodge && took){took = Math.floor(took / 2); cut.push("Uncanny Dodge");}
            if(targetMods(tokenId).resist == "all" && took){took = Math.floor(took / 2);}
            takeDamage(tokenId, took);
        }
        let effectLines = saved === false && r.effect ? applyOnFail({tokenId, entry: {name: r.name, ...r.effect}, by: r.byToken ?? "", byName: r.byName ?? ""}) : [];

        let rolled = `${adv ? `${adv == "adv" ? "Advantage" : "Disadvantage"} (${first}, ${second}) ` : ""}${die}${signed(mod)}${fx.shown ? ` ${fx.shown}` : ""}${drunk ? ` +${drunk} (drinks)` : ""} = **${total}**`;
        let outcome = saved === null ? "" : saved ? "saved" : "failed";
        let dmgText = damage != null && saved !== null ? (took ? `, takes **${took}** damage${hurt ? " (already hurt)" : ""}` : ", no damage") + (cut.length ? ` (${cut.join(", ")})` : "") : "";
        lines.push(`${nameOf(tokenId)}: ${rolled}, ${outcome}${dmgText}.${effectLines.length ? ` ${effectLines.join(" ")}` : ""}`);
        shownLines.push(`<li><b>${esc(nameOf(tokenId))}</b>: ${esc(rolled.replace(/\*\*/g, ""))}, <b>${outcome}</b>${esc(dmgText.replace(/\*\*/g, ""))}${effectLines.length ? `<br><span class="saveFx">${esc(effectLines.join(" "))}</span>` : ""}</li>`);

        outcomes.push(saved);
        if(saved === false){failedIds.push(tokenId);}
        setDoc(`${PATH}/${id}/targets/${tokenId}`, {status: "done", roll: die, total, saved, took});
    }
    if(!lines.length)
    {
        await showPopup({title: r.name, message: "Someone else already rolled for them."});
        return;
    }
    sendDiscordMessage(`${r.name} (${rollLabel(r.ability)}, DC ${r.dc ?? "?"}, cast by ${r.byName ?? "?"}):\n${lines.join("\n")}`);
    //The title says how it went: "Success", "Failure", or "1 success, 2 failures"
    let wins = outcomes.filter((o) => o === true).length, losses = outcomes.filter((o) => o === false).length;
    let verdict = wins + losses < outcomes.length ? "Results"
        : !losses ? "Success" : !wins ? "Failure"
        : `${wins} success${wins == 1 ? "" : "es"}, ${losses} failure${losses == 1 ? "" : "s"}`;
    //Thunderwave, Gust of Wind: those who failed can be pushed from here
    let push = r.push && failedIds.length && window.wholeDB?.[r.byToken] ? r.push : null;
    let choice = await showPopup({title: `${r.name}: ${verdict}`, html: `<ul class="saveResults">${shownLines.join("")}</ul>`, boxClass: "savePopup",
        buttons: push ? [{label: `Push ${failedIds.length == 1 ? "" : "them "}${push} ft`, value: "push", primary: true}, {label: "Done", value: null}] : undefined});
    if(choice == "push")
    {
        let moved = pushTokens(failedIds, r.byToken, push);
        if(moved.length){sendDiscordMessage(`${r.name}: ${moved.join(" ")}`);}
    }
}

/* ------------------------------------------------------------------------------------ *
 *  Pushing (Unarmed Strike's push, Thunderwave, Gust of Wind, a Shove)                  *
 * ------------------------------------------------------------------------------------ */

const COLUMNS = Array.from({length: 26}, (_, i) => `${i + 1}`);
const ROWS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

/** How far the text pushes, in feet ("push it 5 feet away", "pushed 10 feet"), or null. */
export function pushFeet(text)
{
    let m = String(text ?? "").replace(/\{@\w+\s*([^}]*)\}/g, "$1").match(/\bpush(?:es|ed)?\b[^.]{0,60}?(?:up to )?(\d+)\s*(?:feet|ft)/i);
    return m ? parseInt(m[1]) : null;
}

/**
 * Moves each token straight away from `fromId`, one 5-foot square per 5 feet (diagonally when
 * it's diagonal from them), stopping at the edge of the map. Returns lines for the message.
 */
export function pushTokens(ids, fromId, feet)
{
    let from = window.wholeDB?.[fromId];
    let lines = [];
    let fx = COLUMNS.indexOf(String(from?.xPos)), fy = ROWS.indexOf(String(from?.yPos));
    for(let id of ids)
    {
        let token = window.wholeDB?.[id];
        let tx = COLUMNS.indexOf(String(token?.xPos)), ty = ROWS.indexOf(String(token?.yPos));
        if(!token || tx < 0 || ty < 0){continue;}
        let dx = Math.sign(tx - fx), dy = Math.sign(ty - fy);
        if(fx < 0 || fy < 0 || (!dx && !dy)){lines.push(`${nameOf(id)}: couldn't tell which way to push (move it by hand).`); continue;}
        let squares = Math.max(1, Math.floor(feet / 5));
        let nx = Math.min(25, Math.max(0, tx + dx * squares)), ny = Math.min(25, Math.max(0, ty + dy * squares));
        let x = COLUMNS[nx], y = ROWS[ny];
        token.xPos = x; token.yPos = y;
        setDoc(`currentMap/${id}/xPos`, x);
        setDoc(`currentMap/${id}/yPos`, y);
        if(window.wholeChar?.[id]?.["token"]){setDoc(`playerChar/${id}/token/xPos`, x); setDoc(`playerChar/${id}/token/yPos`, y);} //A player's own token copy
        if(window.wholeSummons?.[id] && typeof window.wholeSummons[id] == "object"){setDoc(`playerChar/Vi/summons/${id}/xPos`, x); setDoc(`playerChar/Vi/summons/${id}/yPos`, y);}
        let moved = Math.max(Math.abs(nx - tx), Math.abs(ny - ty)) * 5;
        lines.push(`${nameOf(id)} is pushed ${moved} ft, to ${x}${y}${moved < squares * 5 ? " (the edge of the map)" : ""}.`);
    }
    return lines;
}

/** Asks whether to push the tokens (after a hit or a failed save); pushes and posts it if so. */
export async function offerPush(ids, fromId, feet, what)
{
    ids = ids.filter((id) => window.wholeDB?.[id] && id != fromId);
    if(!ids.length || !feet){return;}
    let html = `<p class="saveInfo">${ids.length == 1 ? `Push ${noHtml(nameOf(ids[0]))}` : "Push them"} ${feet} ft away from ${noHtml(nameOf(fromId))}?</p>`
        + (ids.length > 1 ? ids.map((id) => `<label class="saveWho savePushRow"><input type="checkbox" value="${noHtml(id)}" checked> <b>${noHtml(nameOf(id))}</b></label>`).join("") : "");
    let picked = ids;
    let choice = await showPopup({title: what, html, boxClass: "savePopup",
        buttons: [{label: `Push ${feet} ft`, value: "push", primary: true}, {label: "Not now", value: null}],
        onOpen: (box) => {for(let tick of box.querySelectorAll(".savePushRow input")){tick.onchange = () => {picked = [...box.querySelectorAll(".savePushRow input:checked")].map((t) => t.value);};}}});
    if(choice != "push" || !picked.length){return;}
    let lines = pushTokens(picked, fromId, feet);
    if(lines.length){sendDiscordMessage(`${what}: ${lines.join(" ")}`);}
}

function noHtml(t){return esc(t);}
