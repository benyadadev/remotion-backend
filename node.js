const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(express.json());
app.use(cors());

// ==========================================
// เชื่อมต่อ MySQL
// ==========================================
const db = mysql.createConnection({
  host: 'localhost',
  user: 'root',
  password: '',
  database: 'remotionrehab_db2'
});

db.connect((err) => {
  if (err) {
    console.error('เชื่อมต่อ MySQL ไม่สำเร็จ:', err);
    return;
  }
  // ตั้งค่า Timezone เป็นเวลาประเทศไทย (+07:00) ป้องกันปัญหาวันที่เหลื่อมกัน
  db.query("SET time_zone = '+07:00'");
  console.log('เชื่อมต่อฐานข้อมูล MySQL สำเร็จแล้ว!');
});

// ==========================================
// 0. API สำหรับเข้าสู่ระบบของคนไข้ (Patient Login)
// ==========================================
app.post('/api/patient/login', (req, res) => {
  const { phone, password } = req.body;

  if (!phone) {
    return res.status(400).json({ error: 'กรุณากรอกเบอร์โทรศัพท์ให้ครบถ้วน' });
  }

  const query = 'SELECT * FROM patient WHERE Phone = ?';

  db.query(query, [phone], (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }

    if (results.length === 0) {
      return res.status(401).json({ message: 'ไม่พบเบอร์โทรศัพท์นี้ในระบบ' });
    }

    const patient = results[0];

    if (password) {
      const isValidPassword = (password === patient.National_ID) || (password === patient.Password);
      if (!isValidPassword) {
        return res.status(401).json({ message: 'รหัสผ่านไม่ถูกต้อง' });
      }
    }

    res.json({
      message: 'เข้าสู่ระบบสำเร็จ',
      patient: {
        PatientID: patient.PatientID,
        First_Name: patient.First_Name,
        Phone: patient.Phone
      }
    });
  });
});

// ==========================================
// 1. API ฝั่งแอปคนไข้ (Patient Mobile App API)
// ==========================================

app.post('/api/workouts', (req, res) => {
  const { userId, exerciseName, totalReps, totalSets } = req.body;

  const query = `
    INSERT INTO workouts
    (user_id, exercise_name, total_reps, total_sets)
    VALUES (?, ?, ?, ?)
  `;

  db.query(
    query,
    [userId, exerciseName, totalReps, totalSets],
    (err, result) => {
      if (err) {
        return res.status(500).json({ error: err.message });
      }

      res.status(201).json({
        message: 'บันทึกข้อมูลลง MySQL สำเร็จ!',
        id: result.insertId
      });
    }
  );
});

app.get('/api/patient/program/:patientId', (req, res) => {
  const patientId = req.params.patientId;

  const query = `
    SELECT 
      pe.ProgramExerciseID,
      pe.Target_Reps,
      pe.Target_Sets,
      el.Exercise_Name,
      el.Category,
      el.Description,
      el.Reference_Video_URL,
      COALESCE(MAX(pa.Completed_Reps), 0) AS Completed_Reps,
      COALESCE(MAX(pa.Completed_Sets), 0) AS Completed_Sets,
      MAX(pa.Time_Spent) AS Time_Spent,
      MAX(pa.User_Note) AS User_Note,
      MAX(pa.Start) AS Last_Performed,
      CASE 
        WHEN COALESCE(MAX(pa.Completed_Reps), 0) >= pe.Target_Reps THEN 1 
        ELSE 0 
      END AS isCompleted
    FROM patient_program pp
    JOIN program_exercise pe ON pp.ProgramID = pe.ProgramID
    JOIN exercise_library el ON pe.ExerciseID = el.ExerciseID
    LEFT JOIN pain_assessment pa ON pe.ProgramExerciseID = pa.ProgramExerciseID 
      AND pa.PatientID = ? 
      AND DATE(pa.Start) = (SELECT DATE(MAX(Start)) FROM pain_assessment WHERE PatientID = ?)
    WHERE pp.PatientID = ?
    GROUP BY pe.ProgramExerciseID, pe.Target_Reps, pe.Target_Sets, el.ExerciseID, el.Category, el.Exercise_Name, el.Description, el.Reference_Video_URL
    ORDER BY pe.ProgramExerciseID ASC
  `;

  db.query(query, [patientId, patientId, patientId], (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }

    if (results.length === 0) {
      return res.status(404).json({
        message: 'ไม่พบโปรแกรมการออกกำลังกายสำหรับคนไข้นี้'
      });
    }

    res.json(results);
  });
});

// ดึงรายการท่ากายภาพทั้งหมด
app.get('/api/exercises', (req, res) => {
  const query = 'SELECT * FROM exercise_library';
  db.query(query, (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    res.json(results);
  });
});

app.get('/api/patient/weekly-exercise-breakdown/:patientId', (req, res) => {
  const patientId = req.params.patientId;
  const query = `
    SELECT 
      pa.*, 
      el.Exercise_Name, 
      el.Category 
    FROM pain_assessment pa
    LEFT JOIN program_exercise pe ON pa.ProgramExerciseID = pe.ProgramExerciseID
    LEFT JOIN exercise_library el ON pe.ExerciseID = el.ExerciseID
    WHERE pa.PatientID = ?
    ORDER BY pa.Start DESC
  `;
  db.query(query, [patientId], (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    res.json(results);
  });
});

app.post('/api/patient/session', (req, res) => {
  const {
    patientId,
    programId,
    start,
    end,
    exercises
  } = req.body;

  if (
    patientId == null ||
    programId == null ||
    !Array.isArray(exercises)
  ) {
    return res.status(400).json({
      error: 'กรุณาระบุ patientId, programId และ exercises ให้ถูกต้อง'
    });
  }

  const sessionQuery = `
    INSERT INTO session (PatientID, ProgramID, Start, End)
    VALUES (?, ?, ?, ?)
  `;

  db.query(
    sessionQuery,
    [patientId, programId, start || new Date(), end || new Date()],
    (err, sessionResult) => {
      if (err) {
        return res.status(500).json({
          error: 'บันทึก Session ไม่สำเร็จ: ' + err.message
        });
      }

      const sessionId = sessionResult.insertId;

      if (exercises.length === 0) {
        return res.status(201).json({
          message: 'บันทึก Session สำเร็จ',
          sessionId
        });
      }

      const assessmentValues = exercises.map((ex) => [
        patientId,
        sessionId,
        ex.programExerciseID,
        ex.completedReps,
        ex.completedSets,
        ex.userNote || '',
        ex.feedbackScore || 'Normal',
        ex.start || new Date(),
        ex.end || new Date()
      ]);

      const assessmentQuery = `
        INSERT INTO pain_assessment
        (
          PatientID,
          SessionID,
          ProgramExerciseID,
          Completed_Reps,
          Completed_Sets,
          User_Note,
          Feedback_Score,
          Start,
          End
        )
        VALUES ?
      `;

      db.query(
        assessmentQuery,
        [assessmentValues],
        (err2) => {
          if (err2) {
            return res.status(500).json({
              error: 'บันทึกผลรายท่าไม่สำเร็จ: ' + err2.message,
              sessionId
            });
          }

          res.status(201).json({
            message: 'บันทึกผลการออกกำลังกายสำเร็จ!',
            sessionId
          });
        }
      );
    }
  );
});

