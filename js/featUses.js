/**
 * Feats with limited uses, on the dashboard under the racial abilities: a "Feats" section with
 * a row per use-tracked ability and one icon per use. It works like the racial abilities
 * (js/raceUses.js): click an icon to mark it used, click the name for its description,
 * right-click to use it (a spell opens in the Actions tab; anything else is just marked spent).
 * A long rest brings them all back; a short rest brings back the ones marked `short`.
 * Uses are saved as playerChar/<char>/stats/feat-<id>-<n>.
 *
 * Feats: the ones from the 2014 and 2024 Player's Handbooks that have uses to count (the 2024
 * version where both have one, like the races). Feats without uses (Alert, Tough...) show nothing.
 *
 * Where they're found: the sheet's Features & Traits, Equipment, Additional Features & Traits
 * and Other boxes. A feat counts when its name starts an entry (a heading, a line, or a bullet,
 * "Feat: Lucky" too), not when the word turns up inside a sentence ("a telepathic link").
 * A Halfling's own Lucky trait isn't taken for the feat unless the entry talks about luck points
 * or calls it a feat. Magic Initiate can be taken more than once: each one gets its own row
 * ("Magic Initiate (Wizard)").
 *
 * Feats that let you pick a spell (Magic Initiate, Fey Touched, Shadow Touched) ask which one
 * the first time (a dropdown of the level 1 spells), saved as stats/featChoice-<id>. Then the
 * row shows just that spell: right-click opens it in Actions, its name shows the spell card
 * (which says which feat it's from), ✎ changes it.
 */
import { makeUseRow, tickUses } from './raceUses.js';
import { setDoc, showPopup } from './viMethods.js';

const FIELDS = ["feats", "equipment", "additionalFeat&Traits", "infusion"];

/*
 * Each feat: key, name (as written on sheets), and abilities. An ability: id, name, tip
 * (tooltip), desc (the full text for clicking its name), uses (a number, or "pb" for the
 * proficiency bonus), short (also comes back on a short rest), spell (true: a spell to open in
 * Actions; false: nothing to roll, right-click just marks it).
 */
