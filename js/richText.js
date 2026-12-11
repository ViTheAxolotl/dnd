/**
 * richText.js — "mini doc" formatting for the multi-line text boxes (the same file is on the
 * D&D site and the Sheets site: keep the two copies the same).
 *
 * richEditor(textarea) turns a <textarea> into a box with a toolbar:
 *   undo / redo, font, text size (− size +), bold, italic, underline, strikethrough, text colour,
 *   highlight, bullet list, numbered list, checklist (click a box to tick it), align left / centre / right, table, divider line,
 *   clear formatting. The pen button at the top right hides or shows the toolbar (for just
 *   reading); that choice is remembered for every box.
 * Inside a table a second row of tools appears: add a row above / below, add a column left /
 * right, delete the row / column, header row on or off, column / row / table size, even
 * columns, table left / centre / right, delete the table. With a mouse, drag a column's edge
 * or a row's bottom edge to resize them, the table's left or right edge to make it narrower
 * or wider, and its top edge to slide it left or right. Columns keep their widths while typing.
 * Ctrl/Cmd+B, I, U, Z and Y work too; Tab / Shift+Tab move a list item in or out, and in a
 * table Tab moves to the next cell (adding a row at the end).
 *
 * The textarea stays in the page (hidden) and keeps the box's value, so all the code that
 * already reads, fills and saves these boxes keeps working:
 *   - reading textarea.value gives the formatted text (simple, safe HTML)
 *   - setting textarea.value shows it in the box (old plain text is converted: lines that
 *     start with "•" or "{@Choice}" become a bullet list)
 *   - typing fires "input" on the textarea (autosave) and leaving the box fires "change"
 *
 * Saved text only ever contains these tags: b, strong, i, em, u, s, h3, h4, h5, ul, ol, li,
 * div, p, br, hr, span, table, colgroup, col, thead, tbody, tr, th, td; and only these
 * styles: text-align; colour, background colour, one of the fonts below and a size (8–72px,
 * or an old size word) on spans; widths (%) and a left margin (%) on tables, widths (%) on
 * columns; heights (px) on rows; and only these classes: rtChecklist on a bullet list (a
 * checklist) and rtDone on its ticked items. Everything else is removed, so nothing typed or
 * pasted can run as code.
 *
 * Helpers for showing or reading saved text elsewhere:
 *   richHtml(value)    -> safe HTML to show (plain text becomes paragraphs and bullet lists)
 *   richToPlain(value) -> plain text with line breaks (for Discord and alerts)
 *   richToCodes(value) -> the same, but bullet items written as "{@Choice} ..." lines, the
 *                         way spell and ability descriptions have always been written, so
 *                         everything that reads roll codes keeps working
 *   isRich(value)      -> true if the value is formatted text (has tags)
 */

const ALLOWED = new Set(["B", "STRONG", "I", "EM", "U", "S", "H3", "H4", "H5", "UL", "OL", "LI", "DIV", "P", "BR", "HR", "SPAN",
    "TABLE", "COLGROUP", "COL", "THEAD", "TBODY", "TR", "TH", "TD"]);
const RENAME = {STRIKE: "S", DEL: "S", INS: "U", H1: "H3", H2: "H4", H6: "H5", TFOOT: "TBODY", FONT: "SPAN", MARK: "SPAN"};
const ALIGNABLE = new Set(["DIV", "P", "LI", "UL", "OL", "H3", "H4", "H5", "TD", "TH"]);
const DROP = new Set(["SCRIPT", "STYLE", "TEMPLATE", "IFRAME", "OBJECT", "EMBED", "HEAD", "TITLE", "META", "LINK", "SVG", "MATH", "NOSCRIPT", "CANVAS", "VIDEO", "AUDIO", "IMG", "INPUT", "BUTTON", "SELECT", "TEXTAREA", "FORM"]);
const BLOCKISH = new Set(["SECTION", "ARTICLE", "BLOCKQUOTE", "PRE", "HEADER", "FOOTER", "ASIDE", "NAV", "MAIN", "FIGURE", "FIGCAPTION", "DL", "DT", "DD", "ADDRESS", "CENTER"]);
const ALIGNS = ["left", "center", "right"];
const RICH_TAG = /<\/?(b|strong|i|em|u|s|h3|h4|h5|ul|ol|li|div|p|br|hr|span|table|colgroup|col|thead|tbody|tr|th|td)\b[^>]*>/i;

/** Colours offered by the toolbar (they read well on the parchment). */
export const TEXT_COLOURS = [["Ink", ""], ["Dark red", "#8b1e1e"], ["Red", "#c0392b"], ["Orange", "#b9661b"], ["Gold", "#8a6d1f"], ["Green", "#2e6b2e"], ["Teal", "#1f6b6b"], ["Blue", "#1f4e8b"], ["Purple", "#5e3a8b"], ["Grey", "#6b6257"]];
export const HIGHLIGHTS = [["None", ""], ["Yellow", "#f7e27a"], ["Green", "#c6e7a6"], ["Blue", "#bcd7f2"], ["Pink", "#f2c1d1"], ["Orange", "#f5c99b"], ["Purple", "#d9c7ef"], ["Grey", "#d6cfc3"]];

/**
 * Fonts offered by the toolbar: [menu name, CSS font list]. "Default" is the site's own text
 * font, so it's saved as no font at all. The extra ones are loaded in Styles.css.
 */
export const FONTS = [
    ["Default", ""],
    ["Old Book", "'IM Fell English', Georgia, serif"],
    ["Small Caps", "'IM Fell English SC', Georgia, serif"],
    ["Medieval", "'MedievalSharp', 'IM Fell English', cursive"],
    ["Celtic", "'Uncial Antiqua', 'IM Fell English', serif"],
    ["Elegant", "'Cinzel', Georgia, serif"],
    ["Handwritten", "'Caveat', 'Segoe Print', cursive"],
    ["Plain", "Arial, Helvetica, sans-serif"],
    ["Typewriter", "'Courier New', Courier, monospace"],
];

/** Old text sizes (the size menu before the − / + buttons): [name, CSS size word, the browser's 1-7 size number]. Still read. */
export const SIZES = [["Small", "small", 2], ["Normal", "", 3], ["Large", "large", 4], ["Larger", "x-large", 5], ["Huge", "xx-large", 6]];
const SIZE_WORDS = new Set(["x-small", "small", "large", "x-large", "xx-large"]);
/** The steps the − / + size buttons go through, in px (like Google Docs). Saved as px on a span. */
export const SIZE_STEPS = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];
const MIN_SIZE = 8, MAX_SIZE = 72;