app.post('/api/patient/pain-assessment', (req, res) => {
  const { patientId, feeling, note, completedReps, completedSets, timeSpent, programExerciseId } = req.body;

  if (!patientId) {
    return res.status(400).json({ error: 'กรุณาระบุ patientId ให้ถูกต้อง' });
  }

  if ((completedReps === undefined || completedReps === 0) && (completedSets === undefined || completedSets === 0)) {
    return res.status(400).json({ error: 'ยังไม่มีข้อมูลการออกกำลังกาย ไม่สามารถบันทึกได้' });
  }

  const findSessionQuery = `
    SELECT SessionID FROM session 
    WHERE PatientID = ? 
    ORDER BY Start DESC 
    LIMIT 1
  `;

  db.query(findSessionQuery, [patientId], (err, sessionResults) => {
    let sessionId = null;
    if (!err && sessionResults.length > 0) {
      sessionId = sessionResults[0].SessionID;
    }

    const executeSave = (sId) => {
      const checkTodayQuery = `
        SELECT AssessmentID FROM pain_assessment 
        WHERE PatientID = ? 
          AND ProgramExerciseID = ? 
          AND DATE(Start) = CURDATE()
        LIMIT 1
      `;

      db.query(checkTodayQuery, [patientId, programExerciseId || null], (errCheck, checkResults) => {
        if (errCheck) {
          console.error('Error checking today assessment:', errCheck);
          return res.status(500).json({ error: errCheck.message });
        }

        if (checkResults.length > 0) {
          const updateQuery = `
            UPDATE pain_assessment 
            SET SessionID = ?, 
                User_Note = ?, 
                Feedback_Score = ?, 
                Completed_Reps = ?, 
                Completed_Sets = ?, 
                Time_Spent = ?, 
                End = NOW()
            WHERE AssessmentID = ?
          `;

          db.query(
            updateQuery,
            [
              sId,
              note || '',
              feeling || 'normal',
              (completedReps !== undefined && completedReps !== '' && !isNaN(completedReps)) ? parseInt(completedReps) : 0,
              (completedSets !== undefined && completedSets !== '' && !isNaN(completedSets)) ? parseInt(completedSets) : 0,
              timeSpent || '00:00:00',
              checkResults[0].AssessmentID
            ],
            (errUpdate) => {
              if (errUpdate) {
                console.error('Error updating pain assessment:', errUpdate);
                return res.status(500).json({ error: errUpdate.message });
              }
              res.status(200).json({ message: 'อัปเดตผลการออกกำลังกายของวันนี้สำเร็จ!' });
            }
          );
        } else {
          const insertQuery = `
            INSERT INTO pain_assessment 
            (PatientID, SessionID, ProgramExerciseID, User_Note, Feedback_Score, Completed_Reps, Completed_Sets, Time_Spent, Start, End) 
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
          `;

          db.query(
            insertQuery, 
            [
              patientId, 
              sId, 
              programExerciseId || null,
              note || '', 
              feeling || 'normal', 
              (completedReps !== undefined && completedReps !== '' && !isNaN(completedReps)) ? parseInt(completedReps) : 0,
              (completedSets !== undefined && completedSets !== '' && !isNaN(completedSets)) ? parseInt(completedSets) : 0,
              timeSpent || '00:00:00'
            ], 
            (err2) => {
              if (err2) {
                console.error('Error inserting pain assessment:', err2);
                return res.status(500).json({ error: err2.message });
              }
              res.status(201).json({ message: 'บันทึกผลการประเมินอาการสำเร็จ!' });
            }
          );
        }
      });
    };

    if (sessionId) {
      executeSave(sessionId);
    } else {
      const findProgramQuery = `SELECT ProgramID FROM patient_program WHERE PatientID = ? LIMIT 1`;
      db.query(findProgramQuery, [patientId], (errProg, progResults) => {
        let programId = 1;
        if (!errProg && progResults && progResults.length > 0) {
          programId = progResults[0].ProgramID;
        }

        const createSessionQuery = `
          INSERT INTO session (PatientID, ProgramID, Start, End)
          VALUES (?, ?, NOW(), NOW())
        `;
        db.query(createSessionQuery, [patientId, programId], (errCreate, createResult) => {
          if (errCreate) {
            return res.status(500).json({ error: 'ไม่สามารถสร้าง Session สำรองได้' });
          }
          executeSave(createResult.insertId);
        });
      });
    }
  });
});

