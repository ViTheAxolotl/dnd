/**
 * fullScreen.js — the full-screen button (the same file is on the D&D site and the Sheets
 * site: keep the two copies the same).
 *
 * fullScreenButton(button, area, {onChange}) makes `button` show `area` on the whole screen
 * and back. It uses the browser's real full screen where it can; iPhones don't allow that for
 * web pages, so there `area` simply fills the page. Esc, or the button again, goes back.
 * onChange(isFull) runs after each switch (e.g. to resize a sheet for the new space).
 * The button only shows an icon: corners pointing out (go full screen) or in (go back).
 */

const ICON_OPEN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>`;
const ICON_CLOSE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>`;
const areas = new Set();

/** Shows or hides `area` on the whole screen (on = true / false, or leave out to switch). */
function setFull(area, on)
{
    let button = area.fullButton;
    if(typeof on != "boolean"){on = !area.classList.contains("isFull");}
    if(on){for(let other of areas){if(other != area && other.classList.contains("isFull")){setFull(other, false);}}} //One at a time

    area.classList.toggle("isFull", on);
    document.body.classList.toggle("fullOpen", [...areas].some((a) => a.classList.contains("isFull"))); //The page behind doesn't scroll
    button.innerHTML = on ? ICON_CLOSE : ICON_OPEN;
    button.title = on ? "Exit full screen" : "Full screen";
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-pressed", String(on));

    try
    {
        if(on && !document.fullscreenElement){document.documentElement.requestFullscreen?.().catch(() => {});}
        if(!on && document.fullscreenElement && ![...areas].some((a) => a.classList.contains("isFull"))){document.exitFullscreen?.().catch(() => {});}
    }
    catch(e){} //No real full screen here: filling the page is enough

    setTimeout(() => area.onFullChange?.(on), 60); //After the browser has resized
}

/** Makes `button` toggle full screen for `area`. */
export function fullScreenButton(button, area, {onChange} = {})
{
    if(!button || !area){return;}
    button.type = "button";
    button.classList.add("fullBtn");
    area.classList.add("fullArea");
    area.fullButton = button;
    area.onFullChange = onChange;
    areas.add(area);
    button.innerHTML = ICON_OPEN;
    button.title = "Full screen";
    button.setAttribute("aria-label", "Full screen");
    button.onclick = (e) => {e.preventDefault(); setFull(area);};
}

/** True if `area` is showing full screen. */
export function isFull(area)
{
    return !!area?.classList.contains("isFull");
}

//Leaving the browser's full screen (Esc, or the phone's back gesture) leaves ours too
document.addEventListener("fullscreenchange", () =>
{
    if(document.fullscreenElement){return;}
    for(let area of areas){if(area.classList.contains("isFull")){setFull(area, false);}}
});

//Esc where the browser has no real full screen
document.addEventListener("keydown", (e) =>
{
    if(e.key != "Escape" || document.fullscreenElement){return;}
    for(let area of areas){if(area.classList.contains("isFull")){setFull(area, false);}}
});

//The space changed size (phone turned, window resized): let the area resize its contents
window.addEventListener("resize", () =>
{
    for(let area of areas){if(area.classList.contains("isFull")){area.onFullChange?.(true);}}
});
