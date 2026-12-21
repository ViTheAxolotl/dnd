/**
 * effects.js — lasting effects: spells and abilities that change later rolls.
 *
 * When a spell or ability is used, its text is read for things that last (Bless, Bane, Hunter's
 * Mark, Hex, Shield, Shield of Faith, Haste, Divine Favor, Magic Weapon, Reckless Attack, Rage's
 * resistance, conditions like Paralyzed or Restrained...). Each one is saved on the token it
 * affects, with when it ends, and handleUseAction (mapControler.js) applies it to every roll after:
 *   attack rolls (a bonus die, advantage / disadvantage), the target's AC, damage (extra dice,
 *   rerolling low dice, resistance), saves and checks made with {@respond}.
 * Features that change another ability ("Whenever you roll a damage die for your Unarmed Strike,
 * you can reroll the die if it rolls a 1") are read from the ability itself and from the
 * character's features and favourites, and used every time that ability is used.
 *
 * Saved at currentMap/<token>/effects/<id>:
 *   {name, mods, by (caster's token), byName, vs: [token ids] (only against these), from (the
 *    spell/ability), expires (round it ends, from the turn order) or null, conc (concentration)}
 * mods: attack, damage, save, check ("1d4", "-1d4", "+2"), ac (number), adv, dis (on its own
 * attacks), grantAdv, grantDis (attacks against it), resist ("bps" weapons, "all"), weaponOnly,
 * reroll (reroll dice at or below this once), min (treat lower dice as this), notes [text],
 * once (used up by the first roll it adds to: Bardic Inspiration).
 */
import { setDoc, deleteDoc } from './viMethods.js';

const ROUNDS = {round: 1, turn: 1, minute: 10, hour: 600, day: 14400};
const CONDITIONS = {
    blinded: {dis: true, grantAdv: true},
    invisible: {adv: true, grantDis: true},
    paralyzed: {grantAdv: true, notes: ["Paralyzed: hits from within 5 feet are critical hits; fails Strength and Dexterity saves"]},
    petrified: {grantAdv: true, notes: ["Petrified: fails Strength and Dexterity saves"]},
    poisoned: {dis: true},
    prone: {dis: true, notes: ["Prone: melee attacks against it have Advantage, ranged ones Disadvantage"]},
    restrained: {dis: true, grantAdv: true, notes: ["Restrained: Disadvantage on Dexterity saves"]},
    stunned: {grantAdv: true, notes: ["Stunned: fails Strength and Dexterity saves"]},
    unconscious: {grantAdv: true, notes: ["Unconscious: hits from within 5 feet are critical hits"]},
    frightened: {dis: true, notes: ["Frightened: can't move closer to the source of its fear"]},
    charmed: {notes: ["Charmed: can't attack the charmer"]},
    incapacitated: {notes: ["Incapacitated: no actions or reactions"]},
    grappled: {notes: ["Grappled: speed 0"]},
    deafened: {notes: ["Deafened: can't hear, fails checks that need hearing"]},
    exhaustion: {notes: ["Exhaustion: see the exhaustion level rules"]},
};

const sentences = (text) => String(text ?? "").replace(/\{@[^}]*\}|\{[^}]*\}/g, (m) => m.replace(/^\{@?\w+\s*/, "").replace(/\}$/, "")).split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const signed = (d, negative) => negative ? `-${d.replace(/^[+-]/, "")}` : d.startsWith("-") || d.startsWith("+") ? d : `+${d}`;
const aboutSelf = (s) => /\b(you|your)\b/i.test(s) && !/\b(target|creature|ally|allies|it|its|they|their|them|each|that one)\b/i.test(s.replace(/\byou can\b|\bof your choice\b|\byou can see\b|\byou hit\b|\byour (?:choice|spell)\b/gi, ""));

