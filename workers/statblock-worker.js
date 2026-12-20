/**
 * statblock-worker.js — Cloudflare Worker that lets the D&D DM Site load WorldAnvil stat
 * blocks by link. (Same job as statblock-relay.py, without needing the home server.)
 *
 * The DM Site can't read WorldAnvil pages itself (browsers block reading other sites, and
 * worldanvil.com blocks bots), so this fetches the block from wizardspeak.com (a WorldAnvil
 * address that isn't blocked), turns the page into plain text lines (the same shape as
 * copying the block off the page) and sends that back.
 *
 * It only ever fetches WorldAnvil blocks (/block/<number>), and only answers the DM Site's pages.
 *
 *   GET https://<worker>.workers.dev/?id=1191121   (or ?url=https://www.worldanvil.com/block/1191121)
 *   ->  {"id": "1191121", "text": "Arcane Guardian CR: 8\nMedium construct, unaligned\n...", "image": "<url> or null"}
 *       image: a picture the block's author uploaded (WorldAnvil's own logos and artwork are skipped)
 *
 *   GET /image?url=<picture>  -> the picture itself, so the DM Site can save it as a token (a page can't
 *                            download pictures from another site). Only WorldAnvil and Open5e pictures.
 *
 * D&D Wiki (dandwiki.com) creatures, for the DM Site's Import Token:
 *   GET /dandwiki/search?q=watcher        -> {"results": [{"page": "Watcher_(5e_Creature)", "name": "Watcher"}, ...]}
 *   GET /dandwiki?page=Watcher_(5e_Creature)
 *                                         -> {"title", "url", "html"}: the page's article (not the menus around
 *                                            it); the DM Site reads the stat block from it (src/statBlock.js)
 *   GET /dandwiki?page=...&image=<link>   -> that picture, but only one the page itself shows
 *
 * Spells missing from the sites' spells.json (needs a KV namespace bound as SPELLS to keep them):
 *   GET /spells           -> every spell added so far: {"<level>": {"<Name>": spell}}
 *   GET /spell?name=Bane  -> {"level": "1", "spell": {...}, "added": true}: looked up on Open5e,
 *                            converted to the sites' spell format (with {@damage} / {@save} /
 *                            {@scaledamage} codes) and saved, so both sites have it from then on.
 *   POST /spell {spell}   -> saves a spell pasted in on the DM Site ("Paste Spell"), replacing
 *                            one with the same name. Only from the sites' own pages.
 *   POST /ability {ability} -> saves an ability made in the editor ({name, level: its tag, description}),
 *                            replacing one with the same name. Only from the sites' own pages.
 *   GET /abilities        -> every ability added so far: {"<Class or Misc>": {"<Name>": ability}}
 *
 * Spell search for the spell editor (both sites), across three sites:
 *   GET /spellsearch?q=astral -> {"results": [{source, id, name, level, book}], "errors": [...]}
 *        source "wikidot" (dnd2024.wikidot.com, 2024 rules and D&D Beyond drops), "open5e" (SRD and
 *        third-party books) or "dandwiki" (D&D Wiki homebrew)
 *   GET /spelltext?source=wikidot&id=astral-flood
 *        -> {"name", "url", "text"}: the spell as text lines, the same as copying it off the page
 *           (the editor sorts it with spellText.js), or for Open5e {"name", "url", "spell"} ready to use
 *
 * Ability search for the ability editor (class features, subclass features and feats), same sites:
 *   GET /abilitysearch?q=action -> {"results": [{source, id, name, kind, book}], "errors": [...]}
 *        kind: "feature" (a class feature, book says the class), "feat", or "subclass" (its features
 *        come back as a list to pick from)
 *   GET /abilitytext?source=wikidot&id=fighter:main%23Action%20Surge
 *        -> {"name", "url", "text"} to sort, or {"name", "url", "features": [{name, text}]} for a subclass,
 *           or for Open5e {"name", "url", "ability": {name, description}, "tag"} ready to use
 *   GET /ability?name=Rage&class=Barbarian
 *                         -> {"tag": "Barbarian", "ability": {...}, "added": true}: a class feature
 *                            (that class first, then the others) or else a feat (filed under Misc).
 */

const SOURCE = (id) => `https://wizardspeak.com/block/${id}`;

// Pages allowed to call this (CORS): any axol-apps.com site, GitHub Pages, local testing
const ALLOWED_ORIGINS = [
    /^https:\/\/([a-z0-9-]+\.)*axol-apps\.com$/,
    /^https:\/\/vitheaxolotl\.github\.io$/,
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
];

const BLOCK_TAGS = "p|div|h1|h2|h3|h4|h5|h6|li|ul|ol|tr|table|br|hr|section|article|header|footer|dt|dd|blockquote|figure|figcaption|main|nav";
const SKIP_TAGS = ["script", "style", "noscript", "svg", "template", "head", "iframe", "button", "select", "form"];
const END_MARKERS = /^(created by\b|print$|world anvil: the ultimate|get started today|find your way|remove these ads|join the worldbuilders guild)/i;
const SIZE_LINE = /^(tiny|small|medium|large|huge|gargantuan)\b/i;

const ENTITIES = {amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…", minus: "−", times: "×"};

function decodeEntities(text)
{
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) =>
    {
        if(code[0] == "#")
        {
            let n = code[1].toLowerCase() == "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
            return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
        }
        return ENTITIES[code.toLowerCase()] ?? whole;
    });
}

/** HTML -> text lines: block elements start a new line, inline elements stay on the same one. */
function textLines(html)
{
    let text = html.replace(/<!--[\s\S]*?-->/g, "");
    for(let tag of SKIP_TAGS)
    {
        text = text.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}\\s*>`, "gi"), " ");
    }
    text = text
        .replace(new RegExp(`<\\/?(?:${BLOCK_TAGS})\\b[^>]*>`, "gi"), "\n")
        .replace(/<\/?t[dh]\b[^>]*>/gi, " ")
        .replace(/<[^>]*>/g, "");
    text = decodeEntities(text);

    return text.split("\n").map((line) => line.replace(/[ \t\r ]+/g, " ").trim()).filter(Boolean);
}

/** Just the stat block: from the "Name CR: n" line to the end of Suggested Environments. */
function statBlockText(html)
{
    let lines = textLines(html);
    let start = null;

    for(let i = 0; i < lines.length; i++)
    {
        if(/\bCR:?\s*[\d/]+\s*$/i.test(lines[i]) && lines[i].length < 120)
        {
            start = i;
            if(/^CR:?\s*[\d/]+$/i.test(lines[i]) && i > 0){start = i - 1;} //Name and CR on separate lines
            break;
        }
    }

    if(start === null) //No CR on the page: start at the name above "Medium construct, ..."
    {
        for(let i = 1; i < lines.length; i++)
        {
            if(SIZE_LINE.test(lines[i]) && lines[i].includes(",")){start = i - 1; break;}
        }
    }

    if(start === null){return null;}

    let end = lines.length;
    for(let i = start + 1; i < lines.length; i++)
    {
        if(END_MARKERS.test(lines[i])){end = i; break;}
    }

    return lines.slice(start, end).join("\n");
}

/**
 * A picture the block's author uploaded (WorldAnvil keeps those under /uploads/), as a full
 * link, or null. WorldAnvil's own logos, borders and artwork live under /assets/ or /images/
 * and are skipped.
 */
function blockImage(html)
{
    let found = [];
    for(let tag of html.matchAll(/<img\b[^>]*>/gi))
    {
        for(let attr of tag[0].matchAll(/\b(?:data-src|src)\s*=\s*["']([^"']+)["']/gi)){found.push(attr[1]);}
    }
    for(let meta of html.matchAll(/<meta\b[^>]*(?:og:image|twitter:image)[^>]*content\s*=\s*["']([^"']+)["']/gi)){found.push(meta[1]);}

    for(let src of found)
    {
        let url = src.replace(/&amp;/g, "&").trim();
        if(url.startsWith("//")){url = `https:${url}`;}
        else if(url.startsWith("/")){url = `https://www.worldanvil.com${url}`;}
        if(!/^https:\/\//i.test(url)){continue;}
        if(!/\/uploads\//i.test(url)){continue;}                                //Only pictures someone uploaded
        if(/\/assets\/|logo|avatar|profile|banner|favicon/i.test(url)){continue;} //Not WorldAnvil's own or the author's face
        return url;
    }
    return null;
}

/* ------------------------------------------------------------------------------------ *
 *  Pictures: passed through so the DM Site can save them as token pictures             *
 * ------------------------------------------------------------------------------------ */

const IMAGE_HOSTS = [/(^|\.)worldanvil\.com$/i, /(^|\.)wizardspeak\.com$/i, /\.digitaloceanspaces\.com$/i, /^api\.open5e\.com$/i];
const IMAGE_MAX_BYTES = 6_000_000;

async function handleImage(request, params)
{
    let target;
    try{target = new URL(params.get("url") ?? "");}
    catch(error){return reply(request, 400, {error: "Give a picture link: ?url=https://..."});}
    if(target.protocol != "https:" || !IMAGE_HOSTS.some((host) => host.test(target.hostname))){return reply(request, 400, {error: "Only WorldAnvil and Open5e pictures."});}

    let picture;
    try{picture = await fetch(target.toString(), {headers: {"User-Agent": "Mozilla/5.0", "Accept": "image/*"}, cf: {cacheTtl: 86400, cacheEverything: true}});}
    catch(error){return reply(request, 502, {error: `Couldn't reach the picture: ${error.message}`});}

    let type = picture.headers.get("Content-Type") ?? "";
    if(!picture.ok){return reply(request, 502, {error: `The picture answered ${picture.status}.`});}
    if(!type.startsWith("image/")){return reply(request, 415, {error: "That link isn't a picture."});}

    let bytes = await picture.arrayBuffer();
    if(bytes.byteLength > IMAGE_MAX_BYTES){return reply(request, 413, {error: "That picture is too big."});}
    return new Response(bytes, {status: 200, headers: {"Content-Type": type, "Cache-Control": "public, max-age=86400", ...corsHeaders(request)}});
}

/* ------------------------------------------------------------------------------------ *
 *  D&D Wiki creatures                                                                  *
 *  The wiki's API is for logged-in users only, so this uses its ordinary pages: the    *
 *  search page for finding creatures, and the creature's page itself.                  *
 * ------------------------------------------------------------------------------------ */

const DANDWIKI = "https://www.dandwiki.com";
const DANDWIKI_HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; axol-apps DM Site)", "Accept": "text/html"};
const CREATURE_PAGE = /\s*\(5e Creature\)$/i;

