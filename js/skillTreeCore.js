/**
 * skillTreeCore.js — what a skill tree is, and the rules for using one. Shared by the
 * players' Skill Tree tab (skillTree.js) and the DM Site's Manage Skill Tree screen.
 * No database code here: functions take the data and return what to change.
 *
 * A tree (saved at skillTemplates/<id> for a template, campaigns/<id>/skillTree for the
 * copy a campaign uses):
 *   name        "Infused"
 *   width/height the drawing area, in tree units (the drawing scales to fit the screen)
 *   background  a colour
 *   meter       {name: "Infusion Rate", stat: "InfusedRate"}: a % that skills add to (optional)
 *   nodes/<id>  a skill: {x, y, r, icon, name, desc, effects, abilities, unique, start}
 *               effects:   {Strength: 1, ..., All: 1, meter: 15, AC, maxHp, Speed, Initiative, proficiency}
 *               abilities: {<key>: {tag, name}} existing abilities it adds to Favorites, or
 *                          {own: true} for a new ability made from the skill's own text
 *               unique:    true = name, text, effects and abilities differ per character
 *               start:     true = the free starting skill everyone has
 *               step:      true = only a step on the path (not listed with the abilities)
 *   links/<id>  {a, b}: a line between two skills. A skill can be unlocked once a skill it
 *               connects to is unlocked.
 * A campaign's copy also has:
 *   characters/<character>/<node id>  that character's version of a unique skill
 *   off/<character>                   true = this character has no skill tree
 *
 * Per character, in playerChar/<character>/:
 *   skillTree/<node id> = "active"    unlocked skills (as before)
 *   skillPoints                       extra points (from items), on top of one per level
 *   skillBonus/<stat>                 the bonuses the tree has already added to the sheet
 *   skillFavorites/<tag>/<name>       abilities the tree put in Favorites (removed on reset)
 */

export const ABILITIES = ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"];
/** Other sheet numbers a skill can raise: [stat id on the sheet, name shown]. */
export const STAT_EFFECTS = [["AC", "AC"], ["maxHp", "Max HP"], ["Speed", "Speed"], ["Initiative", "Initiative"], ["proficiency", "Proficiency"]];
/** Sheet boxes a skill's text can be copied into: [stat id, name shown]. */
export const SHEET_BOXES = [["equipment", "Equipment"], ["feats", "Features & Traits"], ["additionalFeat&Traits", "Additional Features & Traits"], ["treasure", "Treasure"], ["infusion", "Infusion & Other"]];
/** The skill pictures that come with the site (images/skillIcons/). Uploaded ones are links. */
export const BUILT_IN_ICONS = ["start", "strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma", "all", "paw", "upgrade"];

