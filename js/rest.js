/**
 * Short and long rests (2024 rules), from the Rest button next to AC on the dashboard.
 *
 *   Player   Rest -> Short Rest: pick how many hit dice to spend, they're rolled (+ Con
 *            each, at least 1 HP a die) and the HP comes back. A Warlock's pact slots come
 *            back, and a Wizard can use Arcane Recovery (once per long rest).
 *            Rest -> Long Rest: full HP, temp HP gone, all hit dice and spell slots back,
 *            death saves cleared.
 *   DM       Rest -> a checklist of the players (for anyone who isn't resting).
 *            Long Rest is done for them straight away. Short Rest asks each of them how many
 *            hit dice to spend (playerChar/<char>/restRequest), the next time their
 *            dashboard is open.
 *
 * What the sheet doesn't track (Rage, Ki/Focus, Channel Divinity...) is listed as a
 * reminder for each class. Results go to the combat feed.
 */
import { raceUsesToClear, raceInfo } from './raceUses.js';
import { featUsesToClear, featInfo } from './featUses.js';
import { classUsesReset } from './classUses.js';
import { setDoc, deleteDoc, showPopup, sendDiscordMessage, DM_LOGIN, campaignPlayers } from './viMethods.js';

/** How long a DM's short-rest call waits for the player to open their dashboard. */
const REQUEST_LIFETIME = 30 * 60 * 1000;

let open = false; //One rest popup at a time

const esc = (text) => String(text ?? "").replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
const num = (value, fallback = 0) => {let n = parseInt(value); return Number.isFinite(n) ? n : fallback;};
const popupDoc = () => {try{if(window.top.document.body){return window.top.document;}}catch(e){} return document;};

/* ------------------------------------------------------------------------------------ *
 *  Reading a character                                                                  *
 * ------------------------------------------------------------------------------------ */

const stats = (who) => window.wholeChar?.[who]?.["stats"] ?? {};
const nameOf = (who) => window.wholeChar?.[who]?.["charName"] || who;

/** Current / max / temp HP: the map token's (what the dashboard shows), else the sheet's. */
function hpOf(who)
{
    let token = window.wholeDB?.[who] ?? window.wholeChar?.[who]?.["token"];
    let s = stats(who);
    return {
        current: num(token?.["currentHp"] ?? s["currentHp"]),
        max: num(token?.["maxHp"] ?? s["maxHp"]),
        temp: num(token?.["tempHp"] ?? s["tempHp"])
    };
}

/** Saves HP to the sheet, the player's token and the map token (whichever exist). */
function saveHp(who, current, temp = null)
{
    if(hpOf(who).max <= 0){return;} //No HP set up on this character
    let places = [`playerChar/${who}/stats`];
    if(window.wholeChar?.[who]?.["token"]){places.push(`playerChar/${who}/token`);}
    if(window.wholeDB?.[who]){places.push(`currentMap/${who}`);}
    for(let place of places)
    {
        setDoc(`${place}/currentHp`, `${current}`);
        if(temp != null){setDoc(`${place}/tempHp`, `${temp}`);}
    }
}

/** Constitution modifier: the sheet's "+2" box, else worked out from the score. */
function conMod(who)
{
    let s = stats(who);
    let mod = parseInt(String(s["Constitution"] ?? "").replace("+", ""));
    if(Number.isFinite(mod)){return mod;}
    let score = parseInt(s["Constitution-ext"]);
    return Number.isFinite(score) ? Math.floor((score - 10) / 2) : 0;
}

/**
 * The hit-dice rows as the sheet shows them: [{dieSize: "d8", totalCount, currentCount}].
 * With none saved the sheet shows one row of d8s, one per level, all unused.
 */
function hitDiceOf(who)
{
    let s = stats(who);
    let level = num(s["lv"], 1);
    let rows = Object.values(s["multiclassHitDice"] ?? {});
    if(rows.length == 0){return [{dieSize: "d8", totalCount: level, currentCount: level}];}
    return rows.map((r) =>
    {
        let total = num(r.totalCount, 1);
        return {dieSize: /^d\d+$/.test(r.dieSize) ? r.dieSize : "d8", totalCount: total, currentCount: Math.max(0, Math.min(num(r.currentCount), total))};
    });
}