/** The toolbar font a CSS font list stands for (matched on its first name), or null. */
function knownFont(value)
{
    let first = String(value ?? "").split(",")[0].replace(/["']/g, "").trim().toLowerCase();
    if(!first){return null;}
    return FONTS.find(([name, stack]) => stack && stack.split(",")[0].replace(/["']/g, "").trim().toLowerCase() == first) ?? null;
}

/** True if the value is formatted text (has any of the tags the editor makes). */
export function isRich(value)
{
    return RICH_TAG.test(String(value ?? ""));
}

function escapeHtml(text)
{
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** A CSS colour only if it's a plain #hex or rgb()/rgba() value (nothing else is kept). */
function safeColour(value)
{
    let v = String(value ?? "").trim().toLowerCase();
    if(/^#[0-9a-f]{3,8}$/.test(v)){return v;}
    if(/^rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+%?\s*)?\)$/.test(v)){return v;}
    return "";
}

/** Black, white and transparent add nothing on the parchment (pasted text is full of them). */
function plainColour(v)
{
    let s = v.replace(/\s/g, "");
    return ["#000", "#000000", "rgb(0,0,0)", "#fff", "#ffffff", "rgb(255,255,255)", "rgba(0,0,0,0)", "transparent"].includes(s) || /^rgba\([\d.,]+,0\)$/.test(s);
}

/**
 * Old plain text as formatted text: each line is a line of its own, and lines that start
 * with "•" (the sheet's old automatic bullets) or "{@Choice}" become a bullet list.
 */
export function plainToRich(text)
{
    let lines = String(text ?? "").replace(/\r/g, "").split("\n");
    let html = "";
    let list = false;

    for(let raw of lines)
    {
        let bullet = raw.match(/^\s*(?:•|\{@Choice\})\s*(.*)$/i);

        if(bullet)
        {
            if(!list){html += "<ul>"; list = true;}
            html += `<li>${escapeHtml(bullet[1]) || "<br>"}</li>`;
            continue;
        }

        if(list){html += "</ul>"; list = false;}
        html += `<div>${escapeHtml(raw) || "<br>"}</div>`;
    }

    if(list){html += "</ul>";}
    return html;
}

/** Keeps only the allowed tags, alignment and colours; anything else is unwrapped (its text kept). */
export function sanitizeRich(html)
{
    let doc = new DOMParser().parseFromString(`<body>${String(html ?? "")}</body>`, "text/html");
    let make = (tag) => doc.createElement(tag);

    let clean = (node, out) =>
    {
        for(let child of [...node.childNodes])
        {
            if(child.nodeType == 3) //Text
            {
                let words = child.nodeValue.replace(/\n/g, " ").replace(/\u200B/g, "");
                if(words){out.appendChild(doc.createTextNode(words));}
                continue;
            }

            if(child.nodeType != 1){continue;} //Comments etc.
            let original = child.tagName;
            if(DROP.has(original)){continue;}
            let tag = RENAME[original] ?? original;
            let st = child.style;

            if(!ALLOWED.has(tag)) //Unknown tag: keep what's inside it
            {
                if(BLOCKISH.has(tag) || /^H\d$/.test(tag)){let block = make("div"); clean(child, block); out.appendChild(block);}
                else{clean(child, out);}
                continue;
            }

            let copy = make(tag.toLowerCase());

            //Alignment on blocks and table cells
            let align = (st?.textAlign || child.getAttribute("align") || "").toLowerCase();
            if(align == "start"){align = "left";}
            if(align == "end"){align = "right";}
            if(ALIGNABLE.has(tag) && ALIGNS.includes(align) && align != "left"){copy.style.textAlign = align;}

            if(tag == "SPAN") //Colours, and bold/italic/underline/strike written as styles
            {
                let colour = safeColour(original == "FONT" ? child.getAttribute("color") : st?.color);
                let back = safeColour(st?.backgroundColor || (original == "MARK" ? "#f7e27a" : ""));
                if(colour && !plainColour(colour)){copy.style.color = colour;}
                if(back && !plainColour(back)){copy.style.backgroundColor = back;}
                let font = knownFont(st?.fontFamily || (original == "FONT" ? child.getAttribute("face") : ""));
                if(font){copy.style.fontFamily = font[1];}
                let size = String(st?.fontSize ?? "").toLowerCase();
                if(original == "FONT" && child.getAttribute("size")){size = (SIZES.find((z) => String(z[2]) == child.getAttribute("size")) ?? [])[1] ?? "";}
                if(size == "xxx-large"){size = "48px";} //(Only ever pasted)
                let px = size.match(/^(\d+(?:\.\d+)?)px$/);
                if(px){copy.style.fontSize = `${Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(parseFloat(px[1]))))}px`;}
                else if(SIZE_WORDS.has(size)){copy.style.fontSize = size;}

                let inner = copy;
                let wrap = (t) => {let e = make(t); inner.appendChild(e); inner = e;};
                if(st && (st.fontWeight == "bold" || parseInt(st.fontWeight) >= 600)){wrap("b");}
                if(st && st.fontStyle == "italic"){wrap("i");}
                let deco = st ? (st.textDecoration || st.textDecorationLine || "") : "";
                if(/underline/.test(deco)){wrap("u");}
                if(/line-through/.test(deco)){wrap("s");}
                clean(child, inner);

                if(!copy.hasChildNodes()){continue;} //Empty (a size picked but nothing typed)
                if(!copy.getAttribute("style")) //No colour: the span itself adds nothing
                {
                    while(copy.firstChild){out.appendChild(copy.firstChild);}
                    continue;
                }

                out.appendChild(copy);
                continue;
            }

            //Table sizes: widths in % on tables and columns, heights in px on rows
            let percent = (v) => {let m = String(v ?? "").match(/^(\d+(?:\.\d+)?)%$/); return m ? Math.min(100, Math.max(1, parseFloat(m[1]))) : null;};
            if(tag == "TABLE" || tag == "COL")
            {
                let w = percent(st?.width);
                if(w != null){copy.style.width = `${Math.round(w * 10) / 10}%`;}
            }
            if(tag == "TABLE") //Moved / centred: its distance from the left
            {
                let m = String(st?.marginLeft ?? "").match(/^(\d+(?:\.\d+)?)%$/);
                if(m && parseFloat(m[1]) > 0){copy.style.marginLeft = `${Math.min(85, Math.round(parseFloat(m[1]) * 10) / 10)}%`;}
            }
            if(tag == "TR")
            {
                let h = String(st?.height ?? "").match(/^(\d+(?:\.\d+)?)px$/);
                if(h){copy.style.height = `${Math.min(800, Math.max(16, Math.round(parseFloat(h[1]))))}px`;}
            }

            //Checklists: a bullet list marked rtChecklist; ticked items marked rtDone
            if(tag == "UL" && child.classList.contains("rtChecklist")){copy.className = "rtChecklist";}
            if(tag == "LI" && child.classList.contains("rtDone") && child.parentElement?.matches?.("ul.rtChecklist")){copy.className = "rtDone";}

            if(tag == "HR" || tag == "BR" || tag == "COL"){out.appendChild(copy); continue;}
            clean(child, copy);
            out.appendChild(copy);
        }
    };

    let holder = make("div");
    clean(doc.body, holder);

    //Tables must keep their shape: rows only in tables, cells only in rows
    for(let tr of [...holder.querySelectorAll("tr")]){if(!tr.closest("table")){tr.replaceWith(...tr.childNodes);}}
    for(let cell of [...holder.querySelectorAll("td, th")]){if(!cell.closest("tr")){let d = make("div"); d.append(...cell.childNodes); cell.replaceWith(d);}}
    for(let table of [...holder.querySelectorAll("table")]){if(!table.querySelector("td, th")){table.remove();}}
    for(let col of [...holder.querySelectorAll("col")]){if(col.parentElement?.tagName != "COLGROUP"){col.remove();}}
    for(let group of [...holder.querySelectorAll("colgroup")]){if(group.parentElement?.tagName != "TABLE" || !group.querySelector("col")){group.remove();}}
    return holder.innerHTML;
}

/** Safe HTML to show a saved value (formatted or old plain text). */
export function richHtml(value)
{
    let text = String(value ?? "");
    if(text.trim() == ""){return "";}
    return isRich(text) ? sanitizeRich(text) : plainToRich(text);
}

/** Plain text with line breaks, for Discord, alerts and anything that reads codes. */
export function richToPlain(value, {bullet = "• "} = {})
{
    let text = String(value ?? "");
    if(!isRich(text)){return text;}

    let doc = new DOMParser().parseFromString(`<body>${sanitizeRich(text)}</body>`, "text/html");
    let lines = [];
    let line = "";
    let push = () => {lines.push(line); line = "";};
    let cellText = (cell) => cell.textContent.replace(/\s+/g, " ").trim();

    let walk = (node, listType, number) =>
    {
        for(let child of node.childNodes)
        {
            if(child.nodeType == 3){line += child.nodeValue; continue;}
            if(child.nodeType != 1){continue;}
            let tag = child.tagName;

            if(tag == "BR"){push(); continue;}
            if(tag == "HR"){if(line.trim() != ""){push();} line = "———"; push(); continue;}

            if(tag == "TABLE") //One line per row: "cell | cell | cell"
            {
                if(line.trim() != ""){push();}
                for(let tr of child.querySelectorAll("tr")){line = [...tr.children].map(cellText).join(" | "); push();}
                continue;
            }

            if(tag == "UL" || tag == "OL"){if(line.trim() != ""){push();} let n = {count: 0}; walk(child, child.classList.contains("rtChecklist") ? "CHECK" : tag, n); continue;}

            if(tag == "LI")
            {
                if(line.trim() != ""){push();}
                number.count++;
                line = listType == "OL" ? `${number.count}. ` : listType == "CHECK" ? (child.classList.contains("rtDone") ? "☑ " : "☐ ") : bullet;
                walk(child, listType, number);
                push();
                continue;
            }

            if(["DIV", "P", "H3", "H4", "H5"].includes(tag))
            {
                if(line.trim() != ""){push();}
                walk(child, listType, number);
                if(line != ""){push();}
                continue;
            }

            walk(child, listType, number);
        }
    };

    walk(doc.body, null, {count: 0});
    if(line != ""){push();}
    return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** A description in the site's plain roll-code format (bullets as {@Choice} lines; checklist items stay ☐ / ☑). */
export function richToCodes(value)
{
    return richToPlain(value, {bullet: "{@Choice} "});
}

/* ------------------------------------------------------------------------------------ *
 *  The editor                                                                          *
 * ------------------------------------------------------------------------------------ */

const SVG = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const ICONS = {
    undo: SVG(`<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>`),
    redo: SVG(`<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>`),
    bold: "<b>B</b>",
    italic: "<i>I</i>",
    underline: "<u>U</u>",
    strikeThrough: "<s>S</s>",
    foreColor: SVG(`<path d="M7 16L12 4l5 12M9 12h6"/><rect class="swatch" x="4" y="19" width="16" height="3" rx="1"/>`),
    hiliteColor: SVG(`<path d="M6 15l7-9 4 3-7 9H6z"/><rect class="swatch" x="4" y="19" width="16" height="3" rx="1"/>`),
    insertUnorderedList: SVG(`<circle cx="5" cy="7" r="1.6"/><circle cx="5" cy="12" r="1.6"/><circle cx="5" cy="17" r="1.6"/><path d="M9 7h11M9 12h11M9 17h11"/>`),
    insertOrderedList: SVG(`<path d="M10 7h10M10 12h10M10 17h10"/><text x="2.5" y="9" font-size="6.5">1</text><text x="2.5" y="14" font-size="6.5">2</text><text x="2.5" y="19" font-size="6.5">3</text>`),
    checklist: SVG(`<rect x="3" y="4.5" width="5" height="5" rx="1"/><path d="M4.2 7l1.1 1.2 2-2.4"/><rect x="3" y="14.5" width="5" height="5" rx="1"/><path d="M11 7h10M11 17h10"/>`),
    sizeDown: SVG(`<path d="M6 12h12"/>`),
    sizeUp: SVG(`<path d="M6 12h12M12 6v12"/>`),
    justifyLeft: SVG(`<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>`),
    justifyCenter: SVG(`<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>`),
    justifyRight: SVG(`<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>`),
    table: SVG(`<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 9.5h18M3 15h18M9 4v16M15 4v16"/>`),
    insertHorizontalRule: SVG(`<path d="M3 12h18"/><path d="M7 7h10M7 17h10" stroke-opacity=".35"/>`),
    removeFormat: SVG(`<path d="M6 5h12M12 5l-3 14M15 13l5 5M20 13l-5 5"/>`),
};

//The toolbar, in order (null = a divider)
const TOOLS = [
    ["undo", "Undo (Ctrl+Z)"], ["redo", "Redo (Ctrl+Y)"], null,
    ["font", "Font"], ["size", "Text size"], null,
    ["bold", "Bold (Ctrl+B)"], ["italic", "Italic (Ctrl+I)"], ["underline", "Underline (Ctrl+U)"], ["strikeThrough", "Strikethrough"],
    ["foreColor", "Text colour"], ["hiliteColor", "Highlight"], null,
    ["insertUnorderedList", "Bullet list"], ["insertOrderedList", "Numbered list"], ["checklist", "Checklist"], null,
    ["justifyLeft", "Align left"], ["justifyCenter", "Align centre"], ["justifyRight", "Align right"], null,
    ["table", "Table"], ["insertHorizontalRule", "Divider line"], ["removeFormat", "Clear formatting"],
];

const TABLE_TOOLS = [
    ["rowAbove", "+ Row above"], ["rowBelow", "+ Row below"], ["colLeft", "+ Column left"], ["colRight", "+ Column right"],
    ["delRow", "− Row"], ["delCol", "− Column"], ["header", "Header row"], null,
    ["colNarrow", "Column narrower"], ["colWider", "Column wider"], ["rowShorter", "Row shorter"], ["rowTaller", "Row taller"],
    ["tableNarrow", "Table narrower"], ["tableWider", "Table wider"], ["evenCols", "Even columns"], null,
    ["tableLeft", "Table left"], ["tableCentre", "Table centre"], ["tableRight", "Table right"], null,
    ["delTable", "Delete table"],
];

const TOOLBAR_KEY = "rtToolbarHidden"; //Remembered on this device: "1" = toolbars hidden
const valueProp = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");

/**
 * Turns `textarea` into a formatting box (see the top of this file). Safe to call twice.
 * Returns the editable area.
 */
export function richEditor(textarea)
{
    if(!textarea || textarea.richEditor){return textarea?.richEditor;}
    let doc = textarea.ownerDocument;
    let el = (tag, cls) => {let e = doc.createElement(tag); if(cls){e.className = cls;} return e;};

    let box = el("div", "rtBox");
    let bar = el("div", "rtBar rtMain");
    bar.setAttribute("role", "toolbar");
    let tableBar = el("div", "rtBar rtTableBar");
    tableBar.hidden = true;
    let edit = el("div", "rtEdit");
    edit.contentEditable = "true";
    edit.setAttribute("role", "textbox");
    edit.setAttribute("aria-multiline", "true");
    if(textarea.placeholder){edit.dataset.placeholder = textarea.placeholder;}
    if(textarea.id){edit.setAttribute("aria-label", textarea.id); box.dataset.for = textarea.id;} //(Its classes aren't copied: code that finds the textarea by class must still find the textarea)

    //Same size and place as the textarea it replaces
    let inline = textarea.getAttribute("style") ?? "";
    box.setAttribute("style", inline.replace(/(^|;)\s*(height|min-height|padding|display)[^;]*/gi, ""));
    //The whole box (toolbar + text) keeps the textarea's height, so pages laid out around the
    //boxes (the sheet's rows) still line up
    let height = textarea.style.height || textarea.style.minHeight;
    if(height){box.style.height = height; box.dataset.height = height; box.classList.add("rtSized");}
    if(textarea.style.padding){edit.style.padding = textarea.style.padding;}

    let savedRange = null; //Where the cursor was, so the toolbar acts there even after a tap elsewhere
    let keepRange = () => {let sel = doc.getSelection(); if(sel?.rangeCount && edit.contains(sel.anchorNode)){savedRange = sel.getRangeAt(0).cloneRange();}};
    let restoreRange = () =>
    {
        let sel = doc.getSelection();
        //Cursor still in the box: leave it alone (resetting it would forget a colour picked for the next words)
        if(doc.activeElement == edit && sel?.rangeCount && edit.contains(sel.anchorNode)){return;}
        edit.focus();
        if(savedRange && edit.contains(savedRange.startContainer)){sel = doc.getSelection(); sel.removeAllRanges(); sel.addRange(savedRange);}
    };

    let closeMenus = () => {for(let menu of box.querySelectorAll(".rtMenu")){menu.hidden = true;}};
    let buttons = {};

    let makeButton = (command, title, onClick) =>
    {
        let button = el("button", "rtBtn");
        button.type = "button";
        button.title = title;
        button.setAttribute("aria-label", title);
        button.innerHTML = ICONS[command] ?? "";
        button.addEventListener("mousedown", (e) => e.preventDefault()); //Keep the text selected
        button.addEventListener("click", (e) => {e.preventDefault(); onClick(button);});
        return button;
    };

    //A small pop-up under a toolbar button (colours, table size)
    let makeMenu = (anchor, fill) =>
    {
        let wrap = el("span", "rtMenuWrap");
        let menu = el("div", "rtMenu");
        menu.hidden = true;
        menu.addEventListener("mousedown", (e) => e.preventDefault());
        fill(menu);
        anchor.parentNode.insertBefore(wrap, anchor);
        wrap.appendChild(anchor);
        wrap.appendChild(menu);
        return menu;
    };

    //Pop-ups float above the page (the box clips anything outside it), just under their button
    let toggleMenu = (menu) =>
    {
        let open = menu.hidden;
        closeMenus();
        if(!open){return;}
        menu.hidden = false;
        let r = menu.parentElement.getBoundingClientRect();
        let view = doc.defaultView;
        let left = Math.max(4, Math.min(r.left, view.innerWidth - menu.offsetWidth - 4));
        let top = r.bottom + 4;
        if(top + menu.offsetHeight > view.innerHeight - 4){top = Math.max(4, r.top - menu.offsetHeight - 4);}
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
    };

    for(let tool of TOOLS)
    {
        if(!tool){bar.appendChild(el("span", "rtGap")); continue;}
        let [command, title] = tool;

        if(command == "size") //Text size: − size + (the size where the cursor is)
        {
            let group = el("span", "rtSizeGroup");
            group.title = title;
            let down = makeButton("sizeDown", "Smaller text (Ctrl+Shift+<)", () => stepSize(-1));
            let up = makeButton("sizeUp", "Bigger text (Ctrl+Shift+>)", () => stepSize(1));
            let shown = el("span", "rtSizeNum");
            shown.setAttribute("aria-label", "Text size");
            shown.textContent = "16";
            group.append(down, shown, up);
            buttons.size = shown;
            bar.appendChild(group);
            continue;
        }

        if(command == "font") //Font menu
        {
            let select = el("select", "rtStyle rtFont");
            select.title = title;
            select.setAttribute("aria-label", title);
            for(let item of FONTS)
            {
                let o = el("option");
                o.value = item[0];
                o.textContent = item[0];
                if(item[1]){o.style.fontFamily = item[1];}
                select.appendChild(o);
            }
            select.value = "Default";
            select.addEventListener("mousedown", keepRange);
            select.addEventListener("focus", keepRange);
            select.addEventListener("change", () =>
            {
                restoreRange();
                let font = FONTS.find((f) => f[0] == select.value);
                run("fontName", font?.[1] || "'Alegreya', Georgia, serif"); //Default: the site's own font (saved as no font)
            });
            buttons[command] = select;
            bar.appendChild(select);
            continue;
        }

        let button = makeButton(command, title, () =>
        {
            if(command == "foreColor" || command == "hiliteColor" || command == "table"){keepRange(); toggleMenu(button.menu); return;}
            restoreRange();
            if(command == "checklist"){toggleChecklist(); return;}
            if(command == "insertUnorderedList" && currentList()?.matches("ul.rtChecklist")){currentList().classList.remove("rtChecklist"); clearTicks(currentList()); changed(); return;} //Checklist -> bullets
            run(command);
        });
        buttons[command] = button;
        bar.appendChild(button);

        if(command == "foreColor" || command == "hiliteColor")
        {
            let list = command == "foreColor" ? TEXT_COLOURS : HIGHLIGHTS;
            button.menu = makeMenu(button, (menu) =>
            {
                menu.classList.add("rtPalette");
                for(let [name, colour] of list)
                {
                    let swatch = el("button", "rtSwatch");
                    swatch.type = "button";
                    swatch.title = name;
                    swatch.setAttribute("aria-label", name);
                    if(colour){swatch.style.background = colour;} else{swatch.classList.add("rtNone");}
                    swatch.addEventListener("mousedown", (e) => e.preventDefault());
                    swatch.addEventListener("click", (e) =>
                    {
                        e.preventDefault();
                        closeMenus();
                        restoreRange();
                        if(command == "foreColor"){run("foreColor", colour || "#2b1d12");}
                        else{run("hiliteColor", colour || "initial");} //"initial" ends a highlight cleanly
                        if(colour){button.querySelector(".swatch")?.setAttribute("style", `fill: ${colour}`);}
                    });
                    menu.appendChild(swatch);
                }
            });
        }

        if(command == "table") //Pick a size by pointing at a grid
        {
            button.menu = makeMenu(button, (menu) =>
            {
                menu.classList.add("rtGrid");
                let label = el("div", "rtGridLabel");
                label.textContent = "Table size";
                let grid = el("div", "rtGridCells");
                const MAX = 6;
                let mark = (r, c) =>
                {
                    for(let cell of grid.children){cell.classList.toggle("on", cell.dataset.r <= r && cell.dataset.c <= c);}
                    label.textContent = r ? `${c} × ${r}` : "Table size";
                };
                for(let r = 1; r <= MAX; r++)
                {
                    for(let c = 1; c <= MAX; c++)
                    {
                        let cell = el("button", "rtGridCell");
                        cell.type = "button";
                        cell.dataset.r = r;
                        cell.dataset.c = c;
                        cell.setAttribute("aria-label", `${c} columns by ${r} rows`);
                        cell.addEventListener("mouseenter", () => mark(r, c));
                        cell.addEventListener("focus", () => mark(r, c));
                        cell.addEventListener("mousedown", (e) => e.preventDefault());
                        cell.addEventListener("click", (e) => {e.preventDefault(); closeMenus(); mark(0, 0); insertTable(r, c);});
                        grid.appendChild(cell);
                    }
                }
                menu.appendChild(label);
                menu.appendChild(grid);
            });
        }
    }

    for(let tool of TABLE_TOOLS)
    {
        if(!tool){tableBar.appendChild(el("span", "rtGap")); continue;}
        let [action, label] = tool;
        let button = el("button", "rtBtn rtText");
        button.type = "button";
        button.textContent = label;
        button.dataset.action = action;
        if(action == "delTable"){button.classList.add("rtDanger");}
        button.addEventListener("mousedown", (e) => e.preventDefault());
        button.addEventListener("click", (e) => {e.preventDefault(); tableAction(action);});
        tableBar.appendChild(button);
    }

    //Hide / show the toolbar (remembered for every box on this device)
    let toggle = el("button", "rtToggle");
    toggle.type = "button";
    toggle.innerHTML = SVG(`<path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 6l3 3"/>`) + `<span class="rtToggleText">Format</span>`;
    toggle.addEventListener("mousedown", (e) => e.preventDefault());
    let showBar = (hidden) =>
    {
        box.classList.toggle("rtCollapsed", hidden);
        toggle.title = hidden ? "Show formatting tools" : "Hide formatting tools";
        toggle.setAttribute("aria-label", toggle.title);
        toggle.setAttribute("aria-pressed", String(!hidden));
        if(hidden){closeMenus();}
    };
    let hiddenNow = () => {try{return localStorage.getItem(TOOLBAR_KEY) == "1";}catch(e){return false;}};
    toggle.addEventListener("click", (e) =>
    {
        e.preventDefault();
        let hide = !box.classList.contains("rtCollapsed");
        try{localStorage.setItem(TOOLBAR_KEY, hide ? "1" : "0");}catch(err){}
        doc.dispatchEvent(new CustomEvent("rtToolbars", {detail: hide})); //Every box on the page follows
    });
    doc.addEventListener("rtToolbars", (e) => showBar(e.detail));
    showBar(hiddenNow());

    bar.appendChild(toggle); //Last in the toolbar; when the toolbar is hidden it stays as a small "Format" strip

    //The box sits in the page exactly like the textarea did (same size, same place on its line);
    //the toolbar and text are stacked inside it
    let inner = el("div", "rtInner");
    inner.appendChild(bar);
    inner.appendChild(tableBar);
    inner.appendChild(edit);
    box.appendChild(inner);
    textarea.parentNode.insertBefore(box, textarea);
    textarea.classList.add("rtSource");
    textarea.tabIndex = -1;
    textarea.setAttribute("aria-hidden", "true");

    let syncing = false;
    let startValue = null;
    let show = (value) => {edit.innerHTML = richHtml(value);};

    //Setting the textarea's value (as the sheet does when it loads) shows it in the box
    Object.defineProperty(textarea, "value", {
        configurable: true,
        get(){return valueProp.get.call(textarea);},
        set(v){valueProp.set.call(textarea, v ?? ""); if(!syncing){show(v);}},
    });
    show(valueProp.get.call(textarea));

    let save = () =>
    {
        let html = sanitizeRich(edit.innerHTML);
        if(edit.textContent.trim() == "" && !/<(li|table|hr)\b/i.test(html)){html = "";}
        syncing = true;
        valueProp.set.call(textarea, html);
        syncing = false;
    };
    let changed = () => {tidyChecklists(); save(); textarea.dispatchEvent(new Event("input", {bubbles: true})); refresh();};

    //Chrome moves the cursor to the start of the line when it makes or removes a list: this puts
    //it back where it was (same place in the text, counted in letters from the top)
    let keepCaret = (work) =>
    {
        let sel = doc.getSelection();
        let mark = null;
        if(sel?.rangeCount && edit.contains(sel.anchorNode))
        {
            let r = sel.getRangeAt(0);
            let count = (node, offset) => {let pre = doc.createRange(); pre.selectNodeContents(edit); pre.setEnd(node, offset); return pre.toString().length;};
            mark = {start: count(r.startContainer, r.startOffset), end: count(r.endContainer, r.endOffset)};
        }
        work();
        if(!mark){return;}
        let find = (target) =>
        {
            let walker = doc.createTreeWalker(edit, NodeFilter.SHOW_TEXT);
            let seen = 0, node, last = null;
            while((node = walker.nextNode()))
            {
                last = node;
                if(seen + node.nodeValue.length >= target){return [node, target - seen];}
                seen += node.nodeValue.length;
            }
            return last ? [last, last.nodeValue.length] : null;
        };
        let a = find(mark.start), z = find(mark.end);
        if(!a || !z){return;}
        let range = doc.createRange();
        range.setStart(a[0], a[1]);
        range.setEnd(z[0], z[1]);
        sel.removeAllRanges();
        sel.addRange(range);
        keepRange();
    };

    let run = (command, value = null) =>
    {
        if(["insertUnorderedList", "insertOrderedList"].includes(command)){keepCaret(() => runNow(command, value)); return;}
        runNow(command, value);
    };

    let runNow = (command, value = null) =>
    {
        let colour = ["foreColor", "hiliteColor", "fontName", "fontSize"].includes(command); //Written as styles, not old <font> tags
        try{doc.execCommand("styleWithCSS", false, colour);}catch(e){}
        let done = doc.execCommand(command, false, value);
        if(command == "hiliteColor" && !done){doc.execCommand("backColor", false, value);}
        try{doc.execCommand("styleWithCSS", false, false);}catch(e){}
        changed();
    };

    /* ---------- Text size (− / +) ---------- */

    const ZW = "\u200B"; //Invisible space holding the cursor in a size picked with nothing selected
    let atNode = () => {let n = doc.getSelection()?.anchorNode; let e = n && (n.nodeType == 1 ? n : n.parentElement); return e && edit.contains(e) ? e : edit;};
    let sizeHere = () => Math.round(parseFloat(doc.defaultView.getComputedStyle(atNode()).fontSize)) || 16;

    //Chrome marks the new size as xxx-large (the biggest size word); that is swapped for the real px size
    let fixSizeMarks = (px) =>
    {
        for(let font of [...edit.querySelectorAll('font[size="7"]')]){let span = doc.createElement("span"); span.style.fontSize = "xxx-large"; span.append(...font.childNodes); font.replaceWith(span);}
        let marked = [...edit.querySelectorAll("span")].filter((span) => /xxx-large/.test(span.style.fontSize));
        for(let span of marked)
        {
            span.style.fontSize = `${px}px`;
            for(let inner of span.querySelectorAll("[style*='font-size']")){inner.style.removeProperty("font-size"); if(!inner.getAttribute("style")){inner.removeAttribute("style");}} //The new size wins over sizes inside it
        }
        return marked.length > 0;
    };

    let setSize = (px) =>
    {
        px = Math.min(MAX_SIZE, Math.max(MIN_SIZE, px));
        restoreRange();
        let sel = doc.getSelection();
        if(!sel?.rangeCount){return;}

        if(sel.isCollapsed) //Nothing selected: the next words typed here get the size
        {
            let here = atNode();
            let spot = here.closest?.("span[data-size-spot]");
            if(!spot || !edit.contains(spot))
            {
                spot = doc.createElement("span");
                spot.dataset.sizeSpot = "1";
                spot.textContent = ZW;
                let range = sel.getRangeAt(0);
                range.insertNode(spot);
            }
            spot.style.fontSize = `${px}px`;
            let range = doc.createRange();
            range.setStart(spot.firstChild, spot.firstChild.nodeValue.length);
            range.collapse(true);
            sel.removeAllRanges();
            sel.addRange(range);
            keepRange();
            buttons.size.textContent = String(px);
            return; //Saved once something is typed in it
        }

        for(let span of edit.querySelectorAll("span")){if(/xxx-large/.test(span.style.fontSize)){span.style.fontSize = "48px";}} //(A pasted xxx-large isn't a marker)
        try{doc.execCommand("styleWithCSS", false, true);}catch(e){}
        doc.execCommand("fontSize", false, "7");
        try{doc.execCommand("styleWithCSS", false, false);}catch(e){}
        fixSizeMarks(px);
        changed();
        buttons.size.textContent = String(px);
    };

    let stepSize = (direction) =>
    {
        let now = sizeHere();
        let next = direction > 0 ? SIZE_STEPS.find((n) => n > now) ?? MAX_SIZE : [...SIZE_STEPS].reverse().find((n) => n < now) ?? MIN_SIZE;
        setSize(next);
    };

    /* ---------- Checklists ---------- */

    let currentList = () => {let list = atNode().closest("ul, ol"); return list && edit.contains(list) ? list : null;};
    let clearTicks = (list) => {for(let li of list.querySelectorAll("li.rtDone")){li.classList.remove("rtDone"); if(!li.className){li.removeAttribute("class");}}};

    //Checklist button: lines become a checklist; in a checklist it turns back into plain lines
    let toggleChecklist = () =>
    {
        let list = currentList();
        if(list?.matches("ul.rtChecklist")){keepCaret(() => doc.execCommand("insertUnorderedList")); changed(); return;}
        if(list?.tagName == "UL"){list.classList.add("rtChecklist"); changed(); return;}
        keepCaret(() => doc.execCommand("insertUnorderedList")); //Plain lines or a numbered list -> a bullet list first
        currentList()?.classList.add("rtChecklist");
        changed();
    };

    //Lists made inside a checklist (Tab) are checklists too; ticks only live in checklists
    let tidyChecklists = () =>
    {
        for(let inner of edit.querySelectorAll("ul.rtChecklist ul:not(.rtChecklist)")){inner.classList.add("rtChecklist");}
        for(let list of edit.querySelectorAll("ol, ul:not(.rtChecklist)")){if(list.querySelector(":scope > li.rtDone")){for(let li of list.querySelectorAll(":scope > li.rtDone")){li.classList.remove("rtDone");}}}
        for(let list of edit.querySelectorAll("ol.rtChecklist")){list.classList.remove("rtChecklist");}
    };

    //Clicking (or tapping) a box ticks or unticks it
    edit.addEventListener("click", (e) =>
    {
        let li = e.target.closest?.("li");
        if(!li || !edit.contains(li) || !li.parentElement?.matches("ul.rtChecklist")){return;}
        let left = li.getBoundingClientRect().left;
        if(e.clientX >= left || e.clientX < left - 28){return;} //Only the box, left of the text
        e.preventDefault();
        li.classList.toggle("rtDone");
        if(!li.className){li.removeAttribute("class");}
        changed();
    });

    /* ---------- Tables ---------- */

    let currentCell = () =>
    {
        let node = doc.getSelection()?.anchorNode;
        let cell = node && (node.nodeType == 1 ? node : node.parentElement)?.closest?.("td, th");
        return cell && edit.contains(cell) ? cell : null;
    };

    let placeCursor = (node) =>
    {
        if(!node){return;}
        let range = doc.createRange();
        range.selectNodeContents(node);
        range.collapse(true);
        let sel = doc.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        keepRange();
    };

    /* Column widths live in a <colgroup> (in % of the table), so columns keep their size while
       typing. Older tables without one get one from how wide their columns are drawn now. */
    let round = (n) => Math.round(n * 10) / 10;
    let colCount = (table) => Math.max(1, ...[...table.querySelectorAll("tr")].map((r) => r.children.length));
    let setWidths = (cols, widths) =>
    {
        let sum = widths.reduce((a, b) => a + b, 0) || 1;
        cols.forEach((c, i) => {c.style.width = `${round(widths[i] / sum * 100)}%`;});
    };
    let widthsOf = (cols) => cols.map((c) => parseFloat(c.style.width) || 0);
    let ensureCols = (table) =>
    {
        let n = colCount(table);
        let group = [...table.children].find((c) => c.tagName == "COLGROUP");
        if(group && group.children.length == n && widthsOf([...group.children]).every((w) => w > 0)){return [...group.children];}

        let total = table.getBoundingClientRect().width || 1;
        let row = [...table.querySelectorAll("tr")].find((r) => r.children.length == n);
        let widths = row ? [...row.children].map((c) => c.getBoundingClientRect().width / total * 100) : [];
        if(widths.length != n || widths.some((w) => !(w > 0))){widths = Array(n).fill(100 / n);}

        group?.remove();
        group = doc.createElement("colgroup");
        for(let i = 0; i < n; i++){group.appendChild(doc.createElement("col"));}
        table.prepend(group);
        setWidths([...group.children], widths);
        return [...group.children];
    };
    //A table's place: width and distance from the left, both in % of the box's width
    let editSpace = () => {let cs = getComputedStyle(edit); return (edit.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) || 1;};
    let tablePlace = (table) => ({width: parseFloat(table.style.width) || 100, left: parseFloat(table.style.marginLeft) || 0});
    let placeTable = (table, left, width) =>
    {
        width = Math.round(Math.min(100, Math.max(15, width)));
        left = Math.round(Math.min(100 - width, Math.max(0, left)) * 10) / 10;
        table.style.width = `${width}%`;
        if(left > 0){table.style.marginLeft = `${left}%`;} else{table.style.removeProperty("margin-left");}
    };
    let colgroupFirst = (table) => {let g = [...table.children].find((c) => c.tagName == "COLGROUP"); if(g && table.firstElementChild != g){table.prepend(g);}};

    let insertTable = (rows, cols) =>
    {
        restoreRange();
        let cells = Array.from({length: cols}, () => "<td><br></td>").join("");
        let colgroup = `<colgroup>${Array.from({length: cols}, () => `<col style="width: ${round(100 / cols)}%;">`).join("")}</colgroup>`;
        let body = colgroup + Array.from({length: rows}, () => `<tr>${cells}</tr>`).join("");
        let before = new Set(edit.querySelectorAll("table"));
        doc.execCommand("insertHTML", false, `<table style="width: 100%;">${body.replace(/^(<colgroup>.*?<\/colgroup>)/, "$1<tbody>")}</tbody></table><div><br></div>`);
        let made = [...edit.querySelectorAll("table")].find((t) => !before.has(t));
        changed();
        placeCursor(made?.querySelector("td"));
        refresh();
    };

    let tableAction = (action) =>
    {
        restoreRange();
        let cell = currentCell();
        if(!cell){return;}
        let row = cell.parentElement;
        let table = cell.closest("table");
        let index = [...row.children].indexOf(cell);
        let rows = [...table.querySelectorAll("tr")];
        let newCell = (tag) => {let c = doc.createElement(tag); c.innerHTML = "<br>"; return c;};
        let inHead = (r) => r.parentElement.tagName == "THEAD";

        switch(action)
        {
            case "rowAbove":
            case "rowBelow":
            {
                let copy = doc.createElement("tr");
                for(let i = 0; i < row.children.length; i++){copy.appendChild(newCell("td"));}

                if(inHead(row)) //Rows go in the body, under the header row
                {
                    let tbody = table.querySelector("tbody") ?? table.appendChild(doc.createElement("tbody"));
                    tbody.prepend(copy);
                }
                else{row.parentElement.insertBefore(copy, action == "rowAbove" ? row : row.nextSibling);}
                placeCursor(copy.children[Math.min(index, copy.children.length - 1)]);
                break;
            }

            case "colLeft":
            case "colRight":
            {
                let cols = ensureCols(table); //Split this column's width with the new one
                let half = (parseFloat(cols[index]?.style.width) || 100 / cols.length) / 2;
                let col = doc.createElement("col");
                col.style.width = `${round(half)}%`;
                if(cols[index]){cols[index].style.width = `${round(half)}%`;}
                cols[index]?.parentElement.insertBefore(col, action == "colLeft" ? cols[index] : cols[index].nextSibling);
            }
                for(let r of rows)
                {
                    let ref = r.children[index];
                    let c = newCell(inHead(r) ? "th" : "td");
                    if(!ref){r.appendChild(c);}
                    else{r.insertBefore(c, action == "colLeft" ? ref : ref.nextSibling);}
                }
                placeCursor(row.children[action == "colLeft" ? index : index + 1]);
                break;

            case "delRow":
            {
                if(rows.length <= 1){tableAction("delTable"); return;}
                let next = rows[rows.indexOf(row) + 1] ?? rows[rows.indexOf(row) - 1];
                let part = row.parentElement;
                row.remove();
                if(!part.children.length){part.remove();}
                placeCursor(next?.children[Math.min(index, next.children.length - 1)]);
                break;
            }

            case "delCol":
            {
                if(row.children.length <= 1){tableAction("delTable"); return;}
                let cols = ensureCols(table); //Its width goes to the column next to it
                let gone = parseFloat(cols[index]?.style.width) || 0;
                let next = cols[index + 1] ?? cols[index - 1];
                if(next){next.style.width = `${round((parseFloat(next.style.width) || 0) + gone)}%`;}
                cols[index]?.remove();
            }
                for(let r of rows){r.children[index]?.remove();}
                placeCursor(row.children[Math.min(index, row.children.length - 1)]);
                break;

            case "header": //The first row as headings, or back to normal cells
            {
                let first = rows[0];
                let wasHeader = inHead(first);
                let swapped = doc.createElement("tr");
                if(first.style.height){swapped.style.height = first.style.height;} //Keep a row height set earlier
                for(let c of first.children)
                {
                    let n = doc.createElement(wasHeader ? "td" : "th");
                    while(c.firstChild){n.appendChild(c.firstChild);}
                    if(c.style.textAlign){n.style.textAlign = c.style.textAlign;}
                    swapped.appendChild(n);
                }

                if(wasHeader)
                {
                    let tbody = table.querySelector("tbody") ?? table.appendChild(doc.createElement("tbody"));
                    tbody.prepend(swapped);
                    first.parentElement.remove();
                }
                else
                {
                    let thead = doc.createElement("thead");
                    thead.appendChild(swapped);
                    let part = first.parentElement;
                    first.remove();
                    if(!part.children.length){part.remove();}
                    table.prepend(thead);
                }
                colgroupFirst(table);
                placeCursor(swapped.children[Math.min(index, swapped.children.length - 1)]);
                break;
            }

            case "colNarrow":
            case "colWider": //Take width from (or give it to) the column beside it
            {
                let cols = ensureCols(table);
                let widths = widthsOf(cols);
                let other = index + 1 < cols.length ? index + 1 : index - 1;
                if(other < 0){break;}
                let step = Math.min(5, action == "colWider" ? widths[other] - 5 : widths[index] - 5);
                if(step <= 0){break;}
                if(action == "colWider"){widths[index] += step; widths[other] -= step;}
                else{widths[index] -= step; widths[other] += step;}
                setWidths(cols, widths);
                break;
            }

            case "rowShorter":
            case "rowTaller":
            {
                let now = parseFloat(row.style.height) || row.getBoundingClientRect().height;
                row.style.height = `${Math.round(Math.min(800, Math.max(16, now + (action == "rowTaller" ? 12 : -12))))}px`;
                break;
            }

            case "tableNarrow":
            case "tableWider":
            {
                ensureCols(table);
                let {left, width} = tablePlace(table);
                let centred = left > 0 && Math.abs(left - (100 - width) / 2) < 1;
                let wider = Math.min(100, Math.max(20, width + (action == "tableWider" ? 10 : -10)));
                placeTable(table, centred ? (100 - wider) / 2 : Math.min(left, 100 - wider), wider);
                break;
            }

            case "tableLeft":
            case "tableCentre":
            case "tableRight":
            {
                ensureCols(table);
                let {width} = tablePlace(table);
                placeTable(table, action == "tableLeft" ? 0 : action == "tableRight" ? 100 - width : (100 - width) / 2, width);
                break;
            }

            case "evenCols":
            {
                let cols = ensureCols(table);
                setWidths(cols, cols.map(() => 1));
                break;
            }

            case "delTable":
            {
                let after = doc.createElement("div");
                after.innerHTML = "<br>";
                table.replaceWith(after);
                placeCursor(after);
                break;
            }
        }

        changed();
    };

    /* ---------- Dragging to resize (mouse or pen; phones use the table tools) ---------- */

    let drag = null;
    let edgeAt = (e) =>
    {
        if(e.pointerType == "touch"){return null;}
        let cell = e.target?.closest?.("td, th");
        if(!cell || !edit.contains(cell)){return null;}
        let r = cell.getBoundingClientRect();
        let row = cell.parentElement;
        let table = cell.closest("table");
        let index = [...row.children].indexOf(cell);
        const EDGE = 5;
        if(Math.abs(e.clientX - r.right) <= EDGE){return index == row.children.length - 1 ? {type: "table", table} : {type: "col", table, index};}
        if(Math.abs(e.clientX - r.left) <= EDGE){return index > 0 ? {type: "col", table, index: index - 1} : {type: "tableLeft", table};}
        if(Math.abs(e.clientY - r.top) <= EDGE && row == table.querySelector("tr")){return {type: "move", table};}
        if(Math.abs(e.clientY - r.bottom) <= EDGE){return {type: "row", table, row};}
        return null;
    };

    edit.addEventListener("pointermove", (e) =>
    {
        if(!drag)
        {
            let edge = edgeAt(e);
            edit.style.cursor = !edge ? "" : edge.type == "row" ? "row-resize" : edge.type == "move" ? "move" : "col-resize";
            return;
        }

        e.preventDefault();
        let dx = e.clientX - drag.x;
        let dy = e.clientY - drag.y;

        if(drag.type == "col")
        {
            let i = drag.index;
            let pair = drag.widths[i] + drag.widths[i + 1];
            let left = Math.min(pair - 4, Math.max(4, drag.widths[i] + dx / drag.tableWidth * 100));
            let widths = [...drag.widths];
            widths[i] = left;
            widths[i + 1] = pair - left;
            setWidths(drag.cols, widths);
        }
        else if(drag.type == "table" || drag.type == "tableLeft" || drag.type == "move")
        {
            let shift = dx / drag.space * 100; //Pointer movement in % of the box's width
            let left = drag.left, width = drag.width;
            if(drag.type == "table"){width = Math.min(100 - left, Math.max(15, drag.width + shift));}
            if(drag.type == "tableLeft") //The right edge stays put
            {
                let right = drag.left + drag.width;
                left = Math.min(right - 15, Math.max(0, drag.left + shift));
                width = right - left;
            }
            if(drag.type == "move"){left = Math.min(100 - width, Math.max(0, drag.left + shift));}
            placeTable(drag.table, left, width);
        }
        else{drag.row.style.height = `${Math.round(Math.min(800, Math.max(16, drag.height + dy)))}px`;}
    });

    edit.addEventListener("pointerdown", (e) =>
    {
        let edge = edgeAt(e);
        if(!edge){return;}
        e.preventDefault();
        drag = {...edge, x: e.clientX, y: e.clientY, tableWidth: edge.table.getBoundingClientRect().width, space: editSpace()};
        if(edge.type != "row"){drag.cols = ensureCols(edge.table); drag.widths = widthsOf(drag.cols);}
        else{drag.height = edge.row.getBoundingClientRect().height;}
        let at = tablePlace(edge.table);
        drag.left = at.left;
        drag.width = at.width;
        box.classList.add("rtDragging");
        try{edit.setPointerCapture(e.pointerId);}catch(err){}
    });

    let endDrag = (e) =>
    {
        if(!drag){return;}
        drag = null;
        box.classList.remove("rtDragging");
        try{edit.releasePointerCapture(e.pointerId);}catch(err){}
        changed();
        textarea.dispatchEvent(new Event("change", {bubbles: true})); //Save the new size now
    };
    edit.addEventListener("pointerup", endDrag);
    edit.addEventListener("pointercancel", endDrag);

    /* ---------- Keeping the toolbar in step ---------- */

    let refresh = () =>
    {
        let sel = doc.getSelection();
        if(!sel?.anchorNode || !edit.contains(sel.anchorNode)){return;}
        keepRange();
        let at = sel.anchorNode.nodeType == 1 ? sel.anchorNode : sel.anchorNode.parentElement;

        for(let [command, button] of Object.entries(buttons))
        {
            if(command == "font")
            {
                let styled = at?.closest?.("[style*='font-family']");
                let font = styled && edit.contains(styled) ? knownFont(styled.style.fontFamily) : null;
                button.value = font ? font[0] : "Default";
                continue;
            }
            if(command == "size"){button.textContent = String(sizeHere()); continue;}
            let checklist = currentList()?.matches("ul.rtChecklist") ?? false;
            if(command == "checklist"){button.classList.toggle("on", checklist); continue;}
            let on = false;
            try{on = ["bold", "italic", "underline", "strikeThrough", "insertUnorderedList", "insertOrderedList", "justifyCenter", "justifyRight"].includes(command) && doc.queryCommandState(command);}catch(e){}
            if(command == "insertUnorderedList" && checklist){on = false;}
            button.classList.toggle("on", on);
        }

        let cell = currentCell();
        tableBar.hidden = !cell;
        if(cell){tableBar.querySelector('[data-action="header"]').classList.toggle("on", cell.closest("table").querySelector("thead") != null);}
    };

    edit.addEventListener("input", (e) =>
    {
        for(let spot of edit.querySelectorAll("span[data-size-spot]")) //Words typed in a picked size: drop the invisible space
        {
            if(spot.textContent.replace(/\u200B/g, "") == ""){continue;}
            delete spot.dataset.sizeSpot;
            for(let node of spot.childNodes){if(node.nodeType == 3 && node.nodeValue.includes(ZW)){let sel = doc.getSelection(); let at = sel.anchorNode == node ? sel.anchorOffset : -1; let before = node.nodeValue.slice(0, Math.max(0, at)).split(ZW).length - 1; node.nodeValue = node.nodeValue.replace(/\u200B/g, ""); if(at >= 0){let r = doc.createRange(); r.setStart(node, at - before); r.collapse(true); sel.removeAllRanges(); sel.addRange(r);}}}
        }
        if(e.inputType == "insertParagraph") //A new checklist line starts unticked
        {
            let li = atNode().closest("li");
            if(li?.classList.contains("rtDone") && li.textContent.trim() == ""){li.classList.remove("rtDone"); if(!li.className){li.removeAttribute("class");}}
        }
        tidyChecklists();
        save();
        textarea.dispatchEvent(new Event("input", {bubbles: true}));
    });

    edit.addEventListener("focus", () => {if(startValue == null){startValue = valueProp.get.call(textarea);} box.classList.add("focused");});
    box.addEventListener("focusout", (e) =>
    {
        if(box.contains(e.relatedTarget)){return;} //Still in the box (its menus or style list)
        box.classList.remove("focused");
        closeMenus();
        save();
        if(startValue != null && valueProp.get.call(textarea) != startValue){textarea.dispatchEvent(new Event("change", {bubbles: true}));}
        startValue = null;
    });

    edit.addEventListener("keydown", (e) =>
    {
        let mod = e.ctrlKey || e.metaKey;
        let key = e.key.toLowerCase();
        if(mod && ["b", "i", "u"].includes(key)){e.preventDefault(); run({b: "bold", i: "italic", u: "underline"}[key]); return;}
        if(mod && (key == "y" || (key == "z" && e.shiftKey))){e.preventDefault(); run("redo"); return;}
        if(mod && key == "z"){e.preventDefault(); run("undo"); return;}
        if(mod && e.shiftKey && (e.key == ">" || e.key == "." || e.key == "<" || e.key == ",")){e.preventDefault(); stepSize(e.key == ">" || e.key == "." ? 1 : -1); return;}
        if(e.key == "Escape"){closeMenus();}

        if(e.key == "Tab")
        {
            let cell = currentCell();
            if(cell) //Next / previous cell; Tab in the last cell adds a row
            {
                e.preventDefault();
                let all = [...cell.closest("table").querySelectorAll("td, th")];
                let at = all.indexOf(cell);
                if(e.shiftKey){if(at > 0){placeCursor(all[at - 1]);} return;}
                if(at < all.length - 1){placeCursor(all[at + 1]); return;}
                tableAction("rowBelow");
                return;
            }

            let node = doc.getSelection()?.anchorNode;
            let inList = node && (node.nodeType == 1 ? node : node.parentElement)?.closest?.("li");
            if(inList && edit.contains(inList)){e.preventDefault(); run(e.shiftKey ? "outdent" : "indent");}
        }
    });

    //Pasted text keeps simple formatting only (tables from Google Docs / Sheets included)
    edit.addEventListener("paste", (e) =>
    {
        let data = e.clipboardData;
        if(!data){return;}
        e.preventDefault();
        let html = data.getData("text/html");
        let insert = html ? sanitizeRich(html) : plainToRich(data.getData("text/plain")).replace(/^<div>([\s\S]*)<\/div>$/, "$1");
        doc.execCommand("insertHTML", false, insert);
        changed();
    });

    doc.addEventListener("selectionchange", refresh);
    doc.addEventListener("mousedown", (e) => {if(!box.contains(e.target)){closeMenus();}});
    doc.addEventListener("scroll", (e) => {if(!e.target?.closest?.(".rtMenu")){closeMenus();}}, true); //Floating pop-ups close when anything scrolls
    edit.addEventListener("keyup", refresh);
    edit.addEventListener("mouseup", refresh);

    textarea.richEditor = edit;
    return edit;
}

/**
 * Lines up boxes that sit side by side: in each group (a list of textarea ids), the shorter
 * boxes are stretched so all their bottom edges (and the labels under them) are level.
 * Boxes start from their own height each time, so it can be run again after the page
 * changes size. A few passes, because stretching one box can move the others a little.
 */
export function alignBottoms(groups, root = document)
{
    let boxes = groups.map((ids) => ids.map((id) => root.querySelector(`.rtBox[data-for="${CSS.escape(id)}"]`)).filter(Boolean)).filter((g) => g.length > 1);
    for(let box of boxes.flat()){if(box.dataset.height){box.style.height = box.dataset.height;}}

    for(let pass = 0; pass < 4; pass++)
    {
        let moved = false;
        for(let group of boxes)
        {
            let bottoms = group.map((b) => b.getBoundingClientRect().bottom);
            let lowest = Math.max(...bottoms);
            group.forEach((b, i) =>
            {
                let short = lowest - bottoms[i];
                if(short > 0.25){b.style.height = `${(b.getBoundingClientRect().height + short).toFixed(2)}px`; moved = true;}
            });
        }
        if(!moved){break;}
    }
}

/** Turns every textarea matching `selector` inside `root` into a formatting box. */
export function richEditors(selector, root = document)
{
    for(let textarea of root.querySelectorAll(selector)){richEditor(textarea);}
}
