/**
 * viMethods.js — the shared toolbox. Almost every other script imports from here.
 *
 *   • Connects to Firebase (database, login, file storage) and exports `auth`,
 *     `database` and `storage` for everyone else.
 *   • setDoc / deleteDoc: the one way the site writes to the database.
 *   • sendDiscordMessage: posts a roll or action to the Discord channel AND to the
 *     dashboard's Display feed.
 *   • Small helpers: toTitleCase, statFormat (+3 / -1), wait, reload, createCard, etc.
 *   • setMapValue: the pixel maths for placing tokens on the 26×26 battle-map grid.
 *   • Campaigns: one database holds several campaigns (see "Campaigns" below). Every page
 *     waits here until it knows which campaign is live and which character this login
 *     plays in it, and every database path is pointed at that campaign automatically.
 *
 * Note: the Firebase config below is meant to be public (all web apps ship it);
 * what protects the data is the database's security rules, not this key.
 */


"use strict";
import { initializeApp } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-app.js';
import { getDatabase, ref, set, get, onValue, update } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-database.js';
import { getAuth, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-auth.js';
import { getStorage, uploadBytes, getDownloadURL, ref as sRef } from "https://www.gstatic.com/firebasejs/9.15.0/firebase-storage.js";
import { descriptionHtml } from './spellText.js';

// Firebase project settings. Every page that imports this file shares this one connection.
// (Exported so the DM site can open a second connection to create logins without
// signing the DM out.)
export const firebaseConfig =
({
    apiKey: "AIzaSyArcsmJkXSeuIHMysYtIzRdjIDlKNQA25Y",
    authDomain: "forgottenrealmsmap.firebaseapp.com",
    projectId: "forgottenrealmsmap",
    storageBucket: "forgottenrealmsmap.appspot.com",
    messagingSenderId: "697902154695",
    appId: "1:697902154695:web:ffa5c47817f3097c89cfe2",
    measurementId: "G-Q2W494NRDT",
    storageBucket: "gs://forgottenrealmsmap.firebasestorage.app"
});
const firebaseApp = initializeApp(firebaseConfig); //Connects to database

/* ------------------------------------------------------------------------------------ *
 *  One database connection per dashboard                                               *
 *  The dashboard (index.html) opens the only database connection. Once it knows the    *
 *  campaign and login it puts window.viHost on itself (see the end of the login        *
 *  lookup below). A page shown in one of its tabs (Sheet, Notes, Skill Tree, DM...)     *
 *  finds that and borrows it: no connection of its own, no second campaign lookup.     *
 *  Its reads and listeners are served from the data the dashboard already has.         *
 *  Use watch / readOnce / writeMany / setDoc / deleteDoc for database work, so a page  *
 *  works the same inside the dashboard or opened on its own.                           *
 * ------------------------------------------------------------------------------------ */
const host = (() =>
{
    try
    {
        if(window.top === window){return null;}
        if(new URLSearchParams(location.search).has("campaign")){return null;} //Opened for a chosen campaign: look it up itself
        return window.top.viHost ?? null;
    }
    catch(error){return null;} //Not our page around it
})();
/** True when this page borrows the dashboard's database connection. */
export const sharesConnection = host != null;

export let auth = getAuth(); //Logs into accounts (no lasting connection; storage uploads need it)
/** A promise of the Firebase user once the login has been restored (auth.currentUser can still be empty before that). */
export const authReady = new Promise((resolve) => {const stop = onAuthStateChanged(auth, (user) => {stop(); resolve(user);});});
export let database = host ? host.database : getDatabase(); //Sets up connection (or borrows the dashboard's)
export let storage = getStorage(firebaseApp);
export let quickAction = false;

/* ------------------------------------------------------------------------------------ *
 *  Campaigns                                                                           *
 *                                                                                      *
 *  The database root:                                                                  *
 *    files/            pictures, token categories... shared by every campaign          *
 *    logins/<Login>    every login: true, "disabled" or "deleted" (both block sign-in) *
 *    campaignList/<id> {name}  every campaign                                          *
 *    activeCampaign    the id of the live campaign; everyone's pages follow it         *
 *    campaigns/<id>/   everything else for that campaign: currentMap, playerChar,      *
 *                      preset, saved maps... plus players/<Login> = <character key>    *
 *                                                                                      *
 *  A login is the person (Ben); their character differs per campaign (Ben plays Ben in *
 *  Infused, Jane in Drunk). `character` is the key under playerChar/ for this login in *
 *  the live campaign; the old "player" name everywhere in the code means this.         *
 *  Vi is the DM in every campaign.                                                     *
 * ------------------------------------------------------------------------------------ */

/** Top-level database sections that are shared, not per campaign. */
export const SHARED_PATHS = ["files", "logins", "campaignList", "activeCampaign", "campaigns", "skillTemplates"]; //skillTemplates: skill tree templates for any campaign
export const DEFAULT_CAMPAIGN = "infused";
export const DM_LOGIN = "Vi";

export let campaign = null;         //Id of the live campaign (null when nobody is logged in)
export let login = null;            //Who is logged in, e.g. "Ben"
export let character = null;        //Their character key in the live campaign, e.g. "Jane" (null = none yet)
export let campaignPlayers = {};    //campaigns/<campaign>/players: login -> character
// The Account page opens the sheet and token pages for any of a login's characters in any
// campaign: "?campaign=<id>&char=<key>". Such a page works on that campaign (not the live
// one) and doesn't follow the live campaign's reloads.
export let campaignOverride = null; //The campaign from ?campaign=, or null
export let editCharacter = null;    //The character from ?char=, if this login owns it there (else null)

/**
 * The real database path for a path the site uses. Shared sections stay as they are;
 * everything else goes under campaigns/<live campaign>/.
 *   dbPath("currentMap/goblin")  -> "campaigns/drunk/currentMap/goblin"
 *   dbPath("files/tokens")       -> "files/tokens"
 */
export function dbPath(path)
{
    let clean = sheetPath(String(path ?? "").replace(/^\/+/, ""));
    let top = clean.split("/")[0];
    if(SHARED_PATHS.includes(top) || campaign == null){return clean;}
    return clean == "" ? `campaigns/${campaign}` : `campaigns/${campaign}/${clean}`;
}

/* ------------------------------------------------------------------------------------ *
 *  Token and template sheets                                                            *
 *  A monster token on the map (currentMap/<id>) and a monster template (templates/<key>)*
 *  carry the same character sheet as the players, in their own "stats". So the sheet,   *
 *  trackers and rests work on them unchanged, they go by a character key of their own: *
 *  "@<id>" for a token and "%<key>" for a template. Their paths are moved here:        *
 *    playerChar/@goblin/stats/lv        -> currentMap/goblin/stats/lv                  *
 *    playerChar/@goblin/stats/currentHp -> currentMap/goblin/currentHp (HP and AC are  *
 *                                          the token's own, the ones the map shows)    *
 *    playerChar/@goblin/token/x         -> currentMap/goblin/x                         *
 *    playerChar/%thug/...               -> templates/thug/... (a template keeps its HP *
 *                                          and AC in its stats: it isn't a token)      *
 *  and mirrorSheets() puts them in window.wholeChar under those keys.                  *
 *  A template is linked to a token picture (its "picture", e.g. "thug-"): every new    *
 *  token with that picture gets its own copy of the template's sheet.                  *
 * ------------------------------------------------------------------------------------ */
const SHEET_TOKEN_FIELDS = ["currentHp", "maxHp", "tempHp", "AC"];

/** Is this character key a token's ("@goblin") or a template's ("%guard") sheet? */
export function isMonsterSheet(key)
{
    return /^[@%]/.test(String(key ?? ""));
}

function sheetPath(clean)
{
    let m = clean.match(/^playerChar\/([@%])([^\/]+)(?:\/(.*))?$/);
    if(!m){return clean;}
    let base = `${m[1] == "@" ? "currentMap" : "templates"}/${m[2]}`;
    let rest = m[3] ?? "";
    if(rest == "token"){rest = "";}
    else if(rest.startsWith("token/")){rest = rest.slice(6);}
    else if(m[1] == "@")
    {
        let field = rest.match(/^stats\/([^\/]+)$/);
        if(field && SHEET_TOKEN_FIELDS.includes(field[1])){rest = field[1];}
    }
    return rest ? `${base}/${rest}` : base;
}

/** How a token or template looks as a character: {charName, stats (with its HP and AC), token}. */
export function sheetView(t)
{
    let stats = {...(t.stats ?? {})};
    for(let field of SHEET_TOKEN_FIELDS){if(t[field] != null){stats[field] = t[field];}}
    let name = t.charName || String(t.title ?? "").split(":")[0].split(",")[0].trim() || stats.name || "Monster";
    return {charName: name, stats, token: t, image: t.image};
}

/** The template key for a token picture ("thug-" -> "thug"): a database key can't hold . # $ [ ] / */
export function templateKey(picture)
{
    return String(picture ?? "").replace(/-$/, "").replace(/[.#$\[\]\/]/g, "_") || "template";
}

/** The template linked to a token's picture, or null. */
export function templateFor(token, templates = window.wholeTemplates)
{
    let picture = token?.["name"];
    if(!picture || !templates){return null;}
    let found = templates[templateKey(picture)];
    if(found?.["picture"] == picture && found["stats"]){return found;}
    return Object.values(templates).find((t) => t?.["picture"] == picture && t["stats"]) ?? null;
}

/**
 * Puts every map token and template that has a sheet into chars (window.wholeChar) as "@<id>"
 * and "%<key>". Call whenever the characters, the map or the templates change.
 */
export function mirrorSheets(chars = window.wholeChar, tokens = window.wholeDB, templates = null)
{
    if(!chars || typeof chars != "object"){return;}
    for(let key of Object.keys(chars)){if(isMonsterSheet(key)){delete chars[key];}}
    for(let [id, t] of Object.entries(tokens ?? {}))
    {
        if(t && typeof t == "object" && t.stats && typeof t.stats == "object" && !chars[id]){chars[`@${id}`] = sheetView(t);}
    }
    for(let [key, t] of Object.entries(templates ?? {}))
    {
        if(t && typeof t == "object" && t.stats && typeof t.stats == "object"){chars[`%${key}`] = sheetView(t);}
    }
}

/**
 * A database reference for a site path (use instead of ref(database, path)).
 */
export function dbRef(path)
{
    return ref(database, dbPath(path));
}

// Listeners this page added on the dashboard's connection: removed when the page goes away,
// so a reloaded tab doesn't leave the dashboard calling into a page that's gone.
const borrowedListeners = [];
if(host){window.addEventListener("pagehide", () => {for(let stop of borrowedListeners.splice(0)){try{stop();}catch(error){}}});}

/**
 * Calls fun(snapshot) with the value at a site path now and on every change (onValue).
 * Returns a function that stops listening.
 */
export function watch(path, fun)
{
    if(!host){return onValue(dbRef(path), fun);}
    let stop = host.watch(dbPath(path), fun);
    borrowedListeners.push(stop);
    return stop;
}

/**
 * Reads a site path once: a promise of its snapshot (get).
 */
export function readOnce(path)
{
    return host ? host.read(dbPath(path)) : get(dbRef(path));
}

/**
 * Saves several values at once. Keys are full database paths (use dbPath on site paths).
 */
export function writeMany(changes)
{
    return host ? host.update(changes) : update(ref(database), changes);
}

/**
 * The login name from a Firebase user ("Ben@ForgottenRealms.com" -> "Ben").
 */
export function loginName(user)
{
    return user?.email ? toTitleCase(user.email.split("@")[0]) : null;
}

/**
 * Pages that shouldn't reload when this login's character changes (the character
 * selection page sets it itself) call this.
 */
export function holdCampaignReload()
{
    window.campaignReloadHeld = true;
}

/** True once a login is known (pages that need one send everyone else to the login page). */
export let signedIn = false;

// Inside the dashboard: take the campaign and login it already looked up.
if(host)
{
    signedIn = true;
    login = host.login;
    campaign = host.campaign;
    campaignPlayers = host.campaignPlayers;
    character = host.character;
    window.campaign = campaign;
    window.login = login;
}

// Otherwise wait for Firebase to restore the login, then look up the live campaign and this
// login's character in it. Every script that imports this file waits for this.
const signedInUser = host ? null : await new Promise((resolve) =>
{
    const stop = onAuthStateChanged(auth, (user) => {stop(); resolve(user);});
});

if(signedInUser)
{
    signedIn = true;
    login = loginName(signedInUser);

    try
    {
        campaign = (await get(ref(database, "activeCampaign"))).val() || DEFAULT_CAMPAIGN;
        campaignPlayers = (await get(ref(database, `campaigns/${campaign}/players`))).val() ?? {};
    }

    catch(error)
    {
        console.error("Couldn't read the live campaign:", error);
        campaign = campaign ?? DEFAULT_CAMPAIGN;
    }

    let asked = new URLSearchParams(location.search);
    let askedCampaign = asked.get("campaign");
    if(askedCampaign && isValidKey(askedCampaign))
    {
        campaignOverride = askedCampaign;
        campaign = askedCampaign;
        try{campaignPlayers = (await get(ref(database, `campaigns/${campaign}/players`))).val() ?? {};}
        catch(error){campaignPlayers = {};}

        let askedChar = asked.get("char");
        if(askedChar && isValidKey(askedChar))
        {
            let owned = false;
            try{owned = login == DM_LOGIN || campaignPlayers[login] == askedChar || (await get(ref(database, `campaigns/${campaign}/characters/${login}/${askedChar}`))).val() == true;}
            catch(error){}
            if(owned){editCharacter = askedChar;}
        }
    }

    character = login == DM_LOGIN ? DM_LOGIN : (campaignPlayers[login] ?? null);
    window.campaign = campaign;
    window.login = login;

    // The DM disabled or deleted this login on the Campaigns screen: sign out straight away
    onValue(ref(database, `logins/${login}`), async (snapshot) =>
    {
        if(login == DM_LOGIN || !["disabled", "deleted"].includes(snapshot.val())){return;}
        await signOut(auth);
        if(window.top === window){alert(`The login ${login} has been ${snapshot.val()} by the DM.`);}
        window.top.location.reload();
    });

    if(!campaignOverride) //Pages opened for a chosen campaign stay on it
    {
        // Everyone follows the DM's campaign switch
        onValue(ref(database, "activeCampaign"), (snapshot) =>
        {
            if((snapshot.val() || DEFAULT_CAMPAIGN) != campaign){safeReload("the live campaign changed");}
        });

        // The DM changed which character this login plays here
        onValue(ref(database, `campaigns/${campaign}/players/${login}`), (snapshot) =>
        {
            let now = login == DM_LOGIN ? DM_LOGIN : (snapshot.val() ?? null);
            if(now != character && !window.campaignReloadHeld){safeReload("your character in this campaign changed");}
        });

        // No character in this campaign yet: make one on the character selection page
        let page = location.pathname.split("/").pop();
        if(character == null && !["selection.html", "loginPage.html", "account.html", "sheet.html"].includes(page))
        {
            location.href = "selection.html";
        }
    }

    // Lend this connection to the pages in this page's tabs (see "One database connection" above).
    // These run here, on this page's connection, whichever page calls them.
    if(window.top === window)
    {
        window.viHost =
        {
            database, login, campaign, campaignPlayers, character,
            watch: (path, fun) => onValue(ref(database, path), fun),
            read: (path) => get(ref(database, path)),
            write: (path, value) => set(ref(database, path), value),
            update: (changes) => update(ref(database), changes)
        };
    }
}
// Which ability score each skill uses (e.g. stealth -> Dexterity). Used when working out skill bonuses.
export let skillDecrypt = {"athletics" : "Strength", "acrobatics" : "Dexterity", "slightOfHand" : "Dexterity", "stealth" : "Dexterity", "arcana" : "Intelligence", "history" : "Intelligence", "investigation" : "Intelligence", "nature" : "Intelligence", "religion" : "Intelligence", "animalHandling" : "Wisdom", "insight" : "Wisdom", "medicine" : "Wisdom", "perception" : "Wisdom", "survival" : "Wisdom",  "deception" : "Charisma",  "intimidation" : "Charisma",  "performance" : "Charisma",  "persuasion" : "Charisma"};

/**
 * Turns "quick action" mode on or off. In that mode createCard() makes compact buttons
 * instead of full parchment cards (used by the Quick Action overlay).
 */
export function setQuickAction(bool)
{
    quickAction = bool;
}

/**
 * Works out where each grid square is, in pixels, on the battle map.
 * The map image is 26×26 squares (A–Z down, 1–26 across). `pos[i]` is the pixel offset
 * of column/row i. The "bumper" and "movement" numbers were tuned by hand for each
 * Bootstrap screen-size breakpoint so tokens land exactly on the squares.
 * Returns everything in one object, used by map.js and mapControler.js.
 */
export function setMapValue()
{
    const body = document.querySelector("body"); //gridMap
    const rect = body.getBoundingClientRect();
    let trueMapSize = 2030;
    let mapSize = (trueMapSize * (8 / 10));
    let bumper = Math.round(trueMapSize / 26) * 0.011;
    let distance = Math.round(mapSize / 26);
    let movement = distance * 1.18999999999999999;
    let bubble = 35;

    if(screen.width < 576)
    {
        bumper = Math.round(trueMapSize / 26) * 0.149;
        movement = distance * 1.290059;
    }

    else if(screen.width < 768)
    {
        bumper = Math.round(trueMapSize / 26) * 0.139999;
        movement = distance * 1.290319999;
    }
 
    else if(screen.width < 992)
    {
        bumper = Math.round(trueMapSize / 26) * 0.1299999;
        movement = distance * 1.2899999;
    }

    else if(screen.width < 1200)
    {
        bumper = Math.round(trueMapSize / 26) * 0.04244;
        movement = distance * 1.1799;
    }

    else if(screen.width < 1400)
    {
        bumper = Math.round(trueMapSize / 26) * 0.04235;
        movement = distance * 1.1933183;
    }

    let disAndBum = distance + bumper;
    disAndBum = parseInt(disAndBum);
    movement = parseInt(movement);
    let pos = [disAndBum, disAndBum + movement, disAndBum + (movement * 2), disAndBum + (movement * 3), disAndBum + (movement * 4), disAndBum + (movement * 5), disAndBum + (movement * 6), disAndBum + (movement * 7), disAndBum + (movement * 8), disAndBum + (movement * 9), disAndBum + (movement * 10), disAndBum + (movement * 11), disAndBum + (movement * 12), disAndBum + (movement * 13), disAndBum + (movement * 14), disAndBum + (movement * 15), disAndBum + (movement * 16), disAndBum + (movement * 17), disAndBum + (movement * 18), disAndBum + (movement * 19), disAndBum + (movement * 20), disAndBum + (movement * 21), disAndBum + (movement * 22), disAndBum + (movement * 23), disAndBum + (movement * 24), disAndBum + (movement * 25)];
    let yPos = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z"];
    let xPos = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "25", "26"];
    
    let map = {"trueMapSize" : trueMapSize, "mapSize" : mapSize, "bumper" : bumper, "distance" : distance, "movement" : movement, "disAndBum" : disAndBum, "pos" : pos, "xPos" : xPos, "yPos" : yPos, "bubble" : bubble};
    return map;
}

/**
 * Capitalises the first letter of every word: "help me" -> "Help Me".
 * Used wherever names are shown, since many are typed or stored in lower case.
 */
export function toTitleCase(word)
{
    let finalWord = "";
    if(word.includes(" ")) //More than one word
    {
        word = word.split(" "); 
        
        for(let singleWord of word)
        {
            if(singleWord != ""){finalWord += `${singleWord[0].toUpperCase() + singleWord.slice(1)} `;} //Capitilize each word in the varible
        }
        
        finalWord = finalWord.slice(0, finalWord.length - 1);
    }

    else //If only one word given
    {
        if(word[0])
        {
            finalWord = word[0].toUpperCase() + word.slice(1); //Caps the one word
        }
    }

    return finalWord;
}

/**
 * Builds a card and adds it to the element with id `location`.
 *   title: card heading
 *   text:  array of lines; each becomes its own paragraph
 * Normally a parchment card ("card notes"); in quick-action mode a small button instead.
 */
export function createCard(title, text, location)
{
    if(!quickAction)
    {   
        let cardDiv = document.createElement("div");
        cardDiv.setAttribute("class", "card notes");
        let cardBody = document.createElement("div");
        cardBody.setAttribute("class", "card-body notes");
        let cardTitle = document.createElement("h5");
        cardTitle.setAttribute("class", "card-title");
        cardTitle.innerHTML = title;
        cardBody.appendChild(cardTitle);

        for(let i = 0; i < text.length; i++) //For each sentence in the card
        {
            let cardText = document.createElement("p");
            cardText.setAttribute("class", "card-text");
            cardText.style.margin = "3px";
            cardText.innerHTML = text[i];
            cardBody.appendChild(cardText);
        }
        
        let noteDisplay = document.getElementById(location);
        noteDisplay.appendChild(cardDiv);
        cardDiv.appendChild(cardBody);
    }
    
    else
    {
        let card = document.createElement("button");
        card.classList = "center gridButton card-body text-brass bg-oak";
        card.innerHTML = title;

        let noteDisplay = document.getElementById(location);
        noteDisplay.appendChild(card); 
    }
}

/**
 * Writes `toChange` to the database at `path`, replacing whatever was there.
 * Every save on the site goes through here (e.g. setDoc("currentMap/Ben/currentHp", "12")).
 * Paths are for the live campaign (see dbPath): "currentMap/..." saves into it, while
 * shared sections like "files/..." save at the top.
 */
export function setDoc(path, toChange)
{
    return host ? host.write(dbPath(path), toChange) : set(dbRef(path), toChange); 
}

/**
 * Deletes whatever is stored at `path` in the database (by setting it to null).
 */
export function deleteDoc(path)
{
    return host ? host.write(dbPath(path), null) : set(dbRef(path), null);
}

/**
 * Picks the little health-bar picture shown under a token.
 * Temp HP shows its own bar; otherwise the bar steps down at 100%, 80%, 60%, 40%, above 0 and 0.
 * Max and current both "0" means "don't show a bar" (used for objects).
 */
export function returnHpImage(maxHp, tempHp, currentHp)
{
    let fraction = parseInt(currentHp) / parseInt(maxHp);

    if(tempHp != null)
    {
        if(tempHp != "0")
        {
            return window.top.parent.imgs["hpBar"]["tempHp"];
        }
    }

    if(maxHp == "0" && currentHp == "0")
    {
        return window.top.parent.imgs["hpBar"]["invisible"];
    }

    else if(fraction == 1)
    {
        return window.top.parent.imgs["hpBar"]["hpBar1"];
    }

    else if(fraction >= .8)
    {
        return window.top.parent.imgs["hpBar"]["hpBar2"];
    }

    else if(fraction >= .6)
    {
        return window.top.parent.imgs["hpBar"]["hpBar3"];
    }

    else if(fraction >= .4)
    {
        return window.top.parent.imgs["hpBar"]["hpBar4"];
    }

    else if(fraction > 0)
    {
        return window.top.parent.imgs["hpBar"]["hpBar5"];
    }

    else if(fraction == 0)
    {
        return window.top.parent.imgs["hpBar"]["hpBar6"];
    }  
}

/**
 * Basic safety check on text typed by players before it's used to build page content.
 * Removes spaces, swaps double quotes/backticks for single quotes, and rejects (returns null,
 * with an alert) anything containing < > ; @ ( ).
 */
export function clenseInput(toClense)
{
    let badChars = ["<", ">", ";", "@", "(", ")"];
    let isOk = true;

    toClense = toClense.replaceAll(" ", "");
    toClense = toClense.replaceAll("\"", "\'");
    toClense = toClense.replaceAll("\`", "\'");

    for(let bad of badChars)
    {
        if(toClense.includes(bad)) //If the input contains a bad char
        {
            alert(`Bad char detected: ${bad}. Please remove the char and try again.`);
            isOk = false;
        }
    }

    if(isOk)
    {
        return toClense;
    }

    else
    {
        return null;
    }
}

/**
 * Shows a modifier the D&D way: 3 -> "+3", 0 -> "+0", -1 -> "-1".
 */
export function statFormat(stat)
{
    stat = parseInt(stat);

    if(stat >= 0)
    {
        return "+" + stat;
    }

    else
    {
        return `${stat}`;
    }
}

/**
 * Runs `fun` after `seconds` seconds.
 */
export function wait(seconds, fun)
{
    setTimeout(fun, seconds * 1000);
}

/**
 * Reloads the page after `seconds` seconds (lets a database write finish first).
 */
export function reload(seconds)
{
    wait(seconds, function(){location.reload();})
}

/**
 * Reloads the page, unless this tab has already reloaded itself several times in the
 * last few seconds. Then it stops, shows `reason` in a red bar at the top of the page
 * and logs it to the console, so a page can never get stuck reloading forever.
 */
export function safeReload(reason)
{
    let now = Date.now();
    let log = [];
    try{log = JSON.parse(sessionStorage.getItem("autoReloads") || "[]").filter((time) => now - time < 20000);}catch(e){}

    if(log.length >= 3)
    {
        console.error("Stopped an automatic reload loop:", reason);

        if(!document.getElementById("reloadLoopNotice"))
        {
            let notice = document.createElement("div");
            notice.id = "reloadLoopNotice";
            notice.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:99999;background:#8b1e1e;color:#fff;padding:8px 12px;font:15px sans-serif;text-align:center;";
            notice.textContent = `The page kept reloading, so it has stopped (${reason}). Refresh to try again.`;
            document.body.appendChild(notice);
        }
        return;
    }

    log.push(now);
    try{sessionStorage.setItem("autoReloads", JSON.stringify(log));}catch(e){}
    location.reload();
}

/**
 * A token title (" Mistah, Infused, Nook,") with `name` in it. The first name in a title is
 * whose token it is: players can only take control of tokens whose title names them
 * (their summons), so their own token's title must name them too. Blank or "." titles
 * become just the name.
 */
export function titleWithName(title, name)
{
    let parts = String(title ?? "").split(",").map((part) => part.trim()).filter((part) => part != "" && part != ".");
    if(name && !parts.includes(name)){parts.unshift(name);}
    return parts.length ? " " + parts.join(", ") + "," : " ";
}

/**
 * A map row moved by `offset` squares: "M" + 2 -> "O" (rows are the letters A-Z),
 * kept on the 26-row board.
 */
export function shiftRow(row, offset)
{
    let index = String(row ?? "A").toUpperCase().charCodeAt(0) - 65;
    if(isNaN(index) || index < 0 || index > 25){index = 0;}
    return String.fromCharCode(65 + Math.min(25, Math.max(0, index + offset)));
}

/* ------------------------------------------------------------------------------------ *
 *  Long-press = right-click on phones                                                  *
 *  Phones have no right button (and iPhones never send a right-click), so holding a    *
 *  finger still for half a second sends one to whatever is under it, but only on    *
 *  things that have a right-click (an oncontextmenu handler: the sheet's rolls, spells, *
 *  abilities...). Anywhere else (text boxes) the phone's own hold-to-select works.     *
 *  Moving the finger (scrolling) cancels it, and the tap that ends a long-press isn't  *
 *  also counted as a click. Android's own long-press right-click isn't doubled.        *
 * ------------------------------------------------------------------------------------ */
(function longPressRightClick()
{
    if(typeof window == "undefined" || !("ontouchstart" in window) || window.longPressReady){return;}
    window.longPressReady = true;

    const HOLD_MS = 450;
    const SLOP = 10; //How far (px) the finger may wander and still count as holding still
    let timer = null, start = null, fired = false, touching = false;
    let cancel = () => {clearTimeout(timer); timer = null;};
    //Only things with a right-click action: an oncontextmenu handler, or marked data-right-click (the map ruler)
    let hasRightClick = (el) => {for(let n = el; n && n.nodeType == 1; n = n.parentElement){if(typeof n.oncontextmenu == "function" || n.dataset?.rightClick){return true;}} return false;};
    //After a long-press acts (often opening another screen under the finger), the phone would
    //go on to select text with the same held finger: no selecting until the finger lifts
    let docs = () => {let list = [document]; try{if(window.top.document != document){list.push(window.top.document);}}catch(e){} return list;};
    let noSelect = (e) => e.preventDefault();
    let blockSelect = (on) =>
    {
        for(let doc of docs())
        {
            doc.documentElement.classList.toggle("longPressing", on);
            if(on){doc.addEventListener("selectstart", noSelect, true);}
            else{doc.removeEventListener("selectstart", noSelect, true);}
            try{doc.getSelection()?.removeAllRanges();}catch(e){}
        }
    };
    let fire = () =>
    {
        cancel();
        fired = true;
        blockSelect(true);
        setTimeout(() => blockSelect(false), 4000); //In case the lift never arrives (the screen changed under the finger)
        let target = document.elementFromPoint(start.x, start.y) ?? start.target;
        target.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, view: window, clientX: start.x, clientY: start.y, screenX: start.x, screenY: start.y, button: 2, buttons: 2}));
        try{navigator.vibrate?.(15);}catch(err){}
    };

    document.addEventListener("touchstart", (e) =>
    {
        if(document.documentElement.classList.contains("longPressing")){blockSelect(false);}
        cancel();
        fired = false;
        touching = e.touches.length == 1;
        if(!touching || !hasRightClick(e.target)){return;} //Nothing to right-click: leave the hold to the phone (selecting text)

        let t = e.touches[0];
        start = {x: t.clientX, y: t.clientY, target: e.target, at: Date.now()};
        timer = setTimeout(fire, HOLD_MS);
    }, {passive: true});

    document.addEventListener("touchmove", (e) =>
    {
        let t = e.touches[0];
        if(start && t && Math.hypot(t.clientX - start.x, t.clientY - start.y) > SLOP){cancel();}
    }, {passive: true});

    document.addEventListener("touchend", (e) =>
    {
        cancel();
        touching = false;
        if(fired){e.preventDefault(); setTimeout(() => blockSelect(false), 400);} //The long-press already acted: no click as well
    }, {passive: false});

    //iPhones take over a held finger (text loupe, image preview) and cancel the touch just
    //before the timer: a still finger held that long still counts as a long-press
    document.addEventListener("touchcancel", () =>
    {
        let held = timer && start && Date.now() - start.at >= 300;
        cancel();
        touching = false;
        if(held){fire();}
        if(fired){setTimeout(() => blockSelect(false), 400);}
    }, {passive: true});

    //Android sends its own right-click on a long-press: use whichever comes first, not both
    document.addEventListener("contextmenu", (e) =>
    {
        if(!e.isTrusted || !touching){return;}
        if(fired){e.preventDefault(); e.stopImmediatePropagation(); return;}
        cancel();
        fired = true;
    }, true);
})();