/** Used spell slots: {level: [checkbox keys]} (only slots the sheet still draws). */
function usedSlotsOf(who)
{
    let s = stats(who);
    let used = {};
    for(let level = 1; level <= 9; level++)
    {
        let count = num(s[`level${level}-slot`]);
        for(let i = 0; i < count; i++)
        {
            let key = `level${level}-cb-${i}`;
            if(s[key] == true){(used[level] ??= []).push(key);}
        }
    }
    return used;
}

const CLASSES = ["Artificer", "Barbarian", "Bard", "Cleric", "Druid", "Fighter", "Monk", "Paladin", "Ranger", "Rogue", "Sorcerer", "Warlock", "Wizard"];

/**
 * The classes named in the sheet's Class box ("Wizard (School of Necromancy)",
 * "Fighter 3 / Wizard 2"...), each with its level: the number after it, else the
 * character's level when there's only one class.
 */
function classesOf(who)
{
    let s = stats(who);
    let text = String(s["class"] ?? "");
    let found = [];
    for(let name of CLASSES)
    {
        let match = text.match(new RegExp(`\\b${name}\\b(?:[^\\d/,&+]*?(\\d+))?`, "i"));
        if(match){found.push({name, level: match[1] ? num(match[1]) : null, at: match.index});}
    }
    found.sort((a, b) => a.at - b.at);
    for(let c of found){c.level ??= found.length == 1 ? num(s["lv"], 1) : null;}
    return found;
}

/** What each class gets back that the sheet doesn't track (2024 rules). */
function remindersFor(classes, type)
{
    let list = [];
    let atLeast = (c, lv) => c.level == null || c.level >= lv;
    for(let c of classes)
    {
        let add = (text) => list.push(`<b>${c.name}:</b> ${text}`);
        if(type == "short")
        {
            switch(c.name)
            {
                case "Barbarian": add("regain one use of Rage."); break;
                case "Bard": if(atLeast(c, 5)){add("regain all uses of Bardic Inspiration (Font of Inspiration).");} break;
                case "Cleric": if(atLeast(c, 2)){add("regain one use of Channel Divinity.");} break;
                case "Druid": if(atLeast(c, 2)){add("regain one use of Wild Shape.");} break;
                case "Fighter": add("regain one use of Second Wind" + (atLeast(c, 2) ? ", and Action Surge." : ".")); break;
                case "Monk": if(atLeast(c, 2)){add("regain all Focus Points.");} break;
                case "Paladin": if(atLeast(c, 3)){add("regain one use of Channel Divinity.");} break;
                case "Sorcerer": if(atLeast(c, 5)){add("Sorcerous Restoration: regain sorcery points up to half your Sorcerer level (once per long rest).");} break;
                case "Warlock": add("all Pact Magic spell slots come back."); break;
                case "Wizard": add("Arcane Recovery (once per long rest)."); break;
            }
        }
        else
        {
            switch(c.name)
            {
                case "Artificer": add("Flash of Genius and other once-a-day features come back."); break;
                case "Barbarian": add("all uses of Rage."); break;
                case "Bard": add("all uses of Bardic Inspiration."); break;
                case "Cleric": add("all uses of Channel Divinity" + (atLeast(c, 10) ? ", and Divine Intervention." : ".")); break;
                case "Druid": add("all uses of Wild Shape."); break;
                case "Fighter": add("all uses of Second Wind and Action Surge" + (atLeast(c, 9) ? ", and Indomitable." : ".")); break;
                case "Monk": add("all Focus Points."); break;
                case "Paladin": add("Lay on Hands is refilled, and all uses of Channel Divinity."); break;
                case "Ranger": add("free castings of Hunter's Mark (Favored Enemy)."); break;
                case "Sorcerer": add("all Sorcery Points" + (atLeast(c, 5) ? ", and Sorcerous Restoration can be used again." : ".")); break;
                case "Warlock": add("Pact Magic slots" + (atLeast(c, 11) ? " and Mystic Arcanum spells." : ".")); break;
                case "Wizard": add("Arcane Recovery can be used again."); break;
            }
        }
    }
    return list;
}

/** A number box with the dashboard's + and - buttons either side. */
const stepper = (attrs) => `<span class="restStepper"><button type="button" class="inOrDe restStep" data-step="1">+</button><input type="number" ${attrs} min="0" step="1" value="0"><button type="button" class="inOrDe restStep" data-step="-1">-</button></span>`;

