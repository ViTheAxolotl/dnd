/**
 * spellText.js — turns a pasted spell or ability (from a book, D&D Beyond or similar) into the
 * sites' format, with the dashboard's roll codes added. Used by spellEditor.js.
 * The same file is used on the D&D and Sheets sites: keep the two copies the same.
 */

import { isRich, sanitizeRich } from './richText.js';

const CLASSES = ["Artificer", "Barbarian", "Bard", "Cleric", "Druid", "Fighter", "Monk", "Paladin", "Ranger", "Rogue", "Sorcerer", "Warlock", "Witch", "Wizard"];

/* ------------------------------------------------------------------------------------ *
 *  Pasted spells: text copied from a book, D&D Beyond or similar -> the sites' spell    *
 *  format (castTime, range, components, duration, concentration, description), with    *
 *  the dashboard's roll codes added. Used by the spell editor (spellEditor.js).         *
 * ------------------------------------------------------------------------------------ */

const SPELL_LABELS = {
    "casting time": "castTime", "cast time": "castTime", "range": "range", "range/area": "range", "area": "range",
    "components": "components", "component": "components", "duration": "duration", "level": "level", "school": "school",
    "attack/save": "skip", "damage/effect": "skip", "damage type": "skip", "save": "skip", "ritual": "skip",
};
//The labels as they can appear in the middle of a line ("... Casting Time: 1 action Range: 60 feet ...")
const INLINE_LABEL = /\s+(?=(?:casting time|cast time|range(?:\/area)?|components?|duration|school|attack\/save|damage\/effect)\s*:)/i;
//A duration followed by the spell's text on the same line
const DURATION_START = /^((?:concentration,?\s*)?(?:instantaneous|special|permanent|until dispelled(?: or triggered)?|(?:up to )?(?:\d+|one|an?) (?:rounds?|minutes?|hours?|days?|years?|turns?)))(?:\s+(.+))?$/i;
//Lines from here on are about the spell, not part of it (class lists, sources, tags)
const SPELL_END = /^(?:(classes|subclasses|feats|source|spell lists?|available for|(?:spell )?tags|backgrounds|races|species|optional\/variant classes|customize$)\b\s*[:.]?|class\s*:)/i;
const LEVEL_WORDS = {cantrip: "0", "1st": "1", "2nd": "2", "3rd": "3", "4th": "4", "5th": "5", "6th": "6", "7th": "7", "8th": "8", "9th": "9"};

/** "[Cylinder](https://...)" -> "Cylinder", **bold** -> bold, and nothing that could run as HTML. */
function cleanPasted(text)
{
    return String(text ?? "")
        .replace(/\r/g, "")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\*\*|__/g, "")
        .replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/[  ]+/g, " ");
}

/** The level from "Level 4", "4th-level", "4th level evocation", "Evocation cantrip"... ("" if none) */
function levelFrom(text)
{
    let t = String(text ?? "").toLowerCase();
    let m = t.match(/\blevel\s*(\d)\b/) ?? t.match(/\b(\d)(?:st|nd|rd|th)[- ]level\b/) ?? t.match(/^\s*(\d)(?:st|nd|rd|th)?\s*$/);
    if(m){return m[1];}
    if(/\bcantrip\b/.test(t)){return "0";}
    return "";
}

/** "Action" -> "1 Action", "Bonus Action" -> "1 Bonus Action" (the way spells.json writes them) */
function castTimeText(value)
{
    let v = value.trim();
    if(/^(bonus action|action|reaction)\b/i.test(v)){v = `1 ${v}`;}
    return v.replace(/\b\w/, (c) => c.toUpperCase());
}

/** "V, S, M (a ruby worth 50 gp)" -> "v, s, m: a ruby worth 50 gp" */
function componentsText(value)
{
    let material = value.match(/\bM\s*\(([^)]*)\)/i);
    let letters = value.replace(/\(.*\)/, "").split(",").map((c) => c.trim().toLowerCase()).filter(Boolean);
    return letters.map((c) => c == "m" && material ? `m: ${material[1].trim().replace(/^./, (x) => x.toLowerCase())}` : c).join(", ");
}