app.get('/api/patient/progress/:patientId', (req, res) => {
  const patientId = req.params.patientId;
  const month = parseInt(req.query.month) || (new Date().getMonth() + 1);
  const year = parseInt(req.query.year) || new Date().getFullYear();

  const programQuery = `
    SELECT pp.ProgramID, pp.Start, pp.End, COUNT(pe.ProgramExerciseID) AS TotalExercises
    FROM patient_program pp
    LEFT JOIN program_exercise pe ON pp.ProgramID = pe.ProgramID
    WHERE pp.PatientID = ? 
    GROUP BY pp.ProgramID, pp.Start, pp.End
    ORDER BY pp.Start DESC 
    LIMIT 1
  `;

  db.query(programQuery, [patientId], (errProg, progResults) => {
    if (errProg) return res.status(500).json({ error: errProg.message });

    let programStart = null;
    let programEnd = null;
    let totalRequiredExercises = 0; 

    if (progResults.length > 0) {
      programStart = new Date(progResults[0].Start);
      programEnd = new Date(progResults[0].End);
      totalRequiredExercises = progResults[0].TotalExercises || 0; 
    }

    const assessmentQuery = `
      SELECT 
        pa.AssessmentID, 
        pa.User_Note, 
        pa.Feedback_Score, 
        pa.Completed_Reps,
        pe.Target_Reps,
        pa.Start
      FROM pain_assessment pa
      LEFT JOIN program_exercise pe ON pa.ProgramExerciseID = pe.ProgramExerciseID
      WHERE pa.PatientID = ?
      ORDER BY pa.Start DESC
    `;

    db.query(assessmentQuery, [patientId], (errAssess, results) => {
      if (errAssess) return res.status(500).json({ error: errAssess.message });

      const calendarData = {};
      const dailyExercisesMap = {}; 
      const recentLogsMap = new Map();
      const thaiMonths = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
      const days = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

      const nowThai = new Date(new Date().getTime() + (3600000 * 7));
      const todayStr = `${nowThai.getFullYear()}-${(nowThai.getMonth() + 1).toString().padStart(2, '0')}-${nowThai.getDate().toString().padStart(2, '0')}`;
      let todayCompleted = false;

      results.forEach((item) => {
        const dateObj = new Date(item.Start);
        const utcTime = dateObj.getTime() + (dateObj.getTimezoneOffset() * 60000);
        const thaiTime = new Date(utcTime + (3600000 * 7)); 

        const itemYear = thaiTime.getFullYear();
        const itemMonth = thaiTime.getMonth() + 1;
        const itemDay = thaiTime.getDate();
        const dateKey = `${itemYear}-${itemMonth.toString().padStart(2, '0')}-${itemDay.toString().padStart(2, '0')}`;

        if (!dailyExercisesMap[dateKey]) {
          dailyExercisesMap[dateKey] = { hasExercise: false, completedCount: 0, totalCount: 0 };
        }

        const targetReps = item.Target_Reps || 10;
        const completedReps = item.Completed_Reps || 0;

        if (completedReps > 0) {
          dailyExercisesMap[dateKey].hasExercise = true;
        }

        if (completedReps >= targetReps) {
          dailyExercisesMap[dateKey].completedCount++;
        }
        dailyExercisesMap[dateKey].totalCount++;

        if (dateKey === todayStr && completedReps >= targetReps) {
          todayCompleted = true;
        }
        
        if (!recentLogsMap.has(dateKey)) {
          let statusText = 'ปกติ';
          if (item.Feedback_Score === 'easy' || item.Feedback_Score === 'สบายมาก') {
            statusText = 'สบายมาก';
          } else if (item.Feedback_Score === 'hurts' || item.Feedback_Score === 'เจ็บมาก') {
            statusText = 'เจ็บมาก';
          } else if (item.Feedback_Score === 'stiff' || item.Feedback_Score === 'ตึงมาก') {
            statusText = 'ตึงมาก';
          }

          const dayName = days[thaiTime.getDay()];
          const monthShort = thaiMonths[thaiTime.getMonth()];
          const dateFormatted = `${dayName} ${itemDay} ${monthShort} ${itemYear}`;

          recentLogsMap.set(dateKey, {
            date: dateFormatted,
            status: statusText,
            detail: item.User_Note ? `"${item.User_Note}"` : '-'
          });
        }
      });

      Object.keys(dailyExercisesMap).forEach((dateKey) => {
        const [itemYear, itemMonth] = dateKey.split('-').map(Number);
        if (itemYear == year && itemMonth == month) {
          const dayData = dailyExercisesMap[dateKey];
          if (dayData.hasExercise) {
            if (dayData.completedCount >= totalRequiredExercises && totalRequiredExercises > 0) {
              calendarData[dateKey] = 'green'; 
            } else {
              calendarData[dateKey] = 'yellow'; 
            }
          }
        }
      });

      const recentLogs = Array.from(recentLogsMap.values());

      let totalProgramDays = 1;
      if (programStart && programEnd) {
        const diffTime = Math.abs(programEnd.getTime() - programStart.getTime());
        totalProgramDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
      }

      const completedDaysCount = Object.values(calendarData).filter(v => v === 'green').length;
      const partialDaysCount = Object.values(calendarData).filter(v => v === 'yellow').length; 
      const totalActiveDays = completedDaysCount + partialDaysCount;

      let overallPercentage = 0;
      if (totalProgramDays > 0) {
        const effectiveCompletedDays = completedDaysCount + (partialDaysCount * 0.5);
        overallPercentage = Math.round((effectiveCompletedDays / totalProgramDays) * 100);
      }

      if (overallPercentage > 100) overallPercentage = 100;
      if (overallPercentage < 0) overallPercentage = 0;

      const daysInMonth = new Date(year, month, 0).getDate();
      const weeks = [
        { label: 'สัปดาห์ที่ 1', startDay: 1, endDay: 7, completed: 0, totalDays: 0 },
        { label: 'สัปดาห์ที่ 2', startDay: 8, endDay: 14, completed: 0, totalDays: 0 },
        { label: 'สัปดาห์ที่ 3', startDay: 15, endDay: 21, completed: 0, totalDays: 0 },
        { label: 'สัปดาห์ที่ 4', startDay: 22, endDay: daysInMonth, completed: 0, totalDays: 0 }
      ];

      Object.keys(calendarData).forEach((dateKey) => {
        const [itemYear, itemMonth, itemDay] = dateKey.split('-').map(Number);
        if (itemYear === year && itemMonth === month) {
          let weekIndex = -1;
          if (itemDay >= 1 && itemDay <= 7) weekIndex = 0;
          else if (itemDay >= 8 && itemDay <= 14) weekIndex = 1;
          else if (itemDay >= 15 && itemDay <= 21) weekIndex = 2;
          else if (itemDay >= 22) weekIndex = 3;

          if (weekIndex !== -1) {
            weeks[weekIndex].totalDays++;
            if (calendarData[dateKey] === 'green') {
              weeks[weekIndex].completed++;
            }
          }
        }
      });

      const weeklyChartData = weeks.map(w => ({
        weekLabel: w.label,
        percentage: w.totalDays > 0 ? Math.min(Math.round((w.completed / w.totalDays) * 100), 100) : 0,
        completedDays: w.completed,
        totalDays: w.totalDays
      }));

      res.json({
        percentage: overallPercentage,
        isTodayCompleted: todayCompleted,
        streak: totalActiveDays,
        completedDaysCount: completedDaysCount,
        partialDaysCount: partialDaysCount,
        calendarData: calendarData,
        weeklyChartData: weeklyChartData,
        logs: recentLogs.slice(0, 5),
        programInfo: {
          start: programStart,
          end: programEnd,
          totalDays: totalProgramDays
        }
      });
    });
  });
});

