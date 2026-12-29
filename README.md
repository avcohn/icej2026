# ICEJ ENVISION 2027, Flight Operations Center

An internal web application for Amsalem Tours & Travel. Avi Cohen and Yair Abizmil use it to manage the flights of the international participants of ICEJ Envision 2027.

* **Database:** Google Sheets. **Server and sign-in:** Google Apps Script. No other service, no monthly cost.
* **Languages:** English and Hebrew (right to left). Light and dark. Computer and phone.
* הוראות התקנה ועדכון בעברית: [README.he.md](README.he.md). What changed: [CHANGELOG.md](CHANGELOG.md)

> **Keep the workbook out of Git.** This repository holds program code only. The passenger list goes from your computer straight into your own Google Sheet, through the import screen.

## Contents

| Path | What it is |
|---|---|
| `install/` | **The application in three files, for copy and paste.** Made from `src/` by `npm run build` |
| `src/` | The source: server files (`.gs`) and interface files (`.html`) |
| `docs/index.html` | Optional public entry page: a link, no data |
| `docs/demo.html` | Optional public demonstration with invented passengers |
| `tests/` | Automated checks, a stand-in for Google, a local test server |
| `.github/workflows/test.yml` | Runs all checks on every push |

Inside `src/`: `Code` (entry point), `Setup` (menu, installation, update), `Database` (reading, writing, journal, lock), `Security` (who may do what), `Operations` (groups, ownership, PNRs, tickets), `Tasks` (to-do list, email), `Quality` (data problems), `Import` (Excel, approved corrections), `Pending` (update of pending passengers), `Maintenance` (backup, restore, migration, checks), `Reference` (airports and countries). Interface: `App`, `Screens`, `Dialogs`, `Reports`, `Start`, `Styles`, `I18n`, `Assets`.

## New installation

