# ReMotion Rehab — Backend API (`remotion-backend`)

RESTful API backend server for the **ReMotion Rehab** physical rehabilitation platform, connecting the patient mobile app and the doctor web portal with a MySQL database.

## 🚀 Key Features
- **Patient & Program Management:** APIs for managing patient profiles, exercise programs (`Program_Exercise`), and rehabilitation schedules.
- **Pain & Symptom Tracking:** Endpoints for recording and retrieving patient pain assessments (`Pain_Assessment`) and session progress.
- **Exercise Media Delivery:** Hosts demonstration videos (`videos/`) for physical therapy exercises (e.g., `calf_raises`, `gait_toe_walk`, `hamstring_curls`, `side_leg_raise`, `squat`).

## 🛠️ Tech Stack
- **Runtime & Server:** Node.js, Express
- **Database:** MySQL (managed via phpMyAdmin / DBeaver / XAMPP)
- **Media Storage:** Local static video assets (`videos/*.mp4`)

## ⚙️ Getting Started
1. Install dependencies:
   ```bash
   npm install
