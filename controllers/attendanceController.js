import pool from "../config/db.js";
import {
  ensureAbsentAttendanceForDate,
  syncAbsenceLeave,
} from "../services/absenceLeaveService.js";
import {
  ATTENDANCE_POLICY,
  calculateLateMinutes,
  calculateOvertimeMinutes,
} from "../services/attendancePolicy.js";
import { isWorkday } from "../services/workCalendar.js";

const allowedStatuses = ["Present", "Absent", "Late", "Half Day", "Leave", "WFH"];
const allowedCorrectionTypes = ["check-in", "check-out", "status"];
const OFFICE_LOCATION = Object.freeze({
  latitude: 21.144603783790746,
  longitude: 79.12170157471742,
  radiusMeters: 100,
});
const MAX_LOCATION_ACCURACY_METERS = 100;
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || "");
const isTime = (value) => !value || /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value);

const displayHours = (minutes) => {
  if (minutes === null || Number.isNaN(minutes)) return "";
  const safeMinutes = Math.max(0, minutes);
  return `${String(Math.floor(safeMinutes / 60)).padStart(2, "0")}h ${String(safeMinutes % 60).padStart(2, "0")}m`;
};

const timeMinutes = (value) => {
  if (!value) return null;
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
};

const timeSeconds = (value) => {
  if (!value) return null;
  const [hours, minutes, seconds = 0] = value.split(":").map(Number);
  return hours * 3600 + minutes * 60 + seconds;
};

const getCheckInLocation = ({ latitude, longitude, accuracy }) => {
  const hasLocationData =
    latitude !== undefined ||
    longitude !== undefined ||
    accuracy !== undefined;
  if (!hasLocationData) {
    return {
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      distanceMeters: null,
      status: "unavailable",
    };
  }

  if (
    latitude === undefined ||
    latitude === null ||
    latitude === "" ||
    longitude === undefined ||
    longitude === null ||
    longitude === "" ||
    accuracy === undefined ||
    accuracy === null ||
    accuracy === ""
  ) {
    return null;
  }

  const parsedLatitude = Number(latitude);
  const parsedLongitude = Number(longitude);
  const parsedAccuracy = Number(accuracy);
  if (
    !Number.isFinite(parsedLatitude) ||
    parsedLatitude < -90 ||
    parsedLatitude > 90 ||
    !Number.isFinite(parsedLongitude) ||
    parsedLongitude < -180 ||
    parsedLongitude > 180 ||
    !Number.isFinite(parsedAccuracy) ||
    parsedAccuracy < 0
  ) {
    return null;
  }

  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(OFFICE_LOCATION.latitude - parsedLatitude);
  const longitudeDelta = radians(OFFICE_LOCATION.longitude - parsedLongitude);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(parsedLatitude)) *
      Math.cos(radians(OFFICE_LOCATION.latitude)) *
      Math.sin(longitudeDelta / 2) ** 2;
  const distanceMeters =
    6371000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));

  return {
    latitude: parsedLatitude,
    longitude: parsedLongitude,
    accuracyMeters: parsedAccuracy,
    distanceMeters: Math.round(distanceMeters * 100) / 100,
    status:
      parsedAccuracy > MAX_LOCATION_ACCURACY_METERS
        ? "low_accuracy"
        : distanceMeters <= OFFICE_LOCATION.radiusMeters
          ? "verified"
          : "outside_geofence",
  };
};