const FEATS = [
    {key: "lucky", name: "Lucky", abilities: [
        {id: "luck", name: "Luck Points", spell: false, uses: "pb", tip: "Lucky: spend a luck point for Advantage on a D20 Test, or to give an attack roll against you Disadvantage. Points equal to your proficiency bonus, back on a long rest.",
            desc: "You have a number of Luck Points equal to your Proficiency Bonus.\n\n• Advantage: when you roll a d20 for a D20 Test, you can spend 1 Luck Point to give yourself Advantage on the roll.\n• Disadvantage: when a creature rolls a d20 for an attack roll against you, you can spend 1 Luck Point to impose Disadvantage on that roll.\n\nYou regain your spent Luck Points when you finish a Long Rest."}]},
    {key: "magicInitiate", name: "Magic Initiate", many: true, abilities: [
        {id: "spell", name: "Level 1 spell", spell: false, choose: "a level 1 {list} spell", uses: 1, tip: "Magic Initiate: cast your level 1 spell once without a spell slot, back on a long rest (or cast it with a slot).",
            desc: "You learn two cantrips and one level 1 spell from the Cleric, Druid or Wizard list (the one you chose for this feat).\n\nYou always have that level 1 spell prepared. You can cast it once without a spell slot, and you regain the ability to cast it that way when you finish a Long Rest. You can also cast it using any spell slots you have."}]},
    {key: "martialAdept", name: "Martial Adept", abilities: [
        {id: "die", name: "Superiority Die (d6)", spell: false, uses: 1, short: true, tip: "Martial Adept: one d6 superiority die to fuel your maneuvers, back on a short or long rest.",
            desc: "You learn two maneuvers from the Battle Master's list. You gain one superiority die, a d6 (added to any you already have), which is spent when you use a maneuver.\n\nYou regain your expended superiority dice when you finish a Short or Long Rest."}]},
    {key: "chef", name: "Chef", abilities: [
        {id: "treats", name: "Treats", spell: false, uses: "pb", tip: "Chef: special treats (proficiency bonus of them) made after a long rest; eating one gives temp HP equal to your proficiency bonus. They go stale after 8 hours.",
            desc: "With an hour of work, or when you finish a Long Rest, you can cook a number of treats equal to your Proficiency Bonus (you need Cook's Utensils). They last 8 hours.\n\nA creature can use a Bonus Action to eat one and gain Temporary Hit Points equal to your Proficiency Bonus.\n\n(Chef also lets you cook an extra meal on a Short Rest: anyone who eats it and spends Hit Dice regains an extra 1d8 HP. That has no uses to count.)"}]},
    {key: "feyTouched", name: "Fey Touched", abilities: [
        {id: "mistyStep", name: "Misty Step", spell: true, uses: 1, tip: "Fey Touched: cast Misty Step once without a spell slot, back on a long rest (or cast it with a slot).",
            desc: "You always have Misty Step prepared. You can cast it once without a spell slot, and you regain that use when you finish a Long Rest. You can also cast it with spell slots you have."},
        {id: "spell", name: "Fey Touched spell", spell: false, choose: "a level 1 Divination or Enchantment spell", uses: 1, tip: "Fey Touched: cast your chosen level 1 Divination or Enchantment spell once without a spell slot, back on a long rest.",
            desc: "You chose one level 1 spell from the Divination or Enchantment school. You always have it prepared, can cast it once without a spell slot, and regain that use when you finish a Long Rest. You can also cast it with spell slots you have."}]},
    {key: "shadowTouched", name: "Shadow Touched", abilities: [
        {id: "invisibility", name: "Invisibility", spell: true, uses: 1, tip: "Shadow Touched: cast Invisibility once without a spell slot, back on a long rest (or cast it with a slot).",
            desc: "You always have Invisibility prepared. You can cast it once without a spell slot, and you regain that use when you finish a Long Rest. You can also cast it with spell slots you have."},
        {id: "spell", name: "Shadow Touched spell", spell: false, choose: "a level 1 Illusion or Necromancy spell", uses: 1, tip: "Shadow Touched: cast your chosen level 1 Illusion or Necromancy spell once without a spell slot, back on a long rest.",
            desc: "You chose one level 1 spell from the Illusion or Necromancy school. You always have it prepared, can cast it once without a spell slot, and regain that use when you finish a Long Rest. You can also cast it with spell slots you have."}]},
    {key: "telepathic", name: "Telepathic", abilities: [
        {id: "detectThoughts", name: "Detect Thoughts", spell: true, uses: 1, tip: "Telepathic: cast Detect Thoughts once without a spell slot or components, back on a long rest (or cast it with a slot).",
            desc: "You always have Detect Thoughts prepared. You can cast it without a spell slot or spell components, and you must finish a Long Rest before you can cast it this way again. You can also cast it with spell slots you have."}]},
    {key: "mageSlayer", name: "Mage Slayer", abilities: [
        {id: "guardedMind", name: "Guarded Mind", spell: false, uses: 1, short: true, tip: "Mage Slayer: when you fail an Intelligence, Wisdom or Charisma save, succeed instead. Back on a short or long rest.",
            desc: "If you fail an Intelligence, Wisdom or Charisma saving throw, you can cause yourself to succeed instead.\n\nOnce you use this benefit, you can't use it again until you finish a Short or Long Rest."}]},
    {key: "ritualCaster", name: "Ritual Caster", abilities: [
        {id: "quickRitual", name: "Quick Ritual", spell: false, uses: 1, tip: "Ritual Caster: cast a prepared Ritual spell at its normal casting time, without a slot. Back on a long rest.",
            desc: "With this benefit, you can cast a Ritual spell that you have prepared using its regular casting time rather than the extra time for a Ritual. Doing so doesn't require a spell slot.\n\nOnce you use this benefit, you can't use it again until you finish a Long Rest."}]},
    {key: "boonOfFate", name: "Boon of Fate", abilities: [
        {id: "improveFate", name: "Improve Fate", spell: false, uses: 1, short: true, tip: "Boon of Fate: when you or a creature within 60 feet succeeds or fails a D20 Test, roll 2d4 and add or subtract it. Back when you roll Initiative or finish a short or long rest.",
            desc: "When you or another creature within 60 feet of you succeeds on or fails a D20 Test, you can roll 2d4 and apply the total rolled as a bonus or penalty to the d20 roll.\n\nOnce you use this benefit, you can't use it again until you roll Initiative or finish a Short or Long Rest."}]},
    {key: "boonOfRecovery", name: "Boon of Recovery", abilities: [
        {id: "lastStand", name: "Last Stand", spell: false, uses: 1, tip: "Boon of Recovery: when you'd drop to 0 HP, drop to 1 HP instead and regain HP equal to half your max. Once per long rest.",
            desc: "When you would be reduced to 0 Hit Points, you can drop to 1 Hit Point instead and regain a number of Hit Points equal to half your Hit Point maximum.\n\nOnce you use this benefit, you can't use it again until you finish a Long Rest."},
        {id: "recoverVitality", name: "Recover Vitality (d10s)", spell: false, uses: 10, tip: "Boon of Recovery: a pool of ten d10s. As a Bonus Action, spend any number to regain that much HP. Back on a long rest.",
            desc: "You have a pool of ten d10s. As a Bonus Action, you can expend dice from the pool, roll them, and regain a number of Hit Points equal to the roll's total.\n\nYou regain all the expended dice when you finish a Long Rest."}]},
    {key: "boonOfSpellRecall", name: "Boon of Spell Recall", abilities: [
        {id: "freeCasting", name: "Free Casting", spell: false, uses: 1, tip: "Boon of Spell Recall: cast a prepared spell of level 1-4 without a slot. Once per long rest.",
            desc: "You can cast any spell you have prepared without expending a spell slot if the spell is level 1, 2, 3 or 4.\n\nOnce you do so, you can't use this benefit again until you finish a Long Rest."}]}
];