/**
 * Adds the dashboard's roll codes to a spell's text, the way the hand-written spells use them:
 *   spell attack -> {@damage 2d10}, saving throw -> {@save 8d6} (no damage: "saving throw {@save}"),
 *   healing -> {@damage 1d8+$spellBonus$}, upcasting -> {@scaledamage 8d6|3-9|1d6}
 */
export function codeSpellText(desc, higher, level)
{
    let attack = /\bspell attack\b/i.test(desc);
    let save = /\bsaving throw\b/i.test(desc);
    let healing = !attack && !save && /regains?\b[^.]*hit points/i.test(desc);
    let code = attack ? "@damage" : save ? "@save" : healing ? "@damage" : null;
    let base = null;

    if(code)
    {
        let found = desc.match(/(\d+d\d+)(\s*(?:\+|plus)\s*your spellcasting (?:ability )?modifier)?/i);
        if(found)
        {
            base = found[1] + (found[2] ? "+$spellBonus$" : "");
            desc = desc.replace(found[0], `{${code} ${base}}`);
        }
        else if(code == "@save"){desc = desc.replace(/saving throws?\b/i, (words) => `${words} {@save}`);}
    }

    let lvl = parseInt(level) || 0;
    if(higher && base && lvl > 0)
    {
        let step = higher.match(/(?:increases?|heals?) by (\d+d\d+)(?=[^.]*for (?:each|every) (?:spell )?slot (?:level )?above)/i);
        if(step){higher = higher.replace(step[1], `{@scaledamage ${base}|${lvl}-9|${step[1]}}`);}
    }

    return higher ? `${desc}\n${higher}` : desc;
}

/**
 * Sorts a pasted spell. Works with "Label: value" lines (5e books, most sites) and with the
 * label on one line and its value on the next (D&D Beyond). Anything it can't tell is left
 * blank for the form. Returns {name, level, castTime, range, components, duration,
 * concentration, description, school}.
 */