const mapRecord = (row) => {
  const checkInMinutes = timeMinutes(row.checkIn);
  const checkOutMinutes = timeMinutes(row.checkOut);
  const checkInSeconds = timeSeconds(row.checkInExact || row.checkIn);
  const checkOutSeconds = timeSeconds(row.checkOutExact || row.checkOut);
  const currentTimeSeconds =
    row.date === row.todayDate ? timeSeconds(row.currentTimeExact) : null;
  const workedMinutes = checkInMinutes === null
    ? null
    : Math.max(
        0,
        (checkOutMinutes ??
          (currentTimeSeconds === null ? null : Math.floor(currentTimeSeconds / 60)) ??
          checkInMinutes) -
          checkInMinutes -
          Number(row.breakMinutes || 0)
      );
  const lateBy = calculateLateMinutes(checkInSeconds);
  const overtimeEndSeconds = checkOutSeconds ?? currentTimeSeconds;
  const overtimeMinutes = calculateOvertimeMinutes(overtimeEndSeconds);
  const storedStatus = row.status || (row.checkIn ? "Present" : "Not Marked");
  const status =
    checkInSeconds !== null && ["Present", "Late"].includes(storedStatus)
      ? lateBy > 0
        ? "Late"
        : "Present"
      : storedStatus;

  return {
    id: row.id || null,
    userId: row.userId,
    employeeId: row.employeeId || "",
    name: row.name,
    department: row.department || "",
    joiningDate: row.joiningDate || null,
    date: row.date,
    status,
    checkIn: row.checkIn || "",
    checkInValue: row.checkIn || "",
    checkOut: row.checkOut || "",
    checkOutValue: row.checkOut || "",
    workingHours: displayHours(workedMinutes),
    overtime: overtimeMinutes > 0 ? displayHours(overtimeMinutes) : "",
    lateBy: lateBy ? `${lateBy} min` : "0 min",
    breakMinutes: Number(row.breakMinutes || 0),
    onBreak: Boolean(row.breakStartedAt),
    checkInLatitude: row.checkInLatitude ?? null,
    checkInLongitude: row.checkInLongitude ?? null,
    checkInAccuracyMeters: row.checkInAccuracyMeters ?? null,
    checkInDistanceMeters: row.checkInDistanceMeters ?? null,
    checkInLocationStatus: row.checkInLocationStatus || null,
  };
};

const attendanceRowsSql = `
  SELECT
    a.id,
    u.id AS userId,
    u.employee_id AS employeeId,
    u.name,
    u.department,
    DATE_FORMAT(a.attendance_date, '%Y-%m-%d') AS date,
    DATE_FORMAT(a.check_in, '%H:%i') AS checkIn,
    DATE_FORMAT(a.check_in, '%H:%i:%s') AS checkInExact,
    DATE_FORMAT(a.check_out, '%H:%i') AS checkOut,
    DATE_FORMAT(a.check_out, '%H:%i:%s') AS checkOutExact,
    DATE_FORMAT(NOW(), '%H:%i') AS currentTime,
    DATE_FORMAT(NOW(), '%H:%i:%s') AS currentTimeExact,
    DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS todayDate,
    a.status,
    a.break_minutes AS breakMinutes,
    a.break_started_at AS breakStartedAt,
    a.check_in_latitude AS checkInLatitude,
    a.check_in_longitude AS checkInLongitude,
    a.check_in_accuracy_meters AS checkInAccuracyMeters,
    a.check_in_distance_meters AS checkInDistanceMeters,
    a.check_in_location_status AS checkInLocationStatus
  FROM attendance_records a
  JOIN users u ON u.id = a.user_id
`;