/** The "Also comes back" list: the racial abilities first, then feats, then the class reminders. */
const remindersHtml = (list, race = null, feat = null) =>
{
    let items = [race, feat].filter(Boolean).map((r) => `<b>${esc(r.title)}:</b> ${esc(r.list)}.`).concat(list);
    return items.length ? `<div class="restReminders"><p>Also comes back:</p><ul>${items.map((r) => `<li>${r}</li>`).join("")}</ul></div>` : "";
};

/* ------------------------------------------------------------------------------------ *
 *  The button                                                                           *
 * ------------------------------------------------------------------------------------ */

/** Hooks up the Rest button (players rest their own character; the DM gets the checklist). */
export function setUpRest(button)
{
    if(!button){return;}
    button.onclick = async () =>
    {
        if(open){return;}
        if(window.player == DM_LOGIN){return dmRest();}
        let who = window.player;
        if(!window.wholeChar?.[who]?.["stats"]){return showPopup({title: "Rest", message: "Your character doesn't have a sheet yet."});}

        open = true;
        let choice = await showPopup({title: `Rest: ${nameOf(who)}`, message: "Which kind of rest?",
            buttons: [{label: "Short Rest", value: "short"}, {label: "Long Rest", value: "long", primary: true}, {label: "Cancel", value: null}]});
        open = false;
        if(choice == "short"){shortRest(who);}
        else if(choice == "long"){confirmLongRest(who);}
    };
}

/**
 * parent.js data arrived: if the DM called a short rest for this player, ask them now.
 * The call is removed once they answer (on any of their devices).
 */
export function checkRestRequest(data = window.wholeChar)
{
    let who = window.player;
    if(!who || who == DM_LOGIN || open){return;}
    let request = data?.[who]?.["restRequest"];
    if(!request){return;}
    let at = num(request.at);
    if(!at || Date.now() - at > REQUEST_LIFETIME){deleteDoc(`playerChar/${who}/restRequest`); return;} //Too old
    shortRest(who, at); //Stays saved until they answer, so a reload asks again
}

/* ------------------------------------------------------------------------------------ *
 *  Short rest                                                                           *
 * ------------------------------------------------------------------------------------ */

async function shortRest(who, fromDm = null)
{
    if(open){return;}
    open = true;
    try{await shortRestPopup(who, fromDm);}
    finally{open = false;}
}

