# Changes

## 2.1.0 (29 December 2026)

### Fixed
* **A ticket number typed into the Google Sheet no longer counts by itself.** A passenger is ticketed only when all of this is true: 13 digits, the number is used once, and the passenger is on an existing, active booking of the same travel group with a valid PNR. The rule applies to every figure, report, cost line and task, and also to cells that were changed since the last save.
* Invalid tickets and links to missing, cancelled or foreign bookings appear under **Data quality**, first in the list, with the reason and a button that repairs them. They cannot be closed with a note.
* An independent ticket needs its explanation also when it was marked in the sheet.
* A bad value in one row of the sheet no longer blocks unrelated work in the application.
* After an edit in the sheet, statuses, problems and tasks are calculated again as soon as a screen loads.

### New
* **Update Pending Passengers** (Settings > Excel import): reads the workbook `בצד לטיפול.xlsx`, matches by passenger number and name, shows a table that can be edited, tries the change first and says what would happen. It updates dates, airport, agent and note only. It never adds a passenger, and an empty cell never replaces a value. Different values are not taken over by themselves and go to Data quality.
* The current list of pending passengers can be downloaded at any time and imported again.

### Updating from 2.0
The worksheets stay as they are. Paste the three files, run **1. Set up or update the database** (it makes a backup) and publish a new version. A passenger who was wrongly counted as ticketed is corrected by that.

## 2.0.0 (28 December 2026)

### Fixed
* **False ticketing.** A group could be marked as booked without a PNR and then as completed for all passengers, which counted 13 JFK passengers as ticketed without a single ticket. The server now has no action that sets a ticketing status. It is calculated from PNRs and ticket numbers before every save, and a save that does not fit is refused. "Mark all as ticketed" is gone.
* One agent could change the status of a group that belonged to the other, or assign it to someone without an account.
* An error in the middle of saving was reported as "nothing was saved", although part of it could have been written.

### Approved data corrections
* Zurich: ZHR is imported as ZRH. Hong Kong: passengers listed with HAN depart from HKG and are a destination of their own, apart from Hanoi.
* Applied in every import and to data that was imported before. The value of the file is kept, and every correction is logged.
* For the original list this gives 148 passengers in 47 groups: 38 confirmed and 9 waiting for details (before: 37 and 10).
* Passengers without dates have the status "Awaiting travel dates". Dates can be entered for a delegation in one step. Brazil has a screen for allocating GRU and GIG by hand. The program never guesses.

### New
* Two separate statuses, handling and ticketing, on every screen. Independently purchased tickets are a status of their own and need a note.
* Ownership: take, request, transfer with confirmation, release, administrator override with a logged reason.
* Destinations as the start screen, with group cards that hold the whole daily job. Rarely used screens are under "More".
* To-do list, calendar (month, list, timeline), notices with read and unread, optional email.
* Amadeus: copy selected or all verified commands, one per line or with semicolons, capital or small letters, a warning before copying unverified names, and an itinerary reader with an editable preview.
* Fares, classes, baggage, seats, meals and accessibility per passenger, also inside one PNR.
* Reports by airport, flight, PNR, agent, visa and day. Costs are separate for quoted, confirmed and ticketed, and never add up different currencies.
* Import protection: a preview goes out of date when the data changes, protected values, a history of old and new values, and a review of passengers who disappeared from the file.
* Installation in three files, an update command that keeps the data, an installation check, a demonstration with invented data, and automatic tests on GitHub.

### Safer
* Every change is written to a journal first. An interrupted change is completed or never started. Repeated requests are recognised by their number.
* Administrator pages, users and settings are locked. Setup commands refuse to run from a web page. Access that is withdrawn ends at once.
* Backups before imports, restores and updates, with retention, a preview and a check. They are shared with administrators only.

### Moving from version 1
Run **ENVISION 2027 > 1. Set up or update the database**. The old status becomes the handling status: *Booked* and *Awaiting ticketing* become *In progress*, *Completed* becomes *Handling completed*, *Issue* becomes *Problem*. The ticketing status is calculated anew, so groups that were completed without tickets show "Not booked". The old `status` columns stay in the worksheets, unused.

## 1.0.0 (28 December 2026)
First version: import, travel groups, assignments, bookings, tickets, Amadeus names, reports, Hebrew and English.
