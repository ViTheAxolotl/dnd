/**
 * Spell-slot table on the dashboard (under Change Status, above Turn Order): one cell per
 * spell level 1–9, each with the slot icons the Sheet tab draws. Clicking one marks it used
 * or unused. It saves to the same place as the sheet (playerChar/<char>/stats/level<N>-cb-<i>),
 * so the two stay in step: the sheet follows changes live, and this redraws whenever the
 * character data changes. Hidden when the character has no spell slots.
 */
import { setDoc } from './viMethods.js';

/**
 * character() returns whose slots to show (or null to hide the table). Returns show(),
 * to call whenever the character data changes.
 */
export function setUpSlotBar(character)
{
    let area = document.getElementById("slotBar");
    let drawnFor = null; //"<who>|<counts>": redraw only when the slots themselves change

    return function show()
    {
        if(!area){return;}
        let who = character();
        let stats = who ? window.wholeChar?.[who]?.["stats"] : null;
        let counts = [];
        for(let level = 1; level <= 9; level++){counts.push(Math.max(0, Math.min(20, parseInt(stats?.[`level${level}-slot`]) || 0)));}

        if(!stats || counts.every((c) => c == 0)){area.hidden = true; drawnFor = null; return;}
        area.hidden = false;

        let key = `${who}|${counts.join(",")}`;
        if(key != drawnFor)
        {
            drawnFor = key;
            let row = document.createElement("tr");
            counts.forEach((count, i) =>
            {
                let level = i + 1;
                let cell = document.createElement("td");
                if(count == 0){cell.classList.add("slotBarEmpty");}
                let label = document.createElement("div");
                label.className = "slotBarLevel";
                label.textContent = `Level ${level}`;
                let slots = document.createElement("div");
                slots.className = "slotBarSlots";
                for(let n = 0; n < count; n++)
                {
                    let id = `level${level}-cb-${n}`;
                    let box = document.createElement("input");
                    box.type = "checkbox";
                    box.id = `bar-${id}`;
                    box.className = "spell-check-hidden";
                    box.dataset.slot = id;
                    box.onchange = () => setDoc(`playerChar/${who}/stats/${id}`, box.checked);
                    let icon = document.createElement("label");
                    icon.className = "spell-slot-label";
                    icon.setAttribute("for", box.id);
                    icon.title = `Level ${level} slot ${n + 1}: click to mark it used or unused`;
                    slots.append(box, icon);
                }
                if(count == 0){slots.textContent = "–";}
                cell.append(label, slots);
                row.appendChild(cell);
            });
            let table = document.createElement("table");
            table.className = "slotBarTable";
            table.appendChild(row);
            area.replaceChildren(table);
        }

        for(let box of area.querySelectorAll("input[data-slot]")){box.checked = stats[box.dataset.slot] == true;}
    };
}
