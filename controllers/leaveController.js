import pool from "../config/db.js";
import {
  reconcileAbsentAttendance,
  syncAbsenceLeave,
} from "../services/absenceLeaveService.js";

const ALLOWED_STATUSES = [
  "Pending",
  "Approved",
  "Rejected",
  "Cancelled",
];

/*
|--------------------------------------------------------------------------
| Helpers
|--------------------------------------------------------------------------
*/

const calculateDays = (fromDate, toDate) => {
  const from = new Date(`${fromDate}T00:00:00`);
  const to = new Date(`${toDate}T00:00:00`);

  if (
    Number.isNaN(from.getTime()) ||
    Number.isNaN(to.getTime())
  ) {
    return 0;
  }

  if (to < from) {
    return 0;
  }

  return (
    Math.floor(
      (to.getTime() - from.getTime()) /
        (1000 * 60 * 60 * 24)
    ) + 1
  );
};

const formatDate = (date) => {
  if (!date) {
    return null;
  }

  const value = new Date(date);

  return value.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

const formatDateKey = (date) => {
  if (!date) return null;
  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}/.test(date)) {
    return date.slice(0, 10);
  }

  const value = new Date(date);
  if (Number.isNaN(value.getTime())) return null;

  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
};

const formatLeaveRequest = (row) => ({
  id: row.id,

  employeeId:
    row.userId !== undefined
      ? row.userId
      : row.user_id,

  employee:
    row.employee ||
    row.employeeName ||
    "",

  email:
    row.email || "",

  department:
    row.department || "",

  designation:
    row.designation || "",

  leaveType:
    row.leaveType,

  fromDate:
    formatDate(row.fromDate),

  toDate:
    formatDate(row.toDate),

  days:
    Number(row.days),

  reason:
    row.reason,

  appliedOn:
    formatDate(row.appliedOn),

  status:
    row.status,

  rejectionReason:
    row.rejectionReason || "",

  reviewedBy:
    row.reviewedBy || null,

  reviewedAt:
    row.reviewedAt
      ? formatDate(row.reviewedAt)
      : null,
});


/*
|--------------------------------------------------------------------------
| Get Leave Types
|--------------------------------------------------------------------------
|
| Employee + Admin
|
*/

export const getLeaveTypes = async (
  req,
  res
) => {
  try {
    const [rows] =
      await pool.execute(
        `
        SELECT
          id,
          name,
          code,
          annual_allocation AS annualAllocation,
          is_paid AS isPaid,
          carry_forward AS carryForward,
          carry_forward_limit AS carryForwardLimit,
          max_consecutive_days AS maxConsecutiveDays,
          minimum_notice_days AS minimumNoticeDays,
          is_active AS isActive
        FROM leave_types
        WHERE is_active = 1
        ORDER BY id ASC
        `
      );

    return res.json({
      success: true,
      leaveTypes: rows,
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      success: false,
      message:
        "Unable to load leave types",
    });
  }
};


/*
|--------------------------------------------------------------------------
| Ensure User Leave Balances
|--------------------------------------------------------------------------
*/

const ensureLeaveBalances = async (
  connection,
  userId,
  year
) => {
  await connection.execute(
    `
    INSERT INTO leave_balances (
      user_id,
      leave_type_id,
      allocated_days,
      used_days,
      leave_year
    )
    SELECT
      ?,
      id,
      annual_allocation,
      0,
      ?
    FROM leave_types
    WHERE is_active = 1
      AND NOT EXISTS (
        SELECT 1
        FROM leave_balances lb
        WHERE lb.user_id = ?
          AND lb.leave_type_id = leave_types.id
          AND lb.leave_year = ?
      )
    `,
    [
      userId,
      year,
      userId,
      year,
    ]
  );

  if (year >= new Date().getFullYear()) {
    await connection.execute(
      `
      UPDATE leave_balances lb
      INNER JOIN leave_types lt
        ON lt.id = lb.leave_type_id
      SET lb.allocated_days = lt.annual_allocation
      WHERE lb.user_id = ?
        AND lb.leave_year = ?
        AND lt.is_active = 1
      `,
      [userId, year]
    );
  }
};


/*
|--------------------------------------------------------------------------
| Get My Leave
|--------------------------------------------------------------------------
|
| EMPLOYEE
|
| Existing endpoint:
| GET /api/leaves/mine
|
*/