async function shortRestPopup(who, fromDm)
{
    let hp = hpOf(who);
    let dice = hitDiceOf(who);
    let con = conMod(who);
    let classes = classesOf(who);
    let names = classes.map((c) => c.name);
    let onlyWarlock = names.length == 1 && names[0] == "Warlock";
    let used = usedSlotsOf(who);
    let wizard = classes.find((c) => c.name == "Wizard");
    let s = stats(who);

    //Arcane Recovery: slots with levels adding up to half the Wizard level (rounded up), none 6th+
    let recoveryBudget = wizard ? Math.ceil((wizard.level ?? num(s["lv"], 1)) / 2) : 0;
    let recoverable = Object.keys(used).map(Number).filter((l) => l <= 5);
    let canRecover = wizard && s["arcaneRecoveryUsed"] != true && s["class-wizard-arcaneRecovery-0"] != true && recoverable.length > 0; //(also the class-feature icon, js/classUses.js)

    let conText = `${con >= 0 ? "+" : ""}${con}`;
    let html = `<p class="restLine">HP: <b>${hp.current} / ${hp.max}</b></p>`;
    if(fromDm){html = `<p class="restLine">The DM called a short rest.</p>` + html;}

    let anyDice = dice.some((d) => d.currentCount > 0);
    html += `<h4 class="restHeading">Spend hit dice <span class="restNote">(each die ${conText} Con, at least 1 HP)</span></h4>`;
    if(anyDice)
    {
        html += `<div class="restRows">` + dice.map((d, i) => d.currentCount > 0
            ? `<label class="restRow">${d.dieSize} <span class="restNote">(${d.currentCount} left)</span> ${stepper(`class="numberInput restDice" data-row="${i}" max="${d.currentCount}"`)}</label>`
            : "").join("") + `</div>`;
    }
    else{html += `<p class="restNote">No hit dice left. They come back on a long rest.</p>`;}

    if(onlyWarlock && Object.keys(used).length){html += `<p class="restLine">Your used Pact Magic slots will come back.</p>`;}
    let raceShortLine = raceLine(who, "short");
    let featShortLine = featLine(who, "short");

    if(canRecover)
    {
        html += `<h4 class="restHeading">Arcane Recovery <span class="restNote">(once per long rest: up to ${recoveryBudget} spell level${recoveryBudget == 1 ? "" : "s"} of slots, none 6th or higher)</span></h4><div class="restRows">`
            + recoverable.map((l) => `<label class="restRow">Level ${l} <span class="restNote">(${used[l].length} used)</span> ${stepper(`class="numberInput restRecover" data-level="${l}" max="${used[l].length}"`)}</label>`).join("")
            + `</div>`;
    }

    html += remindersHtml(remindersFor(classes.filter((c) => !(c.name == "Warlock" && onlyWarlock) && !(c.name == "Wizard" && canRecover)), "short"), raceShortLine, featShortLine);

    let doc = popupDoc();
    let waiting = showPopup({title: `Short Rest: ${nameOf(who)}`, html, boxClass: "restPopup",
        buttons: [{label: "Take Short Rest", value: true, primary: true}, {label: fromDm ? "Skip" : "Cancel", value: null}]});

    //Read the boxes as they change (the popup is gone by the time it answers)
    let box = [...doc.querySelectorAll(".restPopup")].pop();
    let clamp = (input) => {let v = Math.max(0, Math.min(num(input.value), num(input.max))); if(String(v) != input.value){input.value = v;} return v;};
    let spend = dice.map(() => 0);
    let recover = {};
    for(let input of box.querySelectorAll(".restDice")){input.oninput = () => {spend[num(input.dataset.row)] = clamp(input);};}
    let primary = box.querySelector(".popupPrimary");
    for(let step of box.querySelectorAll(".restStep"))
    {
        step.onclick = () =>
        {
            let input = step.parentElement.querySelector("input");
            input.value = Math.max(0, Math.min(num(input.value) + num(step.dataset.step), num(input.max)));
            input.dispatchEvent(new Event("input"));
        };
    }
    for(let input of box.querySelectorAll(".restRecover"))
    {
        input.oninput = () =>
        {
            //Each level can only go up to what's left of the budget
            let level = num(input.dataset.level);
            let others = Object.entries(recover).reduce((sum, [l, n]) => sum + (num(l) == level ? 0 : l * n), 0);
            let fits = Math.floor((recoveryBudget - others) / level);
            let v = Math.max(0, Math.min(num(input.value), num(input.max), fits));
            if(String(v) != input.value){input.value = v;}
            recover[level] = v;
        };
    }

    let answer = await waiting;
    if(fromDm)
    {
        if(num(window.wholeChar?.[who]?.["restRequest"]?.at) != fromDm){return;} //Answered on another device already
        deleteDoc(`playerChar/${who}/restRequest`);
    }
    if(!answer){return;}

    //Roll the hit dice
    let rolls = [];
    let healed = 0;
    let parts = [];
    dice.forEach((d, i) =>
    {
        let count = Math.min(spend[i], d.currentCount);
        if(count <= 0){return;}
        let size = num(d.dieSize.slice(1), 8);
        let these = [];
        for(let n = 0; n < count; n++)
        {
            let roll = 1 + Math.floor(Math.random() * size);
            let gain = Math.max(1, roll + con);
            these.push(roll);
            healed += gain;
        }
        d.currentCount -= count;
        rolls.push({die: d.dieSize, these});
        parts.push(`${count}${d.dieSize} (${these.join(", ")})`);
    });

    let spentDice = rolls.length > 0;
    let newHp = Math.min(hp.max, hp.current + healed);
    let gained = newHp - hp.current;
    if(spentDice)
    {
        saveHp(who, newHp);
        setDoc(`playerChar/${who}/stats/multiclassHitDice`, dice);
        if(hp.current == 0 && newHp > 0){clearDeathSaves(who);}
    }

    //Spell slots
    let slotNote = "";
    let raceShort = raceUsesToClear(s, "short");
    for(let key of raceShort){setDoc(`playerChar/${who}/stats/${key}`, false);}
    let featShort = featUsesToClear(s, "short");
    for(let key of featShort){setDoc(`playerChar/${who}/stats/${key}`, false);}
    let classReset = classUsesReset(s, "short");
    let classBack = [...new Set(classReset.map((r) => r[2]))];
    for(let [key, value] of classReset){setDoc(`playerChar/${who}/stats/${key}`, value);}
    let backNames = [...new Set([...raceShort.map((k) => raceInfo(s)?.abilities.find((a) => k.startsWith(`race-${a.id}-`))?.name), ...featShort.map((k) => featInfo(s)?.abilities.find((a) => k.startsWith(`feat-${a.id}-`))?.label)].filter(Boolean))];
    let raceNote = backNames.length ? `${backNames.join(", ")} uses back.` : "";
    if(classBack.length){raceNote += `${raceNote ? " " : ""}${classBack.join(", ").replace(/^./, (c) => c.toUpperCase())} back.`;}
    if(onlyWarlock && Object.keys(used).length)
    {
        for(let keys of Object.values(used)){for(let key of keys){setDoc(`playerChar/${who}/stats/${key}`, false);}}
        slotNote = "Pact Magic slots restored.";
    }
    let recovered = Object.entries(recover).filter(([, n]) => n > 0);
    if(canRecover && recovered.length)
    {
        for(let [level, n] of recovered){for(let key of used[level].slice(0, n)){setDoc(`playerChar/${who}/stats/${key}`, false);}}
        setDoc(`playerChar/${who}/stats/arcaneRecoveryUsed`, true);
        setDoc(`playerChar/${who}/stats/class-wizard-arcaneRecovery-0`, true); //Its icon on the dashboard
        slotNote = `Arcane Recovery: ${recovered.map(([l, n]) => `${n} level ${l}`).join(", ")} slot${recovered.reduce((s, [, n]) => s + n, 0) == 1 ? "" : "s"} back.`;
    }

    //Tell everyone
    let name = nameOf(who);
    let message = spentDice
        ? `${name} took a short rest and spent ${parts.join(" + ")}, ${conText} Con each: regained ${gained} HP (${newHp}/${hp.max}).`
        : `${name} took a short rest.`;
    if(slotNote){message += ` ${slotNote}`;}
    if(raceNote){message += ` ${raceNote}`;}
    sendDiscordMessage(message);

    let result = spentDice
        ? `<p class="restLine">Rolled ${parts.join(" + ")}, ${conText} Con each.</p><p class="restBig">+${gained} HP</p><p class="restLine">HP: <b>${newHp} / ${hp.max}</b>${healed > gained ? ` <span class="restNote">(${healed} rolled, capped at your max)</span>` : ""}</p>`
        : `<p class="restLine">No hit dice spent.</p>`;
    if(slotNote){result += `<p class="restLine">${esc(slotNote)}</p>`;}
    if(raceNote){result += `<p class="restLine">${esc(raceNote)}</p>`;}
    await showPopup({title: "Short Rest done", html: result, boxClass: "restPopup"});
}

