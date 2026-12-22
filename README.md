# DCC Workspace — Document Control & Work Activity Reporting

Standalone personal web dashboard for PT SKS Listrik Kalimantan. Separate from TranslatorWeb.

## Features

- Overview: registered, completed, open and overdue document counters, trends, and upcoming follow-ups
- Document Register: document number, title, type, direction, revision, status, PIC, approver and dates
- Activity Log: task category, work date, linked document, quantity, minutes and status (Done/Ongoing)
- Weekly / monthly / yearly reporting (Sunday–Saturday weeks; DD-MM-YYYY dates)
- Excel export for a full calendar year; PowerPoint export for the active reporting period
- JSON backup/restore and CSV exports
- Single-user, browser-local storage with the key `dcc-workspace-v1`

## Run locally

Open `index.html` in your browser. Exporting XLSX and PPTX requires an internet connection because third-party libraries are loaded from CDNs.

## Publish using GitHub Pages

Under **Settings → Pages**, select **Deploy from a branch**, choose `main` and `/(root)`, then save. Once GitHub finishes deployment, the site is available at:

https://ireneezheng.github.io/dccwebreport/

## Data and privacy

Entries are stored in the browser’s localStorage and are **not** stored in GitHub or synchronized between devices. Back up your data regularly using **Data & Backup**. Anyone can access a public GitHub Pages website; avoid entering confidential or sensitive document data. The site only tracks document metadata, not attachments, workflow approvals, or digital signatures.

## Project files

- `index.html`: page shell
- `styles.css`: page styling
- `app.js`: DCC register, work log, analytics, local storage
- `exports.js`: Excel and PowerPoint report generation

This is an initial web implementation that can be developed further; it is not a production-grade document-control system.