export const getMyLeave = async (
  req,
  res
) => {
  try {
    const userId =
      req.user.id;

    const year =
      Number(req.query.year) ||
      new Date().getFullYear();

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await reconcileAbsentAttendance(connection, { year, userId });
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    await ensureLeaveBalances(
      pool,
      userId,
      year
    );

    const [requests] =
      await pool.execute(
        `
        SELECT
          lr.id,
          lr.user_id AS userId,

          lt.name AS leaveType,

          lr.from_date AS fromDate,
          lr.to_date AS toDate,

          lr.days,
          lr.reason,

          lr.applied_on AS appliedOn,

          lr.status,

          lr.rejection_reason AS rejectionReason,

          lr.reviewed_by AS reviewedBy,
          lr.reviewed_at AS reviewedAt

        FROM leave_requests lr

        INNER JOIN leave_types lt
          ON lt.id = lr.leave_type_id

        WHERE lr.user_id = ?

        ORDER BY
          lr.applied_on DESC,
          lr.id DESC
        `,
        [userId]
      );

    const [balances] =
      await pool.execute(
        `
        SELECT
          lt.id AS leaveTypeId,

          lt.name AS leaveType,

          lb.allocated_days AS allocated,

          lb.used_days AS used,

          (
            lb.allocated_days -
            lb.used_days
          ) AS remaining

        FROM leave_balances lb

        INNER JOIN leave_types lt
          ON lt.id = lb.leave_type_id

        WHERE lb.user_id = ?
          AND lb.leave_year = ?
          AND lt.is_active = 1

        ORDER BY lt.id ASC
        `,
        [
          userId,
          year,
        ]
      );

    const total =
      balances.reduce(
        (sum, item) =>
          sum +
          Number(
            item.allocated || 0
          ),
        0
      );

    const used =
      balances.reduce(
        (sum, item) =>
          sum +
          Number(
            item.used || 0
          ),
        0
      );

    const remaining =
      balances.reduce(
        (sum, item) =>
          sum +
          Number(
            item.remaining || 0
          ),
        0
      );

    const pending =
      requests.filter(
        (item) =>
          item.status === "Pending"
      ).length;

    return res.json({
      success: true,

      year,

      requests:
        requests.map(
          formatLeaveRequest
        ),

      balances:
        balances.map(
          (item) => ({
            leaveTypeId:
              item.leaveTypeId,

            leaveType:
              item.leaveType,

            allocated:
              Number(
                item.allocated
              ),

            used:
              Number(
                item.used
              ),

            remaining:
              Number(
                item.remaining
              ),
          })
        ),

      summary: {
        total,
        used,
        remaining,
        pending,
      },
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      success: false,
      message:
        "Unable to load leave information",
    });
  }
};


/*
|--------------------------------------------------------------------------
| Apply Leave
|--------------------------------------------------------------------------
|
| EMPLOYEE
|
| POST /api/leaves
|
*/