/** The sheet's text boxes as plain lines (they can hold formatted text: headings, bullets...). */
function sheetLines(stats)
{
    let text = FIELDS.map((f) => String(stats?.[f] ?? "")).join("\n");
    text = text.replace(/<\/?(h\d|p|div|li|ul|ol|br|tr|td)[^>]*>/gi, "\n").replace(/<[^>]*>/g, "")
        .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, "\"");
    return text.split("\n").map((l) => l.trim()).filter(Boolean);
}

/**
 * The feats a sheet has, as entries start: "Lucky", "• Lucky:", "Lucky (feat)", "Feat: Lucky",
 * "Magic Initiate (Wizard)". Returns [{feat, label, instance}].
 */
function findFeats(stats)
{
    let lines = sheetLines(stats);
    let halfling = /halfling/i.test(String(stats?.["race"] ?? ""));
    let found = [];
    let seen = new Set();
    lines.forEach((raw, i) =>
    {
        let line = raw.replace(/^[•●◦▪\-–—*·\s]+/, "").replace(/^(origin |general |epic boon )?feat\s*[:\-–—]\s*/i, "");
        for(let feat of FEATS)
        {
            let match = line.match(new RegExp(`^${feat.name.replace(/ /g, "\\s+")}(?=$|\\s*[:.(\\-–—,]|\\s+feat\\b)\\s*(\\(([^)]{1,30})\\))?`, "i"));
            if(!match){continue;}
            let instance = feat.many && match[2] && !/feat/i.test(match[2]) ? match[2].trim() : "";
            if(feat.key == "lucky" && halfling) //The Halfling trait has the same name
            {
                let nearby = lines.slice(i, i + 4).join(" ");
                if(!/luck point|\bfeat\b/i.test(nearby)){continue;}
            }
            let id = feat.key + (instance ? `_${instance.replace(/[^a-z0-9]/gi, "")}` : "");
            if(seen.has(id)){continue;}
            seen.add(id);
            found.push({feat, id, instance, label: instance ? `${feat.name} (${instance})` : feat.name});
        }
    });
    return found;
}

/**
 * {title: "Feats", abilities: [{...ability, id: "<feat>-<ability>", label, count, feat}]} for a
 * sheet, or null when it has none of these feats.
 */