app.get('/api/patient/history/:patientId', (req, res) => {
  const patientId = req.params.patientId;

  const query = `
    SELECT 
      pa.AssessmentID,
      pa.User_Note,
      pa.Feedback_Score,
      pa.Completed_Reps,
      pa.Completed_Sets,
      pa.Time_Spent,
      COALESCE(pe.Target_Reps, 10) AS Target_Reps,
      COALESCE(pe.Target_Sets, 1) AS Target_Sets,
      COALESCE(el.Exercise_Name, 'ท่ากายภาพ') AS Exercise_Name,
      COALESCE(el.Category, 'exercise') AS Category,
      pa.Start AS StartDate
    FROM pain_assessment pa
    LEFT JOIN program_exercise pe ON pa.ProgramExerciseID = pe.ProgramExerciseID
    LEFT JOIN exercise_library el ON pe.ExerciseID = el.ExerciseID
    WHERE pa.PatientID = ?
    ORDER BY pa.Start DESC 
  `;

  db.query(query, [patientId], (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }

    const thaiMonths = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
    const shortMonths = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
    const days = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

    const dateGroups = {};

    results.forEach(item => {
      let rawDateStr = '';
      if (typeof item.StartDate === 'string') {
        rawDateStr = item.StartDate.split('T')[0].split(' ')[0]; 
      } else if (item.StartDate instanceof Date) {
        const y = item.StartDate.getFullYear();
        const m = String(item.StartDate.getMonth() + 1).padStart(2, '0');
        const d = String(item.StartDate.getDate()).padStart(2, '0');
        rawDateStr = `${y}-${m}-${d}`;
      } else {
        rawDateStr = String(item.StartDate).split('T')[0].split(' ')[0];
      }

      const [yearStr, monthStr, dayStr] = rawDateStr.split('-');
      const year = parseInt(yearStr, 10);
      const month = parseInt(monthStr, 10) - 1;
      const day = parseInt(dayStr, 10);

      const dateObj = new Date(year, month, day, 12, 0, 0);
      if (isNaN(dateObj.getTime())) return;
      
      const dateKeyOnly = rawDateStr;

      if (!dateGroups[dateKeyOnly]) {
        dateGroups[dateKeyOnly] = {
          dateObj: dateObj,
          items: [],
          hasCustomNote: false,
          customNoteText: ''
        };
      }

      dateGroups[dateKeyOnly].items.push(item);
      
      if (item.User_Note && item.User_Note.trim() !== '') {
        dateGroups[dateKeyOnly].hasCustomNote = true;
        dateGroups[dateKeyOnly].customNoteText = item.User_Note;
      }
    });

    const groupedMap = {};

    Object.keys(dateGroups).forEach(dateKey => {
      const group = dateGroups[dateKey];
      const dateObj = group.dateObj;
      
      const thaiYear = dateObj.getFullYear() + 543;
      const monthIndex = dateObj.getMonth();
      const monthTitle = `เดือน ${thaiMonths[monthIndex]} ${thaiYear}`;

      let statusText = 'ปกติ';
      const firstItem = group.items[0];
      if (['easy', 'สบายมาก'].includes(firstItem.Feedback_Score)) statusText = 'สบายมาก';
      else if (['hurts', 'เจ็บมาก'].includes(firstItem.Feedback_Score)) statusText = 'เจ็บมาก';
      else if (['stiff', 'ตึงมาก'].includes(firstItem.Feedback_Score)) statusText = 'ตึงมาก';

      const dayName = days[dateObj.getDay()];
      const dayNum = dateObj.getDate();
      const monthShort = shortMonths[monthIndex];
      const dateFormatted = `${dayName} ${dayNum} ${monthShort} ${thaiYear}`;

      const exercisesList = group.items.map(i => {
        const target = i.Target_Reps || 10;
        const done = i.Completed_Reps || 0;
        const percent = target > 0 ? Math.min(Math.round((done / target) * 100), 100) : 0;
        return {
          name: i.Exercise_Name,
          code: i.Exercise_Name,
          done: done,
          target: target,
          sets: i.Completed_Sets || 0,
          totalSets: i.Target_Sets || 1,
          percentage: percent
        };
      });

      const totalCount = exercisesList.length;
      const dayOverallPercent = totalCount > 0 ? Math.round(exercisesList.reduce((sum, ex) => sum + ex.percentage, 0) / totalCount) : 0;

      let detailText = '';
      if (group.hasCustomNote) {
        detailText = group.customNoteText.startsWith('"') ? group.customNoteText : `"${group.customNoteText}"`;
      } else {
        detailText = `"บันทึกการฝึกปฏิบัติ ${totalCount} ท่า"`;
      }

      if (!groupedMap[monthTitle]) {
        groupedMap[monthTitle] = [];
      }

      const itemYear = dateObj.getFullYear();
      const itemMonth = String(dateObj.getMonth() + 1).padStart(2, '0');
      const itemDay = String(dateObj.getDate()).padStart(2, '0');
      const rawDateStr = `${itemYear}-${itemMonth}-${itemDay}`;

      groupedMap[monthTitle].push({
        date: dateFormatted,
        rawDate: rawDateStr,
        status: statusText,
        detail: detailText,
        timeSpent: firstItem.Time_Spent || '00:00:00',
        exerciseName: firstItem.Exercise_Name,
        exercises: exercisesList,
        percentage: dayOverallPercent,
        isSuccess: dayOverallPercent >= 80
      });
    });

    const historyArray = Object.keys(groupedMap).map(mTitle => ({
      monthTitle: mTitle,
      logs: groupedMap[mTitle]
    }));

    res.json({ history: historyArray });
  });
});

// ==========================================
// 2. API สำหรับเว็บฝั่งหมอ (Doctor Web API)
// ==========================================