export const applyLeave = async (
  req,
  res
) => {
  const connection =
    await pool.getConnection();

  try {
    const userId =
      req.user.id;

    const {
      leaveType,
      fromDate,
      toDate,
      reason,
    } = req.body;

    if (
      typeof leaveType !== "string" ||
      !leaveType.trim() ||
      !fromDate ||
      !toDate ||
      !reason?.trim()
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Leave type, dates and reason are required",
      });
    }

    const days =
      calculateDays(
        fromDate,
        toDate
      );

    if (days <= 0) {
      return res.status(400).json({
        success: false,
        message:
          "To date must be greater than or equal to from date",
      });
    }

    const year =
      new Date(
        `${fromDate}T00:00:00`
      ).getFullYear();

    await connection.beginTransaction();

    /*
    |--------------------------------------------------------------------------
    | Leave Type
    |--------------------------------------------------------------------------
    */

    const [typeRows] =
      await connection.execute(
        `
        SELECT
          id,
          name,
          is_paid AS isPaid
        FROM leave_types
        WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))
          AND is_active = 1
        LIMIT 1
        `,
        [leaveType]
      );

    if (!typeRows.length) {
      await connection.rollback();

      return res.status(400).json({
        success: false,
        message:
          "Leave type is not available",
      });
    }

    const leaveTypeRow =
      typeRows[0];
    const normalizedLeaveType = leaveTypeRow.name;

    /*
    |--------------------------------------------------------------------------
    | Overlapping Leave
    |--------------------------------------------------------------------------
    */

    const [overlapRows] =
      await connection.execute(
        `
        SELECT id
        FROM leave_requests
        WHERE user_id = ?
          AND status IN (
            'Pending',
            'Approved'
          )
          AND from_date <= ?
          AND to_date >= ?
        LIMIT 1
        `,
        [
          userId,
          toDate,
          fromDate,
        ]
      );

    if (overlapRows.length) {
      await connection.rollback();

      return res.status(409).json({
        success: false,
        message:
          "You already have a leave request for one or more selected dates",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Ensure Balance
    |--------------------------------------------------------------------------
    */

    await ensureLeaveBalances(
      connection,
      userId,
      year
    );

    /*
    |--------------------------------------------------------------------------
    | Check Balance
    |--------------------------------------------------------------------------
    */

    const [balanceRows] =
      await connection.execute(
        `
        SELECT
          allocated_days,
          used_days
        FROM leave_balances
        WHERE user_id = ?
          AND leave_type_id = ?
          AND leave_year = ?
        FOR UPDATE
        `,
        [
          userId,
          leaveTypeRow.id,
          year,
        ]
      );

    if (!balanceRows.length) {
      await connection.rollback();

      return res.status(400).json({
        success: false,
        message:
          "Leave balance is not configured",
      });
    }

    const balance =
      balanceRows[0];

    const available =
      Number(
        balance.allocated_days
      ) -
      Number(
        balance.used_days
      );

    /*
    |--------------------------------------------------------------------------
    | Unpaid Leave
    |--------------------------------------------------------------------------
    */

    if (
      Number(leaveTypeRow.isPaid) !== 0 &&
      days > available
    ) {
      await connection.rollback();

      return res.status(400).json({
        success: false,
        message:
          `Insufficient ${normalizedLeaveType} balance. Available: ${available} day(s)`,
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Create Request
    |--------------------------------------------------------------------------
    */

    const [result] =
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
        VALUES (
          ?,
          ?,
          ?,
          ?,
          ?,
          ?,
          'Pending'
        )
        `,
        [
          userId,
          leaveTypeRow.id,
          fromDate,
          toDate,
          days,
          reason.trim(),
        ]
      );

    await connection.commit();

    return res.status(201).json({
      success: true,

      message:
        "Leave request submitted successfully",

      request: {
        id:
          result.insertId,

        leaveType: normalizedLeaveType,

        fromDate,

        toDate,

        days,

        reason:
          reason.trim(),

        status:
          "Pending",
      },
    });
  } catch (error) {
    await connection.rollback();

    console.error(error);

    return res.status(500).json({
      success: false,
      message:
        "Unable to submit leave request",
    });
  } finally {
    connection.release();
  }
};


/*
|--------------------------------------------------------------------------
| Cancel My Leave
|--------------------------------------------------------------------------
|
| EMPLOYEE
|
| PATCH /api/leaves/:id/cancel
|
*/

export const cancelMyLeave = async (
  req,
  res
) => {
  try {
    const userId =
      req.user.id;

    const leaveId =
      req.params.id;

    const [rows] =
      await pool.execute(
        `
        SELECT
          id,
          status
        FROM leave_requests
        WHERE id = ?
          AND user_id = ?
        LIMIT 1
        `,
        [
          leaveId,
          userId,
        ]
      );

    if (!rows.length) {
      return res.status(404).json({
        success: false,
        message:
          "Leave request not found",
      });
    }

    if (
      rows[0].status !==
      "Pending"
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Only pending leave requests can be cancelled",
      });
    }

    await pool.execute(
      `
      UPDATE leave_requests
      SET status = 'Cancelled'
      WHERE id = ?
        AND user_id = ?
        AND status = 'Pending'
      `,
      [
        leaveId,
        userId,
      ]
    );

    return res.json({
      success: true,
      message:
        "Leave request cancelled successfully",
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      success: false,
      message:
        "Unable to cancel leave request",
    });
  }
};


/*
|--------------------------------------------------------------------------
| Review Leave
|--------------------------------------------------------------------------
|
| MANAGER / HR / ADMIN
|
| PATCH /api/leaves/:id/review
|
| body:
| {
|   "action": "approve"
| }
|
| OR
|
| {
|   "action": "reject",
|   "rejectionReason": "..."
| }
|
*/

export const reviewLeave = async (
  req,
  res
) => {
  const connection =
    await pool.getConnection();

  try {
    const reviewerId =
      req.user.id;

    const leaveId =
      req.params.id;

    const {
      action,
      rejectionReason,
    } = req.body;

    if (
      ![
        "approve",
        "reject",
      ].includes(action)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid review action",
      });
    }

    if (
      action === "reject" &&
      !rejectionReason?.trim()
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Rejection reason is required",
      });
    }

    await connection.beginTransaction();

    const [rows] =
      await connection.execute(
        `
        SELECT
          lr.*,

          lt.name AS leaveType,

          lt.is_paid AS isPaid

        FROM leave_requests lr

        INNER JOIN leave_types lt
          ON lt.id =
             lr.leave_type_id

        WHERE lr.id = ?

        FOR UPDATE
        `,
        [leaveId]
      );

    if (!rows.length) {
      await connection.rollback();

      return res.status(404).json({
        success: false,
        message:
          "Leave request not found",
      });
    }

    const leave =
      rows[0];

    if (
      leave.status !==
      "Pending"
    ) {
      await connection.rollback();

      return res.status(400).json({
        success: false,
        message:
          "This leave request has already been processed",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Reject
    |--------------------------------------------------------------------------
    */

    if (
      action === "reject"
    ) {
      await connection.execute(
        `
        UPDATE leave_requests

        SET
          status = 'Rejected',
          reviewed_by = ?,
          reviewed_at = NOW(),
          rejection_reason = ?

        WHERE id = ?
        `,
        [
          reviewerId,
          rejectionReason.trim(),
          leaveId,
        ]
      );

      await connection.commit();

      return res.json({
        success: true,
        message:
          "Leave request rejected",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Approve
    |--------------------------------------------------------------------------
    */

    const year =
      new Date(
        leave.from_date
      ).getFullYear();

    if (Number(leave.isPaid) !== 0) {
      const [balanceRows] =
        await connection.execute(
          `
          SELECT
            allocated_days,
            used_days

          FROM leave_balances

          WHERE user_id = ?
            AND leave_type_id = ?
            AND leave_year = ?

          FOR UPDATE
          `,
          [
            leave.user_id,
            leave.leave_type_id,
            year,
          ]
        );

      if (!balanceRows.length) {
        await connection.rollback();

        return res.status(400).json({
          success: false,
          message:
            "Leave balance not found",
        });
      }

      const available =
        Number(
          balanceRows[0]
            .allocated_days
        ) -
        Number(
          balanceRows[0]
            .used_days
        );

      if (
        Number(leave.days) >
        available
      ) {
        await connection.rollback();

        return res.status(400).json({
          success: false,
          message:
            "Insufficient leave balance for approval",
        });
      }

      await connection.execute(
        `
        UPDATE leave_balances

        SET
          used_days =
            used_days + ?

        WHERE user_id = ?
          AND leave_type_id = ?
          AND leave_year = ?
        `,
        [
          leave.days,
          leave.user_id,
          leave.leave_type_id,
          year,
        ]
      );
    }

    /*
    |--------------------------------------------------------------------------
    | Update Request
    |--------------------------------------------------------------------------
    */

    await connection.execute(
      `
      UPDATE leave_requests

      SET
        status = 'Approved',
        reviewed_by = ?,
        reviewed_at = NOW(),
        rejection_reason = NULL

      WHERE id = ?
      `,
      [
        reviewerId,
        leaveId,
      ]
    );

    const [affectedAbsences] = await connection.execute(
      `
      SELECT DATE_FORMAT(attendance_date, '%Y-%m-%d') AS attendanceDate
      FROM attendance_records
      WHERE user_id = ?
        AND attendance_date BETWEEN ? AND ?
        AND status = 'Absent'
        AND check_in IS NULL
      FOR UPDATE
      `,
      [leave.user_id, leave.from_date, leave.to_date]
    );

    if (affectedAbsences.length) {
      await connection.execute(
        `
        UPDATE attendance_records
        SET status = 'Leave'
        WHERE user_id = ?
          AND attendance_date BETWEEN ? AND ?
          AND status = 'Absent'
          AND check_in IS NULL
        `,
        [leave.user_id, leave.from_date, leave.to_date]
      );

      for (const absence of affectedAbsences) {
        await syncAbsenceLeave(
          connection,
          leave.user_id,
          absence.attendanceDate,
          false
        );
      }
    }

    await connection.commit();

    return res.json({
      success: true,
      message:
        "Leave request approved",
    });
  } catch (error) {
    await connection.rollback();

    console.error(error);

    return res.status(500).json({
      success: false,
      message:
        "Unable to review leave request",
    });
  } finally {
    connection.release();
  }
};


/*
|--------------------------------------------------------------------------
| ADMIN
| Get All Leave Requests
|--------------------------------------------------------------------------
|
| GET /api/leaves
|
| Query:
| ?year=2026
| ?status=Pending
| ?department=Development
| ?search=Rahul
|
*/

export const getAllLeaves = async (
  req,
  res
) => {
  try {
    const {
      year,
      status,
      department,
      search,
    } = req.query;

    const selectedYear =
      Number(year) ||
      new Date().getFullYear();

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await reconcileAbsentAttendance(connection, {
        year: selectedYear,
      });
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    let query = `
      SELECT
        lr.id,

        lr.user_id AS userId,

        lr.from_date AS fromDate,
        lr.to_date AS toDate,

        lr.days,

        lr.reason,

        lr.applied_on AS appliedOn,

        lr.status,

        lr.rejection_reason
          AS rejectionReason,

        lr.reviewed_by
          AS reviewedBy,

        lr.reviewed_at
          AS reviewedAt,

        lt.name
          AS leaveType,

        u.name
          AS employee,

        u.email
          AS email,

        u.department
          AS department,

        u.designation
          AS designation

      FROM leave_requests lr

      INNER JOIN leave_types lt
        ON lt.id =
           lr.leave_type_id

      INNER JOIN users u
        ON u.id =
           lr.user_id

      WHERE
        YEAR(lr.from_date) = ?
    `;

    const params = [
      selectedYear,
    ];

    /*
    |--------------------------------------------------------------------------
    | Status filter
    |--------------------------------------------------------------------------
    */

    if (
      status &&
      ALLOWED_STATUSES.includes(
        status
      )
    ) {
      query += `
        AND lr.status = ?
      `;

      params.push(status);
    }

    /*
    |--------------------------------------------------------------------------
    | Department filter
    |--------------------------------------------------------------------------
    */

    if (
      department &&
      department !== "ALL"
    ) {
      query += `
        AND u.department = ?
      `;

      params.push(
        department
      );
    }

    /*
    |--------------------------------------------------------------------------
    | Search
    |--------------------------------------------------------------------------
    */

    if (
      search &&
      search.trim()
    ) {
      query += `
        AND (
          u.name LIKE ?
          OR u.email LIKE ?
          OR lt.name LIKE ?
        )
      `;

      const searchValue =
        `%${search.trim()}%`;

      params.push(
        searchValue,
        searchValue,
        searchValue
      );
    }

    query += `
      ORDER BY
        lr.applied_on DESC,
        lr.id DESC
    `;

    const [rows] =
      await pool.execute(
        query,
        params
      );

    return res.json({
      success: true,

      year:
        selectedYear,

      total:
        rows.length,

      requests:
        rows.map(
          formatLeaveRequest
        ),
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      success: false,
      message:
        "Unable to load leave requests",
    });
  }
};


/*
|--------------------------------------------------------------------------
| ADMIN
| Get Single Leave Request
|--------------------------------------------------------------------------
|
| GET /api/leaves/:id
|
*/

export const getLeaveById = async (
  req,
  res
) => {
  try {
    const leaveId =
      req.params.id;

    const [rows] =
      await pool.execute(
        `
        SELECT
          lr.id,

          lr.user_id AS userId,

          lr.from_date AS fromDate,
          lr.to_date AS toDate,

          lr.days,

          lr.reason,

          lr.applied_on AS appliedOn,

          lr.status,

          lr.rejection_reason
            AS rejectionReason,

          lr.reviewed_by
            AS reviewedBy,

          lr.reviewed_at
            AS reviewedAt,

          lt.name
            AS leaveType,

          lt.is_paid
            AS isPaid,

          u.name
            AS employee,

          u.email
            AS email,

          u.department
            AS department,

          u.designation
            AS designation

        FROM leave_requests lr

        INNER JOIN leave_types lt
          ON lt.id =
             lr.leave_type_id

        INNER JOIN users u
          ON u.id =
             lr.user_id

        WHERE lr.id = ?

        LIMIT 1
        `,
        [leaveId]
      );

    if (!rows.length) {
      return res.status(404).json({
        success: false,
        message:
          "Leave request not found",
      });
    }

    return res.json({
      success: true,

      request:
        formatLeaveRequest(
          rows[0]
        ),
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      success: false,
      message:
        "Unable to load leave request",
    });
  }
};


/*
|--------------------------------------------------------------------------
| ADMIN
| Leave Calendar
|--------------------------------------------------------------------------
|
| GET /api/leaves/calendar
|
| Query:
| ?year=2026
| ?month=9
|
*/

export const getLeaveCalendar = async (
  req,
  res
) => {
  try {
    const year =
      Number(req.query.year) ||
      new Date().getFullYear();

    const month =
      Number(req.query.month);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await reconcileAbsentAttendance(connection, { year });
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    let query = `
      SELECT
        lr.id,

        lr.user_id AS userId,

        lr.from_date AS fromDate,
        lr.to_date AS toDate,

        lr.days,

        lr.status,

        lr.reason,

        lt.name AS leaveType,

        u.name AS employee,

        u.department AS department,

        u.designation AS designation

      FROM leave_requests lr

      INNER JOIN leave_types lt
        ON lt.id =
           lr.leave_type_id

      INNER JOIN users u
        ON u.id =
           lr.user_id

      WHERE
        lr.status = 'Approved'

        AND lr.from_date <= ?
        AND lr.to_date >= ?
    `;

    const params = [
      `${year}-12-31`,
      `${year}-01-01`,
    ];

    if (
      month >= 1 &&
      month <= 12
    ) {
      const monthStart =
        `${year}-${String(month).padStart(2, "0")}-01`;
      const monthEnd =
        new Date(year, month, 0)
          .toISOString()
          .slice(0, 10);
      query += `
        AND lr.from_date <= ?
        AND lr.to_date >= ?
      `;

      params.push(monthEnd, monthStart);
    }

    query += `
      ORDER BY
        lr.from_date ASC,
        u.name ASC
    `;

    const [rows] =
      await pool.execute(
        query,
        params
      );

    return res.json({
      success: true,

      year,

      month:
        month || null,

      leaves:
        rows.map(
          (row) => ({
            id: row.id,

            employeeId:
              row.userId,

            employee:
              row.employee,

            department:
              row.department,

            designation:
              row.designation,

            leaveType:
              row.leaveType,

            fromDate:
              formatDate(
                row.fromDate
              ),

            fromDateKey:
              formatDateKey(row.fromDate),

            toDate:
              formatDate(
                row.toDate
              ),

            toDateKey:
              formatDateKey(row.toDate),

            days:
              Number(row.days),

            status:
              row.status,

            reason:
              row.reason,
          })
        ),
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      success: false,
      message:
        "Unable to load leave calendar",
    });
  }
};


/*
|--------------------------------------------------------------------------
| ADMIN
| Employee Leave History
|--------------------------------------------------------------------------
|
| GET /api/leaves/history/:employeeId
|
*/

export const getEmployeeLeaveHistory =
  async (
    req,
    res
  ) => {
    try {
      const employeeId =
        req.params.employeeId;

      const year =
        Number(req.query.year);

      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        await reconcileAbsentAttendance(connection, {
          year: year || undefined,
          userId: employeeId,
        });
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }

      let query = `
        SELECT
          lr.id,

          lr.user_id AS userId,

          lr.from_date AS fromDate,
          lr.to_date AS toDate,

          lr.days,

          lr.reason,

          lr.applied_on AS appliedOn,

          lr.status,

          lr.rejection_reason
            AS rejectionReason,

          lt.name
            AS leaveType

        FROM leave_requests lr

        INNER JOIN leave_types lt
          ON lt.id =
             lr.leave_type_id

        WHERE
          lr.user_id = ?
      `;

      const params = [
        employeeId,
      ];

      if (year) {
        query += `
          AND YEAR(lr.from_date) = ?
        `;

        params.push(year);
      }

      query += `
        ORDER BY
          lr.from_date DESC,
          lr.id DESC
      `;

      const [rows] =
        await pool.execute(
          query,
          params
        );

      return res.json({
        success: true,

        employeeId,

        year:
          year || null,

        requests:
          rows.map(
            formatLeaveRequest
          ),
      });
    } catch (error) {
      console.error(error);

      return res.status(500).json({
        success: false,
        message:
          "Unable to load employee leave history",
      });
    }
  };


/*
|--------------------------------------------------------------------------
| ADMIN
| Employee Leave Balance
|--------------------------------------------------------------------------
|
| GET /api/leaves/balance/:employeeId
|
*/

export const getEmployeeLeaveBalance =
  async (
    req,
    res
  ) => {
    try {
      const employeeId =
        req.params.employeeId;

      const year =
        Number(req.query.year) ||
        new Date().getFullYear();

      await ensureLeaveBalances(
        pool,
        employeeId,
        year
      );

      const [rows] =
        await pool.execute(
          `
          SELECT

            lt.id
              AS leaveTypeId,

            lt.name
              AS leaveType,

            lt.annual_allocation
              AS annualAllocation,

            lb.allocated_days
              AS allocated,

            lb.used_days
              AS used,

            (
              lb.allocated_days -
              lb.used_days
            ) AS remaining

          FROM leave_balances lb

          INNER JOIN leave_types lt
            ON lt.id =
               lb.leave_type_id

          WHERE
            lb.user_id = ?

            AND lb.leave_year = ?

            AND lt.is_active = 1

          ORDER BY
            lt.id ASC
          `,
          [
            employeeId,
            year,
          ]
        );

      const total =
        rows.reduce(
          (sum, item) =>
            sum +
            Number(
              item.allocated || 0
            ),
          0
        );

      const used =
        rows.reduce(
          (sum, item) =>
            sum +
            Number(
              item.used || 0
            ),
          0
        );

      const remaining =
        rows.reduce(
          (sum, item) =>
            sum +
            Number(
              item.remaining || 0
            ),
          0
        );

      return res.json({
        success: true,

        employeeId,

        year,

        balances:
          rows.map(
            (item) => ({
              leaveTypeId:
                item.leaveTypeId,

              leaveType:
                item.leaveType,

              annualAllocation:
                Number(
                  item.annualAllocation
                ),

              allocated:
                Number(
                  item.allocated
                ),

              used:
                Number(
                  item.used
                ),

              remaining:
                Number(
                  item.remaining
                ),
            })
          ),

        summary: {
          total,
          used,
          remaining,
        },
      });
    } catch (error) {
      console.error(error);

      return res.status(500).json({
        success: false,
        message:
          "Unable to load employee leave balance",
      });
    }
  };


/*
|--------------------------------------------------------------------------
| ADMIN
| Create Leave Type
|--------------------------------------------------------------------------
|
| POST /api/leaves/types
|
*/

export const createLeaveType =
  async (
    req,
    res
  ) => {
    try {
      const {
        name,
        code,
        annualLimit,
        paid,
        carryForward,
        carryForwardLimit,
        maxConsecutiveDays,
        minimumNoticeDays,
      } = req.body;

      if (
        !name?.trim() ||
        !code?.trim()
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Leave type name and code are required",
        });
      }

      const [existing] =
        await pool.execute(
          `
          SELECT id
          FROM leave_types
          WHERE
            name = ?
            OR code = ?
          LIMIT 1
          `,
          [
            name.trim(),
            code.trim(),
          ]
        );

      if (existing.length) {
        return res.status(409).json({
          success: false,
          message:
            "Leave type name or code already exists",
        });
      }

      const [result] =
        await pool.execute(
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
          VALUES (
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            1
          )
          `,
          [
            name.trim(),
            code.trim().toUpperCase(),

            Number(
              annualLimit || 0
            ),

            paid ? 1 : 0,

            carryForward
              ? 1
              : 0,

            Number(
              carryForwardLimit || 0
            ),

            Number(
              maxConsecutiveDays || 0
            ),

            Number(
              minimumNoticeDays || 0
            ),
          ]
        );

      return res.status(201).json({
        success: true,

        message:
          "Leave type created successfully",

        id:
          result.insertId,
      });
    } catch (error) {
      console.error(error);

      return res.status(500).json({
        success: false,
        message:
          "Unable to create leave type",
      });
    }
  };


/*
|--------------------------------------------------------------------------
| ADMIN
| Update Leave Type
|--------------------------------------------------------------------------
|
| PUT /api/leaves/types/:id
|
*/

export const updateLeaveType =
  async (
    req,
    res
  ) => {
    try {
      const leaveTypeId =
        req.params.id;

      const {
        name,
        code,
        annualLimit,
        annualAllocation,
        annual_allocation: annualAllocationSnakeCase,
        paid,
        isPaid,
        is_paid: isPaidSnakeCase,
        carryForward,
        carry_forward: carryForwardSnakeCase,
        carryForwardLimit,
        carry_forward_limit: carryForwardLimitSnakeCase,
        maxConsecutiveDays,
        max_consecutive_days: maxConsecutiveDaysSnakeCase,
        minimumNoticeDays,
        minimum_notice_days: minimumNoticeDaysSnakeCase,
        status,
        isActive,
        is_active: isActiveSnakeCase,
      } = req.body;

      if (
        !name?.trim() ||
        !code?.trim()
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Leave type name and code are required",
        });
      }

      const [rows] =
        await pool.execute(
          `
          SELECT id
          FROM leave_types
          WHERE id = ?
          LIMIT 1
          `,
          [leaveTypeId]
        );

      if (!rows.length) {
        return res.status(404).json({
          success: false,
          message:
            "Leave type not found",
        });
      }

      const configuredAnnualLimit =
        annualLimit ?? annualAllocation ?? annualAllocationSnakeCase ?? 0;
      const configuredPaid =
        paid ?? isPaid ?? isPaidSnakeCase ?? false;
      const configuredCarryForward =
        carryForward ?? carryForwardSnakeCase ?? false;
      const configuredCarryForwardLimit =
        carryForwardLimit ??
        carryForwardLimitSnakeCase ??
        0;
      const configuredMaxConsecutiveDays =
        maxConsecutiveDays ??
        maxConsecutiveDaysSnakeCase ??
        0;
      const configuredMinimumNoticeDays =
        minimumNoticeDays ??
        minimumNoticeDaysSnakeCase ??
        0;
      const activeValue = isActive ?? isActiveSnakeCase;
      const activeFlag =
        status !== undefined
          ? String(status).toUpperCase() !== "INACTIVE"
          : activeValue === undefined
            ? true
            : Boolean(activeValue);

      await pool.execute(
        `
        UPDATE leave_types

        SET
          name = ?,
          code = ?,
          annual_allocation = ?,
          is_paid = ?,
          carry_forward = ?,
          carry_forward_limit = ?,
          max_consecutive_days = ?,
          minimum_notice_days = ?,
          is_active = ?

        WHERE id = ?
        `,
        [
          name.trim(),

          code
            .trim()
            .toUpperCase(),

          Number(configuredAnnualLimit),

          configuredPaid ? 1 : 0,

          configuredCarryForward ? 1 : 0,

          Number(configuredCarryForwardLimit),

          Number(configuredMaxConsecutiveDays),

          Number(configuredMinimumNoticeDays),

          activeFlag ? 1 : 0,

          leaveTypeId,
        ]
      );

      await pool.execute(
        `
        UPDATE leave_balances lb
        INNER JOIN leave_types lt
          ON lt.id = lb.leave_type_id
        SET lb.allocated_days = lt.annual_allocation
        WHERE lb.leave_type_id = ?
          AND lb.leave_year >= YEAR(CURRENT_DATE())
        `,
        [leaveTypeId]
      );

      const [updatedRows] = await pool.execute(
        `
        SELECT
          id,
          name,
          code,
          annual_allocation AS annualAllocation,
          is_paid AS isPaid,
          carry_forward AS carryForward,
          carry_forward_limit AS carryForwardLimit,
          max_consecutive_days AS maxConsecutiveDays,
          minimum_notice_days AS minimumNoticeDays,
          is_active AS isActive
        FROM leave_types
        WHERE id = ?
        LIMIT 1
        `,
        [leaveTypeId]
      );

      return res.json({
        success: true,

        message:
          "Leave type updated successfully",

        leaveType: updatedRows[0],
      });
    } catch (error) {
      console.error(error);

      return res.status(500).json({
        success: false,
        message:
          "Unable to update leave type",
      });
    }
  };


/*
|--------------------------------------------------------------------------
| ADMIN
| Delete Leave Type
|--------------------------------------------------------------------------
|
| DELETE /api/leaves/types/:id
|
| We soft-delete it by setting is_active = 0.
| Existing employee leave records remain safe.
|
*/

export const deleteLeaveType =
  async (
    req,
    res
  ) => {
    try {
      const leaveTypeId =
        req.params.id;

      const [rows] =
        await pool.execute(
          `
          SELECT id
          FROM leave_types
          WHERE id = ?
          LIMIT 1
          `,
          [leaveTypeId]
        );

      if (!rows.length) {
        return res.status(404).json({
          success: false,
          message:
            "Leave type not found",
        });
      }

      await pool.execute(
        `
        UPDATE leave_types
        SET is_active = 0
        WHERE id = ?
        `,
        [leaveTypeId]
      );

      return res.json({
        success: true,

        message:
          "Leave type deleted successfully",
      });
    } catch (error) {
      console.error(error);

      return res.status(500).json({
        success: false,
        message:
          "Unable to delete leave type",
      });
    }
  };