/**
 * Pressing Enter in a text box inside `container` clicks `button` (or the button a function
 * returns), like a form's submit. Not in big text areas (Enter makes a new line there), and not
 * when the button is disabled or gone. The innermost container wins, so a line can have its
 * own button inside a screen that has another.
 */
export function submitOnEnter(container, button)
{
    if(!container){return;}
    container.addEventListener("keydown", (e) =>
    {
        if(e.key != "Enter" || e.shiftKey || e.isComposing){return;}
        let box = e.target;
        if(box?.tagName != "INPUT" || ["checkbox", "radio", "file", "button", "submit", "color", "range"].includes(box.type)){return;}
        let target = typeof button == "function" ? button() : button;
        if(!target || target.disabled || !target.isConnected){return;}
        e.preventDefault();
        e.stopPropagation();
        target.click();
    });
}

/**
 * True if `key` can be used as a database key (Firebase doesn't allow . # $ [ ] / or blank).
 */
export function isValidKey(key)
{
    return typeof key == "string" && key.trim() != "" && !/[.#$\[\]\/]/.test(key);
}

/**
 * Inserts `elemToPlace` into the page directly before `referenceElement`.
 */
export function placeBefore(elemToPlace, referenceElement)
{ 
    referenceElement.parentElement.insertBefore(elemToPlace, referenceElement);
}

/**
 * Makes a small inline "Name:" label (an <h6>) for building forms in code.
 */
export function createLabel(name)
{
    let label = document.createElement("h6");
    label.innerHTML = `${name}:`;
    label.style.display = "inline";
    label.style.margin = "5px";
    return label;
}

/**
 * Returns a random entry from `list`.
 */
export function getRandomItem(list)
{
    let randomIndex = Math.floor(Math.random() * list.length);
    return list[randomIndex];
}

/**
 * Announces something to the table: posts `message` to the Discord channel through
 * the webhook saved in the database (playerChar/Vi/testingWebhook, private, or webhook, public: the DM Site's
 * Discord tile picks which, in playerChar/Vi/discordChannel) and also adds it to
 * the dashboard's Display feed. The ||   || line is a Discord spoiler bar used as a divider.
 */
export function sendDiscordMessage(message)
{
    sendMessageToDisplay(message);
    message = message + "\n\n ||                ||"; //Makes message seperating bars
    const contents = `${message}`;
    const request = new XMLHttpRequest();
    //Which channel: the DM Site's Discord tile switches playerChar/Vi/discordChannel between private (testingWebhook) and public (webhook)
    let vi = window.top.parent.wholeChar["Vi"] ?? {};
    let url = vi["discordChannel"] == "public" ? (vi["webhook"] || vi["testingWebhook"]) : (vi["testingWebhook"] || vi["webhook"]);
    if(!url){return;}
    request.open("POST", url); //Opens the webhook
    request.setRequestHeader("Content-type", "application/json"); //Gives json header
    const prams = 
    {
        content: contents
    } 
    request.send(JSON.stringify(prams)); //Sends message
}

/**
 * Adds a message to the Display feed's 10-slot circular buffer (display/0–9):
 * moves display/current forward one slot (9 wraps back to 0) and writes the message there.
 */
function sendMessageToDisplay(message)
{
    let current = parseInt(window.top.parent.wholeDisplay["current"]);

    if(current + 1 > 9)
    {
        setDoc("display/current", "0");
        current = 0;
    }

    else
    {
        setDoc("display/current", `${current + 1}`);
        current++;
    }

    setDoc(`display/${current}`, message);
}

/* ------------------------------------------------------------------------------------ *
 *  Token picture categories                                                            *
 *                                                                                      *
 *  Every token picture is still listed in files/tokens/<name> (its link), which is     *
 *  where tokens look up their picture. Categories are a separate label list:           *
 *      files/tokenCategories/<name> = "Furniture"                                      *
 *  A picture with no label counts as "Uncategorized".                                  *
 * ------------------------------------------------------------------------------------ */

export const UNCATEGORIZED = "Uncategorized";
export const CHARACTER_CATEGORY = "Characters";
export const ALL_CATEGORIES = "All";

/**
 * The category of one token picture (from the files/ data, e.g. window.imgs).
 */
export function tokenCategory(imgs, name)
{
    let category = imgs?.["tokenCategories"]?.[name];
    return (typeof category == "string" && category.trim() != "") ? category : UNCATEGORIZED;
}

/**
 * Every category in use, sorted A-Z, with "Uncategorized" last if any picture has no label.
 */
export function tokenCategoryList(imgs)
{
    let categories = new Set();
    for(let name of Object.keys(imgs?.["tokens"] ?? {})){categories.add(tokenCategory(imgs, name));}

    let list = Array.from(categories).filter((c) => c != UNCATEGORIZED).sort((a, b) => a.localeCompare(b));
    if(categories.has(UNCATEGORIZED)){list.push(UNCATEGORIZED);}
    return list;
}

/**
 * Builds the category dropdown shown above a picture grid: "All" plus every category.
 * Choosing one hides the grid's pictures from other categories. Each picture in the grid
 * needs data-category set. Starts on `start` (a category) if given; call select.onchange()
 * once the pictures are in the grid to apply it.
 * Returns the <select>.
 */
export function makeCategoryFilter(imgs, grid, start)
{
    let select = document.createElement("select");
    select.classList = "categoryFilter";
    select.title = "Show one category";

    for(let category of [ALL_CATEGORIES, ...tokenCategoryList(imgs)])
    {
        let option = document.createElement("option");
        option.value = category;
        option.text = category;
        select.appendChild(option);
    }

    select.onchange = function ()
    {
        for(let item of grid.querySelectorAll("[data-category]"))
        {
            item.style.display = (select.value == ALL_CATEGORIES || item.dataset.category == select.value) ? "" : "none";
        }
    };

    select.onclick = (e) => e.stopPropagation(); //Don't let the click reach the grid underneath
    select.value = (start && Array.from(select.options).some((o) => o.value == start)) ? start : ALL_CATEGORIES;
    return select;
}

/**
 * A new, blank character record (playerChar/<name>) for a login joining a campaign.
 * `sampleStats` is any existing character's stats in the campaign: its keys are copied
 * blank so the character sheet has every field, with level-1 defaults filled in.
 * Placeholders keep favorites, skill tree and notes from being empty (Firebase drops
 * empty objects, and the pages expect them to exist).
 */
export function blankCharacter(name, sampleStats)
{
    let stats = {};
    for(let key of Object.keys(sampleStats ?? {})){stats[key] = "";}

    for(let ability of ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"])
    {
        stats[ability] = "+0";
        stats[`${ability}-ext`] = "10";
        stats[`${ability}Save`] = "+0";
    }

    Object.assign(stats, {"lv" : "1", "proficiency" : "+2", "AC" : "10", "Speed" : "30", "Initiative" : "+0",
        "InfusedRate" : "0", "totalHitDice" : "d8", "currentHitDice" : "1"});

    return {
        "charName" : name,
        "currentToken" : name,
        "discordName" : "",
        "infusedRate" : "0",
        "mode" : "waiting",
        "rage" : "false",
        "zoomLevel" : "100",
        "zoomSheetLevel" : "100",
        "stats" : stats,
        "skillTree" : {"start1" : "active"},
        "favorites" : {"actions" : {"hold" : {"hold" : "hold"}}, "spells" : {"hold" : {"hold" : "hold"}}},
        "notes" : {"Placeholder" : {"desc" : "Placeholder", "pos" : 0}}
    };
}

/**
 * Stats from any existing (non-DM) character in `chars`, to copy the sheet's fields from.
 */
export function sampleStats(chars)
{
    for(let name of Object.keys(chars ?? {}))
    {
        if(name != DM_LOGIN && chars[name]?.["stats"]){return chars[name]["stats"];}
    }
    return {};
}

/**
 * Phones: keeps a popup on the part of the page that's actually on screen. When the page is
 * zoomed, or the browser bars change size, "the screen" for CSS isn't what you see, so the
 * popup could run off the edge with its buttons out of reach. Returns a function that stops it.
 */
function fitToScreen(doc, backdrop, box)
{
    let win = doc.defaultView;
    let vv = win?.visualViewport;
    if(!vv){return () => {};}
    let fit = () =>
    {
        let zoom = vv.scale || 1; //Pinch-zoomed in: shown at its normal size anyway
        let width = vv.width * zoom, height = vv.height * zoom, pad = Math.min(20, width * .04);
        Object.assign(backdrop.style, {inset: "auto", left: `${vv.offsetLeft}px`, top: `${vv.offsetTop}px`, width: `${width}px`, height: `${height}px`, padding: `${pad}px`, transform: zoom == 1 ? "" : `scale(${1 / zoom})`, transformOrigin: "0 0"});
        box.style.maxHeight = `${Math.max(200, height - 2 * pad)}px`;
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => {vv.removeEventListener("resize", fit); vv.removeEventListener("scroll", fit);};
}

/**
 * Shows the site's popup box on the top page (so a popup from a zoomed frame, like the
 * character sheet, is shown full size): a framed box over a dimmed page, buttons at the
 * bottom in the middle. Clicking the dim area or pressing Esc closes it.
 *   title, message (plain text), html (trusted markup from the site's own data),
 *   boxClass (extra class for the box, e.g. "popupTall"), buttons: [{label, value, primary}],
 *   stayOpen (true: clicking the dim area or Esc doesn't close it, e.g. the spell editor)
 *   onOpen(box, close): called once it is shown, to wire up a form inside it
 * Resolves with the pressed button's value (null when closed another way).
 */
export function showPopup({title = "", message = "", html = "", boxClass = "", input = null, buttons = [{label: "Done", value: true, primary: true}], stayOpen = false, onOpen = null} = {})
{
    let doc = document;
    try{if(window.top.document.body){doc = window.top.document;}}catch(e){}

    return new Promise((resolve) =>
    {
        let el = (tag, cls, text) => {let e = doc.createElement(tag); if(cls){e.className = cls;} if(text != undefined){e.textContent = text;} return e;};
        let backdrop = el("div", "popupBackdrop");
        let box = el("div", ("popupBox " + boxClass).trim());
        box.setAttribute("role", "dialog");
        if(title){box.appendChild(el("h3", "popupTitle", title));}
        if(message){box.appendChild(el("p", "popupMessage", message));}
        if(html){let body = el("div", "popupBody"); body.innerHTML = html; box.appendChild(body);}

        //Optional text box: a primary button then resolves with its text
        let field = null;
        if(input)
        {
            field = el("input", "popupInput");
            field.type = "text";
            field.value = input.value ?? "";
            field.placeholder = input.placeholder ?? "";
            box.appendChild(field);
        }

        let stopFit = () => {};
        let close = (value) => {doc.removeEventListener("keydown", keys, true); stopFit(); backdrop.remove(); resolve(value);};
        let primaryValue = () => {let b = buttons.find((b) => b.primary); return field ? field.value : b?.value;};
        let keys = (e) =>
        {
            if(e.key == "Escape" && !stayOpen){e.preventDefault(); e.stopPropagation(); close(null);}
            else if(e.key == "Enter" && field && doc.activeElement == field){e.preventDefault(); close(primaryValue());}
        };

        let row = el("div", "popupButtons");
        for(let b of buttons)
        {
            let button = el("button", "gridButton" + (b.primary ? " popupPrimary" : ""), b.label);
            button.onclick = () => close(field && b.primary ? field.value : b.value);
            row.appendChild(button);
        }
        box.appendChild(row);

        backdrop.onclick = (e) => {if(e.target == backdrop && !stayOpen){close(null);}}; //stayOpen: only its own buttons close it
        backdrop.appendChild(box);
        doc.body.appendChild(backdrop);
        stopFit = fitToScreen(doc, backdrop, box);
        onOpen?.(box, close); //Lets a form wire up its own fields and buttons (close(value) resolves the popup)
        doc.addEventListener("keydown", keys, true);
        (field ?? row.querySelector(".popupPrimary"))?.focus({preventScroll: true});
        field?.select();
    });
}

/* ------------------------------------------------------------------------------------ *
 *  Spells missing from src/spells.json                                                  *
 *  The Cloudflare Worker looks a missing spell up on Open5e, converts it to this site's *
 *  format (with {@damage} / {@save} / {@scaledamage}) and keeps it, so the D&D and      *
 *  Sheets sites both have it from then on. The list it has kept is added on load.       *
 * ------------------------------------------------------------------------------------ */
export const SPELL_SERVICE = "https://statblock.vitheaxolotl.workers.dev";

/**
 * Adds the shared list's spells ({level: {Name: spell}}) to `target`. A spell edited in the
 * editor replaces the built-in copy with the same name (any level, any capitalisation).
 */
export function mergeSpells(target, extra)
{
    for(let [level, list] of Object.entries(extra ?? {}))
    {
        for(let [name, spell] of Object.entries(list ?? {}))
        {
            removeNamed(target, name);
            (target[level] ??= {})[name] = spell;
        }
    }
    return target;
}

/** Removes every entry called `name` (any group, any capitalisation) from {group: {Name: entry}}. */
export function removeNamed(target, name)
{
    let lower = String(name).toLowerCase();
    for(let list of Object.values(target ?? {}))
    {
        for(let key of Object.keys(list ?? {})){if(key != "hold" && key.toLowerCase() == lower){delete list[key];}}
    }
}

/** The spell with this name in a spell list (any level, any capitalisation): {level, key, spell} or null. */
export function findSpellIn(spells, name)
{
    let target = String(name ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    if(!target){return null;}

    for(let [level, list] of Object.entries(spells ?? {}))
    {
        for(let [key, spell] of Object.entries(list ?? {}))
        {
            if(key != "hold" && (key.toLowerCase() == target || String(spell?.["name"] ?? "").toLowerCase() == target)){return {level, key, spell};}
        }
    }
    return null;
}

/**
 * Finds a spell by name: in the site's list first, otherwise through the Worker (which adds
 * it for next time). Resolves {level, key, spell} or null if Open5e doesn't have it either.
 */
export async function findSpell(name, spells = window.top.parent.wholeSpells)
{
    let have = findSpellIn(spells, name);
    if(have){return have;}

    try
    {
        let response = await fetch(`${SPELL_SERVICE}/spell?name=${encodeURIComponent(String(name).trim())}`);
        if(!response.ok){return null;}
        let data = await response.json();
        if(!data?.spell){return null;}
        if(spells){(spells[data.level] ??= {})[data.spell.name] = data.spell;}
        return {level: data.level, key: data.spell.name, spell: data.spell};
    }
    catch(error)
    {
        console.error("Spell lookup failed:", error);
        return null;
    }
}

/** Adds the shared list's abilities ({tag: {Name: ability}}); an edited one replaces the built-in copy. */
export function mergeAbilities(target, extra)
{
    for(let [tag, list] of Object.entries(extra ?? {}))
    {
        for(let [name, ability] of Object.entries(list ?? {}))
        {
            removeNamed(target, name);
            (target[tag] ??= {})[name] = ability;
        }
    }
    return target;
}

/** The ability with this exact name (any tag, any capitalisation): {tag, key, ability} or null. */
export function findAbilityIn(actions, name)
{
    let target = String(name ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    if(!target){return null;}

    for(let [tag, list] of Object.entries(actions ?? {}))
    {
        for(let [key, ability] of Object.entries(list ?? {}))
        {
            if(key != "hold" && key.toLowerCase() == target){return {tag, key, ability};}
        }
    }
    return null;
}

/**
 * Finds an ability through the Worker: a class feature on Open5e (`cls` first, then any
 * class) or a feat (filed under Misc). It's added to `actions` and kept for next time.
 * Resolves {tag, key, ability} or null.
 */
export async function findAbility(name, cls, actions = window.top.parent.wholeActions)
{
    let have = findAbilityIn(actions, name);
    if(have){return have;}

    try
    {
        let response = await fetch(`${SPELL_SERVICE}/ability?name=${encodeURIComponent(String(name).trim())}&class=${encodeURIComponent(cls ?? "")}`);
        if(!response.ok){return null;}
        let data = await response.json();
        if(!data?.ability){return null;}
        if(actions){(actions[data.tag] ??= {})[data.ability.name] = data.ability;}
        return {tag: data.tag, key: data.ability.name, ability: data.ability};
    }
    catch(error)
    {
        console.error("Ability lookup failed:", error);
        return null;
    }
}

/**
 * The spell card popup (the eye icons): the spell's details on parchment, with Edit next to
 * Done when `onEdit` is given (it's called after the card closes).
 */
export async function showSpellCard(spell, {onEdit, note} = {})
{
    let line = (label, value) => `<p class="card-text">${label}: ${value ?? ""}</p>`;
    let buttons = onEdit ? [{label: "Edit", value: "edit"}, {label: "Done", value: true, primary: true}] : undefined;
    let choice = await showPopup({boxClass: "popupSpell", buttons, html:
        `<div class="card-body notes">
            <h5 class="card-title">${spell["name"]}</h5>
            ${note ? `<p class="card-text cardFrom"><i>${String(note).replace(/</g, "&lt;")}</i></p>` : ""}
            ${line("Cast Time", spell["castTime"])}
            ${line("Range", spell["range"])}
            ${line("Components", spell["components"])}
            ${line("Duration", spell["duration"])}
            ${spell["concentration"] == "true" ? `<p class="card-text">Concentration</p>` : ""}
            ${descriptionHtml(spell["description"])}
        </div>`});
    if(choice == "edit"){onEdit();}
}

/**
 * A spell that's in neither list (nor on Open5e): offer to create it, or look it up on Roll20
 * in a new tab (Roll20 won't open inside the site).
 */
export async function showSpellMissing(name, {onCreate} = {})
{
    let buttons = [{label: "Open on Roll20", value: "roll20"}, {label: "Done", value: true, primary: !onCreate}];
    if(onCreate){buttons.unshift({label: "Create it", value: "create", primary: true});}
    let choice = await showPopup({title: name, message: `${name} isn't in the spell list${onCreate ? " yet. Create it to add it for everyone" : ""}.`, buttons});
    if(choice == "create"){onCreate();}
    else if(choice == "roll20"){window.open(`https://roll20.net/compendium/dnd5e/${encodeURIComponent(name)}`, "_blank", "noopener");}
}

/* ------------------------------------------------------------------------------------ *
 *  The roll tags spells and abilities can use (read by mapControler.js handleUseAction). *
 *  Shown on the help page's Actions tab and when editing a spell/ability, so both stay   *
 *  the same. Add new tags here.                                                          *
 * ------------------------------------------------------------------------------------ */
export const ROLL_TAGS = [
    ["Rolling to hit", [
        ["{@damage 3d4}", "Rolls to hit against each target's AC, then 3d4 damage on a hit. If the text says <b>regains</b>, it heals instead."],
        ["{+3toHit}", "Uses +3 as the attack bonus instead of asking for it (e.g. {+7toHit} for a monster's attack)."],
        ["Damage 1d8+4 (no tag)", "An ability written without tags still rolls: \"Damage 1d8+4\", \"Hit: 7 (1d8 + 3)\" or \"deals 1d6 slashing damage\" rolls to hit and then that damage. The attack bonus is proficiency + Strength, or Dexterity when it's higher for a finesse or ranged weapon or a Monk's unarmed strike."],
    ]],
    ["Saves and checks", [
        ["{@save}", "The targets make a save. The ability is taken from the text (\"Dexterity saving throw\") or from {@skill}. Whoever controls each target (the DM for monsters, a player for their character and summons) gets a popup to roll it, with the modifier from the sheet (a blank one is saved to the sheet)."],
        ["{@save 2d6}", "The same, and rolls 2d6 damage once, when it's cast: those who fail take it all, those who save take half if the text says so, or none."],
        ["{DC15}", "The DC to beat for that {@save}, instead of asking for your Spell DC."],
        ["{@skill Perception}", "Which skill or check the targets roll for the {@save}."],
        ["{@respond}", "Response: opens the save popup for the latest save, with your other tokens to tick, for anyone the caster forgot to target."],
    ]],
    ["Other rolls", [
        ["{@sDice 2d4}", "Just rolls 2d4 on every target, no attack roll (extra damage, healing...)."],
        ["{@scaledamage 1d8+4|1-9|1d8}", "Casting at higher levels: adds a level dropdown. 1d8+4 at its base level; it can be cast from level 1 to 9; +1d8 for each level above."],
        ["{@sneak}", "Rolls Sneak Attack: half your level (rounded up) in d6s."],
        ["{@absorb}", "Absorption: adds a level dropdown and rolls the dice for the level picked."],
        ["{@infuseRate}", "Rolls a d100 infusion check against your infusion rate."],
    ]],
    ["Hit points, rage and summons", [
        ["{@temp 5}", "Gives each target 5 hit points (up to their max), or 5 temporary hit points if the text says <b>temporary hit points</b>."],
        ["{@Rage}", "Turns your rage on (rage adds +2 to {@damage} rolls)."],
        ["{@Summon pictureName:Hp:border:AC:Modifiers:Quantity}", "Puts tokens on the map. The picture name decides the picture and id (a universal one is 'genericA'), then max HP, border colour, AC, token modifiers and how many. E.g. {@Summon genericA:10:blue:15:none:4} summons 4 generic tokens with 10 HP and 15 AC."],
    ]],
    ["Using your sheet's numbers", [
        ["$Strength$", "Puts in a stat from your character sheet. Works with any stat name, e.g. {@damage 1d8+$Strength$}."],
        ["$spellBonus$", "Your spell attack bonus, e.g. {@damage 2d8+$spellBonus$} for healing."],
    ]],
    ["Lasting effects (no tag needed: read from the text)", [
        ["adds 1d4 to the attack roll or saving throw", "Like Bless (\"subtracts\" like Bane): put on the targets for the spell's duration, and rolled on their attacks and saves."],
        ["an extra 1d6 damage ... whenever you hit it", "Like Hunter's Mark or Hex: extra damage against the targets. \"Your weapon attacks deal an extra 1d4\" (Divine Favor) works on every hit."],
        ["a +2 bonus to AC", "Like Shield of Faith: the target's AC is higher while it lasts (\"you gain\" puts it on you, like Shield)."],
        ["advantage on attack rolls / attack rolls against it have advantage", "Advantage on its own attacks, or for anyone attacking it (Faerie Fire, Reckless Attack, Blur)."],
        ["is paralyzed / has the Restrained condition", "Conditions: a failed save adds them when the target answers with Response."],
        ["reroll the die if it rolls a 1 ... for your Unarmed Strike", "Rerolls low damage dice every time (\"for your X\" limits it to X). \"push it 5 feet\" is shown as a reminder."],
        ["Duration / \"for 1 minute\" / Concentration", "How long it lasts, in rounds of the turn order. A new concentration spell ends the caster's last one. A long rest ends them all. See and end them under Effects on the dashboard."],
    ]],
    ["Layout", [
        ["{@Choice}", "Starts a bullet point."],
        ["{@enter}", "Starts a new line, as if you pressed Enter."],
    ]],
];

/** The roll tags as a list (for innerHTML). */
export function rollTagHelp()
{
    return ROLL_TAGS.map(([heading, tags]) =>
        `<li class="tagHeading">${heading}</li>` + tags.map(([tag, what]) => `<li><b>${tag}</b>: ${what}</li>`).join("")
    ).join("") +
    `<li class="tagHeading">Labels only</li><li>Other tags like {@condition unconscious}, {@spell shield} or {@action Dash} just name something in the text. They don't roll anything.</li>`;
}