app.post('/api/doctor/signup', (req, res) => {
  const {
    email,
    password,
    licenseNumber,
    firstName,
    lastName,
    department,
    position
  } = req.body;

  if (!email || !password || !firstName || !licenseNumber) {
    return res.status(400).json({
      success: false,
      message: 'กรุณากรอกข้อมูลสำคัญ (อีเมล, รหัสผ่าน, ชื่อ, และเลขใบอนุญาต) ให้ครบถ้วน'
    });
  }

  const checkEmailSql = 'SELECT StaffID FROM medical_staff WHERE Email = ?';
  db.query(checkEmailSql, [email.trim()], (checkErr, checkResult) => {
    if (checkErr) {
      return res.status(500).json({ success: false, error: checkErr.message });
    }

    if (checkResult.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'อีเมลนี้ถูกใช้งานในระบบแล้ว'
      });
    }

    const insertSql = `
      INSERT INTO medical_staff
      (Email, Password, License_Number, First_Name, Last_Name, Department, Position)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `;

    db.query(
      insertSql,
      [
        email.trim(),
        password.trim(),
        licenseNumber.trim(),
        firstName.trim(),
        lastName ? lastName.trim() : '',
        department ? department.trim() : 'แผนกเวชศาสตร์ฟื้นฟูและกายภาพบำบัด',
        position ? position.trim() : 'นักกายภาพบำบัด'
      ],
      (err, result) => {
        if (err) {
          return res.status(500).json({ success: false, error: err.message });
        }

        res.status(201).json({
          success: true,
          message: 'ลงทะเบียนแพทย์/นักกายภาพบำบัดสำเร็จ!',
          staffId: result.insertId,
          user: {
            StaffID: result.insertId,
            Email: email.trim(),
            First_Name: firstName.trim(),
            Last_Name: lastName ? lastName.trim() : '',
            License_Number: licenseNumber.trim(),
            Department: department ? department.trim() : 'แผนกเวชศาสตร์ฟื้นฟูและกายภาพบำบัด',
            Position: position ? position.trim() : 'นักกายภาพบำบัด'
          }
        });
      }
    );
  });
});

app.get('/api/doctor/profile/:staffId', (req, res) => {
  const staffId = req.params.staffId;
  const query = 'SELECT * FROM medical_staff WHERE StaffID = ?';
  
  db.query(query, [staffId], (err, results) => {
    if (err) return res.status(500).json({ error: err.message });
    if (results.length === 0) return res.status(404).json({ message: 'ไม่พบข้อมูลหมอ' });
    res.json(results[0]);
  });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ success: false, message: 'กรุณากรอกอีเมลและรหัสผ่าน' });
  }

  const cleanUsername = username.trim();
  const cleanPassword = password.trim();

  const query = 'SELECT * FROM medical_staff WHERE Email = ? AND Password = ?';

  db.query(query, [cleanUsername, cleanPassword], (err, results) => {
    if (err) {
      return res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดที่เซิร์ฟเวอร์' });
    }

    if (results.length > 0) {
      res.json({
        success: true,
        message: 'เข้าสู่ระบบสำเร็จ',
        user: results[0]
      });
    } else {
      res.status(401).json({
        success: false,
        message: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'
      });
    }
  });
});

app.put('/api/doctor/profile/:staffId', (req, res) => {
  const staffId = req.params.staffId;
  const { licenseNumber, firstName, lastName, department, position, profileImage } = req.body;

  const query = `
    UPDATE medical_staff 
    SET License_Number = ?, First_Name = ?, Last_Name = ?, Department = ?, Position = ?, Profile_Image = ?
    WHERE StaffID = ?
  `;

  db.query(query, [licenseNumber, firstName, lastName, department, position, profileImage || null, staffId], (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'อัปเดตข้อมูลโปรไฟล์สำเร็จ!' });
  });
});