const SKILL_ABILITY = {"athletics": "Strength", "acrobatics": "Dexterity", "slightOfHand": "Dexterity", "stealth": "Dexterity", "arcana": "Intelligence", "history": "Intelligence", "investigation": "Intelligence", "nature": "Intelligence", "religion": "Intelligence", "animalHandling": "Wisdom", "insight": "Wisdom", "medicine": "Wisdom", "perception": "Wisdom", "survival": "Wisdom", "deception": "Charisma", "intimidation": "Charisma", "performance": "Charisma", "persuasion": "Charisma"};
const BAD_KEY = /[.#$\[\]\/]/g;

/** A safe database key from a name. */
export function keyFrom(text)
{
    return String(text ?? "").replace(BAD_KEY, "").trim();
}

/** A new random id for a skill or line. */
export function newId(prefix = "s")
{
    return prefix + Math.random().toString(36).slice(2, 9);
}

/** A new, nearly empty tree: just the Start skill in the middle. */
export function blankTree(name = "New tree")
{
    return {
        name, width: 1600, height: 900, background: "#4d4d45",
        meter: {name: "", stat: ""},
        nodes: {start: {x: 800, y: 450, r: 56, icon: "images/skillIcons/start.png", name: "Start", desc: "Everyone starts with this one.", start: true}},
        links: {},
    };
}

/** A copy of a tree without its per-character parts (for saving as a template). */
export function layoutOnly(tree)
{
    let copy = JSON.parse(JSON.stringify(tree ?? {}));
    delete copy.characters;
    delete copy.off;
    delete copy.templateFrom;
    return copy;
}

/** The +n text for a number. */
function plus(n)
{
    n = parseInt(n) || 0;
    return n >= 0 ? `+${n}` : `${n}`;
}

/** The first whole number in a sheet value ("30ft" -> 30, "+2" -> 2, "" -> 0). */
function firstNumber(value)
{
    let m = String(value ?? "").match(/-?\d+/);
    return m ? parseInt(m[0]) : 0;
}

/** True if a unique skill hasn't been written for this character yet. */
export function isBlank(node)
{
    return !!node?.unique && !String(node.name ?? "").trim();
}

/**
 * A skill as one character sees it: for a unique skill, the character's own name, text,
 * effects and abilities (empty until the DM writes them); the place and picture are shared.
 */
export function resolveNode(tree, id, character)
{
    let node = tree?.nodes?.[id];
    if(!node){return null;}
    if(!node.unique){return {...node, id, effects: node.effects ?? {}, abilities: node.abilities ?? {}};}
    let own = tree.characters?.[character]?.[id] ?? {};
    return {...node, id, label: node.name ?? "", name: own.name ?? "", desc: own.desc ?? "", effects: own.effects ?? {}, abilities: own.abilities ?? {}};
}

/** The ids of the start skills (always unlocked, free). */
export function startIds(tree)
{
    return Object.keys(tree?.nodes ?? {}).filter((id) => tree.nodes[id].start);
}

/** Every unlocked skill that still exists, start skills included. */
export function unlockedSet(tree, saved)
{
    let set = new Set(startIds(tree));
    for(let [id, value] of Object.entries(saved ?? {})){if(value && tree?.nodes?.[id]){set.add(id);}}
    return set;
}

/** Points: one per level plus extra points; start skills are free. */
export function pointInfo(tree, unlocked, level, extra)
{
    let total = Math.max(0, (parseInt(level) || 0) + (parseInt(extra) || 0));
    let spent = [...unlocked].filter((id) => !tree.nodes[id]?.start).length;
    return {total, spent, left: total - spent};
}

/** The skills joined to `id` by a line. */
export function neighbours(tree, id)
{
    let out = [];
    for(let link of Object.values(tree?.links ?? {}))
    {
        if(link.a == id){out.push(link.b);}
        else if(link.b == id){out.push(link.a);}
    }
    return out.filter((other) => tree.nodes?.[other]);
}

/**
 * Why a character can't unlock a skill right now, or "" if they can.
 */
export function unlockProblem(tree, id, character, unlocked, points)
{
    let node = resolveNode(tree, id, character);
    if(!node){return "That skill isn't on the tree any more.";}
    if(unlocked.has(id)){return "Already unlocked.";}
    if(isBlank(node)){return "Your DM hasn't written this skill for you yet.";}
    if(!neighbours(tree, id).some((other) => unlocked.has(other))){return "Unlock a skill joined to this one first.";}
    if(points.left <= 0){return "No skill points left. You get one each level.";}
    return "";
}

/**
 * What a character's unlocked skills add up to:
 *   fields    {sheet stat id: total} for ability scores (as "Strength-ext"), AC, Speed...,
 *             and the meter's stat
 *   abilities {"tag/name": {tag, name, description?}} to have in Favorites
 *   skills    the resolved skills, for the summary
 */
export function bonusTotals(tree, character, unlocked)
{
    let fields = {};
    let abilities = {};
    let skills = [];
    let add = (key, n) => {n = parseInt(n) || 0; if(n){fields[key] = (fields[key] ?? 0) + n;}};
    let tag = keyFrom(tree?.abilityTag || tree?.name || "Skill Tree") || "Skill Tree";

    for(let id of unlocked)
    {
        let node = resolveNode(tree, id, character);
        if(!node || isBlank(node)){continue;}
        skills.push(node);
        let e = node.effects ?? {};
        for(let ability of ABILITIES){add(`${ability}-ext`, (parseInt(e[ability]) || 0) + (parseInt(e.All) || 0));}
        for(let [stat] of STAT_EFFECTS){add(stat, e[stat]);}
        if(tree.meter?.stat){add(tree.meter.stat, e.meter);}

        for(let link of Object.values(node.abilities ?? {}))
        {
            if(link?.own)
            {
                let name = keyFrom(node.name);
                if(name){abilities[`${tag}/${name}`] = {tag, name, description: node.desc ?? ""};}
            }
            else if(link?.tag && link?.name){abilities[`${keyFrom(link.tag)}/${keyFrom(link.name)}`] = {tag: keyFrom(link.tag), name: keyFrom(link.name)};}
        }
    }

    return {fields, abilities, skills};
}

/**
 * The sheet after adding `diff` ({stat id: amount}) to it, with everything worked out from
 * those numbers redone the way the sheet does it: ability modifiers, saving throws, skills,
 * spell attack and DC. `proficiencyBonus` is the tree's total proficiency bonus (the sheet
 * works proficiency out from level and adds this). Returns only the values that changed.
 */
export function sheetChanges(stats, diff, proficiencyBonus = 0)
{
    let s = {...(stats ?? {})};

    for(let [key, amount] of Object.entries(diff ?? {}))
    {
        amount = parseInt(amount) || 0;
        if(!amount){continue;}
        let now = s[key];

        if(key.endsWith("-ext") || key == "maxHp" || key == "AC"){s[key] = String(firstNumber(now) + amount);}
        else if(key == "Initiative"){s[key] = plus(firstNumber(now) + amount);}
        else if(key == "proficiency"){continue;} //Worked out below from level
        else if(typeof now == "string" && /-?\d+/.test(now)){s[key] = now.replace(/-?\d+/, (n) => String(parseInt(n) + amount));} //"30(40)" -> "35(40)", keeps the rest
        else{s[key] = String(firstNumber(now) + amount);}
    }

    //Proficiency as the sheet shows it: from level, plus the tree's bonus
    if(s.lv !== undefined && s.lv !== "")
    {
        let prof = plus(Math.ceil((parseInt(s.lv) || 1) / 4) + 1 + (parseInt(proficiencyBonus) || 0));
        if(prof != s.proficiency){s.proficiency = prof;}
    }

    //Modifiers from scores, then everything built on them (same rules as stats.js)
    for(let ability of ABILITIES)
    {
        if(s[`${ability}-ext`] === undefined || s[`${ability}-ext`] === ""){continue;}
        s[ability] = plus(Math.floor((firstNumber(s[`${ability}-ext`]) - 10) / 2));
    }

    let prof = firstNumber(s.proficiency);
    let bard = String(s["class"] ?? "").toLowerCase().includes("bard");
    let bonusFor = (modifier, ticked, expertise) =>
    {
        let n = firstNumber(modifier);
        if(ticked){n += prof; if(expertise){n += prof;}}
        else if(bard){n += Math.floor(prof / 2);} //Jack of All Trades
        return plus(n);
    };

    for(let ability of ABILITIES)
    {
        if(s[ability] === undefined){continue;}
        s[`${ability}Save`] = bonusFor(s[ability], s[`${ability}Save-btn`] === true, !!s[`${ability}Save-expertise`]);
    }
    for(let [skill, ability] of Object.entries(SKILL_ABILITY))
    {
        if(s[ability] === undefined || s[skill] === undefined){continue;}
        s[skill] = bonusFor(s[ability], s[`${skill}-btn`] === true, !!s[`${skill}-expertise`]);
    }
    if(s.spellAbility && s[s.spellAbility] !== undefined)
    {
        s.spellBonus = plus(firstNumber(s[s.spellAbility]) + prof);
        s.spellDC = plus(firstNumber(s[s.spellAbility]) + prof + 8);
    }

    let changed = {};
    for(let [key, value] of Object.entries(s)){if(value !== stats?.[key]){changed[key] = value;}}
    return changed;
}

/**
 * Everything that has to change for a character so their sheet and Favorites match their
 * unlocked skills: [{path, value}] with paths under playerChar/<character>/ (value null =
 * delete). Bonuses already on the sheet (skillBonus) are only added or taken away as the
 * difference, so running this again changes nothing. `actions` is every known ability
 * ({tag: {name: ability}}), to copy linked ones into Favorites.
 */
export function planSync(tree, character, data, actions)
{
    let writes = [];
    let base = `playerChar/${character}`;
    let unlocked = unlockedSet(tree, data?.skillTree);
    let {fields, abilities} = bonusTotals(tree, character, unlocked);
    let applied = data?.skillBonus ?? {};

    //Sheet numbers
    let diff = {};
    for(let key of new Set([...Object.keys(fields), ...Object.keys(applied)]))
    {
        let d = (fields[key] ?? 0) - (parseInt(applied[key]) || 0);
        if(d){diff[key] = d;}
    }
    if(Object.keys(diff).length)
    {
        let changed = sheetChanges(data?.stats ?? {}, diff, fields.proficiency ?? 0);
        for(let [key, value] of Object.entries(changed))
        {
            writes.push({path: `${base}/stats/${key}`, value});
            if(["AC", "maxHp"].includes(key)){writes.push({path: `${base}/token/${key}`, value, token: true});}
        }
        writes.push({path: `${base}/skillBonus`, value: Object.keys(fields).length ? fields : null});
    }

    //Favorites: add linked abilities, take away ones the tree added that are no longer unlocked
    let recorded = data?.skillFavorites ?? {};
    let favorites = data?.favorites?.actions ?? {};
    for(let {tag, name, description} of Object.values(abilities))
    {
        if(recorded[tag]?.[name]){continue;} //Already added by the tree
        if(favorites[tag]?.[name]){continue;} //The player already had it: leave it theirs
        let ability = description !== undefined ? {name, description} : findAbilityNamed(actions, tag, name);
        if(!ability){continue;}
        writes.push({path: `${base}/favorites/actions/${tag}/${name}`, value: ability});
        writes.push({path: `${base}/skillFavorites/${tag}/${name}`, value: true});
    }
    for(let [tag, names] of Object.entries(recorded))
    {
        for(let name of Object.keys(names ?? {}))
        {
            if(abilities[`${tag}/${name}`]){continue;}
            writes.push({path: `${base}/favorites/actions/${tag}/${name}`, value: null});
            writes.push({path: `${base}/skillFavorites/${tag}/${name}`, value: null});
        }
    }

    return writes;
}

/** An ability by tag and name (any capitalisation), from {tag: {name: ability}}. */
export function findAbilityNamed(actions, tag, name)
{
    let list = actions?.[tag] ?? {};
    if(list[name]){return list[name];}
    let lower = String(name).toLowerCase();
    let key = Object.keys(list).find((k) => k.toLowerCase() == lower);
    return key ? list[key] : null;
}

/** A short line for each effect, e.g. ["+1 Strength", "+15% Infusion Rate"]. */
export function effectLines(tree, effects)
{
    let lines = [];
    let e = effects ?? {};
    if(parseInt(e.All)){lines.push(`${plus(e.All)} to all ability scores`);}
    for(let ability of ABILITIES){if(parseInt(e[ability])){lines.push(`${plus(e[ability])} ${ability}`);}}
    for(let [stat, label] of STAT_EFFECTS){if(parseInt(e[stat])){lines.push(`${plus(e[stat])} ${label}`);}}
    if(parseInt(e.meter) && tree?.meter?.name){lines.push(`${plus(e.meter)}% ${tree.meter.name}`);}
    return lines;
}

/* ------------------------------------------------------------------------------------ *
 *  Drawing                                                                             *
 * ------------------------------------------------------------------------------------ */

const SVG_NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs = {}) => {let e = document.createElementNS(SVG_NS, tag); for(let [k, v] of Object.entries(attrs)){e.setAttribute(k, v);} return e;};