You need a Google account, a computer and about 20 minutes. Do everything with **one** account, the one that will own the data (for example Avi's).

1. **Create the Google Sheet.** Open <https://sheets.new> and name it `ENVISION 2027 - Database`. Leave it empty.
2. **Open the code editor.** In the sheet choose **Extensions > Apps Script**. Name the project `ENVISION 2027`.
3. **Show the manifest.** Click the gear (**Project Settings**) and tick **Show "appsscript.json" manifest file in editor**. Return to the editor (**< >**).
4. **Paste three files.** Delete what each file contains, then paste:
   * `appsscript.json` ← `install/appsscript.json`
   * `Code.gs` ← `install/Code.gs`
   * **+ > HTML**, name it `Index` (Google adds the ending) ← `install/Index.html`

   Click the disk icon (**Save**).
5. **Set up the database.** Return to the sheet and reload the page. A menu **ENVISION 2027** appears next to *Help*. Choose **1. Set up or update the database**. Google asks for permission the first time. *Google hasn't verified this app* is expected, because this is your own copy: **Advanced > Go to ENVISION 2027 > Allow**. If nothing happens afterwards, choose the menu item again.
6. **Authorise the agents.** Choose **2. Authorise Avi and Yair** and type the two Google accounts. If both belong to the same company Google Workspace, the script asks how the application will run. Read [Two ways to run it](#two-ways-to-run-it) and answer.
7. **Publish.** In Apps Script choose **Deploy > New deployment**, gear **> Web app**. The last message of step 6 says what to choose under **Execute as**. Under **Who has access** choose *Anyone with Google account*, or *Anyone within your organisation* if you chose the safer way. Never choose plain *Anyone*. Click **Deploy** and copy the address that ends with `/exec`.
8. **Check.** Open the address with Avi's account and with Yair's account: it opens. Open it with a third account: *You do not have access*. Then look at **Settings > Installation check**.
9. **Import.** **Settings > Excel import**, choose the workbook, read the preview, press **Import**. For the original list the preview shows 148 passengers, 28 countries, and two approved corrections (ZHR to ZRH for 2 passengers, HAN to HKG for 5).

## Updating without losing data

The data lives in the Google Sheet, not in the code. Never create a new sheet for an update.

1. In Apps Script, replace the content of `appsscript.json`, `Code.gs` and `Index.html` with the new files from `install/`.
   Coming from version 2.0: nothing else to do in this step. Coming from version 1 (13 separate files): first delete all other script and HTML files in the editor. This does not touch the data.
2. Reload the Google Sheet and choose **ENVISION 2027 > 1. Set up or update the database**. The script makes a backup, adds what is missing, converts the records and tells you what it found. It can be run again at any time. Google may ask for permission again, because version 2 uses more services (see below).
3. In Apps Script choose **Deploy > Manage deployments**, the pencil, **Version: New version**, **Deploy**. The address stays the same.

Between steps 1 and 3 the application shows *The database needs an update*. Nothing can be damaged in that state.

With the command line instead of copy and paste: `npm install -g @google/clasp`, `clasp login`, copy `.clasp.json.example` to `.clasp.json` and enter the Script ID, `npm run push`, then steps 2 and 3.

## Two ways to run it

| | **Execute as: Me** (safer) | **Execute as: User accessing the web app** |
|---|---|---|
| Works when | Owner and agents are in the **same Google Workspace** | Every Google account, also private Gmail |
| Who can open the Google Sheet | Only the owner | Every agent, as an editor |
| What an agent could do outside the application | Nothing | Change cells by hand, and open the script |
| Protection | Every worksheet is locked for everybody else | *Agents* and *Settings* are locked for administrators only. Other worksheets ask for a confirmation before a manual edit |

Google tells the application who a visitor is only under these conditions. If *Execute as: Me* is used with accounts from another organisation, visitors see *Google did not tell us who you are* and nobody gets in. Then use the second way.

In the second way Google cannot forbid an editor to change cells. The application makes it visible instead: manual edits are written to the activity log, each log entry carries a fingerprint that covers the one before it, and **Settings > Installation check** reports edited or deleted entries. To change the way later, run **2. Authorise Avi and Yair** again and publish a new version with the other setting.

### Permissions Google asks for

| Permission | Why |
|---|---|
| Google Sheets | The database and the backup files |
| Your email address | To recognise the agent |
| Files created by this application in Google Drive | To remove expired backup files. Other files are not visible to it |
| Triggers | The optional backup every night |
| Send email as you | Optional notices. Off until an administrator **and** the agent switch it on. Emails never contain passenger names |

## Daily work in one minute

1. **Destinations** shows every airport with the split between Avi, Yair and nobody. Click one.
2. Each travel group is a card. The highlighted button is the next step: *Assign to me*, *Start handling*, *Add PNR*, *Enter ticket numbers*, *Mark handling completed*.
3. **Handling** and **ticketing** are two statuses. You set the handling status. The ticketing status is calculated from PNRs and 13-digit ticket numbers, and nobody can set it by hand.
4. A group that belongs to the other agent shows a lock. Ask for a transfer, or leave a note. An administrator can step in with a reason, which is logged.
5. Passengers without dates have the status **Awaiting travel dates**. *Enter travel dates* fills them in for a whole delegation or for the passengers you tick, and they move to the right group. **Brazil** has *Allocate airports* for GRU and GIG.
6. Press `?` for the keyboard shortcuts.

## Importing an updated list

* Before anything changes you see a preview, and the program makes a backup.
* Not ticked by default: values of booked passengers, verified names, and corrections made by hand. Values in the other agent's groups cannot be ticked. Agents, PNRs, tickets, statuses, itineraries and internal notes are never touched.
* If a colleague changes something that the import would touch, the import stops and shows a new preview.
* Refused values are kept with the passenger, old and new, and appear under **Data quality** for the owner of the group.
* Passengers who are missing from the new file are listed under **Data quality > Not in the latest file**. Nothing is deleted or cancelled by the program.
* **Approved corrections** (`APPROVED_CORRECTIONS` in `src/Import.gs`) are applied by themselves in every import and in every update: ZHR becomes ZRH, and Hong Kong passengers listed with HAN get HKG. The value of the file stays visible in the passenger's details, and each correction is logged.
* Passport numbers and photos in column G are never stored. Only an expiry date is kept.

## Updating pending passengers

For passengers without dates or without an airport, in **Settings > Excel import > Update Pending Passengers**.

1. **Download the current list**, or use the `בצד לטיפול.xlsx` you already have. Fill in the yellow cells: outbound date, return date, airport (three letters), agent (אבי or יאיר), note.
2. **Choose the completed file.** Every row appears in a table. Correct values there, and tick *Replace* where the system already has another value.
3. **Check** tries the change without saving and shows the travel groups and agents that would result. **Apply** makes a backup and saves everything together.

* A row is used only if number **and** name belong to the same passenger. Other rows are listed and left out. Nobody is added.
* Empty cells change nothing. PNRs, tickets, names and booked passengers are out of reach. Groups of the other agent are locked.
* An agent belongs to a whole travel group. If the file names two agents for one group, or the group already has another owner, the agent is not changed and the case is listed.
* The worksheets `לבדיקה` and `סיכומים לא תואמים` are for reading only and are never imported.

## Backups

**Settings > Backup and recovery** (administrators only). A backup is a private Google Sheet in the Drive of the account that runs the application, shared with administrators only. Backups are made before imports, restores and updates, by hand, and every night if you switch it on under **General**. Restoring shows first what would be undone, asks you to type `RESTORE`, saves the current state, and checks the data afterwards.

## GitHub

1. Create a **private** repository and upload this folder without `node_modules`. `.gitignore` keeps workbooks, photos and credentials out, and the workflow fails if one slips in.
2. Optional public pages: create a second, **public** repository with only `docs/index.html` and `docs/demo.html`, enter the web app address at `APP_URL`, and switch on **Settings > Pages**. Both files contain no real data.

## Tests

```bash
npm ci
npm test                                  # server, Hebrew texts, generated files
npx playwright install chromium
npm run test:ui                           # a real browser, desktop and phone
npm start                                 # the whole application on your computer, invented data
node tests/run.js path/to/workbook.xlsx [path/to/pending.xlsx]   # also checks the real lists; the files stay on your computer
```

The tests run the real server code on a strict stand-in for Google Sheets. Among other things they stop Google Sheets at every single point of a booking, an import, a restore and an update, and check that either everything or nothing is saved.

## Known limits

* **Not yet run on real Google accounts.** Sign-in, permissions, sharing, triggers, email and speed were tested only on the stand-in. Step 8 of the installation is the check that matters.
* Google Sheets has no transactions. The application writes a journal first and completes an interrupted change with the next action. Somebody who edits cells by hand at the same moment can still cause a conflict. The installation check finds it.
* A save takes about two to four seconds on Google, because each one reads and checks the related worksheets. This is an estimate, not a measurement.
* If Google does not allow the program to remove an expired backup, the list marks the file *expired, delete by hand*.
* Ticketing reminders are recalculated on the first visit of each day, or at night if the nightly backup is on.
* The sheet calculates nothing itself. A value typed into the cell `ticketing` stays visible in Google Sheets until a screen of the application loads; the application never uses it.
* The itinerary reader understands the usual Amadeus flight lines. It shows lines it does not understand. Always compare the table with the original.
* The system does not talk to Amadeus. Cancelling here does not cancel there.