app.post('/api/doctor/add-patient', (req, res) => {
  const {
    staffId,
    baselineAssessment,
    medicalCondition,
    nationalId,
    phone,
    password, 
    firstName,
    lastName,
    gender,
    dob,
    nationality,
    caregiverName,
    caregiverRelation,
    caregiverPhone
  } = req.body;

  const sql = `
    INSERT INTO patient
    (
      StaffID,
      Baseline_Assessment,
      Medical_Condition,
      National_ID,
      Phone,
      Password, 
      First_Name,
      Last_Name,
      Gender,
      DOB,
      Nationality,
      Caregiver_Name,
      Caregiver_Relation,
      Caregiver_Phone
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  db.query(
    sql,
    [
      staffId || 1,
      baselineAssessment,
      medicalCondition,
      nationalId,
      phone,
      password || null, 
      firstName,
      lastName,
      gender,
      dob,
      nationality,
      caregiverName,
      caregiverRelation,
      caregiverPhone
    ],
    (err, result) => {
      if (err) {
        return res.status(500).json({ error: err.message });
      }

      res.status(201).json({
        message: 'เพิ่มข้อมูลผู้ป่วยลงฐานข้อมูลสำเร็จ!',
        patientId: result.insertId
      });
    }
  );
});

app.put('/api/patient/profile-image/:patientId', (req, res) => {
  const patientId = req.params.patientId;
  const { profileImage } = req.body;

  const query = `UPDATE patient SET Profile_Image = ? WHERE PatientID = ?`;
  db.query(query, [profileImage, patientId], (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'บันทึกรูปโปรไฟล์ลงฐานข้อมูลสำเร็จ' });
  });
});

app.put('/api/doctor/patient/:patientId', (req, res) => {
  const patientId = req.params.patientId;
  const {
    nationalId, phone, password, firstName, lastName, 
    gender, dob, nationality, caregiverName, caregiverRelation,
    caregiverPhone, baselineAssessment, medicalCondition
  } = req.body;

  const sql = `
    UPDATE patient SET
      National_ID = ?, 
      Phone = ?, 
      Password = ?, 
      First_Name = ?, 
      Last_Name = ?,
      Gender = ?, 
      DOB = ?, 
      Nationality = ?, 
      Caregiver_Name = ?, 
      Caregiver_Relation = ?,
      Caregiver_Phone = ?, 
      Baseline_Assessment = ?, 
      Medical_Condition = ?
    WHERE PatientID = ?
  `;

  db.query(sql, [
    nationalId || null,
    phone || null,
    password || null, 
    firstName || null,
    lastName || null,
    gender || '',
    dob || null,
    nationality || '',
    caregiverName || '',
    caregiverRelation || '',
    caregiverPhone || '',
    baselineAssessment || '',
    medicalCondition || '',
    patientId
  ], (err, result) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    res.json({ message: 'แก้ไขข้อมูลผู้ป่วยสำเร็จ!' });
  });
});

app.post('/api/doctor/assign-program', (req, res) => {
  const {
    patientId,
    startDate,
    endDate,
    exercises
  } = req.body;

  if (patientId == null || !Array.isArray(exercises)) {
    return res.status(400).json({
      error: 'กรุณาระบุ patientId และ exercises ให้ถูกต้อง'
    });
  }

  const programQuery = `
    INSERT INTO patient_program (PatientID, Start, End)
    VALUES (?, ?, ?)
  `;

  db.query(programQuery, [patientId, startDate, endDate], (errPr, programResult) => {
    if (errPr) {
      return res.status(500).json({ error: 'สร้างโปรแกรมไม่สำเร็จ: ' + errPr.message });
    }

    const newProgId = programResult.insertId;

    if (exercises.length === 0) {
      return res.status(201).json({
        message: 'สร้างโปรแกรมสำเร็จ',
        programId: newProgId
      });
    }

    const exerciseValues = exercises.map((ex) => [
      newProgId,
      ex.exerciseId,
      ex.targetReps,
      ex.targetSets
    ]);

    const peQuery = `
      INSERT INTO program_exercise
      (ProgramID, ExerciseID, Target_Reps, Target_Sets)
      VALUES ?
    `;

    db.query(peQuery, [exerciseValues], (err2) => {
      if (err2) {
        return res.status(500).json({
          error: 'เพิ่มท่าในโปรแกรมไม่สำเร็จ: ' + err2.message,
          programId: newProgId
        });
      }

      res.status(201).json({
        message: 'มอบหมายโปรแกรมกายภาพสำเร็จ!',
        programId: newProgId
      });
    });
  });
});

app.post('/api/doctor/exercise-library', (req, res) => {
  const {
    category,
    exerciseName,
    description,
    videoUrl,
    poseType
  } = req.body;

  if (!exerciseName) {
    return res.status(400).json({ error: 'กรุณาระบุชื่อท่ากายภาพ' });
  }

  const query = `
    INSERT INTO exercise_library
    (Category, Exercise_Name, Description, Reference_Video_URL, Pose_Type)
    VALUES (?, ?, ?, ?, ?)
  `;

  db.query(
    query,
    [category, exerciseName, description, videoUrl, poseType || 'heel_raise'],
    (err, result) => {
      if (err) {
        return res.status(500).json({ error: err.message });
      }

      res.status(201).json({
        message: 'เพิ่มท่ากายภาพในคลังสำเร็จ!',
        exerciseId: result.insertId
      });
    }
  );
});

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.get('/api/doctor/patient/:patientId/stats', (req, res) => {
  const patientId = req.params.patientId;
  const tab = req.query.tab || 'day';

  const historyQuery = `
    SELECT 
      pa.AssessmentID,
      pa.User_Note,
      pa.Feedback_Score,
      pa.Completed_Reps,
      pa.Completed_Sets,
      pa.Time_Spent,
      COALESCE(pe.Target_Reps, 10) AS Target_Reps,
      COALESCE(pe.Target_Sets, 1) AS Target_Sets,
      COALESCE(el.Exercise_Name, 'ท่ากายภาพ') AS Exercise_Name,
      COALESCE(el.Category, 'exercise') AS Category,
      pa.Start AS StartDate
    FROM pain_assessment pa
    LEFT JOIN program_exercise pe ON pa.ProgramExerciseID = pe.ProgramExerciseID
    LEFT JOIN exercise_library el ON pe.ExerciseID = el.ExerciseID
    WHERE pa.PatientID = ?
    ORDER BY pa.Start DESC 
  `;

  db.query(historyQuery, [patientId], (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }

    if (results.length === 0) {
      return res.json({
        tab: tab,
        summary: { successRate: 0, totalTime: '00:00', note: 'ยังไม่มีประวัติการฝึก' },
        logs: [],
        chartData: []
      });
    }

    res.json({
      tab: tab,
      rawLogs: results
    });
  });
});

app.get('/api/doctor/patient/:patientId', (req, res) => {
  const patientId = req.params.patientId;
  
  const query = `
    SELECT p.*, 
           pr.Start AS Start_Date, 
           pr.End AS End_Date 
    FROM patient p
    LEFT JOIN patient_program pr ON p.PatientID = pr.PatientID
    WHERE p.PatientID = ?
    ORDER BY pr.ProgramID DESC   
    LIMIT 1
  `;

  db.query(query, [patientId], (err, results) => {
    if (err) return res.status(500).json({ error: err.message });
    if (results.length === 0) return res.status(404).json({ message: 'ไม่พบข้อมูลผู้ป่วย' });
    res.json(results[0]);
  });
});

// ==========================================
// 🎯 แก้ไข API /api/doctor/patients ให้คำนวณสูตรสัดส่วนตรงกับแอป 100%
// ==========================================
app.get('/api/doctor/patients', (req, res) => {
  const patientQuery = 'SELECT * FROM patient ORDER BY PatientID DESC';
  
  db.query(patientQuery, (err, patients) => {
    if (err) {
      console.error('Error fetching patients:', err);
      return res.status(500).json({ error: err.message });
    }

    if (patients.length === 0) {
      return res.json([]);
    }

    let processedCount = 0;
    const resultPatients = [];

    patients.forEach(patient => {
      const patientId = patient.PatientID;

      // 1. ดึงเวลาออกกำลังกายล่าสุด
      const lastWorkoutQuery = 'SELECT MAX(End) AS LastWorkoutTime FROM pain_assessment WHERE PatientID = ?';
      
      // 2. ดึงข้อมูลโปรแกรมและนับจำนวนท่าทั้งหมด (TotalExercises)
      const progQuery = `
        SELECT pp.ProgramID, pp.Start, pp.End, COUNT(pe.ProgramExerciseID) AS TotalExercises
        FROM patient_program pp
        LEFT JOIN program_exercise pe ON pp.ProgramID = pe.ProgramID
        WHERE pp.PatientID = ? 
        GROUP BY pp.ProgramID, pp.Start, pp.End
        ORDER BY pp.Start DESC 
        LIMIT 1
      `;

      db.query(lastWorkoutQuery, [patientId], (errLW, lwRes) => {
        const lastWorkoutTime = lwRes && lwRes.length > 0 ? lwRes[0].LastWorkoutTime : null;

        db.query(progQuery, [patientId], (errProg, progRes) => {
          if (errProg || progRes.length === 0) {
            patient.LastWorkoutTime = lastWorkoutTime;
            patient.progress = 0;
            resultPatients.push(patient);
            checkFinished();
            return;
          }

          const program = progRes[0];
          const programStart = program.Start ? new Date(program.Start) : null;
          const programEnd = program.End ? new Date(program.End) : null;
          const totalRequiredExercises = program.TotalExercises || 0;

          const assessQuery = `
            SELECT 
              pa.Completed_Reps,
              pe.Target_Reps,
              pa.Start
            FROM pain_assessment pa
            LEFT JOIN program_exercise pe ON pa.ProgramExerciseID = pe.ProgramExerciseID
            WHERE pa.PatientID = ?
          `;

          db.query(assessQuery, [patientId], (errAssess, assessRes) => {
            if (errAssess) {
              patient.LastWorkoutTime = lastWorkoutTime;
              patient.progress = 0;
              resultPatients.push(patient);
              checkFinished();
              return;
            }

            const calendarData = {};
            const dailyExercisesMap = {};

            assessRes.forEach((item) => {
              const dateObj = new Date(item.Start);
              const utcTime = dateObj.getTime() + (dateObj.getTimezoneOffset() * 60000);
              const thaiTime = new Date(utcTime + (3600000 * 7)); 

              const itemYear = thaiTime.getFullYear();
              const itemMonth = thaiTime.getMonth() + 1;
              const itemDay = thaiTime.getDate();
              const dateKey = `${itemYear}-${itemMonth.toString().padStart(2, '0')}-${itemDay.toString().padStart(2, '0')}`;

              if (!dailyExercisesMap[dateKey]) {
                dailyExercisesMap[dateKey] = { hasExercise: false, completedCount: 0 };
              }

              const targetReps = item.Target_Reps || 10;
              const completedReps = item.Completed_Reps || 0;

              if (completedReps > 0) {
                dailyExercisesMap[dateKey].hasExercise = true;
              }

              if (completedReps >= targetReps) {
                dailyExercisesMap[dateKey].completedCount++;
              }
            });

            // เช็กเงื่อนไขสีตามจำนวนท่าที่กำหนดในโปรแกรมจริง
            Object.keys(dailyExercisesMap).forEach((dateKey) => {
              const dayData = dailyExercisesMap[dateKey];
              if (dayData.hasExercise) {
                if (dayData.completedCount >= totalRequiredExercises && totalRequiredExercises > 0) {
                  calendarData[dateKey] = 'green';
                } else {
                  calendarData[dateKey] = 'yellow';
                }
              }
            });

            let totalProgramDays = 1;
            if (programStart && programEnd) {
              const diffTime = Math.abs(programEnd.getTime() - programStart.getTime());
              totalProgramDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
            }

            const completedDaysCount = Object.values(calendarData).filter(v => v === 'green').length;
            const partialDaysCount = Object.values(calendarData).filter(v => v === 'yellow').length; 

            // สูตรคำนวณรวม: (วันเขียว + (วันเหลือง * 0.5)) / จำนวนวันโปรแกรมทั้งหมด
            let overallPercentage = 0;
            if (totalProgramDays > 0) {
              const effectiveCompletedDays = completedDaysCount + (partialDaysCount * 0.5);
              overallPercentage = Math.round((effectiveCompletedDays / totalProgramDays) * 100);
            }

            if (overallPercentage > 100) overallPercentage = 100;
            if (overallPercentage < 0) overallPercentage = 0;

            patient.LastWorkoutTime = lastWorkoutTime;
            patient.progress = overallPercentage;
            resultPatients.push(patient);
            checkFinished();
          });
        });
      });
    });

    function checkFinished() {
      processedCount++;
      if (processedCount === patients.length) {
        resultPatients.sort((a, b) => b.PatientID - a.PatientID);
        res.json(resultPatients);
      }
    }
  });
});

app.get('/api/doctor/patient/:patientId/dashboard', (req, res) => {
  const patientId = req.params.patientId;
  const targetDate = req.query.date;

  const query = `
    SELECT 
      pe.ProgramExerciseID,
      pe.Target_Reps,
      pe.Target_Sets,
      el.Exercise_Name,
      el.Category,
      COALESCE(MAX(pa.Completed_Reps), 0) AS Completed_Reps,
      COALESCE(MAX(pa.Completed_Sets), 0) AS Completed_Sets,
      MAX(pa.Time_Spent) AS Time_Spent,
      MAX(pa.User_Note) AS User_Note,
      MAX(pa.Start) AS Last_Performed
    FROM patient_program pp
    JOIN program_exercise pe ON pp.ProgramID = pe.ProgramID
    JOIN exercise_library el ON pe.ExerciseID = el.ExerciseID
    LEFT JOIN pain_assessment pa ON pe.ProgramExerciseID = pa.ProgramExerciseID 
      AND pa.PatientID = ? 
      ${targetDate ? 'AND DATE(pa.Start) = ?' : 'AND DATE(pa.Start) = (SELECT DATE(MAX(Start)) FROM pain_assessment WHERE PatientID = ?)'}
    WHERE pp.PatientID = ?
    GROUP BY pe.ProgramExerciseID, pe.Target_Reps, pe.Target_Sets, el.Exercise_Name, el.Category
    ORDER BY pe.ProgramExerciseID ASC
  `;

  const params = targetDate ? [patientId, targetDate, patientId, patientId] : [patientId, patientId, patientId];

  db.query(query, params, (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }

    res.json({
      exercises: results,
      summary: {
        completedCount: results.filter(r => r.Completed_Reps >= r.Target_Reps).length,
        totalCount: results.length
      }
    });
  });
});

app.get('/api/doctor/patient/:patientId/weekly-summary', (req, res) => {
  const patientId = req.params.patientId;

  const query = `
    SELECT 
      pa.AssessmentID,
      pa.Completed_Reps,
      pe.Target_Reps,
      pa.Start AS StartDate
    FROM pain_assessment pa
    LEFT JOIN program_exercise pe ON pa.ProgramExerciseID = pe.ProgramExerciseID
    WHERE pa.PatientID = ?
    ORDER BY pa.Start ASC
  `;

  db.query(query, [patientId], (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }

    const weeksMap = {};
    results.forEach(item => {
      const d = new Date(item.StartDate);
      const year = d.getFullYear();
      const startOfYear = new Date(year, 0, 1);
      const weekNumber = Math.ceil((((d - startOfYear) / 86400000) + startOfYear.getDay() + 1) / 7);
      const weekKey = `สัปดาห์ที่ ${weekNumber} (${year})`;

      if (!weeksMap[weekKey]) {
        weeksMap[weekKey] = { weekLabel: weekKey, totalDays: 0, completedDays: 0, percentage: 0 };
      }

      weeksMap[weekKey].totalDays++;
      if ((item.Completed_Reps || 0) >= (item.Target_Reps || 10)) {
        weeksMap[weekKey].completedDays++;
      }
    });

    const weeklyData = Object.keys(weeksMap).map(key => {
      const w = weeksMap[key];
      w.percentage = w.totalDays > 0 ? Math.round((w.completedDays / w.totalDays) * 100) : 0;
      return w;
    });

    res.json({ weeklyData });
  });
});

app.get('/api/doctor/patient/:patientId/weekly-stats', (req, res) => {
  const patientId = req.params.patientId;
  const startDate = req.query.startDate; 
  const endDate = req.query.endDate;     

  const query = `
    SELECT 
      DATE(pa.Start) AS WorkoutDate,
      DAYNAME(pa.Start) AS DayOfWeekName,
      SUM(CASE WHEN pa.Completed_Reps >= pe.Target_Reps THEN 1 ELSE 0 END) AS CompletedExercises,
      COUNT(DISTINCT pe.ProgramExerciseID) AS TotalExercises,
      CASE 
        WHEN COUNT(DISTINCT pe.ProgramExerciseID) = 0 THEN 0
        ELSE LEAST(
          ROUND(
            (SUM(CASE WHEN pa.Completed_Reps >= pe.Target_Reps THEN 1 ELSE 0 END) / COUNT(DISTINCT pe.ProgramExerciseID)) * 100
          ), 100
        )
      END AS DayPercentage
    FROM pain_assessment pa
    JOIN program_exercise pe ON pa.ProgramExerciseID = pe.ProgramExerciseID
    WHERE pa.PatientID = ? 
      AND DATE(pa.Start) BETWEEN ? AND ?
    GROUP BY DATE(pa.Start), DAYNAME(pa.Start)
    ORDER BY pa.Start ASC
  `;

  db.query(query, [patientId, startDate, endDate], (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    res.json({ success: true, weeklyData: results });
  });
});

app.get('/api/doctor/patient/:patientId/dashboard-summary', (req, res) => {
  const patientId = req.params.patientId;
  const targetDate = req.query.date;

  const findSessionQuery = targetDate 
    ? `SELECT SessionID FROM session WHERE PatientID = ? AND DATE(Start) = ? ORDER BY Start DESC LIMIT 1`
    : `SELECT SessionID FROM session WHERE PatientID = ? ORDER BY Start DESC LIMIT 1`;

  const sessionParams = targetDate ? [patientId, targetDate] : [patientId];

  db.query(findSessionQuery, sessionParams, (errSess, sessResults) => {
    if (errSess || sessResults.length === 0) {
      return res.json({
        feeling: 'รอดำเนินการ',
        note: 'ยังไม่มีบันทึกอาการจากผู้ป่วยในระบบ...',
        timeSpent: '-',
        statusBadge: 'รอดำเนินการ'
      });
    }

    const targetSessionId = sessResults[0].SessionID;

    const summaryQuery = `
      SELECT 
        pa.User_Note,
        pa.Feedback_Score,
        pa.Start,
        pa.End
      FROM pain_assessment pa
      WHERE pa.SessionID = ?
      ORDER BY pa.Start DESC
      LIMIT 1
    `;

    const totalTimeQuery = `
      SELECT Time_Spent 
      FROM pain_assessment 
      WHERE SessionID = ?
    `;

    db.query(summaryQuery, [targetSessionId], (err, summaryResults) => {
      if (err) {
        return res.status(500).json({ error: err.message });
      }

      db.query(totalTimeQuery, [targetSessionId], (errTime, timeResults) => {
        if (errTime) {
          return res.status(500).json({ error: errTime.message });
        }

        let totalSeconds = 0;
        timeResults.forEach(row => {
          if (row.Time_Spent && row.Time_Spent !== '-') {
            const parts = row.Time_Spent.split(':');
            if (parts.length === 3) {
              const h = parseInt(parts[0], 10) || 0;
              const m = parseInt(parts[1], 10) || 0;
              const s = parseInt(parts[2], 10) || 0;
              totalSeconds += (h * 3600) + (m * 60) + s;
            }
          }
        });

        let formattedTotalTime = '-';
        if (totalSeconds > 0) {
          const hours = Math.floor(totalSeconds / 3600);
          const minutes = Math.floor((totalSeconds % 3600) / 60);
          const seconds = totalSeconds % 60;
          let resStr = '';
          if (hours > 0) resStr += `${hours} ชั่วโมง `;
          if (minutes > 0) resStr += `${minutes} นาที `;
          if (seconds > 0 || resStr === '') resStr += `${seconds} วินาที`;
          formattedTotalTime = resStr.trim();
        }

        const row = summaryResults.length > 0 ? summaryResults[0] : {};
        let feelingText = 'รอดำเนินการ';
        if (row.Feedback_Score === 'easy' || row.Feedback_Score === 'สบายมาก') feelingText = 'สบายมาก';
        else if (row.Feedback_Score === 'hurts' || row.Feedback_Score === 'เจ็บมาก') feelingText = 'เจ็บมาก';
        else if (row.Feedback_Score === 'stiff' || row.Feedback_Score === 'ตึงมาก') feelingText = 'ตึงมาก';
        else if (row.Feedback_Score) feelingText = row.Feedback_Score;

        res.json({
          feeling: feelingText,
          note: row.User_Note || 'ไม่มีบันทึกเพิ่มเติม',
          timeSpent: formattedTotalTime,
          statusBadge: row.User_Note ? 'บันทึกแล้ว' : 'สำเร็จ'
        });
      });
    });
  });
});

app.get('/api/doctor/patient/:patientId/weekly-reps-breakdown', (req, res) => {
  const patientId = req.params.patientId;
  const { startDate, endDate } = req.query;

  const query = `
    SELECT 
      DATE(pa.Start) as WorkoutDate,
      pe.ProgramExerciseID,
      el.Exercise_Name,
      el.Category,
      SUM(pa.Completed_Reps) as TotalDoneReps,
      SUM(pa.Completed_Sets) as TotalDoneSets,
      MAX(pe.Target_Reps) as TargetReps,
      MAX(pe.Target_Sets) as TargetSets
    FROM pain_assessment pa
    JOIN program_exercise pe ON pa.ProgramExerciseID = pe.ProgramExerciseID
    JOIN exercise_library el ON pe.ExerciseID = el.ExerciseID
    WHERE pa.PatientID = ? AND DATE(pa.Start) BETWEEN ? AND ?
    GROUP BY DATE(pa.Start), pe.ProgramExerciseID, el.Exercise_Name, el.Category
    ORDER BY pa.Start ASC
  `;

  db.query(query, [patientId, startDate, endDate], (err, results) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(results);
  });
});

// ==========================================
// เริ่มต้น Backend Server
// ==========================================
const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Backend เซิร์ฟเวอร์กำลังรันอยู่ที่พอร์ต ${PORT}`);
});