/**
 * Draws a tree into `host` (replacing what's there) and returns the <svg>.
 * Options:
 *   character   whose unique skills to show
 *   unlocked    Set of unlocked ids (player view: locked ones are darkened)
 *   available   Set of ids that could be unlocked now (drawn with a light ring)
 *   selected    id drawn highlighted (editor)
 *   editing     true = editor look: nothing darkened, unique skills marked
 *   showState   with editing: still show unlocked / available / locked (the DM's view of one character)
 *   onNode(id, event), onBackground(event)
 */
export function drawTree(host, tree, opts = {})
{
    let {character, unlocked = new Set(), available = new Set(), selected = null, editing = false, showState = false} = opts;
    let plain = editing && !showState;
    let w = tree?.width || 1600, h = tree?.height || 900;
    let svg = svgEl("svg", {viewBox: `0 0 ${w} ${h}`, class: "skillTreeSvg", role: "img", "aria-label": tree?.name ?? "Skill tree"});
    let defs = svgEl("defs");
    svg.appendChild(defs);
    svg.appendChild(svgEl("rect", {x: 0, y: 0, width: w, height: h, fill: tree?.background || "#4d4d45", class: "stBackground"}));

    let lines = svgEl("g", {class: "stLinks"});
    for(let [id, link] of Object.entries(tree?.links ?? {}))
    {
        let a = tree.nodes?.[link.a], b = tree.nodes?.[link.b];
        if(!a || !b){continue;}
        let lit = !plain && unlocked.has(link.a) && unlocked.has(link.b);
        lines.appendChild(svgEl("line", {x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: lit ? "stLink lit" : "stLink", "data-link": id}));
    }
    svg.appendChild(lines);

    let nodes = svgEl("g", {class: "stNodes"});
    for(let id of Object.keys(tree?.nodes ?? {}))
    {
        let node = resolveNode(tree, id, character);
        let r = node.r || 50;
        let g = svgEl("g", {class: "stNode", "data-id": id, transform: `translate(${node.x} ${node.y})`, tabindex: "0", role: "button"});
        let state = plain ? "edit" : unlocked.has(id) ? "unlocked" : available.has(id) ? "available" : "locked";
        g.classList.add(state);
        if(selected == id){g.classList.add("selected");}
        if(node.unique){g.classList.add("unique");}
        if(!plain && isBlank(node)){g.classList.add("blank");}

        g.appendChild(svgEl("circle", {r, class: "stFill"}));
        if(node.icon)
        {
            let clipId = `stClip-${id}`;
            let clip = svgEl("clipPath", {id: clipId});
            clip.appendChild(svgEl("circle", {r: r * 0.9}));
            defs.appendChild(clip);
            let img = svgEl("image", {x: -r * 0.9, y: -r * 0.9, width: r * 1.8, height: r * 1.8, "clip-path": `url(#${clipId})`, preserveAspectRatio: "xMidYMid slice"});
            img.setAttributeNS("http://www.w3.org/1999/xlink", "href", node.icon);
            img.setAttribute("href", node.icon);
            g.appendChild(img);
        }
        if(state == "locked"){g.appendChild(svgEl("circle", {r, class: "stShade"}));}
        g.appendChild(svgEl("circle", {r, class: "stRing"}));
        if(editing && node.unique){let badge = svgEl("text", {x: r * 0.62, y: -r * 0.55, class: "stBadge"}); badge.textContent = "★"; g.appendChild(badge);}

        let title = svgEl("title");
        title.textContent = plain && node.unique ? `${node.label || "Unique skill"} (unique per character)` : (node.name || (node.unique ? `${node.label || "Unique skill"}: not written yet` : "Skill"));
        g.appendChild(title);

        if(opts.onNode)
        {
            g.addEventListener("click", (e) => opts.onNode(id, e));
            g.addEventListener("keydown", (e) => {if(e.key == "Enter" || e.key == " "){e.preventDefault(); opts.onNode(id, e);}});
        }
        nodes.appendChild(g);
    }
    svg.appendChild(nodes);

    if(opts.onBackground){svg.querySelector(".stBackground").addEventListener("click", (e) => opts.onBackground(e));}
    host.innerHTML = "";
    host.appendChild(svg);
    return svg;
}