/** {title: "Fire Genasi", list: "Burning Hands and Flame Blade"} for the racial abilities a rest brings back, or "". */
function raceLine(who, type)
{
    let info = raceInfo(stats(who));
    let names = (info?.abilities ?? []).filter((a) => type == "long" || a.short).map((a) => a.name);
    if(!names.length){return "";}
    let list = names.length == 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
    return {title: info.title, list, many: names.length > 1};
}

/** {title: "Feats", list: "Lucky and Misty Step"} for the feat uses a rest brings back, or "". */
function featLine(who, type)
{
    let info = featInfo(stats(who));
    let names = [...new Set((info?.abilities ?? []).filter((a) => type == "long" || a.short).map((a) => a.label))];
    if(!names.length){return "";}
    let list = names.length == 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
    return {title: info.title, list, many: names.length > 1};
}

const raceHtml = (r) => r ? `<p class="restLine"><b>${esc(r.title)}:</b> ${esc(r.list)} ${r.many ? "come" : "comes"} back.</p>` : "";
const raceText = (r) => r ? ` ${r.title}: ${r.list} ${r.many ? "come" : "comes"} back.` : "";

/* ------------------------------------------------------------------------------------ *
 *  Long rest                                                                            *
 * ------------------------------------------------------------------------------------ */