export function parseSpellText(raw)
{
    let lines = [];
    for(let line of cleanPasted(raw).split("\n"))
    {
        //Several labels run together on one line: one line each (only before the spell's text)
        lines.push(...line.trim().split(INLINE_LABEL).map((l) => l.trim()));
    }
    let out = {name: "", level: "", school: "", castTime: "", range: "", components: "", duration: "", concentration: "false"};
    let body = [];
    let higher = "";
    let footnote = "";
    let i = 0;

    while(i < lines.length && lines[i] == ""){i++;}

    //First line: the name, often with "Level 4 Evocation" / "4th-level evocation" on the end.
    //A long line or a sentence isn't a name: then there's no name and that line is the text.
    if(i < lines.length)
    {
        let first = lines[i];
        //Not a name: a "Source: ..." line, breadcrumbs, or the level line on its own (copied from below the title)
        let notName = SPELL_END.test(first) || first.includes("»") || /^(?:level\s*\d|\d(?:st|nd|rd|th)[- ]level|\w+\s+cantrip|cantrip)\b/i.test(first);
        let m = notName ? null : first.match(/^(.*?)\s+((?:level\s*\d|\d(?:st|nd|rd|th)[- ]level|\w+\s+cantrip|cantrip)\b.*)$/i);
        if(m && m[1].trim().length <= 60)
        {
            i++;
            out.name = m[1].trim();
            out.level = levelFrom(m[2]);
            //"3rd-level conjuration (ritual) A torrent of water..." -> school conjuration, the rest is text
            let rest = m[2].replace(/level\s*\d|\d(?:st|nd|rd|th)[- ]level|cantrip/i, "").trim();
            let school = rest.match(/^(\w+(?:\s*\((?:ritual|[^)]{0,30})\))?)\s*(.*)$/);
            out.school = school ? school[1] : rest;
            if(school?.[2]){lines.splice(i, 0, school[2]);}
        }
        else if(!notName && first.length <= 60 && !/[.!?]$/.test(first) && !SPELL_LABELS[first.toLowerCase().replace(/\s*:.*$/, "")]){out.name = first; i++;}
    }

    for(; i < lines.length; i++)
    {
        let line = lines[i];
        if(line.includes("»")){continue;} //A site's breadcrumbs ("Home » All Spells » Astral Flood")
        if(SPELL_END.test(line))
        {
            if(body.length == 0 && !/^(?:spell lists?|classes|available for)\b/i.test(line)){continue;} //"Source: ..." above the spell
            if(body.length > 0){break;}
            continue;
        }

        //"Casting Time: Action", or "CASTING TIME" with the value on the next line. A label still
        //counts after the text has started if its box is empty and the line is short.
        let keyed = line.match(/^([A-Za-z /]+?)\s*:\s*(.*)$/) ?? line.match(/^([A-Za-z /]+?)\t+(.*)$/); //"Range: 60 feet", or "Range⇥60 feet" (a table)
        if(body.length == 0 && /^(legacy|reprinted.*|spell|spell details)$/i.test(line)){continue;} //Badges and headings around the name
        let label = (keyed ? keyed[1] : line).trim().toLowerCase();
        let key = SPELL_LABELS[label];
        if(key && (body.length == 0 || (key != "skip" && !out[key] && line.length < 80)))
        {
            let value = keyed ? keyed[2] : "";
            if(value == "" && lines[i + 1] && !SPELL_LABELS[lines[i + 1].toLowerCase().replace(/:$/, "")]){value = lines[++i];}
            if(key == "skip"){continue;}
            value = value.trim();
            if(key == "duration") //"Instantaneous A torrent of water..." -> the rest is text
            {
                let d = value.match(DURATION_START);
                if(d){value = d[1]; if(d[2]){lines.splice(i + 1, 0, d[2]);}}
            }
            out[key] = value;
            continue;
        }

        //Level / school on its own line ("4th-level evocation", "Level 4 Evocation")
        //("Level 3 Evocation (Bard, Cleric, Wizard)" can be long: it still counts when it starts with the level)
        if(!out.level && body.length == 0 && levelFrom(line) !== "" && (line.length < 40 || /^(?:level\s*\d|\d(?:st|nd|rd|th)[- ]level|\w+\s+cantrip)\b/i.test(line)))
        {
            out.level = levelFrom(line);
            if(!out.school){out.school = (line.replace(/level\s*\d|\d(?:st|nd|rd|th)[- ]level|cantrip/i, "").trim().match(/^\w+/) ?? [""])[0];}
            continue;
        }

        //D&D Beyond puts the material in a footnote: "Components: V, S, M *" ... "* - (a pinch of sand)"
        let note = line.match(/^\*\s*-?\s*\(?(.*?)\)?\s*$/);
        if(note && /\bM\s*\*/i.test(out.components)){footnote = note[1]; continue;}

        //Upcasting paragraph
        let up = line.match(/^(?:at higher levels|using a higher-level spell slot|cantrip upgrade)\s*[.:]\s*(.*)$/i);
        if(up){higher = up[1]; continue;}

        //Table rows (tab-separated) become bullet points
        if(line.includes("\t")){body.push(`{@Choice} ${line.split("\t").map((c) => c.trim()).filter(Boolean).join(" | ")}`); continue;}

        if(line == ""){if(body.length && body[body.length - 1] != ""){body.push("");} continue;} //Paragraph break

        //A line cut in the middle of a sentence (copied from a PDF) joins the one before
        let last = body.length ? body[body.length - 1] : "";
        if(last && !/[.!?:;)"”]$/.test(last) && /^[a-z(]/.test(line)){body[body.length - 1] = `${last} ${line}`; continue;}
        body.push(line);
    }
    while(body.length && body[body.length - 1] == ""){body.pop();}
    if(footnote){out.components = out.components.replace(/\bM\s*\*/i, `M (${footnote})`);}

    //Duration: "Concentration, up to 1 minute" -> concentration + "Up to 1 minute"
    if(/concentration/i.test(out.duration))
    {
        out.concentration = "true";
        out.duration = out.duration.replace(/concentration\s*,?\s*/i, "").replace(/^./, (c) => c.toUpperCase());
    }

    if(/\D/.test(out.level)){out.level = levelFrom(out.level);} //"4th" from a LEVEL line
    let calm = (text) => text && text == text.toUpperCase() && /[A-Z]{2}/.test(text) ? text.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : text;
    out.name = calm(out.name); //"ASTRAL FLOOD" (D&D Beyond's character sheet) -> "Astral Flood"
    out.school = calm(out.school);
    out.range = out.range.replace(/\(\s+/g, "(").replace(/\s+\)/g, ")"); //"Self (30 ft. )" (a picture was there) -> "Self (30 ft.)"
    out.castTime = castTimeText(out.castTime);
    out.components = componentsText(out.components);
    out.description = codeSpellText(body.filter((l, n) => l != "" || body[n - 1] != "").join("\n"), higher, out.level);
    return out;
}

