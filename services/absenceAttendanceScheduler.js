import pool from "../config/db.js";
import { ensureAbsentAttendanceForDate } from "./absenceLeaveService.js";
import { ATTENDANCE_POLICY } from "./attendancePolicy.js";

const ABSENCE_CHECK_INTERVAL_MS = 60_000;

let isRunning = false;

const markEmployeesAbsentAfterCheckInCutoff = async () => {
  if (isRunning) return;
  isRunning = true;

  let connection;

  try {
    connection = await pool.getConnection();
    const [timeRows] = await connection.execute(
      `SELECT TIME(NOW()) >= '${ATTENDANCE_POLICY.absenceAfterTime}' AS isAfterCheckInCutoff`
    );
    if (!timeRows[0].isAfterCheckInCutoff) return;

    const [dateRows] = await connection.execute(
      `SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS attendanceDate`
    );
    await ensureAbsentAttendanceForDate(dateRows[0].attendanceDate);
  } catch (error) {
    throw error;
  } finally {
    connection?.release();
    isRunning = false;
  }
};

const runAndLogErrors = async () => {
  try {
    await markEmployeesAbsentAfterCheckInCutoff();
  } catch (error) {
    console.error("Automatic absence marking failed:", error);
  }
};

export const startAbsenceAttendanceScheduler = () => {
  void runAndLogErrors();
  return setInterval(runAndLogErrors, ABSENCE_CHECK_INTERVAL_MS);
};