/** How many rounds something lasts, from a duration ("1 minute", "Concentration, up to 1 hour") or the text; null if it doesn't last. */
export function roundsFrom(duration, text = "")
{
    let d = String(duration ?? "");
    let m = d.match(/(\d+)\s*(round|turn|minute|hour|day)s?/i);
    if(m){return parseInt(m[1]) * ROUNDS[m[2].toLowerCase()];}
    if(/instant/i.test(d)){return null;}
    let t = String(text ?? "");
    if(/until (?:the (?:start|end) of )?(?:your|its|the target's|their) next turn|during this turn/i.test(t)){return 1;}
    m = t.match(/\bfor (?:up to )?(\d+) (round|minute|hour|day)s?\b/i) ?? t.match(/\b(?:lasts?|active) (?:for )?(\d+) (round|minute|hour|day)s?\b/i) ?? t.match(/\bwithin the next (\d+) (round|minute|hour|day)s?\b/i);
    if(m){return parseInt(m[1]) * ROUNDS[m[2].toLowerCase()];}
    if(/until (?:the spell|it) ends|for the duration/i.test(t)){return d ? null : 10;}
    return null;
}

/**
 * The changes one text describes: [{mods, who}] where who is "self", "targets" or "mark" (on
 * the user, only against the targets). `only` limits it to one ability ("Unarmed Strike").
 */
export function readMods(text)
{
    let found = [];
    let add = (who, mods) => {let last = found.find((f) => f.who == who); if(last){merge(last.mods, mods);} else{found.push({who, mods});}};

    let conditional = (s, at) => /\b(?:if|unless|as long as|while)\b[^,;]*$/i.test(s.slice(0, Math.max(0, at)));

    //A die given to someone to add to one later roll (Bardic Inspiration): "gains one Bardic
    //Inspiration die, a d6 ... add the number rolled to one ability check, attack roll, or saving throw"
    let gift = String(text ?? "").match(/\b(?:gains?|gets?|receives?) (?:one|a|an) [\w'’ ]*?\bdie\b,?\s*(?:an? )?(d\d+)/i);
    let addTo = String(text ?? "").match(/\badd (?:the number rolled|the roll|it|that number)[^.]*/i)?.[0] ?? "";
    if(gift && /attack roll|saving throw|ability check/i.test(addTo))
    {
        let d = `+1${gift[1].toLowerCase()}`;
        let mods = {once: true};
        if(/attack roll/i.test(addTo)){mods.attack = d;}
        if(/saving throw/i.test(addTo)){mods.save = d;}
        if(/ability check/i.test(addTo)){mods.check = d;}
        add("targets", mods);
    }

    for(let s of sentences(text))
    {
        let self = aboutSelf(s);
        let only = s.match(/\b(?:for|with) (?:your|an?|the) ((?:[A-Z][\w'’-]*\s?){1,4})(?=[,.]|\s+(?:you|as|that|and|against))/)?.[1]?.trim();
        if(only && /^(Attack|Bonus|Action|Strength|Dexterity|Magic|Reaction)\b/.test(only)){only = null;}
        let scope = only ? {only: only.toLowerCase()} : {};

        //Bless / Bane / Guidance: add or subtract a die to attack rolls, saves or checks
        let die = s.match(/\b(add|adds|subtract|subtracts|roll|rolls)\s+(?:a\s+|the\s+)?(\d*d\d+)\b/i);
        if(die && /attack roll|saving throw|\bsave\b|ability check|\bcheck\b/i.test(s) && !/damage/i.test(s.slice(0, s.indexOf(die[0]))))
        {
            let d = signed(die[2].replace(/^d/, "1d"), /^subtract/i.test(die[1]));
            let mods = {};
            if(/attack roll/i.test(s)){mods.attack = d;}
            if(/saving throw|\bsave\b/i.test(s)){mods.save = d;}
            if(/ability check|\bcheck\b/i.test(s)){mods.check = d;}
            add(self ? "self" : "targets", mods);
        }

        //A flat bonus to attack (and damage) rolls: Magic Weapon, a +1 weapon
        let flat = s.match(/([+-]\d+) bonus to (?:its |your |their |the )?attack rolls?( and damage rolls?)?/i);
        if(flat){add("self", {attack: flat[1], ...(flat[2] ? {damage: flat[1]} : {}), ...scope});}

        //AC: Shield, Shield of Faith, Haste
        let ac = s.match(/([+-]?\d+) bonus to (?:its |your |their |the target's |the creature's )?(?:AC|Armor Class)/i);
        if(ac){add(self ? "self" : "targets", {ac: parseInt(ac[1])});}

        //Extra damage: Hunter's Mark and Hex (only against the marked target), Divine Favor
        let extra = s.match(/\bextra (\d*d\d+|\d+)\b[^.]*?damage/i);
        if(extra && !/sneak attack/i.test(text))
        {
            let mark = /\b(?:hit (?:it|that creature|the target|the creature)|the target whenever|marked|curse)/i.test(s) || /\bmark\b|\bcurse\b/i.test(text) && !self;
            let mods = {damage: signed(extra[1].replace(/^d/, "1d")), ...scope};
            if(/\bweapon/i.test(s)){mods.weaponOnly = true;}
            add(mark ? "mark" : self || /\byour (?:attacks|weapon)/i.test(s) ? "self" : "targets", mods);
        }

        //Advantage / Disadvantage: on attacks against someone, or on their own attacks
        let rest = s;
        let against = s.match(/attack rolls? (?:made )?against ([^.,]*?) (?:have|has|are made with) (advantage|disadvantage)/i);
        let against2 = s.match(/(advantage|disadvantage) on attack rolls? (?:made )?against (you|it|them|the target|that creature|the creature|an affected creature)\b/i);
        if(against && !conditional(s, against.index))
        {
            add(/\byou\b/i.test(against[1]) ? "self" : "targets", /^adv/i.test(against[2]) ? {grantAdv: true} : {grantDis: true});
            rest = s.replace(against[0], "");
        }
        else if(against2 && !conditional(s, against2.index))
        {
            add(against2[2].toLowerCase() == "you" ? "self" : "targets", /^adv/i.test(against2[1]) ? {grantAdv: true} : {grantDis: true});
            rest = s.replace(against2[0], "");
        }
        let own = rest.match(/(?:have|has|gains?|with|make|gives you) (advantage|disadvantage) on (?:[\w\s-]*?)attack rolls?/i);
        if(own && !conditional(rest, own.index)){add(aboutSelf(rest) || /gives you/i.test(own[0]) ? "self" : "targets", /^adv/i.test(own[1]) ? {adv: true, ...scope} : {dis: true, ...scope});}

        //Resistance (Rage, Stoneskin)
        let resist = s.match(/resistance to (bludgeoning, piercing, and slashing|all damage)/i);
        if(resist){add(self ? "self" : "targets", {resist: /all/i.test(resist[1]) ? "all" : "bps"});}

        //Rerolling low damage dice (Tavern Brawler, Great Weapon Fighting, Elemental Adept)
        let reroll = s.match(/reroll (?:the|that|any|a) (?:damage )?(?:die|dice)[^.]*?(?:rolls?|is|of|shows?) a 1( or 2)?/i);
        if(reroll){add("self", {reroll: reroll[1] ? 2 : 1, ...scope});}
        let treat = s.match(/treat any (1(?: or 2)?) on a damage die as an? (\d)/i);
        if(treat){add("self", {min: parseInt(treat[2]), ...(/weapon/i.test(s) ? {weaponOnly: true} : {}), ...scope});}

        //Things to remember: push, knock prone, once per turn
        let push = s.match(/\b(push(?:es)? (?:it|the target|the creature|that creature|them)[^.]*?\d+ (?:feet|ft\.?)[^.]*)/i) ?? s.match(/\b(knock (?:it|the target|the creature) prone[^.]*)/i);
        if(push){add("self", {notes: [push[1].replace(/\s+/g, " ").trim() + (/once per turn/i.test(text) ? " (once per turn)" : "")], ...scope});}

        //Conditions the targets get
        for(let c of s.matchAll(/\b(?:has|have|gains?|is|are|be|becomes?)(?: either)? (?:the )?(blinded|invisible|paralyzed|petrified|poisoned|prone|restrained|stunned|unconscious|frightened|charmed|incapacitated|grappled)\b(?: condition)?/gi))
        {
            let cond = c[1].toLowerCase();
            add(self && !/target|creature/i.test(s) ? "self" : "targets", {...structuredClone(CONDITIONS[cond]), conditions: [cond[0].toUpperCase() + cond.slice(1)]});
        }
    }
    return found;
}

function merge(into, mods)
{
    for(let [k, v] of Object.entries(mods))
    {
        if(Array.isArray(v)){into[k] = [...new Set([...(into[k] ?? []), ...v])];}
        else if(into[k] == null){into[k] = v;}
    }
    return into;
}

/** A short description of mods for messages and the panel ("+1d4 to attacks and saves, +2 AC"). */
export function describeMods(mods)
{
    let parts = [];
    let rolls = [["attack", "attacks"], ["save", "saves"], ["check", "checks"]].filter(([k]) => mods[k]);
    let byValue = {};
    for(let [k, word] of rolls){(byValue[mods[k]] ??= []).push(word);}
    for(let [v, words] of Object.entries(byValue)){parts.push(`${v} to ${words.join(" and ")}`);}
    if(mods.damage){parts.push(`${mods.damage} damage${mods.weaponOnly ? " with weapons" : ""}`);}
    if(mods.ac){parts.push(`${mods.ac > 0 ? "+" : ""}${mods.ac} AC`);}
    if(mods.adv){parts.push("Advantage on attacks");}
    if(mods.dis){parts.push("Disadvantage on attacks");}
    if(mods.grantAdv){parts.push("attacks against it have Advantage");}
    if(mods.grantDis){parts.push("attacks against it have Disadvantage");}
    if(mods.resist){parts.push(mods.resist == "all" ? "resists all damage" : "resists weapon damage");}
    if(mods.reroll){parts.push(`rerolls ${mods.reroll == 2 ? "1s and 2s" : "1s"} on damage`);}
    if(mods.min){parts.push(`damage dice count as at least ${mods.min}`);}
    if(mods.conditions?.length){parts.unshift(mods.conditions.join(", "));}
    if(mods.once && parts.length){parts[0] += " (one roll)";}
    if(mods.only){parts.push(`(${mods.only.replace(/\b\w/g, (c) => c.toUpperCase())} only)`);}
    return parts.join(", ") || (mods.notes ?? []).join("; ");
}

/* ------------------------------------------------------------------------------------ *
 *  Saved effects                                                                        *
 * ------------------------------------------------------------------------------------ */

const turn = () => window.wholeTO?.["Var"]?.["currentTurn"];
export const isActive = (e) => e && (e.expires == null || turn() == null || turn() <= e.expires);

/** The token's effects that haven't ended: [{id, ...effect}]. */
export function effectsOn(tokenId)
{
    let all = window.wholeDB?.[tokenId]?.["effects"] ?? {};
    return Object.entries(all).filter(([, e]) => isActive(e)).map(([id, e]) => ({id, ...e}));
}

/** Rounds left (null when it has no end or there's no turn order). */
export const roundsLeft = (e) => e.expires == null || turn() == null ? null : e.expires - turn() + 1;

/** Puts an effect on a token (in the local copy too, so the same roll sees it). */
export function addEffect(tokenId, effect)
{
    let token = window.wholeDB?.[tokenId];
    if(!token){return null;}
    let id = `${String(effect.from ?? effect.name).replace(/[^\w]+/g, "_").slice(0, 40)}_${String(effect.by ?? "").replace(/[^\w]+/g, "")}`;
    let saved = {...effect, at: Date.now()};
    for(let k of Object.keys(saved)){if(saved[k] === undefined){delete saved[k];}}
    token.effects = {...(token.effects ?? {}), [id]: saved}; //The same spell from the same caster replaces itself
    setDoc(`currentMap/${tokenId}/effects/${id}`, saved);
    return id;
}

export function endEffect(tokenId, id)
{
    if(window.wholeDB?.[tokenId]?.effects){delete window.wholeDB[tokenId].effects[id];}
    deleteDoc(`currentMap/${tokenId}/effects/${id}`);
}

/** Removes ended effects from the local copy (before it's saved) and from the database. */
export function clearEnded()
{
    for(let [tokenId, token] of Object.entries(window.wholeDB ?? {}))
    {
        for(let [id, e] of Object.entries(token?.effects ?? {})){if(!isActive(e)){endEffect(tokenId, id);}}
    }
}

/** Ends the concentration effects a caster already has going (casting a new one ends the old). */
export function endConcentration(casterId, keep)
{
    let ended = new Set();
    for(let [tokenId, token] of Object.entries(window.wholeDB ?? {}))
    {
        for(let [id, e] of Object.entries(token?.effects ?? {}))
        {
            if(e.conc && e.by == casterId && e.from != keep){ended.add(e.from); endEffect(tokenId, id);}
        }
    }
    return [...ended];
}

/**
 * Records what a used spell/ability leaves behind. Returns lines for the message.
 *   user: the caster's token id, userName, targets: token ids, entry: {name, description, duration, concentration}
 *   onlySelfAndMark: true for save spells (the targets only get theirs when they fail)
 */
export function applyLasting({user, userName, targets, entry, saveSpell = false})
{
    let text = String(entry.description ?? "");
    let rounds = roundsFrom(entry.duration, text);
    let lines = [];
    let conc = String(entry.concentration) == "true" || /concentration/i.test(String(entry.duration ?? ""));
    if(rounds == null && !conc && !/until (?:the spell|it) ends|for the duration/i.test(text)){return lines;}
    if(/\{@Rage/i.test(text)){return lines;} //Rage has its own switch (playerChar/<name>/rage)
    let found = readMods(text).filter((f) => !Object.keys(f.mods).every((k) => k == "notes" || k == "only"));
    if(!found.length){return lines;}
    if(conc)
    {
        let ended = endConcentration(user, entry.name);
        if(ended.length){lines.push(`(${userName} stops concentrating on ${ended.join(", ")})`);}
    }
    let expires = rounds != null && turn() != null ? turn() + rounds - 1 : null;
    let base = {name: entry.name, from: entry.name, by: user, byName: userName, expires, conc};
    let length = rounds == null ? "" : rounds >= 600 ? ` for ${rounds / 600} hour${rounds == 600 ? "" : "s"}` : rounds >= 10 ? ` for ${rounds / 10} minute${rounds == 10 ? "" : "s"}` : ` for ${rounds} round${rounds == 1 ? "" : "s"}`;
    let others = targets.filter((t) => t != user);

    for(let {who, mods} of found)
    {
        if(mods.once)
        {
            //"The die becomes a d8 at the 5th level, a d10 at the 10th level...": the user's level picks it
            let stats = window.wholeChar?.[window.player]?.["stats"] ?? {};
            let level = parseInt(String(stats["class"] ?? "").match(/\bbard\b[^\d/]*(\d+)/i)?.[1] ?? stats["lv"]) || 1;
            let best = null;
            for(let m of text.matchAll(/\b(d\d+) at (?:the )?(\d+)(?:st|nd|rd|th)? level/gi)){if(parseInt(m[2]) <= level){best = m[1].toLowerCase();}}
            if(best){for(let k of ["attack", "save", "check"]){if(mods[k]){mods[k] = `+1${best}`;}}}
        }
        if(who == "mark")
        {
            if(!others.length){continue;}
            addEffect(user, {...base, mods, vs: others});
            lines.push(`${entry.name}: ${describeMods(mods)} against ${others.map(nameOf).join(", ")}${length}.`);
        }
        else if(who == "self" || !targets.length)
        {
            addEffect(user, {...base, mods});
            lines.push(`${entry.name} on ${userName}: ${describeMods(mods)}${length}.`);
        }
        else if(saveSpell)
        {
            lines.push(`On a failed save, ${entry.name}: ${describeMods(mods)}${length} (added to those who fail).`);
        }
        else
        {
            for(let t of targets){addEffect(t, {...base, mods});}
            lines.push(`${entry.name} on ${targets.map(nameOf).join(", ")}: ${describeMods(mods)}${length}.`);
        }
    }
    return lines;
}

/** A condition's mods ("unconscious" → attacks against it have Advantage...), for effects made by hand. */
export function conditionMods(cond)
{
    let c = String(cond ?? "").toLowerCase();
    return {...structuredClone(CONDITIONS[c] ?? {}), conditions: [c[0].toUpperCase() + c.slice(1)]};
}

/** Taking damage ends effects that end on damage (Sleep). Returns the names that ended. */
export function wakeOnDamage(tokenId)
{
    let ended = [];
    for(let [id, e] of Object.entries(window.wholeDB?.[tokenId]?.effects ?? {}))
    {
        if(e?.mods?.endsOnDamage){ended.push(e.name); endEffect(tokenId, id);}
    }
    return ended;
}

/** Adds a save spell's effects to the token that failed it. */
export function applyOnFail({tokenId, entry, by, byName})
{
    let rounds = roundsFrom(entry.duration, entry.description);
    let found = readMods(entry.description).filter((f) => f.who == "targets");
    let conc = String(entry.concentration) == "true" || /concentration/i.test(String(entry.duration ?? ""));
    let lines = [];
    for(let {mods} of found)
    {
        addEffect(tokenId, {name: entry.name, from: entry.name, by, byName, conc, expires: rounds != null && turn() != null ? turn() + rounds - 1 : null, mods});
        lines.push(`${entry.name} on ${nameOf(tokenId)}: ${describeMods(mods)}.`);
    }
    return lines;
}

export function nameOf(tokenId)
{
    let t = window.wholeDB?.[tokenId];
    let title = String(t?.title ?? "").split(":")[0].split(",")[0].trim();
    let plain = String(tokenId).replace(/^\w/, (c) => c.toUpperCase());
    if(window.wholeChar?.[tokenId]?.["charName"]){return window.wholeChar[tokenId]["charName"];}
    //A summon's status starts with its owner's name: "Imp1 (Jane's)"
    if(title && window.wholeChar?.[title] && title != tokenId){return `${plain} (${window.wholeChar[title]["charName"] || title}'s)`;}
    return title && !/^\s*$/.test(title) && title != tokenId ? title : plain;
}

/* ------------------------------------------------------------------------------------ *
 *  Using them on a roll                                                                 *
 * ------------------------------------------------------------------------------------ */

/** Rolls "1d4", "-1d4", "+2": {total, shown: "+1d4 [3]"}. */
export function rollBonus(text)
{
    let m = String(text).trim().match(/^([+-]?)\s*(\d*)d(\d+)$/i);
    if(!m){let n = parseInt(text) || 0; return {total: n, shown: `${n < 0 ? "−" : "+"}${Math.abs(n)}`};}
    let count = parseInt(m[2] || "1"), sides = parseInt(m[3]), sum = 0, rolls = [];
    for(let i = 0; i < count; i++){let r = Math.floor(Math.random() * sides) + 1; rolls.push(r); sum += r;}
    let neg = m[1] == "-";
    return {total: neg ? -sum : sum, shown: `${neg ? "−" : "+"}${count}d${sides} [${rolls.join("+")}]`};
}

/** Adds to a rolled message (" *1d20+5* : *(14)+5=* **19** "): the bonus shows before "=" and the total changes. */
export function addToRoll(message, total, shown)
{
    let m = String(message).match(/\*\*(-?\d+)\*\*/);
    if(!m || !total && !shown){return message;}
    let now = parseInt(m[1]) + total;
    return message.replace(/=\*\s*\*\*-?\d+\*\*/, `${shown}=* **${now}**`);
}

/** The text of the character's features and favourites, in paragraphs, to find ones that change another ability. */
function featureParagraphs(who)
{
    let stats = window.wholeChar?.[who]?.["stats"] ?? {};
    let text = [stats["feats"], stats["additionalFeat&Traits"], stats["features"]].filter(Boolean).join("\n").replace(/<\/?(p|div|br|h\d|li)[^>]*>/gi, "\n").replace(/<[^>]+>/g, "");
    let paras = text.split(/\n+/).map((p) => p.trim()).filter((p) => p.length > 20);
    for(let group of Object.values(window.wholeFavorite?.["actions"] ?? {}))
    {
        for(let [name, a] of Object.entries(group ?? {})){if(a?.description){paras.push({name, text: String(a.description)});}}
    }
    return paras.map((p) => typeof p == "string" ? {name: "", text: p} : p);
}

/**
 * Everything that changes this use, for the user: [{name, mods}] from the user's saved effects
 * (only those for this ability, or for any), the ability's own text and the character's features
 * that name it.
 */
export function modsForUse({user, who, name, description, isSpell})
{
    let list = [];
    let lower = String(name ?? "").toLowerCase();
    let fits = (mods) => (!mods.only || lower.includes(mods.only) || mods.only.includes(lower)) && (!mods.weaponOnly || !isSpell);

    for(let e of effectsOn(user)){if(fits(e.mods ?? {})){list.push({name: e.name, mods: e.mods, vs: e.vs, id: e.id});}}

    //The ability's own lasting-free modifiers ("reroll the die if it rolls a 1", "push it 5 feet")
    if(roundsFrom(null, description) == null)
    {
        for(let f of readMods(description)){if(f.who == "self" && fits(f.mods)){list.push({name, mods: f.mods, own: true});}}
    }

    //Features that name this ability (a Tavern Brawler feat for Unarmed Strike)
    if(lower.length > 3)
    {
        let own = String(description ?? "");
        for(let p of featureParagraphs(who))
        {
            if(p.name == name || own.includes(p.text.slice(0, 60)) || !p.text.toLowerCase().includes(lower)){continue;}
            if(roundsFrom(null, p.text) != null){continue;}
            for(let f of readMods(p.text))
            {
                if(f.who == "self" && (f.mods.reroll || f.mods.min || f.mods.notes || f.mods.damage) && f.mods.only && lower.includes(f.mods.only))
                {
                    list.push({name: p.name || "a feature", mods: f.mods});
                }
            }
        }
    }
    return list;
}

/** The changes from the target's side: its AC bonus, advantage for attackers, resistance. */
export function targetMods(tokenId)
{
    let out = {ac: 0, grantAdv: false, grantDis: false, resist: null, names: [], notes: []};
    for(let e of effectsOn(tokenId))
    {
        let m = e.mods ?? {};
        if(m.ac){out.ac += m.ac; out.names.push(`${e.name} ${m.ac > 0 ? "+" : ""}${m.ac} AC`);}
        if(m.grantAdv){out.grantAdv = true; out.names.push(`${e.name}: Advantage against it`);}
        if(m.grantDis){out.grantDis = true; out.names.push(`${e.name}: Disadvantage against it`);}
        if(m.resist){out.resist = m.resist;}
        for(let n of m.notes ?? []){if(m.conditions){out.notes.push(n);}}
    }
    return out;
}

/** Bonus dice to a save or check the token makes: {total, shown, names}. */
export function saveBonus(tokenId, isSave)
{
    let total = 0, shown = "", names = [];
    for(let e of effectsOn(tokenId))
    {
        let d = isSave ? e.mods?.save : e.mods?.check;
        if(!d){continue;}
        let r = rollBonus(d);
        total += r.total; shown += `${r.shown} (${e.name})`; names.push(e.name);
        if(e.mods.once){endEffect(tokenId, e.id);} //Bardic Inspiration: used up
    }
    return {total, shown, names};
}

/* ------------------------------------------------------------------------------------ *
 *  The Effects panel on the dashboard (under Status): what's on the token you control,  *
 *  how long it has left, End buttons, the concentration you're keeping up on others,    *
 *  and "+ Add effect" for anything the site didn't catch (a failed save, a potion...).  *
 * ------------------------------------------------------------------------------------ */

const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const leftText = (e) => {let n = roundsLeft(e); return n == null ? "" : n >= 600 ? `${Math.round(n / 60) / 10} h left` : n >= 10 ? `${Math.round(n / 10 * 10) / 10} min left` : `${n} round${n == 1 ? "" : "s"} left`;};

/** Returns show(): draws the panel for the token the player controls. */
export function setUpEffects(currentTokenId, showPopup)
{
    let area = document.getElementById("effects");
    let drawn = null;

    let show = () =>
    {
        if(!area){return;}
        let tokenId = currentTokenId();
        if(!tokenId || !window.wholeDB?.[tokenId]){area.hidden = true; drawn = null; return;}
        let mine = effectsOn(tokenId);
        let kept = []; //Concentration this token keeps up on others
        for(let [id, token] of Object.entries(window.wholeDB ?? {}))
        {
            if(id == tokenId){continue;}
            for(let [eid, e] of Object.entries(token?.effects ?? {})){if(e.by == tokenId && isActive(e)){kept.push({tokenId: id, id: eid, ...e});}}
        }
        let key = JSON.stringify([tokenId, mine, kept, window.wholeTO?.["Var"]?.["currentTurn"]]);
        if(key == drawn){return;}
        drawn = key;
        area.hidden = false;

        let rows = mine.map((e) => `<div class="effectRow" title="${esc(e.byName ? `From ${e.byName}` : "")}">
            <span class="effectName"><b>${esc(e.name)}</b> ${esc(describeMods(e.mods ?? {}))}${e.vs?.length ? ` against ${esc(e.vs.map(nameOf).join(", "))}` : ""}</span>
            <span class="effectLeft">${esc(leftText(e))}${e.conc ? " ◆" : ""}</span>
            <button class="trackerBtn effectEnd" data-token="${esc(tokenId)}" data-id="${esc(e.id)}" title="End it">End</button></div>`).join("");
        let groups = {};
        for(let k of kept){(groups[k.from] ??= []).push(k);}
        let keptRows = Object.entries(groups).map(([from, list]) => `<div class="effectRow effectKept">
            <span class="effectName">Your <b>${esc(from)}</b> on ${esc(list.map((k) => nameOf(k.tokenId)).join(", "))}</span>
            <span class="effectLeft">${esc(leftText(list[0]))}${list[0].conc ? " ◆" : ""}</span>
            <button class="trackerBtn effectEndAll" data-from="${esc(from)}" title="End it on all of them">End</button></div>`).join("");

        let tip = `Spells and abilities add these when used, and the rolls use them.${rows || keptRows ? " ◆ = concentration." : ""}`;
        area.innerHTML = `<h6 class="raceUsesTitle effectTitle" title="${tip}">Effects</h6>${rows}${keptRows}${rows || keptRows ? "" : `<p class="effectNone">None right now.</p>`}
            <button class="effectAdd">+ Add effect</button>`;

        for(let b of area.querySelectorAll(".effectEnd")){b.onclick = () => endEffect(b.dataset.token, b.dataset.id);}
        for(let b of area.querySelectorAll(".effectEndAll"))
        {
            b.onclick = () => {for(let k of groups[b.dataset.from] ?? []){endEffect(k.tokenId, k.id);}};
        }
        area.querySelector(".effectAdd").onclick = () => addByHand(tokenId, showPopup);
    };
    return show;
}

/** "+ Add effect": a small form for an effect the site didn't catch. */
async function addByHand(tokenId, showPopup)
{
    let field = (id, label, hint) => `<label class="trackerField"><span>${label}</span><input type="text" id="${id}" placeholder="${hint}" autocomplete="off"></label>`;
    let check = (id, label) => `<label class="effectCheck"><input type="checkbox" id="${id}"> ${label}</label>`;
    let form = null;
    let choice = await showPopup({title: `Add an effect to ${nameOf(tokenId)}`, boxClass: "trackerPopup",
        html: `${field("efName", "Name", "e.g. Faerie Fire, Potion of Heroism")}
            ${field("efAttack", "To hit", "e.g. 1d4, -1d4, +1")}
            ${field("efDamage", "Damage", "e.g. 1d6, +2")}
            ${field("efSave", "Saving throws", "e.g. 1d4, -1d4")}
            ${field("efAC", "AC", "e.g. 2, -2")}
            <div class="effectChecks">${check("efAdv", "Advantage on its attacks")}${check("efDis", "Disadvantage on its attacks")}${check("efGrantAdv", "Attacks against it have Advantage")}${check("efGrantDis", "Attacks against it have Disadvantage")}${check("efResist", "Resists weapon damage (half)")}</div>
            ${field("efRounds", "How long (rounds; 10 = 1 minute)", "blank: until it's ended")}
            <p class="trackerError" id="efError"></p>`,
        buttons: [{label: "Cancel", value: null}, {label: "Add", value: "add", primary: true}],
        onOpen: (box) => {form = box; box.querySelector("#efName")?.focus();}});
    if(choice != "add" || !form){return;}
    let v = (id) => form.querySelector(`#${id}`)?.value.trim() ?? "";
    let c = (id) => form.querySelector(`#${id}`)?.checked == true;
    let dice = (t) => {t = t.replace(/\s+/g, ""); if(!t){return null;} if(/^[+-]?\d*d\d+$/i.test(t) || /^[+-]?\d+$/.test(t)){return signed(t.replace(/^([+-]?)d/i, "$11d"), false);} return null;};
    let mods = {};
    if(dice(v("efAttack"))){mods.attack = dice(v("efAttack"));}
    if(dice(v("efDamage"))){mods.damage = dice(v("efDamage"));}
    if(dice(v("efSave"))){mods.save = dice(v("efSave"));}
    if(parseInt(v("efAC"))){mods.ac = parseInt(v("efAC"));}
    if(c("efAdv")){mods.adv = true;}
    if(c("efDis")){mods.dis = true;}
    if(c("efGrantAdv")){mods.grantAdv = true;}
    if(c("efGrantDis")){mods.grantDis = true;}
    if(c("efResist")){mods.resist = "bps";}
    let rounds = parseInt(v("efRounds"));
    let name = v("efName") || "Effect";
    addEffect(tokenId, {name, from: `${name} (by hand)`, by: "", byName: "", conc: false, mods, expires: rounds > 0 && turn() != null ? turn() + rounds - 1 : null});
}

/**
 * A lasting spell's own dice belong to its effect, not to the cast: Bless's {@sDice d4}, Divine
 * Favor's {@damage 1d4}, Hunter's Mark's {@sDice 1d6} are rolled on later attacks, so casting it
 * doesn't roll them. Returns the description with those codes turned back into plain text.
 */
export function lastingDiceOut(description, duration, concentration)
{
    let text = String(description ?? "");
    let conc = String(concentration) == "true" || /concentration/i.test(String(duration ?? ""));
    if(roundsFrom(duration, text) == null && !conc){return text;}
    let norm = (d) => String(d).replace(/\s+/g, "").replace(/^[+-]/, "").replace(/^d/i, "1d").toLowerCase();
    let dice = new Set();
    for(let {mods} of readMods(text)){for(let k of ["attack", "damage", "save", "check"]){if(mods[k]){dice.add(norm(mods[k]));}}}
    if(!dice.size){return text;}
    return text.replace(/\{@(sDice|damage|save) ([^}|]+)\}/gi, (whole, code, d) => !dice.has(norm(d)) ? whole : code.toLowerCase() == "save" ? `${d} {@save}` : d);
}