/** Turns a pointer event into tree units on `svg`. */
export function treePoint(svg, event)
{
    let pt = svg.createSVGPoint();
    pt.x = event.clientX;
    pt.y = event.clientY;
    let m = svg.getScreenCTM();
    if(!m){return {x: 0, y: 0};}
    let p = pt.matrixTransform(m.inverse());
    return {x: p.x, y: p.y};
}

/* ------------------------------------------------------------------------------------ *
 *  The old Infused tree (one picture + src/skillTree.json), for the one-time import     *
 * ------------------------------------------------------------------------------------ */

//[id, x, y, r] from the old picture's clickable map (1920 × 1080)
const OLD_SPOTS = [["start1", 969, 551, 56], ["ability1", 1120, 549, 47], ["ability2", 1245, 674, 52], ["upgrade2", 1244, 797, 49], ["empty1", 1370, 558, 45], ["upgrade1", 1244, 431, 52], ["upgrade3", 1245, 292, 49], ["ability3", 1517, 552, 49], ["empty2", 1517, 425, 49], ["ability4", 1517, 289, 51], ["empty3", 1519, 672, 49], ["upgrade4", 1517, 794, 51], ["empty4", 1647, 554, 49], ["ability5", 1770, 554, 52],
    ["Dexterity1", 812, 174, 56], ["Wisdom1", 812, 326, 54], ["Intelligence1", 812, 479, 55], ["Constitution1", 812, 623, 55], ["Charisma1", 812, 769, 54], ["Strength1", 812, 908, 56], ["Strength2", 676, 174, 54], ["Intelligence2", 676, 328, 54], ["Wisdom2", 676, 480, 56], ["Charisma2", 676, 625, 56], ["Constitution2", 676, 768, 56], ["Dexterity2", 676, 909, 56], ["Dexterity3", 542, 254, 56], ["Constitution3", 542, 550, 56], ["Strength3", 542, 846, 54], ["Strength4", 407, 144, 54], ["Wisdom3", 458, 388, 55], ["Intelligence3", 468, 695, 56], ["Strength5", 407, 934, 57], ["all1", 382, 542, 55], ["Dexterity4", 299, 398, 55], ["Constitution4", 299, 694, 55], ["all2", 225, 542, 55]];