const getEmployeesForDate = async (date) => {
  const [rows] = await pool.execute(
    `
    SELECT
      a.id,
      u.id AS userId,
      u.employee_id AS employeeId,
      u.name,
      u.department,
      u.joining_date AS joiningDate,
      ? AS date,
      DATE_FORMAT(a.check_in, '%H:%i') AS checkIn,
      DATE_FORMAT(a.check_in, '%H:%i:%s') AS checkInExact,
      DATE_FORMAT(a.check_out, '%H:%i') AS checkOut,
      DATE_FORMAT(a.check_out, '%H:%i:%s') AS checkOutExact,
      DATE_FORMAT(NOW(), '%H:%i') AS currentTime,
      DATE_FORMAT(NOW(), '%H:%i:%s') AS currentTimeExact,
      DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS todayDate,
      a.status,
      a.break_minutes AS breakMinutes,
      a.break_started_at AS breakStartedAt,
      a.check_in_latitude AS checkInLatitude,
      a.check_in_longitude AS checkInLongitude,
      a.check_in_accuracy_meters AS checkInAccuracyMeters,
      a.check_in_distance_meters AS checkInDistanceMeters,
      a.check_in_location_status AS checkInLocationStatus
    FROM users u
    LEFT JOIN attendance_records a
      ON a.user_id = u.id AND a.attendance_date = ?
    WHERE u.role = 'employee' AND u.is_active = TRUE
    ORDER BY u.name ASC
    `,
    [date, date]
  );

  return rows.map(mapRecord);
};

export const getTodayAttendance = async (req, res) => {
  try {
    const [clockRows] = await pool.execute(
      `
      SELECT
        DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today,
        TIME(NOW()) >= '${ATTENDANCE_POLICY.absenceAfterTime}' AS isAfterCheckInCutoff
      `
    );
    const date = req.query.date || clockRows[0].today;
    if (!isDate(date)) {
      return res.status(400).json({ success: false, message: "Date must use YYYY-MM-DD format" });
    }

    if (date === clockRows[0].today && clockRows[0].isAfterCheckInCutoff) {
      await ensureAbsentAttendanceForDate(date);
    }

    const employees = await getEmployeesForDate(date);
    return res.json({ success: true, date, count: employees.length, employees });
  } catch (error) {
    console.error("Get today attendance error:", error);
    return res.status(500).json({ success: false, message: "Unable to load attendance" });
  }
};

export const getAttendanceRecords = async (req, res) => {
  try {
    const { month, date } = req.query;
    if (month && !/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ success: false, message: "Month must use YYYY-MM format" });
    }
    if (date && !isDate(date)) {
      return res.status(400).json({ success: false, message: "Date must use YYYY-MM-DD format" });
    }

    let where = "";
    let params = [];
    if (date) {
      where = "WHERE a.attendance_date = ?";
      params = [date];
    } else if (month) {
      where = "WHERE DATE_FORMAT(a.attendance_date, '%Y-%m') = ?";
      params = [month];
    }

    const [rows] = await pool.execute(
      `${attendanceRowsSql} ${where} ORDER BY a.attendance_date DESC, u.name ASC`,
      params
    );
    const records = rows.map(mapRecord);
    return res.json({ success: true, count: records.length, records });
  } catch (error) {
    console.error("Get attendance records error:", error);
    return res.status(500).json({ success: false, message: "Unable to load attendance records" });
  }
};

