/**
 * sheetImportParse.js — reads character sheets made elsewhere and turns them into this site's
 * character sheet fields (playerChar/<character>/stats/...). No page or database code here:
 * sheetImport.js does the buttons, popups and saving.
 *
 * Three kinds of sheet are read, each into the same middle shape ("sheet data", below):
 *   fromDndBeyond(json)   D&D Beyond's character JSON (from the import Worker, or a saved file)
 *   fromRoll20(json)      a Roll20 character exported as JSON (VTT Enhancement Suite, or an API
 *                         script): {character: {name, bio, attribs: [{name, current, max}]}}
 *                         or the same without the outer "character". Roll20's 5e OGL sheet.
 *   fromRoll20Print(pages, title)  Roll20's printed sheet saved as a PDF (Ctrl+P -> Save as PDF):
 *                         read from where its text sits on the page
 *   fromPdfFields(fields) the form fields of a filled-in 5e PDF ({field name: value}); the
 *                         official fillable sheet and D&D Beyond's "Export to PDF" both work
 *   fromLabelledSheet(pages, title)  a homemade sheet (a Google Docs / Word table saved as a
 *                         PDF): read next to its own labels ("Character Name:", "AC:", "Hp:")
 *
 * Then buildStats(character, data, spellLevel) makes the new stats for a character: the sheet
 * part is replaced by the import, while what's being played right now is kept (current and
 * temp HP, used spell slots, hit dice left, death saves, inspiration, Infusion & Other) along
 * with the skill tree's bonuses, which are added on top of the imported numbers.
 *
 * Sheet data (every part optional):
 *   name, classText, race, level, background, alignment,
 *   scores {Strength: 15, ...}, saves {Strength: true}, skills {stealth: 1 (proficient) | 2 (expertise)},
 *   ac, speed, initiative (the whole bonus, e.g. 3), maxHp, hitDice [{die: "d10", count: 3}],
 *   attacks [{name, bonus, damage}], coins {cp, sp, ep, gp, pp},
 *   profAndLang, equipment, features, additional, backstory, allies, treasure, appearance (formatted text),
 *   personality, ideals, bonds, flaws (one line each),
 *   spellClass, spellAbility ("Wisdom"), spells [{name, level (0 = cantrip, null = look it up), prepared}],
 *   slots {1: 4, 2: 3, ...}, warnings ["..."]
 */

// This file is the same on the D&D site and the Sheets site: keep the two copies the same.
// It needs nothing else from either site.

const ABILITIES = ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"];

/* ------------------------------------------------------------------------------------ *
 *  The site's sheet                                                                    *
 * ------------------------------------------------------------------------------------ */

/** Skill ids on the sheet (stats.html), with their ability. */
export const SKILLS = {
    acrobatics: "Dexterity", animalHandling: "Wisdom", arcana: "Intelligence", athletics: "Strength",
    deception: "Charisma", history: "Intelligence", insight: "Wisdom", intimidation: "Charisma",
    investigation: "Intelligence", medicine: "Wisdom", nature: "Intelligence", perception: "Wisdom",
    performance: "Charisma", persuasion: "Charisma", religion: "Intelligence", slightOfHand: "Dexterity",
    stealth: "Dexterity", survival: "Wisdom"
};

/** How many spell boxes each level has on the sheet (0 = cantrips). */
export const SPELL_BOXES = {0: 10, 1: 15, 2: 10, 3: 11, 4: 12, 5: 11, 6: 9, 7: 8, 8: 8, 9: 6};

/** Every way a skill's name is written elsewhere -> the sheet's id ("Sleight of Hand", "sleight_of_hand" -> slightOfHand). */
const SKILL_NAMES = {};
for(let id of Object.keys(SKILLS)){SKILL_NAMES[squash(id)] = id;}
SKILL_NAMES["sleightofhand"] = "slightOfHand";
SKILL_NAMES["animal"] = "animalHandling"; //The official PDF's field name