/** Searches D&D Wiki for 5e creatures: {results: [{page, name}]}, best matches first. */
async function handleDandwikiSearch(request, params)
{
    let q = (params.get("q") ?? "").replace(/\s+/g, " ").trim();
    if(q.length < 2 || q.length > 60){return reply(request, 400, {error: "Type 2 to 60 letters to search for."});}

    let page;
    try
    {
        //(The wiki turns away "Special:Search" written with a plain colon, so it stays encoded)
        page = await fetch(`${DANDWIKI}/w/index.php?search=${encodeURIComponent(`${q} 5e creature`)}&title=Special%3ASearch&fulltext=1&ns0=1&limit=100`,
            {headers: DANDWIKI_HEADERS, cf: {cacheTtl: 3600, cacheEverything: true}});
    }
    catch(error){return reply(request, 502, {error: `Couldn't reach D&D Wiki: ${error.message}`});}
    if(!page.ok){return reply(request, 502, {error: `D&D Wiki answered ${page.status}.`});}

    let html = await page.text();
    let target = q.toLowerCase();
    let seen = new Set();
    let results = [];

    for(let m of html.matchAll(/class="mw-search-result-heading"><a href="\/wiki\/([^"]+)"[^>]*title="([^"]+)"/g))
    {
        let title = decodeEntities(m[2]);
        if(!CREATURE_PAGE.test(title) || seen.has(title)){continue;}
        seen.add(title);
        let page = decodeURIComponent(m[1]);
        results.push({page, name: title.replace(CREATURE_PAGE, "")});
    }

    //Names that are the search, then start with it, then contain it, then the wiki's own order
    let rank = (name) => {let n = name.toLowerCase(); return n == target ? 0 : n.startsWith(target) ? 1 : n.includes(target) ? 2 : 3;};
    results = results.map((r, k) => ({...r, k})).sort((a, b) => rank(a.name) - rank(b.name) || a.k - b.k).slice(0, 30).map(({page, name}) => ({page, name}));
    return reply(request, 200, {results});
}

/**
 * A D&D Wiki page: ?page=Watcher_(5e_Creature) gives {title, url, html} (just the article). With
 * &image=<link> it gives that picture instead, but only a picture the page itself shows, so this
 * can't be used to fetch anything else.
 */
async function handleDandwiki(request, params)
{
    let name = (params.get("page") ?? "").trim().replace(/ /g, "_");
    if(!name || name.length > 200 || /[<>\[\]{}|#\n]/.test(name)){return reply(request, 400, {error: "Give the D&D Wiki page name, e.g. Watcher_(5e_Creature)."});}

    let pageUrl = `${DANDWIKI}/wiki/${encodeURIComponent(name).replace(/%2F/g, "/").replace(/%3A/g, ":")}`;
    let page;
    try{page = await fetch(pageUrl, {headers: DANDWIKI_HEADERS, cf: {cacheTtl: 600, cacheEverything: true}});}
    catch(error){return reply(request, 502, {error: `Couldn't reach D&D Wiki: ${error.message}`});}

    if(page.status == 404){return reply(request, 404, {error: "D&D Wiki doesn't have a page with that name."});}
    if(!page.ok){return reply(request, 502, {error: `D&D Wiki answered ${page.status}.`});}

    let text = await page.text();
    let start = text.indexOf('<div class="mw-parser-output">');
    if(start < 0){return reply(request, 404, {error: "That D&D Wiki page has no article on it."});}
    let end = text.indexOf("<!-- \nNewPP limit report", start);
    if(end < 0){end = text.indexOf('<div class="printfooter"', start);}
    let html = text.slice(start, end < 0 ? undefined : end);
    let title = decodeEntities((text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? name).replace(/<[^>]+>/g, "").trim());

    let wanted = params.get("image");
    if(wanted == null){return reply(request, 200, {title, url: pageUrl, html});}

    //Only a picture this page shows
    let shown = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => new URL(m[1].replace(/&amp;/g, "&"), DANDWIKI).href);
    let target;
    try{target = new URL(wanted, DANDWIKI);}catch(error){return reply(request, 400, {error: "That isn't a picture link."});}
    if(target.protocol != "https:" || !shown.includes(target.href)){return reply(request, 400, {error: "That picture isn't on this D&D Wiki page."});}

    let picture;
    try{picture = await fetch(target.href, {headers: {"User-Agent": "Mozilla/5.0", "Accept": "image/*"}, cf: {cacheTtl: 86400, cacheEverything: true}});}
    catch(error){return reply(request, 502, {error: `Couldn't reach the picture: ${error.message}`});}

    let type = picture.headers.get("Content-Type") ?? "";
    if(!picture.ok){return reply(request, 502, {error: `The picture answered ${picture.status}.`});}
    if(!type.startsWith("image/")){return reply(request, 415, {error: "That link isn't a picture."});}
    let bytes = await picture.arrayBuffer();
    if(bytes.byteLength > IMAGE_MAX_BYTES){return reply(request, 413, {error: "That picture is too big."});}
    return new Response(bytes, {status: 200, headers: {"Content-Type": type, "Cache-Control": "public, max-age=86400", ...corsHeaders(request)}});
}

/** The block number from ?id=123 or ?url=<any link ending in /block/123>. */
function blockId(params)
{
    let id = params.get("id");
    if(id){return /^\d+$/.test(id.trim()) ? id.trim() : null;}
    let match = (params.get("url") ?? "").match(/\/block\/(\d+)/);
    return match ? match[1] : null;
}

function corsHeaders(request)
{
    let origin = request.headers.get("Origin") ?? "";
    if(!ALLOWED_ORIGINS.some((pattern) => pattern.test(origin))){return {};}
    return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Vary": "Origin",
    };
}