export const checkIn = async (req, res) => {
  const location = getCheckInLocation(req.body || {});
  if (!location) {
    return res.status(400).json({
      success: false,
      message: "Invalid check-in location data",
    });
  }

  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;

    const [dateRows] = await connection.execute(
      `SELECT
        DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS attendanceDate,
        TIME(NOW()) >= '${ATTENDANCE_POLICY.absenceAfterTime}' AS isAfterAbsenceCutoff`
    );
    if (dateRows[0].isAfterAbsenceCutoff) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(403).json({
        success: false,
        message: "Check-in is closed at 10:45 AM",
      });
    }

    if (!(await isWorkday(dateRows[0].attendanceDate, connection))) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(400).json({
        success: false,
        message: "Attendance cannot be recorded on a non-working day",
      });
    }

    const [lateCheckIn] = await connection.execute(
      `
      UPDATE attendance_records
      SET check_in = NOW(),
          status = IF(TIME(NOW()) > '${ATTENDANCE_POLICY.lateAfterTime}', 'Late', 'Present'),
          check_in_latitude = ?,
          check_in_longitude = ?,
          check_in_accuracy_meters = ?,
          check_in_distance_meters = ?,
          check_in_location_status = ?
      WHERE user_id = ?
        AND attendance_date = CURRENT_DATE()
        AND status = 'Absent'
        AND check_in IS NULL
      `,
      [
        location.latitude,
        location.longitude,
        location.accuracyMeters,
        location.distanceMeters,
        location.status,
        req.user.id,
      ]
    );

    if (lateCheckIn.affectedRows) {
      const [dateRows] = await connection.execute(
        `SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS attendanceDate`
      );
      await syncAbsenceLeave(
        connection,
        req.user.id,
        dateRows[0].attendanceDate,
        false
      );
    } else {
      await connection.execute(
        `
        INSERT INTO attendance_records (
          user_id,
          attendance_date,
          check_in,
          status,
          check_in_latitude,
          check_in_longitude,
          check_in_accuracy_meters,
          check_in_distance_meters,
          check_in_location_status
        )
        VALUES (?, CURRENT_DATE(), NOW(), IF(TIME(NOW()) > '${ATTENDANCE_POLICY.lateAfterTime}', 'Late', 'Present'), ?, ?, ?, ?, ?)
        `,
        [
          req.user.id,
          location.latitude,
          location.longitude,
          location.accuracyMeters,
          location.distanceMeters,
          location.status,
        ]
      );
    }

    await connection.commit();
    transactionStarted = false;
    const locationMessage =
      location.status === "verified"
        ? "Location verified at the office."
        : location.status === "outside_geofence"
          ? "Location is outside the office radius and flagged for review."
          : location.status === "low_accuracy"
            ? "Location accuracy is too low and flagged for review."
            : "Location could not be verified and flagged for review.";
    return res.status(201).json({
      success: true,
      message: `Checked in successfully. ${locationMessage}`,
      locationStatus: location.status,
      distanceMeters: location.distanceMeters,
    });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ success: false, message: "You already have an attendance record for today" });
    }
    console.error("Check-in error:", error);
    return res.status(500).json({ success: false, message: "Unable to check in" });
  } finally {
    connection.release();
  }
};

export const checkOut = async (req, res) => {
  try {
    const [result] = await pool.execute(
      `
      UPDATE attendance_records
      SET check_out = NOW(),
          break_minutes = break_minutes + IF(break_started_at IS NULL, 0, TIMESTAMPDIFF(MINUTE, break_started_at, NOW())),
          break_started_at = NULL
      WHERE user_id = ? AND attendance_date = CURRENT_DATE()
        AND check_in IS NOT NULL AND check_out IS NULL
      `,
      [req.user.id]
    );
    if (!result.affectedRows) {
      return res.status(409).json({ success: false, message: "Check in before checking out, or you already checked out" });
    }
    return res.json({ success: true, message: "Checked out successfully" });
  } catch (error) {
    console.error("Check-out error:", error);
    return res.status(500).json({ success: false, message: "Unable to check out" });
  }
};

export const startBreak = async (req, res) => {
  try {
    const [result] = await pool.execute(
      `UPDATE attendance_records SET break_started_at = NOW() WHERE user_id = ? AND attendance_date = CURRENT_DATE() AND check_in IS NOT NULL AND check_out IS NULL AND break_started_at IS NULL`,
      [req.user.id]
    );
    if (!result.affectedRows) {
      return res.status(409).json({ success: false, message: "Check in first; a break may already be active" });
    }
    return res.json({ success: true, message: "Break started" });
  } catch (error) {
    console.error("Start break error:", error);
    return res.status(500).json({ success: false, message: "Unable to start break" });
  }
};

