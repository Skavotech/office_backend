
import pool from "./db.js";

export const ensureAttendanceSchema = async () => {
  // --------------------------------------------------
  // 1. Attendance Work Calendar
  // --------------------------------------------------
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS attendance_work_calendar (
      id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
      saturday_is_off BOOLEAN NOT NULL DEFAULT FALSE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.execute(`
    INSERT IGNORE INTO attendance_work_calendar (id, saturday_is_off)
    VALUES (1, FALSE)
  `);

  // --------------------------------------------------
  // 2. Attendance Records
  // --------------------------------------------------
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS attendance_records (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      user_id BIGINT NOT NULL,
      attendance_date DATE NOT NULL,
      check_in DATETIME NULL,
      check_out DATETIME NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Present',
      break_started_at DATETIME NULL,
      break_minutes INT NOT NULL DEFAULT 0,
      note TEXT NULL,

      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

      UNIQUE KEY unique_attendance_user_date (user_id, attendance_date),
      KEY attendance_date_idx (attendance_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // --------------------------------------------------
  // 3. Attendance Corrections
  // --------------------------------------------------
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS attendance_corrections (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      user_id BIGINT NOT NULL,
      attendance_date DATE NOT NULL,
      correction_type VARCHAR(20) NOT NULL,
      requested_time TIME NULL,
      requested_status VARCHAR(20) NULL,
      reason TEXT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Pending',

      corrected_check_in TIME NULL,
      corrected_check_out TIME NULL,
      corrected_status VARCHAR(20) NULL,

      admin_comment TEXT NULL,
      reviewed_by BIGINT NULL,
      reviewed_at DATETIME NULL,

      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

      KEY correction_status_idx (status),
      KEY correction_user_date_idx (user_id, attendance_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // --------------------------------------------------
  // 4. Attendance Leave Deductions
  // --------------------------------------------------
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS attendance_leave_deductions (
      user_id BIGINT NOT NULL,
      attendance_date DATE NOT NULL,
      leave_type_id BIGINT NOT NULL,
      leave_year INT NOT NULL,
      days DECIMAL(5, 2) NOT NULL DEFAULT 1,
      leave_request_id BIGINT NULL,

      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

      PRIMARY KEY (user_id, attendance_date),
      KEY attendance_leave_balance_idx (
        user_id,
        leave_type_id,
        leave_year
      )
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // --------------------------------------------------
  // 5. Ensure leave_request_id Column Exists
  // --------------------------------------------------
  const [deductionColumns] = await pool.execute(`
    SELECT COLUMN_NAME
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'attendance_leave_deductions'
      AND COLUMN_NAME = 'leave_request_id'
  `);

  if (!deductionColumns.length) {
    await pool.execute(`
      ALTER TABLE attendance_leave_deductions
      ADD COLUMN leave_request_id BIGINT NULL
    `);
  }

  // --------------------------------------------------
  // 6. Attendance Location Columns
  // --------------------------------------------------
  const attendanceLocationColumns = [
    ["check_in_latitude", "DECIMAL(10, 7) NULL"],
    ["check_in_longitude", "DECIMAL(10, 7) NULL"],
    ["check_in_accuracy_meters", "DECIMAL(8, 2) NULL"],
    ["check_in_distance_meters", "DECIMAL(10, 2) NULL"],
    ["check_in_location_status", "VARCHAR(30) NULL"],
  ];

  for (const [column, definition] of attendanceLocationColumns) {
    const [existingColumn] = await pool.execute(
      `
      SELECT COLUMN_NAME
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'attendance_records'
        AND COLUMN_NAME = ?
      `,
      [column]
    );

    if (!existingColumn.length) {
      await pool.execute(
        `ALTER TABLE attendance_records ADD COLUMN ${column} ${definition}`
      );
    }
  }

  // --------------------------------------------------
  // 7. Update Existing Timestamp Columns
  // --------------------------------------------------
  // CREATE TABLE IF NOT EXISTS does not modify existing tables.
  // Keep timestamp defaults compatible with older MySQL versions.

  await pool.execute(`
    ALTER TABLE attendance_records
      MODIFY created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      MODIFY updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP
  `);

  await pool.execute(`
    ALTER TABLE attendance_corrections
      MODIFY created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      MODIFY updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP
  `);

  await pool.execute(`
    ALTER TABLE attendance_leave_deductions
      MODIFY created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  `);

  console.log("Attendance schema initialized successfully.");
};
