import pool from "../config/db.js";
import { isWorkday } from "./workCalendar.js";

const AUTOMATIC_UNPAID_LEAVE_REASON =
  "Automatically applied because attendance was marked Absent.";
const ABSENCE_RECONCILIATION_MAX_ATTEMPTS = 3;
const DEADLOCK_RETRY_DELAY_MS = 100;

const isDeadlockError = (error) =>
  error.code === "ER_LOCK_DEADLOCK" || error.errno === 1213;

const waitForDeadlockRetry = (attempt) =>
  new Promise((resolve) => {
    setTimeout(resolve, DEADLOCK_RETRY_DELAY_MS * attempt);
  });

const removeLegacyAbsenceDeduction = async (
  connection,
  userId,
  attendanceDate
) => {
  const [deductions] = await connection.execute(
    `
    SELECT
      leave_type_id AS leaveTypeId,
      leave_year AS leaveYear,
      days,
      leave_request_id AS leaveRequestId
    FROM attendance_leave_deductions
    WHERE user_id = ? AND attendance_date = ?
    FOR UPDATE
    `,
    [userId, attendanceDate]
  );

  if (!deductions.length) return;

  const deduction = deductions[0];
  await connection.execute(
    `
    UPDATE leave_balances
    SET used_days = GREATEST(0, used_days - ?)
    WHERE user_id = ? AND leave_type_id = ? AND leave_year = ?
    `,
    [
      deduction.days,
      userId,
      deduction.leaveTypeId,
      deduction.leaveYear,
    ]
  );

  if (deduction.leaveRequestId) {
    await connection.execute(
      `
      DELETE FROM leave_requests
      WHERE id = ? AND user_id = ? AND reason = ?
      `,
      [deduction.leaveRequestId, userId, AUTOMATIC_UNPAID_LEAVE_REASON]
    );
  }

  await connection.execute(
    `
    DELETE FROM attendance_leave_deductions
    WHERE user_id = ? AND attendance_date = ?
    `,
    [userId, attendanceDate]
  );
};

const removeAutomaticUnpaidLeave = async (
  connection,
  userId,
  attendanceDate
) => {
  await connection.execute(
    `
    DELETE FROM leave_requests
    WHERE user_id = ?
      AND from_date = ?
      AND to_date = ?
      AND reason = ?
    `,
    [
      userId,
      attendanceDate,
      attendanceDate,
      AUTOMATIC_UNPAID_LEAVE_REASON,
    ]
  );
};

const ensureUnpaidLeaveType = async (connection) => {
  const [leaveTypes] = await connection.execute(
    `
    SELECT id
    FROM leave_types
    WHERE (
        LOWER(TRIM(name)) = 'unpaid leave'
        OR UPPER(TRIM(code)) IN ('UL', 'UNPAID')
      )
    ORDER BY
      CASE WHEN LOWER(TRIM(name)) = 'unpaid leave' THEN 0 ELSE 1 END
    LIMIT 1
    `
  );

  if (leaveTypes.length) {
    const leaveTypeId = leaveTypes[0].id;
    await connection.execute(
      `
      UPDATE leave_types
      SET is_active = 1, is_paid = 0
      WHERE id = ?
      `,
      [leaveTypeId]
    );
    return leaveTypeId;
  }

  try {
    const [result] = await connection.execute(
      `
      INSERT INTO leave_types (
        name,
        code,
        annual_allocation,
        is_paid,
        carry_forward,
        carry_forward_limit,
        max_consecutive_days,
        minimum_notice_days,
        is_active
      )
      VALUES ('Unpaid Leave', 'UL', 0, 0, 0, 0, 0, 0, 1)
      `
    );
    return result.insertId;
  } catch (error) {
    if (error.code !== "ER_DUP_ENTRY") throw error;

    const [racedLeaveTypes] = await connection.execute(
      `
      SELECT id
      FROM leave_types
      WHERE LOWER(TRIM(name)) = 'unpaid leave'
         OR UPPER(TRIM(code)) IN ('UL', 'UNPAID')
      ORDER BY
        CASE WHEN LOWER(TRIM(name)) = 'unpaid leave' THEN 0 ELSE 1 END
      LIMIT 1
      `
    );
    if (!racedLeaveTypes.length) throw error;

    const leaveTypeId = racedLeaveTypes[0].id;
    await connection.execute(
      `
      UPDATE leave_types
      SET is_active = 1, is_paid = 0
      WHERE id = ?
      `,
      [leaveTypeId]
    );
    return leaveTypeId;
  }
};

const createAutomaticUnpaidLeave = async (
  connection,
  userId,
  leaveTypeId,
  attendanceDate
) => {
  await connection.execute(
    `
    INSERT INTO leave_requests (
      user_id,
      leave_type_id,
      from_date,
      to_date,
      days,
      reason,
      status
    )
    VALUES (?, ?, ?, ?, 1, ?, 'Approved')
    `,
    [
      userId,
      leaveTypeId,
      attendanceDate,
      attendanceDate,
      AUTOMATIC_UNPAID_LEAVE_REASON,
    ]
  );
};