function reply(request, status, body)
{
    return new Response(JSON.stringify(body), {status, headers: {"Content-Type": "application/json; charset=utf-8", ...corsHeaders(request)}});
}

/* ------------------------------------------------------------------------------------ *
 *  Spells from Open5e, in the sites' spells.json format                                 *
 * ------------------------------------------------------------------------------------ */

const OPEN5E_SPELLS = "https://api.open5e.com/v2/spells/";
const CASTING_TIMES = {"reaction": "1 Reaction", "bonus-action": "1 Bonus Action", "action": "1 Action", "turn": "1 Turn", "round": "1 Round",
    "1minute": "1 Minute", "5minutes": "5 Minutes", "10minutes": "10 Minutes", "1hour": "1 Hour", "4hours": "4 Hours", "7hours": "7 Hours",
    "8hours": "8 Hours", "9hours": "9 Hours", "12hours": "12 Hours", "24hours": "24 Hours", "1week": "1 Week"};
const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"];

/** Open5e text is markdown: plain text, kept safe for the cards' innerHTML. */
function plainText(text)
{
    return String(text ?? "")
        .replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/\*\*|__|(?<!\w)[*_]|[*_](?!\w)/g, "")
        .replace(/\r/g, "")
        .replace(/\n{2,}/g, "\n")
        .trim();
}

/**
 * Adds the dashboard's roll codes to a spell, the way the hand-written spells use them:
 *   spell attack:  first damage dice -> {@damage 2d10}
 *   saving throw:  first damage dice -> {@save 8d6}   (no damage: "saving throw {@save}")
 *   healing:       "1d8 + your spellcasting ability modifier" -> {@damage 1d8+$spellBonus$}
 *   upcasting:     "increases by 1d6 for each slot level above 3rd" -> {@scaledamage 8d6|3-9|1d6}
 */
function codeSpell(desc, higher, s)
{
    let level = parseInt(s.level) || 0;
    let healing = /regains?\b[^.]*hit points/i.test(desc) && !s.attack_roll && !s.saving_throw_ability;
    let code = s.attack_roll ? "@damage" : s.saving_throw_ability ? "@save" : healing ? "@damage" : null;
    let base = null;

    if(code)
    {
        let dice = /(\d+d\d+)(\s*\+\s*your spellcasting ability modifier)?/i;
        let found = desc.match(dice);

        if(found)
        {
            base = found[1] + (found[2] ? "+$spellBonus$" : "");
            desc = desc.replace(found[0], `{${code} ${base}}`);
        }

        else if(code == "@save")
        {
            desc = desc.replace(/saving throws?\b/i, (words) => `${words} {@save}`);
        }
    }

    if(higher && base && level > 0)
    {
        let step = higher.match(/(?:increases?|heals?) by (\d+d\d+)(?=[^.]*for (?:each|every) (?:spell )?slot level above)/i);
        if(step){higher = higher.replace(step[1], `{@scaledamage ${base}|${level}-9|${step[1]}}`);}
    }

    return higher ? `${desc}\n${higher}` : desc;
}

/** One Open5e spell -> the sites' spell entry. */
function toSiteSpell(s)
{
    let components = [];
    if(s.verbal){components.push("v");}
    if(s.somatic){components.push("s");}
    if(s.material){components.push(s.material_specified ? `m: ${plainText(s.material_specified).replace(/\.$/, "").replace(/^./, (c) => c.toLowerCase())}` : "m");}

    let castTime = CASTING_TIMES[s.casting_time] ?? String(s.casting_time ?? "");
    if(s.ritual){castTime += " (Ritual)";}

    return {
        name: s.name,
        level: String(s.level ?? 0),
        castTime,
        range: String(s.range_text ?? ""),
        duration: String(s.duration ?? "").replace(/^instantaneous$/i, "Instantaneous"),
        components: components.join(", "),
        concentration: s.concentration ? "true" : "false",
        description: codeSpell(plainText(s.desc), plainText(s.higher_level), s),
    };
}

/** The best Open5e match for a spell name: the 2014 SRD first, then other 5e-2014 books, then 2024, then anything. */
async function findOpen5eSpell(name)
{
    let response = await fetch(`${OPEN5E_SPELLS}?name__iexact=${encodeURIComponent(name)}&limit=20`, {cf: {cacheTtl: 86400, cacheEverything: true}});
    if(!response.ok){throw new Error(`Open5e answered ${response.status}`);}
    let results = (await response.json())?.results ?? [];

    //Nothing by that exact name: try names containing it ("acid arr" -> Acid Arrow)
    if(results.length == 0 && name.length >= 3)
    {
        let partial = await fetch(`${OPEN5E_SPELLS}?name__icontains=${encodeURIComponent(name)}&limit=50`, {cf: {cacheTtl: 86400, cacheEverything: true}});
        if(partial.ok)
        {
            let target = name.toLowerCase();
            results = ((await partial.json())?.results ?? []).filter((s) => nameScore(s?.name, target) !== null);
            results.sort((a, b) => nameScore(a.name, target) - nameScore(b.name, target));
            let bestScore = results.length ? nameScore(results[0].name, target) : null;
            let bestName = results[0]?.name;
            results = results.filter((s) => nameScore(s.name, target) == bestScore && s.name == bestName);
        }
    }

    let rank = (s) =>
    {
        let doc = s?.document?.key ?? "";
        let system = s?.document?.gamesystem?.key ?? "";
        if(doc == "srd-2014" || doc == "srd"){return 0;}
        if(system == "5e-2014"){return 1;}
        if(doc == "srd-2024"){return 2;}
        return 3;
    };
    results.sort((a, b) => rank(a) - rank(b));
    return results[0] ?? null;
}

async function storedSpells(env)
{
    if(!env?.SPELLS){return {};}
    return (await env.SPELLS.get("all", {type: "json"})) ?? {};
}

/** The stored spell with this name (any level, any capitalisation): {level, key, spell} or null. */
function findStored(all, name)
{
    let target = name.trim().toLowerCase();
    for(let [level, list] of Object.entries(all))
    {
        for(let [key, spell] of Object.entries(list ?? {}))
        {
            if(key.toLowerCase() == target){return {level, key, spell};}
        }
    }
    return null;
}

