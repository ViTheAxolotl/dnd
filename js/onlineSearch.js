/**
 * onlineSearch.js — the Actions tab's search bar also searches other websites.
 *
 * Typing in the search bar (mapControler.js handleSearch) shows the site's own cards, then after a
 * pause asks the Worker (SPELL_SERVICE /spellsearch or /abilitysearch, the same search as the spell
 * editor's) to search dnd2024.wikidot.com, Open5e and D&D Wiki. Its results are listed under the
 * cards, each with the website it's from. Picking one loads it (/spelltext, /abilitytext), sorts it
 * with spellText.js, and adds it to the list on this page as "<name> (<site>)", with its website
 * saved on the entry ("source"), so its card says where that version came from. It can then be used
 * like any card, or starred to keep it.
 */
import { SPELL_SERVICE } from './viMethods.js';
import { parseSpellText, parseAbilityText } from './spellText.js';

const cache = new Map(); //"spell|fireball" -> results

const SHORT = {wikidot: "2024 Wiki", open5e: "Open5e", dandwiki: "D&D Wiki"};

/** The website a result is from, for its card: "D&D 2024 Wiki (dnd2024.wikidot.com)", "Open5e: 5e 2024 Rules"... */
export function siteOf(r)
{
    let book = String(r?.book ?? "").split(" · ").pop().trim();
    if(r?.source == "wikidot"){return "D&D 2024 Wiki (dnd2024.wikidot.com)";}
    if(r?.source == "dandwiki"){return "D&D Wiki homebrew (dandwiki.com)";}
    return `Open5e (open5e.com)${book && book != "Open5e" ? `: ${book}` : ""}`;
}

/** Where the page is, for a link on the card (Open5e has no page per entry). */
function pageOf(r)
{
    if(r?.source == "wikidot"){return `https://dnd2024.wikidot.com/${String(r.id).split("#")[0]}`;}
    if(r?.source == "dandwiki"){return `https://www.dandwiki.com/wiki/${encodeURIComponent(r.id).replace(/%2F/g, "/")}`;}
    return "";
}

/** Searches the websites: {results, error}. Results are cached per search. */
export async function searchOnline(kind, q)
{
    let key = `${kind}|${q.toLowerCase()}`;
    if(cache.has(key)){return {results: cache.get(key)};}
    try
    {
        let response = await fetch(`${SPELL_SERVICE}/${kind == "spell" ? "spellsearch" : "abilitysearch"}?q=${encodeURIComponent(q)}`);
        let data = await response.json().catch(() => ({}));
        if(!response.ok){return {results: [], error: /WorldAnvil/.test(data.error ?? "") || response.status == 404 ? "Online search needs the updated Worker (statblock-worker.js) deployed." : data.error ?? `The Worker answered ${response.status}.`};}
        let results = (data.results ?? []).filter((r) => r?.name);
        cache.set(key, results);
        return {results};
    }
    catch(error){return {results: [], error: `Couldn't search online: ${error.message}`};}
}

/**
 * Loads a result: [{key, group, entry}] (a subclass gives one per feature). groups: the list's
 * groups (spell levels, or ability tabs), so an ability with an unknown tag goes under Misc.
 */
export async function loadOnline(kind, r, groups = [])
{
    let response = await fetch(`${SPELL_SERVICE}/${kind == "spell" ? "spelltext" : "abilitytext"}?source=${encodeURIComponent(r.source)}&id=${encodeURIComponent(r.id)}`);
    let data = await response.json().catch(() => ({}));
    if(!response.ok){throw new Error(data.error ?? `the Worker answered ${response.status}`);}
    let source = siteOf(r), page = pageOf(r);
    let named = (name) => `${name} (${SHORT[r.source] ?? "online"})`;
    let extra = {source, ...(page ? {sourceUrl: page} : {})};

    if(kind == "spell")
    {
        let s = data.spell ?? parseSpellText(data.text ?? "");
        if(!s?.description){throw new Error("its page had no spell text to read");}
        let level = /^[0-9]$/.test(String(s.level ?? "")) ? String(s.level) : /^[0-9]$/.test(String(r.level ?? "")) ? String(r.level) : "1";
        let name = s.name || r.name;
        return [{key: named(name), group: level, entry: {name, level, castTime: s.castTime ?? "", range: s.range ?? "", components: s.components ?? "", duration: s.duration ?? "", concentration: `${s.concentration ?? "false"}`, description: s.description, ...extra}}];
    }

    let tagFor = (tag) =>
    {
        let wanted = String(tag ?? "").toLowerCase();
        let fromBook = String(r.book ?? "").split(/[ ·(]/)[0].toLowerCase();
        return groups.find((g) => g.toLowerCase() == wanted) ?? groups.find((g) => g.toLowerCase() == fromBook) ?? (groups.includes("Misc") ? "Misc" : groups[0] ?? "Misc");
    };
    let ability = (name, description, tag) => ({key: named(name), group: tagFor(tag), entry: {name, level: tagFor(tag), description, ...extra}});

    if(data.features) //A subclass: each of its features
    {
        return data.features.map((f) => {let a = parseAbilityText(f.text ?? ""); return ability(a.name || f.name, a.description || f.text, a.tag);}).filter((a) => a.entry.description);
    }
    if(data.ability){return [ability(data.ability.name || r.name, data.ability.description, data.tag)];}
    let a = parseAbilityText(data.text ?? "");
    if(!a.description){throw new Error("its page had no text to read");}
    return [ability(a.name || r.name, a.description, a.tag)];
}