export const endBreak = async (req, res) => {
  try {
    const [result] = await pool.execute(
      `UPDATE attendance_records SET break_minutes = break_minutes + TIMESTAMPDIFF(MINUTE, break_started_at, NOW()), break_started_at = NULL WHERE user_id = ? AND attendance_date = CURRENT_DATE() AND break_started_at IS NOT NULL AND check_out IS NULL`,
      [req.user.id]
    );
    if (!result.affectedRows) {
      return res.status(409).json({ success: false, message: "There is no active break" });
    }
    return res.json({ success: true, message: "Break ended" });
  } catch (error) {
    console.error("End break error:", error);
    return res.status(500).json({ success: false, message: "Unable to end break" });
  }
};

export const getMyAttendance = async (req, res) => {
  try {
    const [currentMonthRows] = await pool.execute(
      "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m') AS currentMonth"
    );
    const month = req.query.month || currentMonthRows[0].currentMonth;
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ success: false, message: "Month must use YYYY-MM format" });
    }
    const [rows] = await pool.execute(
      `${attendanceRowsSql} WHERE a.user_id = ? AND DATE_FORMAT(a.attendance_date, '%Y-%m') = ? ORDER BY a.attendance_date DESC`,
      [req.user.id, month]
    );
    return res.json({ success: true, records: rows.map(mapRecord), month });
  } catch (error) {
    console.error("Get my attendance error:", error);
    return res.status(500).json({ success: false, message: "Unable to load your attendance" });
  }
};

export const createCorrectionRequest = async (req, res) => {
  try {
    const { date, correctionType, requestedTime, reason } = req.body;
    const isStatus = correctionType === "status";
    if (!isDate(date) || !allowedCorrectionTypes.includes(correctionType) || !reason?.trim()) {
      return res.status(400).json({ success: false, message: "Date, correction type and reason are required" });
    }
    if (isStatus ? !allowedStatuses.includes(requestedTime) : !isTime(requestedTime)) {
      return res.status(400).json({ success: false, message: "Enter a valid requested time or status" });
    }
    const [result] = await pool.execute(
      `INSERT INTO attendance_corrections (user_id, attendance_date, correction_type, requested_time, requested_status, reason) VALUES (?, ?, ?, ?, ?, ?)`,
      [req.user.id, date, correctionType, isStatus ? null : requestedTime, isStatus ? requestedTime : null, reason.trim()]
    );
    return res.status(201).json({ success: true, id: result.insertId, message: "Correction request sent to HR" });
  } catch (error) {
    console.error("Create correction request error:", error);
    return res.status(500).json({ success: false, message: "Unable to send correction request" });
  }
};

export const getCorrectionRequests = async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT c.id, c.user_id AS userId, u.employee_id AS employeeId, u.name AS employee, u.department, DATE_FORMAT(c.attendance_date, '%Y-%m-%d') AS date, DATE_FORMAT(a.check_in, '%H:%i') AS checkIn, DATE_FORMAT(a.check_out, '%H:%i') AS checkOut, c.correction_type AS correctionType, DATE_FORMAT(c.requested_time, '%H:%i') AS requestedTime, c.requested_status AS requestedStatus, c.reason, c.status, DATE_FORMAT(c.corrected_check_in, '%H:%i') AS correctedCheckIn, DATE_FORMAT(c.corrected_check_out, '%H:%i') AS correctedCheckOut, c.corrected_status AS correctedStatus, c.admin_comment AS adminComment FROM attendance_corrections c JOIN users u ON u.id = c.user_id LEFT JOIN attendance_records a ON a.user_id = c.user_id AND a.attendance_date = c.attendance_date ORDER BY c.created_at DESC`
    );
    return res.json({ success: true, count: rows.length, requests: rows });
  } catch (error) {
    console.error("Get correction requests error:", error);
    return res.status(500).json({ success: false, message: "Unable to load correction requests" });
  }
};

export const getMyCorrectionRequests = async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT c.id, DATE_FORMAT(c.attendance_date, '%Y-%m-%d') AS date, c.correction_type AS correctionType, DATE_FORMAT(c.requested_time, '%H:%i') AS requestedTime, c.requested_status AS requestedStatus, c.reason, c.status, c.admin_comment AS adminComment FROM attendance_corrections c WHERE c.user_id = ? ORDER BY c.created_at DESC`,
      [req.user.id]
    );
    return res.json({ success: true, requests: rows });
  } catch (error) {
    console.error("Get my correction requests error:", error);
    return res.status(500).json({ success: false, message: "Unable to load your correction requests" });
  }
};