async function confirmLongRest(who)
{
    if(open){return;}
    open = true;
    try
    {
        let race = raceLine(who, "long");
        let feat = featLine(who, "long");
        let html = `<p class="restLine">Your HP goes back to full and temp HP goes away. All hit dice and spell slots come back, and death saves are cleared.</p>`
            + remindersHtml(remindersFor(classesOf(who), "long"), race, feat);
        let go = await showPopup({title: `Long Rest: ${nameOf(who)}`, html, boxClass: "restPopup",
            buttons: [{label: "Take Long Rest", value: true, primary: true}, {label: "Cancel", value: null}]});
        if(!go){return;}
        let hp = longRest(who);
        sendDiscordMessage(`${nameOf(who)} took a long rest: HP back to full (${hp.max}/${hp.max}), and all hit dice and spell slots restored.${raceText(race)}${raceText(feat)}`);
        await showPopup({title: "Long Rest done", html: `<p class="restBig">${hp.max} / ${hp.max} HP</p><p class="restLine">Hit dice and spell slots restored.</p>` + raceHtml(race) + raceHtml(feat), boxClass: "restPopup"});
    }
    finally{open = false;}
}

/** Does a long rest for one character; returns their HP. */
function longRest(who)
{
    let hp = hpOf(who);
    saveHp(who, hp.max, 0);
    let dice = hitDiceOf(who).map((d) => ({...d, currentCount: d.totalCount}));
    setDoc(`playerChar/${who}/stats/multiclassHitDice`, dice);
    for(let keys of Object.values(usedSlotsOf(who))){for(let key of keys){setDoc(`playerChar/${who}/stats/${key}`, false);}}
    if(stats(who)["arcaneRecoveryUsed"]){setDoc(`playerChar/${who}/stats/arcaneRecoveryUsed`, false);}
    for(let key of raceUsesToClear(stats(who), "long")){setDoc(`playerChar/${who}/stats/${key}`, false);}
    for(let key of featUsesToClear(stats(who), "long")){setDoc(`playerChar/${who}/stats/${key}`, false);}
    for(let [key, value] of classUsesReset(stats(who), "long")){setDoc(`playerChar/${who}/stats/${key}`, value);}
    clearDeathSaves(who);
    return hp;
}

function clearDeathSaves(who)
{
    let s = stats(who);
    for(let key of ["success1", "success2", "success3", "fail1", "fail2", "fail3"])
    {
        if(s[key] == true){setDoc(`playerChar/${who}/stats/${key}`, false);}
    }
}

/* ------------------------------------------------------------------------------------ *
 *  The DM's rest                                                                        *
 * ------------------------------------------------------------------------------------ */

async function dmRest()
{
    let players = [...new Set(Object.values(campaignPlayers ?? {}))].filter((c) => c && c != DM_LOGIN && window.wholeChar?.[c]);
    if(players.length == 0){return showPopup({title: "Rest", message: "No players in this campaign yet."});}

    open = true;
    try
    {
        let html = `<p class="restLine">Who's resting?</p><div class="restChecklist">`
            + players.map((c) => {let hp = hpOf(c); return `<label class="restCheck"><input type="checkbox" value="${esc(c)}" checked> ${esc(nameOf(c))} <span class="restNote">(${hp.max > 0 ? `${hp.current}/${hp.max} HP` : "no HP set"})</span></label>`;}).join("")
            + `</div><p class="restNote">Long Rest is done for them now. Short Rest asks each of them how many hit dice to spend, on their dashboard.</p>`;

        let doc = popupDoc();
        let waiting = showPopup({title: "Rest the party", html, boxClass: "restPopup",
            buttons: [{label: "Short Rest", value: "short"}, {label: "Long Rest", value: "long", primary: true}, {label: "Cancel", value: null}]});
        let box = [...doc.querySelectorAll(".restPopup")].pop();
        let picked = new Set(players);
        for(let tick of box.querySelectorAll(".restCheck input")){tick.onchange = () => {tick.checked ? picked.add(tick.value) : picked.delete(tick.value);};}

        let choice = await waiting;
        let who = players.filter((c) => picked.has(c));
        if(!choice || who.length == 0){return;}
        let names = who.map(nameOf).join(", ");

        if(choice == "long")
        {
            for(let c of who){longRest(c);}
            sendDiscordMessage(`${names} took a long rest: HP back to full, and all hit dice, spell slots and racial abilities restored.`);
            await showPopup({title: "Long Rest done", message: `${names}: HP back to full, and all hit dice, spell slots and racial abilities restored.`});
        }
        else
        {
            let at = Date.now();
            for(let c of who){setDoc(`playerChar/${c}/restRequest`, {type: "short", at});}
            sendDiscordMessage(`The DM called a short rest for ${names}.`);
            await showPopup({title: "Short Rest called", message: `${names} will be asked how many hit dice to spend, the next time their dashboard is open (within 30 minutes).`});
        }
    }
    finally{open = false;}
}