/* ------------------------------------------------------------------------------------ *
 *  Pasted abilities (class features, feats, homebrew): name, tag (the class, or Misc    *
 *  for feats) and description with roll codes.                                          *
 * ------------------------------------------------------------------------------------ */

/**
 * Roll codes for an ability, the way the hand-written ones use them:
 *   "+5 to hit ... 7 (1d8 + 3) damage"         -> "{+5toHit} to hit ... {@damage 1d8+3} damage"
 *   "Attack Roll: +6 ... 14 (3d6 + 4) Piercing" -> "Attack Roll: {+6toHit} ... {@damage 3d6+4} Piercing" (2024)
 *   "DC 13 Dexterity saving throw ... 2d6 fire" -> "{DC13} Dexterity saving throw ... {@save 2d6} fire"
 *   "regain hit points equal to 1d10 + ..."     -> "{@sDice 1d10}"
 */
export function codeAbilityText(desc)
{
    let out = String(desc ?? "");
    let dice = /(?:\d+\s*\()?(\d+d\d+(?:\s*[+-]\s*\d+)?)\)?/;
    let tight = (d) => d.replace(/\s+/g, "");
    let toHit = out.match(/([+-]\d+)\s+to hit/i);
    let attackRoll = out.match(/attack(?: roll)?:\s*([+-]\d+)/i); //2024 stat blocks: "Melee Attack Roll: +6"

    if(toHit || attackRoll)
    {
        out = toHit ? out.replace(toHit[0], `{${toHit[1]}toHit} to hit`) : out.replace(attackRoll[0], attackRoll[0].replace(attackRoll[1], `{${attackRoll[1]}toHit}`));
        return out.replace(dice, (whole, d) => `{@damage ${tight(d)}}`);
    }

    //A save the targets have to make (not "add the number rolled to ... a saving throw", Bardic Inspiration)
    if(/saving throw/i.test(out) && /\bDC\b|must (?:make|succeed)|makes? an? [\w ]*saving throw|saving throw against|succeed on an? [\w ]*saving throw/i.test(out))
    {
        let dc = out.match(/\bDC\s*(\d+)\b/);
        if(dc){out = out.replace(dc[0], `{DC${dc[1]}}`);}
        if(dice.test(out)){return out.replace(dice, (whole, d) => `{@save ${tight(d)}}`);}
        return out.replace(/saving throws?\b/i, (words) => `${words} {@save}`);
    }

    if(/regains?\b[^.]*hit points/i.test(out) && dice.test(out))
    {
        return out.replace(dice, (whole, d) => `{@sDice ${tight(d)}}`);
    }

    //An attack written plainly: "Damage 1d8+4", "Hit: 7 (1d8 + 3) bludgeoning damage", "deals 1d6 piercing damage"
    //(not "an extra 1d6 damage", which is a bonus to other attacks)
    let hit = out.match(/(?:^|[\n.:]\s*)(?:damage|hit)\s*[:=-]?\s*(?:\d+\s*\()?(\d+d\d+(?:\s*[+-]\s*\d+)?)/i)
        ?? out.match(/\b(?:deals?|dealing|takes?|taking|inflicts?)\s+(?:\d+\s*\()?(\d+d\d+(?:\s*[+-]\s*\d+)?)\)?\s+(?:(?!extra\b)\w+\s+)?damage/i);
    if(hit && !/\bextra\s+$/i.test(out.slice(0, out.indexOf(hit[1])).slice(-8)))
    {
        let at = out.indexOf(hit[1], hit.index);
        return out.slice(0, at) + `{@damage ${tight(hit[1])}}` + out.slice(at + hit[1].length);
    }

    return out;
}

/**
 * Sorts a pasted ability. The first line is its name ("Level 2: Action Surge" and
 * "Action Surge (Fighter)" both work); a line like "2nd-level Fighter feature" or
 * "Fighter Feature" gives the tag, and a feat ("Prerequisite: ...", "General Feat") goes
 * under Misc. Returns {name, tag, description}.
 */
export function parseAbilityText(raw)
{
    let lines = cleanPasted(raw).split("\n").map((l) => l.trim());
    let out = {name: "", tag: "", description: ""};
    let body = [];
    let i = 0;
    let findClass = (text) => CLASSES.find((c) => new RegExp(`\\b${c}\\b`, "i").test(text)) ?? "";

    while(i < lines.length && lines[i] == ""){i++;}

    if(i < lines.length)
    {
        let first = lines[i++];
        let named = first.match(/^(?:level\s*\d+\s*:\s*|\d+(?:st|nd|rd|th)[- ]level\s*:?\s*)?(.*?)(?:\s*\(([^)]*)\))?\s*$/i);
        let name = (named?.[1] ?? first).replace(/[.:]$/, "").trim();
        let bracket = named?.[2]?.trim() ?? "";

        //"(Fighter)" is its class and "(Arcane Guardian)" its own tag, but "(Recharge 5-6)" or "(2/Day)" is part of the name
        if(bracket && findClass(bracket)){out.tag = findClass(bracket);}
        else if(bracket && !/recharge|\/\s*(day|rest)|uses?|costs?|level|\d/i.test(bracket) && bracket.length <= 40){out.tag = bracket;}
        else if(bracket){name = `${name} (${bracket})`;}
        out.name = name;
    }

    for(; i < lines.length; i++)
    {
        let line = lines[i];
        if(line.includes("»")){continue;} //A site's breadcrumbs
        if(SPELL_END.test(line)){if(body.length == 0 && /^source\b/i.test(line)){continue;} break;} //("Source: ..." above the text)
        if(line == ""){if(body.length && body[body.length - 1] != ""){body.push("");} continue;} //Paragraph break

        //"2nd-level Fighter feature", "Fighter Feature", "Level 3 Barbarian feature": the tag, not the text
        if(body.length == 0 && /\bfeature\b/i.test(line) && line.length < 60)
        {
            out.tag ||= findClass(line);
            continue;
        }

        //Feats
        if(body.length == 0 && /^(general|origin|fighting style|epic boon|feat)\b.*\bfeat\b|^feat$/i.test(line))
        {
            out.tag ||= "Misc";
            let needs = line.match(/prerequisites?\s*:?\s*([^)]*)/i); //"General Feat (Prerequisite: Level 4+)"
            if(needs){body.push(`Prerequisite: ${needs[1].trim()}`);}
            continue;
        }
        if(/^prerequisites?\s*:/i.test(line)){out.tag ||= "Misc"; body.push(line); continue;}

        //Bullets and table rows become {@Choice} bullet points
        if(/^[•\-–*]\s+/.test(line)){body.push(`{@Choice} ${line.replace(/^[•\-–*]\s+/, "")}`); continue;}
        if(line.includes("\t")){body.push(`{@Choice} ${line.split("\t").map((c) => c.trim()).filter(Boolean).join(" | ")}`); continue;}

        body.push(line);
    }

    while(body.length && body[body.length - 1] == ""){body.pop();}
    out.description = codeAbilityText(body.join("\n"));
    return out;
}