export const syncAbsenceLeave = async (
  connection,
  userId,
  attendanceDate,
  isAbsent
) => {
  await connection.execute(
    `
    SELECT id
    FROM attendance_records
    WHERE user_id = ? AND attendance_date = ?
    FOR UPDATE
    `,
    [userId, attendanceDate]
  );
  await removeLegacyAbsenceDeduction(connection, userId, attendanceDate);

  if (!isAbsent) {
    await removeAutomaticUnpaidLeave(connection, userId, attendanceDate);
    return;
  }

  const [existingLeaves] = await connection.execute(
    `
    SELECT status
    FROM leave_requests
    WHERE user_id = ?
      AND from_date <= ?
      AND to_date >= ?
      AND status IN ('Pending', 'Approved')
      AND (reason IS NULL OR reason <> ?)
    ORDER BY CASE WHEN status = 'Approved' THEN 0 ELSE 1 END
    LIMIT 1
    `,
    [
      userId,
      attendanceDate,
      attendanceDate,
      AUTOMATIC_UNPAID_LEAVE_REASON,
    ]
  );

  if (existingLeaves.length) {
    if (existingLeaves[0].status === "Approved") {
      await connection.execute(
        `
        UPDATE attendance_records
        SET status = 'Leave'
        WHERE user_id = ?
          AND attendance_date = ?
          AND status = 'Absent'
          AND check_in IS NULL
        `,
        [userId, attendanceDate]
      );
    }

    await removeAutomaticUnpaidLeave(connection, userId, attendanceDate);
    return;
  }

  const [automaticLeaves] = await connection.execute(
    `
    SELECT id
    FROM leave_requests
    WHERE user_id = ?
      AND from_date = ?
      AND to_date = ?
      AND reason = ?
    LIMIT 1
    `,
    [
      userId,
      attendanceDate,
      attendanceDate,
      AUTOMATIC_UNPAID_LEAVE_REASON,
    ]
  );

  if (automaticLeaves.length) return;

  const leaveTypeId = await ensureUnpaidLeaveType(connection);
  await createAutomaticUnpaidLeave(
    connection,
    userId,
    leaveTypeId,
    attendanceDate
  );
};

export const reconcileAbsentAttendance = async (
  connection,
  { year, userId } = {}
) => {
  let query = `
    SELECT
      a.user_id AS userId,
      DATE_FORMAT(attendance_date, '%Y-%m-%d') AS attendanceDate
    FROM attendance_records a
    INNER JOIN users u ON u.id = a.user_id
    WHERE a.status = 'Absent'
      AND a.check_in IS NULL
      AND u.is_active = TRUE
  `;
  const params = [];

  if (year) {
    query += " AND YEAR(a.attendance_date) = ?";
    params.push(year);
  }

  if (userId) {
    query += " AND a.user_id = ?";
    params.push(userId);
  }

  query += " ORDER BY a.user_id ASC, a.attendance_date ASC";
  query += " FOR UPDATE";
  const [absences] = await connection.execute(query, params);

  for (const absence of absences) {
    await syncAbsenceLeave(
      connection,
      absence.userId,
      absence.attendanceDate,
      true
    );
  }
};

export const ensureAbsentAttendanceForDate = async (attendanceDate) => {
  const connection = await pool.getConnection();
  try {
    if (!(await isWorkday(attendanceDate, connection))) return;

    await connection.beginTransaction();
    await connection.execute(
      `
      INSERT IGNORE INTO attendance_records (
        user_id,
        attendance_date,
        status,
        break_minutes
      )
      SELECT
        u.id,
        ?,
        'Absent',
        0
      FROM users u
      WHERE u.role = 'employee'
        AND u.is_active = TRUE
        AND NOT EXISTS (
          SELECT 1
          FROM attendance_records a
          WHERE a.user_id = u.id
            AND a.attendance_date = ?
        )
      `,
      [attendanceDate, attendanceDate]
    );
    await connection.commit();

    const [absences] = await connection.execute(
      `
      SELECT
        a.user_id AS userId,
        DATE_FORMAT(a.attendance_date, '%Y-%m-%d') AS attendanceDate
      FROM attendance_records a
      INNER JOIN users u ON u.id = a.user_id
      WHERE a.attendance_date = ?
        AND a.status = 'Absent'
        AND a.check_in IS NULL
        AND u.role = 'employee'
        AND u.is_active = TRUE
      ORDER BY a.user_id ASC
      `,
      [attendanceDate]
    );

    for (const absence of absences) {
      for (
        let attempt = 1;
        attempt <= ABSENCE_RECONCILIATION_MAX_ATTEMPTS;
        attempt += 1
      ) {
        await connection.beginTransaction();
        try {
          await syncAbsenceLeave(
            connection,
            absence.userId,
            absence.attendanceDate,
            true
          );
          await connection.commit();
          break;
        } catch (error) {
          await connection.rollback();

          if (
            !isDeadlockError(error) ||
            attempt === ABSENCE_RECONCILIATION_MAX_ATTEMPTS
          ) {
            console.error(
              `Unable to reconcile absence for employee ${absence.userId} on ${absence.attendanceDate} after ${attempt} attempt(s):`,
              error
            );
            break;
          }

          await waitForDeadlockRetry(attempt);
        }
      }
    }
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};