//The lines drawn on the old picture
const OLD_LINES = [["start1", "ability1"], ["ability1", "upgrade1"], ["ability1", "ability2"], ["upgrade1", "upgrade3"], ["upgrade1", "empty1"], ["ability2", "empty1"], ["ability2", "upgrade2"], ["empty1", "ability3"], ["ability3", "empty2"], ["empty2", "ability4"], ["ability3", "empty3"], ["empty3", "upgrade4"], ["ability3", "empty4"], ["empty4", "ability5"],
    ["start1", "Dexterity1"], ["start1", "Wisdom1"], ["start1", "Intelligence1"], ["start1", "Constitution1"], ["start1", "Charisma1"], ["start1", "Strength1"],
    ["Dexterity1", "Strength2"], ["Wisdom1", "Intelligence2"], ["Intelligence1", "Wisdom2"], ["Constitution1", "Charisma2"], ["Charisma1", "Constitution2"], ["Strength1", "Dexterity2"],
    ["Strength2", "Dexterity3"], ["Intelligence2", "Dexterity3"], ["Dexterity3", "Strength4"],
    ["Wisdom2", "Constitution3"], ["Charisma2", "Constitution3"], ["Constitution3", "Wisdom3"], ["Constitution3", "Intelligence3"], ["Constitution3", "all1"],
    ["Intelligence3", "Strength3"], ["Constitution2", "Strength3"], ["Dexterity2", "Strength3"], ["Strength3", "Strength5"],
    ["all1", "Dexterity4"], ["all1", "Constitution4"], ["Dexterity4", "all2"], ["Constitution4", "all2"]];