/* ------------------------------------------------------------------------------------ *
 *  Showing a description (the spell cards on the sheets)                                *
 * ------------------------------------------------------------------------------------ */

/**
 * A spell or ability description as card HTML, laid out like the dashboard's cards: each line
 * its own paragraph, {@Choice} lines as a bullet list and {@enter} starting a new paragraph.
 * Roll codes are tidied for reading ({@damage 2d6} shows as 2d6); the saved text keeps them,
 * since the rolls need them.
 */
export function descriptionHtml(description)
{
    if(isRich(description)){return `<div class="richText card-text">${tidyCodes(sanitizeRich(description))}</div>`;} //Written with the formatting toolbar

    let lines = String(description ?? "").replace(/\\n/g, "\n").split("\n");
    let html = "";
    let list = false;

    for(let raw of lines)
    {
        let line = raw.trim();
        if(line == ""){continue;}
        let choice = line.match(/^(.*?)\{@Choice\}\s*(.*)$/i);

        if(choice && choice[1].trim() == "")
        {
            if(!list){html += `<ul class="cardList">`; list = true;}
            html += `<li>${tidyCodes(choice[2])}</li>`;
            continue;
        }

        if(list){html += "</ul>"; list = false;}
        line = tidyCodes(line);
        if(line == ""){continue;}
        html += line.split(/\{@enter\}/i).map((part) => part.trim()).filter(Boolean).map((part) => `<p class="card-text">${part}</p>`).join("");
    }

    if(list){html += "</ul>";}
    return html;
}

