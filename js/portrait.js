/**
 * portrait.js — the character's portrait above the sheet, with its upload button, as on the
 * sheets site. Used by the dashboard's Sheet tab (mapControler.js) and sheet.html (sheetHost.js),
 * which both have this in their page:
 *
 *   <div id="portraitArea">
 *     <img id="portrait" alt="Character portrait" hidden/>
 *     <div><label id="uploadLabel" for="uploadBTN">Upload New Portrait</label><input type="file" accept="image/*" id="uploadBTN"></div>
 *   </div>
 *
 * setUpPortrait(character) hooks up the upload button and returns show(), which the page runs
 * whenever its characters change. `character()` says whose portrait it is (a character key in
 * window.wholeChar), or null for none (the area hides).
 *
 * The link is saved as playerChar/<character>/image (in the page's campaign); the picture
 * itself goes to Storage at images/portraits/<campaign>/<character>, shrunk in the browser first.
 */

"use strict";
import { uploadBytes, getDownloadURL, ref as sRef } from "https://www.gstatic.com/firebasejs/9.15.0/firebase-storage.js";
import imageCompression from 'https://cdn.jsdelivr.net/npm/browser-image-compression@2.0.2/dist/browser-image-compression.mjs';
import { storage, setDoc, showPopup, campaign } from './viMethods.js';

export function setUpPortrait(character)
{
    let area = document.getElementById("portraitArea");
    let img = document.getElementById("portrait");
    let label = document.getElementById("uploadLabel");
    let input = document.getElementById("uploadBTN");
    if(!area || !img || !input){return () => {};}

    let uploading = false;

    /** Shows (or hides) the portrait for the character the sheet shows. */
    function show()
    {
        let who = character();
        area.hidden = !who;
        let link = who ? window.wholeChar?.[who]?.["image"] : null;
        let has = typeof link == "string" && /^https:\/\//.test(link);
        if(has && img.getAttribute("src") != link){img.src = link;}
        img.hidden = !has;
        img.alt = who ? `${window.wholeChar?.[who]?.["charName"] || who}'s portrait` : "Character portrait";
        if(label && !uploading){label.textContent = has ? "Upload New Portrait" : "Upload a Portrait";}
    }

    //Shrinks the picture (at most about 0.4 MB, 1024px, as the sheets site does), stores it,
    //and saves its link on the character
    input.addEventListener("change", async () =>
    {
        let file = input.files?.[0];
        let who = character();
        if(!file || !who){return;}

        uploading = true;
        input.disabled = true;
        if(label){label.textContent = "Uploading…";}

        try
        {
            let small = await imageCompression(file, {maxSizeMB: 0.4, maxWidthOrHeight: 1024, useWebWorker: true});
            let snapshot = await uploadBytes(sRef(storage, `images/portraits/${campaign ?? "campaign"}/${who}`), small);
            let link = await getDownloadURL(snapshot.ref);
            await setDoc(`playerChar/${who}/image`, link);
            (window.wholeChar[who] ??= {})["image"] = link; //Shown straight away (the database echo follows)
        }

        catch(error)
        {
            console.error("Portrait upload failed:", error);
            showPopup({title: "Upload failed", message: `The portrait didn't upload: ${error?.message ?? error}`, buttons: [{label: "OK", value: true, primary: true}]});
        }

        finally
        {
            uploading = false;
            input.disabled = false;
            input.value = ""; //So the same file can be picked again
            show();
        }
    });

    return show;
}
