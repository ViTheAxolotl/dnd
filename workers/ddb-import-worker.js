/**
 * ddb-import-worker.js — a Cloudflare Worker that fetches things other sites won't let a page
 * read directly, for the sites' import buttons:
 *   • a public D&D Beyond character, for "Import Sheet" (js/sheetImport.js, DDB_RELAY)
 *   • a D&D Wiki creature page and its picture, for the DM Site's "Import Token" (src/dmSite.js, IMPORT_RELAY)
 *
 * Browsers can't read those from another website (D&D Beyond and D&D Wiki don't allow it), so
 * the site asks this Worker, which fetches it and hands the answer back. It keeps nothing.
 *
 *   GET /character?id=12345678                  -> D&D Beyond's character JSON (the same as its own site uses)
 *   GET /dandwiki?page=Watcher_(5e_Creature)    -> {title, url, html}: the page's article HTML
 *   GET /dandwiki?page=...&image=<picture link> -> that picture, if it is shown on that page
 *
 * Deploy (once):
 *   1. Cloudflare dashboard -> Workers & Pages -> Create -> Create Worker, name it "ddb-import"
 *      (so its address is https://ddb-import.<your subdomain>.workers.dev), then Deploy.
 *   2. Edit code -> replace everything with this file -> Deploy.
 *   3. If the address isn't https://ddb-import.vitheaxolotl.workers.dev, change DDB_RELAY at the
 *      top of js/sheetImport.js to match.
 * Or with Wrangler: `npx wrangler deploy workers/ddb-import-worker.js --name ddb-import --compatibility-date 2024-11-01`
 */

/** Pages allowed to use this Worker: axol-apps.com and any of its subdomains (dnd., sheets., ...), GitHub Pages, and local testing. */
const ALLOWED_ORIGINS = ["https://vitheaxolotl.github.io"];
const AXOL_APPS = /^https:\/\/([a-z0-9-]+\.)*axol-apps\.com$/i;
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

const DDB_CHARACTER = "https://character-service.dndbeyond.com/character/v5/character/";
const DANDWIKI = "https://www.dandwiki.com";
const BROWSER = "Mozilla/5.0 (compatible; axol-apps import)";

export default {
    async fetch(request)
    {
        let origin = request.headers.get("Origin") ?? "";
        let allowed = ALLOWED_ORIGINS.includes(origin) || AXOL_APPS.test(origin) || LOCAL.test(origin);
        let cors = {
            "Access-Control-Allow-Origin": allowed ? origin : "https://dnd.axol-apps.com",
            "Access-Control-Allow-Methods": "GET, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
            "Vary": "Origin"
        };
        let answer = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {...cors, "Content-Type": "application/json"}});

        if(request.method == "OPTIONS"){return new Response(null, {status: 204, headers: cors});}
        if(request.method != "GET"){return answer({error: "Only GET is allowed."}, 405);}
        if(origin && !allowed){return answer({error: "This site can't use the import service."}, 403);}

        let url = new URL(request.url);
        if(url.pathname == "/dandwiki"){return dandwiki(url, answer, cors);}
        if(url.pathname != "/character"){return answer({error: "Not found. Use /character?id=<D&D Beyond character number> or /dandwiki?page=<page name>."}, 404);}

        let id = url.searchParams.get("id") ?? "";
        if(!/^\d{1,12}$/.test(id)){return answer({error: "The character id has to be the number from the D&D Beyond link."}, 400);}

        let response;
        try
        {
            response = await fetch(DDB_CHARACTER + id, {
                headers: {"Accept": "application/json", "User-Agent": "Mozilla/5.0 (character sheet import)"},
                cf: {cacheTtl: 30, cacheEverything: true}
            });
        }
        catch(error)
        {
            return answer({error: "Couldn't reach D&D Beyond. Try again in a minute."}, 502);
        }

        if(response.status == 401 || response.status == 403){return answer({success: false, error: "This character is private. Set it to Public on D&D Beyond (Settings -> Character Privacy) and try again."}, 403);}
        if(response.status == 404){return answer({success: false, error: "D&D Beyond doesn't have a character with that number."}, 404);}
        if(!response.ok){return answer({success: false, error: `D&D Beyond answered ${response.status}. Try again in a minute.`}, 502);}

        let json;
        try{json = await response.json();}
        catch(error){return answer({success: false, error: "D&D Beyond sent something that isn't a character."}, 502);}

        if(json?.success === false){return answer({success: false, error: json.message ?? "D&D Beyond couldn't load this character (is it Public?)."}, 403);}
        return answer(json);
    }
};

/**
 * A D&D Wiki page: ?page=Watcher_(5e_Creature) gives {title, url, html} (just the article, not the
 * menus around it). With &image=<link> it gives that picture instead, but only a picture the page
 * itself shows, so this can't be used to fetch anything else.
 */
async function dandwiki(url, answer, cors)
{
    let page = (url.searchParams.get("page") ?? "").trim().replace(/ /g, "_");
    if(!page || page.length > 200 || /[<>\[\]{}|#\n]/.test(page)){return answer({error: "Give the D&D Wiki page name, e.g. Watcher_(5e_Creature)."}, 400);}

    let pageUrl = `${DANDWIKI}/wiki/${encodeURIComponent(page).replace(/%2F/g, "/").replace(/%3A/g, ":")}`;
    let response;
    try{response = await fetch(pageUrl, {headers: {"User-Agent": BROWSER, "Accept": "text/html"}, cf: {cacheTtl: 600, cacheEverything: true}});}
    catch(error){return answer({error: "Couldn't reach D&D Wiki. Try again in a minute."}, 502);}

    if(response.status == 404){return answer({error: "D&D Wiki doesn't have a page with that name."}, 404);}
    if(!response.ok){return answer({error: `D&D Wiki answered ${response.status}. Try again in a minute.`}, 502);}

    let text = await response.text();
    let start = text.indexOf('<div class="mw-parser-output">');
    if(start < 0){return answer({error: "That D&D Wiki page has no article on it."}, 404);}
    let end = text.indexOf("<!-- \nNewPP limit report", start);
    if(end < 0){end = text.indexOf('<div class="printfooter"', start);}
    let html = text.slice(start, end < 0 ? undefined : end);
    let title = (text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? page).replace(/<[^>]+>/g, "").trim();

    let wanted = url.searchParams.get("image");
    if(wanted == null){return answer({title, url: pageUrl, html});}

    //Only a picture this page shows
    let shown = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => new URL(m[1].replace(/&amp;/g, "&"), DANDWIKI).href);
    let target;
    try{target = new URL(wanted, DANDWIKI).href;}catch(error){return answer({error: "That isn't a picture link."}, 400);}
    if(!shown.includes(target) || !target.startsWith("https://")){return answer({error: "That picture isn't on this D&D Wiki page."}, 400);}

    let picture;
    try{picture = await fetch(target, {headers: {"User-Agent": BROWSER}, cf: {cacheTtl: 86400, cacheEverything: true}});}
    catch(error){return answer({error: "Couldn't fetch the picture."}, 502);}
    let type = picture.headers.get("Content-Type") ?? "";
    if(!picture.ok || !type.startsWith("image/")){return answer({error: "The picture couldn't be fetched."}, 502);}
    if(parseInt(picture.headers.get("Content-Length") ?? "0") > 8 * 1024 * 1024){return answer({error: "The picture is too big."}, 413);}
    return new Response(picture.body, {status: 200, headers: {...cors, "Content-Type": type, "Cache-Control": "public, max-age=86400"}});
}