export const reviewCorrection = async (req, res) => {
  try {
    const { id } = req.params;
    const { correctedCheckIn, correctedCheckOut, correctedStatus, adminComment } = req.body;
    if (!isTime(correctedCheckIn) || !isTime(correctedCheckOut) || (correctedStatus && !allowedStatuses.includes(correctedStatus))) {
      return res.status(400).json({ success: false, message: "Correction values are invalid" });
    }
    const [result] = await pool.execute(
      `UPDATE attendance_corrections SET corrected_check_in = ?, corrected_check_out = ?, corrected_status = ?, admin_comment = ? WHERE id = ? AND status = 'Pending'`,
      [correctedCheckIn || null, correctedCheckOut || null, correctedStatus || null, adminComment?.trim() || null, id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, message: "Pending correction request not found" });
    }
    return res.json({ success: true, message: "Correction review saved" });
  } catch (error) {
    console.error("Review correction error:", error);
    return res.status(500).json({ success: false, message: "Unable to save correction review" });
  }
};

export const resolveCorrection = async (req, res) => {
  const connection = await pool.getConnection();
  try {
    if (!["approve", "reject"].includes(req.params.action)) {
      return res.status(400).json({ success: false, message: "Action must be approve or reject" });
    }
    const status = req.params.action === "approve" ? "Approved" : "Rejected";
    await connection.beginTransaction();
    const [requests] = await connection.execute(
      `SELECT *, DATE_FORMAT(attendance_date, '%Y-%m-%d') AS attendanceDate FROM attendance_corrections WHERE id = ? AND status = 'Pending' FOR UPDATE`,
      [req.params.id]
    );
    if (!requests.length) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: "Pending correction request not found" });
    }

    const correction = requests[0];
    if (status === "Approved") {
      const [records] = await connection.execute(
        `SELECT DATE_FORMAT(check_in, '%H:%i') AS checkIn, DATE_FORMAT(check_out, '%H:%i') AS checkOut, status FROM attendance_records WHERE user_id = ? AND attendance_date = ? FOR UPDATE`,
        [correction.user_id, correction.attendance_date]
      );
      const existing = records[0] || {};
      const checkIn = correction.corrected_check_in || (correction.correction_type === "check-in" ? correction.requested_time : existing.checkIn);
      const checkOut = correction.corrected_check_out || (correction.correction_type === "check-out" ? correction.requested_time : existing.checkOut);
      const newStatus = correction.corrected_status || correction.requested_status || existing.status || "Present";
      await connection.execute(
        `INSERT INTO attendance_records (user_id, attendance_date, check_in, check_out, status) VALUES (?, ?, STR_TO_DATE(CONCAT(?, ' ', NULLIF(?, '')), '%Y-%m-%d %H:%i'), STR_TO_DATE(CONCAT(?, ' ', NULLIF(?, '')), '%Y-%m-%d %H:%i'), ?) ON DUPLICATE KEY UPDATE check_in = VALUES(check_in), check_out = VALUES(check_out), status = VALUES(status)`,
        [correction.user_id, correction.attendance_date, correction.attendance_date, checkIn || "", correction.attendance_date, checkOut || "", newStatus]
      );
      await syncAbsenceLeave(
        connection,
        correction.user_id,
        correction.attendanceDate,
        newStatus === "Absent"
      );
    }

    await connection.execute(
      `UPDATE attendance_corrections SET status = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?`,
      [status, req.user.id, correction.id]
    );
    await connection.commit();
    return res.json({ success: true, message: `Correction ${status.toLowerCase()}` });
  } catch (error) {
    await connection.rollback();
    console.error("Resolve correction error:", error);
    return res.status(500).json({ success: false, message: "Unable to resolve correction" });
  } finally {
    connection.release();
  }
};

