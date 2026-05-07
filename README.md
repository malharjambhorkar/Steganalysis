# StegExpose Steganalysis Dashboard

A full-stack steganalysis project that combines the original Java-based **StegExpose** engine with a modern **React** dashboard and a **Node.js / Express** backend.

The app lets you upload images, run statistical steganalysis, and review the results through a cleaner visual interface with risk labels, derived metrics, distribution views, and PDF export.

## What This Project Includes

- **Java analysis engine**: the original StegExpose detector used for image scanning
- **Express backend**: handles uploads, creates scan jobs, runs the Java tool, and returns structured results
- **React frontend**: displays scan output as an interactive dashboard

## Features

- Detect hidden payloads in PNG, BMP, and JPG images
- Upload multiple images in one scan
- Risk classification:
  - `clean`
  - `low-risk suspicious`
  - `high-risk`
- Visual dashboard with:
  - summary cards
  - score bars
  - hidden-data histogram
  - detector contribution chart
  - radar-style analysis panels
  - comparative image insights
- Statistical outputs such as:
  - mean
  - variance
  - standard deviation
  - entropy
  - randomness index
- PDF report export

## Tech Stack

- **Frontend**: React, Vite
- **Backend**: Node.js, Express, Multer, CORS
- **Analysis**: Java, `StegExpose.jar`

## Important Note

The frontend currently does **not** use `Chart.js`. The visualizations in this dashboard are implemented with React and CSS.

Also, some metrics are direct scan results, while others are derived for presentation in the UI.

Direct outputs from the backend / Java workflow:

- suspicious vs clean status
- estimated hidden data
- scan time
- images per second

Derived in the frontend:

- detection score
- confidence
- entropy label
- anomaly level
- contribution split
- radar values
- estimated false positive rate

## Project Structure

```text
StegExpose/
|-- .gitignore
|-- README.md
|-- backend/
|   |-- server.js
|   |-- package.json
|   |-- StegExpose.jar
|   |-- commons-math3-3.1.1.jar
|   |-- testFolder/
|   |-- uploads/            # generated at runtime
|   \-- scan-jobs/          # generated at runtime
|-- frontend/
|   |-- src/
|   |   |-- App.jsx
|   |   |-- App.css
|   |   |-- main.jsx
|   |   \-- index.css
|   |-- public/
|   |-- package.json
|   \-- vite.config.js
|-- *.java
|-- *.class
|-- manifest.mf
|-- roc.png
|-- dissertation.pdf
\-- StegExpose analysis.ods
```

## Requirements

- Node.js 18+ recommended
- npm
- Java installed and available in `PATH`

Check Java with:

```cmd
java -version
```

## Installation

Frontend:

```cmd
cd C:\Users\mmjam\OneDrive\Documents\StegExpose\frontend
npm install
```

Backend:

```cmd
cd C:\Users\mmjam\OneDrive\Documents\StegExpose\backend
npm install
```

## How To Run

### STEP 1 - Open terminal at project root

```cmd
cd C:\Users\mmjam\OneDrive\Documents\StegExpose
```

### STEP 2 - Start Backend

```cmd
cd backend
node server.js
```

Expected:

```text
Server running on port 5000
```

### STEP 3 - Start Frontend

Open new terminal:

```cmd
cd frontend
npm install
npm run dev
```

Expected:

```text
http://localhost:5173
```

## Backend API

### `GET /api/health`

Returns:

```json
{ "ok": true }
```

### `POST /api/scan`

Uploads and scans up to 12 images.

- field name: `images`
- max size: 20 MB per file

The backend:

1. stores uploaded files temporarily
2. copies them into a scan job folder
3. runs `java -jar StegExpose.jar <job-folder>`
4. parses the StegExpose output
5. returns file-level results and summary data
6. removes temporary files afterward

## Detection Flow

1. The frontend collects image files.
2. Files are sent to `/api/scan`.
3. The backend creates temporary folders in:
   - `backend/uploads`
   - `backend/scan-jobs`
4. The Java analyzer is executed on the uploaded files.
5. The output is parsed into structured results.
6. The frontend computes extra dashboard analytics and renders the report.

## Build

To create the production frontend build:

```cmd
cd frontend
npm run build
```

## Safe To Remove

These are generated folders and can be removed when the app is not running:

- `backend/uploads`
- `backend/scan-jobs`
- `backend/node_modules`
- `frontend/node_modules`
- `frontend/dist`

Do not remove:

- `backend/StegExpose.jar`
- `backend/server.js`
- `frontend/src/*`
- `*.java` source files in the project root

## Troubleshooting

### `npm run dev` does not work from the project root

Run it from:

```cmd
cd C:\Users\mmjam\OneDrive\Documents\StegExpose\frontend
npm run dev
```

### Backend starts but scan fails

Check:

```cmd
java -version
```

Also confirm:

```text
backend/StegExpose.jar
```

### Port already in use

```powershell
Get-Process node | Stop-Process -Force
```