const ABILITY_SHORT = {str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma"};
const ABILITY_BY_ID = {1: "Strength", 2: "Dexterity", 3: "Constitution", 4: "Intelligence", 5: "Wisdom", 6: "Charisma"};

/** Big boxes with the formatting toolbar: they hold formatted text (simple HTML). */
export const RICH_FIELDS = ["profAndLang", "equipment", "feats", "characterBackstory", "ally1", "ally2", "additionalFeat&Traits", "treasure", "apperance"];

/** Lower case letters and digits only: "Sleight of Hand " -> "sleightofhand". */
function squash(text)
{
    return String(text ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function num(value, fallback = null)
{
    let m = String(value ?? "").match(/-?\d+/);
    return m ? parseInt(m[0]) : fallback;
}

function mod(score)
{
    return Math.floor(((parseInt(score) || 10) - 10) / 2);
}

function plus(n)
{
    n = parseInt(n) || 0;
    return n >= 0 ? `+${n}` : `${n}`;
}

function clean(text)
{
    return String(text ?? "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Adds `diff` ({stat id: amount}, e.g. the D&D site's skill tree bonuses) to a sheet, then works
 * out everything the sheet calculates the way stats.js does: proficiency from level (+ extra),
 * ability modifiers, saving throws, skills (Bards get Jack of All Trades), spell attack and DC.
 * Changes `s` in place.
 */
function recalculate(s, diff = {}, extraProficiency = 0)
{
    for(let [key, amount] of Object.entries(diff))
    {
        amount = parseInt(amount) || 0;
        if(!amount){continue;}
        let now = s[key];
        if(key.endsWith("-ext") || key == "maxHp" || key == "AC"){s[key] = String((num(now, 0)) + amount);}
        else if(key == "Initiative"){s[key] = plus(num(now, 0) + amount);}
        else if(key == "proficiency"){continue;}
        else if(typeof now == "string" && /-?\d+/.test(now)){s[key] = now.replace(/-?\d+/, (n) => String(parseInt(n) + amount));}
        else{s[key] = String(num(now, 0) + amount);}
    }

    s.proficiency = plus(Math.ceil((parseInt(s.lv) || 1) / 4) + 1 + (parseInt(extraProficiency) || 0));
    for(let ability of ABILITIES){s[ability] = plus(mod(num(s[`${ability}-ext`], 10)));}

    let prof = num(s.proficiency, 2);
    let bard = String(s["class"] ?? "").toLowerCase().includes("bard");
    let bonusFor = (modifier, ticked, expertise) =>
    {
        let n = num(modifier, 0);
        if(ticked){n += prof; if(expertise){n += prof;}}
        else if(bard){n += Math.floor(prof / 2);} //Jack of All Trades
        return plus(n);
    };
    for(let ability of ABILITIES){s[`${ability}Save`] = bonusFor(s[ability], s[`${ability}Save-btn`] === true, !!s[`${ability}Save-expertise`]);}
    for(let [skill, ability] of Object.entries(SKILLS)){s[skill] = bonusFor(s[ability], s[`${skill}-btn`] === true, !!s[`${skill}-expertise`]);}
    if(s.spellAbility && s[s.spellAbility] !== undefined)
    {
        s.spellBonus = plus(num(s[s.spellAbility], 0) + prof);
        s.spellDC = plus(num(s[s.spellAbility], 0) + prof + 8);
    }
    return s;
}

/* ------------------------------------------------------------------------------------ *
 *  Formatted text for the big boxes                                                    *
 * ------------------------------------------------------------------------------------ */

export function escapeHtml(text)
{
    return String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Plain text (line breaks kept) as formatted text. */
export function textToRich(text)
{
    let lines = String(text ?? "").replace(/\r/g, "").split("\n");
    while(lines.length && lines[lines.length - 1].trim() == ""){lines.pop();}
    return lines.map((line) => `<div>${escapeHtml(line) || "<br>"}</div>`).join("");
}

/** A bullet list. */
function richList(items)
{
    items = items.filter((i) => String(i ?? "").trim() != "");
    return items.length ? `<ul>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>` : "";
}

/** "Label: text" lines in bold. */
function richLines(pairs)
{
    return pairs.filter(([, v]) => String(v ?? "").trim() != "").map(([k, v]) => `<div><b>${escapeHtml(k)}:</b> ${escapeHtml(v)}</div>`).join("");
}

/** Named entries (features, traits): the name in bold, then its description (HTML from the source, or plain text). */
function richEntries(entries)
{
    return entries.map(({name, html, text}) =>
    {
        let body = html != null ? String(html) : textToRich(text ?? "");
        return `<h5>${escapeHtml(name)}</h5>${body}`;
    }).join("");
}

/** HTML from another site with its {{templates}} taken out. (Made safe later by the formatting code.) */
function sourceHtml(html)
{
    return String(html ?? "").replace(/\{\{[^}]*\}\}/g, "").trim();
}

/* ------------------------------------------------------------------------------------ *
 *  Spell slots                                                                         *
 * ------------------------------------------------------------------------------------ */

/** Spell slots per level for a caster level (the multiclass table; also every full caster's). */
const SLOT_TABLE = [[], [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1],
    [4, 3, 3, 3, 2], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1],
    [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1],
    [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1]];

const FULL_CASTERS = ["bard", "cleric", "druid", "sorcerer", "wizard"];
const HALF_CASTERS = ["paladin", "ranger", "artificer"];
const THIRD_CASTERS = ["eldritch knight", "arcane trickster"];

/**
 * Spell slots for a list of classes [{name, subclass, level, divisor}] ({1: 4, 2: 3, ...}).
 * One spellcasting class rounds its caster level up (a level 2 Paladin has slots); several add
 * up rounded down (Artificer rounds up). Warlock pact slots are added at their slot level.
 */
export function spellSlots(classes)
{
    let casters = [];
    let slots = {};

    for(let c of classes)
    {
        let name = String(c.name ?? "").toLowerCase();
        let sub = String(c.subclass ?? "").toLowerCase();
        let level = parseInt(c.level) || 0;

        if(name.includes("warlock"))
        {
            let count = level >= 17 ? 4 : level >= 11 ? 3 : level >= 2 ? 2 : level >= 1 ? 1 : 0;
            let slotLevel = Math.min(5, Math.ceil(level / 2));
            if(count){slots[slotLevel] = (slots[slotLevel] ?? 0) + count;}
            continue;
        }

        let divisor = c.divisor ?? (FULL_CASTERS.some((n) => name.includes(n)) ? 1 : HALF_CASTERS.some((n) => name.includes(n)) ? 2 : THIRD_CASTERS.some((n) => sub.includes(n)) ? 3 : 0);
        if(!divisor){continue;}
        casters.push({level, divisor, artificer: name.includes("artificer")});
    }

    let casterLevel = 0;
    if(casters.length == 1)
    {
        let c = casters[0];
        casterLevel = c.divisor == 1 ? c.level : (c.level < c.divisor && !c.artificer ? 0 : Math.ceil(c.level / c.divisor));
    }
    else
    {
        for(let c of casters){casterLevel += c.divisor == 1 ? c.level : (c.artificer ? Math.ceil(c.level / 2) : Math.floor(c.level / c.divisor));}
    }

    (SLOT_TABLE[Math.min(20, casterLevel)] ?? []).forEach((n, i) => {slots[i + 1] = (slots[i + 1] ?? 0) + n;});
    return slots;
}

/* ------------------------------------------------------------------------------------ *
 *  D&D Beyond                                                                          *
 * ------------------------------------------------------------------------------------ */

const ALIGNMENTS = {1: "Lawful Good", 2: "Neutral Good", 3: "Chaotic Good", 4: "Lawful Neutral", 5: "Neutral", 6: "Chaotic Neutral", 7: "Lawful Evil", 8: "Neutral Evil", 9: "Chaotic Evil"};
const DDB_SKILLS = {"acrobatics": "acrobatics", "animal-handling": "animalHandling", "arcana": "arcana", "athletics": "athletics", "deception": "deception",
    "history": "history", "insight": "insight", "intimidation": "intimidation", "investigation": "investigation", "medicine": "medicine", "nature": "nature",
    "perception": "perception", "performance": "performance", "persuasion": "persuasion", "religion": "religion", "sleight-of-hand": "slightOfHand",
    "stealth": "stealth", "survival": "survival"};

/** Racial traits that are already elsewhere on the sheet. */
const SKIP_RACE_TRAITS = ["ability score increase", "ability score increases", "age", "alignment", "size", "speed", "languages", "creature type", "darkvision"];
/** Class features that are already elsewhere on the sheet. */
const SKIP_CLASS_FEATURES = ["hit points", "proficiencies", "equipment", "ability score improvement", "spellcasting", "pact magic", "core barbarian traits",
    "core bard traits", "core cleric traits", "core druid traits", "core fighter traits", "core monk traits", "core paladin traits", "core ranger traits",
    "core rogue traits", "core sorcerer traits", "core warlock traits", "core wizard traits", "subclass feature", "epic boon"];

/** True if this looks like D&D Beyond's character JSON. */
export function isDndBeyond(json)
{
    let d = json?.data ?? json;
    return Array.isArray(d?.classes) && Array.isArray(d?.stats) && d?.modifiers != null;
}

/** D&D Beyond's character JSON (the whole answer, or just its "data") -> sheet data. */
export function fromDndBeyond(json)
{
    let d = json?.data ?? json;
    let warnings = [];

    //Item modifiers only count for equipped (and, if it needs it, attuned) items
    let items = d.inventory ?? [];
    let activeItem = (id) => items.some((i) => i.definition?.id == id && i.equipped && (!i.definition?.canAttune || i.isAttuned));
    let mods = [];
    for(let [source, list] of Object.entries(d.modifiers ?? {}))
    {
        for(let m of list ?? [])
        {
            if(source == "item" && !activeItem(m.componentId)){continue;}
            mods.push(m);
        }
    }
    let find = (type, subType) => mods.filter((m) => m.type == type && m.subType == subType);
    let total = (type, subType) => find(type, subType).reduce((sum, m) => sum + (parseInt(m.value ?? m.fixedValue) || 0), 0);

    //Ability scores: base + bonus, then racial/feat/item bonuses; "set" items (Belt of Giant Strength) and overrides win
    let scores = {};
    for(let [id, ability] of Object.entries(ABILITY_BY_ID))
    {
        let base = d.stats.find((s) => s.id == id)?.value ?? 10;
        let bonus = d.bonusStats?.find((s) => s.id == id)?.value ?? 0;
        let score = (parseInt(base) || 10) + (parseInt(bonus) || 0) + total("bonus", `${ability.toLowerCase()}-score`);
        for(let m of find("set", `${ability.toLowerCase()}-score`)){score = Math.max(score, parseInt(m.value) || 0);}
        let override = d.overrideStats?.find((s) => s.id == id)?.value;
        if(override != null){score = parseInt(override);}
        scores[ability] = score;
    }
    let m = (ability) => mod(scores[ability]);

    //Classes and level
    let classes = (d.classes ?? []).map((c) => ({
        name: c.definition?.name ?? "",
        subclass: c.subclassDefinition?.name ?? "",
        level: parseInt(c.level) || 0,
        die: c.definition?.hitDice ? `d${c.definition.hitDice}` : "d8",
        starting: !!c.isStartingClass,
        abilityId: c.definition?.spellCastingAbilityId ?? c.subclassDefinition?.spellCastingAbilityId ?? null,
        divisor: c.definition?.spellRules?.multiClassSpellSlotDivisor || c.subclassDefinition?.spellRules?.multiClassSpellSlotDivisor || null,
        raw: c
    }));
    classes.sort((a, b) => (b.starting - a.starting) || (b.level - a.level));
    let level = Math.max(1, Math.min(20, classes.reduce((sum, c) => sum + c.level, 0)));
    let classText = classes.length == 1
        ? classes[0].name + (classes[0].subclass ? ` (${classes[0].subclass})` : "")
        : classes.map((c) => `${c.name}${c.subclass ? ` (${c.subclass})` : ""} ${c.level}`).join(" / ");

    //Saving throws and skills
    let saves = {};
    for(let ability of ABILITIES){saves[ability] = find("proficiency", `${ability.toLowerCase()}-saving-throws`).length > 0;}
    let skills = {};
    for(let [slug, id] of Object.entries(DDB_SKILLS))
    {
        skills[id] = find("expertise", slug).length ? 2 : find("proficiency", slug).length ? 1 : 0;
    }

    //Hit points: rolled/fixed base + Con for every level + per-level bonuses (Tough, Dwarven Toughness)
    let maxHp = d.overrideHitPoints;
    if(maxHp == null)
    {
        maxHp = (parseInt(d.baseHitPoints) || 0) + (parseInt(d.bonusHitPoints) || 0) + level * m("Constitution")
            + level * total("bonus", "hit-points-per-level") + total("bonus", "hit-points");
    }

    //Armour Class: worn armour (or unarmoured defence) + shield + bonuses
    let worn = items.filter((i) => i.equipped && i.definition?.filterType == "Armor");
    let armor = worn.find((i) => [1, 2, 3].includes(i.definition?.armorTypeId));
    let shield = worn.find((i) => i.definition?.armorTypeId == 4);
    let dex = m("Dexterity");
    let ac;
    if(armor)
    {
        let type = armor.definition.armorTypeId;
        ac = (parseInt(armor.definition.armorClass) || 10) + (type == 1 ? dex : type == 2 ? Math.min(dex, 2) : 0);
        ac += total("bonus", "armored-armor-class");
    }
    else
    {
        ac = 10 + dex;
        let extra = 0;
        for(let u of find("set", "unarmored-armor-class"))
        {
            let stat = ABILITY_BY_ID[u.statId];
            extra = Math.max(extra, stat ? m(stat) : (parseInt(u.value) || 0));
        }
        ac += extra + total("bonus", "unarmored-armor-class");
    }
    if(shield){ac += parseInt(shield.definition.armorClass) || 2;}
    ac += total("bonus", "armor-class");
    let acOverride = (d.characterValues ?? []).find((v) => v.typeId == 1 && v.value != null);
    if(acOverride){ac = parseInt(acOverride.value);}

    //Speed and initiative
    let speed = (parseInt(d.race?.weightSpeeds?.normal?.walk) || 30) + total("bonus", "speed") + (armor ? 0 : total("bonus", "unarmored-movement"));
    let initiative = dex + total("bonus", "initiative");

    //Hit dice, one row per die size
    let hitDice = [];
    for(let c of classes)
    {
        let row = hitDice.find((h) => h.die == c.die);
        if(row){row.count += c.level;} else{hitDice.push({die: c.die, count: c.level});}
    }

    //Weapons: the first three equipped (or carried) go in the attack boxes
    let prof = Math.ceil(level / 4) + 1;
    let weapons = items.filter((i) => i.definition?.filterType == "Weapon");
    weapons.sort((a, b) => (b.equipped - a.equipped));
    let attacks = weapons.map((w) =>
    {
        let def = w.definition;
        let finesse = (def.properties ?? []).some((p) => p.name == "Finesse");
        let ranged = def.attackType == 2;
        let ability = ranged ? dex : finesse ? Math.max(m("Strength"), dex) : m("Strength");
        let magic = (def.grantedModifiers ?? []).filter((g) => g.type == "bonus" && g.subType == "magic").reduce((s, g) => s + (parseInt(g.value) || 0), 0);
        let dice = def.damage?.diceString ?? "";
        let damage = dice ? `${dice}${plus(ability + magic)} ${def.damageType ?? ""}`.trim() : "";
        return {name: w.definition.name, bonus: plus(ability + prof + magic), damage};
    });

    //Proficiencies and languages (skills and saving throws are on the sheet already)
    let langs = new Set();
    let other = new Set();
    for(let x of mods)
    {
        let name = x.friendlySubtypeName;
        if(!name){continue;}
        if(x.type == "language"){langs.add(name);}
        else if(x.type == "proficiency" && !DDB_SKILLS[x.subType] && !/saving-throws$/.test(x.subType ?? "")){other.add(name);}
    }
    for(let c of d.customProficiencies ?? []){if(c.name){(c.type == 3 ? langs : other).add(c.name);}}
    let profAndLang = richLines([["Languages", [...langs].join(", ")], ["Proficiencies", [...other].join(", ")]]);

    //Equipment
    let equipment = richList(items.map((i) => `${i.definition?.name ?? "Item"}${(i.quantity ?? 1) > 1 ? ` ×${i.quantity}` : ""}${i.equipped ? " (equipped)" : ""}${i.isAttuned ? " (attuned)" : ""}`));

    //Features: racial traits, class and subclass features up to their level, feats
    let entries = [];
    let seen = new Set();
    let add = (name, html) =>
    {
        name = clean(name);
        if(!name || seen.has(name.toLowerCase())){return;}
        seen.add(name.toLowerCase());
        entries.push({name, html: sourceHtml(html)});
    };
    for(let t of d.race?.racialTraits ?? [])
    {
        let def = t.definition ?? {};
        if(def.hideInSheet || SKIP_RACE_TRAITS.includes(String(def.name ?? "").toLowerCase())){continue;}
        add(def.name, def.snippet || def.description);
    }
    for(let c of classes)
    {
        let features = [...(c.raw.classFeatures ?? []), ...(c.raw.subclassDefinition?.classFeatures ?? [])];
        for(let f of features)
        {
            let def = f.definition ?? f;
            if((def.requiredLevel ?? 1) > c.level || def.hideInSheet || SKIP_CLASS_FEATURES.includes(String(def.name ?? "").toLowerCase())){continue;}
            add(def.name, def.description || def.snippet);
        }
    }
    for(let f of d.feats ?? []){add(f.definition?.name, f.definition?.description || f.definition?.snippet);}
    let features = richEntries(entries);

    //Spells: class spell lists, plus spells from race, feats and items (those are always ready)
    let spells = [];
    let spellSeen = new Set();
    let addSpell = (s, always) =>
    {
        let def = s.definition;
        if(!def?.name || spellSeen.has(def.name.toLowerCase())){return;}
        spellSeen.add(def.name.toLowerCase());
        spells.push({name: def.name, level: parseInt(def.level) || 0, prepared: !!(always || s.prepared || s.alwaysPrepared)});
    };
    for(let list of d.classSpells ?? [])
    {
        let cls = classes.find((c) => c.raw.id == list.characterClassId);
        let prepares = cls?.raw?.definition?.spellPrepareType == 1 || ["cleric", "druid", "paladin", "wizard", "artificer"].some((n) => String(cls?.name ?? "").toLowerCase().includes(n));
        for(let s of list.spells ?? []){addSpell(s, !prepares);}
    }
    for(let source of ["race", "class", "feat", "item", "background"]){for(let s of d.spells?.[source] ?? []){addSpell(s, true);}}

    //Spellcasting class and ability: the first class that casts
    let caster = classes.find((c) => c.abilityId);

    //Personality and notes
    let t = d.traits ?? {};
    let n = d.notes ?? {};
    let looks = richLines([["Age", d.age], ["Height", d.height], ["Weight", d.weight], ["Eyes", d.eyes], ["Skin", d.skin], ["Hair", d.hair], ["Gender", d.gender]]);
    let appearance = looks + (t.appearance ? textToRich(t.appearance) : "");

    if(!caster && spells.length){warnings.push("This character has spells but no spellcasting class, so the spellcasting ability wasn't changed.");}

    return {
        source: "D&D Beyond",
        name: clean(d.name),
        classText, race: clean(d.race?.fullName ?? d.race?.baseName), level,
        background: clean(d.background?.definition?.name ?? d.background?.customBackground?.name),
        alignment: ALIGNMENTS[d.alignmentId] ?? "",
        scores, saves, skills, ac, speed, initiative, maxHp, hitDice, attacks,
        coins: {cp: d.currencies?.cp, sp: d.currencies?.sp, ep: d.currencies?.ep, gp: d.currencies?.gp, pp: d.currencies?.pp},
        profAndLang, equipment, features,
        personality: t.personalityTraits, ideals: t.ideals, bonds: t.bonds, flaws: t.flaws,
        appearance,
        backstory: n.backstory ? textToRich(n.backstory) : "",
        allies: textToRich([n.allies, n.organizations ? `Organizations: ${n.organizations}` : "", n.enemies ? `Enemies: ${n.enemies}` : ""].filter(Boolean).join("\n")),
        treasure: textToRich([n.personalPossessions, n.otherHoldings].filter(Boolean).join("\n")),
        additional: n.otherNotes ? textToRich(n.otherNotes) : "",
        spellClass: caster ? caster.name : "",
        spellAbility: caster ? ABILITY_BY_ID[caster.abilityId] : "",
        spells,
        slots: spellSlots(classes),
        warnings
    };
}

/** The character id in a D&D Beyond link ("https://www.dndbeyond.com/characters/12345678/abc" -> "12345678"), or null. */
export function dndBeyondId(text)
{
    let t = String(text ?? "").trim();
    if(/^\d{3,12}$/.test(t)){return t;}
    let m = t.match(/(?:dndbeyond\.com|ddb\.ac)\/(?:profile\/[^/]+\/)?characters\/(\d{3,12})/i);
    return m ? m[1] : null;
}

/* ------------------------------------------------------------------------------------ *
 *  Roll20 (5e by Roll20 / OGL sheet)                                                   *
 * ------------------------------------------------------------------------------------ */

/** True if this looks like a Roll20 character export. */
export function isRoll20(json)
{
    let c = json?.character ?? json;
    return Array.isArray(c?.attribs);
}

/** A Roll20 character export -> sheet data. */
export function fromRoll20(json)
{
    let c = json?.character ?? json;
    let warnings = [];
    let attr = {};
    let rows = {}; //section -> row id -> {field: value}

    for(let a of c.attribs ?? [])
    {
        let name = String(a.name ?? "");
        let row = name.match(/^repeating_([^_]+)_(-[^_]+|[^_]+)_(.+)$/);
        if(row)
        {
            ((rows[row[1]] ??= {})[row[2]] ??= {})[row[3]] = a.current;
            if(a.max !== undefined && a.max !== ""){rows[row[1]][row[2]][`${row[3]}_max`] = a.max;}
            continue;
        }
        attr[name.toLowerCase()] = a;
    }
    let get = (...names) =>
    {
        for(let n of names){let v = attr[n]?.current; if(v !== undefined && v !== null && String(v).trim() !== ""){return String(v);}}
        return "";
    };
    let getMax = (name) => String(attr[name]?.max ?? "");
    let list = (section) => Object.values(rows[section] ?? {});
    let ticked = (v) => v !== undefined && v !== null && !["", "0", "false", "off"].includes(String(v).toLowerCase());

    let scores = {};
    for(let ability of ABILITIES){scores[ability] = num(get(ability.toLowerCase()), 10);}

    let level = Math.max(1, Math.min(20, num(get("level", "base_level"), 1)));
    let prof = num(get("pb"), Math.ceil(level / 4) + 1);

    //Classes: the main class + up to three multiclasses
    let classes = [{name: get("class"), subclass: get("subclass"), level: num(get("base_level"), level)}];
    for(let k = 1; k <= 3; k++)
    {
        if(ticked(get(`multiclass${k}_flag`)) && get(`multiclass${k}`))
        {
            classes.push({name: get(`multiclass${k}`), subclass: get(`multiclass${k}_subclass`), level: num(get(`multiclass${k}_lvl`), 1)});
        }
    }
    classes = classes.filter((x) => x.name);
    let classText = get("class_display") || (classes.length == 1
        ? classes[0].name + (classes[0].subclass ? ` (${classes[0].subclass})` : "")
        : classes.map((x) => `${x.name}${x.subclass ? ` (${x.subclass})` : ""} ${x.level}`).join(" / "));
    if(classes.length <= 1){classText = classText.replace(/\s+\d+$/, "");} //"Fighter 5" -> "Fighter" (the level has its own box)
    classText = clean(classText);

    //Saves and skills: "_prof" holds a formula when proficient ("(@{pb})"), "0" when not; "_type" 2 = expertise
    let saves = {};
    for(let ability of ABILITIES){saves[ability] = /pb/i.test(get(`${ability.toLowerCase()}_save_prof`));}
    let skills = {};
    for(let id of Object.keys(SKILLS))
    {
        let slug = {animalHandling: "animal_handling", slightOfHand: "sleight_of_hand"}[id] ?? id;
        let p = get(`${slug}_prof`);
        skills[id] = /pb/i.test(p) ? (num(get(`${slug}_type`), 1) >= 2 || /\*\s*2/.test(p) ? 2 : 1) : 0;
    }

    //Hit dice: "hitdietype" is the main class's die size
    let hitDice = [];
    let die = num(get("hitdietype"), 8);
    hitDice.push({die: `d${die}`, count: classes[0]?.level ?? level});
    for(let x of classes.slice(1))
    {
        let d = {barbarian: 12, fighter: 10, paladin: 10, ranger: 10, sorcerer: 6, wizard: 6}[x.name.toLowerCase()] ?? 8;
        let row = hitDice.find((h) => h.die == `d${d}`);
        if(row){row.count += x.level;} else{hitDice.push({die: `d${d}`, count: x.level});}
    }

    //Attacks
    let attacks = list("attack").map((a) => ({
        name: a.atkname ?? "",
        bonus: a.atkbonus ?? "",
        damage: [a.dmgbase ?? "", a.dmgtype ?? ""].join(" ").replace(/\s+/g, " ").trim()
    })).filter((a) => a.name);

    //Proficiencies and languages
    let profs = list("proficiencies");
    let langs = profs.filter((p) => String(p.prof_type ?? "").toUpperCase() == "LANGUAGE").map((p) => p.name);
    let others = profs.filter((p) => String(p.prof_type ?? "").toUpperCase() != "LANGUAGE").map((p) => p.name);
    let profAndLang = richLines([["Languages", langs.filter(Boolean).join(", ")], ["Proficiencies", others.filter(Boolean).join(", ")]])
        + (get("other_languages") ? textToRich(get("other_languages")) : "");

    let equipment = richList(list("inventory").map((i) => `${i.itemname ?? "Item"}${num(i.itemcount, 1) > 1 ? ` ×${num(i.itemcount)}` : ""}${ticked(i.equipped) ? " (equipped)" : ""}`));
    let features = richEntries(list("traits").filter((t) => t.name).map((t) => ({name: t.name, text: t.description ?? ""})));

    //Spells: "spell-cantrip", "spell-1" ... "spell-9" ("spell-npc" is for NPC sheets)
    let spells = [];
    for(let level of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    {
        for(let s of list(level == 0 ? "spell-cantrip" : `spell-${level}`))
        {
            if(!s.spellname){continue;}
            spells.push({name: clean(s.spellname), level, prepared: level == 0 || ticked(s.spellprepared)});
        }
    }
    let slots = {};
    for(let level = 1; level <= 9; level++)
    {
        let n = num(get(`lvl${level}_slots_total`), 0);
        if(n){slots[level] = n;}
    }

    //"@{wisdom_mod}+" -> Wisdom
    let abilityText = get("spellcasting_ability").toLowerCase();
    let spellAbility = ABILITIES.find((a) => abilityText.includes(a.toLowerCase())) ?? "";

    let bio = c.bio ? String(c.bio) : "";
    let looks = richLines([["Age", get("age")], ["Height", get("height")], ["Weight", get("weight")], ["Eyes", get("eyes")], ["Skin", get("skin")], ["Hair", get("hair")]]);

    if(attacks.length == 0 && list("attack").length){warnings.push("Roll20's attacks had no names, so none were imported.");}

    return {
        source: "Roll20",
        name: clean(c.name ?? get("character_name")),
        classText, race: clean(get("race_display", "race", "subrace")), level,
        background: clean(get("background")), alignment: clean(get("alignment")),
        scores, saves, skills,
        ac: num(get("ac"), null), speed: num(get("speed"), null),
        initiative: num(get("initiative_bonus"), null),
        maxHp: num(getMax("hp"), null),
        hitDice, attacks,
        coins: {cp: get("cp"), sp: get("sp"), ep: get("ep"), gp: get("gp"), pp: get("pp")},
        profAndLang, equipment, features,
        personality: get("personality_traits"), ideals: get("ideals"), bonds: get("bonds"), flaws: get("flaws"),
        appearance: looks + (get("character_appearance", "appearance") ? textToRich(get("character_appearance", "appearance")) : ""),
        backstory: get("character_backstory", "backstory") ? textToRich(get("character_backstory", "backstory")) : (bio ? sourceHtml(bio) : ""),
        allies: get("allies_and_organizations", "allies") ? textToRich(get("allies_and_organizations", "allies")) : "",
        treasure: get("treasure") ? textToRich(get("treasure")) : "",
        additional: get("additional_feature_and_traits", "additional_features") ? textToRich(get("additional_feature_and_traits", "additional_features")) : "",
        spellClass: spellAbility ? (classes[0]?.name ?? "") : "",
        spellAbility, spells, slots, warnings,
        profBonus: prof
    };
}

/* ------------------------------------------------------------------------------------ *
 *  Fillable 5e PDF (the official sheet, D&D Beyond's "Export to PDF", and others)      *
 * ------------------------------------------------------------------------------------ */

/** The official sheet's proficiency boxes: "Check Box 11" is the Strength save, and so on. */
const PDF_CHECKBOXES = {
    11: "save:Strength", 18: "save:Dexterity", 19: "save:Constitution", 20: "save:Intelligence", 21: "save:Wisdom", 22: "save:Charisma",
    23: "acrobatics", 24: "animalHandling", 25: "arcana", 26: "athletics", 27: "deception", 28: "history", 29: "insight", 30: "intimidation",
    31: "investigation", 32: "medicine", 33: "nature", 34: "perception", 35: "performance", 36: "persuasion", 37: "religion", 38: "slightOfHand",
    39: "stealth", 40: "survival"
};

/**
 * A PDF's form fields -> sheet data. `fields` is {field name: value} where a ticked checkbox
 * is true (or its export value) and an unticked one is false / "Off".
 * Spells are found by name; their level is looked up later (level: null).
 */
export function fromPdfFields(fields)
{
    let warnings = [];
    let f = {};        //squashed name -> value
    let order = [];    //squashed names, in the PDF's order
    for(let [name, value] of Object.entries(fields ?? {}))
    {
        let key = squash(name);
        if(f[key] === undefined || f[key] === "" || f[key] === false){f[key] = value;}
        order.push(key);
    }
    let text = (...names) =>
    {
        for(let n of names){let v = f[n]; if(typeof v == "string" && v.trim() != "" && v != "Off"){return v.trim();}}
        return "";
    };
    let isTicked = (v) => v === true || (typeof v == "string" && v.trim() != "" && !/^(off|no|false|0)$/i.test(v.trim()));

    if(!text("charactername") && !text("str") && !text("classlevel"))
    {
        throw new Error("This PDF doesn't look like a filled-in 5e character sheet (it has no Character Name, class or ability score boxes).");
    }

    //Class & level: "Fighter 3 / Wizard 2", or "Fighter 5" (D&D Beyond: "Fighter 3 (Champion) / Wizard 2")
    let classLevel = text("classlevel", "classandlevel", "class");
    let classes = [];
    for(let part of classLevel.split(/[\/,]/))
    {
        let m = part.trim().match(/^(.*?)\s*(\d+)\s*(\(.*\))?\s*$/);
        if(m){classes.push({name: m[1].replace(/\(.*?\)/g, "").trim(), subclass: (m[3] ?? part.match(/\((.*?)\)/)?.[0] ?? "").replace(/[()]/g, "").trim(), level: parseInt(m[2])});}
        else if(part.trim()){classes.push({name: part.replace(/\(.*?\)/g, "").trim(), subclass: (part.match(/\((.*?)\)/)?.[1] ?? "").trim(), level: 0});}
    }
    let level = classes.reduce((s, c) => s + (c.level || 0), 0) || num(text("level", "lv"), 1);
    level = Math.max(1, Math.min(20, level));
    if(classes.length == 1 && !classes[0].level){classes[0].level = level;}
    let classText = classes.length == 1
        ? classes[0].name + (classes[0].subclass ? ` (${classes[0].subclass})` : "")
        : classes.map((c) => `${c.name}${c.subclass ? ` (${c.subclass})` : ""} ${c.level}`).join(" / ");

    let scores = {};
    for(let [short, ability] of Object.entries(ABILITY_SHORT)){scores[ability] = num(text(short, ability.toLowerCase(), `${short}score`), 10);}
    let prof = num(text("profbonus", "proficiencybonus"), Math.ceil(level / 4) + 1);

    //Proficiency marks: the official sheet's numbered checkboxes, or "<Skill>Prof" boxes (D&D Beyond: "P" / "E")
    let saves = {};
    let skills = {};
    let marked = false;
    for(let [n, what] of Object.entries(PDF_CHECKBOXES))
    {
        let v = f[`checkbox${n}`];
        if(v === undefined){continue;}
        marked = true;
        if(what.startsWith("save:")){saves[what.slice(5)] = isTicked(v);}
        else{skills[what] = isTicked(v) ? 1 : 0;}
    }
    for(let [key, v] of Object.entries(f))
    {
        let m = key.match(/^(.*?)prof$/);
        if(!m || key == "prof"){continue;}
        let base = m[1];
        let ability = ABILITY_SHORT[base] ?? ABILITY_SHORT[base.replace(/^st/, "")] ?? ABILITIES.find((a) => base == a.toLowerCase() || base == `st${a.toLowerCase()}`);
        if(ability){saves[ability] = isTicked(v); marked = true; continue;}
        let skill = SKILL_NAMES[base];
        if(skill){marked = true; skills[skill] = isTicked(v) ? (/^e/i.test(String(v).trim()) ? 2 : 1) : 0;}
    }

    //No marks (or a flattened sheet): work them out from the numbers written next to each one
    let pdfSkillValue = (id) =>
    {
        let names = {animalHandling: ["animal", "animalhandling"], slightOfHand: ["sleightofhand", "slightofhand"]}[id] ?? [id.toLowerCase()];
        return num(text(...names), null);
    };
    for(let ability of ABILITIES)
    {
        if(saves[ability] !== undefined && marked){continue;}
        let v = num(text(`st${ability.toLowerCase()}`, `${ability.slice(0, 3).toLowerCase()}save`), null);
        saves[ability] = v != null && v - mod(scores[ability]) >= prof;
    }
    for(let [id, ability] of Object.entries(SKILLS))
    {
        if(skills[id] !== undefined && marked){continue;}
        let v = pdfSkillValue(id);
        let over = v == null ? 0 : v - mod(scores[ability]);
        skills[id] = over >= prof * 2 ? 2 : over >= prof ? 1 : 0;
    }
    //An expertise mark the checkbox sheet can't show: the number says so
    for(let [id, ability] of Object.entries(SKILLS))
    {
        let v = pdfSkillValue(id);
        if(skills[id] == 1 && v != null && v - mod(scores[ability]) >= prof * 2){skills[id] = 2;}
    }

    //Hit dice: "5d10", "3d10 + 2d6", or D&D Beyond's "Fighter 3d10, Wizard 2d6"
    let hitDice = [];
    for(let m of text("hdtotal", "hitdicetotal", "hd").matchAll(/(\d+)\s*d\s*(\d+)/gi))
    {
        let row = hitDice.find((h) => h.die == `d${m[2]}`);
        if(row){row.count += parseInt(m[1]);} else{hitDice.push({die: `d${m[2]}`, count: parseInt(m[1])});}
    }
    let hd = text("hdtotal", "hitdicetotal").match(/^\s*d(\d+)\s*$/i);
    if(!hitDice.length && hd){hitDice.push({die: `d${hd[1]}`, count: level});}

    //Attacks: "Wpn Name", "Wpn1 AtkBonus", "Wpn1 Damage", "Wpn Name 2", "Wpn2 AtkBonus" ...
    let attacks = [];
    for(let i = 1; i <= 8; i++)
    {
        let name = text(i == 1 ? "wpnname" : `wpnname${i}`, `wpn${i}name`);
        if(!name){continue;}
        attacks.push({name, bonus: text(`wpn${i}atkbonus`), damage: text(`wpn${i}damage`)});
    }

    //Big text boxes; D&D Beyond splits some into several numbered boxes
    let joined = (prefix) => order.filter((k, i) => order.indexOf(k) == i && k.startsWith(prefix)).map((k) => text(k)).filter(Boolean).join("\n");
    let features = text("featuresandtraits") || joined("featurestraits") || joined("features");
    let additional = text("feattraits", "additionalfeaturesandtraits", "additionalfeaturestraits");
    let equipment = text("equipment") || joined("equipment");

    //Spells: the official sheet's "Spells 1014"... boxes, or D&D Beyond's "spellName0"... (levels looked up by name)
    let spells = [];
    let spellSeen = new Set();
    let prepared = {};
    for(let key of order)
    {
        let p = key.match(/^spellprepared(\d+)$/);
        if(p){prepared[p[1]] = text(key);}
    }
    for(let key of order)
    {
        let m = key.match(/^spells(\d{4,})$/) ?? key.match(/^spellname(\d+)$/);
        if(!m){continue;}
        let name = clean(text(key)).replace(/\s*\[.*?\]\s*/g, "").replace(/\s*\(.*?\)\s*$/, "");
        if(!name || /^=+.*=+$/.test(name) || spellSeen.has(name.toLowerCase())){continue;}
        spellSeen.add(name.toLowerCase());
        let mark = prepared[m[1]] ?? "";
        spells.push({name, level: null, prepared: /^[pa✓x•●]/i.test(mark)});
    }

    let slots = {};
    for(let key of order)
    {
        let m = key.match(/^slotstotal(\d+)$/);
        if(!m){continue;}
        let n = parseInt(m[1]);
        let level = n >= 19 ? n - 18 : n; //The official sheet numbers them 19 (1st level) to 27 (9th)
        if(level >= 1 && level <= 9 && num(text(key), 0)){slots[level] = num(text(key), 0);}
    }

    let abilityText = text("spellcastingability2", "spellcastingability").toLowerCase();
    let spellAbility = ABILITIES.find((a) => abilityText.startsWith(a.slice(0, 3).toLowerCase())) ?? "";

    let looks = richLines([["Age", text("age")], ["Height", text("height")], ["Weight", text("weight")], ["Eyes", text("eyes")], ["Skin", text("skin")], ["Hair", text("hair")]]);
    let factions = text("factionname");

    if(!marked){warnings.push("This PDF has no proficiency marks, so proficiencies were worked out from the bonuses written on it.");}

    return {
        source: "PDF",
        name: clean(text("charactername", "charactername2")),
        classText: clean(classText), race: clean(text("race", "species", "racesubrace")), level,
        background: clean(text("background")), alignment: clean(text("alignment")),
        scores, saves, skills,
        ac: num(text("ac", "armorclass"), null), speed: num(text("speed"), null),
        initiative: num(text("initiative", "init"), null),
        maxHp: num(text("hpmax", "maxhp", "hitpointmaximum"), null),
        hitDice, attacks,
        coins: {cp: text("cp"), sp: text("sp"), ep: text("ep"), gp: text("gp"), pp: text("pp")},
        profAndLang: textToRich(text("proficiencieslang", "proficienciesandlanguages", "otherproficienciesandlanguages") || joined("proficiencieslang")),
        equipment: textToRich(equipment),
        features: textToRich(features),
        additional: textToRich(additional),
        personality: text("personalitytraits"), ideals: text("ideals"), bonds: text("bonds"), flaws: text("flaws"),
        appearance: looks + textToRich(text("appearance", "characterappearance")),
        backstory: textToRich(text("backstory", "characterbackstory")),
        allies: textToRich([text("allies", "alliesandorganizations"), factions ? `Faction: ${factions}` : ""].filter(Boolean).join("\n")),
        treasure: textToRich(text("treasure")),
        spellClass: clean(text("spellcastingclass2", "spellcastingclass")),
        spellAbility, spells, slots, warnings,
        profBonus: prof
    };
}

/* ------------------------------------------------------------------------------------ *
 *  Roll20's printed sheet (Ctrl+P on a Roll20 character, saved with "Save as PDF")     *
 *  The D&D 2024 sheet on Roll20 Characters. It has no form fields: everything is read  *
 *  from where the text sits on the page, next to the sheet's own labels.               *
 * ------------------------------------------------------------------------------------ */

/**
 * True if a PDF's text looks like Roll20's printed 2024 character sheet.
 *   pages  [{width, height, items: [{s, x, y, w, h}]}]  (y measured down from the top)
 */
export function isRoll20Print(pages, title = "")
{
    let first = pages[0]?.items ?? [];
    let has = (text) => first.some((i) => i.s.trim() == text);
    return /roll20/i.test(title) || (has("HEROIC INSPIRATION") && has("WEAPONS & DAMAGE CANTRIPS") && has("PROFICIENCY BONUS"));
}

/** Text items -> lines: items within 2.5pt of the same height on the page, left to right, joined as written. */
function printLines(items)
{
    let sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
    let lines = [];
    for(let item of sorted)
    {
        let line = lines.find((l) => Math.abs(l.y - item.y) <= 2.5);
        if(!line){line = {y: item.y, items: []}; lines.push(line);}
        line.items.push(item);
    }
    for(let line of lines)
    {
        line.items.sort((a, b) => a.x - b.x);
        let text = "";
        let end = null;
        for(let i of line.items)
        {
            if(end !== null && i.x - end > 1.2 && !/\s$/.test(text) && !/^\s/.test(i.s)){text += " ";}
            text += i.s;
            end = i.x + (i.w || 0);
        }
        line.text = text.replace(/\s+/g, " ").trim();
        line.x = line.items[0].x;
        line.h = Math.max(...line.items.filter((i) => i.s.trim()).map((i) => i.h), 0);
    }
    return lines.filter((l) => l.text != "").sort((a, b) => a.y - b.y);
}

/** Lines of text as paragraphs: a bigger gap than usual between lines starts a new one. */
function printParagraphs(lines)
{
    let out = [];
    let last = null;
    for(let l of lines)
    {
        if(last && l.y - last.y > Math.max(l.h, 7) * 1.8){out.push("");}
        out.push(l.text);
        last = l;
    }
    return out.join("\n").replace(/([^\n])\n(?=[^\n])/g, "$1 ").replace(/\n\n/g, "\n").replace(/ ([,.;:)])/g, "$1").trim();
}

/** "+5", "−1", "-1" -> number (null if it isn't one). */
function signed(text)
{
    let m = String(text ?? "").replace(/[−–]/g, "-").replace(/\s/g, "").match(/^([+-]?\d+)$/);
    return m ? parseInt(m[1]) : null;
}

/** Roll20's printed sheet -> sheet data. */
export function fromRoll20Print(pages, title = "")
{
    let warnings = [];
    let p1 = pages[0].items;
    let all = pages.flatMap((p, n) => p.items.map((i) => ({...i, page: n})));
    let label = (items, text, from = 0) => items.filter((i) => i.s.trim() == text)[from] ?? null;
    let near = (items, test) => items.filter((i) => i.s.trim() != "" && test(i));

    /** The text just above a label (the sheet writes values over their labels). */
    let above = (items, lab, {maxUp = 22, left = 12, right = 120} = {}) =>
    {
        if(!lab){return "";}
        let found = near(items, (i) => i != lab && i.y < lab.y - 3 && i.y > lab.y - maxUp && i.x >= lab.x - left && i.x <= lab.x + right);
        if(!found.length){return "";}
        let row = Math.max(...found.map((i) => i.y));
        return printLines(found.filter((i) => Math.abs(i.y - row) <= 2.5))[0]?.text ?? "";
    };
    /** The text just below a label (boxes with the label on top). */
    let below = (items, lab, {maxDown = 40, width = 60} = {}) =>
    {
        if(!lab){return "";}
        let centre = lab.x + (lab.w || 0) / 2;
        let found = near(items, (i) => i != lab && i.y > lab.y + 3 && i.y < lab.y + maxDown && Math.abs(i.x + (i.w || 0) / 2 - centre) < width);
        if(!found.length){return "";}
        let row = Math.min(...found.map((i) => i.y));
        return printLines(found.filter((i) => Math.abs(i.y - row) <= 2.5))[0]?.text ?? "";
    };
    /** The text to the right of a label on the same line. */
    let after = (items, lab, width = 300) =>
    {
        if(!lab){return "";}
        let found = near(items, (i) => i != lab && Math.abs(i.y - lab.y) <= 2.5 && i.x > lab.x + (lab.w || 0) && i.x < lab.x + width);
        return printLines(found)[0]?.text ?? "";
    };
    /** Every line between one heading and the next, in a column. */
    let block = (items, start, stops, xmin, xmax) =>
    {
        if(!start){return [];}
        let end = Math.min(...stops.filter((s) => s && s.y > start.y).map((s) => s.y), Infinity);
        return printLines(near(items, (i) => i.y > start.y + 3 && i.y < end - 3 && i.x >= xmin && i.x < xmax));
    };

    //Who they are: values written over NAME, CLASS, SPECIES ...
    let name = above(p1, label(p1, "NAME"), {left: 15, right: 200});
    let fromTitle = String(title).split("|")[0].trim();
    if(fromTitle && fromTitle.toLowerCase() == name.toLowerCase()){name = fromTitle;} //The sheet shows it in capitals; the page title doesn't
    let classLine = above(p1, label(p1, "CLASS"), {right: 110});
    let subclass = above(p1, label(p1, "SUBCLASS"), {right: 110});
    let species = above(p1, label(p1, "SPECIES"), {right: 110});
    let background = above(p1, label(p1, "BACKGROUND"), {right: 110});

    let classes = [];
    for(let part of classLine.split(/[\/,]/))
    {
        let m = part.trim().match(/^(.*?)\s*(\d+)$/);
        if(m){classes.push({name: m[1].trim(), level: parseInt(m[2]), subclass: ""});}
        else if(part.trim()){classes.push({name: part.trim(), level: 0, subclass: ""});}
    }
    if(classes[0] && subclass){classes[0].subclass = subclass;}
    let level = classes.reduce((s, c) => s + (c.level || 0), 0) || num(above(p1, label(p1, "LEVEL"), {left: 15, right: 30}), 1);
    level = Math.max(1, Math.min(20, level));
    if(classes.length == 1 && !classes[0].level){classes[0].level = level;}
    let classText = classes.length == 1
        ? classes[0].name + (classes[0].subclass ? ` (${classes[0].subclass})` : "")
        : classes.map((c) => `${c.name}${c.subclass ? ` (${c.subclass})` : ""} ${c.level}`).join(" / ");

    //Armour Class: the number between ARMOR CLASS and SHIELD
    let armor = label(p1, "ARMOR");
    let acItem = armor ? near(p1, (i) => i.y > armor.y + 10 && i.y < armor.y + 40 && Math.abs(i.x - armor.x) < 25 && /^\d+$/.test(i.s.trim())).sort((a, b) => b.h - a.h)[0] : null;

    //Hit points: the number over MAX in the Hit Points box; hit dice over MAX in the Hit Dice box
    let hpBox = label(p1, "HIT POINTS");
    let hdBox = label(p1, "HIT DICE");
    let maxes = p1.filter((i) => i.s.trim() == "MAX");
    let hpMax = maxes.find((m) => hpBox && m.x > hpBox.x - 15 && (!hdBox || m.x < hdBox.x - 5));
    let hdMax = maxes.find((m) => hdBox && m.x >= hdBox.x - 5);
    let hitDice = [];
    for(let m of above(p1, hdMax, {left: 15, right: 60}).matchAll(/(\d+)\s*d\s*(\d+)/gi))
    {
        let row = hitDice.find((h) => h.die == `d${m[2]}`);
        if(row){row.count += parseInt(m[1]);} else{hitDice.push({die: `d${m[2]}`, count: parseInt(m[1])});}
    }

    //Ability scores: the number over SCORE under each ability's heading
    let scores = {};
    let headings = {};
    for(let ability of ABILITIES)
    {
        let h = label(p1, ability.toUpperCase());
        headings[ability] = h;
        let score = h ? p1.filter((i) => i.s.trim() == "SCORE" && i.y > h.y && i.y < h.y + 80 && Math.abs(i.x - h.x) < 60).sort((a, b) => a.y - b.y)[0] : null;
        scores[ability] = num(above(p1, score, {left: 15, right: 25}), 10);
    }
    let prof = signed(below(p1, label(p1, "PROFICIENCY BONUS"), {maxDown: 60})) ?? Math.ceil(level / 4) + 1;

    //Saving throws and skills: the bonus to the left of each name. Proficiency is worked out from it
    //(the sheet's filled-in dots are drawn, not written)
    let bonusLeftOf = (lab) =>
    {
        let found = near(p1, (i) => Math.abs(i.y - lab.y) <= 2.5 && i.x < lab.x && i.x > lab.x - 30);
        return signed(printLines(found)[0]?.text);
    };
    let level2 = (bonus, ability) =>
    {
        if(bonus == null){return 0;}
        let over = bonus - mod(scores[ability]);
        return over >= prof * 2 ? 2 : over >= prof ? 1 : 0;
    };
    let saves = {};
    for(let st of p1.filter((i) => i.s.trim() == "Saving Throw"))
    {
        let owner = ABILITIES.filter((a) => headings[a] && headings[a].y < st.y && Math.abs(headings[a].x - st.x) < 45).sort((a, b) => headings[b].y - headings[a].y)[0];
        if(owner){saves[owner] = level2(bonusLeftOf(st), owner) >= 1;}
    }
    let skills = {};
    for(let item of p1)
    {
        let id = SKILL_NAMES[squash(item.s)];
        if(!id || skills[id] !== undefined || !SKILLS[id]){continue;}
        skills[id] = level2(bonusLeftOf(item), SKILLS[id]);
    }

    //Initiative, speed (written under their labels)
    let initiative = signed(below(p1, label(p1, "INITIATIVE")));
    let speed = num(below(p1, label(p1, "SPEED")), null);

    //Weapons & Damage Cantrips table: Name / Atk / Damage / Notes columns
    let attacks = [];
    let table = label(p1, "WEAPONS & DAMAGE CANTRIPS");
    if(table)
    {
        let head = near(p1, (i) => i.y > table.y && i.y < table.y + 25 && /^(NAME|ATK|DAMAGE|NOTES)$/.test(i.s.trim()));
        let col = (t) => head.find((i) => i.s.trim() == t)?.x;
        let [xName, xAtk, xDmg, xNotes] = [col("NAME"), col("ATK"), col("DAMAGE"), col("NOTES")];
        let stop = near(p1, (i) => i.y > table.y + 20 && i.x >= (xName ?? 0) - 10 && /^[A-Z][A-Z &]+$/.test(i.s.trim()) && i.s.trim().length > 4).sort((a, b) => a.y - b.y)[0];
        if(xName != null && xAtk != null && xDmg != null)
        {
            let rowsTop = Math.max(...head.map((i) => i.y));
            let cells = near(p1, (i) => i.y > rowsTop + 3 && i.y < (stop?.y ?? 9999) - 3 && i.x >= xName - 3);
            for(let line of printLines(cells))
            {
                let part = (from, to) => printLines(line.items.filter((i) => i.x >= from - 2 && i.x < to - 2))[0]?.text ?? "";
                let a = {name: part(xName, xAtk), bonus: part(xAtk, xDmg), damage: part(xDmg, xNotes ?? 9999)};
                if(a.name){attacks.push(a);}
            }
        }
    }

    //Weapon and tool training (armour training is shown with drawn diamonds, so it can't be read)
    let weapons = after(p1, label(p1, "WEAPONS"));
    let tools = after(p1, label(p1, "TOOLS"));

    //Page 2: spellcasting, the sidebar (appearance, backstory, languages, equipment, coins)
    let p2 = pages[1]?.items ?? [];
    let side = (pages[1]?.width ?? 612) * 0.68;
    let heads = ["APPEARANCE", "BACKSTORY & PERSONALITY", "ALIGNMENT", "PRONOUNS", "LANGUAGES", "EQUIPMENT", "MAGIC ITEM ATTUNEMENT", "COINS"].map((t) => p2.find((i) => i.s.trim() == t && i.x > side - 20) ?? null);
    let [hAppearance, hBackstory, hAlignment, , hLanguages, hEquipment] = heads;
    let sideBlock = (h) => block(p2, h, heads, side - 20, 9999);

    let appearance = printParagraphs(sideBlock(hAppearance));
    let backstoryLines = sideBlock(hBackstory);
    let backstory = printParagraphs(backstoryLines);
    let alignment = after(p2, hAlignment, 150);
    let languages = printParagraphs(sideBlock(hLanguages));
    let equipmentList = printParagraphs(sideBlock(hEquipment));

    let coins = {};
    for(let c of ["CP", "SP", "EP", "GP", "PP"])
    {
        let lab = p2.find((i) => i.s.trim() == c);
        if(lab){coins[c.toLowerCase()] = num(below(p2, lab, {maxDown: 30, width: 10}), 0);}
    }

    let castLabel = p2.find((i) => /^Spellcasting$/.test(i.s.trim()) && p2.some((j) => j.s.trim() == "Ability" && Math.abs(j.x - i.x) < 3 && j.y > i.y && j.y < i.y + 15));
    let castValue = castLabel ? printLines(near(p2, (i) => i.x < castLabel.x - 3 && Math.abs(i.y - (castLabel.y + 5)) < 9))[0]?.text ?? "" : "";
    let spellAbility = ABILITIES.find((a) => castValue.toLowerCase().startsWith(a.slice(0, 3).toLowerCase())) ?? "";

    //Spell slots: the Total column next to each level
    let slots = {};
    for(let total of p2.filter((i) => i.s.trim() == "Total"))
    {
        let levelHead = p2.find((i) => i.s.trim() == "Level" && Math.abs(i.y - total.y) < 3 && i.x < total.x && i.x > total.x - 45);
        if(!levelHead){continue;}
        for(let n of near(p2, (i) => /^[1-9]$/.test(i.s.trim()) && Math.abs(i.x - levelHead.x) < 12 && i.y > total.y && i.y < total.y + 60))
        {
            let value = num(printLines(near(p2, (i) => Math.abs(i.y - n.y) <= 3 && i.x >= total.x - 8 && i.x < total.x + 25))[0]?.text, 0);
            if(value){slots[parseInt(n.s)] = value;}
        }
    }

    //Spells: every "Cantrips & Prepared Spells" table (Lvl / Name columns)
    let spells = [];
    let spellSeen = new Set();
    for(let page of pages)
    {
        let items = page.items;
        for(let head of items.filter((i) => i.s.trim() == "CANTRIPS & PREPARED SPELLS"))
        {
            let lvl = items.find((i) => i.s.trim() == "LVL" && i.y > head.y && i.y < head.y + 40);
            let nameCol = lvl ? items.find((i) => i.s.trim() == "NAME" && Math.abs(i.y - lvl.y) < 3 && i.x > lvl.x) : null;
            let timeCol = nameCol ? items.find((i) => /^CASTING/.test(i.s.trim()) && Math.abs(i.y - lvl.y) < 3 && i.x > nameCol.x) : null;
            if(!nameCol){continue;}
            let rows = printLines(near(items, (i) => i.y > lvl.y + 10 && i.x >= lvl.x - 3 && i.x < (timeCol?.x ?? nameCol.x + 70) - 2));
            for(let row of rows)
            {
                let split = lvl.x + (nameCol.x - lvl.x) * 0.6; //Between the two headings (names start a little left of NAME)
                let lvlText = printLines(row.items.filter((i) => i.x < split))[0]?.text ?? "";
                let spell = clean(printLines(row.items.filter((i) => i.x >= split))[0]?.text ?? "");
                if(!spell || spellSeen.has(spell.toLowerCase())){continue;}
                spellSeen.add(spell.toLowerCase());
                let level = /^(c|cantrip|0)$/i.test(lvlText) ? 0 : num(lvlText, null);
                spells.push({name: spell, level: level != null && level >= 0 && level <= 9 ? level : null, prepared: true});
            }
        }
    }

    //Inventory pages: "Name  7 lbs  1" lines (Equipment and Possessions, two columns)
    let inventory = [];
    let invStart = pages.findIndex((p) => p.items.some((i) => i.s.trim() == "INVENTORY"));
    let featStart = pages.findIndex((p) => p.items.some((i) => i.s.trim() == "BACKSTORY, PERSONALITY & FEATURES"));
    if(invStart >= 0)
    {
        for(let n = invStart; n < (featStart > invStart ? featStart : pages.length); n++)
        {
            let mid = pages[n].width / 2;
            for(let half of [[0, mid], [mid, 9999]])
            {
                for(let line of printLines(pages[n].items.filter((i) => i.x >= half[0] && i.x < half[1])))
                {
                    let m = line.text.match(/^(.*?)\s+[\d.]+\s*lbs?\.?\s+(\d+)$/i);
                    if(m && m[1].trim()){inventory.push(`${m[1].trim()}${parseInt(m[2]) > 1 ? ` ×${m[2]}` : ""}`);}
                }
            }
        }
    }

    //Features pages: Class Features, Species Traits, Other Features (two columns of named entries)
    let entries = [];
    let fullBackstory = [];
    if(featStart >= 0)
    {
        let current = null; //The section still open from the last page
        for(let n = featStart; n < pages.length; n++)
        {
            let page = pages[n];
            let mid = page.width / 2;
            let sectionHeads = page.items.filter((i) => /^[A-Z][A-Z &,']{3,}$/.test(i.s.trim()) && i.x > page.width * 0.25 && i.x < page.width * 0.6 && i.h < 11);
            let bands = [];
            let top = page.items.find((i) => i.s.trim() == "BACKSTORY, PERSONALITY & FEATURES");
            let startY = top ? top.y + 5 : 0;
            for(let h of sectionHeads.sort((a, b) => a.y - b.y))
            {
                bands.push({name: current, from: startY, to: h.y});
                current = h.s.trim();
                startY = h.y;
            }
            bands.push({name: current, from: startY, to: 9999}); //The last section carries on to the next page
            for(let band of bands)
            {
                if(!band.name){continue;}
                let inBand = page.items.filter((i) => i.y > band.from + 3 && i.y < band.to - 3);
                if(band.name == "BACKSTORY & PERSONALITY") //The whole backstory (the sidebar on page 2 is cut short)
                {
                    let stop = inBand.find((i) => /^(Alignment|Pronouns)$/i.test(i.s.trim()));
                    if(stop && !alignment){alignment = after(page.items, inBand.find((i) => /^Alignment$/i.test(i.s.trim())), 250);}
                    fullBackstory.push(...printLines(inBand.filter((i) => !stop || i.y < stop.y - 3)));
                    continue;
                }
                let heights = {};
                for(let i of inBand){if(i.s.trim()){heights[Math.round(i.h)] = (heights[Math.round(i.h)] ?? 0) + i.s.length;}} //Body text is the size with the most writing
                let bodyH = parseInt(Object.entries(heights).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 7);
                for(let half of [[0, mid], [mid, 9999]])
                {
                    let entry = null;
                    for(let line of printLines(inBand.filter((i) => i.x >= half[0] && i.x < half[1])))
                    {
                        if(line.h > bodyH + 0.4)
                        {
                            entry = {name: line.text, lines: []};
                            entries.push(entry);
                        }
                        else if(entry){entry.lines.push(line);}
                        else if(entries.length){entries[entries.length - 1].lines.push(line);} //Continued from the last column or page
                    }
                }
            }
        }
    }
    //The full backstory: its own headings (in capitals) become headings here
    if(fullBackstory.length)
    {
        let parts = [];
        let part = {name: "", lines: []};
        for(let line of fullBackstory)
        {
            if(/^[A-Z0-9][A-Z0-9 '’&,.:!?()-]{2,}$/.test(line.text) && /[A-Z]{3}/.test(line.text))
            {
                part = {name: line.text.toLowerCase().replace(/(^|[\s(-])([a-z])/g, (m, a, b) => a + b.toUpperCase()), lines: []};
                parts.push(part);
            }
            else
            {
                if(!parts.includes(part)){parts.push(part);}
                part.lines.push(line);
            }
        }
        backstory = parts.map((x) => (x.name ? `<h5>${escapeHtml(x.name)}</h5>` : "") + textToRich(printParagraphs(x.lines))).join("");
    }
    else{backstory = textToRich(backstory);}
    if(/…$/.test(appearance.trim())){warnings.push("Roll20 cut the Appearance text short in the printout (it ends with \"…\"), so check it after importing.");}

    let features = richEntries(entries.filter((e) => e.lines.length).map((e) => ({name: e.name, text: printParagraphs(e.lines)})));
    if(featStart < 0){warnings.push("The features pages weren't in this PDF, so Features & Traits is only the list from page 1.");}
    let featureList = !entries.length ? [label(p1, "CLASS FEATURES"), label(p1, "SPECIES TRAITS"), label(p1, "FEATS")].filter(Boolean)
        .map((h) => printParagraphs(printLines(near(p1, (i) => i.y > h.y + 3 && i.y < h.y + 200 && Math.abs(i.x - h.x) < 140)))).join("\n").replace(/\s*◆\s*/g, "\n") : "";

    warnings.push("Roll20's printed sheet shows proficiency as drawn dots, so proficiencies were worked out from the bonuses. Armor training isn't imported.");

    return {
        source: "Roll20 (printed sheet)",
        name: clean(name),
        classText: clean(classText), race: clean(species), level,
        background: clean(background), alignment: clean(alignment),
        scores, saves, skills,
        ac: acItem ? parseInt(acItem.s) : null, speed, initiative,
        maxHp: num(above(p1, hpMax, {left: 15, right: 40}), null),
        hitDice, attacks, coins,
        profAndLang: richLines([["Languages", languages], ["Weapons", weapons], ["Tools", tools]]),
        equipment: richList(inventory.length ? inventory : equipmentList.split(/\s*,\s*/)),
        features: features || textToRich(featureList),
        additional: "",
        personality: "", ideals: "", bonds: "", flaws: "",
        appearance: textToRich(appearance),
        backstory,
        allies: "", treasure: "",
        spellClass: spellAbility ? (classes[0]?.name ?? "") : "",
        spellAbility, spells, slots, warnings,
        profBonus: prof
    };
}

/* ------------------------------------------------------------------------------------ *
 *  Into this site's sheet                                                              *
 * ------------------------------------------------------------------------------------ */

/** Sheet fields that hold what's being played right now: an import never changes these. */
export const PLAY_STATE = ["currentHp", "tempHp", "inspiration", "success1", "success2", "success3", "fail1", "fail2", "fail3", "infusion", "InfusedRate"];

/**
 * The new stats for a character from imported sheet data.
 *   character   the character as saved (playerChar/<key>), or a blank one for a new character
 *   data        sheet data from one of the readers above
 *   spellLevel  (name) -> level 0-9, or null if unknown: for spells whose level the source didn't say
 * Returns {stats, charName, changes: [[label, before, after]], unplaced: [spell names that didn't fit or weren't found]}.
 */
export function buildStats(character, data, spellLevel = () => null)
{
    let old = character?.stats ?? {};
    let bonus = character?.skillBonus ?? {};
    let s = {...old};
    let warnings = [...(data.warnings ?? [])];

    let setText = (id, value) => {if(value !== undefined && value !== null){s[id] = String(value);}};
    let setLine = (id, value) => {if(value !== undefined && value !== null){s[id] = clean(String(value).replace(/\n+/g, " "));}};

    //Who they are
    setText("class", data.classText ?? "");
    setText("race", data.race ?? "");
    setText("background", data.background ?? "");
    setText("alignment", data.alignment ?? "");
    let level = Math.max(1, Math.min(20, parseInt(data.level) || 1));
    s.lv = String(level);

    //Ability scores, before the skill tree's bonuses (added below, the way the tree adds them)
    for(let ability of ABILITIES){s[`${ability}-ext`] = String(data.scores?.[ability] ?? 10);}

    //Proficiencies: every mark is replaced by the import's
    for(let ability of ABILITIES)
    {
        s[`${ability}Save-btn`] = !!data.saves?.[ability];
        delete s[`${ability}Save-expertise`];
    }
    for(let id of Object.keys(SKILLS))
    {
        let p = data.skills?.[id] ?? 0;
        s[`${id}-btn`] = p >= 1;
        if(p >= 2){s[`${id}-expertise`] = true;} else{delete s[`${id}-expertise`];}
    }

    //Combat numbers (the skill tree's bonus is added after)
    //(Initiative follows Dexterity: if the tree raises Dexterity, initiative goes up with it)
    let rawDex = mod(s["Dexterity-ext"]);
    let dexMod = mod((parseInt(s["Dexterity-ext"]) || 10) + (parseInt(bonus["Dexterity-ext"]) || 0));
    if(data.ac != null){s.AC = String(data.ac);}
    if(data.speed != null){s.Speed = String(data.speed);}
    s.Initiative = plus((data.initiative != null ? data.initiative : rawDex) + dexMod - rawDex);
    if(data.maxHp != null){s.maxHp = String(Math.max(1, data.maxHp));}

    //Skill tree bonuses on top, then every worked-out number (modifiers, saves, skills, proficiency, spell DC)
    let diff = {};
    for(let key of ["Strength-ext", "Dexterity-ext", "Constitution-ext", "Intelligence-ext", "Wisdom-ext", "Charisma-ext", "AC", "maxHp", "Speed", "Initiative"])
    {
        if(parseInt(bonus[key])){diff[key] = parseInt(bonus[key]);}
    }
    if(data.spellAbility){s.spellAbility = data.spellAbility;}
    recalculate(s, diff, parseInt(bonus.proficiency) || 0);
    s.passivePerception = String(10 + (parseInt(s.perception) || 0));

    //Hit dice: one row per die size; dice already spent stay spent
    let oldRows = Array.isArray(old.multiclassHitDice) ? old.multiclassHitDice : [];
    let rows = (data.hitDice ?? []).filter((h) => h.count > 0).map((h) =>
    {
        let had = oldRows.find((r) => r.dieSize == h.die);
        let spent = had ? Math.max(0, (parseInt(had.totalCount) || 0) - (parseInt(had.currentCount) || 0)) : 0;
        return {totalCount: h.count, dieSize: h.die, currentCount: Math.max(0, h.count - spent)};
    });
    let counted = rows.reduce((sum, r) => sum + r.totalCount, 0);
    if(rows.length == 0){rows = [{totalCount: level, dieSize: oldRows[0]?.dieSize ?? "d8", currentCount: level}];}
    else if(counted != level){rows[0].totalCount = Math.max(1, rows[0].totalCount + level - counted); rows[0].currentCount = Math.min(rows[0].currentCount, rows[0].totalCount);}
    s.multiclassHitDice = rows;
    s.totalHitDice = rows[0].dieSize;
    s.currentHitDice = String(Math.min(level, parseInt(old.currentHitDice ?? level) || level));

    //Attacks: three rows on the sheet; the rest go in Additional Features
    let attacks = data.attacks ?? [];
    for(let i = 1; i <= 3; i++)
    {
        let a = attacks[i - 1];
        s[`actionName${i}`] = clean(a?.name ?? "");
        s[`actionBonus${i}`] = clean(a?.bonus ?? "");
        s[`actionDamage${i}`] = clean(a?.damage ?? "");
    }
    let moreAttacks = attacks.slice(3);

    //Coins
    let coinIds = {cp: "copperP", sp: "silverP", ep: "electrumP", gp: "goldP", pp: "platinumP"};
    for(let [k, id] of Object.entries(coinIds)){s[id] = String(num(data.coins?.[k], 0));}

    //Personality (one-line boxes)
    setLine("personalityTraits", data.personality ?? "");
    setLine("ideals", data.ideals ?? "");
    setLine("bonds", data.bonds ?? "");
    setLine("flaws", data.flaws ?? "");

    //Spells: every box is cleared, then filled level by level (prepared = the box's tick)
    for(let [level, count] of Object.entries(SPELL_BOXES))
    {
        for(let i = 1; i <= count; i++)
        {
            if(level == 0){s[`can-${i}`] = "";}
            else{s[`lvl${level}-${i}`] = ""; s[`lvl${level}-${i}-btn`] = false;}
        }
    }
    let unplaced = [];
    let notFound = [];
    let filled = {};
    for(let spell of data.spells ?? [])
    {
        let level = spell.level ?? spellLevel(spell.name);
        if(level === null || level === undefined || isNaN(parseInt(level))){notFound.push(spell.name); continue;}
        level = parseInt(level);
        let i = (filled[level] ?? 0) + 1;
        if(i > SPELL_BOXES[level]){unplaced.push(spell.name); continue;}
        filled[level] = i;
        if(level == 0){s[`can-${i}`] = spell.name;}
        else{s[`lvl${level}-${i}`] = spell.name; s[`lvl${level}-${i}-btn`] = !!spell.prepared;}
    }
    for(let level = 1; level <= 9; level++){s[`level${level}-slot`] = String(data.slots?.[level] ?? 0);}
    if(data.spellClass !== undefined){s.spellClass = clean(data.spellClass);}

    //Big boxes
    s.profAndLang = data.profAndLang ?? "";
    s.equipment = data.equipment ?? "";
    s.feats = data.features ?? "";
    s.apperance = data.appearance ?? "";
    s.characterBackstory = data.backstory ?? "";
    s.ally1 = data.allies ?? "";
    s.treasure = data.treasure ?? "";
    let extra = data.additional ?? "";
    if(moreAttacks.length){extra += `<h5>More attacks</h5>` + richList(moreAttacks.map((a) => `${a.name}: ${a.bonus} to hit, ${a.damage}`));}
    if(unplaced.length || notFound.length)
    {
        extra += `<h5>Spells that aren't in the spell boxes</h5>` + richList([...unplaced, ...notFound]);
    }
    s["additionalFeat&Traits"] = extra;

    //What's being played right now stays as it was
    for(let id of PLAY_STATE){if(old[id] !== undefined){s[id] = old[id];}}
    for(let [key, value] of Object.entries(old)){if(/^level\d-cb-\d+$/.test(key)){s[key] = value;}}

    //Current HP stays too, but never above the new maximum; a new character starts full
    let maxHp = parseInt(s.maxHp) || 0;
    if(old.currentHp === undefined || String(old.currentHp).trim() === ""){s.currentHp = String(maxHp);}
    else if(maxHp && (parseInt(old.currentHp) || 0) > maxHp){s.currentHp = String(maxHp);}

    if(unplaced.length){warnings.push(`${unplaced.length} spell${unplaced.length == 1 ? "" : "s"} didn't fit in the spell boxes (listed in Additional Features & Traits): ${unplaced.join(", ")}.`);}
    if(notFound.length){warnings.push(`Couldn't find which level ${notFound.length == 1 ? "this spell is" : "these spells are"}, so ${notFound.length == 1 ? "it's" : "they're"} listed in Additional Features & Traits: ${notFound.join(", ")}.`);}
    if(moreAttacks.length){warnings.push(`Only three attacks fit on the sheet; the other ${moreAttacks.length} are in Additional Features & Traits.`);}

    //A summary of what changes, for the preview
    let changes = [];
    let compare = (label, ids, skipBlank = false) =>
    {
        let shown = (st) =>
        {
            let values = ids.map((id) => String(st[id] ?? "").trim());
            if(values.every((v) => v == "")){return "";}
            return (skipBlank ? values.filter(Boolean) : values.map((v) => v || "?")).join(" / ");
        };
        changes.push([label, shown(old), shown(s)]);
    };
    compare("Class", ["class"]);
    compare("Race", ["race"]);
    compare("Level", ["lv"]);
    compare("Background", ["background"]);
    compare("Alignment", ["alignment"]);
    compare("Str / Dex / Con / Int / Wis / Cha", ABILITIES.map((a) => `${a}-ext`));
    compare("AC", ["AC"]);
    compare("Max HP", ["maxHp"]);
    compare("Speed", ["Speed"]);
    compare("Initiative", ["Initiative"]);
    let profList = (st) => [...ABILITIES.filter((a) => st[`${a}Save-btn`] === true).map((a) => `${a.slice(0, 3)} save`),
        ...Object.keys(SKILLS).filter((id) => st[`${id}-btn`] === true).map((id) => id.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()).replace("Slight", "Sleight") + (st[`${id}-expertise`] ? " (expertise)" : ""))].join(", ");
    changes.push(["Proficient in", profList(old), profList(s)]);
    let spellCount = (st) =>
    {
        let n = 0;
        for(let [level, count] of Object.entries(SPELL_BOXES)){for(let i = 1; i <= count; i++){if(String(st[level == 0 ? `can-${i}` : `lvl${level}-${i}`] ?? "").trim()){n++;}}}
        return n ? String(n) : "";
    };
    changes.push(["Spells", spellCount(old), spellCount(s)]);
    let slotText = (st) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((l) => parseInt(st[`level${l}-slot`]) || 0).join(" ").replace(/( 0)+$/, "").replace(/^0$/, "");
    changes.push(["Spell slots (1st–9th)", slotText(old), slotText(s)]);
    compare("Attacks", ["actionName1", "actionName2", "actionName3"], true);

    return {stats: s, charName: data.name, changes, warnings};
}

/** Reads a JSON file's text as D&D Beyond or Roll20 sheet data (throws if it's neither). */
export function fromJsonText(text)
{
    let json;
    try{json = JSON.parse(text);}
    catch(e){throw new Error("That file isn't valid JSON.");}

    if(json?.success === false){throw new Error(json.message ?? "D&D Beyond said this character couldn't be loaded.");}
    if(isDndBeyond(json)){return fromDndBeyond(json);}
    if(isRoll20(json)){return fromRoll20(json);}
    throw new Error("That JSON isn't a D&D Beyond character or a Roll20 character export.");
}

/* ------------------------------------------------------------------------------------ *
 *  Homemade sheets (a Google Docs / Word table printed to PDF)                          *
 *  No form fields and not Roll20's layout: the values are read next to the sheet's own *
 *  labels ("Character Name:", "AC: 13", "Hp: 36/36", "P Insight (Wis)" ...), column by *
 *  column, so a sheet laid out in boxes of its own can still be read.                  *
 * ------------------------------------------------------------------------------------ */

const CLASS_NAMES = ["Artificer", "Barbarian", "Bard", "Blood Hunter", "Cleric", "Druid", "Fighter", "Monk", "Paladin", "Ranger", "Rogue", "Sorcerer", "Warlock", "Witch", "Wizard"];
const SCORE_LABELS = {str: "Strength", strength: "Strength", dex: "Dexterity", dexterity: "Dexterity", con: "Constitution", constitution: "Constitution",
    int: "Intelligence", intelligence: "Intelligence", wis: "Wisdom", wisdom: "Wisdom", cha: "Charisma", char: "Charisma", charisma: "Charisma"};

/** True if a PDF's text looks like a character sheet with labels (and isn't one of the others). */
export function isLabelledSheet(pages)
{
    let text = (pages[0]?.items ?? []).map((i) => i.s).join(" ");
    return /character\s*name/i.test(text) && /saving\s*throws|skills/i.test(text) && /\b(str|strength)\b/i.test(text);
}

/** A page's columns: the text split where a gap at least 10pt wide runs down the whole page. */
function pageColumns(items)
{
    let bullet = (i) => /^[●•○◦▪■O]$/.test(i.s.trim()); //Bullets (and the spell page's "O" boxes) sit apart from their text
    let spans = items.filter((i) => i.s.trim() && !bullet(i)).map((i) => [i.x, i.x + (i.w || 0)]).sort((a, b) => a[0] - b[0]);
    let cuts = [];
    let reach = -Infinity;
    for(let [from, to] of spans)
    {
        if(reach > -Infinity && from - reach >= 10){cuts.push((from + reach) / 2);}
        reach = Math.max(reach, to);
    }
    let columns = Array.from({length: cuts.length + 1}, () => []);
    for(let i of items){columns[cuts.filter((c) => (bullet(i) ? i.x + 14 : i.x) >= c).length].push(i);} //A bullet goes with the text to its right
    return columns.filter((c) => c.some((i) => i.s.trim()));
}

/** Lines that wrapped inside a box joined back up: "Quarterstaf" + "f", "Magical" + "Bludgeo" + "ning". */
function joinWrapped(lines)
{
    let widest = Math.max(...lines.map((l) => l.items.reduce((w, i) => Math.max(w, i.x + (i.w || 0)), 0) - l.x), 1);
    let text = "";
    let last = null;
    for(let l of lines)
    {
        let width = l.items.reduce((w, i) => Math.max(w, i.x + (i.w || 0)), 0) - l.x;
        //A word broken across lines: the line before is one word filling the box, and this one starts in lower case
        let broken = last && !/\s/.test(last.text) && width >= 0 && (last.width ?? 0) >= widest * 0.8 && /^[a-z]/.test(l.text);
        text += (text && !broken ? " " : "") + l.text;
        last = {text: l.text, width};
    }
    return text.trim();
}

/** Bulleted text ("●" / "○" start a new item) as items; other lines carry on the item before. */
function bulletItems(lines)
{
    let items = [];
    for(let l of lines)
    {
        let t = l.text;
        if(/^[●•○◦▪■-]\s*/.test(t) || !items.length){items.push(t.replace(/^[●•○◦▪■-]\s*/, ""));}
        else{items[items.length - 1] += " " + t;}
    }
    return items.map((t) => t.replace(/\s+/g, " ").replace(/ ([,.;:)])/g, "$1").replace(/(\s*,)+\s*(?=,|$)/g, "").replace(/[,\s]+$/, "").trim()).filter((t) => t && !/^[A-Za-z .’']+:$/.test(t));
}

/** A homemade labelled sheet -> sheet data. */
export function fromLabelledSheet(pages, title = "")
{
    let warnings = [];
    let p1 = pages[0].items;
    let columns = pageColumns(p1).map((c) => printLines(c));
    let lines = columns.flat();
    let find = (re) => lines.find((l) => re.test(l.text));
    /** The value after "Label:" on its line, or the line(s) under it that belong to it. */
    let valueOf = (re, {more = 1} = {}) =>
    {
        let l = find(re);
        if(!l){return "";}
        let same = l.text.replace(re, "").replace(/^\s*:?\s*/, "").trim();
        if(same){return same;}
        let col = columns.find((c) => c.includes(l));
        let out = [];
        let prev = l;
        for(let next of col.slice(col.indexOf(l) + 1))
        {
            if(next.y - prev.y > Math.max(next.h, 8) * 2 || out.length >= more){break;}
            out.push(next.text);
            prev = next;
        }
        return out.join(" ");
    };

    let name = clean(valueOf(/^character\s*name\s*:?/i));

    //"Class, Race, and Lv: Way of Drunken Master / Monk,Thri-Kreen, lvl: 7"
    let who = valueOf(/^class.{0,20}(lv|level)\s*:?/i, {more: 3}) || valueOf(/^class\s*(&|and)?\s*level\s*:?/i, {more: 2});
    let level = num(who.match(/\b(?:lvl|lv|level)\.?\s*:?\s*(\d+)/i)?.[1], null);
    let rest = who.replace(/\b(?:lvl|lv|level)\.?\s*:?\s*\d+/i, "");
    let classes = [];
    for(let m of rest.matchAll(new RegExp(`\\b(${CLASS_NAMES.join("|")})\\b\\s*(\\d+)?`, "gi")))
    {
        classes.push({name: CLASS_NAMES.find((c) => c.toLowerCase() == m[1].toLowerCase()), level: m[2] ? parseInt(m[2]) : 0, at: m.index, end: m.index + m[0].length});
    }
    let race = clean(valueOf(/^(race|species)\s*:?/i));
    let classText = "";
    if(classes.length)
    {
        let parts = rest.split(",").map((p) => p.trim()).filter(Boolean);
        let classPart = parts.find((p) => classes.some((c) => new RegExp(`\\b${c.name}\\b`, "i").test(p))) ?? "";
        if(!race){race = clean(parts.find((p) => p != classPart && !/^\d+$/.test(p)) ?? "");}
        if(classes.length == 1)
        {
            let subclass = clean(classPart.replace(new RegExp(`\\b${classes[0].name}\\b\\s*\\d*`, "i"), "").replace(/[()]/g, ""));
            classText = classes[0].name + (subclass ? ` (${subclass})` : "");
            classes[0].level ||= level ?? 1;
        }
        else{classText = classes.map((c) => `${c.name} ${c.level || ""}`.trim()).join(" / ");}
    }
    else{classText = clean(rest.split(",")[0]);}
    level = Math.max(1, Math.min(20, level ?? (classes.reduce((s, c) => s + (c.level || 0), 0) || 1)));

    let [background = "", alignment = ""] = valueOf(/^background\s*(&|and)\s*alignment\s*:?/i, {more: 2}).split(",").map((p) => clean(p));
    background ||= clean(valueOf(/^background\s*:?/i));
    alignment ||= clean(valueOf(/^alignment\s*:?/i));

    //Ability scores: the number under each ability's label ("Str" / "12" / "+1")
    let scores = {};
    for(let lab of p1.filter((i) => SCORE_LABELS[i.s.trim().toLowerCase()]))
    {
        let ability = SCORE_LABELS[lab.s.trim().toLowerCase()];
        if(scores[ability] != null){continue;}
        let under = p1.filter((i) => /^\d{1,2}$/.test(i.s.trim()) && i.y > lab.y + 2 && i.y < lab.y + 22 && Math.abs(i.x - lab.x) < 15).sort((a, b) => a.y - b.y)[0];
        if(under){scores[ability] = parseInt(under.s);}
    }
    for(let a of ABILITIES){scores[a] ??= 10;}
    if(Object.keys(scores).length && Object.values(scores).every((s) => s == 10)){warnings.push("Couldn't find the ability scores on this sheet: check them.");}

    //Proficiency marks: "P Strength" / "O Constitution" (P = proficient, E = expertise, O = not)
    let saves = {};
    let skills = {};
    let entries = [];
    let markRe = /^([PEO✓✔●○xX])\s+([A-Za-z].*)$/;
    for(let item of p1)
    {
        let m = item.s.trim().match(markRe);
        if(!m){continue;}
        let entry = {mark: m[1], text: m[2]};
        let at = item;
        while(!/\)/.test(entry.text)) //"O Animal" / "Handling(Wis)": the next line at the same place carries on
        {
            let next = p1.find((i) => i != at && Math.abs(i.x - item.x) < 3 && i.y > at.y + 2 && i.y < at.y + 14 && i.s.trim() && !markRe.test(i.s.trim()));
            if(!next || next.s.trim().length > 25){break;}
            entry.text += " " + next.s.trim();
            at = next;
        }
        entries.push(entry);
    }
    for(let {mark, text} of entries)
    {
        let level = /^[PX✓✔●]$/i.test(mark) && mark != "x" ? 1 : /^E$/.test(mark) ? 2 : mark == "X" ? 1 : 0;
        let bare = text.replace(/\(.*?\)/g, "").trim();
        let ability = ABILITIES.find((a) => a.toLowerCase() == bare.toLowerCase());
        if(ability){saves[ability] = level > 0; continue;}
        let skill = SKILL_NAMES[squash(bare)];
        if(skill){skills[skill] = level;}
    }
    if(entries.length){for(let a of ABILITIES){saves[a] ??= false;}}
    if(!entries.length){warnings.push("Couldn't find proficiency marks (like \"P Insight\") on this sheet: check saving throws and skills.");}

    let prof = num(lines.map((l) => l.text.match(/^([+-]?\s*\d+)\s*proficiency/i)?.[1] ?? l.text.match(/proficiency(?:\s*bonus)?\s*:?\s*([+-]?\s*\d+)/i)?.[1]).find(Boolean)?.replace(/\s/g, ""), null);
    let ac = num(valueOf(/^(ac|armou?r\s*class)\s*:?/i), null);
    let initiative = signed(valueOf(/^initiative\s*:?/i).split(/\s/)[0]);
    let speedText = valueOf(/^speed\s*:?/i);
    let speed = num(speedText.match(/(\d+)\s*(ft|feet)?/i)?.[1], null);
    let hpText = valueOf(/^(hp|hit\s*points)\s*:?/i);
    let maxHp = num(hpText.match(/\d+\s*\/\s*(\d+)/)?.[1] ?? valueOf(/^(max\s*hp|hp\s*max(imum)?)\s*:?/i) ?? hpText, null);

    let hitDice = [];
    let hdText = (find(/^total\s*:?\s*\d+\s*d\s*\d+/i)?.text ?? valueOf(/^hit\s*dice\s*:?/i)).replace(/^total\s*:?/i, "");
    for(let m of hdText.matchAll(/(\d+)\s*d\s*(\d+)/gi))
    {
        let row = hitDice.find((h) => h.die == `d${m[2]}`);
        if(row){row.count += parseInt(m[1]);} else{hitDice.push({die: `d${m[2]}`, count: parseInt(m[1])});}
    }

    //Attacks: the table under Name / Atk Bonus / Damage, until Money (or the end of the column)
    let attacks = [];
    let nameHead = p1.find((i) => i.s.trim() == "Name");
    let damageHead = nameHead && p1.find((i) => /^damage/i.test(i.s.trim()) && Math.abs(i.y - nameHead.y) < 4);
    if(nameHead && damageHead)
    {
        let bonusHead = p1.find((i) => /^(atk|bonus|to hit)/i.test(i.s.trim()) && Math.abs(i.y - nameHead.y) < 4);
        let stop = p1.filter((i) => /^(money|equipment|coins)\s*:?$/i.test(i.s.trim()) && i.y > nameHead.y).sort((a, b) => a.y - b.y)[0]?.y ?? Infinity;
        let left = nameHead.x - 25, right = damageHead.x + 80;
        let cells = p1.filter((i) => i.s.trim() && i.y > nameHead.y + 14 && i.y < stop - 3 && i.x >= left && i.x < right && !/^bonus$/i.test(i.s.trim()));
        let column = (i) => i.x >= damageHead.x - 10 ? "damage" : bonusHead && i.x >= bonusHead.x - 10 ? "bonus" : "name";
        let rows = [];
        for(let i of [...cells].sort((a, b) => a.y - b.y))
        {
            let row = rows[rows.length - 1];
            if(!row || i.y - row.bottom > Math.max(i.h, 8) * 1.7){row = {bottom: i.y, items: []}; rows.push(row);}
            row.items.push(i);
            row.bottom = Math.max(row.bottom, i.y);
        }
        for(let row of rows)
        {
            let part = (which) => joinWrapped(printLines(row.items.filter((i) => column(i) == which)));
            let attack = {name: clean(part("name")), bonus: clean(part("bonus")), damage: clean(part("damage"))};
            if(attack.name){attacks.push(attack);}
        }
    }

    //Money: the value under each coin's label ("X" = none)
    let coins = {};
    for(let coin of ["cp", "sp", "ep", "gp", "pp"])
    {
        let lab = p1.find((i) => i.s.trim().toLowerCase() == coin);
        let under = lab && p1.filter((i) => i.s.trim() && i.y > lab.y + 3 && i.y < lab.y + 22 && Math.abs(i.x + (i.w || 0) / 2 - lab.x - (lab.w || 0) / 2) < 12)[0];
        let v = under?.s.trim() ?? "";
        coins[coin] = /^x$/i.test(v) ? "" : v;
    }

    //Boxes with a small label under what's written in them (Feats, Ideals, Bonds, Flaws...):
    //"Tavern Brawler," over "Feats". Written "Label: value" lines (Size: Small, Ki points: 7/7) go to Additional
    let extras = [];
    let feats = [];
    let traits = {};
    for(let col of columns)
    {
        let since = 0;
        col.forEach((l, n) =>
        {
            let box = l.text.match(/^(feats?|personality(\s*traits)?|ideals|bonds|flaws)$/i)?.[1]?.toLowerCase();
            if(!box){return;}
            let inside = col.slice(since, n).filter((x) => l.y - x.y < 60 && !/^(requires|prerequisite)s?:?$/i.test(x.text) && !/^[:.\s]*$/.test(x.text));
            since = n + 1;
            let plain = [];
            for(let x of inside)
            {
                if(/^[A-Za-z][\w ’']{0,30}:\s*\S/.test(x.text)){extras.push(x.text);}
                else{plain.push(x.text);}
            }
            let value = plain.join(" ").replace(/[,\s]+$/, "").trim();
            if(!value){return;}
            if(box.startsWith("feat")){feats.push(...value.split(/\s*,\s*/).filter(Boolean));}
            else{traits[box.startsWith("personality") ? "personality" : box] = value;}
        });
    }
    for(let l of lines)
    {
        if(/^(size|ki points?|sorcery points|darkvision|passive perception)\s*:/i.test(l.text) && !extras.includes(l.text)){extras.push(l.text);}
    }

    //Proficiencies and Languages: the lines under its heading, in its column
    let profAndLang = "";
    let profHead = find(/^(other\s*)?proficiencies\s*(&|and)\s*languages$/i);
    if(profHead)
    {
        let col = columns.find((c) => c.includes(profHead));
        profAndLang = richList(bulletItems(col.slice(col.indexOf(profHead) + 1)));
    }

    //Backstory: under its heading, up to the next heading in the column
    let backstory = "";
    let storyHead = find(/^(character\s*)?backstory$/i);
    if(storyHead)
    {
        let col = columns.find((c) => c.includes(storyHead));
        let body = [];
        for(let l of col.slice(col.indexOf(storyHead) + 1))
        {
            if(/^(features\s*(&|and)\s*traits|treasure|allies.*|appearance)$/i.test(l.text)){break;}
            body.push(l);
        }
        backstory = textToRich(printParagraphs(body));
    }

    //The later pages: the spell page (its own labels), and the rest by column, features in the
    //first column and equipment in the one headed Equipment
    let featureLines = [];
    let equipmentItems = [];
    let spells = [];
    let slots = {};
    let spellClass = "", spellAbility = "";
    for(let page of pages.slice(1))
    {
        let pageText = page.items.map((i) => i.s).join(" ");
        if(/spells?\s*descriptions?/i.test(pageText) && !/spellcasting\s*(class|ability)/i.test(pageText)){continue;} //Spell write-ups: the spells come from the site's list
        if(/spellcasting\s*(class|ability)/i.test(pageText) || /\b(lv\.?|level)\s*1\s*:/i.test(pageText))
        {
            let items = page.items.filter((i) => i.s.trim());
            let labelled = (re) => clean(items.map((i) => i.s.match(re)?.[1]).find((v) => v != null) ?? "");
            spellClass = labelled(/spellcasting\s*class\s*:?\s*(.*)$/i).replace(/^x+$/i, "");
            let abilityText = labelled(/spellcasting\s*ability\s*:?\s*(.*)$/i).toLowerCase();
            spellAbility = ABILITIES.find((a) => abilityText.startsWith(a.slice(0, 3).toLowerCase())) ?? "";
            //Each level's heading ("Cantrips:", "Lv. 1: 3/4"): its spells are the lines under it, in its column, up to the next heading
            let heads = items.map((i) => ({i, m: i.s.trim().match(/^(?:(cantrips)|(?:lv\.?|level)\s*(\d)\s*(?:st|nd|rd|th)?)\s*:?\s*(?:(\w+)\s*\/\s*(\w+))?/i)})).filter((h) => h.m);
            for(let {i: head, m} of heads)
            {
                let level = m[1] ? 0 : parseInt(m[2]);
                if(level && /^\d+$/.test(m[4] ?? "")){slots[level] = parseInt(m[4]);}
                let inColumn = (i) => i.x >= head.x - 6 && i.x < head.x + 150;
                let next = heads.filter((h) => h.i != head && inColumn(h.i) && h.i.y > head.y).sort((a, b) => a.i.y - b.i.y)[0]?.i.y ?? Infinity;
                for(let l of printLines(items.filter((i) => i != head && inColumn(i) && i.y > head.y + 3 && i.y < next - 3)))
                {
                    let spell = l.text.replace(/^[O●○•]\s*/, "").replace(/[._\s]+$/, "").replace(/^[._\s]+/, "").trim();
                    if(spell.length > 2 && /[a-z]/i.test(spell)){spells.push({name: clean(spell), level, prepared: false});}
                }
            }
            continue;
        }
        let cols = pageColumns(page.items).map((c) => printLines(c));
        cols.forEach((col, n) =>
        {
            let head = col.findIndex((l) => /^equipment$/i.test(l.text));
            if(head >= 0){equipmentItems.push(...bulletItems(col.slice(head + 1))); return;}
            if(n == 0){featureLines.push(...col);} //(Read together below, so a feature carried over to the next page stays whole)
        });
    }
    let featureItems = bulletItems(featureLines);
    //A spell list left as the blank template (no spells, no spellcasting class): no slots either
    if(!spells.length && !spellClass){slots = {};}

    //Darkvision and the like written under Money on the first page
    let money = find(/^money\s*:?$/i);
    if(money)
    {
        let col = columns.find((c) => c.includes(money));
        for(let l of col.slice(col.indexOf(money) + 1))
        {
            if(/^(cp|sp|ep|gp|pp|x|\d+)(\s+(cp|sp|ep|gp|pp|x|\d+))*$/i.test(l.text)){continue;}
            if(/^[●•]/.test(l.text) || l.text.length > 3){let t = l.text.replace(/^[●•]\s*/, ""); if(!extras.includes(t)){extras.push(t);}}
        }
    }

    if(!name && Object.values(scores).every((s) => s == 10)){throw new Error("This PDF doesn't look like a character sheet the importer can read.");}
    warnings.push("This sheet was read from its labels (it isn't a standard sheet): check the import before you save it.");

    let named = (t) => {let m = t.match(/^([^.:]{2,40}[.:])\s*(.*)$/); return m ? `<div><b>${escapeHtml(m[1])}</b> ${escapeHtml(m[2])}</div>` : `<div>${escapeHtml(t)}</div>`;};
    return {
        source: "PDF",
        name, classText: clean(classText), race, level, background, alignment,
        scores, saves, skills,
        ac, speed, initiative, maxHp, hitDice, attacks, coins,
        profAndLang,
        equipment: richList(equipmentItems.filter((t) => !/^(weapons|melee|ranged|armou?r|misc\.?|tools|clothes)\s*:?$/i.test(t))),
        features: featureItems.map(named).join(""),
        additional: [feats.length ? `<div><b>Feats:</b> ${escapeHtml(feats.join(", "))}</div>` : "", ...extras.map(named)].join(""),
        personality: traits["personality"] ?? "", ideals: traits["ideals"] ?? "", bonds: traits["bonds"] ?? "", flaws: traits["flaws"] ?? "",
        appearance: "", backstory, allies: "", treasure: "",
        spellClass, spellAbility, spells, slots, warnings,
        profBonus: prof ?? Math.ceil(level / 4) + 1
    };
}
