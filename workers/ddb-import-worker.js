/**
 * ddb-import-worker.js — a Cloudflare Worker that fetches a public D&D Beyond character for the
 * site's "Import" button (js/sheetImport.js, DDB_RELAY).
 *
 * Browsers can't read D&D Beyond's character data from another website (D&D Beyond doesn't
 * allow it), so the site asks this Worker, which asks D&D Beyond and hands the answer back.
 * It only fetches characters that are set to Public on D&D Beyond, and keeps nothing.
 *
 *   GET /character?id=12345678   -> D&D Beyond's character JSON (the same as its own site uses)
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
        if(url.pathname != "/character"){return answer({error: "Not found. Use /character?id=<D&D Beyond character number>."}, 404);}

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