export const updateAttendanceRecord = async (req, res) => {
  let connection;
  let transactionStarted = false;
  try {
    const { userId, date } = req.params;
    const { checkIn, checkOut, status, reason } = req.body;
    if (!isDate(date) || !allowedStatuses.includes(status) || !isTime(checkIn) || !isTime(checkOut)) {
      return res.status(400).json({ success: false, message: "Attendance date, times and status are invalid" });
    }
    const [users] = await pool.execute(`SELECT id FROM users WHERE id = ? AND role = 'employee'`, [userId]);
    if (!users.length) return res.status(404).json({ success: false, message: "Employee not found" });

    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;
    await connection.execute(
      `INSERT INTO attendance_records (user_id, attendance_date, check_in, check_out, status, note) VALUES (?, ?, STR_TO_DATE(CONCAT(?, ' ', NULLIF(?, '')), '%Y-%m-%d %H:%i'), STR_TO_DATE(CONCAT(?, ' ', NULLIF(?, '')), '%Y-%m-%d %H:%i'), ?, ?) ON DUPLICATE KEY UPDATE check_in = VALUES(check_in), check_out = VALUES(check_out), status = VALUES(status), note = VALUES(note)`,
      [userId, date, date, checkIn || "", date, checkOut || "", status, reason?.trim() || null]
    );
    await syncAbsenceLeave(
      connection,
      userId,
      date,
      status === "Absent"
    );
    await connection.commit();
    transactionStarted = false;
    return res.json({ success: true, message: "Attendance record updated" });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    console.error("Update attendance record error:", error);
    return res.status(500).json({ success: false, message: "Unable to update attendance" });
  } finally {
    connection?.release();
  }
};
export const markWorkFromHome = async (req, res) => {
  try {
    const userId = req.user.id;
    const [dateRows] = await pool.execute(
      `SELECT
        DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS attendanceDate,
        TIME(NOW()) >= '${ATTENDANCE_POLICY.absenceAfterTime}' AS isAfterCheckInCutoff`
    );
    if (dateRows[0].isAfterCheckInCutoff) {
      return res.status(403).json({
        success: false,
        message: "Work-from-home selection is closed at 10:45 AM",
      });
    }

    if (!(await isWorkday(dateRows[0].attendanceDate))) {
      return res.status(400).json({
        success: false,
        message: "Attendance cannot be recorded on a non-working day",
      });
    }

    const [existingRows] = await pool.execute(
      `
      SELECT
        id,
        check_in AS checkIn,
        check_out AS checkOut,
        status
      FROM attendance_records
      WHERE user_id = ?
        AND attendance_date = CURRENT_DATE()
      LIMIT 1
      `,
      [userId]
    );

    if (existingRows.length) {
      const existing = existingRows[0];

      if (existing.status === "WFH") {
        return res.status(409).json({
          success: false,
          message: "Work from home is already marked for today",
        });
      }

      if (existing.checkIn || existing.checkOut) {
        return res.status(409).json({
          success: false,
          message:
            "Work from home cannot be selected after attendance has started",
        });
      }

      return res.status(409).json({
        success: false,
        message:
          "Attendance already exists for today",
      });
    }

    await pool.execute(
      `
      INSERT INTO attendance_records (
        user_id,
        attendance_date,
        status,
        break_minutes,
        break_started_at
      )
      VALUES (
        ?,
        CURRENT_DATE(),
        'WFH',
        0,
        NULL
      )
      `,
      [userId]
    );

    return res.status(201).json({
      success: true,
      message: "Work from home marked successfully",
      status: "WFH",
    });
  } catch (error) {
    console.error("Mark WFH error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to mark work from home",
    });
  }
};