async function handleSpell(request, env, params)
{
    let name = (params.get("name") ?? "").replace(/\s+/g, " ").trim();
    if(!/^[A-Za-z][A-Za-z '’\-/]{1,59}$/.test(name)){return reply(request, 400, {error: "Give a spell name, e.g. ?name=Fireball"});}

    let all = await storedSpells(env);
    let have = findStored(all, name);
    if(have){return reply(request, 200, {level: have.level, spell: have.spell, added: false});}

    let found;
    try{found = await findOpen5eSpell(name);}
    catch(error){return reply(request, 502, {error: `Couldn't reach Open5e: ${error.message}`});}
    if(!found){return reply(request, 404, {error: `${name} isn't on Open5e.`});}

    let spell = toSiteSpell(found);
    let saved = false;

    if(env?.SPELLS)
    {
        all = await storedSpells(env); //Fresh copy, in case another lookup saved meanwhile
        (all[spell.level] ??= {})[spell.name] = spell;
        await env.SPELLS.put("all", JSON.stringify(all));
        saved = true;
    }

    return reply(request, 200, {level: spell.level, spell, added: saved, source: found?.document?.display_name ?? found?.document?.name ?? "Open5e"});
}

/**
 * A description that may have formatting from the sites' formatting toolbar: only the toolbar's
 * own tags are kept (b, strong, i, em, u, s, h3-h5, ul, ol, li, div, p, br, hr, span, table,
 * colgroup, col, thead, tbody, tr, th, td), with only centre/right alignment, plain #hex /
 * rgb() colours, the toolbar's fonts and size words on spans, % widths on tables and columns,
 * a % left margin on tables and px heights on rows; every other "<" or ">" is escaped, so nothing can run as HTML.
 */
function richSafe(value, max)
{
    const TAGS = /^(b|strong|i|em|u|s|h3|h4|h5|ul|ol|li|div|p|br|hr|span|table|colgroup|col|thead|tbody|tr|th|td)$/;
    const FONTS = ["im fell english", "im fell english sc", "medievalsharp", "uncial antiqua", "cinzel", "caveat", "arial", "courier new"];
    const SIZES = ["x-small", "small", "large", "x-large", "xx-large", "xxx-large"];
    const ALIGNABLE = /^(div|p|li|ul|ol|h3|h4|h5|td|th)$/;
    const COLOUR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+%?\s*)?\))$/;
    let s = String(value ?? "").replace(/\r/g, "").trim().slice(0, max);

    return s.split(/(<[^<>]*>)/).map((part) =>
    {
        let tag = part.match(/^<(\/?)([a-z0-9]+)\b([^>]*)>$/i);
        if(!tag || !TAGS.test(tag[2].toLowerCase())){return part.replace(/</g, "&lt;").replace(/>/g, "&gt;");}

        let name = tag[2].toLowerCase();
        if(tag[1]){return `</${name}>`;}

        let style = (tag[3].match(/style\s*=\s*"([^"]*)"/i) ?? [])[1] ?? "";
        if(!style){style = (tag[3].match(/style\s*=\s*'([^']*)'/i) ?? [])[1] ?? "";}
        style = style.replace(/&quot;|&#39;/g, "'"); //Quotes inside the style (font names) as plain ' 
        let keep = [];
        for(let rule of style.split(";"))
        {
            let [prop, ...rest] = rule.split(":");
            let val = rest.join(":").trim().toLowerCase();
            prop = (prop ?? "").trim().toLowerCase();
            if(prop == "text-align" && ALIGNABLE.test(name) && (val == "center" || val == "right")){keep.push(`text-align: ${val};`);}
            if((prop == "color" || prop == "background-color") && name == "span" && COLOUR.test(val)){keep.push(`${prop}: ${val};`);}
            if(prop == "font-family" && name == "span" && FONTS.includes(val.split(",")[0].replace(/["']/g, "").trim()) && /^[a-z ,'-]+$/.test(val)){keep.push(`font-family: ${val};`);}
            if(prop == "font-size" && name == "span" && SIZES.includes(val)){keep.push(`font-size: ${val};`);}
            if(prop == "font-size" && name == "span" && /^\d+(\.\d+)?px$/.test(val) && parseFloat(val) >= 8 && parseFloat(val) <= 72){keep.push(`font-size: ${Math.round(parseFloat(val))}px;`);}
            if(prop == "width" && (name == "table" || name == "col") && /^\d+(\.\d+)?%$/.test(val) && parseFloat(val) <= 100){keep.push(`width: ${val};`);}
            if(prop == "margin-left" && name == "table" && /^\d+(\.\d+)?%$/.test(val) && parseFloat(val) <= 85){keep.push(`margin-left: ${val};`);}
            if(prop == "height" && name == "tr" && /^\d+(\.\d+)?px$/.test(val) && parseFloat(val) <= 800){keep.push(`height: ${val};`);}
        }
        //Checklists: class rtChecklist on a bullet list, rtDone on a ticked item (nothing else)
        let classes = ((tag[3].match(/class\s*=\s*"([^"]*)"/i) ?? tag[3].match(/class\s*=\s*'([^']*)'/i) ?? [])[1] ?? "").split(/\s+/);
        let cls = name == "ul" && classes.includes("rtChecklist") ? ` class="rtChecklist"` : name == "li" && classes.includes("rtDone") ? ` class="rtDone"` : "";
        return `<${name}${cls}${keep.length ? ` style="${keep.join(" ")}"` : ""}>`;
    }).join("");
}

/** A spell sent from the DM Site: only the known fields, as short plain text (nothing that could run as HTML). */
function cleanSpell(input)
{
    let text = (value, max) => String(value ?? "").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "").trim().slice(0, max);
    let spell = {
        name: text(input?.name, 60).replace(/[.#$\[\]\/]/g, ""),
        level: String(parseInt(input?.level)),
        castTime: text(input?.castTime, 120),
        range: text(input?.range, 120),
        components: text(input?.components, 300),
        duration: text(input?.duration, 120),
        concentration: input?.concentration === true || input?.concentration == "true" ? "true" : "false",
        description: richSafe(input?.description, 8000), //Formatting kept, anything else escaped
    };
    if(!/^[A-Za-z][A-Za-z0-9 '’\-:(),&]{1,59}$/.test(spell.name)){return null;}
    if(!/^[0-9]$/.test(spell.level)){return null;}
    if(spell.description == ""){return null;}
    return spell;
}

async function handleSaveSpell(request, env)
{
    let origin = request.headers.get("Origin") ?? "";
    if(!ALLOWED_ORIGINS.some((pattern) => pattern.test(origin))){return reply(request, 403, {error: "Only the D&D sites can add spells."});}
    if(!env?.SPELLS){return reply(request, 500, {error: "The Worker has no SPELLS KV namespace bound."});}

    let body;
    try{body = await request.json();}
    catch(error){return reply(request, 400, {error: "Send the spell as JSON."});}

    let spell = cleanSpell(body?.spell);
    if(!spell){return reply(request, 400, {error: "The spell needs a name, a level from 0 to 9 and a description."});}

    let all = await storedSpells(env);
    for(let list of Object.values(all)) //Same name at another level: replace it
    {
        for(let key of Object.keys(list ?? {})){if(key.toLowerCase() == spell.name.toLowerCase()){delete list[key];}}
    }
    (all[spell.level] ??= {})[spell.name] = spell;
    await env.SPELLS.put("all", JSON.stringify(all));
    return reply(request, 200, {level: spell.level, spell, added: true});
}

/* ------------------------------------------------------------------------------------ *
 *  Abilities (class features and feats) from Open5e, in the sites' actions.json format  *
 * ------------------------------------------------------------------------------------ */

const OPEN5E_CLASSES = "https://api.open5e.com/v2/classes/?document__gamesystem__key=5e-2014&limit=100";
const OPEN5E_FEATS = "https://api.open5e.com/v2/feats/";

/** Roll codes for a feature, like the hand-written ones: saves -> {@save 2d6}, healing -> {@sDice 1d10}. */
function codeAbility(desc)
{
    let dice = /\d+d\d+(?:\s*[+-]\s*\d+)?/;
    let first = desc.match(dice);
    if(!first){return desc;}
    let roll = first[0].replace(/\s+/g, "");
    if(/saving throw/i.test(desc)){return desc.replace(first[0], `{@save ${roll}}`);}
    if(/regains?\b[^.]*hit points/i.test(desc)){return desc.replace(first[0], `{@sDice ${roll}}`);}
    return desc;
}

/** How well a name matches what was typed: 0 exact, 1 starts with it, 2 contains it, null no match. */
function nameScore(name, target)
{
    let n = String(name ?? "").toLowerCase();
    if(n == target){return 0;}
    if(n.startsWith(target)){return 1;}
    if(n.includes(target)){return 2;}
    return null;
}

/** The best class feature for `target`: the given class (and its subclasses) first, then any class. */
async function findClassFeature(target, wantedClass)
{
    let response = await fetch(OPEN5E_CLASSES, {cf: {cacheTtl: 86400, cacheEverything: true}});
    if(!response.ok){throw new Error(`Open5e answered ${response.status}`);}
    let classes = (await response.json())?.results ?? [];
    let wanted = String(wantedClass ?? "").toLowerCase();
    let best = null;

    for(let c of classes)
    {
        let base = c?.subclass_of?.name ?? c?.name ?? "";
        let ours = base.toLowerCase() == wanted ? 0 : 1;

        for(let f of c?.features ?? [])
        {
            if(f?.feature_type && f.feature_type != "CLASS_LEVEL_FEATURE"){continue;}
            if(!f?.desc || f.desc == "[Column data]"){continue;}
            let score = nameScore(f.name, target);
            if(score === null){continue;}
            let rank = ours * 10 + score; //This class beats an exact match in another class
            if(!best || rank < best.rank){best = {rank, tag: base, feature: f, source: c?.document?.display_name ?? ""};}
        }
    }

    return best;
}

async function findFeat(target)
{
    let response = await fetch(`${OPEN5E_FEATS}?name__icontains=${encodeURIComponent(target)}&limit=20`, {cf: {cacheTtl: 86400, cacheEverything: true}});
    if(!response.ok){throw new Error(`Open5e answered ${response.status}`);}
    let feats = (await response.json())?.results ?? [];
    let best = null;

    for(let f of feats)
    {
        let score = nameScore(f?.name, target);
        if(score === null){continue;}
        let srd = (f?.document?.gamesystem?.key ?? "") == "5e-2014" ? 0 : 5;
        if(!best || score + srd < best.rank){best = {rank: score + srd, feat: f};}
    }

    return best?.feat ?? null;
}

async function storedAbilities(env)
{
    if(!env?.SPELLS){return {};}
    return (await env.SPELLS.get("abilities", {type: "json"})) ?? {};
}

async function handleAbility(request, env, params)
{
    let name = (params.get("name") ?? "").replace(/\s+/g, " ").trim();
    let wantedClass = (params.get("class") ?? "").trim();
    if(!/^[A-Za-z][A-Za-z0-9 '’\-/:()]{1,59}$/.test(name)){return reply(request, 400, {error: "Give an ability name, e.g. ?name=Rage&class=Barbarian"});}
    let target = name.toLowerCase();

    //Already added (exact name)?
    let all = await storedAbilities(env);
    for(let [tag, list] of Object.entries(all))
    {
        for(let [key, ability] of Object.entries(list ?? {}))
        {
            if(key.toLowerCase() == target){return reply(request, 200, {tag, ability, added: false});}
        }
    }

    let tag, ability, source;

    try
    {
        let feature = await findClassFeature(target, wantedClass);

        if(feature)
        {
            tag = feature.tag;
            source = feature.source;
            ability = {name: feature.feature.name, description: codeAbility(plainText(feature.feature.desc))};
        }

        else
        {
            let feat = await findFeat(target);
            if(feat)
            {
                tag = "Misc";
                source = feat?.document?.display_name ?? "";
                let benefits = (feat.benefits ?? []).map((b) => plainText(b?.desc)).filter(Boolean);
                let desc = [plainText(feat.desc), ...benefits.map((b) => `{@Choice} ${b}`)].filter(Boolean).join("\n");
                if(feat.prerequisite){desc = `Prerequisite: ${plainText(feat.prerequisite)}\n${desc}`;}
                ability = {name: feat.name, description: codeAbility(desc)};
            }
        }
    }

    catch(error)
    {
        return reply(request, 502, {error: `Couldn't reach Open5e: ${error.message}`});
    }

    if(!ability){return reply(request, 404, {error: `Nothing called ${name} on Open5e.`});}

    ability.level = tag; //The sites' actions keep their tag in "level"
    let saved = false;

    if(env?.SPELLS)
    {
        all = await storedAbilities(env);
        (all[tag] ??= {})[ability.name] = ability;
        await env.SPELLS.put("abilities", JSON.stringify(all));
        saved = true;
    }

    return reply(request, 200, {tag, ability, added: saved, source: source || "Open5e"});
}

/** An ability sent from the sites: only the known fields, as short plain text. */
function cleanAbility(input)
{
    let text = (value, max) => String(value ?? "").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "").trim().slice(0, max);
    let ability = {
        name: text(input?.name, 60).replace(/[.#$\[\]\/]/g, ""),
        level: text(input?.level ?? input?.tag, 40).replace(/[.#$\[\]\/]/g, ""),
        description: richSafe(input?.description, 8000), //Formatting kept, anything else escaped
    };
    if(!/^[A-Za-z0-9][A-Za-z0-9 '’\-:(),&+]{0,59}$/.test(ability.name)){return null;}
    if(!/^[A-Za-z0-9][A-Za-z0-9 '’\-&]{0,39}$/.test(ability.level)){return null;}
    if(ability.description == ""){return null;}
    return ability;
}

async function handleSaveAbility(request, env)
{
    let origin = request.headers.get("Origin") ?? "";
    if(!ALLOWED_ORIGINS.some((pattern) => pattern.test(origin))){return reply(request, 403, {error: "Only the D&D sites can add abilities."});}
    if(!env?.SPELLS){return reply(request, 500, {error: "The Worker has no SPELLS KV namespace bound."});}

    let body;
    try{body = await request.json();}
    catch(error){return reply(request, 400, {error: "Send the ability as JSON."});}

    let ability = cleanAbility(body?.ability);
    if(!ability){return reply(request, 400, {error: "The ability needs a name, a tag and a description."});}

    let all = await storedAbilities(env);
    for(let list of Object.values(all)) //Same name under another tag: replace it
    {
        for(let key of Object.keys(list ?? {})){if(key.toLowerCase() == ability.name.toLowerCase()){delete list[key];}}
    }
    for(let tag of Object.keys(all)){if(Object.keys(all[tag]).length == 0){delete all[tag];}}
    (all[ability.level] ??= {})[ability.name] = ability;
    await env.SPELLS.put("abilities", JSON.stringify(all));
    return reply(request, 200, {tag: ability.level, ability, added: true});
}

/* ------------------------------------------------------------------------------------ *
 *  Spell search: dnd2024.wikidot.com, Open5e and D&D Wiki                               *
 * ------------------------------------------------------------------------------------ */

const WIKIDOT = "https://dnd2024.wikidot.com";
const WIKIDOT_HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; axol-apps spell search)", "Accept": "text/html"};
const SPELL_PAGE = /\s*\(5e Spell\)$/i;
let wikidotList = null; //[{id, name, level}], kept while this Worker stays warm

/** Every spell on dnd2024.wikidot.com, from its All Spells page (one tab per level). */
async function wikidotSpells()
{
    if(wikidotList){return wikidotList;}
    let page = await fetch(`${WIKIDOT}/spell:all`, {headers: WIKIDOT_HEADERS, cf: {cacheTtl: 86400, cacheEverything: true}});
    if(!page.ok){throw new Error(`dnd2024.wikidot.com answered ${page.status}`);}
    let html = await page.text();
    let list = [];
    let seen = new Set();
    let tabs = html.split(/<div id="wiki-tab-0-(\d+)"/);
    for(let k = 1; k < tabs.length; k += 2)
    {
        let level = String(parseInt(tabs[k]));
        for(let m of tabs[k + 1].matchAll(/<td><a href="\/spell:([a-z0-9-]+)">([^<]+)<\/a><\/td>/g))
        {
            if(seen.has(m[1])){continue;}
            seen.add(m[1]);
            list.push({id: m[1], name: decodeEntities(m[2]).trim(), level});
        }
    }
    if(list.length == 0){throw new Error("couldn't read dnd2024.wikidot.com's spell list");}
    wikidotList = list;
    return list;
}

/** How well a name matches the search: 0 the same, 1 starts with it, 2 has a word starting with it, 3 contains it, null not at all. */
function searchRank(name, target)
{
    let n = String(name ?? "").toLowerCase();
    if(n == target){return 0;}
    if(n.startsWith(target)){return 1;}
    if(n.split(/[\s/'(-]+/).some((w) => w.startsWith(target))){return 2;}
    return n.includes(target) ? 3 : null;
}

async function handleSpellSearch(request, params)
{
    let q = (params.get("q") ?? "").replace(/\s+/g, " ").trim();
    if(q.length < 2 || q.length > 60){return reply(request, 400, {error: "Type 2 to 60 letters to search for."});}
    let target = q.toLowerCase();

    let fromWikidot = wikidotSpells().then((list) => list.filter((s) => searchRank(s.name, target) !== null)
        .map((s) => ({source: "wikidot", id: s.id, name: s.name, level: s.level, book: "D&D 2024 Wiki"})));

    let fromOpen5e = fetch(`${OPEN5E_SPELLS}?name__icontains=${encodeURIComponent(q)}&limit=40&fields=key,name,level,document`, {cf: {cacheTtl: 86400, cacheEverything: true}})
        .then(async (response) =>
        {
            if(!response.ok){throw new Error(`Open5e answered ${response.status}`);}
            return ((await response.json())?.results ?? []).map((s) => ({source: "open5e", id: s.key, name: s.name, level: String(s.level ?? ""), book: s.document?.name ?? "Open5e"}));
        });

    let fromWiki = fetch(`${DANDWIKI}/w/index.php?search=${encodeURIComponent(`${q} 5e spell`)}&title=Special%3ASearch&fulltext=1&ns0=1&limit=60`,
        {headers: DANDWIKI_HEADERS, cf: {cacheTtl: 3600, cacheEverything: true}})
        .then(async (response) =>
        {
            if(!response.ok){throw new Error(`D&D Wiki answered ${response.status}`);}
            let html = await response.text();
            let found = [];
            for(let m of html.matchAll(/class="mw-search-result-heading"><a href="\/wiki\/([^"]+)"[^>]*title="([^"]+)"/g))
            {
                let title = decodeEntities(m[2]);
                if(SPELL_PAGE.test(title) && !found.some((f) => f.id == decodeURIComponent(m[1]))){found.push({source: "dandwiki", id: decodeURIComponent(m[1]), name: title.replace(SPELL_PAGE, ""), level: "", book: "D&D Wiki homebrew"});}
            }
            return found.filter((s) => searchRank(s.name, target) !== null);
        });

    let names = {wikidot: "dnd2024.wikidot.com", open5e: "Open5e", dandwiki: "D&D Wiki"};
    let settled = await Promise.allSettled([fromWikidot, fromOpen5e, fromWiki]);
    let results = [];
    let errors = [];
    settled.forEach((r, k) =>
    {
        let source = ["wikidot", "open5e", "dandwiki"][k];
        if(r.status == "fulfilled"){results.push(...r.value);}
        else{errors.push(`Couldn't search ${names[source]}: ${r.reason?.message ?? r.reason}`);}
    });

    //Best name matches first; for the same match, the 2024 wiki, then Open5e, then D&D Wiki
    let order = {wikidot: 0, open5e: 1, dandwiki: 2};
    results = results.map((r, k) => ({...r, k})).sort((a, b) => searchRank(a.name, target) - searchRank(b.name, target) || order[a.source] - order[b.source] || a.k - b.k)
        .slice(0, 40).map(({k, ...r}) => r);
    return reply(request, 200, {results, errors});
}

/** An article's HTML -> text lines, the same as copying it: paragraphs keep a blank line between them, table cells a tab. */
function articleText(html)
{
    let text = html.replace(/<!--[\s\S]*?-->/g, "");
    for(let tag of SKIP_TAGS){text = text.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}\\s*>`, "gi"), " ");}
    text = text
        .replace(/<tr\b[\s\S]*?<\/tr\s*>/gi, (row) => row.replace(/\s*\n\s*/g, " ")) //A table row stays one line
        .replace(/<\/t[dh]\s*>/gi, "\u0002")
        .replace(/<\/p\s*>/gi, "</p>\n\u0001\n")
        .replace(new RegExp(`<\\/?(?:${BLOCK_TAGS})\\b[^>]*>`, "gi"), "\n")
        .replace(/<[^>]*>/g, "");
    text = decodeEntities(text);
    let lines = [];
    for(let raw of text.split("\n"))
    {
        let line = raw.replace(/[ \r\u00a0]+/g, " ").replace(/\s*\u0002\s*/g, "\t").replace(/\t+$/, "").trim();
        if(line == "\u0001"){if(lines.length && lines[lines.length - 1] != ""){lines.push("");} continue;}
        line = line.replace(/\u0001/g, "").trim();
        if(line){lines.push(line);}
    }
    while(lines.length && lines[lines.length - 1] == ""){lines.pop();}
    return lines.join("\n");
}

async function handleSpellText(request, params)
{
    let source = params.get("source");
    let id = (params.get("id") ?? "").trim();

    if(source == "wikidot")
    {
        if(!/^[a-z0-9-]{1,80}$/.test(id)){return reply(request, 400, {error: "That isn't a dnd2024.wikidot.com spell."});}
        let url = `${WIKIDOT}/spell:${id}`;
        let page;
        try{page = await fetch(url, {headers: WIKIDOT_HEADERS, cf: {cacheTtl: 3600, cacheEverything: true}});}
        catch(error){return reply(request, 502, {error: `Couldn't reach dnd2024.wikidot.com: ${error.message}`});}
        if(!page.ok){return reply(request, page.status == 404 ? 404 : 502, {error: `dnd2024.wikidot.com answered ${page.status}.`});}
        let html = await page.text();
        let start = html.indexOf('<div id="page-content"');
        if(start < 0){return reply(request, 404, {error: "That page has no spell on it."});}
        let end = ["page-info-break", "page-tags", "page-options-bottom"].map((m) => html.indexOf(m, start)).filter((n) => n > 0).sort((a, b) => a - b)[0];
        if(end){end = html.lastIndexOf("<", end);}
        let name = decodeEntities((html.match(/<div[^>]*class="page-title[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? html.match(/<title>([^<]*?)(?:\s*-\s*[^<-]*)?<\/title>/)?.[1] ?? id).replace(/<[^>]+>/g, "").trim());
        return reply(request, 200, {name, url, text: `${name}\n${articleText(html.slice(start, end))}`});
    }

    if(source == "dandwiki")
    {
        let name = id.replace(/ /g, "_");
        if(!name || name.length > 200 || /[<>\[\]{}|#\n]/.test(name) || !/\(5e_Spell\)$/i.test(name)){return reply(request, 400, {error: "That isn't a D&D Wiki spell page."});}
        let url = `${DANDWIKI}/wiki/${encodeURIComponent(name).replace(/%2F/g, "/").replace(/%3A/g, ":")}`;
        let page;
        try{page = await fetch(url, {headers: DANDWIKI_HEADERS, cf: {cacheTtl: 3600, cacheEverything: true}});}
        catch(error){return reply(request, 502, {error: `Couldn't reach D&D Wiki: ${error.message}`});}
        if(!page.ok){return reply(request, page.status == 404 ? 404 : 502, {error: `D&D Wiki answered ${page.status}.`});}
        let html = await page.text();
        let start = html.indexOf('<div class="mw-parser-output">');
        if(start < 0){return reply(request, 404, {error: "That D&D Wiki page has no article on it."});}
        let end = html.indexOf("<!-- \nNewPP limit report", start);
        if(end < 0){end = html.indexOf('<div class="printfooter"', start);}
        let lines = articleText(html.slice(start, end < 0 ? undefined : end)).split("\n")
            .filter((l) => !/^(back to main page|<vote\b|jump to (navigation|search))/i.test(l));
        let title = name.replace(/_/g, " ").replace(SPELL_PAGE, "");
        if(lines[0]?.trim() == title){lines.shift();} //The article starts with the name again
        return reply(request, 200, {name: title, url, text: [title, ...lines].join("\n")});
    }

    if(source == "open5e")
    {
        if(!/^[A-Za-z0-9_.-]{1,120}$/.test(id)){return reply(request, 400, {error: "That isn't an Open5e spell."});}
        let response;
        try{response = await fetch(`${OPEN5E_SPELLS}${encodeURIComponent(id)}/`, {cf: {cacheTtl: 86400, cacheEverything: true}});}
        catch(error){return reply(request, 502, {error: `Couldn't reach Open5e: ${error.message}`});}
        if(!response.ok){return reply(request, response.status == 404 ? 404 : 502, {error: `Open5e answered ${response.status}.`});}
        let s = await response.json();
        return reply(request, 200, {name: s.name, url: `https://open5e.com/spells/${encodeURIComponent(id)}`, spell: toSiteSpell(s)});
    }

    return reply(request, 400, {error: "Give source=wikidot, open5e or dandwiki."});
}

/* ------------------------------------------------------------------------------------ *
 *  Ability search: class features, subclasses and feats                                 *
 * ------------------------------------------------------------------------------------ */

const WIKIDOT_CLASSES = ["artificer", "barbarian", "bard", "cleric", "druid", "fighter", "monk", "paladin", "ranger", "rogue", "sorcerer", "warlock", "wizard"];
const OPEN5E_CLASSES_2024 = "https://api.open5e.com/v2/classes/?document__key=srd-2024&limit=100";
const FEAT_PAGE = /\s*\(5e Feat\)$/i;
let wikidotAbilityList = null; //[{id, name, kind, book}]

/** A wikidot page's article: from page-content to the page's info line. */
function wikidotArticle(html)
{
    let start = html.indexOf('<div id="page-content"');
    if(start < 0){return "";}
    let end = ["page-info-break", "page-tags", "page-options-bottom"].map((m) => html.indexOf(m, start)).filter((n) => n > 0).sort((a, b) => a - b)[0];
    if(end){end = html.lastIndexOf("<", end);} //(The marker is inside a tag: cut before the tag)
    return html.slice(start, end);
}

/** A class or subclass page's features: every "Level 3: Improved Critical" heading and the text under it. */
function wikidotFeatures(html)
{
    let article = wikidotArticle(html);
    let parts = article.split(/(<h[1-4][^>]*>[\s\S]*?<\/h[1-4]>)/i);
    let features = [];
    for(let k = 1; k < parts.length; k += 2)
    {
        let heading = decodeEntities(parts[k].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
        let m = heading.match(/^level\s*(\d+)\s*:\s*(.+)$/i);
        if(!m || /\bsubclass\b|ability score improvement/i.test(m[2])){continue;}
        features.push({name: m[2].trim(), level: m[1], html: parts[k + 1]});
    }
    return features;
}

async function wikidotPage(path)
{
    let page = await fetch(`${WIKIDOT}/${path}`, {headers: WIKIDOT_HEADERS, cf: {cacheTtl: 86400, cacheEverything: true}});
    if(!page.ok){throw new Error(`dnd2024.wikidot.com answered ${page.status} for ${path}`);}
    return page.text();
}

/** Every feat, class feature and subclass on dnd2024.wikidot.com (the feats page and the 13 class pages). */
async function wikidotAbilities()
{
    if(wikidotAbilityList){return wikidotAbilityList;}
    let list = [];
    let feats = await wikidotPage("feat:all");
    let tabNames = [...feats.matchAll(/<li[^>]*><a href="javascript:;"><em>([^<]+)<\/em><\/a><\/li>/g)].map((m) => decodeEntities(m[1]));
    let tabs = feats.split(/<div id="wiki-tab-0-(\d+)"/);
    for(let k = 1; k < tabs.length; k += 2)
    {
        let group = tabNames[parseInt(tabs[k])] ?? "";
        for(let m of tabs[k + 1].matchAll(/<a href="\/(feat:[a-z0-9-]+)">([^<]+)<\/a>/g))
        {
            if(!list.some((e) => e.id == m[1])){list.push({source: "wikidot", id: m[1], name: decodeEntities(m[2]).trim(), kind: "feat", book: `Feat${group && group != "Common" ? ` (${group})` : ""} · D&D 2024 Wiki`});}
        }
    }

    let pages = await Promise.allSettled(WIKIDOT_CLASSES.map((c) => wikidotPage(`${c}:main`)));
    pages.forEach((r, k) =>
    {
        if(r.status != "fulfilled"){return;}
        let cls = WIKIDOT_CLASSES[k];
        let Cls = cls[0].toUpperCase() + cls.slice(1);
        for(let f of wikidotFeatures(r.value))
        {
            list.push({source: "wikidot", id: `${cls}:main#${f.name}`, name: f.name, kind: "feature", book: `${Cls} level ${f.level} · D&D 2024 Wiki`});
        }
        for(let m of r.value.matchAll(new RegExp(`<a href="\\/(${cls}:[a-z0-9-]+)">([^<]+)<\\/a>`, "g")))
        {
            if(m[1] == `${cls}:main` || list.some((e) => e.id == m[1])){continue;}
            list.push({source: "wikidot", id: m[1], name: decodeEntities(m[2]).trim(), kind: "subclass", book: `${Cls} subclass · D&D 2024 Wiki`});
        }
    });
    if(list.length == 0){throw new Error("couldn't read dnd2024.wikidot.com's feats and classes");}
    wikidotAbilityList = list;
    return list;
}

/** Open5e's classes (2014 books and the 2024 SRD), with their features. */
async function open5eClasses()
{
    let lists = await Promise.all([OPEN5E_CLASSES, OPEN5E_CLASSES_2024].map(async (url) =>
    {
        let response = await fetch(url, {cf: {cacheTtl: 86400, cacheEverything: true}});
        if(!response.ok){throw new Error(`Open5e answered ${response.status}`);}
        return (await response.json())?.results ?? [];
    }));
    return lists.flat();
}

async function handleAbilitySearch(request, params)
{
    let q = (params.get("q") ?? "").replace(/\s+/g, " ").trim();
    if(q.length < 2 || q.length > 60){return reply(request, 400, {error: "Type 2 to 60 letters to search for."});}
    let target = q.toLowerCase();
    let matches = (name) => searchRank(name, target) !== null;

    let fromWikidot = wikidotAbilities().then((list) => list.filter((e) => matches(e.name)));

    let fromOpen5e = Promise.all([
        fetch(`${OPEN5E_FEATS}?name__icontains=${encodeURIComponent(q)}&limit=30`, {cf: {cacheTtl: 86400, cacheEverything: true}})
            .then(async (response) =>
            {
                if(!response.ok){throw new Error(`Open5e answered ${response.status}`);}
                return ((await response.json())?.results ?? []).map((f) => ({source: "open5e", id: `feat:${f.key}`, name: f.name, kind: "feat",
                    book: `Feat${f.type ? ` (${f.type})` : ""} · ${f.document?.display_name ?? f.document?.name ?? "Open5e"}`}));
            }),
        open5eClasses().then((classes) =>
        {
            let found = [];
            for(let c of classes)
            {
                let base = c?.subclass_of?.name ?? c?.name ?? "";
                for(let f of c?.features ?? [])
                {
                    if(f?.feature_type && f.feature_type != "CLASS_LEVEL_FEATURE"){continue;}
                    if(!f?.desc || f.desc == "[Column data]" || !matches(f.name)){continue;}
                    found.push({source: "open5e", id: `class:${c.key}:${f.key}`, name: f.name, kind: "feature",
                        book: `${c?.subclass_of ? `${base} (${c.name})` : base} · ${c?.document?.display_name ?? "Open5e"}`});
                }
            }
            return found;
        }),
    ]).then((parts) => parts.flat());

    let fromWiki = fetch(`${DANDWIKI}/w/index.php?search=${encodeURIComponent(`${q} 5e feat`)}&title=Special%3ASearch&fulltext=1&ns0=1&limit=60`,
        {headers: DANDWIKI_HEADERS, cf: {cacheTtl: 3600, cacheEverything: true}})
        .then(async (response) =>
        {
            if(!response.ok){throw new Error(`D&D Wiki answered ${response.status}`);}
            let html = await response.text();
            let found = [];
            for(let m of html.matchAll(/class="mw-search-result-heading"><a href="\/wiki\/([^"]+)"[^>]*title="([^"]+)"/g))
            {
                let title = decodeEntities(m[2]);
                let id = decodeURIComponent(m[1]);
                if(FEAT_PAGE.test(title) && !found.some((f) => f.id == id)){found.push({source: "dandwiki", id, name: title.replace(FEAT_PAGE, ""), kind: "feat", book: "Feat · D&D Wiki homebrew"});}
            }
            return found.filter((f) => matches(f.name));
        });

    let names = {wikidot: "dnd2024.wikidot.com", open5e: "Open5e", dandwiki: "D&D Wiki"};
    let settled = await Promise.allSettled([fromWikidot, fromOpen5e, fromWiki]);
    let results = [];
    let errors = [];
    settled.forEach((r, k) =>
    {
        let source = ["wikidot", "open5e", "dandwiki"][k];
        if(r.status == "fulfilled"){results.push(...r.value);}
        else{errors.push(`Couldn't search ${names[source]}: ${r.reason?.message ?? r.reason}`);}
    });

    let order = {wikidot: 0, open5e: 1, dandwiki: 2};
    results = results.map((r, k) => ({...r, k})).sort((a, b) => searchRank(a.name, target) - searchRank(b.name, target) || order[a.source] - order[b.source] || a.k - b.k)
        .slice(0, 50).map(({k, ...r}) => r);
    return reply(request, 200, {results, errors});
}

async function handleAbilityText(request, params)
{
    let source = params.get("source");
    let id = (params.get("id") ?? "").trim();

    if(source == "wikidot")
    {
        let m = id.match(/^([a-z]+:[a-z0-9-]{1,80})(?:#(.{1,80}))?$/);
        if(!m || !/^(feat|artificer|barbarian|bard|cleric|druid|fighter|monk|paladin|ranger|rogue|sorcerer|warlock|wizard):/.test(m[1])){return reply(request, 400, {error: "That isn't a dnd2024.wikidot.com feat or class page."});}
        let url = `${WIKIDOT}/${m[1]}`;
        let html;
        try{html = await wikidotPage(m[1]);}
        catch(error){return reply(request, 502, {error: error.message});}
        let title = decodeEntities((html.match(/<div[^>]*class="page-title[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? m[1]).replace(/<[^>]+>/g, "").trim());
        let cls = m[1].split(":")[0];
        let Cls = cls[0].toUpperCase() + cls.slice(1);

        if(cls == "feat"){return reply(request, 200, {name: title, url, text: `${title}\nFeat\n${articleText(wikidotArticle(html))}`});}

        let features = wikidotFeatures(html).map((f) => ({name: f.name, text: `${f.name} (${Cls})\n${articleText(f.html)}`}));
        if(m[2])
        {
            let one = features.find((f) => f.name.toLowerCase() == m[2].toLowerCase());
            if(!one){return reply(request, 404, {error: `${m[2]} isn't on the ${Cls} page any more.`});}
            return reply(request, 200, {name: one.name, url, text: one.text});
        }
        return reply(request, 200, {name: title, url, features});
    }

    if(source == "dandwiki")
    {
        let name = id.replace(/ /g, "_");
        if(!name || name.length > 200 || /[<>\[\]{}|#\n]/.test(name) || !/\(5e_Feat\)$/i.test(name)){return reply(request, 400, {error: "That isn't a D&D Wiki feat page."});}
        let url = `${DANDWIKI}/wiki/${encodeURIComponent(name).replace(/%2F/g, "/").replace(/%3A/g, ":")}`;
        let page;
        try{page = await fetch(url, {headers: DANDWIKI_HEADERS, cf: {cacheTtl: 3600, cacheEverything: true}});}
        catch(error){return reply(request, 502, {error: `Couldn't reach D&D Wiki: ${error.message}`});}
        if(!page.ok){return reply(request, page.status == 404 ? 404 : 502, {error: `D&D Wiki answered ${page.status}.`});}
        let html = await page.text();
        let start = html.indexOf('<div class="mw-parser-output">');
        if(start < 0){return reply(request, 404, {error: "That D&D Wiki page has no article on it."});}
        let end = html.indexOf("<!-- \nNewPP limit report", start);
        if(end < 0){end = html.indexOf('<div class="printfooter"', start);}
        let lines = articleText(html.slice(start, end < 0 ? undefined : end)).split("\n")
            .filter((l) => !/^(back to main page|<vote\b|jump to (navigation|search))/i.test(l));
        let title = name.replace(/_/g, " ").replace(FEAT_PAGE, "");
        if(lines[0]?.trim() == title){lines.shift();}
        return reply(request, 200, {name: title, url, text: [`${title}`, "Feat", ...lines].join("\n")});
    }

    if(source == "open5e")
    {
        let feat = id.match(/^feat:([A-Za-z0-9_.-]{1,120})$/);
        let feature = id.match(/^class:([A-Za-z0-9_.-]{1,120}):([A-Za-z0-9_.-]{1,160})$/);
        try
        {
            if(feat)
            {
                let response = await fetch(`${OPEN5E_FEATS}${encodeURIComponent(feat[1])}/`, {cf: {cacheTtl: 86400, cacheEverything: true}});
                if(!response.ok){return reply(request, response.status == 404 ? 404 : 502, {error: `Open5e answered ${response.status}.`});}
                let f = await response.json();
                let benefits = (f.benefits ?? []).map((b) => plainText(b?.desc)).filter(Boolean);
                let desc = [plainText(f.desc), ...benefits.map((b) => `{@Choice} ${b}`)].filter(Boolean).join("\n");
                if(f.prerequisite){desc = `Prerequisite: ${plainText(f.prerequisite)}\n${desc}`;}
                return reply(request, 200, {name: f.name, url: `https://open5e.com/feats/${encodeURIComponent(feat[1])}`, tag: "Misc", ability: {name: f.name, description: codeAbility(desc)}});
            }
            if(feature)
            {
                let classes = await open5eClasses();
                let c = classes.find((x) => x.key == feature[1]);
                let f = c?.features?.find((x) => x.key == feature[2]);
                if(!f){return reply(request, 404, {error: "Open5e doesn't have that feature any more."});}
                let tag = c?.subclass_of?.name ?? c?.name ?? "Misc";
                return reply(request, 200, {name: f.name, url: `https://open5e.com/classes/${encodeURIComponent(c.key)}`, tag, ability: {name: f.name, description: codeAbility(plainText(f.desc))}});
            }
        }
        catch(error){return reply(request, 502, {error: `Couldn't reach Open5e: ${error.message}`});}
        return reply(request, 400, {error: "That isn't an Open5e feat or class feature."});
    }

    return reply(request, 400, {error: "Give source=wikidot, open5e or dandwiki."});
}

export default {
    async fetch(request, env)
    {
        if(request.method == "OPTIONS"){return new Response(null, {status: 204, headers: corsHeaders(request)});}
        let url = new URL(request.url);
        if(request.method == "POST" && url.pathname == "/spell"){return handleSaveSpell(request, env);}
        if(request.method == "POST" && url.pathname == "/ability"){return handleSaveAbility(request, env);}
        if(request.method != "GET"){return reply(request, 405, {error: "Only GET is supported here."});}

        if(url.pathname == "/spells"){return reply(request, 200, await storedSpells(env));}
        if(url.pathname == "/spell"){return handleSpell(request, env, url.searchParams);}
        if(url.pathname == "/abilities"){return reply(request, 200, await storedAbilities(env));}
        if(url.pathname == "/image"){return handleImage(request, url.searchParams);}
        if(url.pathname == "/ability"){return handleAbility(request, env, url.searchParams);}
        if(url.pathname == "/dandwiki/search"){return handleDandwikiSearch(request, url.searchParams);}
        if(url.pathname == "/spellsearch"){return handleSpellSearch(request, url.searchParams);}
        if(url.pathname == "/spelltext"){return handleSpellText(request, url.searchParams);}
        if(url.pathname == "/abilitysearch"){return handleAbilitySearch(request, url.searchParams);}
        if(url.pathname == "/abilitytext"){return handleAbilityText(request, url.searchParams);}
        if(url.pathname == "/dandwiki"){return handleDandwiki(request, url.searchParams);}

        let id = blockId(url.searchParams);
        if(!id){return reply(request, 400, {error: "Give a WorldAnvil block link (…/block/1234567) or ?id=1234567."});}

        let page;
        try
        {
            page = await fetch(SOURCE(id), {
                headers: {
                    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
                    "Accept": "text/html",
                },
                cf: {cacheTtl: 600, cacheEverything: true}, //Repeat loads of the same block come from Cloudflare's cache
            });
        }
        catch(error)
        {
            return reply(request, 502, {error: `Couldn't reach WorldAnvil: ${error.message}`});
        }

        if(!page.ok){return reply(request, 502, {error: `WorldAnvil answered ${page.status} for block ${id}.`});}

        let html = await page.text();
        let text = statBlockText(html);
        if(!text){return reply(request, 404, {error: `Block ${id} loaded, but no stat block was found on it (WorldAnvil may have blocked the request).`});}
        return reply(request, 200, {id, text, image: blockImage(html)});
    },
};