/** Loose name match: ignores case, spaces and punctuation, and allows a typo or two. */
function sameName(a, b)
{
    let clean = (t) => String(t ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
    let x = clean(a), y = clean(b);
    if(x == y){return true;}
    if(Math.abs(x.length - y.length) > 2 || x.length < 6){return false;}
    let row = Array.from({length: y.length + 1}, (_, i) => i);
    for(let i = 1; i <= x.length; i++)
    {
        let prev = row[0]; row[0] = i;
        for(let j = 1; j <= y.length; j++){let t = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (x[i - 1] == y[j - 1] ? 0 : 1)); prev = t;}
    }
    return row[y.length] <= 2;
}

/**
 * The old Infused tree as a new tree: the same places and lines, the pictures cut from the old
 * image, ability circles as +1s, and each character's special skills (from skillTree.json) as
 * their unique skills, linked to abilities of the same name. `oldSkills` is skillTree.json;
 * `actions` is every known ability.
 */
export function treeFromOld(oldSkills, actions)
{
    let tree = {name: "Infused", width: 1920, height: 1080, background: "#4d4d45", meter: {name: "Infusion Rate", stat: "InfusedRate"}, nodes: {}, links: {}, characters: {}};
    let icon = (name) => `images/skillIcons/${name}.png`;

    for(let [id, x, y, r] of OLD_SPOTS)
    {
        let kind = id.replace(/\d+$/, "");
        let node = {x, y, r};
        if(kind == "start"){Object.assign(node, {start: true, icon: icon("start"), name: "Starting", desc: "Unlocked at level 1."});}
        else if(kind == "all"){Object.assign(node, {icon: icon("all"), name: "All Abilities", desc: "+1 to all 6 ability scores.", effects: {All: 1}});}
        else if(kind == "empty"){Object.assign(node, {name: "Empty", desc: "This needs unlocked before you can progress further.", step: true});}
        else if(kind == "ability"){Object.assign(node, {icon: icon("paw"), name: `Infusion ability ${id.slice(-1)}`, unique: true});}
        else if(kind == "upgrade"){Object.assign(node, {icon: icon("upgrade"), name: `Infusion upgrade ${id.slice(-1)}`, unique: true});}
        else{Object.assign(node, {icon: icon(kind.toLowerCase()), name: kind, desc: `+1 to ${kind} ability score.`, effects: {[kind]: 1}});}
        tree.nodes[id] = node;
    }
    OLD_LINES.forEach(([a, b], i) => {tree.links[`l${i + 1}`] = {a, b};});

    let infused = actions?.["Infused"] ?? {};
    for(let [character, skills] of Object.entries(oldSkills ?? {}))
    {
        let own = {};
        let firstName = skills?.ability1?.name ?? "";
        for(let [id, skill] of Object.entries(skills ?? {}))
        {
            let name = String(skill.name ?? "").trim();
            let desc = String(skill.desc ?? "").replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, "$1").replace(/<[^>]+>/g, ""); //Old text had a web link: keep its words
            let entry = {name, desc, effects: {meter: parseInt(skill.infusionRate) || 0}};
            if(name == "Longer Ferret Mode"){entry.effects.Dexterity = 1;} //The old tree's one special case

            let match = Object.keys(infused).find((k) => sameName(k, name));
            if(!match && id == "upgrade1"){match = Object.keys(infused).find((k) => sameName(k.replace(/\s*\(10 turns\).*$/i, ""), firstName) && /\(10 turns\)/i.test(k));} //"Longer ... Mode" = the 10-turn version
            if(match){entry.abilities = {a1: {tag: "Infused", name: match}};}
            own[id] = entry;
        }
        tree.characters[keyFrom(character)] = own;
    }
    return tree;
}
