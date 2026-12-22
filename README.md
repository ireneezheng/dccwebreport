# DCC Workspace (Version 1)

A **standalone, single-user Document Control Center (DCC)** web application modeled on the simple layout and reporting conventions of TranslatorWeb. It is a **different project** and stores records under `dcc-workspace-v1`, not the TranslatorWeb storage key.

## Start the website

1. Extract the ZIP archive, keeping all files and the `vendor` folder together.
2. Open `index.html` in Chrome or Edge. No server, installation, account, or internet connection is required. If your browser restricts storage on local `file://` pages, serve the folder with a local static server or publish it on your own static web host.
3. Select **Add document** or **Add activity**. **Data & Backup > Load demo** can populate illustrative examples. Demo data is optional and starts OFF.
4. Use the **Weekly / Monthly / Yearly** buttons to navigate reporting periods. Choose **Reports** for Excel and PowerPoint exports.
5. Regularly use **Data & Backup > Download** to preserve your data. JSON backup can be imported later into this site on another device.

## Main features

- **Overview:** registered/completed/open/overdue document cards; status breakdown; recent work; due-date follow-up; activity graph.
- **Document Register:** unique document number, title, category, incoming/internal/outgoing, revision, owner/PIC, department, approver, status, registered/due/completion dates, remarks. Revision, due-date, and status changes are recorded in a lightweight in-app history. Search and filters.
- **Activity Log:** work date, activity category, linked document, quantity, time in minutes, Done/Ongoing status, requestor, notes. Search, period filter, edit/delete.
- **Reports:** automatic weekly, monthly and yearly output and registration summaries, charts with the latest recorded period highlighted, final totals, a PPTX deck, and an annual XLSX workbook.
- **Data:** JSON backup/restore, merge by ID and document number, optional sample records, CSV exports.
- **Date format:** DD-MM-YYYY for entry, tables, and outputs. Internally dates are stored as ISO for correct calculations.

## Report definitions

- Weekly periods run **Sunday through Saturday**.
- The first Sunday of each month begins **W1**. Days before that Sunday in a monthly report are shown as **Carryover** from the preceding month.
- **Documents registered** counts records with their received/registered date in the selected period.
- **Documents completed** counts records with a completion date in the period whose **current** status is Approved, Distributed, Archived or Superseded.
- **Work entries** counts activity-log entries, separately by Done/Ongoing.
- **Output quantity** totals all activity quantities, including Ongoing work.
- The dashboard register cards display an **all-time current snapshot**; the chart and report totals display the selected period.
- The XLSX report always covers the chosen calendar year, regardless of the Weekly/Monthly/Yearly view. It includes Summary (with two editable charts), Document Register, Activity Log, and Monthly Breakdown sheets.
- PPTX includes Cover, Summary, Document Register (if nonempty), Work Activity (if nonempty), and Final Totals. The final Totals slide contains the consolidated totals.

## Important limitations

- This is an **MVP designed for one person**, not an enterprise document management system. It tracks document **metadata only**, not file attachments or file content.
- It does **not** have real approvals, signatures, permissions, document locking, notifications, or synchronization across devices.
- Document status is stored as the **current value**; the lightweight change history is available in Document Details. Historical completion figures can change if a document's status or completion date is edited. This is not an immutable audit trail.
- Browser local storage is **not** an encrypted or access-controlled repository. Avoid saving confidential document content or secrets here, use your organization's approved system for such data, and export backups safely.
- For multi-device access, an external database and authentication would be required. Publishing to GitHub Pages hosts the web app but **does not** synchronize locally stored records.

## Files

- `index.html` — application shell
- `styles.css` — responsive design
- `app.js` — document and activity management logic
- `exports.js` — Excel / PowerPoint generation (works offline)
- `vendor/pptxgen.bundle.js` — bundled PptxGenJS used for PowerPoint generation; see accompanying license
- `assets/` — illustrative screenshots, not application data

## Development notes

This project intentionally has **no build step** and uses plain HTML, CSS, and JavaScript so that it can be modified and published similarly to TranslatorWeb. Do not upload exported backups containing sensitive metadata to public GitHub repositories. The included optional demo entries are fictional, with document numbers starting `DCC-`.