export function featInfo(stats)
{
    let feats = findFeats(stats);
    if(!feats.length){return null;}
    let level = parseInt(stats?.["lv"]) || 1;
    let pb = parseInt(String(stats?.["proficiency"] ?? "").replace("+", "")) || (Math.ceil(level / 4) + 1);
    let abilities = feats.flatMap(({feat, id, label, instance}) => feat.abilities.map((a) =>
    {
        let out = {
            ...a,
            id: `${id}-${a.id}`,
            label: feat.abilities.length == 1 && !a.spell ? label : a.name, //"Lucky", "Magic Initiate (Wizard)"; "Misty Step"
            featName: label,
            count: a.uses == "pb" ? pb : a.uses
        };
        if(a.choose)
        {
            out.choose = a.choose.replace("{list}", instance || "Cleric, Druid or Wizard"); //What to pick (shown when asking)
            let chosen = stats?.[`featChoice-${out.id}`];
            if(chosen)
            {
                Object.assign(out, {chosen, name: chosen, spell: true, label: chosen, //Just the spell; hovering or clicking says which feat it's from
                    tip: `${label}: cast ${chosen} once without a spell slot, back on a long rest (or cast it with a slot).`});
            }
        }
        if(out.spell){out.from = `From ${label}: cast it once without a spell slot, back on a long rest.`;} //Shown on its spell card
        return out;
    }));
    return {title: "Feats", feats: feats.map((f) => f.label), abilities};
}

/**
 * Asks which spell a feat gave them (a dropdown of the level 1 spells, the feat's rule above it)
 * and saves it as stats/featChoice-<id>.
 */
async function chooseSpell(who, a)
{
    let esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    let names = Object.values(window.wholeSpells?.["1"] ?? {}).map((sp) => sp?.name).filter(Boolean).sort((x, y) => x.localeCompare(y));
    if(a.chosen && !names.includes(a.chosen)){names.unshift(a.chosen);}
    let html = `<p class="restLine">${esc(a.featName)} lets you pick ${esc(a.choose)}. Which one did you choose?</p>`
        + `<select id="featChoiceSel" style="width: 100%; margin-top: 6px;"><option value="">Choose…</option>${names.map((n) => `<option${n == a.chosen ? " selected" : ""}>${esc(n)}</option>`).join("")}</select>`;
    let waiting = showPopup({title: `${a.featName}: your spell`, html, boxClass: "restPopup",
        buttons: [{label: "Save", value: true, primary: true}, {label: "Cancel", value: null}]});
    let doc = document;
    try{if(window.top.document.body){doc = window.top.document;}}catch(e){}
    let select = doc.getElementById("featChoiceSel");
    let value = select?.value ?? "";
    if(select){select.onchange = () => {value = select.value;};}
    if(await waiting && value){setDoc(`playerChar/${who}/stats/featChoice-${a.id}`, value);}
}

/** Saved keys of used feat abilities to clear on a rest ("long": all, "short": the short-rest ones). */
export function featUsesToClear(stats, type)
{
    let info = featInfo(stats);
    let shortIds = new Set((info?.abilities ?? []).filter((a) => a.short).map((a) => a.id));
    return Object.keys(stats ?? {}).filter((key) =>
    {
        let match = key.match(/^feat-(.+)-\d+$/);
        return match && stats[key] == true && (type == "long" || shortIds.has(match[1]));
    });
}

/**
 * character() returns whose feats to show (or null to hide). Returns show(), to call whenever
 * the character data changes.
 */
export function setUpFeatUses(character)
{
    let area = document.getElementById("featUses");
    let drawnFor = null;

    return function show()
    {
        if(!area){return;}
        let who = character();
        let stats = who ? window.wholeChar?.[who]?.["stats"] : null;
        let info = stats ? featInfo(stats) : null;
        if(!info){area.hidden = true; drawnFor = null; return;}
        area.hidden = false;

        let key = `${who}|${info.abilities.map((a) => a.id + a.count + (a.chosen ?? "")).join(",")}`;
        if(key != drawnFor)
        {
            drawnFor = key;
            let title = document.createElement("h6");
            title.className = "raceUsesTitle";
            title.textContent = info.title;
            title.title = info.feats.join(", ");
            let list = document.createElement("div");
            list.className = "raceUsesList";
            for(let a of info.abilities)
            {
                let row = {...a, tip: a.label == a.featName || a.chosen ? a.tip : `${a.featName}: ${a.tip.replace(/^[^:]*:\s*/, "")}`};
                if(a.choose){row.choose = () => chooseSpell(who, {...a});}
                list.appendChild(makeUseRow(row, who, "feat"));
            }
            area.replaceChildren(title, list);
        }
        tickUses(area, stats);
    };
}