/**
 * Roll codes as plain words, for showing only: {@damage 8d6} → 8d6, {@scaledamage 8d6|3-9|1d6}
 * → 1d6, {DC15} → DC 15. Codes that only steer the rolls ({+$spellBonus$toHit}, {@Rage},
 * {@skill Perception}, ...) are left out. {@Choice} and {@enter} are handled by the caller.
 */
export function tidyCodes(text)
{
    let t = String(text ?? "").replace(/\{@enter\}/gi, "\u0001").replace(/\{@Choice\}/gi, "\u0002"); //The caller's; put back at the end
    let word = (tag, body) =>
    {
        let parts = body.split("|");
        switch(tag.toLowerCase())
        {
            case "scaledamage": return parts[2] ?? parts[0];
            case "damage": case "save": case "sdice": case "temp": case "dice": return parts[0];
            case "chance": return `${parts[0]} percent`;
            case "d20": return /^[+-]/.test(parts[0]) ? parts[0] : `+${parts[0]}`;
            case "skill": case "summon": case "rage": case "respond": case "absorb": case "sneak": case "infuserate": case "infused": return ""; //Only steer the rolls
            default: return parts[0]; //{@creature bat}, {@condition Prone}, {@spell Light|PHB} → the name
        }
    };
    for(let n = 0; n < 4; n++) //Innermost first: {@filter text {@creature bat}|...}
    {
        let next = t.replace(/\{@([a-z]\w*)\s*([^{}]*)\}/gi, (m, tag, body) => word(tag, body.trim()));
        if(next == t){break;}
        t = next;
    }
    return t
        .replace(/(\bDC\s*)?\{DC\s*(\d+)\}/gi, "DC $2")
        .replace(/\{@?[+-][^{}]*\}/g, "")          //{+$spellBonus$toHit}, {@+5toHit}
        .replace(/\{\w+\}/g, "")                   //{noRage}
        .replace(/\|[^\s{}|]*(\|[^{}]*)?\}/g, "")   //Leftovers of a broken code: "choices|bestiary|Miscellaneous=Familiar}"
        .replace(/[{}]/g, "")
        .replace(/\$(\w+)\$/g, "$1")                //$spellBonus$ → spellBonus
        .replace(/[ \t]{2,}/g, " ")
        .replace(/\s+([.,;:])/g, "$1")
        .replace(/\u0001/g, "{@enter}").replace(/\u0002/g, "{@Choice}")
        .trim();
}
